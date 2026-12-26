// The types of the pure discount calculation (promotions package T1). Everything here is plain
// data: no Date, no I/O, no Market lookup. Amounts are integer minor units (bigint) of one
// currency, shares are basis points (10000 is all) and quantities are small integers. The caller
// (a use case) turns stored promotions, the cart, the Market config and the entered code into a
// {@link CalculationInput}; the answer is {@link CalculationOutput}.

/** The four layers, in the order they are calculated. Wallet credit is payment, not a layer. */
export const LAYERS = ['ITEM', 'SELLER_CART', 'PLATFORM_CART', 'SHIPPING'] as const;
export type Layer = (typeof LAYERS)[number];

/** The promotion types: phase 1, then the phase 2 types after CO_FUNDED_CAMPAIGN, then phase 3. */
export const PROMOTION_TYPES = [
  /** A seller's sale price on products: percent or fixed amount per unit off. */
  'SELLER_SALE',
  /** An automatic cart discount with a minimum spend (a seller's own, or the platform's). */
  'CART_DISCOUNT',
  /** A cart discount that applies only when its public code is entered. */
  'CART_CODE',
  /** Free or cheaper shipping above a spend threshold, per delivery zone. */
  'FREE_SHIPPING',
  /** The first-order discount, built from the Market's first-order settings. */
  'FIRST_ORDER',
  /** A platform and seller co-funded campaign on the products of opted-in sellers. */
  'CO_FUNDED_CAMPAIGN',
  /** A platform cart discount by tiers of the goods amount; the highest tier reached applies. */
  'TIERED_CART',
  /** A seller's item offer: buy X, get Y of the cheapest units free or at a discount. */
  'BUY_X_GET_Y',
  /** A seller's item offer: N units for a fixed total price. */
  'MULTI_BUY',
  /** A seller's item offer: a set of its products bought together gets a fixed amount off. */
  'BUNDLE',
  /** An item sale in a time window with a limit of units (a seller's or the platform's). */
  'FLASH_SALE',
  /** A platform cart discount that applies with a generated code. */
  'BATCH_CODE',
  /** A platform cart discount for a customer segment (a returning customer, a delivery zone). */
  'CUSTOMER_GROUP',
  /** A seller's cart discount for the customers who follow its store. */
  'STORE_FOLLOWER',
  /** Units of one product free from a minimum spend in the same store (a seller's or the platform's). */
  'GIFT_WITH_PURCHASE',
] as const;
export type PromotionType = (typeof PROMOTION_TYPES)[number];

export type Reward =
  /** Percent of the base, in basis points. */
  | { readonly kind: 'PERCENT'; readonly bps: number }
  /**
   * A fixed amount. On the ITEM layer it is off each unit; on a cart layer and on shipping it is
   * off the whole base.
   */
  | { readonly kind: 'FIXED'; readonly amount: bigint };

/**
 * Who a promotion is for, beyond the cart. The customer facts come from other modules and may be
 * unknown; a promotion with an audience applies only when the fact it needs is known and says yes
 * (fail closed).
 */
export type Audience =
  /** A customer whose last order was at least this many whole days ago (never ordered: not eligible). */
  | { readonly kind: 'RETURNING_CUSTOMER'; readonly minDaysSinceLastOrder: number }
  /** A cart that is delivered to one of these delivery zones (the cart's shipping charges say which). */
  | { readonly kind: 'DELIVERY_ZONE'; readonly zones: readonly string[] }
  /** A customer who follows the promotion's seller (a promotion with a seller owner only). */
  | { readonly kind: 'STORE_FOLLOWER' }
  /** A customer the admin put in one of the Market's manual groups (live groups only). */
  | { readonly kind: 'MANUAL_GROUP'; readonly groupId: string }
  /**
   * A customer who joined through the promotion's seller's invite link and is its exclusive
   * customer (a promotion with a seller owner only).
   */
  | { readonly kind: 'SELLER_EXCLUSIVE' }
  /** A customer known to have never ordered from the promotion's seller (seller owner only). */
  | { readonly kind: 'SELLER_NEW' }
  /** One whose last order from the promotion's seller was at least this many whole days ago. */
  | { readonly kind: 'SELLER_RETURNING'; readonly minDaysSinceLastOrder: number };

/**
 * What is known about the customer of the order. A field that is null (or a customer that is
 * null) is unknown: the audience promotions that need it are left out, never guessed.
 */
export interface CustomerFacts {
  /** Whole days since the customer's last order; null when unknown or the customer never ordered. */
  readonly daysSinceLastOrder: number | null;
  /** The sellers (of the cart) whose store the customer follows; null when unknown. */
  readonly followedSellerIds: readonly string[] | null;
  /**
   * The manual groups (of the promotions in the quote) the customer is known to be in; a group
   * whose answer is unknown is left out, so its promotion does not apply. Absent: none known.
   */
  readonly memberOfGroupIds?: readonly string[] | null;
  /** The seller whose exclusive customer this is; null when none or unknown. Absent: unknown. */
  readonly exclusiveSellerId?: string | null;
  /**
   * Whole days since the customer's last order from each seller (of the cart), null for a seller they
   * never ordered from. A seller that is not in it is unknown. Absent or null: all unknown.
   */
  readonly daysSinceLastOrderBySeller?: ReadonlyMap<string, number | null> | null;
}

/** One promotion as the calculation sees it (already filtered to the live ones by the caller). */
export interface CalculationPromotion {
  readonly id: string;
  readonly type: PromotionType;
  readonly layer: Layer;
  /**
   * The platform's share of every discount this promotion gives, in basis points: 0 is
   * seller-funded, 10000 is platform-funded, anything between is co-funded. Shipping is always
   * platform-funded whatever is written here.
   */
  readonly platformShareBps: number;
  /** The owner seller; null for a platform promotion. A seller's promotion touches its lines only. */
  readonly sellerId: string | null;
  /** False: this promotion is used alone, never together with another one. */
  readonly combinable: boolean;
  /** Set: the promotion applies only when exactly this (normalised) code is entered. */
  readonly code: string | null;
  /** A campaign flagged by an admin: its platform share is outside the commission cap. */
  readonly specialCampaign: boolean;
  readonly reward: Reward;
  /**
   * The most of its base (the line on the item layer, the eligible goods on a cart layer) this
   * promotion may take, in basis points; null for no limit. Seller promotions carry the Market's
   * seller maximum here, so a fixed amount cannot go beyond it either.
   */
  readonly maxShareBps: number | null;
  /**
   * The most of a line's price the seller may pay through this promotion, in basis points; null
   * for no limit. A co-funded campaign carries the Market's seller maximum here: the discount on
   * a line is held so that the seller's share of it (the part the platform does not fund) stays
   * within this share of the line, whatever the reward and the split.
   */
  readonly sellerMaxShareBps?: number | null;
  /** The most one application may give (for example 20 % up to A$30); null for none. */
  readonly capAmount: bigint | null;
  /** The most the promotion gives in one order; null for none. */
  readonly maxPerOrder: bigint | null;
  /** What is left of the promotion's budget; null for no budget. Reservation is package T2. */
  readonly budgetRemaining: bigint | null;
  /** Minimum spend of the eligible goods (shipping: of the goods net of discounts). */
  readonly minSpend: bigint | null;
  /**
   * Shipping only, the per-seller free-delivery mode: set, each charge is measured against the
   * goods (net of discounts) of the charge's own seller instead of the whole order, and its minimum
   * is the seller's number here, or `minSpend` for a seller the map does not name. A charge of the
   * whole order (no seller) never gets this promotion. Absent or null: the whole order's goods.
   */
  readonly perSellerMinSpend?: ReadonlyMap<string, bigint> | null;
  /**
   * Shipping only, a coupon for one free delivery: it pays one charge of the order at most, the one
   * where it saves the buyer most, and none that costs the buyer nothing without it. At most one
   * promotion of an order may have it. Absent: every charge that qualifies.
   */
  readonly oneCharge?: boolean;
  /** Target products; null is any product, an empty list is none. */
  readonly productIds: readonly string[] | null;
  /** Target sellers; null is any seller, an empty list is none. */
  readonly sellerIds: readonly string[] | null;
  /** Target delivery zones (shipping); null is any zone. */
  readonly zones: readonly string[] | null;
  /** Only for a customer whose first order this is. */
  readonly firstOrderOnly: boolean;
  /**
   * TIERED_CART: the tiers, by goods amount (the eligible goods after the earlier layers). The
   * highest tier whose threshold the goods reach gives the reward; `reward` is not used.
   */
  readonly tiers?: readonly Tier[] | null;
  /**
   * BUY_X_GET_Y: of every `buyQty + getQty` qualifying units, the `getQty` cheapest get `reward`
   * (PERCENT off the unit price, 10000 is free; FIXED off the unit price). `maxRepeats` limits the
   * groups in one order; null for no limit.
   */
  readonly buyXGetY?: {
    readonly buyQty: number;
    readonly getQty: number;
    readonly maxRepeats: number | null;
  } | null;
  /**
   * MULTI_BUY: every `groupQty` qualifying units (the cheapest first) cost `groupPrice` together;
   * never more than their own price. `reward` is not used.
   */
  readonly multiBuy?: {
    readonly groupQty: number;
    readonly groupPrice: bigint;
    readonly maxRepeats: number | null;
  } | null;
  /**
   * BUNDLE: one set holds `quantity` units of each item; every complete set takes `amountOff` off
   * the units in it, spread over their lines. `reward` is not used.
   */
  readonly bundle?: {
    readonly items: readonly { readonly productId: string; readonly quantity: number }[];
    readonly amountOff: bigint;
    readonly maxRepeats: number | null;
  } | null;
  /**
   * The units this promotion may still discount in all orders (a flash sale's limit minus the
   * units already sold); null for no limit. One order never discounts more units than this.
   */
  readonly unitLimit?: number | null;
  /** No use is left of the promotion's generated code: the entered code matches but gives nothing. */
  readonly codeUsed?: boolean;
  /** Who the promotion is for; absent or null is every customer. */
  readonly audience?: Audience | null;
  /**
   * GIFT_WITH_PURCHASE: the gift. `minSpend` is measured on the goods that count without the gift
   * units, `sellerIds` of a platform gift names its one store, and `reward` is not used.
   */
  readonly gift?: GiftTerms | null;
}

/** The gift of a gift with purchase. */
export interface GiftTerms {
  readonly productId: string;
  /** The most units that are free in one order. */
  readonly quantity: number;
  /** The highest list price of one gift unit: a dearer unit of the product is not the gift. */
  readonly maxUnitPrice: bigint;
}

/** One tier of a tiered cart discount. */
export interface Tier {
  /** The goods amount (minor units) from which this tier applies. */
  readonly threshold: bigint;
  readonly reward: Reward;
}

export interface CartLine {
  readonly id: string;
  readonly sellerId: string;
  readonly productId: string;
  /** Unit price in minor units. */
  readonly unitPrice: bigint;
  readonly quantity: number;
}

export interface ShippingCharge {
  readonly id: string;
  /** The seller the shipping belongs to; null for a charge of the whole order. */
  readonly sellerId: string | null;
  readonly zoneCode: string;
  readonly amount: bigint;
}

/** The Market rules the calculation needs (Market config `promotions`). */
export interface CalculationRules {
  /** The most of one line that all discounts together may take, in basis points. */
  readonly lineDiscountCapBps: number;
}

export interface CalculationInput {
  readonly currency: string;
  readonly lines: readonly CartLine[];
  readonly shipping: readonly ShippingCharge[];
  readonly promotions: readonly CalculationPromotion[];
  /** The one code the customer entered, normalised; null for none. */
  readonly code: string | null;
  readonly isFirstOrder: boolean;
  /** What is known about the customer; absent or null is nothing (audience promotions do not apply). */
  readonly customer?: CustomerFacts | null;
  /** The commission of this order: the platform's share of its discounts is capped by it. */
  readonly orderCommission: bigint;
  readonly rules: CalculationRules;
}

/** One discount on one line (or one shipping charge) with its funding split. */
export interface Allocation {
  readonly promotionId: string;
  readonly layer: Layer;
  readonly amount: bigint;
  readonly sellerShare: bigint;
  readonly platformShare: bigint;
}

export interface LineResult {
  readonly lineId: string;
  readonly gross: bigint;
  readonly discount: bigint;
  readonly net: bigint;
  readonly allocations: readonly Allocation[];
}

/**
 * Why a delivery price was discounted (delivery cost report PR 1.1): `threshold`, the goods reached
 * the free delivery amount of the zone or the seller; `offer`, a promotion or a code; `both`, each
 * of the two alone gives this charge at least the discount it got. Another source of free delivery
 * (a membership) adds a value here and to the CHECK of `ordering.seller_orders`.
 */
export const FREE_DELIVERY_REASONS = ['threshold', 'offer', 'both'] as const;
export type FreeDeliveryReason = (typeof FREE_DELIVERY_REASONS)[number];

export interface ShippingResult {
  readonly shippingId: string;
  readonly gross: bigint;
  readonly discount: bigint;
  readonly net: bigint;
  /** Null exactly when there is no discount. A label only: it never changes an amount. */
  readonly reason: FreeDeliveryReason | null;
  readonly allocations: readonly Allocation[];
}

export interface AppliedPromotion {
  readonly promotionId: string;
  readonly layer: Layer;
  readonly amount: bigint;
  readonly sellerShare: bigint;
  readonly platformShare: bigint;
}

/** A gift with purchase that was given; its amount is in the allocations of the lines it is spread over. */
export interface AppliedGift {
  readonly promotionId: string;
  /** The store of the gift and of the goods that earned it. */
  readonly sellerId: string;
  readonly productId: string;
  /** The free units, and what they cost before the gift. */
  readonly units: number;
  readonly amount: bigint;
  /** The goods that count, without the gift units, as the minimum spend measured them. */
  readonly spend: bigint;
  /** The lines that hold the free units. */
  readonly lines: readonly {
    readonly lineId: string;
    readonly units: number;
    /** What they would count as spend: their price after the item discounts, before any gift. */
    readonly value: bigint;
  }[];
}

/** What became of the entered code. */
export type CodeOutcome = 'NONE' | 'APPLIED' | 'NOT_APPLIED' | 'UNKNOWN';

export interface CalculationTotals {
  readonly goodsGross: bigint;
  readonly goodsDiscount: bigint;
  readonly goodsNet: bigint;
  readonly sellerShare: bigint;
  readonly platformShare: bigint;
  readonly shippingGross: bigint;
  readonly shippingDiscount: bigint;
  readonly shippingNet: bigint;
  /** Goods net plus shipping net: what is left to pay before wallet credit. */
  readonly payable: bigint;
}

export interface CalculationOutput {
  readonly currency: string;
  readonly lines: readonly LineResult[];
  readonly shipping: readonly ShippingResult[];
  readonly applied: readonly AppliedPromotion[];
  /** The gifts with purchase among `applied`, by promotion id. */
  readonly gifts: readonly AppliedGift[];
  readonly code: CodeOutcome;
  readonly totals: CalculationTotals;
}

export type CalculationError = {
  readonly code: 'calculation.invalid-input';
  /** The path of the field that is wrong; never a value. */
  readonly path: string;
};
