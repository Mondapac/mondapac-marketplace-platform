import {
  err,
  ok,
  parseId,
  parseMinorUnits,
  Temporal,
  hasHiddenCharacter,
  withoutJoiners,
} from '@mondapac/shared-kernel';
import type { Id, Result } from '@mondapac/shared-kernel';
import type { PromotionType, Reward } from './calculation/types';
import { goodsKindsOf, GOODS_FIELDS, hasGoodsTarget, type GoodsTargets } from './goods-target';
import { endOfPackDate, PACK_DATE_KINDS, packDayOf, type PackDate } from './pack-date';
import {
  isAlways,
  minuteOf,
  MINUTES_PER_DAY,
  WEEKDAYS,
  type HoursRule,
  type PromotionHours,
} from './promotion-hours';

// The promotion aggregate's vocabulary and rules (promotions package T1): what a promotion is,
// how a draft from a seller or an admin is parsed and checked, which layer a type belongs to,
// who must approve before it goes live and when a fresh two-step code is needed. Pure: the
// Market's numbers come in as {@link PromotionRules}.

export const PROMOTION_STATUSES = ['PENDING_APPROVAL', 'ACTIVE', 'PAUSED', 'REJECTED'] as const;
export type PromotionStatus = (typeof PROMOTION_STATUSES)[number];

export const FUNDINGS = ['SELLER', 'PLATFORM', 'CO_FUNDED'] as const;
export type Funding = (typeof FUNDINGS)[number];

/**
 * The types that give wallet credit after a delivery instead of taking money off a cart. Credit is
 * a payment instrument, not a discount: these promotions are never in the quote, and the credit is
 * issued through the wallet's facade (phase 3).
 */
export const CREDIT_TYPES = ['REFERRAL', 'CASHBACK'] as const;
export type CreditType = (typeof CREDIT_TYPES)[number];
export const isCreditType = (type: string): type is CreditType =>
  (CREDIT_TYPES as readonly string[]).includes(type);

/**
 * The segments of a customer-group discount. SELLER_EXCLUSIVE (customers phase 4a) is a seller's
 * own discount for the customers who joined through its invite link: seller-funded, on its items.
 * So are SELLER_NEW (their first order from this shop, not from the platform) and SELLER_RETURNING
 * (no order from this shop for some days), marketing plan PR 2.4.
 */
export const SEGMENT_KINDS = [
  'RETURNING_CUSTOMER',
  'DELIVERY_ZONE',
  'MANUAL_GROUP',
  'SELLER_EXCLUSIVE',
  'SELLER_NEW',
  'SELLER_RETURNING',
] as const;
export type SegmentKind = (typeof SEGMENT_KINDS)[number];
/** The segments of a customer-group discount only a seller makes, about its own customers. */
export const SELLER_SEGMENTS: readonly (SegmentKind | null)[] = [
  'SELLER_EXCLUSIVE',
  'SELLER_NEW',
  'SELLER_RETURNING',
];
/** The seller segments that read what the customer bought from the shop. */
export const isShopHistorySegment = (kind: SegmentKind | null): boolean =>
  kind === 'SELLER_NEW' || kind === 'SELLER_RETURNING';
/** The segments that name a number of days since the last order. */
const hasDays = (kind: SegmentKind | null): boolean =>
  kind === 'RETURNING_CUSTOMER' || kind === 'SELLER_RETURNING';

/** The types a person creates; the first-order discount comes from the Market's settings. */
export const CREATABLE_TYPES = [
  'SELLER_SALE',
  'CART_DISCOUNT',
  'CART_CODE',
  'FREE_SHIPPING',
  'CO_FUNDED_CAMPAIGN',
  // Phase 2.
  'TIERED_CART',
  'BUY_X_GET_Y',
  'MULTI_BUY',
  'BUNDLE',
  'FLASH_SALE',
  'BATCH_CODE',
  // Phase 3.
  'CUSTOMER_GROUP',
  'STORE_FOLLOWER',
  'REFERRAL',
  'CASHBACK',
  // Marketing plan phase 2.
  'GIFT_WITH_PURCHASE',
] as const satisfies readonly (PromotionType | CreditType)[];
export type CreatableType = (typeof CREATABLE_TYPES)[number];
/** A creatable type that is a discount (everything but the credit types). */
export type DiscountType = Exclude<CreatableType, CreditType>;

/** The types a buyer gets by entering a code: one public text, or a batch of generated codes. */
export const CODE_TYPES: readonly CreatableType[] = ['CART_CODE', 'BATCH_CODE'];
/** The most orders one generated code may be used by. */
export const MAX_USES_PER_CODE = 1000;

export const REWARD_KINDS = ['PERCENT', 'FIXED'] as const;
export const PAUSED_BY = ['ADMIN', 'SELLER'] as const;
export type PausedBy = (typeof PAUSED_BY)[number];

export interface FieldIssue {
  readonly path: string;
  readonly code: string;
}

/** What the tax adviser answers about the money the platform gives. */
export const PROMOTION_TAX_TOPICS = [
  'platform-discounts',
  'platform-free-delivery',
  'gifts-and-credit',
] as const;
export type PromotionTaxTopic = (typeof PROMOTION_TAX_TOPICS)[number];

/** The Market's numbers for the rules below (Market config `promotions`). */
export interface PromotionRules {
  readonly sellerMaxDiscountBps: number;
  readonly priorApprovalDiscountBps: number;
  readonly newSellerDays: number;
  readonly platformBudgetStepUpMinor: bigint;
  /**
   * What the tax adviser's answers have opened (ADR-0073 decision 4): the lock over platform money.
   * Absent: nothing. Ask it with {@link taxAllows} or the two below it, never on its own.
   */
  readonly openTopics?: ReadonlySet<PromotionTaxTopic>;
  /** Market config `promotions.giftWithPurchase`: gifts may be made and given. Absent: they may not. */
  readonly giftWithPurchase?: boolean;
  /**
   * Market config `promotions.shopCustomerGroups`: a seller's discounts for its new and its returning
   * customers may be made and are given. Absent: they are not.
   */
  readonly shopCustomerGroups?: boolean;
  /** Market config `promotions.nearExpirySale`: sales with a pack date may be made and are given. */
  readonly nearExpirySale?: boolean;
  /**
   * Phase 3 (Market config `promotions.customerGroup`): the days a customer-group promotion uses
   * when its admin gives none. Absent or null: the admin must say.
   */
  readonly customerGroupReturningDays?: number | null;
  /** Phase 3 referral program limits; absent or null: the Market has no referral program. */
  readonly referral?: ReferralRules | null;
  /** Phase 3 cashback limits; absent or null: the Market has no cashback. */
  readonly cashback?: CashbackRules | null;
}

type TaxRules = Pick<PromotionRules, 'openTopics'>;

/** Whether the platform may really pay for what these topics are about. */
export const taxAllows = (rules: TaxRules, ...topics: readonly PromotionTaxTopic[]): boolean =>
  topics.length > 0 && topics.every((topic) => rules.openTopics?.has(topic) === true);

/** Cashback and referral rewards are credit; a coupon or a gift is a discount and a gift at once. */
const TOPICS_OF_TYPE: Partial<Record<PromotionType | CreditType, readonly PromotionTaxTopic[]>> = {
  FREE_SHIPPING: ['platform-free-delivery'],
  CASHBACK: ['gifts-and-credit'],
  REFERRAL: ['gifts-and-credit'],
  BATCH_CODE: ['platform-discounts', 'gifts-and-credit'],
  GIFT_WITH_PURCHASE: ['platform-discounts', 'gifts-and-credit'],
};

/** Whether the platform may really pay for promotions of this type. */
export const taxAllowsType = (rules: TaxRules, type: PromotionType | CreditType): boolean =>
  taxAllows(rules, ...(TOPICS_OF_TYPE[type] ?? ['platform-discounts']));

/** The same for one promotion as it is given: a coupon for a free delivery needs that answer too. */
export const taxAllowsPromotion = (
  rules: TaxRules,
  promotion: { readonly type: PromotionType | CreditType; readonly oneDelivery?: boolean },
): boolean =>
  taxAllowsType(rules, promotion.type) &&
  (promotion.oneDelivery !== true || taxAllows(rules, 'platform-free-delivery'));

/** Market limits of the refer-a-friend program (Market config `promotions.referral`). */
export interface ReferralRules {
  /** The most one credit (the referrer's or the new customer's) may be, minor units. */
  readonly maxRewardMinor: bigint;
  /** The most rewarded referrals one referrer may have under one promotion. */
  readonly maxRewardedPerReferrer: number;
  /** Days a new customer has, from applying a code, to get a qualifying order delivered. */
  readonly qualifyWithinDays: number;
  /** The length and alphabet of a referral code (at least 60 bits, checked by the config). */
  readonly codeLength: number;
  readonly alphabet: string;
}

/** Market limits of cashback (Market config `promotions.cashback`). */
export interface CashbackRules {
  readonly maxBps: number;
  /** The most one order may be credited, minor units; a promotion's own cap is at most this. */
  readonly maxCapMinor: bigint;
  /** The least a seller's own cashback may credit (bps); null when the Market sets none. */
  readonly sellerMinBps: number | null;
}

/** One tier of a tiered cart discount: the goods amount it starts at and its reward. */
export interface TierDraft {
  readonly thresholdMinor: bigint;
  readonly reward: Reward;
}

/** One item of a bundle: a product and how many units of it make one set. */
export interface BundleItemDraft {
  readonly productId: Id<'Product'>;
  readonly quantity: number;
}

export interface PromotionDraft extends GoodsTargets {
  readonly type: CreatableType;
  readonly name: string;
  readonly funding: Funding;
  readonly platformSplitBps: number | null;
  readonly combinable: boolean;
  readonly code: string | null;
  readonly startsAt: Temporal.Instant;
  readonly endsAt: Temporal.Instant | null;
  readonly testMode: boolean;
  readonly specialCampaign: boolean;
  readonly reward: Reward;
  readonly capMinor: bigint | null;
  readonly maxPerOrderMinor: bigint | null;
  readonly maxTotalUses: number | null;
  readonly maxUsesPerCustomer: number | null;
  readonly budgetMinor: bigint | null;
  readonly minSpendMinor: bigint | null;
  /** Empty is any seller (a co-funded campaign still needs the sellers' opt-in). */
  readonly sellerIds: readonly Id<'Seller'>[];
  /** Empty is any delivery zone. */
  readonly zones: readonly string[];
  // Phase 2 parameters, set for their type only (checkDraft). The reward of a TIERED_CART is its
  // highest tier; the reward of a MULTI_BUY is FIXED with the price of one group; the reward of a
  // BUNDLE is FIXED with the amount off one set; the reward of BUY_X_GET_Y and FLASH_SALE is per
  // unit (PERCENT or FIXED off the unit price).
  /** TIERED_CART: the tiers, lowest threshold first. */
  readonly tiers: readonly TierDraft[];
  /** BUY_X_GET_Y: buy this many units... */
  readonly buyQty: number | null;
  /** ...and the cheapest this many more get the reward. GIFT_WITH_PURCHASE: the free units. */
  readonly getQty: number | null;
  /** MULTI_BUY: units in one group. */
  readonly groupQty: number | null;
  /** BUNDLE: the items of one set (also the promotion's product targets). */
  readonly bundleItems: readonly BundleItemDraft[];
  /** BUY_X_GET_Y, MULTI_BUY, BUNDLE: the most groups or sets in one order; null for no limit. */
  readonly maxRepeatsPerOrder: number | null;
  /**
   * GIFT_WITH_PURCHASE: the product that is free from `minSpendMinor` in its store. `reward` is
   * FIXED: the highest list price one gift unit may have, not money off.
   */
  readonly giftProductId: Id<'Product'> | null;
  /** FLASH_SALE: the units the sale may sell in all. */
  readonly flashUnitLimit: number | null;
  /** FLASH_SALE: the IANA zone of the owning party, in which the window was written. */
  readonly flashTimeZone: string | null;
  /**
   * FLASH_SALE of a seller: the use-by or best-before date of the units it sells, for a near-expiry
   * sale; null for any other sale. It never changes: buyers were told it.
   */
  readonly packDate: PackDate | null;
  // Phase 3 parameters, set for their type only (checkDraft).
  /**
   * CUSTOMER_GROUP: the segment. DELIVERY_ZONE uses `zones`. A platform's CART_CODE or BATCH_CODE:
   * MANUAL_GROUP for a code that only the members of the group may use, else null.
   */
  readonly segmentKind: SegmentKind | null;
  /**
   * CUSTOMER_GROUP: whole days since the customer's last order, from anybody (RETURNING_CUSTOMER) or
   * from the seller itself (SELLER_RETURNING).
   */
  readonly segmentMinDays: number | null;
  /**
   * MANUAL_GROUP: the id of one of the Market's manual customer groups (owned by
   * `customers`). Only an id: whether a customer is in it is asked at the quote, fail closed.
   */
  readonly segmentGroupId: string | null;
  /**
   * REFERRAL: the credit the new customer gets, minor units; `reward` (FIXED) is the referrer's.
   * CASHBACK: `reward` is PERCENT of the goods paid and `capMinor` the most one order is credited
   * (a seller's own cashback, customers phase 4c: the most one of its seller orders is credited).
   */
  readonly refereeRewardMinor: bigint | null;
  /**
   * The hours and weekdays it runs in, on the owner's clock; null for any time between its start and
   * end. The zone is not the caller's to choose: a stored promotion has it ({@link PromotionRecord}).
   */
  readonly hours: HoursRule | null;
}

/**
 * A public code at or above this share of the goods is worth a second look (codes spread to coupon
 * sites). The admin form warns; nothing is refused.
 */
export const CODE_WARNING_BPS = 1000;

/** Words that promise a discount on everything the marketplace sells, in the launch languages. */
const WHOLE_SITE_WORDS: readonly RegExp[] = [
  /(?<![a-z])(?:site|store|shop|market(?:place)?|platform)[\s_-]*wide/u,
  /(?:entire|whole)[\s_-]*(?:site|store|shop|marketplace)/u,
  /(?<![a-z])(?:all|every)[\s_-]*(?:products?|items?|things?|stores?|shops?|sellers?)/u,
  /everything/u,
  // Escaped: the space in "همه ی" is often a zero-width non-joiner (200C), the ezafe a hamza (0654).
  /(?<!\p{L})(?:هم[هۀ]|تمام|[کك]ل)\u0654?[\s\u200c]*(?:[یي][\s\u200c]*)?(?:محصولات|[کك]الاها|فروشگاه|سا[یي]ت)/u,
  /(?:جميع|كل)\s*(?:المنتجات|المتجر|الموقع)/u,
];

/** Whether a name or a code says that the discount is on the whole marketplace. */
export function promisesWholeSite(text: string): boolean {
  const plain = text.normalize('NFKC').toLowerCase();
  // A joiner inside a word is not seen, so the words are looked for without them as well.
  const joined = withoutJoiners(plain);
  return WHOLE_SITE_WORDS.some((word) => word.test(plain) || word.test(joined));
}

/** What the platform keeps a promotion of its own for: the coupons buyers make from their points. */
export const SYSTEM_PURPOSES = ['POINTS_REWARD'] as const;
export type SystemPurpose = (typeof SYSTEM_PURPOSES)[number];

/** A stored promotion. */
export interface PromotionRecord extends PromotionDraft {
  readonly id: Id<'Promotion'>;
  readonly status: PromotionStatus;
  /** Null for a platform promotion. */
  readonly ownerSellerId: Id<'Seller'> | null;
  readonly currency: string;
  /**
   * With the zone of the owning party, read when the promotion was saved: a seller's own zone, the
   * Market's for the platform and its campaigns (ADR-0005, marketing plan R21).
   */
  readonly hours: PromotionHours | null;
  /** An admin approved (or reviewed) this exact promotion; lifts the cautious limit of a seller's fixed reward. */
  readonly priorApproved: boolean;
  readonly pausedBy: PausedBy | null;
  /**
   * Set on a promotion the platform keeps for itself (one per purpose and Market): nobody made it, so
   * nobody edits it, and only the coupons of its purpose come from it. Absent or null: an ordinary one.
   */
  readonly systemPurpose?: SystemPurpose | null;
  /**
   * Never stored: set by a personal coupon for one free delivery (domain/coupon.ts), which takes one
   * delivery charge off instead of an amount off the goods.
   */
  readonly oneDelivery?: boolean;
  /** Null for a promotion the platform keeps for itself (`systemPurpose`). */
  readonly createdByAccountId: Id<'Account'> | null;
  readonly createdAt: Temporal.Instant;
  readonly updatedAt: Temporal.Instant;
}

export type Owner =
  { readonly kind: 'platform' } | { readonly kind: 'seller'; readonly sellerId: Id<'Seller'> };

export const MAX_NAME_LENGTH = 120;
export const MAX_PRODUCT_TARGETS = 500;
export const MAX_CATEGORY_TARGETS = 50;
export const MAX_BRAND_TARGETS = 50;
export const MAX_COLLECTION_TARGETS = 10;
export const MAX_SELLER_TARGETS = 100;
export const MAX_ZONE_TARGETS = 50;
export const MAX_BPS = 10000;
export const MAX_TIERS = 10;
export const MAX_BUNDLE_ITEMS = 20;
/** The most units a group, a set, a repeat limit or a quantity in a bundle may name. */
export const MAX_UNITS = 1000;
/** The most free units a gift with purchase may give in one order. */
export const MAX_GIFT_UNITS = 10;
/** The most days a customer-group segment may name (about ten years). */
export const MAX_SEGMENT_DAYS = 3650;
/** Types only a seller makes, types only an admin makes (the rest either, with the owner's money). */
export const SELLER_ONLY_TYPES: readonly CreatableType[] = [
  'SELLER_SALE',
  'BUY_X_GET_Y',
  'MULTI_BUY',
  'BUNDLE',
  'STORE_FOLLOWER',
];
export const ADMIN_ONLY_TYPES: readonly CreatableType[] = [
  'FREE_SHIPPING',
  'CO_FUNDED_CAMPAIGN',
  'TIERED_CART',
  'BATCH_CODE',
  'CUSTOMER_GROUP',
  'REFERRAL',
  'CASHBACK',
];
/** Every type a seller may own (CUSTOMER_GROUP: only for its own customers, CASHBACK: only for its exclusive ones). */
export const SELLER_TYPES: readonly CreatableType[] = [
  ...SELLER_ONLY_TYPES,
  'CART_DISCOUNT',
  'CART_CODE',
  'FLASH_SALE',
  'CUSTOMER_GROUP',
  'CASHBACK',
  'GIFT_WITH_PURCHASE',
];
/** Types an owner must aim at some goods (a seller's own; the platform's flash sale names them too). */
const NEEDS_GOODS: readonly CreatableType[] = [
  'SELLER_SALE',
  'BUY_X_GET_Y',
  'MULTI_BUY',
  'FLASH_SALE',
];
/**
 * Types that take no category, brand or collection: a bundle is made of its own items, delivery
 * has no goods, and wallet credit is on the whole order.
 */
const NO_GOODS_GROUP: readonly CreatableType[] = [
  'BUNDLE',
  'FREE_SHIPPING',
  'REFERRAL',
  'CASHBACK',
];
const CODE_PATTERN = /^[A-Z0-9][A-Z0-9-]{3,31}$/;
const ZONE_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_COUNT = 2_000_000_000;

/** The layer a type belongs to; an owner decides between the seller cart and the platform cart. */
export function layerOf(
  type: DiscountType | PromotionType,
  owner: Owner | 'seller' | 'platform',
): 'ITEM' | 'SELLER_CART' | 'PLATFORM_CART' | 'SHIPPING' {
  const kind = typeof owner === 'string' ? owner : owner.kind;
  switch (type) {
    case 'SELLER_SALE':
    case 'CO_FUNDED_CAMPAIGN':
    case 'BUY_X_GET_Y':
    case 'MULTI_BUY':
    case 'BUNDLE':
    case 'FLASH_SALE':
      return 'ITEM';
    case 'CART_DISCOUNT':
    case 'CART_CODE':
    case 'GIFT_WITH_PURCHASE':
      return kind === 'seller' ? 'SELLER_CART' : 'PLATFORM_CART';
    case 'FIRST_ORDER':
    case 'TIERED_CART':
    case 'BATCH_CODE':
      return 'PLATFORM_CART';
    // A seller's customer-group discount (its own customers) is on its own items only.
    case 'CUSTOMER_GROUP':
      return kind === 'seller' ? 'SELLER_CART' : 'PLATFORM_CART';
    case 'STORE_FOLLOWER':
      return 'SELLER_CART';
    case 'FREE_SHIPPING':
      return 'SHIPPING';
  }
}

/** The layer a promotion is calculated in: its type's, or delivery for a coupon for one free delivery. */
export const layerOfRecord = (
  record: Pick<PromotionRecord, 'ownerSellerId' | 'oneDelivery'> & { readonly type: DiscountType },
): ReturnType<typeof layerOf> =>
  record.oneDelivery === true
    ? 'SHIPPING'
    : layerOf(record.type, record.ownerSellerId === null ? 'platform' : 'seller');

/**
 * The types whose name buyers read: the Follow button of a store shows its follower gifts by name.
 * Every other name is for the seller and the admins only (`code-answer.ts` keeps it out of the cart).
 * A type whose name a buyer is shown belongs here, so that the name is checked for claims.
 */
const NAMED_TO_BUYERS: readonly CreatableType[] = ['STORE_FOLLOWER'];
export const buyersReadName = (type: CreatableType): boolean => NAMED_TO_BUYERS.includes(type);

/** The platform's share of a promotion's discounts, in basis points. */
export function platformShareBps(funding: Funding, splitBps: number | null): number {
  if (funding === 'SELLER') return 0;
  if (funding === 'PLATFORM') return MAX_BPS;
  return splitBps ?? 0;
}

/** Normalises a typed code: trimmed, upper case. */
export const normaliseCode = (text: string): string => text.trim().toUpperCase();

export const isCodeShape = (code: string): boolean => CODE_PATTERN.test(code);

/** The platform's money at stake in a budget (what a fresh two-step code protects). */
export function platformExposure(
  funding: Funding,
  splitBps: number | null,
  budget: bigint | null,
): bigint {
  if (budget === null) return 0n;
  return (budget * BigInt(platformShareBps(funding, splitBps))) / 10000n;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isIn = <T extends string>(list: readonly T[], value: unknown): value is T =>
  typeof value === 'string' && (list as readonly string[]).includes(value);

function plainName(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (text.length === 0 || hasHiddenCharacter(text)) return null;
  return text;
}

function optionalMoney(
  raw: unknown,
  path: string,
  issues: FieldIssue[],
  { min }: { min: bigint },
): bigint | null {
  if (raw === undefined || raw === null) return null;
  const parsed = parseMinorUnits(raw);
  if (!parsed.ok || parsed.value < min) {
    issues.push({ path, code: 'value' });
    return null;
  }
  return parsed.value;
}

function optionalCount(raw: unknown, path: string, issues: FieldIssue[]): number | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 1 || raw > MAX_COUNT) {
    issues.push({ path, code: 'value' });
    return null;
  }
  return raw;
}

/** An ISO instant from an untrusted body, or null. */
export function instantOf(raw: unknown): Temporal.Instant | null {
  if (typeof raw !== 'string') return null;
  try {
    return Temporal.Instant.from(raw);
  } catch {
    return null;
  }
}

function idList<K extends string>(
  raw: unknown,
  path: string,
  max: number,
  issues: FieldIssue[],
): Id<K>[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw) || raw.length > max) {
    issues.push({ path, code: Array.isArray(raw) ? 'too-many' : 'type' });
    return [];
  }
  const out: Id<K>[] = [];
  for (const [index, item] of raw.entries()) {
    const parsed = typeof item === 'string' ? parseId<K>(item) : null;
    if (parsed === null || !parsed.ok) {
      issues.push({ path: `${path}.${index}`, code: 'value' });
    } else if (!out.includes(parsed.value)) {
      out.push(parsed.value);
    }
  }
  return out;
}

function parseReward(raw: unknown, path: string, issues: FieldIssue[]): Reward | null {
  if (!isRecord(raw) || !isIn(REWARD_KINDS, raw.kind)) {
    issues.push({ path, code: 'value' });
    return null;
  }
  if (raw.kind === 'PERCENT') {
    const bps = raw.bps;
    if (typeof bps !== 'number' || !Number.isInteger(bps) || bps < 1 || bps > MAX_BPS) {
      issues.push({ path: `${path}.bps`, code: 'value' });
      return null;
    }
    return { kind: 'PERCENT', bps };
  }
  const amount = parseMinorUnits(raw.amountMinor);
  if (!amount.ok || amount.value < 1n) {
    issues.push({ path: `${path}.amountMinor`, code: 'value' });
    return null;
  }
  return { kind: 'FIXED', amount: amount.value };
}

function boundedCount(
  raw: unknown,
  path: string,
  issues: FieldIssue[],
  max: number,
): number | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 1 || raw > max) {
    issues.push({ path, code: 'value' });
    return null;
  }
  return raw;
}

function parseTiers(raw: unknown, issues: FieldIssue[]): TierDraft[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw) || raw.length > MAX_TIERS) {
    issues.push({ path: 'tiers', code: Array.isArray(raw) ? 'too-many' : 'type' });
    return [];
  }
  const tiers: TierDraft[] = [];
  for (const [index, item] of raw.entries()) {
    const at = `tiers.${index}`;
    if (!isRecord(item)) {
      issues.push({ path: at, code: 'type' });
      continue;
    }
    const threshold = parseMinorUnits(item.thresholdMinor);
    if (!threshold.ok || threshold.value < 1n)
      issues.push({ path: `${at}.thresholdMinor`, code: 'value' });
    const reward = parseReward(item.reward, `${at}.reward`, issues);
    if (threshold.ok && threshold.value >= 1n && reward !== null) {
      tiers.push({ thresholdMinor: threshold.value, reward });
    }
  }
  return tiers.sort((a, b) =>
    a.thresholdMinor < b.thresholdMinor ? -1 : a.thresholdMinor > b.thresholdMinor ? 1 : 0,
  );
}

function parseBundleItems(raw: unknown, issues: FieldIssue[]): BundleItemDraft[] {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw) || raw.length > MAX_BUNDLE_ITEMS) {
    issues.push({ path: 'bundleItems', code: Array.isArray(raw) ? 'too-many' : 'type' });
    return [];
  }
  const items: BundleItemDraft[] = [];
  for (const [index, item] of raw.entries()) {
    const at = `bundleItems.${index}`;
    if (!isRecord(item)) {
      issues.push({ path: at, code: 'type' });
      continue;
    }
    const productId =
      typeof item.productId === 'string' ? parseId<'Product'>(item.productId) : null;
    if (productId === null || !productId.ok) {
      issues.push({ path: `${at}.productId`, code: 'value' });
      continue;
    }
    if (items.some((other) => other.productId === productId.value)) {
      issues.push({ path: `${at}.productId`, code: 'duplicate' });
      continue;
    }
    const quantity = boundedCount(item.quantity ?? 1, `${at}.quantity`, issues, MAX_UNITS);
    if (quantity !== null) items.push({ productId: productId.value, quantity });
  }
  return items.sort((a, b) => (a.productId < b.productId ? -1 : a.productId > b.productId ? 1 : 0));
}

/** The IANA zone a flash window is written in: a zone this runtime knows, in its canonical spelling. */
function zoneOf(raw: unknown): string | null {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 64) return null;
  try {
    return Temporal.Instant.fromEpochMilliseconds(0).toZonedDateTimeISO(raw).timeZoneId;
  } catch {
    return null;
  }
}

/** `{ weekdays, from?, until? }`: no times is the whole day; `until` 00:00 is the end of the day. */
function parseHours(raw: unknown, issues: FieldIssue[]): HoursRule | null {
  if (raw === undefined || raw === null) return null;
  if (!isRecord(raw)) {
    issues.push({ path: 'hours', code: 'type' });
    return null;
  }
  const before = issues.length;
  const bad = (path: string, code: string) => issues.push({ path: `hours.${path}`, code });
  // The server decides whose clock it is; a caller that names one is told so, not ignored.
  if (raw.timeZone !== undefined) bad('timeZone', 'not-allowed');
  const days: readonly unknown[] = Array.isArray(raw.weekdays) ? raw.weekdays : [];
  const weekdays = WEEKDAYS.filter((day) => days.includes(day));
  if (days.length === 0) bad('weekdays', 'required');
  else if (weekdays.length !== days.length) bad('weekdays', 'value');

  let fromMinute = 0;
  let untilMinute = MINUTES_PER_DAY;
  const given = (value: unknown) => value !== undefined && value !== null;
  if (given(raw.from) || given(raw.until)) {
    const time = (key: 'from' | 'until'): number => {
      const minute = minuteOf(raw[key]);
      if (minute === null) bad(key, given(raw[key]) ? 'value' : 'required');
      return minute ?? 0;
    };
    fromMinute = time('from');
    untilMinute = time('until') || MINUTES_PER_DAY;
    if (issues.length === before && fromMinute === untilMinute) bad('until', 'same-time');
  }
  const hours = { weekdays, fromMinute, untilMinute };
  if (issues.length === before && isAlways(hours)) issues.push({ path: 'hours', code: 'always' });
  return issues.length === before ? hours : null;
}

/** `{ kind, date }`: what the pack of a near-expiry sale says. */
function parsePackDate(raw: unknown, issues: FieldIssue[]): PackDate | null {
  if (raw === undefined || raw === null) return null;
  if (!isRecord(raw)) {
    issues.push({ path: 'flash.packDate', code: 'type' });
    return null;
  }
  const kind = isIn(PACK_DATE_KINDS, raw.kind) ? raw.kind : null;
  const date = packDayOf(raw.date);
  if (kind === null) issues.push({ path: 'flash.packDate.kind', code: 'value' });
  if (date === null) {
    issues.push({
      path: 'flash.packDate.date',
      code: raw.date === undefined || raw.date === '' ? 'required' : 'value',
    });
  }
  return kind === null || date === null ? null : { kind, date };
}

/**
 * A flash sale's wall-clock time in the owning party's zone, as an instant. A time that does not
 * exist or happens twice in that zone (a clock change) is refused, never guessed.
 */
function localInstant(raw: unknown, zone: string): Temporal.Instant | null {
  if (typeof raw !== 'string') return null;
  try {
    return Temporal.PlainDateTime.from(raw, { overflow: 'reject' })
      .toZonedDateTime(zone, { disambiguation: 'reject' })
      .toInstant();
  } catch {
    return null;
  }
}

/**
 * Reads a draft from an untrusted body: types, shapes and sizes only. Amounts arrive as digit
 * strings of minor units (ADR-0007), instants as ISO text. Business rules are
 * {@link checkDraft}. Issues carry a path and a code, never the value.
 */
export function parseDraft(raw: unknown): Result<PromotionDraft, readonly FieldIssue[]> {
  const issues: FieldIssue[] = [];
  if (!isRecord(raw)) return err([{ path: '', code: 'type' }]);

  const type = isIn(CREATABLE_TYPES, raw.type) ? raw.type : null;
  if (type === null) issues.push({ path: 'type', code: 'value' });
  const name = plainName(raw.name);
  if (name === null)
    issues.push({ path: 'name', code: raw.name === undefined ? 'required' : 'value' });
  else if (name.length > MAX_NAME_LENGTH) issues.push({ path: 'name', code: 'too-long' });
  const funding = isIn(FUNDINGS, raw.funding) ? raw.funding : null;
  if (funding === null) issues.push({ path: 'funding', code: 'value' });

  let platformSplit: number | null = null;
  if (raw.platformSplitBps !== undefined && raw.platformSplitBps !== null) {
    const split = raw.platformSplitBps;
    if (typeof split !== 'number' || !Number.isInteger(split) || split < 1 || split > MAX_BPS - 1) {
      issues.push({ path: 'platformSplitBps', code: 'value' });
    } else {
      platformSplit = split;
    }
  }

  const bool = (key: string, fallback: boolean): boolean => {
    const value = raw[key];
    if (value === undefined) return fallback;
    if (typeof value !== 'boolean') {
      issues.push({ path: key, code: 'value' });
      return fallback;
    }
    return value;
  };
  const combinable = bool('combinable', true);
  const testMode = bool('testMode', false);
  const specialCampaign = bool('specialCampaign', false);

  let code: string | null = null;
  if (raw.code !== undefined && raw.code !== null) {
    if (typeof raw.code !== 'string' || !CODE_PATTERN.test(normaliseCode(raw.code))) {
      issues.push({ path: 'code', code: 'value' });
    } else {
      code = normaliseCode(raw.code);
    }
  }

  // A flash sale carries its limit and the zone of the owning party; its window may be written as
  // wall-clock times in that zone (stored as the instants they are) or as instants.
  let flashUnitLimit: number | null = null;
  let flashTimeZone: string | null = null;
  let packDate: PackDate | null = null;
  let flashStart: Temporal.Instant | null = null;
  let flashEnd: Temporal.Instant | null = null;
  const rawFlash = raw.flash;
  if (rawFlash !== undefined && rawFlash !== null) {
    if (!isRecord(rawFlash)) {
      issues.push({ path: 'flash', code: 'type' });
    } else {
      flashUnitLimit = boundedCount(rawFlash.unitLimit, 'flash.unitLimit', issues, MAX_COUNT);
      if (flashUnitLimit === null && rawFlash.unitLimit === undefined) {
        issues.push({ path: 'flash.unitLimit', code: 'required' });
      }
      flashTimeZone = zoneOf(rawFlash.timeZone);
      if (flashTimeZone === null) {
        issues.push({
          path: 'flash.timeZone',
          code: rawFlash.timeZone === undefined ? 'required' : 'value',
        });
      }
      packDate = parsePackDate(rawFlash.packDate, issues);
      const hasLocal = rawFlash.startsLocal !== undefined || rawFlash.endsLocal !== undefined;
      if (hasLocal && flashTimeZone !== null) {
        flashStart = localInstant(rawFlash.startsLocal, flashTimeZone);
        flashEnd = localInstant(rawFlash.endsLocal, flashTimeZone);
        if (flashStart === null) issues.push({ path: 'flash.startsLocal', code: 'value' });
        if (flashEnd === null) issues.push({ path: 'flash.endsLocal', code: 'value' });
        if (raw.startsAt !== undefined) issues.push({ path: 'startsAt', code: 'not-allowed' });
        if (raw.endsAt !== undefined && raw.endsAt !== null) {
          issues.push({ path: 'endsAt', code: 'not-allowed' });
        }
      }
    }
  }

  const startsAt = flashStart ?? instantOf(raw.startsAt);
  if (
    startsAt === null &&
    flashStart === null &&
    !issues.some((i) => i.path.startsWith('flash.starts'))
  ) {
    issues.push({ path: 'startsAt', code: raw.startsAt === undefined ? 'required' : 'value' });
  }
  let endsAt: Temporal.Instant | null = flashEnd;
  if (flashEnd === null && raw.endsAt !== undefined && raw.endsAt !== null) {
    endsAt = instantOf(raw.endsAt);
    if (endsAt === null) issues.push({ path: 'endsAt', code: 'value' });
  }

  // The reward of a tiered cart and of a multi-buy is derived from their own fields.
  const tiers = parseTiers(raw.tiers, issues);
  const groupPrice = optionalMoney(raw.groupPriceMinor, 'groupPriceMinor', issues, { min: 1n });
  let reward: Reward | null = null;
  if (type === 'TIERED_CART' || type === 'MULTI_BUY') {
    if (raw.reward !== undefined) issues.push({ path: 'reward', code: 'not-allowed' });
    if (type === 'TIERED_CART') {
      const top = tiers.at(-1);
      if (top !== undefined) reward = top.reward;
      else if (!issues.some((issue) => issue.path.startsWith('tiers'))) {
        issues.push({ path: 'tiers', code: 'required' });
      }
    } else if (groupPrice !== null) {
      reward = { kind: 'FIXED', amount: groupPrice };
    } else if (raw.groupPriceMinor === undefined) {
      issues.push({ path: 'groupPriceMinor', code: 'required' });
    }
  } else {
    reward = parseReward(raw.reward, 'reward', issues);
  }

  const capMinor = optionalMoney(raw.capMinor, 'capMinor', issues, { min: 1n });
  const maxPerOrderMinor = optionalMoney(raw.maxPerOrderMinor, 'maxPerOrderMinor', issues, {
    min: 1n,
  });
  const budgetMinor = optionalMoney(raw.budgetMinor, 'budgetMinor', issues, { min: 1n });
  const minSpendMinor = optionalMoney(raw.minSpendMinor, 'minSpendMinor', issues, { min: 0n });
  const maxTotalUses = optionalCount(raw.maxTotalUses, 'maxTotalUses', issues);
  const maxUsesPerCustomer = optionalCount(raw.maxUsesPerCustomer, 'maxUsesPerCustomer', issues);

  // Phase 3: the segment of a customer-group discount and the credit of the new customer.
  let segmentKind: SegmentKind | null = null;
  let segmentMinDays: number | null = null;
  let segmentGroupId: string | null = null;
  if (raw.segment !== undefined && raw.segment !== null) {
    if (!isRecord(raw.segment)) {
      issues.push({ path: 'segment', code: 'type' });
    } else {
      if (isIn(SEGMENT_KINDS, raw.segment.kind)) segmentKind = raw.segment.kind;
      else issues.push({ path: 'segment.kind', code: 'value' });
      segmentMinDays = boundedCount(
        raw.segment.minDaysSinceLastOrder,
        'segment.minDaysSinceLastOrder',
        issues,
        MAX_SEGMENT_DAYS,
      );
      if (raw.segment.groupId !== undefined && raw.segment.groupId !== null) {
        const parsed =
          typeof raw.segment.groupId === 'string'
            ? parseId<'CustomerGroup'>(raw.segment.groupId)
            : null;
        if (parsed === null || !parsed.ok) issues.push({ path: 'segment.groupId', code: 'format' });
        else segmentGroupId = parsed.value;
      }
    }
  }
  const hours = parseHours(raw.hours, issues);
  const refereeRewardMinor = optionalMoney(raw.refereeRewardMinor, 'refereeRewardMinor', issues, {
    min: 1n,
  });

  const buyQty = boundedCount(raw.buyQty, 'buyQty', issues, MAX_UNITS);
  const getQty = boundedCount(raw.getQty, 'getQty', issues, MAX_UNITS);
  const groupQty = boundedCount(raw.groupQty, 'groupQty', issues, MAX_UNITS);
  const maxRepeatsPerOrder = boundedCount(
    raw.maxRepeatsPerOrder,
    'maxRepeatsPerOrder',
    issues,
    MAX_UNITS,
  );
  let giftProductId: Id<'Product'> | null = null;
  if (raw.giftProductId !== undefined && raw.giftProductId !== null) {
    const parsed =
      typeof raw.giftProductId === 'string' ? parseId<'Product'>(raw.giftProductId) : null;
    if (parsed === null || !parsed.ok) issues.push({ path: 'giftProductId', code: 'value' });
    else giftProductId = parsed.value;
  }
  const bundleItems = parseBundleItems(raw.bundleItems, issues);
  if (type === 'BUNDLE' && raw.bundleItems === undefined) {
    issues.push({ path: 'bundleItems', code: 'required' });
  }
  // The products of a bundle are its items: they cannot be named twice.
  if (type === 'BUNDLE' && raw.productIds !== undefined && raw.productIds !== null) {
    issues.push({ path: 'productIds', code: 'not-allowed' });
  }
  const productIds =
    type === 'BUNDLE'
      ? bundleItems.map((item) => item.productId)
      : idList<'Product'>(raw.productIds, 'productIds', MAX_PRODUCT_TARGETS, issues);
  const categoryIds = idList<'Category'>(
    raw.categoryIds,
    'categoryIds',
    MAX_CATEGORY_TARGETS,
    issues,
  );
  const brandIds = idList<'Brand'>(raw.brandIds, 'brandIds', MAX_BRAND_TARGETS, issues);
  const collectionIds = idList<'StorefrontShowcase'>(
    raw.collectionIds,
    'collectionIds',
    MAX_COLLECTION_TARGETS,
    issues,
  );
  const sellerIds = idList<'Seller'>(raw.sellerIds, 'sellerIds', MAX_SELLER_TARGETS, issues);
  const zones: string[] = [];
  if (raw.zones !== undefined && raw.zones !== null) {
    if (!Array.isArray(raw.zones) || raw.zones.length > MAX_ZONE_TARGETS) {
      issues.push({ path: 'zones', code: Array.isArray(raw.zones) ? 'too-many' : 'type' });
    } else {
      for (const [index, zone] of raw.zones.entries()) {
        if (typeof zone !== 'string' || !ZONE_PATTERN.test(zone)) {
          issues.push({ path: `zones.${index}`, code: 'value' });
        } else if (!zones.includes(zone)) {
          zones.push(zone);
        }
      }
    }
  }

  if (
    issues.length > 0 ||
    type === null ||
    name === null ||
    funding === null ||
    startsAt === null ||
    reward === null
  ) {
    return err(issues);
  }
  return ok({
    type,
    name,
    funding,
    platformSplitBps: platformSplit,
    combinable,
    code,
    startsAt,
    endsAt,
    testMode,
    specialCampaign,
    reward,
    capMinor,
    maxPerOrderMinor,
    maxTotalUses,
    maxUsesPerCustomer,
    budgetMinor,
    minSpendMinor,
    productIds,
    categoryIds,
    brandIds,
    collectionIds,
    sellerIds,
    zones,
    tiers,
    buyQty,
    getQty,
    groupQty,
    bundleItems,
    maxRepeatsPerOrder,
    giftProductId,
    flashUnitLimit,
    flashTimeZone,
    packDate,
    segmentKind,
    segmentMinDays,
    segmentGroupId,
    refereeRewardMinor,
    hours,
  });
}

/**
 * The reward the Market's percent limits are read against. A percent off a unit is that percent;
 * "buy X get Y" at a percent is the share of a full group it takes off (buy 2 get 1 free is
 * 3333 bps), so the limits mean the same for every type. A gift with purchase is its highest price as
 * a share of the smallest cart that earns it (rounded up). A fixed amount, a group price and an
 * amount off a set cannot be compared with a price here: the calculation holds them to the same
 * limits per line instead.
 */
export function approvalRewardOf(
  draft: Pick<PromotionDraft, 'type' | 'reward' | 'buyQty' | 'getQty' | 'minSpendMinor'>,
): Reward {
  if (draft.type === 'GIFT_WITH_PURCHASE' && draft.reward.kind === 'FIXED') {
    const value = draft.reward.amount * BigInt(draft.getQty ?? 1);
    const cart = (draft.minSpendMinor ?? 0n) + value;
    return { kind: 'PERCENT', bps: Number((value * BigInt(MAX_BPS) + cart - 1n) / cart) };
  }
  if (
    draft.type === 'BUY_X_GET_Y' &&
    draft.reward.kind === 'PERCENT' &&
    draft.buyQty !== null &&
    draft.getQty !== null
  ) {
    return {
      kind: 'PERCENT',
      bps: Math.floor((draft.getQty * draft.reward.bps) / (draft.buyQty + draft.getQty)),
    };
  }
  return draft.reward;
}

/**
 * Fills what is left out: the days of a returning-customer segment, from the Market's config, and
 * the one use a first order from a shop can have. Called before {@link checkDraft}, at create and at
 * edit.
 */
export function withMarketDefaults(draft: PromotionDraft, rules: PromotionRules): PromotionDraft {
  if (
    draft.type === 'CUSTOMER_GROUP' &&
    draft.segmentKind === 'SELLER_NEW' &&
    draft.maxUsesPerCustomer === null
  ) {
    return { ...draft, maxUsesPerCustomer: 1 };
  }
  if (
    draft.type === 'CUSTOMER_GROUP' &&
    hasDays(draft.segmentKind) &&
    draft.segmentMinDays === null &&
    rules.customerGroupReturningDays != null
  ) {
    return { ...draft, segmentMinDays: rules.customerGroupReturningDays };
  }
  return draft;
}

/**
 * A near-expiry sale (marketing plan PR 2.4): a seller's, on listed products (whoever lists them has
 * the packs in hand, and a category would take in ones that are fresh), and over by the end of the
 * date on the pack.
 */
function checkPackDate(
  draft: PromotionDraft,
  packDate: PackDate,
  bad: (path: string, code: string) => unknown,
  rules: PromotionRules,
): void {
  if (rules.nearExpirySale !== true) bad('flash.packDate', 'unavailable');
  if (draft.funding !== 'SELLER') bad('flash.packDate', 'not-allowed');
  if (draft.categoryIds.length > 0) bad('categoryIds', 'not-allowed');
  if (draft.brandIds.length > 0) bad('brandIds', 'not-allowed');
  if (
    draft.endsAt !== null &&
    draft.flashTimeZone !== null &&
    Temporal.Instant.compare(draft.endsAt, endOfPackDate(packDate, draft.flashTimeZone)) > 0
  ) {
    bad('endsAt', 'after-pack-date');
  }
}

/** The fields each type needs, allows and forbids; the numbers of the type are checked with them. */
function checkTypeFields(
  draft: PromotionDraft,
  bad: (path: string, code: string) => unknown,
  rules: PromotionRules,
): void {
  const only = (present: boolean, type: CreatableType | readonly CreatableType[], path: string) => {
    const types = typeof type === 'string' ? [type] : type;
    if (present && !types.includes(draft.type)) bad(path, 'not-allowed');
  };
  // A segment belongs to a customer-group discount, to a code for one group (below), and (exclusive
  // customers only) to a seller's own cashback (customers phase 4c).
  only(
    draft.segmentKind !== null || draft.segmentMinDays !== null || draft.segmentGroupId !== null,
    ['CUSTOMER_GROUP', 'CASHBACK', ...CODE_TYPES],
    'segment',
  );
  only(draft.refereeRewardMinor !== null, 'REFERRAL', 'refereeRewardMinor');
  only(draft.tiers.length > 0, 'TIERED_CART', 'tiers');
  only(draft.buyQty !== null, 'BUY_X_GET_Y', 'buyQty');
  only(draft.getQty !== null, ['BUY_X_GET_Y', 'GIFT_WITH_PURCHASE'], 'getQty');
  only(draft.giftProductId !== null, 'GIFT_WITH_PURCHASE', 'giftProductId');
  only(draft.groupQty !== null, 'MULTI_BUY', 'groupQty');
  only(draft.bundleItems.length > 0, 'BUNDLE', 'bundleItems');
  only(draft.flashUnitLimit !== null, 'FLASH_SALE', 'flash');
  only(draft.flashTimeZone !== null, 'FLASH_SALE', 'flash');
  only(draft.packDate !== null, 'FLASH_SALE', 'flash');
  only(
    draft.maxRepeatsPerOrder !== null,
    ['BUY_X_GET_Y', 'MULTI_BUY', 'BUNDLE'],
    'maxRepeatsPerOrder',
  );
  // A flash sale counts down to its real end; credit is earned by an order, whenever it was placed.
  if (draft.hours !== null && (draft.type === 'FLASH_SALE' || isCreditType(draft.type))) {
    bad('hours', 'not-allowed');
  }

  switch (draft.type) {
    case 'TIERED_CART': {
      if (draft.tiers.length === 0) bad('tiers', 'required');
      if (draft.minSpendMinor !== null) bad('minSpendMinor', 'not-allowed');
      const kind = draft.tiers[0]?.reward.kind;
      for (const [index, tier] of draft.tiers.entries()) {
        const before = draft.tiers[index - 1];
        if (tier.reward.kind !== kind) bad(`tiers.${index}.reward`, 'mixed-kinds');
        if (before !== undefined) {
          if (tier.thresholdMinor <= before.thresholdMinor)
            bad(`tiers.${index}.thresholdMinor`, 'not-increasing');
          const more =
            tier.reward.kind === 'PERCENT' && before.reward.kind === 'PERCENT'
              ? tier.reward.bps > before.reward.bps
              : tier.reward.kind === 'FIXED' && before.reward.kind === 'FIXED'
                ? tier.reward.amount > before.reward.amount
                : true;
          if (!more) bad(`tiers.${index}.reward`, 'not-increasing');
        }
        // A fixed amount off the goods must be less than the goods it starts at.
        if (tier.reward.kind === 'FIXED' && tier.reward.amount >= tier.thresholdMinor) {
          bad(`tiers.${index}.reward.amountMinor`, 'exceeds-threshold');
        }
      }
      break;
    }
    case 'BUY_X_GET_Y':
      if (draft.buyQty === null) bad('buyQty', 'required');
      if (draft.getQty === null) bad('getQty', 'required');
      break;
    case 'MULTI_BUY':
      if (draft.groupQty === null) bad('groupQty', 'required');
      else if (draft.groupQty < 2) bad('groupQty', 'value');
      break;
    case 'BUNDLE':
      if (draft.bundleItems.length < 2) bad('bundleItems', 'too-few');
      if (draft.reward.kind !== 'FIXED') bad('reward.kind', 'value');
      break;
    case 'GIFT_WITH_PURCHASE': {
      if (rules.giftWithPurchase !== true) bad('type', 'unavailable');
      if (draft.giftProductId === null) bad('giftProductId', 'required');
      if (draft.getQty === null) bad('getQty', 'required');
      else if (draft.getQty > MAX_GIFT_UNITS) bad('getQty', 'value');
      if (draft.minSpendMinor === null) bad('minSpendMinor', 'required');
      else if (draft.minSpendMinor < 1n) bad('minSpendMinor', 'value');
      if (draft.reward.kind !== 'FIXED') bad('reward.kind', 'value');
      // A gift is given whole or not at all, so nothing may hold its amount down.
      if (draft.maxPerOrderMinor !== null) bad('maxPerOrderMinor', 'not-allowed');
      if (
        draft.budgetMinor !== null &&
        draft.reward.kind === 'FIXED' &&
        draft.budgetMinor < draft.reward.amount * BigInt(draft.getQty ?? 1)
      ) {
        bad('budgetMinor', 'below-one-gift');
      }
      // The gift and the goods that earn it are of one store: a seller's own, or the one named here.
      if (draft.funding !== 'SELLER' && draft.sellerIds.length !== 1) bad('sellerIds', 'one-store');
      break;
    }
    case 'FLASH_SALE':
      if (draft.flashUnitLimit === null) bad('flash.unitLimit', 'required');
      if (draft.flashTimeZone === null) bad('flash.timeZone', 'required');
      // A real end, so a countdown is never faked.
      if (draft.endsAt === null) bad('endsAt', 'required');
      if (draft.packDate !== null) checkPackDate(draft, draft.packDate, bad, rules);
      break;
    case 'CUSTOMER_GROUP':
      if (draft.segmentKind === null) bad('segment.kind', 'required');
      if (draft.segmentKind !== 'MANUAL_GROUP' && draft.segmentGroupId !== null) {
        bad('segment.groupId', 'not-allowed');
      }
      if (draft.segmentKind === 'RETURNING_CUSTOMER') {
        if (draft.segmentMinDays === null) bad('segment.minDaysSinceLastOrder', 'required');
        if (draft.zones.length > 0) bad('zones', 'not-allowed');
      }
      if (draft.segmentKind === 'DELIVERY_ZONE') {
        if (draft.segmentMinDays !== null) bad('segment.minDaysSinceLastOrder', 'not-allowed');
        if (draft.zones.length === 0) bad('zones', 'required');
      }
      if (draft.segmentKind === 'MANUAL_GROUP') {
        if (draft.segmentGroupId === null) bad('segment.groupId', 'required');
        if (draft.segmentMinDays !== null) bad('segment.minDaysSinceLastOrder', 'not-allowed');
        if (draft.zones.length > 0) bad('zones', 'not-allowed');
      }
      if (SELLER_SEGMENTS.includes(draft.segmentKind)) {
        if (draft.zones.length > 0) bad('zones', 'not-allowed');
      }
      if (isShopHistorySegment(draft.segmentKind) && rules.shopCustomerGroups !== true) {
        bad('segment.kind', 'unavailable');
      }
      if (draft.segmentKind === 'SELLER_RETURNING' && draft.segmentMinDays === null) {
        bad('segment.minDaysSinceLastOrder', 'required');
      }
      // Nobody has two first orders: the use holds the second of two placed at the same time.
      if (draft.segmentKind === 'SELLER_NEW' && draft.maxUsesPerCustomer !== 1) {
        bad('maxUsesPerCustomer', 'value');
      }
      if (draft.segmentKind === 'SELLER_EXCLUSIVE' || draft.segmentKind === 'SELLER_NEW') {
        if (draft.segmentMinDays !== null) bad('segment.minDaysSinceLastOrder', 'not-allowed');
      }
      break;
    case 'CART_CODE':
    case 'BATCH_CODE':
      // A code for the members of one manual group; no other segment goes with a code.
      if (draft.segmentKind !== null && draft.segmentKind !== 'MANUAL_GROUP') {
        bad('segment.kind', 'not-allowed');
      }
      if (draft.segmentKind === 'MANUAL_GROUP' && draft.segmentGroupId === null) {
        bad('segment.groupId', 'required');
      }
      if (draft.segmentKind !== 'MANUAL_GROUP' && draft.segmentGroupId !== null) {
        bad('segment.groupId', 'not-allowed');
      }
      if (draft.segmentMinDays !== null) bad('segment.minDaysSinceLastOrder', 'not-allowed');
      break;
    case 'STORE_FOLLOWER':
      // A seller's own store: it needs no target; any of its products qualify.
      break;
    case 'REFERRAL': {
      const referral = rules.referral ?? null;
      if (referral === null) {
        bad('type', 'unavailable');
        break;
      }
      if (draft.reward.kind !== 'FIXED') bad('reward.kind', 'value');
      else if (draft.reward.amount > referral.maxRewardMinor)
        bad('reward.amountMinor', 'exceeds-market-limit');
      if (draft.refereeRewardMinor === null) bad('refereeRewardMinor', 'required');
      else if (draft.refereeRewardMinor > referral.maxRewardMinor) {
        bad('refereeRewardMinor', 'exceeds-market-limit');
      }
      // The cap on rewarded referrals of one referrer is part of the terms, and the Market bounds it.
      if (draft.maxUsesPerCustomer === null) bad('maxUsesPerCustomer', 'required');
      else if (draft.maxUsesPerCustomer > referral.maxRewardedPerReferrer) {
        bad('maxUsesPerCustomer', 'exceeds-market-limit');
      }
      for (const [present, path] of [
        [draft.capMinor !== null, 'capMinor'],
        [draft.maxPerOrderMinor !== null, 'maxPerOrderMinor'],
        [draft.productIds.length > 0, 'productIds'],
        [draft.sellerIds.length > 0, 'sellerIds'],
        [draft.zones.length > 0, 'zones'],
      ] as const) {
        if (present) bad(path, 'not-allowed');
      }
      break;
    }
    case 'CASHBACK': {
      const cashback = rules.cashback ?? null;
      if (cashback === null) {
        bad('type', 'unavailable');
        break;
      }
      if (draft.reward.kind !== 'PERCENT') bad('reward.kind', 'value');
      else if (draft.reward.bps > cashback.maxBps) bad('reward.bps', 'exceeds-market-limit');
      else if (
        draft.funding === 'SELLER' &&
        cashback.sellerMinBps !== null &&
        draft.reward.bps < cashback.sellerMinBps
      ) {
        bad('reward.bps', 'below-market-minimum');
      }
      if (draft.capMinor === null) bad('capMinor', 'required');
      else if (draft.capMinor > cashback.maxCapMinor) bad('capMinor', 'exceeds-market-limit');
      if (draft.segmentKind !== null && draft.segmentKind !== 'SELLER_EXCLUSIVE') {
        bad('segment.kind', 'not-allowed');
      }
      if (draft.segmentMinDays !== null) bad('segment.minDaysSinceLastOrder', 'not-allowed');
      if (draft.segmentGroupId !== null) bad('segment.groupId', 'not-allowed');
      for (const [present, path] of [
        [draft.maxPerOrderMinor !== null, 'maxPerOrderMinor'],
        [draft.productIds.length > 0, 'productIds'],
        [draft.sellerIds.length > 0, 'sellerIds'],
        [draft.zones.length > 0, 'zones'],
      ] as const) {
        if (present) bad(path, 'not-allowed');
      }
      break;
    }
    default:
      break;
  }
}

/**
 * A promotion names one kind of goods, so "which products?" always has one plain answer. A
 * collection is the admin's: sellers do not see showcases, and sellers who opted in to a campaign
 * agreed to its goods, which an edit of a showcase would change without asking them.
 */
function checkGoodsGroups(
  draft: PromotionDraft,
  seller: boolean,
  bad: (path: string, code: string) => unknown,
): void {
  const [, ...more] = goodsKindsOf(draft);
  for (const kind of more) bad(GOODS_FIELDS[kind], 'one-kind-only');
  for (const kind of ['CATEGORY', 'BRAND', 'COLLECTION'] as const) {
    const field = GOODS_FIELDS[kind];
    if (draft[field].length === 0) continue;
    if (
      NO_GOODS_GROUP.includes(draft.type) ||
      (kind === 'COLLECTION' && (seller || draft.type === 'CO_FUNDED_CAMPAIGN'))
    ) {
      bad(field, 'not-allowed');
    }
  }
}

/**
 * The business rules of a draft, for the owner who makes it (at create and at edit):
 * - a seller promotes its own products with its own money, at most the Market's seller maximum;
 * - a platform promotion is platform-funded (or a co-funded campaign with a split), has a total
 *   budget, and, until the tax ruling is confirmed in the Market, is test mode only;
 * - a code belongs to a code promotion, and only to it;
 * - shipping is platform-funded and has a spend threshold;
 * - only an admin flags a special campaign, and only on a platform-funded or co-funded promotion.
 */
export function checkDraft(
  draft: PromotionDraft,
  owner: Owner,
  rules: PromotionRules,
): readonly FieldIssue[] {
  const issues: FieldIssue[] = [];
  const bad = (path: string, code: string) => issues.push({ path, code });
  const seller = owner.kind === 'seller';

  if (draft.endsAt !== null && Temporal.Instant.compare(draft.endsAt, draft.startsAt) <= 0) {
    bad('endsAt', 'before-start');
  }
  if (draft.type === 'CART_CODE' ? draft.code === null : draft.code !== null) {
    bad('code', draft.type === 'CART_CODE' ? 'required' : 'not-allowed');
  }

  // Who may make which type, and with whose money.
  // A seller's customer-group discount is for its own customers (exclusive, new or returning) and its
  // cashback for its exclusive ones (customers phases 4a and 4c); only a seller has such customers.
  const exclusiveSegment =
    (draft.type === 'CUSTOMER_GROUP' || draft.type === 'CASHBACK') &&
    draft.segmentKind === 'SELLER_EXCLUSIVE';
  if (seller) {
    if (draft.type === 'CUSTOMER_GROUP') {
      if (draft.segmentKind !== null && !SELLER_SEGMENTS.includes(draft.segmentKind)) {
        bad('segment.kind', 'not-allowed');
      }
    } else if (draft.type === 'CASHBACK') {
      if (!exclusiveSegment) bad('segment.kind', 'required');
    } else if (ADMIN_ONLY_TYPES.includes(draft.type)) {
      bad('type', 'not-allowed');
    } else if (CODE_TYPES.includes(draft.type) && draft.segmentKind !== null) {
      // The manual groups are the platform's: a seller cannot aim its own code at one.
      bad('segment.kind', 'not-allowed');
    }
    if (draft.funding !== 'SELLER') bad('funding', 'seller-money-only');
    if (draft.specialCampaign) bad('specialCampaign', 'not-allowed');
    if (draft.testMode) bad('testMode', 'not-allowed');
    if (draft.sellerIds.length > 0) bad('sellerIds', 'not-allowed');
  } else {
    if (SELLER_ONLY_TYPES.includes(draft.type)) bad('type', 'not-allowed');
    if (
      exclusiveSegment ||
      (draft.type === 'CUSTOMER_GROUP' && isShopHistorySegment(draft.segmentKind))
    ) {
      bad('segment.kind', 'not-allowed');
    }
    if (draft.type === 'CO_FUNDED_CAMPAIGN') {
      if (draft.funding !== 'CO_FUNDED') bad('funding', 'value');
    } else if (draft.funding !== 'PLATFORM') {
      bad('funding', 'platform-money-only');
    }
    if (draft.budgetMinor === null) bad('budgetMinor', 'required');
    // A platform promotion that leaves something out may not say it is on everything (R3).
    const leavesOut =
      hasGoodsTarget(draft) || draft.sellerIds.length > 0 || draft.type === 'CO_FUNDED_CAMPAIGN';
    if (leavesOut) {
      if (promisesWholeSite(draft.name)) bad('name', 'whole-site-claim');
      if (draft.code !== null && promisesWholeSite(draft.code)) bad('code', 'whole-site-claim');
    }
  }
  if (NEEDS_GOODS.includes(draft.type) && !hasGoodsTarget(draft)) bad('productIds', 'required');
  checkGoodsGroups(draft, seller, bad);
  checkTypeFields(draft, bad, rules);
  if (draft.type === 'FREE_SHIPPING' && draft.minSpendMinor === null)
    bad('minSpendMinor', 'required');
  if (
    draft.type !== 'FREE_SHIPPING' &&
    !(draft.type === 'CUSTOMER_GROUP' && draft.segmentKind === 'DELIVERY_ZONE') &&
    draft.zones.length > 0
  ) {
    bad('zones', 'not-allowed');
  }
  if (draft.funding === 'CO_FUNDED') {
    if (draft.platformSplitBps === null) bad('platformSplitBps', 'required');
  } else if (draft.platformSplitBps !== null) {
    bad('platformSplitBps', 'not-allowed');
  }
  if (draft.specialCampaign && draft.funding === 'SELLER') bad('specialCampaign', 'not-allowed');

  // The seller maximum: a percent reward is checked here; a fixed amount cannot be compared with a
  // price here, so the calculation holds it to the same maximum per line.
  const headline = approvalRewardOf(draft);
  if (
    draft.funding === 'SELLER' &&
    headline.kind === 'PERCENT' &&
    headline.bps > rules.sellerMaxDiscountBps
  ) {
    bad(
      draft.type === 'BUY_X_GET_Y'
        ? 'getQty'
        : draft.type === 'GIFT_WITH_PURCHASE'
          ? 'reward.amountMinor'
          : 'reward.bps',
      'exceeds-seller-maximum',
    );
  }
  // A co-funded percent reward: the seller pays what the platform does not, so the seller's share
  // of the discount (reward x (10000 - split)) must stay within the seller maximum too. A fixed
  // amount is held to it per line by the calculation.
  if (
    draft.funding === 'CO_FUNDED' &&
    draft.platformSplitBps !== null &&
    draft.reward.kind === 'PERCENT' &&
    draft.reward.bps * (MAX_BPS - draft.platformSplitBps) > rules.sellerMaxDiscountBps * MAX_BPS
  ) {
    bad('reward.bps', 'exceeds-seller-maximum');
  }
  if (draft.reward.kind === 'FIXED' && draft.capMinor !== null) bad('capMinor', 'not-allowed');

  // Platform money in a Market whose tax ruling is not confirmed stays in test mode.
  if (draft.funding !== 'SELLER' && !taxAllowsType(rules, draft.type) && !draft.testMode) {
    bad('testMode', 'required');
  }
  return issues;
}

/**
 * Whether a promotion counts against the Market's maximum of promotions per seller: waiting for
 * approval or live, and not ended. A paused, rejected or ended promotion does not, but it must fit
 * under the maximum when it comes back (resume, or an edit that moves its end).
 */
export function countsTowardSellerCap(
  promotion: Pick<PromotionRecord, 'status' | 'endsAt'>,
  now: Temporal.Instant,
): boolean {
  return (
    (promotion.status === 'ACTIVE' || promotion.status === 'PENDING_APPROVAL') &&
    (promotion.endsAt === null || Temporal.Instant.compare(promotion.endsAt, now) > 0)
  );
}

/** What the approval rule needs to know about the seller and the discount. */
export interface ApprovalFacts {
  /** Whole days the seller has been active; null when unknown (fail closed: approval needed). */
  readonly sellerActiveDays: number | null;
  readonly reward: Reward;
}

/** Why a seller promotion waits for approval before it goes live; null when it goes live at once. */
export type ApprovalReason = 'NEW_SELLER' | 'HIGH_DISCOUNT';

/**
 * A seller's promotion goes live without prior approval, except for a seller active for fewer
 * days than the Market's `newSellerDays` (or whose age is unknown) and a percent discount above
 * the Market's `priorApprovalDiscountBps`. A fixed reward cannot be compared with a price here;
 * the calculation holds it to that same share per line until an admin has approved.
 */
export function approvalReason(facts: ApprovalFacts, rules: PromotionRules): ApprovalReason | null {
  if (facts.sellerActiveDays === null || facts.sellerActiveDays < rules.newSellerDays) {
    return 'NEW_SELLER';
  }
  if (facts.reward.kind === 'PERCENT' && facts.reward.bps > rules.priorApprovalDiscountBps) {
    return 'HIGH_DISCOUNT';
  }
  return null;
}

/**
 * A fresh two-step code is needed to commit platform money above the Market's threshold (the
 * platform's exposure of the budget, when it is new or has grown), and to flag a special campaign
 * (the commission cap is waived for it).
 */
export function needsFreshSecondFactor(
  before: Pick<
    PromotionDraft,
    'funding' | 'platformSplitBps' | 'budgetMinor' | 'specialCampaign' | 'testMode'
  > | null,
  after: Pick<
    PromotionDraft,
    'funding' | 'platformSplitBps' | 'budgetMinor' | 'specialCampaign' | 'testMode'
  >,
  rules: PromotionRules,
): boolean {
  if (after.specialCampaign && !(before?.specialCampaign ?? false)) return true;
  const now = platformExposure(after.funding, after.platformSplitBps, after.budgetMinor);
  // A promotion that leaves test mode puts its whole budget at stake: it counts as new money.
  const was =
    before === null || (before.testMode && !after.testMode)
      ? 0n
      : platformExposure(before.funding, before.platformSplitBps, before.budgetMinor);
  return now > rules.platformBudgetStepUpMinor && now > was;
}
