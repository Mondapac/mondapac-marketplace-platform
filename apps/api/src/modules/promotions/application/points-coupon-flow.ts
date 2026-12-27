import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type {
  MakePointsCouponAnswer,
  MakePointsCouponInput,
  PointsCouponGift,
} from '../contracts/promotions-points.facade';
import { PromotionCreated } from '../domain/audit';
import { isPast, type CouponRecord } from '../domain/coupon';
import { parseDraft, type PromotionRecord, taxAllowsPromotion } from '../domain/promotion';
import { checkoutCustomerOf } from './caller';
import { couponRefusal, forgetGone, grantCouponInUnit, idOf, invalid } from './coupon-flow';
import type { PromotionsFailure } from './failures';
import { activeSettings, isStillActive } from './market-switch';
import type { PromotionsSettings } from './ports/promotions-policy';
import type { PromotionsDependencies } from './promotions-dependencies';
import { auditTerms } from './shared';

const logger = new Logger('PromotionsPointsCoupons');

// Coupons made from points (marketing plan PR 6.3): money off, or one free delivery. A coupon needs a
// promotion to belong to, and nobody makes one for these: the platform keeps one per Market, made with
// the first coupon. It gives nothing of itself; every coupon carries its own amount and minimum spend.
// An admin can pause it, which stops new coupons and the ones buyers hold, and can change nothing else.

const PURPOSE = 'POINTS_REWARD';
/** What admins read in the lists. Not the program's name, which an admin chooses. */
const CARRIER_NAME = 'Points rewards';
const MAX_DAYS = 365;

/** Why the Market gives no such coupon now; null when it does. `carrier` null: not made yet. */
function giftRefusal(
  settings: PromotionsSettings,
  carrier: PromotionRecord | null,
  gift: PointsCouponGift,
  now: Temporal.Instant,
): string | null {
  const freeDelivery = gift.kind === 'FREE_DELIVERY';
  if (!taxAllowsPromotion(settings.rules, { type: 'BATCH_CODE', oneDelivery: freeDelivery })) {
    return 'promotions.tax-ruling-pending';
  }
  const most = settings.pointsRewardMaxMinor;
  if (most === null || gift.minSpendMinor < 0n) return 'promotions.not-offered';
  if (gift.kind === 'AMOUNT' && (gift.amountMinor < 1n || gift.amountMinor > most)) {
    return 'promotions.not-offered';
  }
  if (carrier === null) return null;
  if (carrier.currency !== settings.currency) return 'promotions.not-offered';
  const terms = { source: 'POINTS' as const, amountMinor: null, freeDelivery, endsAt: null };
  return couponRefusal(carrier, terms, settings, now)?.code ?? null;
}

/** Which of these the signed-in customer could be given now. */
export async function canGivePointsCoupons(
  deps: PromotionsDependencies,
  context: CallContext,
  gifts: readonly PointsCouponGift[],
): Promise<Result<readonly boolean[], PromotionsFailure>> {
  if (checkoutCustomerOf(context) === null) return err({ code: 'access.denied' });
  const none = gifts.map(() => false);
  const switched = await activeSettings(deps, context);
  if (!switched.ok) return switched.error.code === 'promotions.disabled' ? ok(none) : switched;
  if (!deps.codeCrypto.available) return ok(none);
  const carrier = await deps.unitOfWork.run<PromotionRecord | null, PromotionsFailure>(
    context.market,
    async () => ok(await deps.promotions.findByPurpose(context.market, PURPOSE)),
    { readOnly: true },
  );
  if (!carrier.ok) return carrier;
  const now = deps.clock.now();
  return ok(gifts.map((gift) => giftRefusal(switched.value, carrier.value, gift, now) === null));
}

/**
 * Makes the coupon of one redemption, once. The redemption is looked up before anything that may have
 * changed since, so a repeat answers the coupon it made, also while promotions are off. A refusal is
 * given only where nothing was written; whatever is unclear is an error, and the caller asks again.
 */
export async function makePointsCoupon(
  deps: PromotionsDependencies,
  context: CallContext,
  input: MakePointsCouponInput,
): Promise<Result<MakePointsCouponAnswer, PromotionsFailure>> {
  const redemptionId = idOf<'PointsRedemption'>(input?.redemptionId);
  if (redemptionId === null) return err(invalid('redemptionId', 'value'));
  const accountId = idOf<'Account'>(input.accountId);
  if (accountId === null) return err(invalid('accountId', 'value'));
  const { market } = context;

  const find = () =>
    deps.unitOfWork.run<CouponRecord | null, PromotionsFailure>(
      market,
      async () => ok(await deps.coupons.findByIssueKey(market, 'POINTS', redemptionId)),
      { readOnly: true },
    );
  const answerFor = (coupon: CouponRecord) =>
    coupon.customerAccountId === accountId
      ? given(deps, context, accountId, coupon.id)
      : Promise.resolve(err(invalid('accountId', 'mismatch')));
  const before = await find();
  if (!before.ok) return before;
  if (before.value !== null) return answerFor(before.value);

  const answer = await tryToMake(deps, context, input, accountId, redemptionId);
  if (!answer.ok || answer.value.outcome === 'made') return answer;
  // An earlier try that was slow may have made it since: then the coupon is the answer, not the refusal.
  const since = await find();
  if (!since.ok) return since;
  return since.value === null ? answer : answerFor(since.value);
}

async function tryToMake(
  deps: PromotionsDependencies,
  context: CallContext,
  input: MakePointsCouponInput,
  accountId: Id<'Account'>,
  redemptionId: Id<'PointsRedemption'>,
): Promise<Result<MakePointsCouponAnswer, PromotionsFailure>> {
  const { market } = context;
  const { gift, days, requestedAt, currency } = input;
  const switched = await activeSettings(deps, context, 'unavailable');
  if (!switched.ok) return refuseWhenOff(switched.error);
  const settings = switched.value;
  // Without the key of the stored hashes nothing can be made until it is back.
  if (!deps.codeCrypto.available) return err({ code: 'promotions.unavailable' });
  if (currency !== settings.currency || !Number.isInteger(days) || days < 1 || days > MAX_DAYS) {
    return refused('promotions.not-offered');
  }
  // From when the buyer asked, so a late repeat gives neither more nor less time.
  const endsAt = requestedAt.add({ hours: days * 24 });
  const now = deps.clock.now();
  if (isPast(endsAt, now)) return refused('promotions.too-late');

  const written = await deps.unitOfWork.run<
    Id<'Coupon'> | { readonly reason: string },
    PromotionsFailure
  >(market, async () => {
    if (!(await isStillActive(deps, context))) return ok({ reason: 'promotions.disabled' });
    const found = await deps.promotions.findByPurpose(market, PURPOSE);
    const reason = giftRefusal(settings, found, gift, now);
    if (reason !== null) return ok({ reason });
    const carrier = found ?? (await makeCarrier(deps, context, settings));
    if (carrier === null) return err({ code: 'promotions.unavailable' });
    // Locks the promotion and looks the redemption up once more: two calls at once meet there.
    const coupon = await grantCouponInUnit(
      deps,
      context,
      settings,
      {
        promotionId: carrier.id,
        customerAccountId: accountId,
        source: 'POINTS',
        sourceRef: redemptionId,
        issueKey: redemptionId,
        maxUses: 1,
        amountMinor: gift.kind === 'AMOUNT' ? gift.amountMinor : null,
        capMinor: null,
        minSpendMinor: gift.minSpendMinor > 0n ? gift.minSpendMinor : null,
        freeDelivery: gift.kind === 'FREE_DELIVERY',
        endsAt,
      },
      null,
    );
    return coupon.ok ? ok(coupon.value.coupon.id) : coupon;
  });
  if (!written.ok) return written;
  return typeof written.value === 'string'
    ? given(deps, context, accountId, written.value)
    : refused(written.value.reason);
}

const refused = (reason: string): Result<MakePointsCouponAnswer, never> =>
  ok({ outcome: 'refused', reason });

/** Off is the Market's choice, and nothing is made; a switch that cannot be read says nothing. */
const refuseWhenOff = (
  error: PromotionsFailure,
): Result<MakePointsCouponAnswer, PromotionsFailure> =>
  error.code === 'promotions.disabled' ? refused(error.code) : err(error);

/**
 * After the commit: an account that was erased meanwhile keeps no coupon. The deletion ends the open
 * coupons after it erased the account, so one that still sees the account here comes to this one too.
 * While that cannot be told, the caller asks again, and the repeat looks once more.
 */
async function given(
  deps: PromotionsDependencies,
  context: CallContext,
  accountId: Id<'Account'>,
  couponId: Id<'Coupon'>,
): Promise<Result<MakePointsCouponAnswer, PromotionsFailure>> {
  const account = await deps.customerAccounts.isStillThere(context, accountId);
  if (account === 'unknown') return err({ code: 'promotions.unavailable' });
  if (account === 'erased' && !(await forgetGone(deps, context, accountId))) {
    logger.error({
      msg: 'promotions.points-coupon.owner-not-forgotten',
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return err({ code: 'promotions.unavailable' });
  }
  return ok({ outcome: 'made', couponId });
}

/** The Market's promotion for these coupons, made in the caller's unit; the other call's, if it won. */
async function makeCarrier(
  deps: PromotionsDependencies,
  context: CallContext,
  settings: PromotionsSettings,
): Promise<PromotionRecord | null> {
  const now = deps.clock.now();
  const parsed = parseDraft({
    type: 'BATCH_CODE',
    name: CARRIER_NAME,
    funding: 'PLATFORM',
    startsAt: now.toString(),
    // The buyer paid for the amount with points, so the order's commission does not cut it.
    specialCampaign: true,
    // Never given: a coupon has its own. The least there is, should one ever have none.
    reward: { kind: 'FIXED', amountMinor: '1' },
  });
  if (!parsed.ok) throw new Error('The promotion of the points coupons is malformed.');
  const record: PromotionRecord = {
    ...parsed.value,
    startsAt: now,
    hours: null,
    id: deps.ids.next<'Promotion'>(),
    status: 'ACTIVE',
    ownerSellerId: null,
    currency: settings.currency,
    priorApproved: true,
    pausedBy: null,
    systemPurpose: PURPOSE,
    createdByAccountId: null,
    createdAt: now,
    updatedAt: now,
  };
  if ((await deps.promotions.insert(context.market, record)) === 'inserted') {
    await deps.audit.record(
      context,
      PromotionCreated.entry(record.id, {
        after: { ...auditTerms(record), stepUpSessionId: null, stepUpVerifiedAt: null },
      }),
    );
    return record;
  }
  return deps.promotions.findByPurpose(context.market, PURPOSE);
}
