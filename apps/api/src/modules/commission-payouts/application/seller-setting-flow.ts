import { createHash } from 'node:crypto';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type { RecordedRequest, RecordFailure } from '../../system-requests';
import { COMMISSION_PAYOUTS_PAYOUT_TERMS_EDIT } from '../contracts/permissions';
import { SellerSettingCancelled, SellerSettingScheduled } from '../domain/audit';
import { SellerSettingDecided, type MARKET_COMMISSION_DECISIONS } from '../domain/events';
import { nextStartAfter, valueAt } from '../domain/market-commission';
import {
  chainAt,
  changeReason,
  earliestDay,
  hasStarted,
  noticeHoursOf,
  WORSE_NOTICE_HOURS,
} from '../domain/market-commission-change';
import {
  inRange,
  isPayoutSetting,
  PAYOUT_SETTINGS,
  payoutRangeOf,
  type ChangeDirection,
  type EffectiveStep,
  type NumberRange,
  type PayoutSetting,
} from '../domain/payout-settings';
import { judgeSellerChange, type SellerSettingVersion } from '../domain/seller-setting';
import type { CommissionPayoutsDependencies } from './commission-payouts-dependencies';
import {
  adminOf,
  askedStart,
  denied,
  guarded,
  invalid,
  isTooEarly,
  movesPayoutSlots,
  startToken,
} from './market-commission-flow';
import { MONEY_REVIEW_AREA, PAYOUT_TERMS_SUBJECT_KIND, reviewedSetting } from './money-review';
import { requestRef, sellerIdOf } from './rate-flow';
import { spendStepUp, type StepUpFailure } from './step-up';

// One seller's own payout terms as dated values (ADR-0077; commission and payout settings PR 3), one setting
// at a time. A change that is worse for the seller waits 30 days and the seller is told; one that is better
// waits 72 hours, in which another admin can stop it; any other starts at once or on a chosen day. Going
// back to the Market's value is a change like any other. Every decision is reviewed in System requests.

export type SellerSettingFailure =
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { readonly path: string; readonly code: string }[];
    }
  /** Unknown, or another Market's, seller: byte-identical. */
  | { readonly code: 'commission-payouts.seller-not-found' }
  | { readonly code: 'commission-payouts.terms-unavailable' }
  /** The setting changed since the admin looked. */
  | { readonly code: 'commission-payouts.version-conflict' }
  /** A change of this setting already waits: cancel it first. */
  | { readonly code: 'commission-payouts.seller-setting-pending' }
  /**
   * What this does to the seller depends on a waiting change of the Market's value that an admin may still
   * cancel: a longer wait, or telling the seller, could turn out to have been needed.
   */
  | { readonly code: 'commission-payouts.market-change-pending' }
  | { readonly code: 'commission-payouts.seller-setting-not-found' }
  /** The change came into force, or does so within two minutes. */
  | { readonly code: 'commission-payouts.seller-setting-started' }
  | { readonly code: 'commission-payouts.unavailable' }
  | StepUpFailure
  | RecordFailure;

/** How many decisions the seller's page shows, newest first. */
const HISTORY_LIMIT = 100;

export interface SellerSettingView {
  readonly setting: PayoutSetting;
  readonly range: NumberRange;
  /** Null: the Market's value holds. */
  readonly own: number | null;
  readonly market: number;
  /** When the seller's own value, or the return to the Market's, started. Null: never decided here. */
  readonly since: Temporal.Instant | null;
  /** What a change follows: send it back with one. */
  readonly versionId: Id<'SellerSettingVersion'> | null;
  readonly next: {
    readonly id: Id<'SellerSettingVersion'>;
    readonly number: number | null;
    readonly startsAt: Temporal.Instant;
    /** False from two minutes before its start. */
    readonly cancellable: boolean;
    readonly sellerTold: boolean;
  } | null;
  /** The waiting change of the Market's value. */
  readonly marketNext: { readonly number: number; readonly startsAt: Temporal.Instant } | null;
}

export interface SellerSettingVersionView {
  readonly id: Id<'SellerSettingVersion'>;
  readonly setting: PayoutSetting;
  readonly number: number | null;
  readonly startsAt: Temporal.Instant;
  readonly state: 'scheduled' | 'in-force' | 'ended' | 'cancelled';
  readonly reason: string;
  readonly scheduledAt: Temporal.Instant;
  readonly scheduledBy: string | null;
  readonly cancelled: {
    readonly at: Temporal.Instant;
    readonly by: string | null;
    readonly reason: string;
  } | null;
}

export interface SellerPayoutTermsView {
  readonly sellerId: Id<'Seller'>;
  readonly now: Temporal.Instant;
  readonly currency: string;
  readonly timeZone: string;
  readonly settings: readonly SellerSettingView[];
  readonly versions: readonly SellerSettingVersionView[];
}

/** The seller must exist in the context's Market (sellers' summaries, fail closed). */
async function sellerOf(
  deps: CommissionPayoutsDependencies,
  context: CallContext,
  raw: unknown,
): Promise<Result<Id<'Seller'>, SellerSettingFailure>> {
  const sellerId = sellerIdOf(raw);
  if (sellerId === null) return invalid('sellerId', 'format');
  const known = await deps.sellers.exists(context, sellerId);
  if (known === 'unavailable') return err({ code: 'commission-payouts.unavailable' });
  return known ? ok(sellerId) : err({ code: 'commission-payouts.seller-not-found' });
}

const ofSetting = (live: readonly SellerSettingVersion[], setting: PayoutSetting) =>
  live.filter((version) => version.setting === setting);

/** The number a seller has of its own now; a version that says "the Market's" is null too. */
const numberOf = (version: SellerSettingVersion | null): number | null => version?.number ?? null;

/** An admin reads one seller's terms: the own and the Market's value, what waits, and the history. */
export async function viewSellerPayoutTerms(
  deps: CommissionPayoutsDependencies,
  context: CallContext,
  input: { readonly sellerId: unknown },
): Promise<Result<SellerPayoutTermsView, SellerSettingFailure>> {
  if (adminOf(context) === null) return denied();
  const seller = await sellerOf(deps, context, input.sellerId);
  if (!seller.ok) return seller;
  const sellerId = seller.value;
  const { market } = context;
  const settings = deps.policy.settings(market);
  if (settings === null) return err({ code: 'commission-payouts.terms-unavailable' });
  const now = deps.clock.now();
  return guarded<SellerPayoutTermsView, SellerSettingFailure>(context, async () => {
    const read = await deps.unitOfWork.run(
      market,
      async () =>
        ok({
          numbers: await deps.terms.marketNumbers(market),
          live: await deps.sellerSettings.live(market, sellerId),
          history: await deps.sellerSettings.history(market, sellerId, HISTORY_LIMIT),
        }),
      { readOnly: true },
    );
    if (!read.ok) return read;
    const { numbers, live, history } = read.value;
    if (numbers === null) return err({ code: 'commission-payouts.terms-unavailable' });
    const names = await deps.names.namesOf(
      context,
      history.flatMap(({ scheduledBy, cancelled }) =>
        [scheduledBy, cancelled?.by ?? null].filter((id) => id !== null),
      ),
    );
    const nameOf = (id: Id<'Account'> | null) => (id === null ? null : (names.get(id) ?? null));
    const stateOf = (version: SellerSettingVersion): SellerSettingVersionView['state'] => {
      if (version.cancelled !== null) return 'cancelled';
      const { current, next } = chainAt(ofSetting(live, version.setting), now);
      if (version.id === next?.id) return 'scheduled';
      return version.id === current?.id ? 'in-force' : 'ended';
    };
    return ok({
      sellerId,
      now,
      currency: settings.currency,
      timeZone: settings.timeZone,
      settings: PAYOUT_SETTINGS.map((setting) => {
        const { current, next } = chainAt(ofSetting(live, setting), now);
        const market = numbers.general[setting];
        const marketStart = nextStartAfter(market, now);
        return {
          setting,
          range: payoutRangeOf(setting, numbers.config.minimumMinorCap),
          own: numberOf(current),
          market: valueAt(market, now),
          since: current?.startsAt ?? null,
          versionId: current?.id ?? null,
          next:
            next?.startsAt == null
              ? null
              : {
                  id: next.id,
                  number: next.number,
                  startsAt: next.startsAt,
                  cancellable: !hasStarted(next.startsAt, now),
                  sellerTold: next.noticeHours === WORSE_NOTICE_HOURS,
                },
          marketNext:
            marketStart === null
              ? null
              : { number: valueAt(market, marketStart), startsAt: marketStart },
        };
      }),
      versions: history.flatMap((version) => {
        const { id, setting, number, startsAt, reason, createdAt, scheduledBy, cancelled } =
          version;
        if (startsAt === null || reason === null) return [];
        return [
          {
            ...{ id, setting, number, startsAt, reason },
            state: stateOf(version),
            scheduledAt: createdAt,
            scheduledBy: nameOf(scheduledBy),
            cancelled: cancelled === null ? null : { ...cancelled, by: nameOf(cancelled.by) },
          },
        ];
      }),
    });
  });
}

export interface SellerSettingChangeInput {
  readonly sellerId?: unknown;
  readonly setting?: unknown;
  /** Null: back to the Market's value. */
  readonly number?: unknown;
  /** A day `YYYY-MM-DD` of the Market; null: at once, only for a change that waits for nothing. */
  readonly startsOn?: unknown;
  /** The `versionId` the admin saw; null: the setting had none. */
  readonly followsId?: unknown;
}
export interface SellerSettingScheduleInput extends SellerSettingChangeInput {
  readonly reason?: unknown;
}
export interface SellerSettingCancelInput {
  readonly sellerId?: unknown;
  readonly versionId?: unknown;
  readonly reason?: unknown;
}

export interface PreparedSellerChange {
  readonly sellerId: Id<'Seller'>;
  readonly setting: PayoutSetting;
  readonly before: number | null;
  readonly after: number | null;
  /** What the seller really has, at the start and at each planned change of the Market after it. */
  readonly steps: readonly EffectiveStep[];
  readonly direction: ChangeDirection;
  readonly noticeHours: 0 | 72 | 720;
  readonly startsAt: Temporal.Instant;
  readonly earliestDay: string;
  readonly tooEarly: boolean;
  readonly atOnce: boolean;
  readonly currency: string;
  /** What the two-step code is asked for. */
  readonly subject: string;
  readonly current: SellerSettingVersion | null;
}

export interface SellerSettingPreview extends PreparedSellerChange {
  readonly timeZone: string;
}

const versionIdOf = (raw: unknown): Id<'SellerSettingVersion'> | null => {
  const parsed = typeof raw === 'string' ? parseId<'SellerSettingVersion'>(raw) : null;
  return parsed !== null && parsed.ok ? parsed.value : null;
};

/** Checks a change against what is stored, in an open unit; the preview and the write both ask here. */
async function prepareSellerChange(
  deps: CommissionPayoutsDependencies,
  context: CallContext,
  sellerId: Id<'Seller'>,
  input: SellerSettingChangeInput,
  now: Temporal.Instant,
): Promise<Result<PreparedSellerChange, SellerSettingFailure>> {
  const { market } = context;
  const { setting, number: after } = input;
  if (!isPayoutSetting(setting)) return invalid('setting', 'value');
  const settings = deps.policy.settings(market);
  const numbers = await deps.terms.marketNumbers(market);
  if (settings === null || numbers === null) {
    return err({ code: 'commission-payouts.terms-unavailable' });
  }
  if (after !== null && !inRange(after, payoutRangeOf(setting, numbers.config.minimumMinorCap))) {
    return invalid('number', 'range');
  }
  const followsId = input.followsId === null ? null : versionIdOf(input.followsId);
  if (followsId === null && input.followsId !== null) return invalid('followsId', 'format');
  const start = askedStart(input.startsOn, settings.timeZone, now);
  if (!start.ok) return invalid('startsOn', start.error.code);
  const startsAt = start.value;

  const live = await deps.sellerSettings.live(market, sellerId);
  const { current, next } = chainAt(ofSetting(live, setting), now);
  if (next !== null) return err({ code: 'commission-payouts.seller-setting-pending' });
  if ((current?.id ?? null) !== followsId) {
    return err({ code: 'commission-payouts.version-conflict' });
  }
  const before = numberOf(current);
  if (before === after) return invalid('number', 'unchanged');
  const judged = judgeSellerChange(
    setting,
    { before, after },
    startsAt,
    numbers.general[setting],
    now,
  );
  if (judged === null) return err({ code: 'commission-payouts.market-change-pending' });
  const { steps, direction } = judged;
  const noticeHours = noticeHoursOf(direction);
  const earliest = earliestDay(noticeHours, now, settings.timeZone).toString();
  const content = JSON.stringify([
    ...[sellerId, before, after, startToken(input.startsOn, startsAt), followsId],
    steps.map((step) => [step.before, step.after]),
  ]);
  return ok({
    ...{ sellerId, setting, before, after, steps, direction, noticeHours, startsAt, current },
    earliestDay: earliest,
    tooEarly: isTooEarly(input.startsOn, earliest, noticeHours),
    atOnce: noticeHours === 0,
    currency: settings.currency,
    subject: `schedule:${setting}:${createHash('sha256').update(content).digest('hex')}`,
  });
}

/** What a change would do to the seller. Nothing is stored. */
export async function previewSellerSetting(
  deps: CommissionPayoutsDependencies,
  context: CallContext,
  input: SellerSettingChangeInput,
): Promise<Result<SellerSettingPreview, SellerSettingFailure>> {
  if (adminOf(context) === null) return denied();
  const seller = await sellerOf(deps, context, input.sellerId);
  if (!seller.ok) return seller;
  const { market } = context;
  const settings = deps.policy.settings(market);
  if (settings === null) return err({ code: 'commission-payouts.terms-unavailable' });
  return guarded<SellerSettingPreview, SellerSettingFailure>(context, async () => {
    const prepared = await deps.unitOfWork.run<PreparedSellerChange, SellerSettingFailure>(
      market,
      () => prepareSellerChange(deps, context, seller.value, input, deps.clock.now()),
      { readOnly: true },
    );
    if (!prepared.ok) return prepared;
    return ok({ ...prepared.value, timeZone: settings.timeZone });
  });
}

/** A decision's answer: the version and the review it opened in System requests (null when none). */
export type SellerSettingCancelledRef = Pick<SellerSettingRef, 'id'>;
export interface SellerSettingRef {
  readonly id: Id<'SellerSettingVersion'>;
  readonly request: Pick<RecordedRequest, 'id' | 'number'> | null;
}

/** Every admin who may change a seller's terms is told, in the unit of the decision. */
export const announceSellerSetting = (
  deps: Pick<CommissionPayoutsDependencies, 'outbox'>,
  context: CallContext,
  { id, sellerId, setting }: Pick<SellerSettingVersion, 'id' | 'sellerId' | 'setting'>,
  decision: (typeof MARKET_COMMISSION_DECISIONS)[number],
  now: Temporal.Instant,
) =>
  deps.outbox.append(context, [
    SellerSettingDecided.record({
      aggregateId: id,
      aggregateVersion: decision === 'scheduled' ? 1 : 2,
      occurredAt: now,
      payload: { versionId: id, sellerId, setting, decision },
    }),
  ]);

/** Stores a checked change with its first version when it has none yet; answers the new version. */
export async function storeSellerChange(
  deps: Pick<CommissionPayoutsDependencies, 'sellerSettings' | 'ids'>,
  context: CallContext,
  change: Pick<
    PreparedSellerChange,
    'sellerId' | 'setting' | 'after' | 'noticeHours' | 'startsAt' | 'current'
  >,
  decided: { readonly by: Id<'Account'>; readonly reason: string; readonly now: Temporal.Instant },
): Promise<SellerSettingVersion> {
  const { sellerId, setting, after, noticeHours, startsAt, current } = change;
  const nobody = { startsAt: null, supersedesId: null, scheduledBy: null, reason: null };
  const first: SellerSettingVersion | null =
    current === null
      ? {
          id: deps.ids.next<'SellerSettingVersion'>(),
          ...{ sellerId, setting, number: null, noticeHours: null, createdAt: decided.now },
          ...{ ...nobody, cancelled: null },
        }
      : null;
  const version: SellerSettingVersion = {
    id: deps.ids.next<'SellerSettingVersion'>(),
    ...{ sellerId, setting, number: after, noticeHours, startsAt },
    supersedesId: (current ?? first)!.id,
    createdAt: decided.now,
    ...{ scheduledBy: decided.by, reason: decided.reason, cancelled: null },
  };
  await deps.sellerSettings.add(context.market, first === null ? [version] : [first, version]);
  return version;
}

/** An admin schedules a change for one seller, with the two-step code given for exactly this one. */
export async function scheduleSellerSetting(
  deps: CommissionPayoutsDependencies,
  context: CallContext,
  input: SellerSettingScheduleInput,
): Promise<Result<SellerSettingRef, SellerSettingFailure>> {
  const by = adminOf(context);
  if (by === null) return denied();
  const reason = changeReason(input.reason);
  if (reason === null) return invalid('reason', 'length');
  const seller = await sellerOf(deps, context, input.sellerId);
  if (!seller.ok) return seller;
  const { market } = context;
  return guarded<SellerSettingRef, SellerSettingFailure>(context, () =>
    deps.unitOfWork.run<SellerSettingRef, SellerSettingFailure>(market, async () => {
      const now = deps.clock.now();
      const prepared = await prepareSellerChange(deps, context, seller.value, input, now);
      if (!prepared.ok) return prepared;
      const change = prepared.value;
      const { currency } = change;
      if (change.tooEarly) return invalid('startsOn', 'notice');
      const { sellerId, setting, before, after, startsAt, noticeHours } = change;
      const version = await storeSellerChange(deps, context, change, { by, reason, now });
      const spent = await spendStepUp(
        deps,
        context,
        COMMISSION_PAYOUTS_PAYOUT_TERMS_EDIT.key,
        change.subject,
      );
      if (!spent.ok) return spent;
      await deps.audit.record(
        context,
        SellerSettingScheduled.entry(version.id, {
          before: { number: before, supersedesId: version.supersedesId! },
          after: {
            ...{ sellerId, setting, number: after, startsAt, noticeHours },
            worseForSeller: change.direction === 'worse',
            reasonGiven: true,
            stepUpSessionId: spent.value.sessionId,
            stepUpVerifiedAt: spent.value.verifiedAt,
          },
        }),
      );
      await announceSellerSetting(deps, context, version, 'scheduled', now);
      const review = await deps.review.openReview(context, {
        area: MONEY_REVIEW_AREA,
        subjectKind: PAYOUT_TERMS_SUBJECT_KIND,
        subjectRef: subjectOf(version),
        before: reviewedSetting(setting, before, currency),
        after: {
          ...reviewedSetting(setting, after, currency),
          ...{ startsAt: startsAt.toString(), id: version.id },
        },
        note: reason,
        // Money is always high risk, whatever the area's policy says (Hassan, PR #913).
        risk: 'high',
      });
      if (!review.ok) return review;
      if (movesPayoutSlots(setting)) {
        await deps.cursors.lookAgainAt(market, sellerId, startsAt, now);
      }
      return ok({ id: version.id, request: requestRef(review.value) });
    }),
  );
}

/** What one setting of one seller is called in System requests. */
const subjectOf = ({ sellerId, setting }: Pick<SellerSettingVersion, 'sellerId' | 'setting'>) =>
  `${sellerId}:${setting}`;

/**
 * Cancelling a change no open request held leaves the value in force without a review: the change was
 * approved, or it was the one that takes a rejected value back. That value is then reviewed (again), or a
 * rejection could be undone by a cancellation nobody sees.
 */
async function reviewWhatStays(
  deps: CommissionPayoutsDependencies,
  context: CallContext,
  { supersedesId }: SellerSettingVersion,
  reason: string,
): Promise<Result<null, SellerSettingFailure>> {
  const { market } = context;
  const find = async (id: Id<'SellerSettingVersion'> | null) =>
    id === null ? null : deps.sellerSettings.find(market, id);
  const stays = await find(supersedesId);
  // The value a seller had before anybody decided here was never up for review.
  if (stays === null || stays.startsAt === null) return ok(null);
  const settings = deps.policy.settings(market);
  if (settings === null) return err({ code: 'commission-payouts.terms-unavailable' });
  const { setting, number, startsAt, id } = stays;
  const before = numberOf(await find(stays.supersedesId));
  const review = await deps.review.openReview(context, {
    area: MONEY_REVIEW_AREA,
    subjectKind: PAYOUT_TERMS_SUBJECT_KIND,
    subjectRef: subjectOf(stays),
    before: reviewedSetting(setting, before, settings.currency),
    after: {
      ...reviewedSetting(setting, number, settings.currency),
      ...{ startsAt: startsAt.toString(), id },
    },
    note: reason,
    risk: 'high',
    kept: true,
  });
  return review.ok ? ok(null) : review;
}

/** An admin cancels a change for one seller before its start, with the two-step code given for it. */
export async function cancelSellerSetting(
  deps: CommissionPayoutsDependencies,
  context: CallContext,
  input: SellerSettingCancelInput,
): Promise<Result<SellerSettingCancelledRef, SellerSettingFailure>> {
  const by = adminOf(context);
  if (by === null) return denied();
  const reason = changeReason(input.reason);
  if (reason === null) return invalid('reason', 'length');
  const seller = await sellerOf(deps, context, input.sellerId);
  if (!seller.ok) return seller;
  const id = versionIdOf(input.versionId);
  if (id === null) return err({ code: 'commission-payouts.seller-setting-not-found' });
  const { market } = context;
  return guarded<SellerSettingCancelledRef, SellerSettingFailure>(context, () =>
    deps.unitOfWork.run<SellerSettingCancelledRef, SellerSettingFailure>(market, async () => {
      const now = deps.clock.now();
      const version = await deps.sellerSettings.find(market, id);
      if (version === null || version.sellerId !== seller.value || version.startsAt === null) {
        return err({ code: 'commission-payouts.seller-setting-not-found' });
      }
      if (version.cancelled !== null) return err({ code: 'commission-payouts.version-conflict' });
      if (hasStarted(version.startsAt, now)) {
        return err({ code: 'commission-payouts.seller-setting-started' });
      }
      // The request before the version, in the order a reviewer's decision locks them.
      const closed = await deps.review.closeReview(context, {
        subjectKind: PAYOUT_TERMS_SUBJECT_KIND,
        subjectRef: subjectOf(version),
        ...{ changeId: id, reason },
      });
      if (!(await deps.sellerSettings.cancel(market, id, { at: now, by, reason }))) {
        return err({ code: 'commission-payouts.version-conflict' });
      }
      const spent = await spendStepUp(
        deps,
        context,
        COMMISSION_PAYOUTS_PAYOUT_TERMS_EDIT.key,
        `cancel:${id}`,
      );
      if (!spent.ok) return spent;
      await deps.audit.record(
        context,
        SellerSettingCancelled.entry(id, {
          before: { number: version.number, startsAt: version.startsAt },
          after: {
            ...{ sellerId: version.sellerId, setting: version.setting, reasonGiven: true },
            stepUpSessionId: spent.value.sessionId,
            stepUpVerifiedAt: spent.value.verifiedAt,
          },
        }),
      );
      await announceSellerSetting(deps, context, version, 'cancelled', now);
      if (!closed) {
        const kept = await reviewWhatStays(deps, context, version, reason);
        if (!kept.ok) return kept;
      }
      return ok({ id });
    }),
  );
}
