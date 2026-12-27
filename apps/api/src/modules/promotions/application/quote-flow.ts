import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type {
  CartQuote,
  CodeRefusal,
  GiftOffer,
  LinePackDate,
  QuoteRequest,
  QuoteResult,
} from '../contracts/promotions.facade';
import { audienceAllows, calculateDiscounts, validatePhase2 } from '../domain/calculation/engine';
import { giftOffersOf, type GiftOffer as CalculatedGift } from '../domain/calculation/gift-offers';
import { couponIdOf, isCouponOver, withCouponTerms, type CouponRecord } from '../domain/coupon';
import { savedCodeIdOf } from '../domain/saved-code';
import { wholeDaysBetween } from '../domain/credit';
import type {
  Audience,
  CalculationInput,
  CalculationPromotion,
  CustomerFacts,
} from '../domain/calculation/types';
import {
  CODE_TYPES,
  isCreditType,
  isShopHistorySegment,
  layerOfRecord,
  normaliseCode,
  platformShareBps,
  type DiscountType,
  type PromotionRecord,
  type PromotionRules,
  type PromotionTaxTopic,
  taxAllows,
  taxAllowsPromotion,
} from '../domain/promotion';
import {
  coveredProductIds,
  coversProduct,
  NO_GOODS_FACTS,
  type GoodsFacts,
} from '../domain/goods-target';
import type { PromotionsFailure } from './failures';
import { adminAccountId } from './caller';
import { buyerDiscountsOf, codeRefusalOf, NOT_USABLE, refuse } from './code-answer';
import { giftsOnSale } from './gift-product';
import { readGoodsFacts } from './goods-facts';
import { activeSettings } from './market-switch';
import { budgetMonthOf, limitedUnitsByLine } from '../domain/redemption';
import type { BatchCodeRecord } from './ports/batch-code.repository';
import type { UsageRecord } from './ports/promotion.repository';
import type { FirstOrderSettings, PromotionsSettings } from './ports/promotions-policy';
import { loadFreeShippingTerms, type FreeShippingTerms } from './free-delivery-flow';
import type { PromotionsDependencies } from './promotions-dependencies';
import { effectiveFirstOrder } from './admin-settings-flow';

// The quote: the server-side calculation of the discounts of one cart (promotions package T1).
// The caller supplies the cart as the platform knows it (prices from pricing, never from the
// browser); this reads the live promotions of the Market and runs the pure calculation. With the
// Market switch off, or no promotions settings, it returns the cart with no discount.

const MAX_LINES = 100;
const MAX_SHIPPING = 50;

/** What a quote knows about a promotion beyond its stored terms. */
export interface PromotionExtras {
  /** The units a limited promotion (flash sale) may still discount; absent for no limit. */
  readonly unitLimit?: number;
  /** The entered generated code this promotion answers to, and whether no use of it is left. */
  readonly code?: string;
  readonly codeUsed?: boolean;
  /** Which categories, brands and collections the products of the cart are in. */
  readonly goods?: GoodsFacts;
}

/**
 * The largest share of a line a discount paid by the seller may take off: the Market's seller
 * maximum, and until an admin has approved it the approval threshold too.
 */
export const sellerShareCapBps = (
  record: Pick<PromotionRecord, 'priorApproved'>,
  { rules }: PromotionsSettings,
): number =>
  record.priorApproved
    ? rules.sellerMaxDiscountBps
    : Math.min(rules.sellerMaxDiscountBps, rules.priorApprovalDiscountBps);

/** A stored promotion that is a discount (the credit types never reach the calculation). */
export type DiscountRecord = PromotionRecord & { readonly type: DiscountType };
export const isDiscount = (record: PromotionRecord): record is DiscountRecord =>
  !isCreditType(record.type);

/**
 * Who a customer-group or store-follower promotion, or a code for one group, is for. A row without
 * the terms it needs has no audience here and is left out of the quote by the caller.
 */
export function audienceOf(record: PromotionRecord): Audience | null {
  if (record.type === 'STORE_FOLLOWER') return { kind: 'STORE_FOLLOWER' };
  if (CODE_TYPES.includes(record.type)) {
    const groupId = manualGroupOf(record);
    return groupId === null ? null : { kind: 'MANUAL_GROUP', groupId };
  }
  if (record.type !== 'CUSTOMER_GROUP') return null;
  if (record.segmentKind === 'RETURNING_CUSTOMER' && record.segmentMinDays !== null) {
    return { kind: 'RETURNING_CUSTOMER', minDaysSinceLastOrder: record.segmentMinDays };
  }
  if (record.segmentKind === 'DELIVERY_ZONE' && record.zones.length > 0) {
    return { kind: 'DELIVERY_ZONE', zones: record.zones };
  }
  if (record.segmentKind === 'MANUAL_GROUP' && record.segmentGroupId !== null) {
    return { kind: 'MANUAL_GROUP', groupId: record.segmentGroupId };
  }
  // A seller's own discount for its own customers; a platform row could not mean anything.
  if (record.ownerSellerId === null) return null;
  if (record.segmentKind === 'SELLER_EXCLUSIVE') return { kind: 'SELLER_EXCLUSIVE' };
  if (record.segmentKind === 'SELLER_NEW') return { kind: 'SELLER_NEW' };
  if (record.segmentKind === 'SELLER_RETURNING' && record.segmentMinDays !== null) {
    return { kind: 'SELLER_RETURNING', minDaysSinceLastOrder: record.segmentMinDays };
  }
  return null;
}

/** The manual group a customer-group discount or a code is for; null when it is for no such group. */
const manualGroupOf = (record: PromotionRecord): string | null =>
  (record.type === 'CUSTOMER_GROUP' || CODE_TYPES.includes(record.type)) &&
  record.segmentKind === 'MANUAL_GROUP'
    ? record.segmentGroupId
    : null;

/** Whether the promotion is for some customers only, so that it is for nobody without an audience. */
const needsAudience = (record: PromotionRecord): boolean =>
  record.type === 'CUSTOMER_GROUP' ||
  record.type === 'STORE_FOLLOWER' ||
  (CODE_TYPES.includes(record.type) && record.segmentKind !== null);

/** Of a kind the Market has switched off: the ones that exist stop too. */
export const isSwitchedOff = (record: PromotionRecord, rules: PromotionRules): boolean =>
  (record.type === 'GIFT_WITH_PURCHASE' && rules.giftWithPurchase !== true) ||
  (record.packDate !== null && rules.nearExpirySale !== true) ||
  (isShopHistorySegment(record.segmentKind) && rules.shopCustomerGroups !== true);

/** The plain input of a promotion for the pure calculation (a stored promotion with its facts). */
export function calculationPromotionOf(
  record: DiscountRecord,
  usage: UsageRecord | undefined,
  optedInSellers: readonly Id<'Seller'>[],
  settings: PromotionsSettings,
  extra: PromotionExtras = {},
): CalculationPromotion {
  const spent = usage?.spentMinor ?? 0n;
  const remaining =
    record.budgetMinor === null
      ? null
      : record.budgetMinor > spent
        ? record.budgetMinor - spent
        : 0n;
  const sellerFunded = record.funding === 'SELLER';
  let sellerIds: readonly string[] | null = record.sellerIds.length > 0 ? record.sellerIds : null;
  if (record.type === 'CO_FUNDED_CAMPAIGN') {
    // Only sellers that opted in (and that the campaign is aimed at) are in it.
    sellerIds = optedInSellers.filter((id) => sellerIds === null || sellerIds.includes(id));
  }
  return {
    id: record.id,
    type: record.type,
    layer: layerOfRecord(record),
    oneCharge: record.oneDelivery === true,
    platformShareBps: platformShareBps(record.funding, record.platformSplitBps),
    sellerId: record.ownerSellerId,
    combinable: record.combinable,
    // A generated code is the one the customer entered, found among the generated codes.
    code: extra.code ?? record.code,
    codeUsed: extra.codeUsed ?? false,
    specialCampaign: record.specialCampaign,
    reward: record.reward,
    tiers:
      record.type === 'TIERED_CART'
        ? record.tiers.map((tier) => ({ threshold: tier.thresholdMinor, reward: tier.reward }))
        : null,
    buyXGetY:
      record.type === 'BUY_X_GET_Y' && record.buyQty !== null && record.getQty !== null
        ? { buyQty: record.buyQty, getQty: record.getQty, maxRepeats: record.maxRepeatsPerOrder }
        : null,
    // The reward of a multi-buy is FIXED: the price of one group; of a bundle, the amount off a set.
    multiBuy:
      record.type === 'MULTI_BUY' && record.groupQty !== null && record.reward.kind === 'FIXED'
        ? {
            groupQty: record.groupQty,
            groupPrice: record.reward.amount,
            maxRepeats: record.maxRepeatsPerOrder,
          }
        : null,
    bundle:
      record.type === 'BUNDLE' && record.reward.kind === 'FIXED'
        ? {
            items: record.bundleItems,
            amountOff: record.reward.amount,
            maxRepeats: record.maxRepeatsPerOrder,
          }
        : null,
    unitLimit: extra.unitLimit ?? null,
    gift:
      record.type === 'GIFT_WITH_PURCHASE' &&
      record.giftProductId !== null &&
      record.getQty !== null &&
      record.reward.kind === 'FIXED'
        ? {
            productId: record.giftProductId,
            quantity: record.getQty,
            maxUnitPrice: record.reward.amount,
          }
        : null,
    // A seller's promotion is held to the Market's seller maximum, and, until an admin has
    // approved or reviewed it, to the approval threshold too (a fixed amount cannot be compared
    // with a price when it is written).
    maxShareBps: sellerFunded ? sellerShareCapBps(record, settings) : null,
    // A co-funded campaign is held to the seller maximum on the seller's own share of every line:
    // the seller pays what the platform does not, whatever the reward and the split.
    sellerMaxShareBps: record.funding === 'CO_FUNDED' ? settings.rules.sellerMaxDiscountBps : null,
    capAmount: record.capMinor,
    maxPerOrder: record.maxPerOrderMinor,
    budgetRemaining: remaining,
    minSpend: record.minSpendMinor,
    productIds: coveredProductIds(record, extra.goods ?? NO_GOODS_FACTS),
    sellerIds,
    // The zones of a customer-group promotion are its audience, not a shipping target.
    zones: record.type !== 'CUSTOMER_GROUP' && record.zones.length > 0 ? record.zones : null,
    firstOrderOnly: false,
    audience: audienceOf(record),
  };
}

const logger = new Logger('PromotionsQuote');

/** The promotions the calculation sees: live ones that may apply to this cart, plus the settings-based ones. */
export function promotionsForCart(args: {
  readonly records: readonly PromotionRecord[];
  readonly usage: ReadonlyMap<Id<'Promotion'>, UsageRecord>;
  readonly optIns: ReadonlyMap<Id<'Promotion'>, readonly Id<'Seller'>[]>;
  readonly settings: PromotionsSettings;
  readonly firstOrder: FirstOrderSettings | null;
  /** First-order money already held in this month (package T2); absent is none. */
  readonly firstOrderSpent?: bigint;
  /**
   * Live uses of each promotion by this customer (package T2). Undefined ignores per-customer limits
   * (the admin preview); null is a cart without a customer, which gets no promotion that has one.
   */
  readonly customerUses?: ReadonlyMap<Id<'Promotion'>, number> | null;
  readonly thresholds: ReadonlyMap<string, bigint>;
  readonly zones: readonly string[];
  /**
   * How free delivery is earned (per-seller free delivery). Absent: the whole cart against the
   * zone's threshold. PER_SELLER: each seller's goods against its own number or the default; the
   * zone thresholds do not apply.
   */
  readonly freeShipping?: FreeShippingTerms | null;
  readonly testMode: boolean;
  /** Units a flash sale may still sell, per promotion; a flash sale not in the map is left out. */
  readonly flashRemaining?: ReadonlyMap<Id<'Promotion'>, number>;
  /** The generated code the customer entered, if it exists; used: no use is left for them. */
  readonly batch?: {
    readonly promotionId: Id<'Promotion'>;
    readonly code: string;
    readonly used: boolean;
  } | null;
  /** See {@link PromotionExtras.goods}; absent: promotions aimed at a group of goods cover none. */
  readonly goods?: GoodsFacts;
}): CalculationPromotion[] {
  const { settings, testMode } = args;
  // Platform money is test-mode only until the Market confirms the tax ruling; checked again here
  // so that a promotion stored before the flag changed back cannot slip into a real order.
  const platformPays = (topic: PromotionTaxTopic) => testMode || taxAllows(settings.rules, topic);
  const out: CalculationPromotion[] = [];
  for (const record of args.records) {
    // Wallet credit is a payment instrument, not a discount: never in a quote.
    if (!isDiscount(record)) continue;
    if (record.currency !== settings.currency) continue;
    if (record.testMode && !testMode) continue;
    if (record.funding !== 'SELLER' && !testMode && !taxAllowsPromotion(settings.rules, record))
      continue;
    if (isSwitchedOff(record, settings.rules)) continue;
    const usage = args.usage.get(record.id);
    if (record.maxTotalUses !== null && (usage?.usesCount ?? 0) >= record.maxTotalUses) continue;
    if (record.maxUsesPerCustomer !== null && args.customerUses !== undefined) {
      if (args.customerUses === null) continue;
      if ((args.customerUses.get(record.id) ?? 0) >= record.maxUsesPerCustomer) continue;
    }
    // A row without the terms its type needs cannot come from a use case; it is left out so that
    // one bad row never fails the quote of every cart.
    if (record.type === 'TIERED_CART' && record.tiers.length === 0) continue;
    if (record.type === 'BUNDLE' && record.bundleItems.length < 2) continue;
    if (record.type === 'BUY_X_GET_Y' && (record.buyQty === null || record.getQty === null))
      continue;
    if (record.type === 'MULTI_BUY' && record.groupQty === null) continue;
    if (
      record.type === 'GIFT_WITH_PURCHASE' &&
      (record.giftProductId === null || record.getQty === null || record.minSpendMinor === null)
    ) {
      continue;
    }
    if (needsAudience(record) && audienceOf(record) === null) {
      continue;
    }
    // One code per order: when the entered text is a generated code, a public code with the same
    // text is not a candidate, so the generated code is the one that counts.
    if (
      record.type !== 'BATCH_CODE' &&
      record.code !== null &&
      args.batch != null &&
      record.code === args.batch.code
    ) {
      continue;
    }
    const extra: { -readonly [K in keyof PromotionExtras]: PromotionExtras[K] } = {
      goods: args.goods ?? NO_GOODS_FACTS,
    };
    if (record.type === 'BATCH_CODE') {
      // Only the entered code's promotion is a candidate; the others are not looked at.
      if (args.batch == null || args.batch.promotionId !== record.id) continue;
      extra.code = args.batch.code;
      extra.codeUsed = args.batch.used;
    }
    if (record.type === 'FLASH_SALE') {
      const left = args.flashRemaining?.get(record.id);
      if (left === undefined || left < 1) continue;
      extra.unitLimit = left;
    }
    const promotion = calculationPromotionOf(
      record,
      usage,
      args.optIns.get(record.id) ?? [],
      settings,
      extra,
    );
    if (promotion.sellerIds !== null && promotion.sellerIds.length === 0) continue;
    // Aimed at a category, a brand or a collection that nothing in this cart is in.
    if (promotion.productIds !== null && promotion.productIds.length === 0) continue;
    // The engine refuses a malformed promotion for the whole cart; one bad row must not fail the
    // quote of every cart in the Market, so it is checked here and left out (the id is logged).
    const malformed = validatePhase2(promotion);
    if (malformed !== null) {
      logger.warn({
        msg: 'promotions.quote.skipped-malformed',
        promotionId: record.id,
        rule: malformed,
      });
      continue;
    }
    out.push(promotion);
  }
  const firstOrder = args.firstOrder;
  if (firstOrder !== null && firstOrder.enabled && platformPays('platform-discounts')) {
    out.push({
      id: 'first-order',
      type: 'FIRST_ORDER',
      layer: 'PLATFORM_CART',
      platformShareBps: 10000,
      sellerId: null,
      combinable: true,
      code: null,
      specialCampaign: false,
      reward:
        firstOrder.kind === 'PERCENT'
          ? { kind: 'PERCENT', bps: firstOrder.percentBps ?? 0 }
          : { kind: 'FIXED', amount: firstOrder.amountMinor ?? 0n },
      maxShareBps: null,
      capAmount: firstOrder.capMinor,
      maxPerOrder: null,
      // What is left of this month's budget once the money other orders hold is taken off.
      budgetRemaining:
        firstOrder.monthlyBudgetMinor > (args.firstOrderSpent ?? 0n)
          ? firstOrder.monthlyBudgetMinor - (args.firstOrderSpent ?? 0n)
          : 0n,
      minSpend: firstOrder.minSpendMinor,
      productIds: null,
      sellerIds: null,
      zones: null,
      firstOrderOnly: true,
    });
  }
  // Off (or its settings not given): no free delivery, in a test order too.
  const freeDelivery = args.freeShipping ?? null;
  if (freeDelivery !== null && platformPays('platform-free-delivery')) {
    const perSeller = freeDelivery.mode === 'PER_SELLER' ? freeDelivery : null;
    for (const zone of args.zones) {
      out.push({
        id: `free-shipping:${zone}`,
        type: 'FREE_SHIPPING',
        layer: 'SHIPPING',
        platformShareBps: 10000,
        sellerId: null,
        combinable: true,
        code: null,
        specialCampaign: false,
        reward: { kind: 'PERCENT', bps: 10000 },
        maxShareBps: null,
        capAmount: null,
        maxPerOrder: null,
        budgetRemaining: null,
        minSpend: perSeller
          ? perSeller.sellerDefaultMinor
          : (args.thresholds.get(zone) ?? freeDelivery.defaultMinor),
        // One offer per zone in both modes, so a redemption's key stays `free-shipping:<zone>`.
        ...(perSeller ? { perSellerMinSpend: perSeller.sellers } : {}),
        productIds: null,
        sellerIds: null,
        zones: [zone],
        firstOrderOnly: false,
      });
    }
  }
  return out;
}

const NO_DISCOUNT_RULES = { lineDiscountCapBps: 10000 };

function toInput(
  request: QuoteRequest,
  currency: string,
  promotions: CalculationPromotion[],
  lineDiscountCapBps: number,
  customer: CustomerFacts | null = null,
): CalculationInput {
  return {
    currency,
    lines: request.lines.map((line) => ({
      id: line.id,
      sellerId: line.sellerId,
      productId: line.productId,
      unitPrice: line.unitPrice.amount,
      quantity: line.quantity,
    })),
    shipping: request.shipping.map((charge) => ({
      id: charge.id,
      sellerId: charge.sellerId,
      zoneCode: charge.zoneCode,
      amount: charge.amount.amount,
    })),
    promotions,
    code: request.code,
    isFirstOrder: request.isFirstOrder,
    customer,
    orderCommission: request.orderCommission.amount,
    rules: { lineDiscountCapBps },
  };
}

/**
 * What is known about the customer, for the promotions aimed at a segment or at the followers of a
 * store: read only when a live promotion needs it, from the modules that own the facts (outside
 * any unit). A fact that cannot be read, or a quote without a customer, is unknown, and the
 * promotions that need it do not apply (fail closed).
 */
async function customerFactsOf(
  deps: PromotionsDependencies,
  context: CallContext,
  request: QuoteRequest,
  rules: PromotionRules,
  inPlay: readonly PromotionRecord[],
  now: Temporal.Instant,
): Promise<CustomerFacts | null> {
  const records = inPlay.filter((record) => !isSwitchedOff(record, rules));
  const accountId = request.customerAccountId ?? null;
  if (accountId === null) return null;
  const needsHistory = records.some(
    (record) => record.type === 'CUSTOMER_GROUP' && record.segmentKind === 'RETURNING_CUSTOMER',
  );
  const needsFollows = records.some((record) => record.type === 'STORE_FOLLOWER');
  const needsExclusive = records.some(
    (record) => record.type === 'CUSTOMER_GROUP' && record.segmentKind === 'SELLER_EXCLUSIVE',
  );
  const groupIds = [
    ...new Set(records.map(manualGroupOf).filter((groupId) => groupId !== null)),
  ].sort();
  // Only the sellers in the cart that have such a discount: nothing else is asked about the customer.
  const cartSellers = new Set(request.lines.map((line) => line.sellerId));
  const shopSellerIds = [
    ...new Set(
      records.flatMap(({ type, segmentKind, ownerSellerId }) =>
        type === 'CUSTOMER_GROUP' &&
        isShopHistorySegment(segmentKind) &&
        ownerSellerId !== null &&
        cartSellers.has(ownerSellerId)
          ? [ownerSellerId]
          : [],
      ),
    ),
  ].sort();
  if (
    !needsHistory &&
    !needsFollows &&
    !needsExclusive &&
    groupIds.length === 0 &&
    shopSellerIds.length === 0
  ) {
    return null;
  }
  let daysSinceLastOrder: number | null = null;
  if (needsHistory) {
    try {
      const last = await deps.orderHistory.lastOrderAt(context, accountId);
      if (last.known && last.value !== null) {
        daysSinceLastOrder = wholeDaysBetween(last.value, now);
      }
    } catch {
      daysSinceLastOrder = null;
    }
  }
  let daysSinceLastOrderBySeller: ReadonlyMap<string, number | null> | null = null;
  if (shopSellerIds.length > 0) {
    try {
      const last = await deps.orderHistory.lastOrdersWith(context, accountId, shopSellerIds);
      if (last.known) {
        daysSinceLastOrderBySeller = new Map(
          [...last.value].map(([sellerId, at]) => [
            sellerId,
            at === null ? null : wholeDaysBetween(at, now),
          ]),
        );
      }
    } catch {
      // Fail closed: unknown is not "never ordered here".
    }
  }
  let followedSellerIds: readonly string[] | null = null;
  if (needsFollows) {
    try {
      const sellers = [...new Set(request.lines.map((line) => line.sellerId))].sort();
      const followed = await deps.storeFollows.followedAmong(context, accountId, sellers);
      followedSellerIds = followed.known ? followed.value : null;
    } catch {
      followedSellerIds = null;
    }
  }
  // One read per group; an unknown answer (a refusal, an error, an unknown group) is "not in it".
  const memberOfGroupIds: string[] = [];
  for (const groupId of groupIds) {
    try {
      const member = await deps.groupMembership.isMember(context, groupId, accountId);
      if (member.known && member.value) memberOfGroupIds.push(groupId);
    } catch {
      // Fail closed: the group's promotion does not apply.
    }
  }
  let exclusiveSellerId: string | null = null;
  if (needsExclusive) {
    try {
      const exclusive = await deps.exclusiveCustomers.exclusiveSellerOf(context, accountId, now);
      exclusiveSellerId = exclusive.known ? exclusive.value : null;
    } catch {
      // Fail closed: no exclusive-customer discount.
      exclusiveSellerId = null;
    }
  }
  return {
    daysSinceLastOrder,
    followedSellerIds,
    memberOfGroupIds,
    exclusiveSellerId,
    daysSinceLastOrderBySeller,
  };
}

function checkShape(
  request: QuoteRequest,
  currency: string,
): readonly { path: string; code: string }[] {
  const issues: { path: string; code: string }[] = [];
  if (request.lines.length === 0 || request.lines.length > MAX_LINES) {
    issues.push({ path: 'lines', code: 'size' });
  }
  if (request.shipping.length > MAX_SHIPPING) issues.push({ path: 'shipping', code: 'size' });
  const wrong =
    request.lines.some((line) => line.unitPrice.currency !== currency) ||
    request.shipping.some((charge) => charge.amount.currency !== currency) ||
    request.orderCommission.currency !== currency;
  if (wrong) issues.push({ path: 'currency', code: 'mismatch' });
  return issues;
}

/** What a quote reads from promotions' own tables, in one unit (read-only, or the redemption's). */
export interface LoadedCart {
  readonly records: readonly PromotionRecord[];
  readonly usage: ReadonlyMap<Id<'Promotion'>, UsageRecord>;
  readonly optIns: ReadonlyMap<Id<'Promotion'>, readonly Id<'Seller'>[]>;
  readonly firstOrder: FirstOrderSettings | null;
  readonly thresholds: readonly { readonly zoneCode: string; readonly thresholdMinor: bigint }[];
  readonly freeShipping: FreeShippingTerms | null;
  readonly found: BatchCodeRecord | null;
  /** The hash of that code's row; null without one. */
  readonly foundHash: string | null;
  /** Set when the code is a personal coupon of this customer (never anybody else's). */
  readonly coupon: CouponRecord | null;
  /** The code is this customer's: their coupon, or a code in their account. */
  readonly own: boolean;
  /** The coupon cannot be used in this order: it is over, or it is for test orders only. */
  readonly couponClosed: boolean;
  /** The uses of the entered generated code this customer holds; 0 without a customer or a code. */
  readonly foundAccountUses: number;
  /** See {@link promotionsForCart}: undefined ignores per-customer limits, null is no customer. */
  readonly customerUses: ReadonlyMap<Id<'Promotion'>, number> | null | undefined;
  readonly firstOrderSpent: bigint;
}

/**
 * The generated code behind the entered text: a personal coupon by its reference, or a code by its
 * hash (never by the text), or a code in the customer's account by its reference. What is somebody
 * else's, a coupon or a code tied to another account, finds nothing, as a code that does not exist.
 */
async function enteredCodeOf(
  deps: PromotionsDependencies,
  context: CallContext,
  code: string | null,
  accountId: Id<'Account'> | null,
): Promise<Pick<LoadedCart, 'found' | 'foundHash' | 'coupon' | 'own'>> {
  const nothing = { found: null, foundHash: null, coupon: null, own: false };
  if (code === null) return nothing;
  const couponId = couponIdOf(code);
  if (couponId !== null) {
    const coupon = accountId === null ? null : await deps.coupons.find(context.market, couponId);
    if (coupon === null || coupon.customerAccountId !== accountId) return nothing;
    const { promotionId, maxUses, uses, codeHash } = coupon;
    return {
      found: { promotionId, maxUses, maxUsesPerAccount: maxUses, uses },
      foundHash: codeHash,
      coupon,
      own: true,
    };
  }
  if (!deps.codeCrypto.available) return nothing;
  const savedId = savedCodeIdOf(code);
  const hash =
    savedId === null
      ? deps.codeCrypto.hash(code)
      : accountId === null
        ? null
        : await deps.savedCodes.hashOf(context.market, accountId, savedId);
  const found = hash === null ? null : await deps.batchCodes.find(context.market, hash);
  if (hash === null || found === null) return nothing;
  const hold = await deps.savedCodes.holdOf(context.market, hash, accountId);
  if (hold === 'other') return nothing;
  return { found, foundHash: hash, coupon: null, own: hold === 'own' };
}

/** Whether the entered generated code, or coupon, has nothing left for this customer. */
const isFoundUsed = (cart: LoadedCart, found: BatchCodeRecord): boolean =>
  cart.couponClosed ||
  found.uses >= found.maxUses ||
  cart.foundAccountUses >= found.maxUsesPerAccount;

/**
 * Reads, inside the caller's unit, what the quote of this cart needs: the live promotions that may
 * apply, their usage, the opt-ins, the settings-based offers, the entered generated code, the
 * customer's own uses (package T2) and the first-order money held this month.
 */
export async function loadCart(
  deps: PromotionsDependencies,
  context: CallContext,
  request: QuoteRequest,
  settings: PromotionsSettings,
  now: Temporal.Instant,
  code: string | null,
  /** False for the admin preview: a "try a cart" has no customer and ignores per-customer limits. */
  perCustomer: boolean,
): Promise<LoadedCart> {
  const live = await deps.promotions.listLive(context.market, now, {
    sellerIds: [...new Set(request.lines.map((line) => line.sellerId))].sort(),
    productIds: [...new Set(request.lines.map((line) => line.productId))].sort(),
  });
  const accountId = request.customerAccountId ?? null;
  const { found, foundHash, coupon, own } = await enteredCodeOf(deps, context, code, accountId);
  const records =
    coupon === null
      ? live
      : live.map((record) =>
          record.id === coupon.promotionId ? withCouponTerms(record, coupon) : record,
        );
  const ids = records.map((record) => record.id);
  const usage = await deps.promotions.usageOf(context.market, ids);
  const optIns = await deps.optIns.liveSellers(
    context.market,
    records.filter((record) => record.type === 'CO_FUNDED_CAMPAIGN').map((record) => record.id),
  );
  const firstOrder = await effectiveFirstOrder(deps, context, settings);
  const freeShipping = await loadFreeShippingTerms(
    deps,
    context.market,
    settings,
    [...new Set(request.lines.map((line) => line.sellerId))].sort(),
  );
  // After the terms: a change that turns free delivery on and raises a zone is seen whole.
  const thresholds = await deps.thresholds.list(context.market);
  const foundAccountUses =
    foundHash === null || accountId === null || !perCustomer
      ? 0
      : await deps.batchCodes.accountUses(context.market, foundHash, accountId);
  const limited = records
    .filter((record) => record.maxUsesPerCustomer !== null)
    .map((record) => record.id);
  const customerUses = !perCustomer
    ? undefined
    : accountId === null
      ? null
      : await deps.redemptions.customerUses(context.market, accountId, limited);
  const firstOrderSpent =
    firstOrder.settings !== null && firstOrder.settings.enabled
      ? await deps.redemptions.firstOrderSpent(
          context.market,
          budgetMonthOf(now, settings.timeZone),
        )
      : 0n;
  return {
    records,
    usage,
    optIns,
    firstOrder: firstOrder.settings,
    thresholds,
    freeShipping,
    found,
    foundHash,
    coupon,
    own,
    couponClosed:
      coupon !== null && (isCouponOver(coupon, now) || (coupon.testMode && !request.testMode)),
    foundAccountUses,
    customerUses,
    firstOrderSpent,
  };
}

/** What the calculation is given for a loaded cart. */
function cartInputOf(
  request: QuoteRequest,
  settings: PromotionsSettings,
  loaded: LoadedCart,
  /** Units sold per flash sale; a sale missing here is unknown. */
  sold: ReadonlyMap<Id<'Promotion'>, number> | null,
  customer: CustomerFacts | null,
  goods: GoodsFacts,
  code: string | null,
): CalculationInput {
  const zones = [...new Set(request.shipping.map((charge) => charge.zoneCode))].sort();
  // Units left of each flash sale: its limit less the units sold. A count that cannot be read is
  // unknown: the sale is left out of a real order (fail closed) and counts as sold 0 in a test
  // order only.
  const flashRemaining = new Map<Id<'Promotion'>, number>();
  for (const record of loaded.records) {
    if (record.type !== 'FLASH_SALE') continue;
    const count = sold?.get(record.id) ?? (request.testMode ? 0 : null);
    if (count === null || record.flashUnitLimit === null) continue;
    flashRemaining.set(record.id, Math.max(0, record.flashUnitLimit - count));
  }
  const promotions = promotionsForCart({
    records: loaded.records,
    usage: loaded.usage,
    optIns: loaded.optIns,
    settings,
    firstOrder: loaded.firstOrder,
    firstOrderSpent: loaded.firstOrderSpent,
    customerUses: loaded.customerUses,
    thresholds: new Map(loaded.thresholds.map((row) => [row.zoneCode, row.thresholdMinor])),
    zones,
    freeShipping: loaded.freeShipping,
    testMode: request.testMode,
    flashRemaining,
    goods,
    batch:
      code === null || loaded.found === null
        ? null
        : {
            promotionId: loaded.found.promotionId,
            code,
            used: isFoundUsed(loaded, loaded.found),
          },
  });
  return toInput(
    { ...request, code },
    settings.currency,
    promotions,
    settings.lineDiscountCapBps,
    customer,
  );
}

/**
 * The calculation of a loaded cart: the quote and the redemption run this same function, so what
 * checkout shows and what the redemption writes cannot differ for the same facts.
 */
export function priceCart(
  ...cart: Parameters<typeof cartInputOf>
): Result<QuoteResult, PromotionsFailure> {
  const result = calculateDiscounts(cartInputOf(...cart));
  if (!result.ok) {
    return err({ code: 'validation.failed', fields: [{ path: result.error.path, code: 'value' }] });
  }
  return ok({ ...result.value, enabled: true });
}

/** The cart with no discount, as a quote with promotions off answers it. */
export function bareQuote(
  request: QuoteRequest,
  currency: string,
): Result<QuoteResult, PromotionsFailure> {
  const bare = calculateDiscounts(
    toInput(request, currency, [], NO_DISCOUNT_RULES.lineDiscountCapBps),
  );
  return bare.ok
    ? ok({ ...bare.value, enabled: false })
    : err({ code: 'validation.failed', fields: [{ path: bare.error.path, code: 'value' }] });
}

/** The shape checks of a quote, before the switch is read. */
export function checkQuoteShape(
  deps: PromotionsDependencies,
  context: CallContext,
  request: QuoteRequest,
): { readonly currency: string; readonly issues: readonly { path: string; code: string }[] } {
  const currency =
    deps.policy.settings(context.market)?.currency ?? request.orderCommission.currency;
  return { currency, issues: checkShape(request, currency) };
}

/**
 * The live promotions whose customer facts matter for this cart: a code nobody entered is not in
 * play, so its group is never asked about.
 */
export const recordsInPlay = (
  loaded: Pick<LoadedCart, 'records' | 'found'>,
  code: string | null,
): readonly PromotionRecord[] =>
  loaded.records.filter(
    (record) =>
      !CODE_TYPES.includes(record.type) ||
      (code !== null && (record.code === code || record.id === loaded.found?.promotionId)),
  );

/**
 * The cart as the customer may have it: somebody whose earlier account was erased gets no second
 * first-order discount (R22). Asked only when the Market gives one now, outside any unit.
 */
export async function withFirstOrderChecked(
  deps: PromotionsDependencies,
  context: CallContext,
  request: QuoteRequest,
  loaded: Pick<LoadedCart, 'firstOrder'>,
): Promise<QuoteRequest> {
  if (!request.isFirstOrder || loaded.firstOrder?.enabled !== true) return request;
  return (await deps.customerAccounts.isNewPerson(context))
    ? request
    : { ...request, isFirstOrder: false };
}

/** The customer's facts for the audience promotions (another module's reads, outside any unit). */
export const readCustomerFacts = customerFactsOf;

/**
 * Quotes a cart. `strict`: promotions that are off are a refusal (the admin preview); otherwise it is a
 * cart with no discount and `enabled: false` (the facade the checkout calls, which must never fail a
 * cart because promotions are off). An outage is a refusal for both. The answer names the discounts for the
 * buyer, and says why an entered code took nothing off.
 */
export async function quote(
  deps: PromotionsDependencies,
  context: CallContext,
  asked: QuoteRequest,
  strict: boolean,
  /** The admin preview states the customer's facts itself; the facade reads them from their owners. */
  simulated: CustomerFacts | null = null,
): Promise<Result<CartQuote, PromotionsFailure>> {
  // The shape of the cart comes first, with the switch on or off: every amount in the Market's
  // currency (when the Market has no settings, in one currency), and the sizes in bounds.
  const shape = checkQuoteShape(deps, context, asked);
  if (shape.issues.length > 0) return err({ code: 'validation.failed', fields: shape.issues });
  const switched = await activeSettings(deps, context);
  if (!switched.ok) {
    // Limits or a switch that cannot be read is an outage: the buyer is never charged the full price
    // for goods on sale. Off, or a Market without promotions, is a cart without discounts.
    const none =
      switched.error.code === 'promotions.disabled' ||
      deps.policy.settings(context.market) === null;
    if (strict || !none) return switched;
    const bare = bareQuote(asked, shape.currency);
    return bare.ok
      ? ok({
          ...bare.value,
          codeRefusal: asked.code === null ? null : NOT_USABLE,
          discounts: [],
          giftOffers: [],
          packDates: [],
        })
      : bare;
  }
  const settings = switched.value;
  const now = deps.clock.now();
  const code = asked.code === null ? null : normaliseCode(asked.code);

  const loaded = await deps.unitOfWork.run(
    context.market,
    async () => ok(await loadCart(deps, context, asked, settings, now, code, !strict)),
    { readOnly: true },
  );
  if (!loaded.ok) return err({ code: 'promotions.unavailable' });
  // The admin preview states itself whether the order is the first.
  const request = strict ? asked : await withFirstOrderChecked(deps, context, asked, loaded.value);

  const flash = loaded.value.records.filter((record) => record.type === 'FLASH_SALE');
  const sold =
    flash.length === 0
      ? null
      : await deps.flashSales.soldUnits(
          context,
          flash.map((record) => record.id),
        );
  const customer =
    simulated ??
    (await customerFactsOf(
      deps,
      context,
      request,
      settings.rules,
      recordsInPlay(loaded.value, code),
      now,
    ));
  const goods = await readGoodsFacts(
    deps,
    context,
    request.lines.map((line) => line.productId),
    loaded.value.records,
  );
  const cart = loaded.value;
  const priced = priceCart(request, settings, cart, sold, customer, goods, code);
  if (!priced.ok) return priced;
  let codeRefusal: CodeRefusal | null = null;
  if (code !== null && priced.value.code !== 'APPLIED') {
    const refused = await refusalOf(
      deps,
      context,
      request,
      settings,
      cart,
      customer,
      goods,
      code,
      now,
      {
        price: (records) => {
          const again = priceCart(
            request,
            settings,
            { ...cart, records },
            sold,
            customer,
            goods,
            code,
          );
          return again.ok ? again.value : null;
        },
      },
    );
    if (!refused.ok) return refused;
    codeRefusal = refused.value;
  }
  const codePromotionId =
    priced.value.code !== 'APPLIED'
      ? null
      : (cart.found?.promotionId ??
        cart.records.find((record) => record.code === code)?.id ??
        null);
  return ok({
    ...priced.value,
    codeRefusal,
    discounts: buyerDiscountsOf(
      priced.value,
      codePromotionId,
      new Map(cart.records.map((record) => [record.id, record.ownerSellerId])),
    ),
    packDates: packDatesOf(request, cart.records, priced.value, sold),
    giftOffers:
      request.giftHints !== true
        ? []
        : await giftHints(deps, context, request, settings, now, !strict, priced.value, {
            loaded: cart,
            sold,
            customer,
            goods,
            code,
          }).catch((error: unknown) => {
            // A hint helps the buyer; it never fails a cart that is priced.
            logger.warn({ msg: 'promotions.quote.gift-hints-failed', err: error });
            return [];
          }),
  });
}

/** The units of the cart that are sold by their near-expiry sale, with the date on their pack. */
function packDatesOf(
  request: QuoteRequest,
  records: readonly PromotionRecord[],
  priced: QuoteResult,
  sold: ReadonlyMap<Id<'Promotion'>, number> | null,
): LinePackDate[] {
  const lines = request.lines.map((line) => ({ ...line, unitPrice: line.unitPrice.amount }));
  return records.flatMap(({ id, packDate, flashUnitLimit }) => {
    if (packDate === null || flashUnitLimit === null) return [];
    const left = Math.max(0, flashUnitLimit - (sold?.get(id) ?? 0));
    return [...limitedUnitsByLine(lines, priced, id, left)].map(([lineId, units]) => ({
      lineId,
      units,
      packDate,
    }));
  });
}

/**
 * What the buyer is told about gifts. A gift that is not in the cart yet can meet promotions the
 * cart has nothing for (a buy X get Y on its category), so when there is one, they and the groups
 * of its product are read as if it were there. The quote itself never sees that second reading.
 */
async function giftHints(
  deps: PromotionsDependencies,
  context: CallContext,
  request: QuoteRequest,
  settings: PromotionsSettings,
  now: Temporal.Instant,
  perCustomer: boolean,
  priced: QuoteResult,
  facts: {
    readonly loaded: LoadedCart;
    readonly sold: ReadonlyMap<Id<'Promotion'>, number> | null;
    readonly customer: CustomerFacts | null;
    readonly goods: GoodsFacts;
    readonly code: string | null;
  },
): Promise<GiftOffer[]> {
  if (settings.rules.giftWithPurchase !== true) return [];
  const { sold, customer, code } = facts;
  let { loaded, goods } = facts;
  const sellers = new Set<string>(request.lines.map((line) => line.sellerId));
  const inCart = new Set<string>(request.lines.map((line) => line.productId));
  const gifts = loaded.records.flatMap((record) => {
    const sellerId = record.ownerSellerId ?? record.sellerIds[0];
    return record.giftProductId !== null && sellerId !== undefined && sellers.has(sellerId)
      ? [{ productId: record.giftProductId, sellerId }]
      : [];
  });
  if (gifts.length === 0) return [];
  const missing = gifts.filter(({ productId }) => !inCart.has(productId));
  if (missing.length > 0) {
    const template = request.lines[0]!;
    const withGifts = {
      ...request,
      lines: [...request.lines, ...missing.map((gift) => ({ ...template, ...gift }))],
    };
    const again = await deps.unitOfWork.run(
      context.market,
      async () => ok(await loadCart(deps, context, withGifts, settings, now, code, perCustomer)),
      { readOnly: true },
    );
    if (!again.ok) return [];
    loaded = again.value;
    goods = await readGoodsFacts(
      deps,
      context,
      withGifts.lines.map((line) => line.productId),
      loaded.records,
    );
  }
  const offers = giftOffersOf(
    cartInputOf(request, settings, loaded, sold, customer, goods, code),
    priced,
    calculateDiscounts,
  );
  return namedGifts(deps, context, await giftsOnSale(deps, context, offers));
}

/**
 * The gifts with their names. One that has no page now is left out, and so are all when the names
 * cannot be read: the hint helps the buyer and never fails a cart.
 */
async function namedGifts(
  deps: PromotionsDependencies,
  context: CallContext,
  offers: readonly CalculatedGift[],
): Promise<GiftOffer[]> {
  if (offers.length === 0) return [];
  const names = await deps.productNames.productNames(
    context,
    offers.map((offer) => offer.productId as Id<'Product'>),
  );
  if (names === 'unavailable') return [];
  return offers.flatMap((offer) => {
    const productName = names.get(offer.productId as Id<'Product'>);
    return productName === undefined ? [] : [{ ...offer, productName }];
  });
}

/** Why the entered code took nothing off this cart, as this buyer may be told. */
export async function refusalOf(
  deps: PromotionsDependencies,
  context: CallContext,
  request: QuoteRequest,
  settings: PromotionsSettings,
  cart: LoadedCart,
  customer: CustomerFacts | null,
  goods: GoodsFacts,
  code: string,
  now: Temporal.Instant,
  again: { price(records: readonly PromotionRecord[]): QuoteResult | null },
  /** The promotion and its usage, when the caller has read them (many coupons at once). */
  known: {
    readonly record: PromotionRecord;
    readonly usage: UsageRecord | undefined;
  } | null = null,
): Promise<Result<CodeRefusal, PromotionsFailure>> {
  // A generated code never gets a reason: it may be somebody else's. This customer's own coupon, or
  // a code in their account, does (and the try is not counted: only `not-usable` is).
  const { coupon, found, own } = cart;
  if (found !== null) {
    if (!own) return ok(NOT_USABLE);
    if (coupon !== null && isCouponOver(coupon, now)) return ok(refuse('ended'));
    if (!cart.couponClosed && isFoundUsed(cart, found)) {
      // A code for several orders may be used up by others.
      const byOwner = cart.foundAccountUses >= found.maxUsesPerAccount;
      return ok(refuse(byOwner ? 'own-limit-reached' : 'ended'));
    }
  }
  const readRecord = async () => {
    const stored =
      found === null
        ? await deps.promotions.findByCode(context.market, code)
        : await deps.promotions.find(context.market, found.promotionId);
    // As the cart was priced: a coupon may have an amount and a minimum spend of its own.
    const record = stored === null || coupon === null ? stored : withCouponTerms(stored, coupon);
    const usage =
      record === null
        ? undefined
        : (await deps.promotions.usageOf(context.market, [record.id])).get(record.id);
    return ok({ record, usage });
  };
  const read =
    known !== null
      ? ok(known)
      : await deps.unitOfWork.run(context.market, readRecord, { readOnly: true });
  if (!read.ok) return err({ code: 'promotions.unavailable' });
  const { record, usage } = read.value;
  const refusal = codeRefusalOf({
    record: record !== null && isDiscount(record) ? record : null,
    forThisCustomer: record !== null && isForCustomer(record, request, customer),
    currency: settings.currency,
    testMode: request.testMode,
    platformMoneyAllowed:
      request.testMode || (record !== null && taxAllowsPromotion(settings.rules, record)),
    now,
    usage,
    customerUses:
      record === null || cart.customerUses == null ? null : (cart.customerUses.get(record.id) ?? 0),
    request,
    covers: (refused, productId) => coversProduct(refused, productId, goods),
    withoutMinimum: (refused) =>
      again.price(
        cart.records.map((r) => (r.id === refused.id ? { ...r, minSpendMinor: null } : r)),
      ),
  });
  // The owner knows it exists: while its promotion is paused or not for them, it saves nothing, and
  // `not-usable` stays the answer to everybody else only.
  return ok(own && refusal.reason === 'not-usable' ? refuse('no-saving') : refusal);
}

/**
 * Whether the promotion is for everybody, or for a group this customer is known to be in. A
 * promotion that needs an audience and has none that can be read is for nobody (fail closed).
 */
function isForCustomer(
  record: PromotionRecord,
  request: QuoteRequest,
  customer: CustomerFacts | null,
): boolean {
  const audience = audienceOf(record);
  if (audience === null) return !needsAudience(record);
  return audienceAllows(
    { audience, sellerId: record.ownerSellerId },
    {
      customer,
      shipping: request.shipping.map((charge) => ({
        id: charge.id,
        sellerId: charge.sellerId,
        zoneCode: charge.zoneCode,
        amount: charge.amount.amount,
      })),
    },
  );
}

/** The admin preview takes an admin session (not acting-as); the checkout facade is a system call. */
export const canPreview = (context: CallContext): boolean => adminAccountId(context) !== null;
