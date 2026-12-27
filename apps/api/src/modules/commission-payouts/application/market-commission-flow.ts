import { createHash } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type {
  CallContext,
  Clock,
  Id,
  IdGenerator,
  Result,
  Temporal,
} from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import type { ConsumedStepUp, StepUpProofConsumer } from '../../../platform/authz';
import type { OutboxWriter } from '../../../platform/events/outbox-writer';
import { reduceDatabaseError } from '../../../platform/persistence/database-error';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import {
  MARKET_COMMISSION_CANCEL_STEP_UP,
  MARKET_COMMISSION_SCHEDULE_STEP_UP,
} from '../contracts/step-up';
import { MarketCommissionCancelled, MarketCommissionScheduled } from '../domain/audit';
import type { ExclusiveCommissionRule } from '../domain/commission';
import { MarketCommissionDecided, type MARKET_COMMISSION_DECISIONS } from '../domain/events';
import {
  chainAt,
  changeReason,
  COMMISSION_FIELDS,
  directionsOf,
  earliestDay,
  fieldOf,
  hasStarted,
  isMarketCommissionSetting,
  isTooFar,
  isWorseForSellers,
  MARKET_COMMISSION_SETTINGS,
  noticeHoursOf,
  parseCommissionValue,
  previewSales,
  sameValue,
  startOfDay,
  touchesSales,
  type CommissionField,
  type MarketCommissionSetting,
  type MarketCommissionValue,
  type MarketCommissionVersion,
  type SalesPreview,
} from '../domain/market-commission-change';
import type { AdminNames } from './ports/admin-names';
import type {
  CommissionPolicy,
  CommissionRewardTax,
  FirstCommissionValues,
} from './ports/commission-policy';
import type {
  CommissionPreviewReader,
  MarketCommissionRepository,
} from './ports/market-commission.repository';
import type { SafetyLimits, SafetyLimitsReader } from './ports/safety-limits';
import type { ApprovedSellers } from './ports/seller-directory';
import { isActingAs, spendStepUp, type StepUpFailure } from './step-up';

// The Market's commission, and the lead days of a seller's dispute deadline, as an admin's settings
// (ADR-0077; commission settings PR 2 and 4). An admin sees what a
// change does, then schedules exactly that with a reason and a two-step code given for it. Sellers are
// told 30 days ahead of anything worse for them; anything better waits 72 hours, in which another admin
// can stop it. An acting-as session (Login as Seller) is refused before anything is read.

export interface MarketCommissionDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly versions: MarketCommissionRepository;
  readonly policy: CommissionPolicy & CommissionRewardTax;
  readonly preview: CommissionPreviewReader;
  readonly safety: SafetyLimitsReader;
  readonly sellers: ApprovedSellers;
  readonly names: AdminNames;
  readonly stepUp: StepUpProofConsumer;
  readonly audit: AuditWriter;
  readonly outbox: OutboxWriter;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}

export type MarketCommissionFailure =
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { readonly path: string; readonly code: string }[];
    }
  /** The Market has no commission settings. */
  | { readonly code: 'commission-payouts.rate-unavailable' }
  /** The setting changed since the admin looked. */
  | { readonly code: 'commission-payouts.version-conflict' }
  /** A change of this setting already waits: cancel it first. */
  | { readonly code: 'commission-payouts.market-commission-pending' }
  | { readonly code: 'commission-payouts.market-commission-not-found' }
  /** The change came into force, or does so within two minutes. */
  | { readonly code: 'commission-payouts.market-commission-started' }
  | { readonly code: 'commission-payouts.unavailable' }
  | StepUpFailure;

/** How many decisions the page shows, newest first. */
const HISTORY_LIMIT = 200;
/** The days of sales a preview is worked out on. */
export const PREVIEW_DAYS = 30;

const logger = new Logger('MarketCommission');

const denied = () => err({ code: 'access.denied' as const });
const invalid = (path: string, code: string) =>
  err({ code: 'validation.failed' as const, fields: [{ path, code }] });

/** The admin behind the call; null for everybody else, an acting-as session included. */
function adminOf(context: CallContext): Id<'Account'> | null {
  const { actor } = context;
  return actor.kind === 'authenticated' && actor.population === 'admin' && !isActingAs(context)
    ? actor.accountId
    : null;
}

const FIRST_VALUE: Readonly<
  Record<MarketCommissionSetting, (first: FirstCommissionValues) => MarketCommissionValue>
> = {
  'general-rate': ({ generalRateBps }) => ({ rateBps: generalRateBps }),
  'exclusive-customer': ({ exclusiveRule }) => exclusiveRule,
  'dispute-lead-days': ({ disputeLeadDays }) => ({ leadDays: disputeLeadDays }),
};
const firstValue = (setting: MarketCommissionSetting, first: FirstCommissionValues) =>
  FIRST_VALUE[setting](first);

const ofSetting = (live: readonly MarketCommissionVersion[], setting: MarketCommissionSetting) =>
  live.filter((version) => version.setting === setting);

/** A database that cannot be read or a damaged row is `unavailable`, never a value somebody guessed. */
async function guarded<T>(
  context: CallContext,
  work: () => Promise<Result<T, MarketCommissionFailure>>,
): Promise<Result<T, MarketCommissionFailure>> {
  try {
    return await work();
  } catch (error) {
    // The guard of the table or one of its unique indexes: somebody else decided first.
    if (['23001', '23505'].includes(reduceDatabaseError(error)?.sqlState ?? '')) {
      return err({ code: 'commission-payouts.version-conflict' });
    }
    logger.error({
      msg: 'commission-payouts.market-commission-failed',
      error: error instanceof Error ? error.name : 'unknown',
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return err({ code: 'commission-payouts.unavailable' });
  }
}

export interface MarketCommissionVersionView {
  readonly id: Id<'MarketCommissionVersion'>;
  readonly setting: MarketCommissionSetting;
  readonly value: MarketCommissionValue;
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
}

export interface MarketCommissionSettingView {
  readonly setting: MarketCommissionSetting;
  readonly fields: readonly CommissionField[];
  readonly value: MarketCommissionValue;
  /** Null: the value was never changed here. */
  readonly since: Temporal.Instant | null;
  /** What a change follows: send it back with one. Null while the setting has no version. */
  readonly versionId: Id<'MarketCommissionVersion'> | null;
  readonly next: {
    readonly id: Id<'MarketCommissionVersion'>;
    readonly value: MarketCommissionValue;
    readonly startsAt: Temporal.Instant;
    /** False from two minutes before its start. */
    readonly cancellable: boolean;
    /** Whether sellers were told of it when it was scheduled, so are told when it is cancelled. */
    readonly sellersTold: boolean;
  } | null;
}

export interface MarketCommissionView {
  readonly now: Temporal.Instant;
  readonly currency: string;
  readonly timeZone: string;
  readonly settings: readonly MarketCommissionSettingView[];
  readonly versions: readonly MarketCommissionVersionView[];
  readonly sellersWithOwnRate: number;
  /** Whether commission rewards (seller referral) may be given and used in this Market. */
  readonly rewardsAllowed: boolean;
  readonly safety: SafetyLimits;
}

/** An admin reads the values in force, what waits, the history and the limits that cannot be changed here. */
export async function viewMarketCommission(
  deps: MarketCommissionDependencies,
  context: CallContext,
): Promise<Result<MarketCommissionView, MarketCommissionFailure>> {
  if (adminOf(context) === null) return denied();
  const { market } = context;
  const settings = deps.policy.settings(market);
  const first = deps.policy.firstValues(market);
  if (settings === null || first === null) {
    return err({ code: 'commission-payouts.rate-unavailable' });
  }
  const now = deps.clock.now();
  return guarded(context, async () => {
    // Asked outside the unit: a call into another module. Only shown, so a failure reads as "not yet".
    const rewardsAllowed = await deps.policy.rewardsOpen(context).catch(() => false);
    const read = await deps.unitOfWork.run(
      market,
      async () =>
        ok({
          live: await deps.versions.live(market),
          history: await deps.versions.history(market, HISTORY_LIMIT),
          ownRate: (await deps.preview.ownRateSellers(market)).length,
        }),
      { readOnly: true },
    );
    if (!read.ok) return read;
    const { live, history, ownRate } = read.value;
    const names = await deps.names.namesOf(
      context,
      history.flatMap(({ scheduledBy, cancelled }) =>
        [scheduledBy, cancelled?.by ?? null].filter((id) => id !== null),
      ),
    );
    const nameOf = (id: Id<'Account'> | null) => (id === null ? null : (names.get(id) ?? null));
    const stateOf = (version: MarketCommissionVersion): MarketCommissionVersionView['state'] => {
      if (version.cancelled !== null) return 'cancelled';
      const { current, next } = chainAt(ofSetting(live, version.setting), now);
      if (version.id === next?.id) return 'scheduled';
      return version.id === current?.id ? 'in-force' : 'ended';
    };
    return ok({
      now,
      currency: settings.currency,
      timeZone: settings.timeZone,
      settings: MARKET_COMMISSION_SETTINGS.map((setting) => {
        const { current, next } = chainAt(ofSetting(live, setting), now);
        const value = current === null ? firstValue(setting, first) : current.value;
        return {
          setting,
          fields: COMMISSION_FIELDS[setting],
          value,
          since: current?.startsAt ?? null,
          versionId: current?.id ?? null,
          next:
            next?.startsAt == null
              ? null
              : {
                  id: next.id,
                  value: next.value,
                  startsAt: next.startsAt,
                  cancellable: !hasStarted(next.startsAt, now),
                  sellersTold: isWorseForSellers(setting, value, next.value),
                },
        };
      }),
      versions: history.flatMap((version) => {
        const { id, setting, value, startsAt, reason, createdAt, scheduledBy, cancelled } = version;
        if (startsAt === null || reason === null) return [];
        return [
          {
            ...{ id, setting, value, startsAt, reason },
            state: stateOf(version),
            scheduledAt: createdAt,
            scheduledBy: nameOf(scheduledBy),
            cancelled: cancelled === null ? null : { ...cancelled, by: nameOf(cancelled.by) },
          },
        ];
      }),
      sellersWithOwnRate: ownRate,
      rewardsAllowed,
      safety: deps.safety.of(market),
    });
  });
}

export interface MarketCommissionChangeInput {
  readonly setting?: unknown;
  readonly value?: unknown;
  /** A day `YYYY-MM-DD`; the change starts at midnight in the Market's zone. */
  readonly startsOn?: unknown;
  /** The `versionId` the admin saw; null: the setting had no version. */
  readonly followsId?: unknown;
}
export interface MarketCommissionScheduleInput extends MarketCommissionChangeInput {
  readonly reason?: unknown;
}
export interface MarketCommissionCancelInput {
  readonly versionId?: unknown;
  readonly reason?: unknown;
}

interface PreparedChange {
  readonly setting: MarketCommissionSetting;
  readonly before: MarketCommissionValue;
  readonly after: NonNullable<MarketCommissionValue>;
  readonly directions: ReturnType<typeof directionsOf>;
  readonly worseForSellers: boolean;
  readonly noticeHours: number;
  readonly startsAt: Temporal.Instant;
  /** The first day this change may start on (`YYYY-MM-DD` in the Market's zone). */
  readonly earliestDay: string;
  /** It would start before `earliestDay`: only shown, never scheduled. */
  readonly tooEarly: boolean;
  /** What the two-step code is asked for. */
  readonly subject: string;
  readonly current: MarketCommissionVersion | null;
  /** The lower commission in force, which a change of the general rate moves too. */
  readonly rule: ExclusiveCommissionRule | null;
}

export interface MarketCommissionPreview extends Omit<PreparedChange, 'current' | 'rule'> {
  readonly currency: string;
  readonly timeZone: string;
  /** The approved sellers it touches, of all; null when they cannot be counted now. */
  readonly sellers: { readonly touched: number; readonly all: number } | null;
  /** Null when the setting does not touch the commission of a sale. */
  readonly sales: (SalesPreview & { readonly days: number }) | null;
}

function versionIdOf(raw: unknown): Id<'MarketCommissionVersion'> | null {
  const parsed = typeof raw === 'string' ? parseId<'MarketCommissionVersion'>(raw) : null;
  return parsed !== null && parsed.ok ? parsed.value : null;
}

/** Names the whole change: another value, start, predecessor or value before needs another code. */
function changeSubject(
  setting: MarketCommissionSetting,
  parts: readonly [MarketCommissionValue, MarketCommissionValue, Temporal.Instant, string | null],
): string {
  const [before, after, startsAt, followsId] = parts;
  const numbers = (value: MarketCommissionValue) =>
    COMMISSION_FIELDS[setting].map(({ name }) => fieldOf(value, name));
  const content = JSON.stringify([numbers(before), numbers(after), startsAt.toString(), followsId]);
  return `${setting}:${createHash('sha256').update(content).digest('hex')}`;
}

/** Checks a change against what is stored, in an open unit; the preview and the write both ask here. */
async function prepareChange(
  deps: MarketCommissionDependencies,
  context: CallContext,
  input: MarketCommissionChangeInput,
  now: Temporal.Instant,
): Promise<Result<PreparedChange, MarketCommissionFailure>> {
  const { market } = context;
  const { setting } = input;
  if (!isMarketCommissionSetting(setting)) return invalid('setting', 'value');
  const settings = deps.policy.settings(market);
  const first = deps.policy.firstValues(market);
  if (settings === null || first === null) {
    return err({ code: 'commission-payouts.rate-unavailable' });
  }
  const parsed = parseCommissionValue(setting, input.value);
  if (parsed.value === null) return err({ code: 'validation.failed', fields: parsed.issues });
  const after = parsed.value;
  const followsId = input.followsId === null ? null : versionIdOf(input.followsId);
  if (followsId === null && input.followsId !== null) return invalid('followsId', 'format');
  const startsAt = startOfDay(input.startsOn, settings.timeZone);
  if (startsAt === null) return invalid('startsOn', 'format');
  if (isTooFar(startsAt, now)) return invalid('startsOn', 'range');

  const live = await deps.versions.live(market);
  const { current, next } = chainAt(ofSetting(live, setting), now);
  if (next !== null) return err({ code: 'commission-payouts.market-commission-pending' });
  if ((current?.id ?? null) !== followsId) {
    return err({ code: 'commission-payouts.version-conflict' });
  }
  const before = current === null ? firstValue(setting, first) : current.value;
  if (sameValue(setting, before, after)) return invalid('value', 'unchanged');
  const worseForSellers = isWorseForSellers(setting, before, after);
  const directions = directionsOf(setting, before, after);
  const noticeHours = noticeHoursOf(directions);
  const earliest = earliestDay(noticeHours, now, settings.timeZone).toString();
  const rule = chainAt(ofSetting(live, 'exclusive-customer'), now).current;
  const ruleNow = rule === null ? first.exclusiveRule : rule.value;
  return ok({
    ...{ setting, before, after, worseForSellers, noticeHours, startsAt, current },
    directions,
    earliestDay: earliest,
    // Days of one form compare as text.
    tooEarly: String(input.startsOn) < earliest,
    subject: changeSubject(setting, [before, after, startsAt, followsId]),
    rule: ruleNow !== null && 'reductionBps' in ruleNow ? ruleNow : null,
  });
}

/** What a change would do, for a commission with the sales of the last 30 days. Nothing is stored. */
export async function previewMarketCommission(
  deps: MarketCommissionDependencies,
  context: CallContext,
  input: MarketCommissionChangeInput,
): Promise<Result<MarketCommissionPreview, MarketCommissionFailure>> {
  if (adminOf(context) === null) return denied();
  const { market } = context;
  const now = deps.clock.now();
  const settings = deps.policy.settings(market);
  if (settings === null) return err({ code: 'commission-payouts.rate-unavailable' });
  const { currency, timeZone } = settings;
  return guarded(context, async () => {
    const read = await deps.unitOfWork.run<
      { change: PreparedChange; ownRate: readonly Id<'Seller'>[]; sales: SalesPreview | null },
      MarketCommissionFailure
    >(
      market,
      async () => {
        const change = await prepareChange(deps, context, input, now);
        if (!change.ok) return change;
        const { setting, ...values } = change.value;
        if (!touchesSales(setting)) return ok({ change: change.value, ownRate: [], sales: null });
        const ownRate = await deps.preview.ownRateSellers(market);
        const since = now.subtract({ hours: PREVIEW_DAYS * 24 });
        const rows = await deps.preview.salesSince(market, { currency, since, ownRate });
        return ok({ change: change.value, ownRate, sales: previewSales(setting, values, rows) });
      },
      { readOnly: true },
    );
    if (!read.ok) return read;
    const { change, ownRate, sales } = read.value;
    // Asked outside the unit: a call into another module.
    const approved = await deps.sellers.approved(context);
    const own = new Set(ownRate);
    return ok({
      setting: change.setting,
      before: change.before,
      after: change.after,
      directions: change.directions,
      worseForSellers: change.worseForSellers,
      noticeHours: change.noticeHours,
      startsAt: change.startsAt,
      earliestDay: change.earliestDay,
      tooEarly: change.tooEarly,
      subject: change.subject,
      currency,
      timeZone,
      sellers:
        approved === 'unavailable'
          ? null
          : {
              all: approved.size,
              touched:
                change.setting === 'general-rate'
                  ? [...approved].filter((id) => !own.has(id)).length
                  : approved.size,
            },
      sales: sales === null ? null : { ...sales, days: PREVIEW_DAYS },
    });
  });
}

export interface MarketCommissionRef {
  readonly id: Id<'MarketCommissionVersion'>;
}

export const auditedValue = (value: MarketCommissionValue) => ({
  rateBps: fieldOf(value, 'rateBps'),
  reductionBps: fieldOf(value, 'reductionBps'),
  floorBps: fieldOf(value, 'floorBps'),
  months: fieldOf(value, 'months'),
  leadDays: fieldOf(value, 'leadDays'),
});

const decidedBy = (
  setting: MarketCommissionSetting,
  { sessionId, verifiedAt }: ConsumedStepUp,
) => ({
  setting,
  reasonGiven: true,
  stepUpSessionId: sessionId,
  stepUpVerifiedAt: verifiedAt,
});

/** Every admin who may change the commission is told, in the unit of the decision. */
export const announce = (
  deps: { readonly outbox: OutboxWriter },
  context: CallContext,
  { id, setting }: Pick<MarketCommissionVersion, 'id' | 'setting'>,
  decision: (typeof MARKET_COMMISSION_DECISIONS)[number],
  now: Temporal.Instant,
) =>
  deps.outbox.append(context, [
    MarketCommissionDecided.record({
      aggregateId: id,
      aggregateVersion: decision === 'scheduled' ? 1 : 2,
      occurredAt: now,
      payload: { versionId: id, setting, decision },
    }),
  ]);

/** An admin schedules a change, with the two-step code given for exactly this one. */
export async function scheduleMarketCommission(
  deps: MarketCommissionDependencies,
  context: CallContext,
  input: MarketCommissionScheduleInput,
): Promise<Result<MarketCommissionRef, MarketCommissionFailure>> {
  const by = adminOf(context);
  if (by === null) return denied();
  const { market } = context;
  const reason = changeReason(input.reason);
  if (reason === null) return invalid('reason', 'length');
  return guarded(context, () =>
    deps.unitOfWork.run<MarketCommissionRef, MarketCommissionFailure>(market, async () => {
      const now = deps.clock.now();
      const prepared = await prepareChange(deps, context, input, now);
      if (!prepared.ok) return prepared;
      const change = prepared.value;
      if (change.tooEarly) return invalid('startsOn', 'notice');
      const { setting, before, after, startsAt, subject } = change;
      // The first change of a setting keeps the value it replaces as the first version (ADR-0077 2.2).
      const first: MarketCommissionVersion | null =
        change.current === null
          ? {
              id: deps.ids.next<'MarketCommissionVersion'>(),
              ...{ setting, value: before, createdAt: now },
              ...{ startsAt: null, supersedesId: null, scheduledBy: null, reason: null },
              cancelled: null,
            }
          : null;
      const supersedesId = (change.current ?? first)!.id;
      const version: MarketCommissionVersion = {
        id: deps.ids.next<'MarketCommissionVersion'>(),
        ...{ setting, value: after, startsAt, supersedesId, createdAt: now },
        ...{ scheduledBy: by, reason, cancelled: null },
      };
      await deps.versions.add(market, first === null ? [version] : [first, version]);
      const spent = await spendStepUp(deps, context, MARKET_COMMISSION_SCHEDULE_STEP_UP, subject);
      if (!spent.ok) return spent;
      await deps.audit.record(
        context,
        MarketCommissionScheduled.entry(version.id, {
          before: { ...auditedValue(before), supersedesId },
          after: {
            ...auditedValue(after),
            ...decidedBy(setting, spent.value),
            startsAt,
            noticeHours: change.noticeHours,
            worseForSellers: change.worseForSellers,
          },
        }),
      );
      await announce(deps, context, version, 'scheduled', now);
      return ok({ id: version.id });
    }),
  );
}

/** An admin cancels a change before its start, with the two-step code given for it. */
export async function cancelMarketCommission(
  deps: MarketCommissionDependencies,
  context: CallContext,
  input: MarketCommissionCancelInput,
): Promise<Result<MarketCommissionRef, MarketCommissionFailure>> {
  const by = adminOf(context);
  if (by === null) return denied();
  const { market } = context;
  const reason = changeReason(input.reason);
  if (reason === null) return invalid('reason', 'length');
  const id = versionIdOf(input.versionId);
  if (id === null) return err({ code: 'commission-payouts.market-commission-not-found' });
  return guarded(context, () =>
    deps.unitOfWork.run<MarketCommissionRef, MarketCommissionFailure>(market, async () => {
      const now = deps.clock.now();
      const version = await deps.versions.find(market, id);
      // The copy of the Market file's value is no decision, so nobody can cancel it.
      if (version === null || version.startsAt === null) {
        return err({ code: 'commission-payouts.market-commission-not-found' });
      }
      if (version.cancelled !== null) return err({ code: 'commission-payouts.version-conflict' });
      if (hasStarted(version.startsAt, now)) {
        return err({ code: 'commission-payouts.market-commission-started' });
      }
      if (!(await deps.versions.cancel(market, id, { at: now, by, reason }))) {
        return err({ code: 'commission-payouts.version-conflict' });
      }
      const spent = await spendStepUp(deps, context, MARKET_COMMISSION_CANCEL_STEP_UP, id);
      if (!spent.ok) return spent;
      await deps.audit.record(
        context,
        MarketCommissionCancelled.entry(id, {
          before: { ...auditedValue(version.value), startsAt: version.startsAt },
          after: decidedBy(version.setting, spent.value),
        }),
      );
      await announce(deps, context, version, 'cancelled', now);
      return ok({ id });
    }),
  );
}
