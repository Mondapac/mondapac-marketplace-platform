import type { WeeklyHours } from '@mondapac/ui';

// What the panel reads of the promotions routes (apps/api promotions, marketing plan PR 0.3): the
// super list, its counts and the page of one promotion with its tabs. Amounts are digit strings of
// minor units with the promotion's own currency; instants are ISO strings.

/** Sees the list: names, dates and how often a promotion was used, no money. */
export const PROMOTIONS_VIEW = 'promotions.promotion.view';
/** Sees the money, opens a promotion's page, pauses and resumes, and changes a platform budget. */
export const PROMOTIONS_MANAGE = 'promotions.promotion.manage';

/** The list route; its counts and its file are below it. */
export const PROMOTIONS_LIST_PATH = 'promotions/admin/list';
/** The key of the list's saved filters in the shared registry. */
export const PROMOTIONS_SAVED_KEY = 'admin.promotions.promotions';
/** Where the Market's promotions are switched on. */
export const PROMOTIONS_SETTINGS_HREF = '/settings/promotions';
export const PROMOTIONS_HREF = '/promotions';
export const promotionHref = (id: string): string => `${PROMOTIONS_HREF}/${encodeURIComponent(id)}`;
export const newPromotionHref = (type: PromotionType): string =>
  `${PROMOTIONS_HREF}/new?type=${type}`;
export const duplicatePromotionHref = (id: string): string =>
  `${PROMOTIONS_HREF}/new?from=${encodeURIComponent(id)}`;
export const editPromotionHref = (id: string): string => `${promotionHref(id)}/edit`;
export const promotionPath = (id: string): string =>
  `promotions/admin/promotions/${encodeURIComponent(id)}`;

export const PROMOTION_TYPES = [
  'SELLER_SALE',
  'CART_DISCOUNT',
  'CART_CODE',
  'FREE_SHIPPING',
  'CO_FUNDED_CAMPAIGN',
  'TIERED_CART',
  'BUY_X_GET_Y',
  'MULTI_BUY',
  'BUNDLE',
  'FLASH_SALE',
  'BATCH_CODE',
  'CUSTOMER_GROUP',
  'STORE_FOLLOWER',
  'REFERRAL',
  'CASHBACK',
  'GIFT_WITH_PURCHASE',
] as const;
export type PromotionType = (typeof PROMOTION_TYPES)[number];

export const FUNDINGS = ['PLATFORM', 'SELLER', 'CO_FUNDED'] as const;
export type Funding = (typeof FUNDINGS)[number];

export const PROMOTION_STATUSES = [
  'ACTIVE',
  'SCHEDULED',
  'PAUSED',
  'PENDING_APPROVAL',
  'REJECTED',
  'ENDED',
  'BUDGET_USED_UP',
] as const;
export type PromotionStatus = (typeof PROMOTION_STATUSES)[number];
export type PausedBy = 'ADMIN' | 'SELLER';

export interface BudgetUse {
  /** Whole percent of the budget spent, at most 100. */
  readonly percent: number;
  /** `warning` from the share of a budget where a promotion asks for attention. */
  readonly level: 'ok' | 'warning' | 'used-up';
}

export interface PromotionOwner {
  readonly id: string;
  /** Null when the name cannot be read. */
  readonly storeName: string | null;
}

export interface PromotionRow {
  readonly id: string;
  readonly name: string;
  readonly code: string | null;
  readonly type: PromotionType;
  readonly status: PromotionStatus;
  readonly pausedBy: PausedBy | null;
  readonly testMode: boolean;
  /** Null: the platform's own. */
  readonly seller: PromotionOwner | null;
  readonly startsAt: string;
  readonly endsAt: string | null;
  readonly usesCount: number;
  readonly createdAt: string;
  /** The entry of the review queue that waits for a decision; null for a viewer. */
  readonly openReviewId: string | null;
  /** Null for a viewer. */
  readonly money: {
    readonly funding: Funding;
    readonly currency: string;
    readonly budgetMinor: string | null;
    readonly spentMinor: string;
    readonly budgetUse: BudgetUse | null;
  } | null;
}

export interface PromotionCounts {
  readonly counts: Readonly<Record<string, number>>;
  /** Running promotions of the Market near the end of their budget; null for a viewer. */
  readonly budgetWarnings: number | null;
  /** The platform pays for nothing yet: its promotions run in test mode. */
  readonly testMode: boolean;
}

export interface Reward {
  readonly kind: 'PERCENT' | 'FIXED';
  readonly bps: number | null;
  readonly amountMinor: string | null;
}

/** The goods a promotion is for, by what names them, and the field that holds their ids. */
export const GOODS_FIELDS = {
  PRODUCT: 'productIds',
  CATEGORY: 'categoryIds',
  BRAND: 'brandIds',
  COLLECTION: 'collectionIds',
} as const;
export type GoodsKind = keyof typeof GOODS_FIELDS;
export const GOODS_KINDS = ['PRODUCT', 'CATEGORY', 'BRAND', 'COLLECTION'] as const;
/** What names the goods of a promotion; null for one on any product. */
export const goodsKindOf = (
  promotion: Pick<PromotionDetail, (typeof GOODS_FIELDS)[GoodsKind]>,
): GoodsKind | null => GOODS_KINDS.find((kind) => promotion[GOODS_FIELDS[kind]].length > 0) ?? null;

export interface PromotionDetail {
  readonly id: string;
  readonly type: PromotionType;
  readonly name: string;
  readonly code: string | null;
  readonly displayStatus: PromotionStatus;
  readonly pausedBy: PausedBy | null;
  readonly testMode: boolean;
  /** Held to no commission cap; a senior admin sets it, never this panel. */
  readonly specialCampaign: boolean;
  readonly funding: Funding;
  readonly platformSplitBps: number | null;
  readonly seller: PromotionOwner | null;
  readonly combinable: boolean;
  readonly startsAt: string;
  readonly endsAt: string | null;
  readonly createdAt: string;
  /** The version an edit was filled from. */
  readonly updatedAt: string;
  readonly currency: string;
  readonly reward: Reward;
  readonly minSpendMinor: string | null;
  readonly capMinor: string | null;
  readonly maxPerOrderMinor: string | null;
  readonly budgetMinor: string | null;
  readonly budgetUse: BudgetUse | null;
  readonly maxTotalUses: number | null;
  readonly maxUsesPerCustomer: number | null;
  /** The hours and weekdays it runs in, on the owner's clock; null for all the time. */
  readonly hours: WeeklyHours | null;
  /** Empty is any product, any seller, any delivery zone. */
  readonly productIds: readonly string[];
  /** Goods named by a group instead: one of the four lists is filled at most. */
  readonly categoryIds: readonly string[];
  readonly brandIds: readonly string[];
  readonly collectionIds: readonly string[];
  readonly sellerIds: readonly string[];
  readonly zones: readonly string[];
  readonly tiers: readonly { readonly thresholdMinor: string; readonly reward: Reward }[];
  readonly buyQty: number | null;
  readonly getQty: number | null;
  /** The free product of a gift with purchase: `getQty` units; `reward` is their highest price. */
  readonly giftProductId: string | null;
  readonly groupQty: number | null;
  readonly bundleItems: readonly { readonly productId: string; readonly quantity: number }[];
  readonly maxRepeatsPerOrder: number | null;
  readonly flash: {
    readonly unitLimit: number;
    readonly timeZone: string;
    /** A seller's near-expiry sale: the date on the pack buyers are shown (`YYYY-MM-DD`). */
    readonly packDate: { readonly kind: 'USE_BY' | 'BEST_BEFORE'; readonly date: string } | null;
  } | null;
  readonly segment: {
    readonly kind:
      | 'RETURNING_CUSTOMER'
      | 'DELIVERY_ZONE'
      | 'MANUAL_GROUP'
      | 'SELLER_EXCLUSIVE'
      | 'SELLER_NEW'
      | 'SELLER_RETURNING';
    readonly minDaysSinceLastOrder: number | null;
    readonly groupId: string | null;
  } | null;
  readonly refereeRewardMinor: string | null;
  readonly usage: {
    readonly usesCount: number;
    readonly spentMinor: string;
    readonly sellerShareMinor: string;
    readonly platformShareMinor: string;
  };
  /** The entry of the review queue that waits for a decision, if there is one. */
  readonly openReviewId: string | null;
  /** What the platform's promotion waits for a second admin with, if it does. */
  readonly openApproval: {
    readonly id: string;
    /** The most one buyer can get from it, and the limit of one promotion. */
    readonly worthMinor: string;
    readonly limitMinor: string;
    /** The same with the other promotions of the admin who made it, and the limit of all together. */
    readonly togetherMinor: string;
    readonly togetherLimitMinor: string;
    /** The larger budget that waits while the promotion runs on; null when the promotion waits. */
    readonly raisedBudgetMinor: string | null;
    readonly requestedAt: string;
    readonly requestedByLabel: string | null;
    /** The reader made or changed it, so somebody else decides. */
    readonly isOwnRequest: boolean;
  } | null;
  /** Why an admin rejected it; null when it was not, or before reasons were kept. */
  readonly rejection: { readonly reason: string; readonly note: string | null } | null;
}

/** What the plain words of a rule read of a promotion. */
export type PromotionTerms = Omit<
  PromotionDetail,
  'displayStatus' | 'openReviewId' | 'openApproval' | 'rejection'
>;

/** What a command needs to know of a promotion, from a row or from its page. */
export interface PromotionTarget {
  readonly id: string;
  readonly name: string;
  readonly status: PromotionStatus;
  readonly owner: 'platform' | 'seller';
}
export const targetOfRow = (row: PromotionRow): PromotionTarget => ({
  id: row.id,
  name: row.name,
  status: row.status,
  owner: row.seller === null ? 'platform' : 'seller',
});

/** What the budget dialog needs. */
export interface BudgetTarget {
  readonly id: string;
  readonly name: string;
  readonly currency: string;
  readonly budgetMinor: string | null;
  readonly spentMinor: string;
  /** Sellers share the cost: a higher budget asks them to join again. */
  readonly shared: boolean;
}

/** Live or about to be: only these can be paused. */
export const canPause = (status: PromotionStatus): boolean =>
  status === 'ACTIVE' || status === 'SCHEDULED' || status === 'BUDGET_USED_UP';
export const canResume = (status: PromotionStatus): boolean => status === 'PAUSED';
/**
 * The promotion that carries the published buyer referral reward: it has no budget of its own, and
 * Marketing › Buyer referral starts, stops and changes it. An older referral promotion has a budget.
 */
export const isReferralReward = (type: PromotionType, budgetMinor: string | null): boolean =>
  type === 'REFERRAL' && budgetMinor === null;
/**
 * The promotion the platform keeps for the coupons made from points: the only one with codes that has
 * no budget. It can be paused and resumed; nothing else of it changes.
 */
export const isPointsReward = (type: PromotionType, budgetMinor: string | null): boolean =>
  type === 'BATCH_CODE' && budgetMinor === null;
/** The platform sets the budget of its own promotions; a seller sets its own. */
export const canChangeBudget = (status: PromotionStatus, seller: PromotionOwner | null): boolean =>
  seller === null && status !== 'REJECTED' && status !== 'ENDED';
