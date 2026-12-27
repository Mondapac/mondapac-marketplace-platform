import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import { CouponCancelled, CouponGranted, auditCode } from '../domain/audit';
import {
  couponCodeText,
  couponEndsAt,
  couponReference,
  couponStateOf,
  shownReward,
  withCouponTerms,
  type CouponRecord,
  type CouponReward,
  type CouponSource,
  type CouponState,
} from '../domain/coupon';
import { budgetUsedUp } from '../domain/display-status';
import { goodsKindsOf } from '../domain/goods-target';
import {
  instantOf,
  MAX_USES_PER_CODE,
  platformExposure,
  type PromotionRecord,
  taxAllowsPromotion,
} from '../domain/promotion';
import {
  ownLimitOf,
  savedCodeReference,
  savedCodeStateOf,
  type SavedCodeRecord,
} from '../domain/saved-code';
import { isOpenAt } from '../domain/promotion-hours';
import type { ConsumedStepUp } from '../../../platform/authz';
import { adminAccountId, checkoutCustomerOf } from './caller';
import type { PromotionsFailure } from './failures';
import { activeSettings } from './market-switch';
import type { PromotionsSettings } from './ports/promotions-policy';
import type { PromotionsDependencies } from './promotions-dependencies';
import { auditMoney, locked, spendPlatformFundingProof } from './shared';

const logger = new Logger('PromotionsCoupons');

// Personal coupons (marketing phase 1, PR 1.2): giving one to a customer, taking it back, and the
// lists of the customer and of an admin. Using one is not here: a coupon goes through the quote and
// the redemption as a code does (quote-flow, redemption-flow).

/** The coupons one answer shows at most: a page for an admin, the newest ones for the customer. */
const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;
export const MAX_OWN = 200;
const ISSUE_KEY = /^[A-Za-z0-9:_-]{8,100}$/;

export const invalid = (path: string, code: string): PromotionsFailure => ({
  code: 'validation.failed',
  fields: [{ path, code }],
});

export const idOf = <T extends string>(raw: unknown): Id<T> | null => {
  const parsed = typeof raw === 'string' ? parseId<T>(raw) : null;
  return parsed !== null && parsed.ok ? parsed.value : null;
};

export { ISSUE_KEY };

export interface GrantCouponInput {
  readonly promotionId?: unknown;
  readonly customerAccountId?: unknown;
  /** How many orders may use the coupon; 1 when left out. */
  readonly maxUses?: unknown;
  /** Takes this much off (minor units, digits) instead of the promotion's fixed amount. */
  readonly amountMinor?: unknown;
  readonly endsAt?: unknown;
  /** The caller's key: the same key gives the same coupon, never a second one. */
  readonly issueKey?: unknown;
}

/** A coupon with the promotion that says what it gives. */
export interface CouponView {
  readonly coupon: CouponRecord;
  readonly promotion: PromotionRecord;
  readonly state: CouponState;
}

/** The checked wish for one coupon. */
export interface CouponTerms {
  readonly promotionId: Id<'Promotion'>;
  readonly customerAccountId: Id<'Account'>;
  readonly source: CouponSource;
  readonly sourceRef: string | null;
  readonly issueKey: string;
  readonly maxUses: number;
  readonly amountMinor: bigint | null;
  /** The most one use takes off, however the promotion is edited later; null for no own cap. */
  readonly capMinor: bigint | null;
  /** The coupon's own minimum spend; absent or null for the promotion's. */
  readonly minSpendMinor?: bigint | null;
  /** One free delivery, instead of an amount off the goods. */
  readonly freeDelivery?: boolean;
  readonly endsAt: Temporal.Instant | null;
}

/** What an admin asks for with a gift coupon. */
export type CouponWish = Pick<
  CouponTerms,
  'promotionId' | 'customerAccountId' | 'issueKey' | 'maxUses' | 'amountMinor' | 'endsAt'
>;

const viewOf = (
  coupon: CouponRecord,
  promotion: PromotionRecord,
  now: Temporal.Instant,
): CouponView => ({ coupon, promotion, state: couponStateOf(coupon, promotion, now) });

export function couponWishOf(input: GrantCouponInput): Result<CouponWish, PromotionsFailure> {
  const promotionId = idOf<'Promotion'>(input?.promotionId);
  if (promotionId === null) return err(invalid('promotionId', 'value'));
  const customerAccountId = idOf<'Account'>(input?.customerAccountId);
  if (customerAccountId === null) return err(invalid('customerAccountId', 'value'));
  const maxUses = input?.maxUses ?? 1;
  if (
    typeof maxUses !== 'number' ||
    !Number.isInteger(maxUses) ||
    maxUses < 1 ||
    maxUses > MAX_USES_PER_CODE
  ) {
    return err(invalid('maxUses', 'value'));
  }
  const amount = input?.amountMinor ?? null;
  if (amount !== null && (typeof amount !== 'string' || !/^[1-9][0-9]{0,17}$/.test(amount))) {
    return err(invalid('amountMinor', 'value'));
  }
  const rawEnd = input?.endsAt ?? null;
  const endsAt = rawEnd === null ? null : instantOf(rawEnd);
  if (rawEnd !== null && endsAt === null) return err(invalid('endsAt', 'value'));
  const issueKey = input?.issueKey;
  if (typeof issueKey !== 'string' || !ISSUE_KEY.test(issueKey)) {
    return err(invalid('issueKey', 'value'));
  }
  return ok({
    promotionId,
    customerAccountId,
    issueKey,
    maxUses,
    amountMinor: amount === null ? null : BigInt(amount),
    endsAt,
  });
}

/** The most the platform can lose on the coupon: every use at its full value, within the budget. */
function exposureOf(promotion: PromotionRecord, terms: CouponTerms): bigint {
  const { reward, capMinor } = withCouponTerms(promotion, terms);
  const perUse = reward.kind === 'FIXED' ? reward.amount : capMinor;
  const whole = perUse === null ? promotion.budgetMinor : perUse * BigInt(terms.maxUses);
  const atStake =
    whole !== null && promotion.budgetMinor !== null && promotion.budgetMinor < whole
      ? promotion.budgetMinor
      : whole;
  return platformExposure(promotion.funding, promotion.platformSplitBps, atStake);
}

/** Why the promotion cannot give this coupon now, or null: the checks before anything is written. */
export function couponRefusal(
  promotion: PromotionRecord,
  terms: Pick<CouponTerms, 'amountMinor' | 'endsAt'> &
    Partial<Pick<CouponTerms, 'source' | 'freeDelivery'>>,
  settings: PromotionsSettings,
  now: Temporal.Instant,
): PromotionsFailure | null {
  // What the platform keeps for the coupons of points gives those, whose amount is their own, and only
  // those: no person gives a coupon of it.
  const isForPoints = promotion.systemPurpose === 'POINTS_REWARD';
  if (isForPoints !== (terms.source === 'POINTS')) return { code: 'promotions.invalid-state' };
  // The coupon has its own customer, so a promotion for the members of a group has no place here.
  if (
    promotion.type !== 'BATCH_CODE' ||
    promotion.status !== 'ACTIVE' ||
    promotion.segmentKind !== null
  ) {
    return { code: 'promotions.invalid-state' };
  }
  const isOver = (end: Temporal.Instant | null) =>
    end !== null && end.epochMilliseconds <= now.epochMilliseconds;
  if (isOver(promotion.endsAt)) return { code: 'promotions.invalid-state' };
  if (isOver(terms.endsAt)) return invalid('endsAt', 'past');
  if (
    terms.endsAt !== null &&
    promotion.endsAt !== null &&
    terms.endsAt.epochMilliseconds > promotion.endsAt.epochMilliseconds
  ) {
    return invalid('endsAt', 'after-promotion');
  }
  if (terms.amountMinor !== null && !isForPoints) {
    if (promotion.reward.kind !== 'FIXED') return invalid('amountMinor', 'not-allowed');
    if (terms.amountMinor > promotion.reward.amount) return invalid('amountMinor', 'too-much');
  }
  if (
    promotion.funding !== 'SELLER' &&
    !taxAllowsPromotion(settings.rules, {
      type: promotion.type,
      oneDelivery: terms.freeDelivery === true,
    }) &&
    !promotion.testMode
  ) {
    return { code: 'promotions.tax-ruling-pending' };
  }
  return null;
}

/**
 * Gives one coupon, inside the caller's read-write unit. The caller has checked that the account is
 * a customer of the Market. The promotion is locked, so that two calls with one key meet here and
 * the second gets the first one's coupon; a pack is several calls with a key of its own each and one
 * `sourceRef`. Platform money needs the Market's tax ruling: without it only a coupon of a promotion
 * in test mode can be given, and that coupon stays good for test orders only.
 */
export async function grantCouponInUnit(
  deps: PromotionsDependencies,
  context: CallContext,
  settings: PromotionsSettings,
  terms: CouponTerms,
  grantedByAccountId: Id<'Account'> | null,
  /** The fresh two-step proof the caller has spent already in this unit; null when it has not. */
  spentProof: ConsumedStepUp | null = null,
): Promise<Result<CouponView, PromotionsFailure>> {
  const { market } = context;
  const now = deps.clock.now();
  // Fail closed without the pepper that keys the stored hashes, as for every generated code.
  if (!deps.codeCrypto.available) return err({ code: 'promotions.unavailable' });
  const lock = await locked(() => deps.promotions.findForUpdate(market, terms.promotionId));
  if (!lock.ok) return lock;
  const promotion = lock.value;
  if (promotion === null) return err({ code: 'promotions.not-found' });

  const before = await deps.coupons.findByIssueKey(market, terms.source, terms.issueKey);
  if (before !== null) {
    return isSameWish(before, terms)
      ? ok(viewOf(before, promotion, now))
      : err(invalid('issueKey', 'taken'));
  }

  const refused = couponRefusal(promotion, terms, settings, now);
  if (refused !== null) return err(refused);

  let proof: ConsumedStepUp | null = spentProof;
  if (
    proof === null &&
    grantedByAccountId !== null &&
    exposureOf(promotion, terms) > settings.rules.platformBudgetStepUpMinor
  ) {
    const spent = await spendPlatformFundingProof(deps, context);
    if (!spent.ok) return spent;
    proof = spent.value;
  }

  const id = deps.ids.next<'Coupon'>();
  const coupon: CouponRecord = {
    ...terms,
    id,
    codeHash: deps.codeCrypto.hash(couponCodeText(id)),
    testMode: promotion.testMode,
    grantedAt: now,
    grantedByAccountId,
    cancelledAt: null,
    cancelledByAccountId: null,
    cancelReason: null,
    uses: 0,
    confirmedUses: 0,
  };
  // The same key at the same moment for another promotion: this unit writes nothing.
  if ((await deps.coupons.insert(market, coupon)) === 'duplicate') {
    return err(invalid('issueKey', 'taken'));
  }
  await deps.audit.record(
    context,
    CouponGranted.entry(id, {
      after: {
        promotionId: promotion.id,
        customerAccountId: terms.customerAccountId,
        source: auditCode(terms.source),
        maxUses: terms.maxUses,
        amount: auditMoney(terms.amountMinor, promotion.currency),
        cap: auditMoney(terms.capMinor, promotion.currency),
        minSpend: auditMoney(terms.minSpendMinor ?? null, promotion.currency),
        freeDelivery: terms.freeDelivery === true,
        endsAt: terms.endsAt,
        testMode: coupon.testMode,
        stepUpSessionId: proof?.sessionId ?? null,
        stepUpVerifiedAt: proof?.verifiedAt ?? null,
      },
    }),
  );
  return ok(viewOf(coupon, promotion, now));
}

const isSameWish = (coupon: CouponRecord, terms: CouponTerms): boolean =>
  coupon.promotionId === terms.promotionId &&
  coupon.customerAccountId === terms.customerAccountId &&
  coupon.sourceRef === terms.sourceRef &&
  coupon.maxUses === terms.maxUses &&
  coupon.amountMinor === terms.amountMinor &&
  coupon.capMinor === terms.capMinor &&
  (coupon.minSpendMinor ?? null) === (terms.minSpendMinor ?? null) &&
  (coupon.freeDelivery ?? false) === (terms.freeDelivery ?? false) &&
  (coupon.endsAt?.epochMilliseconds ?? null) === (terms.endsAt?.epochMilliseconds ?? null);

/** Nobody gives a coupon to themselves; an account that cannot be compared is refused too. */
export async function ownAccountRefusal(
  deps: Pick<PromotionsDependencies, 'customerAccounts'>,
  context: CallContext,
  customerAccountId: Id<'Account'>,
): Promise<PromotionsFailure | null> {
  const own = await deps.customerAccounts.isOwnAccount(context, customerAccountId);
  if (own === 'other') return null;
  return { code: own === 'own' ? 'promotions.own-account' : 'promotions.unavailable' };
}

/**
 * An admin takes a coupon back: no order can take it from now on. An order that holds it keeps its
 * discount, so a coupon with every use in a paid order cannot be cancelled. Cancelling twice is one
 * cancellation. Works while promotions are off, so that a mistake can always be stopped.
 */
export async function cancelCoupon(
  deps: PromotionsDependencies,
  context: CallContext,
  input: { readonly couponId?: unknown },
): Promise<Result<CouponView, PromotionsFailure>> {
  const adminId = adminAccountId(context);
  if (adminId === null) return err({ code: 'access.denied' });
  const id = idOf<'Coupon'>(input?.couponId);
  if (id === null) return err(invalid('couponId', 'value'));
  const now = deps.clock.now();
  return deps.unitOfWork.run<CouponView, PromotionsFailure>(context.market, async () => {
    const lock = await locked(() => deps.coupons.findForUpdate(context.market, id));
    if (!lock.ok) return lock;
    const coupon = lock.value;
    const promotion =
      coupon === null ? null : await deps.promotions.find(context.market, coupon.promotionId);
    if (coupon === null || promotion === null) return err({ code: 'promotions.not-found' });
    if (coupon.cancelledAt !== null) return ok(viewOf(coupon, promotion, now));
    if (couponStateOf(coupon, promotion, now) === 'used') {
      return err({ code: 'promotions.invalid-state' });
    }
    const apology = (await deps.apologies.ofCoupons(context.market, [id])).get(id);
    if (await deps.coupons.cancel(context.market, id, adminId, now)) {
      await deps.audit.record(
        context,
        CouponCancelled.entry(id, {
          after: {
            promotionId: coupon.promotionId,
            customerAccountId: coupon.customerAccountId,
            uses: coupon.uses,
            source: auditCode(coupon.source),
            orderId: apology?.orderId ?? null,
          },
        }),
      );
    }
    const after = await deps.coupons.find(context.market, id);
    return ok(viewOf(after ?? coupon, promotion, now));
  });
}

export interface CouponPage {
  readonly items: readonly CouponView[];
  /** Pass as `after` for the next page; null on the last page. */
  readonly next: Id<'Coupon'> | null;
}

/** A customer's coupons with their promotions, newest first. Inside the caller's unit. */
export async function readCoupons(
  deps: PromotionsDependencies,
  context: CallContext,
  accountId: Id<'Account'>,
  limit: number,
  after: Id<'Coupon'> | null,
  now: Temporal.Instant,
): Promise<CouponView[]> {
  const coupons = await deps.coupons.listOf(context.market, accountId, limit, after);
  const promotions = new Map(
    (
      await deps.promotions.findMany(context.market, [
        ...new Set(coupons.map((coupon) => coupon.promotionId)),
      ])
    ).map((promotion) => [promotion.id, promotion]),
  );
  return coupons.flatMap((coupon) => {
    const promotion = promotions.get(coupon.promotionId);
    return promotion === undefined ? [] : [viewOf(coupon, promotion, now)];
  });
}

/** One customer's coupons, newest first, a page at a time (the admin customer page). A read: it works while the Market switch is off. */
export async function listCouponsOfCustomer(
  deps: PromotionsDependencies,
  context: CallContext,
  input: {
    readonly customerAccountId?: unknown;
    readonly limit?: unknown;
    readonly after?: unknown;
  },
): Promise<Result<CouponPage, PromotionsFailure>> {
  if (adminAccountId(context) === null) return err({ code: 'access.denied' });
  if (deps.policy.settings(context.market) === null) return err({ code: 'promotions.unavailable' });
  const accountId = idOf<'Account'>(input?.customerAccountId);
  if (accountId === null) return err(invalid('customerAccountId', 'value'));
  const limit = input?.limit ?? DEFAULT_LIMIT;
  if (typeof limit !== 'number' || !Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
    return err(invalid('limit', 'value'));
  }
  const after = input?.after === undefined ? null : idOf<'Coupon'>(input.after);
  if (input?.after !== undefined && after === null) return err(invalid('after', 'value'));
  const now = deps.clock.now();
  return deps.unitOfWork.run<CouponPage, PromotionsFailure>(
    context.market,
    async () => {
      const read = await readCoupons(deps, context, accountId, limit + 1, after, now);
      const items = read.slice(0, limit);
      return ok({ items, next: read.length > limit ? items[items.length - 1]!.coupon.id : null });
    },
    { readOnly: true },
  );
}

/**
 * A coupon, or a code the customer has added, as its owner sees it. The promotion's name, its budget
 * and who gave it are not in it.
 */
export interface MyCoupon {
  readonly id: Id<'Coupon'> | Id<'SavedCode'>;
  readonly kind: 'coupon' | 'code';
  /** What the cart sends as its code to use it. */
  readonly use: string;
  /** The text of an added public code; null for the others, whose text is not kept. */
  readonly code: string | null;
  readonly state: CouponState;
  readonly reward: CouponReward;
  readonly currency: string;
  readonly capMinor: bigint | null;
  readonly minSpendMinor: bigint | null;
  readonly endsAt: Temporal.Instant | null;
  /** How many of this customer's orders may use it; null for no limit of their own. */
  readonly maxUses: number | null;
  readonly uses: number;
  /** Good for some goods or some shops only. */
  readonly limitedItems: boolean;
  /** The one shop it is good at: the seller whose it is, or the only one it names. */
  readonly sellerId: Id<'Seller'> | null;
}

/** Whether the promotion gives anything now: not paused, started, in its hours, its money allowed. */
export const isInUse = (
  promotion: PromotionRecord,
  settings: PromotionsSettings,
  now: Temporal.Instant,
): boolean =>
  promotion.status === 'ACTIVE' &&
  promotion.startsAt.epochMilliseconds <= now.epochMilliseconds &&
  isOpenAt(promotion.hours, now) &&
  (promotion.funding === 'SELLER' || taxAllowsPromotion(settings.rules, promotion));

/** Good for some goods or some shops only. */
export const isLimited = (promotion: PromotionRecord): boolean =>
  goodsKindsOf(promotion).length > 0 || promotion.sellerIds.length > 0;

/**
 * The signed-in customer's own coupons and added codes, newest first. An empty list while promotions
 * are off. What is left out: see {@link myCouponsOf}.
 */
export async function listMyCoupons(
  deps: PromotionsDependencies,
  context: CallContext,
): Promise<Result<{ readonly coupons: readonly MyCoupon[] }, PromotionsFailure>> {
  const accountId = checkoutCustomerOf(context);
  if (accountId === null) return err({ code: 'access.denied' });
  const switched = await activeSettings(deps, context);
  if (!switched.ok) {
    return switched.error.code === 'promotions.disabled' ? ok({ coupons: [] }) : switched;
  }
  const now = deps.clock.now();
  return deps.unitOfWork.run<{ readonly coupons: readonly MyCoupon[] }, PromotionsFailure>(
    context.market,
    async () => {
      const views = await readCoupons(deps, context, accountId, MAX_OWN, null, now);
      const saved = await deps.savedCodes.listOf(context.market, accountId, MAX_OWN);
      const coupons = await myCouponsOf(
        deps,
        context,
        switched.value,
        accountId,
        views,
        saved,
        now,
      );
      return ok({ coupons: coupons.slice(0, MAX_OWN) });
    },
    { readOnly: true },
  );
}

/**
 * One customer's coupons and added codes as they see them, newest first, inside the caller's unit.
 * One of a test is never shown, and one that is ready but whose promotion cannot be used now (paused,
 * not started, outside its hours, the tax ruling open) is left out until it can. One whose promotion has spent its
 * budget or its uses is `ended`, as the cart says too.
 */
export async function myCouponsOf(
  deps: PromotionsDependencies,
  context: CallContext,
  settings: PromotionsSettings,
  accountId: Id<'Account'>,
  views: readonly CouponView[],
  saved: readonly SavedCodeRecord[],
  now: Temporal.Instant,
): Promise<readonly MyCoupon[]> {
  const terms = new Map(
    (
      await deps.promotions.findMany(context.market, [
        ...new Set(saved.map((code) => code.promotionId)),
      ])
    ).map((promotion) => [promotion.id, promotion]),
  );
  const items = [
    ...views.map(({ coupon, promotion, state }) => ({
      id: coupon.id,
      kind: 'coupon' as const,
      use: couponReference(coupon.id),
      code: null,
      state,
      promotion: withCouponTerms(promotion, coupon),
      isTest: coupon.testMode || promotion.testMode,
      endsAt: couponEndsAt(coupon, promotion),
      maxUses: coupon.maxUses,
      uses: coupon.uses,
      since: coupon.grantedAt,
    })),
    ...saved.flatMap((code) => {
      const promotion = terms.get(code.promotionId);
      if (promotion === undefined) return [];
      return [
        {
          id: code.id,
          kind: 'code' as const,
          use: code.code ?? savedCodeReference(code.id),
          code: code.code,
          state: savedCodeStateOf(code, promotion, now),
          promotion,
          isTest: promotion.testMode,
          endsAt: promotion.endsAt,
          maxUses: ownLimitOf(code, promotion),
          uses: code.ownUses,
          since: code.savedAt,
        },
      ];
    }),
  ].sort((a, b) => b.since.epochMilliseconds - a.since.epochMilliseconds);
  const ids = [...new Set(items.map((item) => item.promotion.id))];
  const usage = await deps.promotions.usageOf(context.market, ids);
  const own = await deps.redemptions.customerUses(context.market, accountId, ids);
  return items.flatMap(({ promotion, isTest, ...item }) => {
    if (isTest || promotion.currency !== settings.currency) return [];
    const used = usage.get(promotion.id);
    const isSpent =
      budgetUsedUp({ ...promotion, spentMinor: used?.spentMinor ?? 0n }) ||
      (promotion.maxTotalUses !== null && (used?.usesCount ?? 0) >= promotion.maxTotalUses) ||
      (promotion.maxUsesPerCustomer !== null &&
        (own.get(promotion.id) ?? 0) >= promotion.maxUsesPerCustomer);
    const state = item.state === 'ready' && isSpent ? 'ended' : item.state;
    if (state === 'ready' && !isInUse(promotion, settings, now)) return [];
    return [
      {
        id: item.id,
        kind: item.kind,
        use: item.use,
        code: item.code,
        state,
        reward: shownReward(promotion),
        currency: promotion.currency,
        capMinor: promotion.capMinor,
        minSpendMinor: promotion.minSpendMinor,
        endsAt: item.endsAt,
        maxUses: item.maxUses,
        uses: item.uses,
        limitedItems: isLimited(promotion),
        sellerId:
          promotion.ownerSellerId ??
          (promotion.sellerIds.length === 1 ? promotion.sellerIds[0]! : null),
      },
    ];
  });
}

/**
 * Account deletion: the coupons of the customer that are still open end, apologies and gifts that
 * wait are closed and the notes of all of them are blanked. The rows stay, with the account's id only, as the
 * orders' discounts do. The added codes leave the account; a single-use one stays tied to it, so it
 * ends too. Safe to run twice.
 */
export async function forgetCouponOwner(
  deps: PromotionsDependencies,
  context: CallContext,
  input: { readonly accountId?: unknown },
): Promise<Result<{ readonly coupons: number }, PromotionsFailure>> {
  const accountId = idOf<'Account'>(input?.accountId);
  if (accountId === null) return err(invalid('accountId', 'value'));
  const now = deps.clock.now();
  return deps.unitOfWork.run<{ readonly coupons: number }, PromotionsFailure>(
    context.market,
    async () => {
      await deps.apologies.forgetCustomer(context.market, accountId, now);
      await deps.gifts.forgetCustomer(context.market, accountId, now);
      await deps.savedCodes.forget(context.market, accountId);
      return ok({
        coupons: await deps.coupons.cancelAllOf(context.market, accountId, 'ACCOUNT_DELETED', now),
      });
    },
  );
}

/** {@link forgetCouponOwner} after a commit: a failure is the caller's to log, never to throw. */
export async function forgetGone(
  deps: PromotionsDependencies,
  context: CallContext,
  accountId: Id<'Account'>,
): Promise<boolean> {
  try {
    return (await forgetCouponOwner(deps, context, { accountId })).ok;
  } catch {
    return false;
  }
}

/**
 * After the commit of what an admin gave a customer, or asked to give: an account that was deleted
 * meanwhile keeps nothing of it, no coupon and no note. The deletion ends the open coupons after it
 * erased the account, so one that still sees the account here comes to these too. The admin is told
 * the customer is not there, as if it had been seen before.
 *
 * An account that is only closed can be opened again, so it keeps its coupons.
 */
export async function keptByCustomer<T>(
  deps: PromotionsDependencies,
  context: CallContext,
  customerAccountId: Id<'Account'>,
  given: Result<T, PromotionsFailure>,
): Promise<Result<T, PromotionsFailure>> {
  if (!given.ok) return given;
  const { market, correlationId } = context;
  const account = await deps.customerAccounts.isStillThereForAdmin(context, customerAccountId);
  if (account === 'there') return given;
  const about = { marketId: market.marketId, correlationId };
  if (account === 'unknown') {
    logger.warn({ msg: 'promotions.coupon.owner-unknown', ...about });
    return given;
  }
  if (!(await forgetGone(deps, context, customerAccountId))) {
    logger.error({ msg: 'promotions.coupon.owner-not-forgotten', ...about });
  }
  return err(invalid('customerAccountId', 'not-found'));
}
