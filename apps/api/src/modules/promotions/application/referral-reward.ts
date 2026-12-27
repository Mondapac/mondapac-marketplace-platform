import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import { creditKey, creditModeFor, type CreditMode } from '../domain/credit';
import type { CreditRecord, ReferralRecord } from '../domain/credit';
import { ReferralPointsEarned } from '../domain/events';
import { type PromotionRecord, taxAllows } from '../domain/promotion';
import {
  cappedReward,
  monthStart,
  referralCouponKey,
  rewardsCost,
  type PointsPrice,
  type ReferralCouponReward,
  type ReferralReward,
  type ReferralSide,
  type ReferralTermsRecord,
} from '../domain/referral-terms';
import { couponRefusal, forgetGone, grantCouponInUnit, type CouponTerms } from './coupon-flow';
import { publishCreditChanges, type ChangedCredit } from './credit-events';
import type { InvitePointsNow } from './ports/invite-points';
import type { DeliveredSellerOrderFacts } from './ports/order-facts';
import type { UsageRecord } from './ports/promotion.repository';
import type { ReferralPointsRecord } from './ports/referral-points.repository';
import type { PromotionsSettings } from './ports/promotions-policy';
import type { PromotionsDependencies } from './promotions-dependencies';
import { locked } from './shared';

// What a referral pays and whether it can (marketing plan PR 3.3): shared by the delivery handler
// and the job that decide a referral on their own, and by the release of a held one.
//
// A referral is paid under the terms it was made under, so a program that was changed or switched
// off since still pays the friends who joined before; one made under a version in test mode stays a
// test, also once the program is real. The month's budget (the brake of the whole program) comes
// from the newest version. A referral made before the versions existed keeps the old rule: its
// REFERRAL promotion, while that is live.
//
// The caller locks the REFERRAL promotion first (`lockProgram`): the caps and the month's budget
// are counted under that lock, so two referrals decided together cannot both take the last place.

const logger = new Logger('PromotionsReferralReward');

export const isLive = (record: PromotionRecord, now: Temporal.Instant): boolean =>
  record.status === 'ACTIVE' &&
  record.startsAt.epochMilliseconds <= now.epochMilliseconds &&
  (record.endsAt === null || record.endsAt.epochMilliseconds > now.epochMilliseconds);

/** What the referral's program says now. Read inside a unit. */
export interface ReferralProgram {
  readonly promotion: PromotionRecord;
  /** The terms the referral was made under; null for one older than the versions. */
  readonly own: ReferralTermsRecord | null;
  readonly newest: ReferralTermsRecord | null;
}

/** The terms a referral is paid under now. */
export interface ReferralPay {
  readonly mode: Exclude<CreditMode, 'SKIP'>;
  readonly referrer: ReferralReward;
  readonly referee: ReferralReward;
  readonly maxPerReferrer: number;
  /** What the rewards can cost, kept with the referral; null under a program without versions. */
  readonly costMinor: bigint | null;
}

/** `lock`: takes the row lock the caps are counted under (a read-write unit). */
export async function readProgram(
  deps: PromotionsDependencies,
  context: CallContext,
  referral: ReferralRecord,
  lock: boolean,
): Promise<ReferralProgram | null> {
  const { market } = context;
  const promotion = lock
    ? await deps.promotions.findForUpdate(market, referral.promotionId)
    : await deps.promotions.find(market, referral.promotionId);
  if (promotion === null) return null;
  if (referral.termsId === null) return { promotion, own: null, newest: null };
  const own = (await deps.referralTerms.findMany(market, [referral.termsId]))[0] ?? null;
  const newest = await deps.referralTerms.latest(market);
  return own === null || newest === null ? null : { promotion, own, newest };
}

/** The least the qualifying order must keep, in goods. */
export const minFirstOrderOf = ({ promotion, own }: ReferralProgram): bigint =>
  own === null ? (promotion.minSpendMinor ?? 0n) : own.minFirstOrderMinor;

/**
 * What the program pays for this order now, or null: paused, ended or malformed (a program without
 * versions), or nothing may be paid in this Market yet. The size of the order is not looked at.
 */
export function payFor(
  { promotion, own }: ReferralProgram,
  settings: PromotionsSettings,
  facts: Pick<DeliveredSellerOrderFacts, 'testOrder'>,
  now: Temporal.Instant,
  /** What points are worth now; null: as at publishing. */
  price: PointsPrice | null,
): ReferralPay | null {
  const limits = settings.rules.referral ?? null;
  if (limits === null || (own ?? promotion).currency !== settings.currency) return null;
  const modeOf = (testMode: boolean) =>
    creditModeFor({
      promotionTestMode: testMode,
      orderIsTest: facts.testOrder,
      taxAllows: taxAllows(settings.rules, 'gifts-and-credit'),
    });
  if (own !== null) {
    const mode = modeOf(own.testMode);
    if (mode === 'SKIP') return null;
    const referrer = cappedReward(own.referrer, limits.maxRewardMinor, price);
    const referee = cappedReward(own.referee, limits.maxRewardMinor, price);
    return {
      mode,
      referrer,
      referee,
      maxPerReferrer: Math.min(own.maxRewardedPerReferrer, limits.maxRewardedPerReferrer),
      costMinor: rewardsCost({ referrer, referee }),
    };
  }
  if (
    promotion.type !== 'REFERRAL' ||
    // Every older program has its budget. This is a program with versions whose referral was made by
    // the code before them (a rollback).
    promotion.budgetMinor === null ||
    !isLive(promotion, now) ||
    promotion.reward.kind !== 'FIXED' ||
    promotion.refereeRewardMinor === null ||
    promotion.maxUsesPerCustomer === null
  ) {
    return null;
  }
  const mode = modeOf(promotion.testMode);
  if (mode === 'SKIP') return null;
  const credit = (creditMinor: bigint) =>
    cappedReward({ creditMinor, coupon: null, points: null }, limits.maxRewardMinor, null);
  return {
    mode,
    referrer: credit(promotion.reward.amount),
    referee: credit(promotion.refereeRewardMinor),
    maxPerReferrer: Math.min(promotion.maxUsesPerCustomer, limits.maxRewardedPerReferrer),
    costMinor: null,
  };
}

/** Who of the two is gone (their account erased); null when that cannot be read now. */
export async function erasedOf(
  deps: PromotionsDependencies,
  context: CallContext,
  { referrerAccountId, refereeAccountId }: ReferralRecord,
): Promise<ReadonlySet<Id<'Account'>> | null> {
  const erased = new Set<Id<'Account'>>();
  for (const accountId of [referrerAccountId, refereeAccountId]) {
    const state = await deps.customerAccounts.isStillThere(context, accountId);
    if (state === 'unknown') return null;
    if (state === 'erased') erased.add(accountId);
  }
  return erased;
}

const NO_REWARD: ReferralReward = { creditMinor: null, coupon: null, points: null };

/** The same for those who are still there: what a deleted account would get is nobody's cost. Null: nobody is left to pay. */
export function payThoseThere(
  pay: ReferralPay,
  referral: ReferralRecord,
  erased: ReadonlySet<Id<'Account'>>,
): ReferralPay | null {
  if (erased.size === 0) return pay;
  const referrer = erased.has(referral.referrerAccountId) ? NO_REWARD : pay.referrer;
  const referee = erased.has(referral.refereeAccountId) ? NO_REWARD : pay.referee;
  const cost = rewardsCost({ referrer, referee });
  if (cost === 0n) return null;
  return { ...pay, referrer, referee, costMinor: pay.costMinor === null ? null : cost };
}

/**
 * After the commit of a reward: a coupon given to an account that was deleted meanwhile is ended, and
 * the answer names those accounts, so that no store credit goes to them. The deletion ends the open
 * coupons after it erased the account, so one that still sees the account here comes to this coupon too.
 */
export async function endCouponsOfErased(
  deps: PromotionsDependencies,
  context: CallContext,
  referral: ReferralRecord,
): Promise<ReadonlySet<Id<'Account'>>> {
  const about = {
    referralId: referral.id,
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  };
  const erased = await erasedOf(deps, context, referral);
  if (erased === null) {
    logger.warn({ msg: 'promotions.referral.accounts-unknown', ...about });
    return new Set();
  }
  for (const accountId of erased) {
    if (await forgetGone(deps, context, accountId)) continue;
    logger.error({ msg: 'promotions.referral.coupon-not-ended', ...about });
  }
  return erased;
}

/** Whether the referrer (or the whole program) has all the rewarded friends it may have. */
export async function capReached(
  deps: PromotionsDependencies,
  context: CallContext,
  referral: ReferralRecord,
  promotion: PromotionRecord,
  pay: ReferralPay,
): Promise<boolean> {
  const { market } = context;
  const { referrerAccountId } = referral;
  const rewarded = await deps.referrals.countByReferrer(
    market,
    referrerAccountId,
    promotion.id,
    'QUALIFIED',
  );
  if (rewarded >= pay.maxPerReferrer) return true;
  return (
    promotion.maxTotalUses !== null &&
    (await deps.referrals.countByPromotion(market, promotion.id, 'QUALIFIED')) >=
      promotion.maxTotalUses
  );
}

export const couponsOf = (
  pay: Pick<ReferralPay, 'referrer' | 'referee'>,
): readonly ReferralCouponReward[] =>
  [pay.referrer.coupon, pay.referee.coupon].flatMap((coupon) => (coupon === null ? [] : [coupon]));

/** Whether one of the two gets points. */
export const givesPoints = (pay: Pick<ReferralPay, ReferralSide>): boolean =>
  pay.referrer.points !== null || pay.referee.points !== null;

/** Why a coupon of a reward cannot be given now; null when it can. */
export function rewardCouponRefusal(
  promotion: PromotionRecord | null,
  usage: UsageRecord | null,
  coupon: ReferralCouponReward,
  /** All coupons of the reward: two of one promotion need room for both. */
  together: readonly ReferralCouponReward[],
  settings: PromotionsSettings,
  /** Whether a promotion in test mode will do: its coupon is good for test orders only. */
  testMode: boolean,
  now: Temporal.Instant,
): 'not-found' | 'not-fixed' | 'too-much' | 'test-mode' | 'not-available' | 'used-up' | null {
  if (promotion === null || promotion.type !== 'BATCH_CODE' || promotion.funding !== 'PLATFORM') {
    return 'not-found';
  }
  if (promotion.reward.kind !== 'FIXED') return 'not-fixed';
  if (coupon.amountMinor > promotion.reward.amount) return 'too-much';
  if (promotion.testMode && !testMode) return 'test-mode';
  const refused =
    promotion.currency !== settings.currency ||
    couponRefusal(promotion, { amountMinor: coupon.amountMinor, endsAt: null }, settings, now) !==
      null;
  if (refused) return 'not-available';
  const { budgetMinor, maxTotalUses } = promotion;
  const mine = together.filter((one) => one.promotionId === promotion.id);
  const needed = mine.reduce((sum, one) => sum + one.amountMinor, 0n);
  const usedUp =
    (budgetMinor !== null && budgetMinor - (usage?.spentMinor ?? 0n) < needed) ||
    (maxTotalUses !== null && maxTotalUses - (usage?.usesCount ?? 0) < mine.length);
  return usedUp ? 'used-up' : null;
}

/**
 * Why a published reward cannot be paid now although the referral earned it: a person then looks at
 * it, so that a promise is never dropped silently. Inside the unit that holds the program's lock.
 */
export async function shortageOf(
  deps: PromotionsDependencies,
  context: CallContext,
  settings: PromotionsSettings,
  { promotion, newest }: ReferralProgram,
  pay: ReferralPay,
  points: InvitePointsNow,
  now: Temporal.Instant,
): Promise<'BUDGET_USED' | 'REWARD_UNAVAILABLE' | null> {
  const { market } = context;
  if (newest === null || pay.costMinor === null) {
    // A program without versions has one budget for all of its credits.
    const left =
      (promotion.budgetMinor ?? 0n) - (await deps.credits.reservedTotal(market, promotion.id));
    return left < rewardsCost(pay) ? 'BUDGET_USED' : null;
  }
  const used = await deps.referrals.costSince(
    market,
    promotion.id,
    monthStart(now, settings.timeZone),
  );
  if (used + pay.costMinor > newest.monthlyBudgetMinor) return 'BUDGET_USED';
  // Points of a program that is off are not given silently. A test gives none.
  if (givesPoints(pay) && pay.mode === 'REAL' && !(points.known && points.open)) {
    return 'REWARD_UNAVAILABLE';
  }
  const coupons = couponsOf(pay);
  if (coupons.length > 0 && !deps.codeCrypto.available) return 'REWARD_UNAVAILABLE';
  // Locked in id order: two units never wait on each other in a circle, and nobody changes the
  // promotion between this look and the coupon.
  for (const coupon of [...coupons].sort((a, b) => (a.promotionId < b.promotionId ? -1 : 1))) {
    const from = await deps.promotions.findForUpdate(market, coupon.promotionId);
    const usage = (await deps.promotions.usageOf(market, [coupon.promotionId])).get(
      coupon.promotionId,
    );
    if (
      rewardCouponRefusal(
        from,
        usage ?? null,
        coupon,
        coupons,
        settings,
        pay.mode === 'RECORD',
        now,
      ) !== null
    ) {
      return 'REWARD_UNAVAILABLE';
    }
  }
  return null;
}

/** When a coupon given now ends: after its days, and never after its promotion. */
const couponEnd = (
  coupon: ReferralCouponReward,
  promotion: PromotionRecord,
  now: Temporal.Instant,
): Temporal.Instant | null => {
  if (coupon.days === null) return null;
  const end = now.add({ hours: coupon.days * 24 });
  const last = promotion.endsAt;
  return last !== null && last.epochMilliseconds < end.epochMilliseconds ? last : end;
};

/** Tells loyalty of the points that were just promised, in the same unit. */
async function publishPoints(
  deps: PromotionsDependencies,
  context: CallContext,
  promised: readonly ReferralPointsRecord[],
  causedBy?: Id<'event'>,
): Promise<void> {
  if (promised.length === 0) return;
  await deps.outbox.append(
    context,
    promised.map(({ id, referralId, side, accountId, points, createdAt }) =>
      ReferralPointsEarned.record({
        aggregateId: id,
        aggregateVersion: 1,
        occurredAt: createdAt,
        payload: { earnedId: id, referralId, side, accountId, points },
      }),
    ),
    causedBy,
  );
}

/**
 * Gives both rewards in the unit that marks the referral rewarded: the coupons at once, the credits
 * as PENDING rows for the wallet call after the unit, and the points as an event loyalty gives them
 * from. In test mode the credits are only noted, and no coupon and no points are given. Answers the
 * credits; a coupon that cannot be made fails the whole unit.
 */
export async function reserveRewards(
  deps: PromotionsDependencies,
  context: CallContext,
  settings: PromotionsSettings,
  referral: ReferralRecord,
  orderId: Id<'Order'>,
  pay: ReferralPay,
  now: Temporal.Instant,
  causedBy?: Id<'event'>,
): Promise<Result<readonly CreditRecord[], null>> {
  const { market } = context;
  const record = pay.mode === 'RECORD';
  const sides = [
    {
      kind: 'REFERRER_REWARD' as const,
      key: 'referrer' as const,
      recipient: referral.referrerAccountId,
      reward: pay.referrer,
    },
    {
      kind: 'REFEREE_REWARD' as const,
      key: 'referee' as const,
      recipient: referral.refereeAccountId,
      reward: pay.referee,
    },
  ];
  const credits: CreditRecord[] = [];
  const reserved: ChangedCredit[] = [];
  const promised: ReferralPointsRecord[] = [];
  for (const { kind, key, recipient, reward } of sides) {
    if (reward.creditMinor !== null) {
      const credit: CreditRecord = {
        id: deps.ids.next<'PromotionCredit'>(),
        promotionId: referral.promotionId,
        kind,
        recipientAccountId: recipient,
        orderId,
        sourceKind: 'REFERRAL',
        sourceId: referral.id,
        amountMinor: reward.creditMinor,
        currency: settings.currency,
        status: record ? 'RECORDED' : 'PENDING',
        failureCode: null,
        walletJournalId: null,
        idempotencyKey: creditKey(kind, referral.id),
        createdAt: now,
        settledAt: record ? now : null,
        grantAfter: null,
        earnedOn: null,
      };
      credits.push(credit);
      // A note made by an earlier attempt (a crash before the event was recorded) stays as it is.
      const inserted = (await deps.credits.insert(market, credit)) === 'inserted';
      if (inserted && !record) reserved.push({ credit, change: 'reserved' });
    }
    if (reward.coupon !== null && !record) {
      const promotion = await deps.promotions.find(market, reward.coupon.promotionId);
      if (promotion === null) return err(null);
      const terms: CouponTerms = {
        promotionId: promotion.id,
        customerAccountId: recipient,
        source: 'INVITE',
        sourceRef: referral.id,
        issueKey: referralCouponKey(referral.id, key),
        maxUses: 1,
        amountMinor: reward.coupon.amountMinor,
        capMinor: null,
        endsAt: couponEnd(reward.coupon, promotion, now),
      };
      const given = await grantCouponInUnit(deps, context, settings, terms, null);
      if (!given.ok) return err(null);
    }
    if (reward.points !== null && !record) {
      const earned = {
        id: deps.ids.next<'ReferralPoints'>(),
        referralId: referral.id,
        side: key,
        accountId: recipient,
        points: reward.points.count,
        createdAt: now,
      };
      const inserted = await deps.referralPoints.insert(market, earned);
      if (inserted === 'inserted') promised.push(earned);
    }
  }
  await publishCreditChanges(deps, context, reserved, causedBy);
  await publishPoints(deps, context, promised, causedBy);
  return ok(credits);
}

/** {@link readProgram} under the lock; `busy` when the row moved under the reader (try again). */
export async function lockProgram(
  deps: PromotionsDependencies,
  context: CallContext,
  referral: ReferralRecord,
): Promise<ReferralProgram | null | 'busy'> {
  const read = await locked(() => readProgram(deps, context, referral, true));
  return read.ok ? read.value : 'busy';
}
