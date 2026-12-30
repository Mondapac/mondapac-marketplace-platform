import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type {
  CommissionAnnouncement,
  CommissionAnnouncementsFailure,
} from '../contracts/commission-announcements.facade';
import type { AnnouncedChange } from '../contracts/commission-announcements.facade';
import {
  CategoryDifferenceStarted,
  MarketCommissionStarted,
  SellerSettingStarted,
} from '../domain/audit';
import { differencesInUse, withDifference } from '../domain/category-difference';
import { valueAt } from '../domain/market-commission';
import {
  isWorseForSellers,
  WORSE_NOTICE_HOURS,
  type MarketCommissionVersion,
} from '../domain/market-commission-change';
import { effectiveSteps, isPayoutSetting, type EffectiveStep } from '../domain/payout-settings';
import { SELLER_RATE_SETTING } from '../domain/seller-setting';
import { announceDifference } from './category-difference-flow';
import type { PayoutTermsResolver } from './payout-terms-resolver';
import type { CategoryDifferenceRepository } from './ports/category-difference.repository';
import type { OfferCategoryRepository } from './ports/offer-category.repository';
import type { SellerSettingRepository } from './ports/seller-setting.repository';
import { announceSellerSetting } from './seller-setting-flow';
import { marketCourses } from './seller-setting-scope';
import {
  announce,
  auditedValue,
  sellerSettingOf,
  type MarketCommissionDependencies,
} from './market-commission-flow';

// What follows a decision about the Market's commission and payout terms, or one seller's: the start of a
// change is recorded once, and `notifications` reads here what sellers have to be told. Which value holds never waits for either.

/** How long sellers are told of a cancellation, and of a better value after it started. */
const TOLD_FOR_HOURS = 7 * 24;
/** Decisions read back: far more than can still have to be told. */
const RECENT = 100;
/** Starts of single sellers recorded per run; the next run goes on. */
const SELLER_STARTS = 200;

export type AnnouncementDependencies = Pick<
  MarketCommissionDependencies,
  'unitOfWork' | 'versions' | 'policy' | 'marketCommission' | 'audit' | 'outbox' | 'clock'
> & {
  readonly sellerSettings: SellerSettingRepository;
  readonly differences: CategoryDifferenceRepository;
  readonly offerCategories: Pick<OfferCategoryRepository, 'waitingMoves'>;
  readonly terms: Pick<PayoutTermsResolver, 'marketNumbers'>;
};

const isSystem = ({ actor }: CallContext): boolean => actor.kind === 'system';

/** Records every start since the last run: the audit row, and the event that tells the admins. */
export async function recordMarketCommissionStarts(
  deps: AnnouncementDependencies,
  context: CallContext,
): Promise<Result<{ readonly recorded: number }, CommissionAnnouncementsFailure>> {
  if (!isSystem(context)) return err({ code: 'access.denied' });
  const { market } = context;
  const now = deps.clock.now();
  const started = await deps.unitOfWork.run(
    market,
    async () =>
      ok({
        market: await deps.versions.startedUnrecorded(market, now),
        categories: await deps.differences.startedUnrecorded(market, now),
        sellers: await deps.sellerSettings.startedUnrecorded(market, now, SELLER_STARTS),
      }),
    { readOnly: true },
  );
  if (!started.ok) return started;
  let recorded = 0;
  for (const version of started.value.market) {
    const { id, setting, value, startsAt } = version;
    if (startsAt === null) continue;
    const done = await deps.unitOfWork.run<boolean, never>(market, async () => {
      if (!(await deps.versions.recordStart(market, id, now))) return ok(false);
      await deps.audit.record(
        context,
        MarketCommissionStarted.entry(id, { after: { ...auditedValue(value), setting, startsAt } }),
      );
      await announce(deps, context, version, 'started', now);
      return ok(true);
    });
    if (done.ok && done.value) recorded += 1;
  }
  for (const { id, categoryId, differenceBps, decided } of started.value.categories) {
    if (decided === null) continue;
    const { startsAt } = decided;
    const done = await deps.unitOfWork.run<boolean, never>(market, async () => {
      if (!(await deps.differences.recordStart(market, id, now))) return ok(false);
      await deps.audit.record(
        context,
        CategoryDifferenceStarted.entry(id, { after: { categoryId, differenceBps, startsAt } }),
      );
      await announceDifference(deps, context, id, 'started', now);
      return ok(true);
    });
    if (done.ok && done.value) recorded += 1;
  }
  for (const version of started.value.sellers) {
    const { id, sellerId, setting, number, startsAt } = version;
    if (startsAt === null) continue;
    const done = await deps.unitOfWork.run<boolean, never>(market, async () => {
      if (!(await deps.sellerSettings.recordStart(market, id, now))) return ok(false);
      await deps.audit.record(
        context,
        SellerSettingStarted.entry(id, { after: { sellerId, setting, number, startsAt } }),
      );
      await announceSellerSetting(deps, context, version, 'started', now);
      return ok(true);
    });
    if (done.ok && done.value) recorded += 1;
  }
  return ok({ recorded });
}

/** Every waiting and started version with the latest decisions: a waiting one is never left out. */
async function recentVersions(
  { versions }: AnnouncementDependencies,
  market: CallContext['market'],
): Promise<ReadonlyMap<string, MarketCommissionVersion>> {
  const newestFirst = await versions.history(market, RECENT);
  const found = new Map<string, MarketCommissionVersion>();
  for (const version of [...newestFirst].reverse()) found.set(version.id, version);
  for (const version of await versions.live(market)) found.set(version.id, version);
  return found;
}

/**
 * Whether a version can still have to be told: it waits, or it started or was cancelled lately.
 * Whether it is better or worse for sellers comes after, because that needs the version before it.
 */
function mayBeDue(
  { startsAt, cancelled }: Pick<MarketCommissionVersion, 'startsAt' | 'cancelled'>,
  now: Temporal.Instant,
) {
  if (startsAt === null) return false;
  const told = cancelled === null ? startsAt : cancelled.at;
  return now.epochMilliseconds - told.epochMilliseconds < TOLD_FOR_HOURS * 3_600_000;
}

const hasStarted = (
  { startsAt }: Pick<MarketCommissionVersion, 'startsAt'>,
  now: Temporal.Instant,
): boolean => startsAt !== null && startsAt.epochMilliseconds <= now.epochMilliseconds;

export async function dueAnnouncements(
  deps: AnnouncementDependencies,
  context: CallContext,
): Promise<Result<readonly CommissionAnnouncement[], CommissionAnnouncementsFailure>> {
  if (!isSystem(context)) return err({ code: 'access.denied' });
  const { market } = context;
  const settings = deps.policy.settings(market);
  if (settings === null) return ok([]);
  const now = deps.clock.now();
  return deps.unitOfWork.run<readonly CommissionAnnouncement[], CommissionAnnouncementsFailure>(
    market,
    async () => {
      const found = await recentVersions(deps, market);
      const used = differencesInUse(await deps.marketCommission.differences(market), now);
      const due: CommissionAnnouncement[] = [];
      for (const version of found.values()) {
        const { id, setting, value, startsAt, supersedesId, cancelled } = version;
        if (startsAt === null || supersedesId === null || !mayBeDue(version, now)) continue;
        const before = found.get(supersedesId) ?? (await deps.versions.find(market, supersedesId));
        if (before === null) throw new Error('commission-payouts.market-commission-invalid');
        const isWorse = (other: MarketCommissionVersion) =>
          isWorseForSellers(setting, before.value, other.value);
        // What was decided in place of a cancelled version follows the same one.
        const instead = [...found.values()].find(
          (other) => other.supersedesId === supersedesId && other.cancelled === null,
        );
        let moment: CommissionAnnouncement['moment'];
        if (cancelled !== null) {
          // "It stays as it is" would contradict a newer change that sellers are told of.
          const replaced = instead !== undefined && (isWorse(instead) || hasStarted(instead, now));
          if (!isWorse(version) || replaced) continue;
          moment = 'cancelled';
        } else {
          // Something worse is told before its start, anything else after it.
          if (isWorse(version) === hasStarted(version, now)) continue;
          moment = isWorse(version) ? 'scheduled' : 'started';
        }
        due.push({
          ...{ versionId: id, sellerId: null, setting, moment, startsAt },
          ...{ before: before.value, after: value, later: null, category: null, moved: null },
          byCategory: byCategory(setting === 'general-rate' && used.length > 0),
          ...{ timeZone: settings.timeZone, currency: settings.currency },
        });
      }
      return ok([
        ...due,
        ...(await dueForCategories(deps, market, settings, now)),
        ...(await dueForMoved(deps, market, settings, now)),
        ...(await dueForOneSeller(deps, market, settings, now)),
      ]);
    },
    { readOnly: true },
  );
}

/** Which of the two values is another one in some categories. */
const byCategory = (
  before: boolean,
  after: boolean = before,
): CommissionAnnouncement['byCategory'] => ({ before, after });

/** What every seller without a rate of its own has to be told of the categories' differences. */
async function dueForCategories(
  deps: AnnouncementDependencies,
  market: CallContext['market'],
  { timeZone, currency }: { readonly timeZone: string; readonly currency: string },
  now: Temporal.Instant,
): Promise<readonly CommissionAnnouncement[]> {
  const recent = await deps.differences.recent(market, now.subtract({ hours: TOLD_FOR_HOURS }));
  if (recent.length === 0) return [];
  const commission = await deps.marketCommission.read(market);
  if (commission === null) throw new Error('commission-payouts.rate-unavailable');
  const due: CommissionAnnouncement[] = [];
  for (const { id, categoryId, decided, cancelled } of recent) {
    if (decided === null) continue;
    const { startsAt, supersedesId, beforeBps, afterBps, categoryPath } = decided;
    if (!mayBeDue({ startsAt, cancelled }, now)) continue;
    const isWorse = wasTold(decided);
    let moment: CommissionAnnouncement['moment'];
    if (cancelled === null) {
      if (isWorse === hasStarted(decided, now)) continue;
      moment = isWorse ? 'scheduled' : 'started';
    } else {
      const replaced = recent.some(
        (other) =>
          other.decided?.supersedesId === supersedesId &&
          other.cancelled === null &&
          (wasTold(other.decided) || hasStarted(other.decided, now)),
      );
      if (!isWorse || replaced) continue;
      moment = 'cancelled';
    }
    const general = valueAt(commission.generalRate, startsAt);
    const before = withDifference(general, beforeBps);
    const after = withDifference(general, afterBps);
    // The same points, or a rate that is at its limit with both.
    if (before === after) continue;
    due.push({
      ...{ versionId: id, sellerId: null, setting: 'category-difference', moment, startsAt },
      ...{ before: { rateBps: before }, after: { rateBps: after }, later: null },
      ...{ category: { id: categoryId, path: categoryPath }, moved: null },
      ...{ byCategory: byCategory(false), timeZone, currency },
    });
  }
  return due;
}

/** What single sellers have to be told of products that were moved to a category with a higher commission. */
async function dueForMoved(
  deps: AnnouncementDependencies,
  market: CallContext['market'],
  { timeZone, currency }: { readonly timeZone: string; readonly currency: string },
  now: Temporal.Instant,
): Promise<readonly CommissionAnnouncement[]> {
  const moves = await deps.offerCategories.waitingMoves(market, now);
  if (moves.length === 0) return [];
  const commission = await deps.marketCommission.read(market);
  if (commission === null) throw new Error('commission-payouts.rate-unavailable');
  const own = await deps.sellerSettings.ratesOf(market, [
    ...new Set(moves.map(({ sellerId }) => sellerId)),
  ]);
  return moves.flatMap((move): readonly CommissionAnnouncement[] => {
    const { id, sellerId, startsAt, cancelled } = move;
    // Another change took its place, or the seller has a rate of its own by now.
    if (cancelled !== null && !cancelled.told) return [];
    if (valueAt(own.get(sellerId) ?? [{ startsAt: null, value: null }], now) !== null) return [];
    const general = valueAt(commission.generalRate, startsAt);
    const before = withDifference(general, move.beforeBps);
    const after = withDifference(general, move.afterBps);
    if (after <= before) return [];
    return [
      {
        ...{ versionId: id, sellerId, setting: 'category-move', startsAt, timeZone, currency },
        moment: cancelled === null ? 'scheduled' : 'cancelled',
        ...{ before: { rateBps: before }, after: { rateBps: after }, later: null, category: null },
        moved: { from: move.from, to: move.to, products: move.products },
        byCategory: byCategory(false),
      },
    ];
  });
}

/** Told ahead: what was decided to be worse for the seller, with all that was planned then. */
const wasTold = ({ noticeHours }: { readonly noticeHours: number | null }): boolean =>
  noticeHours === WORSE_NOTICE_HOURS;

/**
 * What one seller is told of its own rate: the first moment it pays another one. Back on the general
 * rate it is reached by the changes of that one too, so what is planned after it needs no word here.
 * What started without a difference is not told. Between its own rate and a general one that is another
 * in some categories (`mixed`), the change itself is told, also when the two rates are the same.
 */
const rateAnnounced = (
  steps: readonly EffectiveStep[],
  moment: CommissionAnnouncement['moment'],
  mixed: boolean,
): EffectiveStep | null => {
  if (mixed) return steps[0] ?? null;
  const differs = ({ before, after }: EffectiveStep) => before !== after;
  const first = moment === 'started' ? steps.slice(0, 1) : steps;
  return first.find(differs) ?? null;
};

/** What single sellers have to be told of their own values, as the numbers they really have. */
async function dueForOneSeller(
  deps: AnnouncementDependencies,
  market: CallContext['market'],
  { timeZone, currency }: { readonly timeZone: string; readonly currency: string },
  now: Temporal.Instant,
): Promise<readonly CommissionAnnouncement[]> {
  const recent = await deps.sellerSettings.recent(market, now.subtract({ hours: TOLD_FOR_HOURS }));
  if (recent.length === 0) return [];
  const courses = await marketCourses(
    deps,
    market,
    [...new Set(recent.map((v) => v.setting))],
    now,
  );
  if (courses === null) throw new Error('commission-payouts.seller-settings-unavailable');
  const due: CommissionAnnouncement[] = [];
  for (const version of recent) {
    const { id, sellerId, setting, startsAt, supersedesId, cancelled } = version;
    if (startsAt === null || supersedesId === null || !mayBeDue(version, now)) continue;
    const told = wasTold(version);
    let moment: CommissionAnnouncement['moment'];
    if (cancelled === null) {
      if (told === hasStarted(version, now)) continue;
      moment = told ? 'scheduled' : 'started';
    } else {
      const replaced = recent.some(
        (other) =>
          other.supersedesId === supersedesId &&
          other.cancelled === null &&
          (wasTold(other) || hasStarted(other, now)),
      );
      if (!told || replaced) continue;
      moment = 'cancelled';
    }
    const follows = await deps.sellerSettings.find(market, supersedesId);
    if (follows === null) throw new Error('commission-payouts.seller-setting-invalid');
    const steps = effectiveSteps({
      ...{ before: follows.number, after: version.number, startsAt },
      general: courses(setting).values,
    });
    const differs = courses(setting).others.length > 0;
    const mixed = byCategory(
      differs && follows.number === null,
      differs && version.number === null,
    );
    const isMixed = mixed.before || mixed.after;
    // The value is written down as the seller's own, and is the Market's all the same.
    if (!isMixed && steps.every(({ before, after }) => before === after)) continue;
    if (!isPayoutSetting(setting)) {
      const rate = rateAnnounced(steps, moment, isMixed);
      if (rate !== null) {
        due.push({
          ...{ versionId: id, sellerId, setting, moment, startsAt: rate.startsAt },
          ...{ before: { rateBps: rate.before }, after: { rateBps: rate.after }, later: null },
          ...{ category: null, moved: null, byCategory: mixed, timeZone, currency },
        });
      }
      continue;
    }
    const [first, ...rest] = steps;
    const later = rest.find(({ after }) => after !== first!.after);
    due.push({
      ...{ versionId: id, sellerId, setting, moment, startsAt, timeZone, currency },
      before: { number: first!.before },
      after: { number: first!.after },
      ...{ category: null, moved: null, byCategory: byCategory(false) },
      later:
        later === undefined ? null : { value: { number: later.after }, startsAt: later.startsAt },
    });
  }
  return due;
}

/** Which of these sellers a change of the Market does not reach: a value of their own holds then. */
export async function untouchedSellers(
  deps: AnnouncementDependencies,
  context: CallContext,
  { setting, startsAt }: AnnouncedChange,
  sellerIds: readonly Id<'Seller'>[],
): Promise<Result<ReadonlySet<Id<'Seller'>>, CommissionAnnouncementsFailure>> {
  if (!isSystem(context)) return err({ code: 'access.denied' });
  const { market } = context;
  const isCategory = setting === 'category-difference';
  const kind = isCategory
    ? SELLER_RATE_SETTING
    : setting === SELLER_RATE_SETTING || setting === 'category-move'
      ? null
      : sellerSettingOf(setting);
  if (kind === null) return ok(new Set());
  const asked = new Set(sellerIds);
  return deps.unitOfWork.run<ReadonlySet<Id<'Seller'>>, never>(
    market,
    async () => {
      const own = await deps.sellerSettings.keepingOwn(market, kind, startsAt);
      // Its own rate only waits, and could still be cancelled: that seller is told of the category too.
      const hasNow = isCategory
        ? await deps.sellerSettings.havingOwn(market, kind, deps.clock.now())
        : own;
      return ok(new Set([...own].filter((id) => asked.has(id) && hasNow.has(id))));
    },
    { readOnly: true },
  );
}
