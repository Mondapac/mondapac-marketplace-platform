// Answers of the admin promotions settings routes (apps/api promotions.controller.ts, the
// `promotions/admin` settings, first-order and free-delivery routes). Amounts are digit strings
// of minor units in the Market's currency; a percentage is in basis points (10000 is 100 %).

/** Reads and changes the Market switch. Protected: the Platform Administrator holds it. */
export const PROMOTIONS_SETTINGS_VIEW = 'promotions.settings.view';
export const PROMOTIONS_SETTINGS_MANAGE = 'promotions.settings.manage';
/** Reads and changes the first-order discount and the free-delivery settings. */
export const PROMOTIONS_MANAGE = 'promotions.promotion.manage';
/** Reads the sellers list: store names and the store picker of the promotion pages. */
export const SELLERS_VIEW = 'sellers.seller.view';

export const SWITCH_PATH = 'promotions/admin/settings';
export const FIRST_ORDER_PATH = 'promotions/admin/first-order';
export type MarketStatus = 'off' | 'active';

export interface MarketSwitch {
  readonly status: MarketStatus;
  /** ISO instant of the last change; null while it was never switched. */
  readonly updatedAt: string | null;
}

export type DiscountKind = 'PERCENT' | 'FIXED';

export interface FirstOrderSettings {
  readonly enabled: boolean;
  readonly kind: DiscountKind;
  readonly percentBps: number | null;
  readonly amountMinor: string | null;
  readonly capMinor: string | null;
  readonly minSpendMinor: string;
  readonly monthlyBudgetMinor: string;
}

export interface FirstOrderView {
  /** Null when nothing is stored and the Market file has no default. */
  readonly settings: FirstOrderSettings | null;
  readonly source: 'stored' | 'config' | 'none';
  readonly currency: string;
  readonly waitingFor: DiscountsWait | null;
}

/** Why buyers get no discount that Mondapac pays for, whatever is saved here. */
export type DiscountsWait = 'tax-ruling';

/**
 * Free delivery in the Market (`promotions/admin/free-delivery`): its switch, how it is earned (the
 * whole cart against its area's amount, or each seller's goods against that seller's), the default
 * amounts and the areas and sellers with an amount of their own. One PUT saves one set of changes,
 * all of it or nothing, for the version the admin saw. Platform money: turning it on, another way
 * to earn it, or any lower amount asks one fresh two-step code.
 */
export const FREE_DELIVERY_PATH = 'promotions/admin/free-delivery';
export const freeDeliveryProof = (version: number) => ({
  actionKey: 'promotions.free-delivery.change',
  subject: `free-delivery-${version}`,
});

export type FreeShippingMode = 'WHOLE_CART' | 'PER_SELLER';

export interface FreeDeliveryArea {
  readonly code: string;
  readonly names: Readonly<Record<string, string>>;
  readonly region: string | null;
  readonly deliveryEnabled: boolean;
}

export interface FreeDeliveryView {
  readonly currency: string;
  readonly version: number;
  readonly enabled: boolean;
  readonly waitingFor: DiscountsWait | null;
  readonly mode: FreeShippingMode;
  /** The amount of an area with none of its own. */
  readonly defaultMinor: string;
  /** The amount of a seller with none of its own (per-seller mode). */
  readonly sellerDefaultMinor: string;
  /** Only the areas with an amount of their own; a code can be missing from `areas`. */
  readonly zones: readonly { readonly zoneCode: string; readonly thresholdMinor: string }[];
  /** Only the sellers with an amount of their own. */
  readonly sellers: readonly { readonly sellerId: string; readonly thresholdMinor: string }[];
  /** Every service area of the Market. */
  readonly areas: readonly FreeDeliveryArea[];
}

export const PROMOTION_LIMITS_PATH = 'promotions/admin/limits';
export const PROMOTION_LIMIT_ACTIONS = {
  change: 'promotions.promotion-limit.change',
  approve: 'promotions.promotion-limit.approve',
  cancel: 'promotions.promotion-limit.cancel',
} as const;
