import { createHash } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, IdGenerator, Result } from '@mondapac/shared-kernel';
import type { ConsumedStepUp } from '../../../platform/authz';
import type { OutboxWriter } from '../../../platform/events/outbox-writer';
import { reduceDatabaseError } from '../../../platform/persistence/database-error';
import {
  SETTINGS_LAW_RULE_CANCEL_STEP_UP,
  SETTINGS_LAW_RULE_SCHEDULE_STEP_UP,
} from '../contracts/step-up';
import { LawRuleCancelled, LawRuleScheduled } from '../domain/audit';
import { TAX_SECOND_ADMIN_CODE } from '../domain/definitions';
import { LawRuleRiskScheduled } from '../domain/events';
import {
  dayAfter,
  hasStarted,
  inForceAt,
  isLawRule,
  lastOf,
  LAW_RULE_NAMES,
  LAW_RULE_OPTIONS,
  LAW_RULES,
  lawRuleIssues,
  lawRuleReason,
  lawRuleValues,
  notBefore,
  sameValues,
  startIssue,
  startOfDay,
  type AnyLawRuleValues,
  type LawRule,
  type LawRuleField,
  type LawRuleValues,
  type LawRuleVersion,
} from '../domain/law-rules';
import { secondAdminRequired } from '../domain/tax-control';
import type { AdminNames } from './ports/admin-names';
import type { LawRuleRepository } from './ports/law-rule.repository';
import type { SettingsDependencies } from './settings-dependencies';
import { adminAccountId, stepUpFailure, type SettingsFailure } from './settings-flow';

// Law and tax rules for admins (ADR-0076). An admin sees what a change does (`previewLawRuleChange`),
// then schedules exactly that with a reason and a two-step code given for it. Every write holds the
// page's lock, so what a change follows cannot move under it. Nothing already decided under a rule
// changes: whoever reads a rule says at which moment it does.

/** What the Market itself says about its rules, from its configuration. */
export interface LawRuleMarket {
  readonly currency: string;
  readonly timeZone: string;
  /** The values until a first version starts; null: the Market has none. */
  readonly starting: { readonly [R in LawRule]: LawRuleValues[R] | null };
}

export interface LawRuleDependencies {
  readonly settings: SettingsDependencies;
  readonly rules: LawRuleRepository;
  readonly names: AdminNames;
  readonly outbox: OutboxWriter;
  readonly ids: IdGenerator;
  readonly marketOf: (context: CallContext) => LawRuleMarket;
}

export type LawRuleFailure =
  | SettingsFailure
  /** While a second admin is required nobody changes a rule: it has no step for a second one yet. */
  | { readonly code: 'tax.second-admin-no-step' }
  | { readonly code: 'settings.law-rule-not-found' }
  /** The change has started, or starts within the minute: schedule another one. */
  | { readonly code: 'settings.law-rule-started' }
  /** A later change follows this one: cancel that one first. */
  | { readonly code: 'settings.law-rule-followed' };

/** How many decisions the page shows, newest first. */
const HISTORY_LIMIT = 200;

export interface LawRuleVersionView {
  readonly id: Id<'LawRuleVersion'>;
  readonly rule: LawRule;
  readonly values: AnyLawRuleValues | null;
  readonly startsAt: Temporal.Instant;
  readonly state: 'scheduled' | 'in-force' | 'ended' | 'cancelled';
  readonly reason: string;
  readonly scheduledAt: Temporal.Instant;
  /** Null when the admin cannot be named. */
  readonly scheduledBy: string | null;
  readonly cancelled: {
    readonly at: Temporal.Instant;
    readonly by: string | null;
    readonly reason: string;
  } | null;
  /** The last change of its rule and not started: it can be cancelled. */
  readonly cancellable: boolean;
}

export interface LawRuleView {
  readonly rule: LawRule;
  readonly fields: readonly LawRuleField[];
  /** What applies now; `values` null: nothing, or (`unreadable`) a damaged version. */
  readonly inForce: {
    readonly values: AnyLawRuleValues | null;
    readonly unreadable: boolean;
    /** Null: the Market's configuration. */
    readonly versionId: Id<'LawRuleVersion'> | null;
    readonly since: Temporal.Instant | null;
  };
  /** The change a new one would follow; null: the Market's configuration. */
  readonly lastId: Id<'LawRuleVersion'> | null;
}

export interface LawRulesView {
  readonly now: Temporal.Instant;
  readonly currency: string;
  readonly timeZone: string;
  readonly rules: readonly LawRuleView[];
  readonly versions: readonly LawRuleVersionView[];
}

const ofRule = (live: readonly LawRuleVersion[], rule: LawRule) =>
  live.filter((version) => version.rule === rule);

/** An admin reads every rule and its changes. */
export async function viewLawRules(
  deps: LawRuleDependencies,
  context: CallContext,
): Promise<Result<LawRulesView, SettingsFailure>> {
  const { market } = context;
  if (adminAccountId(context) === null) return err({ code: 'access.denied' });
  const { currency, timeZone, starting } = deps.marketOf(context);
  const now = deps.settings.clock.now();
  const read = await deps.settings.unitOfWork.run(
    market,
    async () =>
      ok({
        live: await deps.rules.live(market),
        history: await deps.rules.history(market, HISTORY_LIMIT),
      }),
    { readOnly: true },
  );
  if (!read.ok) return read;
  const { live, history } = read.value;
  const names = await deps.names.namesOf(
    context,
    history.flatMap(({ scheduledBy, cancelled }) =>
      cancelled === null ? [scheduledBy] : [scheduledBy, cancelled.by],
    ),
  );
  const nameOf = (id: Id<'Account'>) => names.get(id) ?? null;
  const stateOf = (version: LawRuleVersion): LawRuleVersionView['state'] => {
    if (version.cancelled !== null) return 'cancelled';
    const current = inForceAt(ofRule(live, version.rule), now);
    if (version.id === current?.id) return 'in-force';
    return current !== null && lastOf([current, version])?.id === current.id
      ? 'ended'
      : 'scheduled';
  };
  return ok({
    now,
    currency,
    timeZone,
    rules: LAW_RULE_NAMES.map((rule) => {
      const versions = ofRule(live, rule);
      const current = inForceAt(versions, now);
      return {
        rule,
        fields: LAW_RULES[rule].fields,
        inForce: {
          values: current === null ? starting[rule] : current.values,
          unreadable: current !== null && current.values === null,
          versionId: current?.id ?? null,
          since: current?.startsAt ?? null,
        },
        lastId: lastOf(versions)?.id ?? null,
      };
    }),
    versions: history.map((version) => ({
      id: version.id,
      rule: version.rule,
      values: version.values,
      startsAt: version.startsAt,
      state: stateOf(version),
      reason: version.reason,
      scheduledAt: version.scheduledAt,
      scheduledBy: nameOf(version.scheduledBy),
      cancelled:
        version.cancelled === null
          ? null
          : { ...version.cancelled, by: nameOf(version.cancelled.by) },
      cancellable:
        version.cancelled === null &&
        !hasStarted(version.startsAt, now) &&
        lastOf(ofRule(live, version.rule))?.id === version.id,
    })),
  });
}

export interface LawRuleChangeInput {
  readonly rule?: unknown;
  readonly values?: unknown;
  /** True: as soon as it is confirmed; otherwise `startsOn`, a day in the Market's zone. */
  readonly startsNow?: unknown;
  readonly startsOn?: unknown;
  /** The last change the admin saw; null: the Market's configuration. */
  readonly followsId?: unknown;
}

export interface LawRuleScheduleInput extends LawRuleChangeInput {
  readonly reason?: unknown;
}
export interface LawRuleCancelInput {
  readonly versionId?: unknown;
  readonly reason?: unknown;
}

export interface LawRuleChangePreview {
  readonly rule: LawRule;
  readonly before: AnyLawRuleValues | null;
  readonly after: AnyLawRuleValues;
  /** Null: at once. */
  readonly startsAt: Temporal.Instant | null;
  readonly noticeHours: number;
  /** It would start before `earliestDay`: only shown, never scheduled. */
  readonly tooEarly: boolean;
  /** The first day this change may start on (`YYYY-MM-DD` in the Market's zone). */
  readonly earliestDay: string;
  /** What the two-step code is asked for (`settings.law-rule.schedule`). */
  readonly subject: string;
}

interface PreparedChange extends LawRuleChangePreview {
  readonly followsId: Id<'LawRuleVersion'> | null;
}

const invalid = (path: string, code: string) =>
  err({ code: 'validation.failed' as const, fields: [{ path, code }] });

function versionIdOf(raw: unknown): Id<'LawRuleVersion'> | null {
  const parsed = typeof raw === 'string' ? parseId<'LawRuleVersion'>(raw) : null;
  return parsed !== null && parsed.ok ? parsed.value : null;
}

/** Names the whole change: another value, start or predecessor needs another code. */
const changeSubject = (
  { rule, after, startsAt }: Pick<LawRuleChangePreview, 'rule' | 'after' | 'startsAt'>,
  followsId: Id<'LawRuleVersion'> | null,
): string => {
  const content = [
    LAW_RULES[rule].fields.map(({ name }) => after[name]),
    startsAt?.toString() ?? 'now',
    followsId,
  ];
  return `${rule}:${createHash('sha256').update(JSON.stringify(content)).digest('hex')}`;
};

/** Checks a change against what is stored, in an open unit; the preview and the write both ask here. */
async function prepareChange(
  deps: LawRuleDependencies,
  context: CallContext,
  input: LawRuleChangeInput,
  now: Temporal.Instant,
): Promise<Result<PreparedChange, LawRuleFailure>> {
  const { market } = context;
  const { rule } = input;
  if (!isLawRule(rule)) return invalid('rule', 'value');
  const second = await deps.settings.settings.find(market, TAX_SECOND_ADMIN_CODE);
  if (secondAdminRequired(second?.value ?? null)) return err({ code: 'tax.second-admin-no-step' });
  const issues = lawRuleIssues(rule, input.values);
  const after = lawRuleValues(rule, input.values);
  if (after === null) return err({ code: 'validation.failed', fields: issues });
  const followsId = input.followsId === null ? null : versionIdOf(input.followsId);
  if (followsId === null && input.followsId !== null) return invalid('followsId', 'format');

  const last = lastOf(ofRule(await deps.rules.live(market), rule));
  if ((last?.id ?? null) !== followsId) return err({ code: 'settings.conflict' });
  const { starting, timeZone } = deps.marketOf(context);
  const before = last === null ? starting[rule] : last.values;
  if (before !== null && sameValues(rule, before, after)) return invalid('values', 'unchanged');
  const noticeHours = LAW_RULES[rule].noticeHours(before, after);

  let startsAt: Temporal.Instant | null = null;
  if (input.startsNow === true) {
    if (input.startsOn !== undefined && input.startsOn !== null) {
      return invalid('startsOn', 'not-with-now');
    }
  } else {
    startsAt = startOfDay(input.startsOn, timeZone);
    if (startsAt === null) return invalid('startsOn', 'format');
    const issue = startIssue(startsAt, now);
    if (issue !== null) return invalid('startsOn', issue);
  }
  const ready = notBefore(noticeHours, last, now);
  const change = {
    ...{ rule, before, after, startsAt, noticeHours },
    tooEarly: Temporal.Instant.compare(startsAt ?? now, ready) < 0,
    earliestDay: dayAfter(ready, timeZone).toString(),
  };
  return ok({ ...change, followsId, subject: changeSubject(change, followsId) });
}

/** What a change would do, before it is confirmed. Nothing is stored. */
export async function previewLawRuleChange(
  deps: LawRuleDependencies,
  context: CallContext,
  input: LawRuleChangeInput,
): Promise<Result<LawRuleChangePreview, LawRuleFailure>> {
  if (adminAccountId(context) === null) return err({ code: 'access.denied' });
  return deps.settings.unitOfWork.run<LawRuleChangePreview, LawRuleFailure>(
    context.market,
    () => prepareChange(deps, context, input, deps.settings.clock.now()),
    { readOnly: true },
  );
}

const logger = new Logger('LawRules');

/**
 * The guard trigger or one of the live indexes said no. All of it is checked here first, so they answer
 * only when the clock of the node and the clock of the database differ: the admin looks again.
 */
const refusedByDatabase = (error: unknown): boolean =>
  ['23001', '23505'].includes(reduceDatabaseError(error)?.sqlState ?? '');

/** The frame of both writes: the admin, the unit, the page's lock and the refusals. */
async function write(
  deps: LawRuleDependencies,
  context: CallContext,
  change: (by: Id<'Account'>, now: Temporal.Instant) => Promise<Result<LawRuleRef, LawRuleFailure>>,
): Promise<Result<LawRuleRef, LawRuleFailure>> {
  const { market } = context;
  const by = adminAccountId(context);
  if (by === null) return err({ code: 'access.denied' });
  try {
    return await deps.settings.unitOfWork.run<LawRuleRef, LawRuleFailure>(market, async () => {
      await deps.settings.settings.lockPage(market, 'law-rules');
      // The tax page's lock too: "second admin required" is not switched on beside this change.
      await deps.settings.settings.lockPage(market, 'tax');
      // Read after the locks, which may have been waited for.
      return change(by, deps.settings.clock.now());
    });
  } catch (error) {
    if (refusedByDatabase(error)) return err({ code: 'settings.conflict' });
    logger.error({
      msg: 'settings.law-rule-write-failed',
      error: error instanceof Error ? error.name : 'unknown',
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
    return err({ code: 'access.unavailable' });
  }
}

/** The rule's numbers and its choices; the audit takes only the options the registry knows. */
const auditValues = (rule: LawRule, values: AnyLawRuleValues | null) => {
  const all = values === null ? [] : LAW_RULES[rule].fields.map(({ name }) => values[name]);
  return {
    values: all.filter((value) => typeof value === 'number'),
    choices: LAW_RULE_OPTIONS.filter((option) => all.includes(option)),
  };
};

const approved = (rule: LawRule, { sessionId, verifiedAt }: ConsumedStepUp) => ({
  rule,
  decision: 'single-admin' as const,
  reasonGiven: true,
  stepUpSessionId: sessionId,
  stepUpVerifiedAt: verifiedAt,
});

export interface LawRuleRef {
  readonly id: Id<'LawRuleVersion'>;
}

/** An admin schedules a change, with the two-step code given for exactly this one. */
export function scheduleLawRuleChange(
  deps: LawRuleDependencies,
  context: CallContext,
  input: LawRuleScheduleInput,
): Promise<Result<LawRuleRef, LawRuleFailure>> {
  const { market } = context;
  return write(deps, context, async (by, now) => {
    const reason = lawRuleReason(input.reason);
    if (reason === null) return invalid('reason', 'length');
    const prepared = await prepareChange(deps, context, input, now);
    if (!prepared.ok) return prepared;
    if (prepared.value.tooEarly) return invalid('startsOn', 'notice');
    const { rule, before, after, followsId, noticeHours, subject } = prepared.value;
    const startsAt = prepared.value.startsAt ?? now;
    const id = deps.ids.next<'LawRuleVersion'>();
    await deps.rules.add(market, {
      id,
      rule,
      values: after,
      startsAt,
      followsId,
      reason,
      scheduledAt: now,
      scheduledBy: by,
      cancelled: null,
    });
    const { stepUp, audit } = deps.settings;
    const spent = await stepUp.consume(context, SETTINGS_LAW_RULE_SCHEDULE_STEP_UP, subject);
    if (!spent.ok) return err(stepUpFailure(spent.error));
    await audit.record(
      context,
      LawRuleScheduled.entry(id, {
        before: { ...auditValues(rule, before), followedVersionId: followsId },
        after: {
          ...auditValues(rule, after),
          startsAt,
          startsNow: prepared.value.startsAt === null,
          noticeHours,
          ...approved(rule, spent.value),
        },
      }),
    );
    if (noticeHours > 0) {
      await deps.outbox.append(context, [
        LawRuleRiskScheduled.record({
          aggregateId: id,
          aggregateVersion: 1,
          occurredAt: now,
          payload: { rule },
        }),
      ]);
    }
    return ok({ id });
  });
}

/** An admin cancels a change before its start, with the two-step code given for it. */
export function cancelLawRuleChange(
  deps: LawRuleDependencies,
  context: CallContext,
  input: LawRuleCancelInput,
): Promise<Result<LawRuleRef, LawRuleFailure>> {
  const { market } = context;
  return write(deps, context, async (by, now) => {
    const reason = lawRuleReason(input.reason);
    if (reason === null) return invalid('reason', 'length');
    const id = versionIdOf(input.versionId);
    const version = id === null ? null : await deps.rules.find(market, id);
    if (version === null) return err({ code: 'settings.law-rule-not-found' });
    if (version.cancelled !== null) return err({ code: 'settings.conflict' });
    if (hasStarted(version.startsAt, now)) return err({ code: 'settings.law-rule-started' });
    if (lastOf(ofRule(await deps.rules.live(market), version.rule))?.id !== version.id) {
      return err({ code: 'settings.law-rule-followed' });
    }
    if (!(await deps.rules.cancel(market, version.id, { at: now, by, reason }))) {
      return err({ code: 'settings.conflict' });
    }
    const { stepUp, audit } = deps.settings;
    const spent = await stepUp.consume(context, SETTINGS_LAW_RULE_CANCEL_STEP_UP, version.id);
    if (!spent.ok) return err(stepUpFailure(spent.error));
    await audit.record(
      context,
      LawRuleCancelled.entry(version.id, {
        before: { ...auditValues(version.rule, version.values), startsAt: version.startsAt },
        after: approved(version.rule, spent.value),
      }),
    );
    return ok({ id: version.id });
  });
}

/** What applies now, and which version says so (null: the Market's configuration). */
export interface LawRuleInForce {
  readonly rule: LawRule;
  readonly values: AnyLawRuleValues;
  readonly versionId: Id<'LawRuleVersion'> | null;
}

export type ReadLawRuleDependencies = Pick<LawRuleDependencies, 'settings' | 'rules' | 'marketOf'>;

/**
 * A rule for the code that applies it, in a unit of its own (before the caller's). Null: the Market has
 * no such rule. A damaged version or a store that cannot be read is an error, never the Market's value:
 * the caller then does nothing that the rule would have to allow.
 */
export async function readLawRule(
  { settings, rules, marketOf }: ReadLawRuleDependencies,
  context: CallContext,
  rule: LawRule,
): Promise<Result<LawRuleInForce | null, { readonly code: 'access.unavailable' }>> {
  const { market } = context;
  const read = await settings.unitOfWork.run<LawRuleVersion | null, never>(
    market,
    async () => ok(await rules.inForce(market, rule, settings.clock.now())),
    { readOnly: true },
  );
  if (!read.ok) return read;
  const version = read.value;
  if (version === null) {
    const values = marketOf(context).starting[rule];
    return ok(values === null ? null : { rule, values, versionId: null });
  }
  if (version.values === null) return err({ code: 'access.unavailable' });
  return ok({ rule, values: version.values, versionId: version.id });
}
