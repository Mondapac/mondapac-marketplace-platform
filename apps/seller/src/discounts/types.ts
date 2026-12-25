import type { WeeklyHours } from '@mondapac/ui';

// What the panel reads of the seller's own promotions (apps/api promotions, marketing plan PR 0.6):
// the super list, its counts, one discount and what its form asks. Amounts are digit strings of
// minor units with the promotion's own currency; instants are ISO strings.

/** Makes, sees, pauses and resumes the seller's own discounts. */
export const DISCOUNTS_MANAGE = 'promotions.own-promotion.manage';
/** Reads the seller's Offers: the product picker of the form needs it. */
export const OFFERS_VIEW = 'catalog.own-product.view';

/** The list route; its counts and its file are below it. */
export const DISCOUNTS_LIST_PATH = 'promotions/seller/list';
export const DISCOUNTS_WRITE_PATH = 'promotions/seller/promotions';
export const DISCOUNTS_OPTIONS_PATH = 'promotions/seller/form-options';
export const DISCOUNTS_PREVIEW_PATH = 'promotions/seller/preview';
/** The key of the list's saved filters in the shared registry. */
export const DISCOUNTS_SAVED_KEY = 'seller.promotions.promotions';

export const DISCOUNTS_HREF = '/discounts';
export const discountHref = (id: string): string => `${DISCOUNTS_HREF}/${encodeURIComponent(id)}`;
export const editDiscountHref = (id: string): string => `${discountHref(id)}/edit`;
export const newDiscountHref = (type: DiscountType): string => `${DISCOUNTS_HREF}/new?type=${type}`;
export const duplicateDiscountHref = (id: string): string =>
  `${DISCOUNTS_HREF}/new?from=${encodeURIComponent(id)}`;
export const EXCLUSIVE_PERKS_HREF = '/settings/exclusive-perks';
export const discountPath = (id: string): string =>
  `${DISCOUNTS_WRITE_PATH}/${encodeURIComponent(id)}`;

/** What a seller owns; CUSTOMER_GROUP and CASHBACK are made on Settings, Exclusive perks. */
export const DISCOUNT_TYPES = [
  'SELLER_SALE',
  'FLASH_SALE',
  'BUY_X_GET_Y',
  'MULTI_BUY',
  'BUNDLE',
  'CART_DISCOUNT',
  'CART_CODE',
  'GIFT_WITH_PURCHASE',
  'STORE_FOLLOWER',
  'CUSTOMER_GROUP',
  'CASHBACK',
] as const;
export type DiscountType = (typeof DISCOUNT_TYPES)[number];

export const DISCOUNT_STATUSES = [
  'ACTIVE',
  'SCHEDULED',
  'PAUSED',
  'PENDING_APPROVAL',
  'REJECTED',
  'ENDED',
  'BUDGET_USED_UP',
] as const;
export type DiscountStatus = (typeof DISCOUNT_STATUSES)[number];
export type PausedBy = 'ADMIN' | 'SELLER';

export interface BudgetUse {
  /** Whole percent of the budget spent, at most 100. */
  readonly percent: number;
  /** `warning` from the share of a budget where a discount asks for attention. */
  readonly level: 'ok' | 'warning' | 'used-up';
}

export interface DiscountRow {
  readonly id: string;
  readonly name: string;
  readonly code: string | null;
  readonly type: DiscountType;
  readonly status: DiscountStatus;
  readonly pausedBy: PausedBy | null;
  readonly startsAt: string;
  readonly endsAt: string | null;
  readonly usesCount: number;
  readonly createdAt: string;
  readonly currency: string;
  readonly budgetMinor: string | null;
  readonly spentMinor: string;
  /** Null without a budget. */
  readonly budgetUse: BudgetUse | null;
}

export interface DiscountCounts {
  readonly counts: Readonly<Record<string, number>>;
  /** Running discounts of this seller near the end of their budget. */
  readonly budgetWarnings: number;
}

export interface Reward {
  readonly kind: 'PERCENT' | 'FIXED';
  readonly bps: number | null;
  readonly amountMinor: string | null;
}

export interface BundleItem {
  readonly productId: string;
  readonly quantity: number;
}

/** The terms of a discount: what its rule in plain words is made of. */
export interface DiscountTerms {
  readonly type: DiscountType;
  readonly code: string | null;
  readonly currency: string;
  readonly reward: Reward;
  readonly minSpendMinor: string | null;
  readonly capMinor: string | null;
  readonly maxPerOrderMinor: string | null;
  readonly budgetMinor: string | null;
  readonly maxTotalUses: number | null;
  readonly maxUsesPerCustomer: number | null;
  /** The hours and weekdays it runs in, on the owner's clock; null for all the time. */
  readonly hours: WeeklyHours | null;
  readonly combinable: boolean;
  /** Empty is any product of the shop. */
  readonly productIds: readonly string[];
  /** Whole categories or brands (the API takes them; this panel's form does not offer them yet). */
  readonly categoryIds: readonly string[];
  readonly brandIds: readonly string[];
  readonly buyQty: number | null;
  readonly getQty: number | null;
  /** The free product of a gift with purchase: `getQty` units; `reward` is their highest price. */
  readonly giftProductId: string | null;
  readonly groupQty: number | null;
  readonly bundleItems: readonly BundleItem[];
  readonly maxRepeatsPerOrder: number | null;
  readonly flash: { readonly unitLimit: number; readonly timeZone: string } | null;
}

/** Whether a discount is for whole categories or brands, not for products. */
export const isForGroups = (terms: Pick<DiscountTerms, 'categoryIds' | 'brandIds'>): boolean =>
  terms.categoryIds.length > 0 || terms.brandIds.length > 0;

/** `GET promotions/seller/promotions/:id`. */
export interface DiscountDetail extends DiscountTerms {
  readonly id: string;
  readonly name: string;
  readonly displayStatus: DiscountStatus;
  readonly pausedBy: PausedBy | null;
  readonly startsAt: string;
  readonly endsAt: string | null;
  readonly createdAt: string;
  /** The version an edit was filled from. */
  readonly updatedAt: string;
  readonly usesCount: number;
  readonly spentMinor: string;
  /** Null without a budget. */
  readonly budgetUse: BudgetUse | null;
  /** Why an admin rejected it, with the admin's note; null when it was not. */
  readonly rejection: { readonly reason: string; readonly note: string | null } | null;
}

/** `GET promotions/seller/form-options`. */
export interface FormOptions {
  readonly currency: string;
  readonly timeZone: string;
  /** The clock a save puts hours and weekdays on: the store's own, else the Market's;
   * null when it cannot be read now. */
  readonly hoursTimeZone: string | null;
  readonly sellerMaxDiscountBps: number;
  /** A percent discount above this waits for approval. */
  readonly approvalAboveBps: number;
  /** Everything this seller starts waits for approval. */
  readonly newSeller: boolean;
  readonly newSellerDays: number;
  /** Discounts that are live or wait for approval, and how many the Market allows. */
  readonly activeCount: number;
  readonly maxActive: number;
  /** Whether the Market has gifts with purchase. */
  readonly gifts: boolean;
}

/** What a command needs to know of a discount, from a row or from its page. */
export interface DiscountTarget {
  readonly id: string;
  readonly name: string;
  readonly status: DiscountStatus;
}

/** Live or about to be: only these can be paused. */
export const canPause = (status: DiscountStatus): boolean =>
  status === 'ACTIVE' || status === 'SCHEDULED' || status === 'BUDGET_USED_UP';
/** A seller resumes what it paused itself, never what Mondapac paused. */
export const canResume = (status: DiscountStatus, pausedBy: PausedBy | null): boolean =>
  status === 'PAUSED' && pausedBy !== 'ADMIN';
