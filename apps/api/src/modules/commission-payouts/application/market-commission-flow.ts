import { createHash } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type {
  CallContext,
  Clock,
  Id,
  IdGenerator,
  MarketContext,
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
import { coursesWith, differencesInUse } from '../domain/category-difference';
import type { ExclusiveCommissionRule } from '../domain/commission';
import { valueAt, type DatedValue } from '../domain/market-commission';
import { MarketCommissionDecided, type MARKET_COMMISSION_DECISIONS } from '../domain/events';
import {
  chainAt,
  changeReason,
  directionsOf,
  directionOf,
  earliestDay,
  fieldOf,
  fieldsOf,
  hasStarted,
  isMarketCommissionSetting,
  isTooFar,
  isWorseForSellers,
  MARKET_COMMISSION_SETTINGS,
  noticeHoursOf,
  parseCommissionValue,
  previewSales,
  startAtOnce,
  startOfDay,
  touchesSales,
  type CommissionField,
  type MarketCommissionSetting,
  type MarketCommissionValue,
  type MarketCommissionVersion,
  type SalesPreview,
} from '../domain/market-commission-change';
import {
  firstPayoutNumbers,
  isPayoutSetting,
  type ChangeDirection,
  type PayoutSetting,
} from '../domain/payout-settings';
import type { AdminNames } from './ports/admin-names';
import type { SellerNames } from './ports/seller-names';
import type { PayoutTermsResolver } from './payout-terms-resolver';
import type {
  CommissionPolicy,
  CommissionRewardTax,
  FirstCommissionValues,
} from './ports/commission-policy';
import type {
  CommissionPreviewReader,
  MarketCommissionRepository,
} from './ports/market-commission.repository';
import type { PayoutCursorRepository } from './ports/payout-cursor.repository';
import type { PayoutTermsPolicy } from './ports/payout-terms-policy';
import { SELLER_RATE_SETTING, wouldNeedMore, type SellerSetting } from '../domain/seller-setting';
import type { SellerSettingRepository } from './ports/seller-setting.repository';
import type { MarketCommissionReader } from './market-commission-reader';
import { marketCourses } from './seller-setting-scope';
import type { SafetyLimits, SafetyLimitsReader } from './ports/safety-limits';
import type { ApprovedSellers } from './ports/seller-directory';
import { isActingAs, spendStepUp, type StepUpFailure } from './step-up';

// The Market's commission, the payout terms and the lead days of a seller's dispute deadline as an admin's
// settings (ADR-0077; commission settings PR 2 to 4). An admin sees what a change does, then schedules
// exactly that with a reason and a two-step code given for it. Sellers are told 30 days ahead of anything
// worse for them; anything better waits 72 hours, in which another admin can stop it; what is neither, such
// as a lower minimum, starts at once or on a day the admin chooses. An acting-as session (Login as Seller)
// is refused before anything is read.

export interface MarketCommissionDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly versions: MarketCommissionRepository;
  readonly policy: CommissionPolicy & CommissionRewardTax;
  /** The Market file's payout terms, which hold until a setting is changed. */
  readonly payoutTerms: PayoutTermsPolicy;
  /** The payout terms through time. */
  readonly terms: Pick<PayoutTermsResolver, 'marketNumbers'>;
  /** The general rate through time. */
  readonly marketCommission: Pick<MarketCommissionReader, 'read' | 'differences'>;
  readonly sellerSettings: Pick<
    SellerSettingRepository,
    'keepingOwn' | 'havingOwn' | 'waiting' | 'find'
  >;
  readonly cursors: Pick<PayoutCursorRepository, 'lookAgainAt'>;
  readonly preview: CommissionPreviewReader;
  readonly safety: SafetyLimitsReader;
  readonly sellers: ApprovedSellers;
  readonly names: AdminNames;
  readonly storeNames: SellerNames;
  readonly stepUp: StepUpProofConsumer;
  readonly audit: AuditWriter;
  readonly outbox: OutboxWriter;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}

/**
 * Waiting changes of single sellers were decided with a shorter wait than they would need after this
 * change: they have to be cancelled first. The first {@link NAMED_SELLERS} of them.
 */
export interface SellerChangesPending {
  readonly code: 'commission-payouts.seller-changes-pending';
  readonly sellers: readonly { readonly id: Id<'Seller'>; readonly name: string | null }[];
  readonly total: number;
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
  | SellerChangesPending
  | { readonly code: 'commission-payouts.market-commission-not-found' }
  /** The change came into force, or does so within two minutes. */
  | { readonly code: 'commission-payouts.market-commission-started' }
  | { readonly code: 'commission-payouts.unavailable' }
  | StepUpFailure;

/** How many decisions the page shows, newest first. */
const HISTORY_LIMIT = 200;
/** How many sellers a refusal names. */
const NAMED_SELLERS = 5;
/** The days of sales a preview is worked out on. */
export const PREVIEW_DAYS = 30;

const logger = new Logger('MarketCommission');

export const denied = () => err({ code: 'access.denied' as const });
export const invalid = (path: string, code: string) =>
  err({ code: 'validation.failed' as const, fields: [{ path, code }] });

/** The admin behind the call; null for everybody else, an acting-as session included. */
export function adminOf(context: CallContext): Id<'Account'> | null {
  const { actor } = context;
  return actor.kind === 'authenticated' && actor.population === 'admin' && !isActingAs(context)
    ? actor.accountId
    : null;
}

/** What one seller may have in place of a value of the Market; null: that value holds for every seller. */
export const sellerSettingOf = (setting: MarketCommissionSetting): SellerSetting | null => {
  if (setting === 'general-rate') return SELLER_RATE_SETTING;
  return isPayoutSetting(setting) ? setting : null;
};

/** What the Market file says of a Market: the first value of each setting, and the cap of a minimum. */
interface FirstValues extends FirstCommissionValues {
  /** Null: the Market has no usable payout terms, so no payout setting either. */
  readonly payouts: Readonly<Record<PayoutSetting, number>> | null;
  readonly minimumCap: number;
}

function firstValuesOf(
  deps: Pick<MarketCommissionDependencies, 'policy' | 'payoutTerms'>,
  market: CallContext['market'],
): FirstValues | null {
  const first = deps.policy.firstValues(market);
  const terms = deps.payoutTerms.marketTerms(market);
  if (first === null) return null;
  const payouts = terms === null ? null : firstPayoutNumbers(terms);
  return { ...first, payouts, minimumCap: terms?.minimumMinorCap ?? 0 };
}

const isOffered = (setting: MarketCommissionSetting, { payouts }: FirstValues): boolean =>
  payouts !== null || !isPayoutSetting(setting);

const FIRST_VALUE: Readonly<
  Record<
    Exclude<MarketCommissionSetting, PayoutSetting>,
    (first: FirstCommissionValues) => MarketCommissionValue
  >
> = {
  'general-rate': ({ generalRateBps }) => ({ rateBps: generalRateBps }),
  'exclusive-customer': ({ exclusiveRule }) => exclusiveRule,
  'dispute-lead-days': ({ disputeLeadDays }) => ({ leadDays: disputeLeadDays }),
};
const firstValue = (setting: MarketCommissionSetting, first: FirstValues): MarketCommissionValue =>
  isPayoutSetting(setting) ? { number: first.payouts![setting] } : FIRST_VALUE[setting](first);

const ofSetting = (live: readonly MarketCommissionVersion[], setting: MarketCommissionSetting) =>
  live.filter((version) => version.setting === setting);

type GuardFailure = {
  readonly code: 'commission-payouts.version-conflict' | 'commission-payouts.unavailable';
};

/** A database that cannot be read or a damaged row is `unavailable`, never a value somebody guessed. */
export async function guarded<T, E extends { readonly code: string }>(
  context: CallContext,
  work: () => Promise<Result<T, E | GuardFailure>>,
): Promise<Result<T, E | GuardFailure>> {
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
  /** The categories with a difference of their own in force. */
  readonly categoriesWithDifference: number;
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
  const first = firstValuesOf(deps, market);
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
          ownRate: (await deps.sellerSettings.havingOwn(market, SELLER_RATE_SETTING, now)).size,
          differences: await deps.versions.categoryDifferences(market),
        }),
      { readOnly: true },
    );
    if (!read.ok) return read;
    const { live, history, ownRate, differences } = read.value;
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
      settings: MARKET_COMMISSION_SETTINGS.filter((setting) => isOffered(setting, first)).map(
        (setting) => {
          const { current, next } = chainAt(ofSetting(live, setting), now);
          const value = current === null ? firstValue(setting, first) : current.value;
          return {
            setting,
            fields: fieldsOf(setting, first.minimumCap),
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
        },
      ),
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
      categoriesWithDifference: [...differences.values()].filter(
        (versions) => valueAt(versions, now) !== null,
      ).length,
      rewardsAllowed,
      safety: deps.safety.of(market),
    });
  });
}

export interface MarketCommissionChangeInput {
  readonly setting?: unknown;
  readonly value?: unknown;
  /**
   * A day `YYYY-MM-DD`: the change starts at midnight in the Market's zone. Null: at once, only for a
   * change that waits for nothing.
   */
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
  /** The strictest of them. */
  readonly direction: ChangeDirection;
  readonly worseForSellers: boolean;
  readonly noticeHours: number;
  readonly startsAt: Temporal.Instant;
  /** The first day this change may start on (`YYYY-MM-DD` in the Market's zone). */
  readonly earliestDay: string;
  /** It would start before `earliestDay`: only shown, never scheduled. */
  readonly tooEarly: boolean;
  /** Whether it may also start at once. */
  readonly atOnce: boolean;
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
  parts: readonly [MarketCommissionValue, MarketCommissionValue, string, string | null],
): string {
  const [before, after, start, followsId] = parts;
  const numbers = (value: MarketCommissionValue) =>
    fieldsOf(setting, 0).map(({ name }) => fieldOf(value, name));
  const content = JSON.stringify([numbers(before), numbers(after), start, followsId]);
  return `${setting}:${createHash('sha256').update(content).digest('hex')}`;
}

/** When a change is asked to start: a day of the Market, or (null) at once. Null: no such day. */
export function askedStart(
  startsOn: unknown,
  timeZone: string,
  now: Temporal.Instant,
): Result<Temporal.Instant, { readonly code: 'format' | 'range' }> {
  if (startsOn === null) return ok(startAtOnce(now));
  const startsAt = startOfDay(startsOn, timeZone);
  if (startsAt === null) return err({ code: 'format' });
  return isTooFar(startsAt, now) ? err({ code: 'range' }) : ok(startsAt);
}

/** The start as the two-step code names it: "at once" is one start, whatever minute it is asked in. */
export const startToken = (startsOn: unknown, startsAt: Temporal.Instant): string =>
  startsOn === null ? 'at-once' : startsAt.toString();

/** Whether the asked start gives less than the notice. Days of one form compare as text. */
export const isTooEarly = (startsOn: unknown, earliest: string, noticeHours: number): boolean =>
  typeof startsOn === 'string' ? startsOn < earliest : noticeHours > 0;

/**
 * The sellers with a waiting change of their own payout term or rate whose wait was right only for
 * the Market's value as it was planned until now. A change of that value must not shorten what they,
 * or another admin, were promised.
 */
export async function sellersHeldUp(
  deps: Pick<MarketCommissionDependencies, 'sellerSettings' | 'marketCommission' | 'terms'>,
  market: MarketContext,
  own: SellerSetting,
  planned: {
    /** Another value of the Market, and from when. */
    readonly value?: DatedValue<number>;
    /** A difference a category gets on the general rate. */
    readonly differenceBps?: number;
  },
  now: Temporal.Instant,
): Promise<readonly Id<'Seller'>[]> {
  const waiting = await deps.sellerSettings.waiting(market, own, now);
  if (waiting.length === 0) return [];
  const courses = await marketCourses(deps, market, [own], now);
  if (courses === null) throw new Error('commission-payouts.rate-unavailable');
  const { values } = courses(own);
  const course = planned.value === undefined ? values : [...values, planned.value];
  const others =
    own === SELLER_RATE_SETTING
      ? coursesWith(course, [
          ...differencesInUse(await deps.marketCommission.differences(market), now),
          ...(planned.differenceBps === undefined ? [] : [planned.differenceBps]),
        ])
      : [];
  const held: Id<'Seller'>[] = [];
  for (const { version, before } of waiting) {
    if (wouldNeedMore(version, before, course, now, others)) held.push(version.sellerId);
  }
  return held;
}

/** The refusal that names the first of them; the names are added outside the unit. */
export const sellersPending = (held: readonly Id<'Seller'>[]) =>
  err({
    code: 'commission-payouts.seller-changes-pending' as const,
    sellers: held.slice(0, NAMED_SELLERS).map((id) => ({ id, name: null })),
    total: held.length,
  });

const isSellersPending = (error: { readonly code: string }): error is SellerChangesPending =>
  error.code === 'commission-payouts.seller-changes-pending';

/** Adds the store names to a refusal that names sellers, outside the unit: a call into another module. */
export async function withStoreNames<T, E extends { readonly code: string }>(
  deps: Pick<MarketCommissionDependencies, 'storeNames'>,
  context: CallContext,
  result: Result<T, E | SellerChangesPending>,
): Promise<Result<T, E | SellerChangesPending>> {
  if (result.ok || !isSellersPending(result.error)) return result;
  const { error } = result;
  const { sellers } = error;
  const found = await deps.storeNames.storeNames(
    context,
    sellers.map(({ id }) => id),
  );
  if (found === 'unavailable') return result;
  return err({
    ...error,
    sellers: sellers.map(({ id }) => ({ id, name: found.get(id) ?? null })),
  });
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
  const first = firstValuesOf(deps, market);
  if (settings === null || first === null || !isOffered(setting, first)) {
    return err({ code: 'commission-payouts.rate-unavailable' });
  }
  const parsed = parseCommissionValue(fieldsOf(setting, first.minimumCap), input.value);
  if (parsed.value === null) return err({ code: 'validation.failed', fields: parsed.issues });
  const after = parsed.value;
  const followsId = input.followsId === null ? null : versionIdOf(input.followsId);
  if (followsId === null && input.followsId !== null) return invalid('followsId', 'format');
  const start = askedStart(input.startsOn, settings.timeZone, now);
  if (!start.ok) return invalid('startsOn', start.error.code);
  const startsAt = start.value;

  const live = await deps.versions.live(market);
  const { current, next } = chainAt(ofSetting(live, setting), now);
  if (next !== null) return err({ code: 'commission-payouts.market-commission-pending' });
  if ((current?.id ?? null) !== followsId) {
    return err({ code: 'commission-payouts.version-conflict' });
  }
  const before = current === null ? firstValue(setting, first) : current.value;
  const direction = directionOf(setting, before, after);
  if (direction === 'same') return invalid('value', 'unchanged');
  const own = sellerSettingOf(setting);
  if (own !== null) {
    const number = fieldOf(after, own === SELLER_RATE_SETTING ? 'rateBps' : 'number');
    if (number === null) return err({ code: 'commission-payouts.rate-unavailable' });
    const held = await sellersHeldUp(
      deps,
      market,
      own,
      { value: { startsAt, value: number } },
      now,
    );
    if (held.length > 0) return sellersPending(held);
  }
  const noticeHours = noticeHoursOf(direction);
  const earliest = earliestDay(noticeHours, now, settings.timeZone).toString();
  const rule = chainAt(ofSetting(live, 'exclusive-customer'), now).current;
  const ruleNow = rule === null ? first.exclusiveRule : rule.value;
  return ok({
    ...{ setting, before, after, direction, noticeHours, startsAt, current },
    worseForSellers: direction === 'worse',
    directions: directionsOf(setting, before, after),
    earliestDay: earliest,
    tooEarly: isTooEarly(input.startsOn, earliest, noticeHours),
    atOnce: noticeHours === 0,
    subject: changeSubject(setting, [
      before,
      after,
      startToken(input.startsOn, startsAt),
      followsId,
    ]),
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
      { change: PreparedChange; own: ReadonlySet<Id<'Seller'>>; sales: SalesPreview | null },
      MarketCommissionFailure
    >(
      market,
      async () => {
        const change = await prepareChange(deps, context, input, now);
        if (!change.ok) return change;
        const { setting, startsAt, ...values } = change.value;
        const kind = sellerSettingOf(setting);
        // The rule for exclusive customers also holds for a seller with a rate of its own.
        const own =
          kind === null
            ? new Set<Id<'Seller'>>()
            : await deps.sellerSettings.keepingOwn(market, kind, startsAt);
        if (!touchesSales(setting)) return ok({ change: change.value, own, sales: null });
        const since = now.subtract({ hours: PREVIEW_DAYS * 24 });
        const rows = await deps.preview.salesSince(market, { currency, since, ownRate: [...own] });
        return ok({ change: change.value, own, sales: previewSales(setting, values, rows) });
      },
      { readOnly: true },
    );
    if (!read.ok) return withStoreNames(deps, context, read);
    const { change, own, sales } = read.value;
    // Asked outside the unit: a call into another module.
    const approved = await deps.sellers.approved(context);
    return ok({
      setting: change.setting,
      before: change.before,
      after: change.after,
      directions: change.directions,
      direction: change.direction,
      worseForSellers: change.worseForSellers,
      noticeHours: change.noticeHours,
      startsAt: change.startsAt,
      earliestDay: change.earliestDay,
      tooEarly: change.tooEarly,
      atOnce: change.atOnce,
      subject: change.subject,
      currency,
      timeZone,
      sellers:
        approved === 'unavailable'
          ? null
          : {
              all: approved.size,
              touched: [...approved].filter((id) => !own.has(id)).length,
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
  number: fieldOf(value, 'number'),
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

/** Another day or time moves the next payout of a seller; the other terms are read at its slot. */
export const movesPayoutSlots = (setting: MarketCommissionSetting | SellerSetting): boolean =>
  setting === 'payout-days' || setting === 'payout-time';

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
  const scheduled = await guarded(context, () =>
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
      // Last, because it takes the lock of every seller's payout cursor.
      if (movesPayoutSlots(setting)) await deps.cursors.lookAgainAt(market, null, startsAt, now);
      return ok({ id: version.id });
    }),
  );
  return withStoreNames(deps, context, scheduled);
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
