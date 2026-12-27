import { createHash } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, IdGenerator, Result } from '@mondapac/shared-kernel';
import type { ConsumedStepUp } from '../../../platform/authz';
import type { OutboxWriter } from '../../../platform/events/outbox-writer';
import { reduceDatabaseError } from '../../../platform/persistence/database-error';
import type {
  RetentionChange,
  RetentionCounters,
  RetentionRule,
} from '../../../platform/retention/retention-periods';
import {
  SETTINGS_LAW_RULE_CANCEL_STEP_UP,
  SETTINGS_LAW_RULE_HOLD_STEP_UP,
  SETTINGS_LAW_RULE_SCHEDULE_STEP_UP,
} from '../contracts/step-up';
import { LawRuleCancelled, LawRuleHoldDecided, LawRuleScheduled } from '../domain/audit';
import { TAX_SECOND_ADMIN_CODE } from '../domain/definitions';
import { LawRuleRiskDecided } from '../domain/events';
import {
  cancelNoticeHours,
  dayAfter,
  hasStarted,
  inForceAt,
  isHeld,
  isLawRule,
  isRetentionRule,
  lastOf,
  LAW_RULE_NAMES,
  LAW_RULES,
  lawRuleIssues,
  lawRuleReason,
  lawRuleValues,
  LONG_NOTICE_HOURS,
  notBefore,
  sameValues,
  startIssue,
  startOfDay,
  type AnyLawRuleValues,
  type LawRule,
  type LawRuleField,
  type LawRuleHold,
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
  /** What a shorter period deletes; each module counts its own records. */
  readonly counters: RetentionCounters;
}

export type LawRuleFailure =
  | SettingsFailure
  /** While a second admin is required nobody changes a rule: it has no step for a second one yet. */
  | { readonly code: 'tax.second-admin-no-step' }
  | { readonly code: 'settings.law-rule-not-found' }
  /** The change has started, or starts within the minute: schedule another one. */
  | { readonly code: 'settings.law-rule-started' }
  /** A later change follows this one: cancel that one first. */
  | { readonly code: 'settings.law-rule-followed' }
  /** Cancelling it takes something away, and that needs more notice than is left before its start. */
  | { readonly code: 'settings.law-rule-cancel-notice' };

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
  /** The last change of its rule, not started, and with the notice its cancellation needs. */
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
  /** The stop of its clean-up; null: a rule nothing is deleted by. */
  readonly hold: LawRuleHoldState | null;
}

export interface LawRuleHoldState {
  readonly held: boolean;
  /** Held, and its end is decided for then; null: no end is decided, or it is not held. */
  readonly until: Temporal.Instant | null;
  /** The number of its last decision, sent back with the next one; 0: none yet. */
  readonly seq: number;
}

export interface LawRuleHoldView {
  readonly id: Id<'LawRuleHold'>;
  readonly rule: LawRule;
  readonly held: boolean;
  readonly effectiveAt: Temporal.Instant;
  readonly reason: string;
  readonly decidedAt: Temporal.Instant;
  readonly decidedBy: string | null;
}

export interface LawRulesView {
  readonly now: Temporal.Instant;
  readonly currency: string;
  readonly timeZone: string;
  readonly rules: readonly LawRuleView[];
  readonly versions: readonly LawRuleVersionView[];
  /** The latest decisions to stop a clean-up or to end that stop, newest first. */
  readonly holds: readonly LawRuleHoldView[];
}

const holdStateOf = (last: LawRuleHold | null, now: Temporal.Instant): LawRuleHoldState => {
  const held = isHeld(last, now);
  return {
    held,
    until: held && last?.held === false ? last.effectiveAt : null,
    seq: last?.seq ?? 0,
  };
};

const ofRule = (live: readonly LawRuleVersion[], rule: LawRule) =>
  live.filter((version) => version.rule === rule);

/** The notice a change needs over the last one, or over the starting value. */
function noticeOver(
  rule: LawRule,
  last: LawRuleVersion | null,
  starting: AnyLawRuleValues | null,
  after: AnyLawRuleValues,
): number {
  const { noticeHours, mostNoticeHours } = LAW_RULES[rule];
  if (last !== null && last.values === null) return mostNoticeHours;
  return noticeHours(last === null ? starting : last.values, after);
}

/** The version a change follows, or null: the starting value. */
const followedBy = (versions: readonly LawRuleVersion[], version: LawRuleVersion) =>
  versions.find(({ id }) => id === version.followsId) ?? null;

/**
 * The notice that not letting a change start needs: cancelling a longer retention takes as much away as
 * shortening it. 0 where nothing readable would be lost, or nothing readable would come back.
 */
function cancelNotice(
  versions: readonly LawRuleVersion[],
  version: LawRuleVersion,
  starting: AnyLawRuleValues | null,
): number {
  const back = followedBy(versions, version);
  return cancelNoticeHours(version.rule, version.values, back === null ? starting : back.values);
}

/** Whether cancelling concerns the other admins too: it takes something away, or nobody can read whether it does. */
function cancelIsRisky(
  versions: readonly LawRuleVersion[],
  version: LawRuleVersion,
  starting: AnyLawRuleValues | null,
): boolean {
  const unreadable = (id: Id<'LawRuleVersion'>) =>
    (versions.find((one) => one.id === id)?.values ?? null) === null;
  return (
    version.values === null ||
    (version.followsId !== null && unreadable(version.followsId)) ||
    cancelNotice(versions, version, starting) > 0
  );
}

/** Why a change cannot be cancelled now; null: it can. */
function cancelIssue(
  versions: readonly LawRuleVersion[],
  version: LawRuleVersion,
  starting: AnyLawRuleValues | null,
  now: Temporal.Instant,
): LawRuleFailure | null {
  if (version.cancelled !== null) return { code: 'settings.conflict' };
  if (hasStarted(version.startsAt, now)) return { code: 'settings.law-rule-started' };
  if (lastOf(versions)?.id !== version.id) return { code: 'settings.law-rule-followed' };
  const ready = now.add({ hours: cancelNotice(versions, version, starting) });
  return Temporal.Instant.compare(version.startsAt, ready) < 0
    ? { code: 'settings.law-rule-cancel-notice' }
    : null;
}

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
        lastHolds: await deps.rules.lastHolds(market),
        holds: await deps.rules.holdHistory(market, HISTORY_LIMIT),
      }),
    { readOnly: true },
  );
  if (!read.ok) return read;
  const { live, history, lastHolds, holds } = read.value;
  const names = await deps.names.namesOf(context, [
    ...history.flatMap(({ scheduledBy, cancelled }) =>
      cancelled === null ? [scheduledBy] : [scheduledBy, cancelled.by],
    ),
    ...holds.map(({ decidedBy }) => decidedBy),
  ]);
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
        hold: isRetentionRule(rule)
          ? holdStateOf(lastHolds.find((last) => last.rule === rule) ?? null, now)
          : null,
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
        cancelIssue(ofRule(live, version.rule), version, starting[version.rule], now) === null,
    })),
    holds: holds.map(({ id, rule, held, effectiveAt, reason, decidedAt, decidedBy }) => ({
      ...{ id, rule, held, effectiveAt, reason, decidedAt },
      decidedBy: nameOf(decidedBy),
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

/** What a shorter period deletes on its first day, of the records there now. */
export interface LawRuleDeletes {
  /** Null: not known. */
  readonly count: number | null;
  /** There are more than `count`. */
  readonly more: boolean;
}

export interface LawRuleChangePreview {
  readonly rule: LawRule;
  readonly before: AnyLawRuleValues | null;
  readonly after: AnyLawRuleValues;
  /** Null: at once. */
  readonly startsAt: Temporal.Instant | null;
  readonly noticeHours: number;
  /** Once scheduled, it can be cancelled until this long before its start; 0: until a minute before. */
  readonly cancelNoticeHours: number;
  /** It would start before `earliestDay`: only shown, never scheduled. */
  readonly tooEarly: boolean;
  /** The first day this change may start on (`YYYY-MM-DD` in the Market's zone). */
  readonly earliestDay: string;
  /** What the two-step code is asked for (`settings.law-rule.schedule`). */
  readonly subject: string;
  /** Null: it deletes nothing that is there now. Only the preview counts. */
  readonly deletes: LawRuleDeletes | null;
}

interface PreparedChange {
  readonly shown: Omit<LawRuleChangePreview, 'deletes'>;
  readonly followsId: Id<'LawRuleVersion'> | null;
  /** The rule is on hold when the change starts, so nothing old was deleted meanwhile. */
  readonly held: boolean;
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

async function needsSecondAdmin(
  { settings }: LawRuleDependencies,
  { market }: CallContext,
): Promise<boolean> {
  const stored = await settings.settings.find(market, TAX_SECOND_ADMIN_CODE);
  return secondAdminRequired(stored?.value ?? null);
}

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
  if (await needsSecondAdmin(deps, context)) return err({ code: 'tax.second-admin-no-step' });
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
  const noticeHours = noticeOver(rule, last, starting[rule], after);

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
    cancelNoticeHours: cancelNoticeHours(rule, after, before),
    tooEarly: Temporal.Instant.compare(startsAt ?? now, ready) < 0,
    earliestDay: dayAfter(ready, timeZone).toString(),
  };
  const lastHold = isRetentionRule(rule) ? await deps.rules.lastHold(market, rule) : null;
  const held = isHeld(lastHold, startsAt ?? now);
  return ok({ shown: { ...change, subject: changeSubject(change, followsId) }, followsId, held });
}

/** What a change would do, before it is confirmed. Nothing is stored. */
export async function previewLawRuleChange(
  deps: LawRuleDependencies,
  context: CallContext,
  input: LawRuleChangeInput,
): Promise<Result<LawRuleChangePreview, LawRuleFailure>> {
  if (adminAccountId(context) === null) return err({ code: 'access.denied' });
  const now = deps.settings.clock.now();
  const prepared = await deps.settings.unitOfWork.run<PreparedChange, LawRuleFailure>(
    context.market,
    () => prepareChange(deps, context, input, now),
    { readOnly: true },
  );
  if (!prepared.ok) return prepared;
  const deletes = await deletesOf(deps, context, prepared.value, now);
  return ok({ ...prepared.value.shown, deletes });
}

const logger = new Logger('LawRules');

/** A count beyond this is "more than": the admin needs the size, not the number. */
export const DELETES_COUNT_LIMIT = 10_000;
/** The page does not wait longer for a count, which itself goes on until its statements end. */
const DELETES_WAIT_MS = 3_000;

/** Counts outside the unit and the locks of the page: it may be slow, and nothing depends on it. */
async function deletesOf(
  deps: LawRuleDependencies,
  context: CallContext,
  { shown: { rule, before, after, startsAt, noticeHours }, held }: PreparedChange,
  now: Temporal.Instant,
): Promise<LawRuleDeletes | null> {
  // A mark carries its own expiry, so a shorter period reaches later deletions of accounts only.
  if (!isRetentionRule(rule) || rule === 'email-mark' || noticeHours === 0) return null;
  const counter = deps.counters.get<RetentionRule>(rule);
  // The page checked both sets of values against the rule.
  const change = {
    ...{ before: held ? null : before, after },
    at: startsAt ?? now,
  } as unknown as RetentionChange;
  // One count of a rule at a time: asking again and again does not pile them up.
  const key = `${context.market.marketId} ${rule}`;
  if (deps.counters.running.has(key)) return { count: null, more: false };
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), DELETES_WAIT_MS);
    timer.unref();
  });
  try {
    deps.counters.running.add(key);
    const counted = Promise.resolve()
      .then(() => counter?.(context, change, DELETES_COUNT_LIMIT + 1) ?? null)
      .finally(() => deps.counters.running.delete(key));
    const count = await Promise.race([counted, late]);
    if (count === null) return { count: null, more: false };
    return { count: Math.min(count, DELETES_COUNT_LIMIT), more: count > DELETES_COUNT_LIMIT };
  } catch (error) {
    logger.warn({
      ...{ msg: 'settings.law-rule-count-failed', rule },
      error: error instanceof Error ? error.name : 'unknown',
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return { count: null, more: false };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The guard trigger or one of the live indexes said no. All of it is checked here first, so they answer
 * only when the clock of the node and the clock of the database differ: the admin looks again.
 */
const refusedByDatabase = (error: unknown): boolean =>
  ['23001', '23505'].includes(reduceDatabaseError(error)?.sqlState ?? '');

/** The frame of every write: the admin, the unit, the page's lock and the refusals. */
async function write<T>(
  deps: LawRuleDependencies,
  context: CallContext,
  change: (by: Id<'Account'>, now: Temporal.Instant) => Promise<Result<T, LawRuleFailure>>,
): Promise<Result<T, LawRuleFailure>> {
  const { market } = context;
  const by = adminAccountId(context);
  if (by === null) return err({ code: 'access.denied' });
  try {
    return await deps.settings.unitOfWork.run<T, LawRuleFailure>(market, async () => {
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

/** The rule's numbers and its choices, each in the order of its fields. */
const auditValues = (rule: LawRule, values: AnyLawRuleValues | null) => {
  const all = values === null ? [] : LAW_RULES[rule].fields.map(({ name }) => values[name]);
  return {
    values: all.filter((value) => typeof value === 'number'),
    choices: all.filter((value) => typeof value === 'string'),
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

/** Every admin who may change rules hears that one takes something away, and of every hold. */
const tellAdmins = (
  deps: LawRuleDependencies,
  context: CallContext,
  {
    id,
    rule,
    decision,
  }: {
    readonly id: Id<'LawRuleVersion'> | Id<'LawRuleHold'>;
    readonly rule: LawRule;
    readonly decision: 'scheduled' | 'cancelled' | 'hold-placed' | 'hold-ended';
  },
  now: Temporal.Instant,
) =>
  deps.outbox.append(context, [
    LawRuleRiskDecided.record({
      aggregateId: id,
      aggregateVersion: decision === 'cancelled' ? 2 : 1,
      occurredAt: now,
      payload: { rule, decision },
    }),
  ]);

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
    const { shown, followsId } = prepared.value;
    if (shown.tooEarly) return invalid('startsOn', 'notice');
    const { rule, before, after, noticeHours, subject } = shown;
    const startsAt = shown.startsAt ?? now;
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
          startsNow: shown.startsAt === null,
          noticeHours,
          ...approved(rule, spent.value),
        },
      }),
    );
    if (noticeHours > 0) await tellAdmins(deps, context, { id, rule, decision: 'scheduled' }, now);
    return ok({ id });
  });
}

/**
 * An admin cancels a change before its start, with the two-step code given for it. While a second admin
 * is required, only a cancellation that takes nothing away: it leaves the rule as it is.
 */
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
    const versions = ofRule(await deps.rules.live(market), version.rule);
    const starting = deps.marketOf(context).starting[version.rule];
    const issue = cancelIssue(versions, version, starting, now);
    if (issue !== null) return err(issue);
    const risky = cancelIsRisky(versions, version, starting);
    if (risky && (await needsSecondAdmin(deps, context))) {
      return err({ code: 'tax.second-admin-no-step' });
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
    // Whoever was told that it is coming is told that it is not.
    const { rule, values } = version;
    const told =
      values !== null && noticeOver(rule, followedBy(versions, version), starting, values) > 0;
    if (risky || told) {
      await tellAdmins(deps, context, { id: version.id, rule, decision: 'cancelled' }, now);
    }
    return ok({ id: version.id });
  });
}

export interface LawRuleHoldInput {
  readonly rule?: unknown;
  /** True: stop the clean-up of the rule; false: end that stop. */
  readonly held?: unknown;
  /** The number of the last decision the admin saw; 0: none. */
  readonly seq?: unknown;
  readonly reason?: unknown;
}

export interface LawRuleHoldRef {
  readonly id: Id<'LawRuleHold'>;
  readonly effectiveAt: Temporal.Instant;
}

/** What the two-step code of a hold decision is asked for (`settings.law-rule.hold`). */
export const holdSubject = (rule: RetentionRule, held: boolean, seq: number): string =>
  `${rule}:${seq}:${held ? 'hold' : 'release'}`;

/**
 * An admin stops the clean-up of a rule at once, or ends that stop after the long notice, with the
 * two-step code given for exactly that. A stop deletes nothing, so it does not wait for a second admin;
 * its end does. An end that was a mistake is undone by a new stop.
 */
export function decideLawRuleHold(
  deps: LawRuleDependencies,
  context: CallContext,
  { rule, held, seq, reason: rawReason }: LawRuleHoldInput,
): Promise<Result<LawRuleHoldRef, LawRuleFailure>> {
  const { market } = context;
  return write(deps, context, async (by, now) => {
    const { stepUp, audit } = deps.settings;
    if (!isRetentionRule(rule)) return invalid('rule', 'value');
    if (typeof held !== 'boolean') return invalid('held', 'type');
    if (typeof seq !== 'number' || !Number.isInteger(seq) || seq < 0) return invalid('seq', 'type');
    const reason = lawRuleReason(rawReason);
    if (reason === null) return invalid('reason', 'length');
    if (!held && (await needsSecondAdmin(deps, context))) {
      return err({ code: 'tax.second-admin-no-step' });
    }
    const last = await deps.rules.lastHold(market, rule);
    if ((last?.seq ?? 0) !== seq) return err({ code: 'settings.conflict' });
    if ((last?.held ?? false) === held) return invalid('held', 'unchanged');
    const id = deps.ids.next<'LawRuleHold'>();
    const effectiveAt = held ? now : now.add({ hours: LONG_NOTICE_HOURS });
    await deps.rules.addHold(market, {
      ...{ id, rule, seq: seq + 1, held, effectiveAt, reason },
      ...{ decidedAt: now, decidedBy: by },
    });
    const subject = holdSubject(rule, held, seq);
    const spent = await stepUp.consume(context, SETTINGS_LAW_RULE_HOLD_STEP_UP, subject);
    if (!spent.ok) return err(stepUpFailure(spent.error));
    await audit.record(
      context,
      LawRuleHoldDecided.entry(id, {
        before: { held: !held },
        after: { held, effectiveAt, ...approved(rule, spent.value) },
      }),
    );
    await tellAdmins(
      deps,
      context,
      { id, rule, decision: held ? 'hold-placed' : 'hold-ended' },
      now,
    );
    return ok({ id, effectiveAt });
  });
}

/** What applies now, and which version says so (null: the Market's configuration). */
export interface LawRuleInForce {
  readonly rule: LawRule;
  readonly values: AnyLawRuleValues;
  readonly versionId: Id<'LawRuleVersion'> | null;
}

export interface ReadLawRuleDependencies extends Pick<LawRuleDependencies, 'rules' | 'marketOf'> {
  readonly settings: Pick<SettingsDependencies, 'unitOfWork' | 'clock'>;
}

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
  return valuesOf(context, rule, read.value, marketOf(context));
}

function valuesOf(
  { market, correlationId }: CallContext,
  rule: LawRule,
  version: LawRuleVersion | null,
  { starting }: LawRuleMarket,
): Result<LawRuleInForce | null, { readonly code: 'access.unavailable' }> {
  if (version === null) {
    const values = starting[rule];
    return ok(values === null ? null : { rule, values, versionId: null });
  }
  if (version.values === null) {
    logger.error({
      ...{ msg: 'settings.law-rule-damaged', rule, versionId: version.id },
      ...{ marketId: market.marketId, correlationId },
    });
    return err({ code: 'access.unavailable' });
  }
  return ok({ rule, values: version.values, versionId: version.id });
}

/** What a clean-up deletes by. `inForce` null: delete nothing, there is no period or it is on hold. */
export interface RetentionRuleNow {
  readonly held: boolean;
  readonly inForce: LawRuleInForce | null;
}

/**
 * What a clean-up deletes by: the rule and its hold, read together in one unit. Anything unreadable is
 * an error, never "not on hold".
 */
export async function readRetentionRule(
  { settings, rules, marketOf }: ReadLawRuleDependencies,
  context: CallContext,
  rule: RetentionRule,
): Promise<Result<RetentionRuleNow, { readonly code: 'access.unavailable' }>> {
  const { market } = context;
  const now = settings.clock.now();
  const read = await settings.unitOfWork.run(
    market,
    async () =>
      ok({
        hold: await rules.lastHold(market, rule),
        version: await rules.inForce(market, rule, now),
      }),
    { readOnly: true },
  );
  if (!read.ok) return read;
  if (isHeld(read.value.hold, now)) return ok({ held: true, inForce: null });
  const values = valuesOf(context, rule, read.value.version, marketOf(context));
  return values.ok ? ok({ held: false, inForce: values.value }) : values;
}
