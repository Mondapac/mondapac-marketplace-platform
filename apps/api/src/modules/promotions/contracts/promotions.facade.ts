import type { CallContext, Id, Money, Result, Temporal } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';
import type { CalculationOutput } from '../domain/calculation/types';
import type { GiftState } from '../domain/calculation/gift-offers';
import type { PackDate } from '../domain/pack-date';
import type { DiscountSummary } from '../domain/redemption';

export type { GiftState } from '../domain/calculation/gift-offers';
export type { PackDate, PackDateKind } from '../domain/pack-date';
export type { DiscountSummary } from '../domain/redemption';

/** What a public page may point at: the Market's first-order discount, or one promotion by id. */
export type OfferRef =
  { readonly kind: 'first-order' } | { readonly kind: 'promotion'; readonly id: Id<'Promotion'> };

/** Who can use an offer: everyone, only a customer with no order yet, or one who has been away. */
export type OfferAudience = 'everyone' | 'first-order' | 'returning';

/**
 * The public facts of one offer, for a page that advertises it (the storefront popup). Only what
 * a buyer may be told: never a budget, a code, a funding split or a seller's identity.
 */
export interface PublicOffer {
  readonly ref: OfferRef;
  readonly reward:
    | { readonly kind: 'percent'; readonly bps: number }
    | { readonly kind: 'fixed'; readonly amount: Money };
  /** The most one order can take off; null for none. */
  readonly cap: Money | null;
  readonly minSpend: Money | null;
  /** Null for the first-order discount, which has no window of its own. */
  readonly startsAt: Temporal.Instant | null;
  readonly endsAt: Temporal.Instant | null;
  readonly audience: OfferAudience;
  /** Days without an order that make a customer `returning`; null otherwise. */
  readonly returningMinDays: number | null;
  readonly oncePerCustomer: boolean;
  /** The offer applies to chosen delivery areas only. */
  readonly limitedAreas: boolean;
  /** The offer applies to chosen products or sellers only, not the whole store. */
  readonly limitedItems: boolean;
  /** The Market's IANA zone, for writing the end date. */
  readonly timeZone: string;
  /** A customer can use it right now (active, in its window, not used up, real money allowed). */
  readonly live: boolean;
}

/**
 * Why an offer a page follows cannot be used now although it has not ended (slider PR 1.5):
 * paused or waiting for approval, promotions or the first-order discount switched off in the
 * Market, or a platform-funded offer while the Market's GST ruling is not confirmed.
 */
export type OfferHold =
  | 'paused'
  | 'pending-approval'
  | 'promotions-off'
  | 'first-order-off'
  | 'tax-ruling'
  /** It runs in given hours or weekdays, and this is not one of them; it comes back by itself. */
  | 'outside-hours'
  /** The month's budget is less than one discount, so no month pays it. */
  | 'budget-too-small'
  /** What is left of the month's first-order budget no longer pays the discount; back next month. */
  | 'budget-used-up'
  /** A test promotion, never used on a real order; answered only when asked for (`includeTest`). */
  | 'test-mode';

/**
 * One offer a buyer-site slide follows (slider PR 1.5), as promotions stands it now. `offer` holds
 * the public facts (null only for the first-order discount while it is off). `standing`: `ended`
 * when it can never be used again (rejected, used up, budget spent); `held` with `heldBy` when it
 * is only stopped for now; `open` otherwise. The window (`startsAt`, `endsAt`) is the caller's to
 * compare with its clock, and an end that has passed wins over a hold. `name` is for staff only.
 */
export interface SiteOfferStanding {
  readonly ref: OfferRef;
  readonly name: string;
  readonly offer: PublicOffer | null;
  readonly standing: 'open' | 'ended' | 'held';
  readonly heldBy: OfferHold | null;
}

/** The platform promotions an admin may link a popup to (popup upgrade PR 2.2). */
export interface SiteOfferPage {
  /** Newest first; nothing that is over, needs a code or cannot be told in a line. */
  readonly offers: readonly SiteOfferStanding[];
  /** More promotions match than were read: search by name to reach them. */
  readonly more: boolean;
}

/** A store with an automatic discount of its own that any buyer gets now. */
export interface StoreOffer {
  readonly sellerId: Id<'Seller'>;
  /** The products it is for; empty: any product of the store. */
  readonly productIds: readonly Id<'Product'>[];
  /** Whether it needs every one of those products (a bundle), or any one of them. */
  readonly needsEveryProduct: boolean;
  /**
   * What a buyer may be told of it on the site (marketing plan PR 2.6), or null: only a seller's own
   * discount paid by the seller, and not one that is already the price of the product
   * ({@link PromotionsFacade.salePrices}).
   */
  readonly terms: StoreOfferTerms | null;
}

/** What an automatic discount gives: a share off, or an amount. */
export type StoreOfferReward =
  | { readonly kind: 'percent'; readonly bps: number }
  | { readonly kind: 'fixed'; readonly amount: Money };

/**
 * The public words of a store's own discount: what it gives and what it asks for. Never its id, its
 * name, its budget, its number of uses or who pays for it.
 */
export interface StoreOfferTerms {
  /**
   * `sale`: off each product. `cart`: off the goods of the store. `buy-get`: off the cheapest
   * `getQty` after `buyQty`. `multi-buy`: `groupQty` products for `reward`. `bundle`: off the set.
   */
  readonly kind: 'sale' | 'cart' | 'buy-get' | 'multi-buy' | 'bundle';
  /** For `multi-buy` the fixed price of a group; for the rest what is taken off. */
  readonly reward: StoreOfferReward;
  /** The most it takes off one order; null for no such limit. */
  readonly cap: Money | null;
  /** The goods amount it starts at; null for none. */
  readonly minSpend: Money | null;
  readonly buyQty: number | null;
  readonly getQty: number | null;
  readonly groupQty: number | null;
  /** What one set of a bundle holds, each product with its quantity; empty for the other kinds. */
  readonly setItems: readonly { readonly productId: Id<'Product'>; readonly quantity: number }[];
  /**
   * The largest share of an item's price it can take off: of a fixed `reward`, and of a percent above
   * it, which a "buy X get Y" gives only over units of one item. Null for no such limit.
   */
  readonly maxShareBps: number | null;
  /** Whether only a number of units is sold at it (a flash sale). */
  readonly limitedUnits: boolean;
  /** The most times one customer can use it; null for no limit. */
  readonly usesPerCustomer: number | null;
  /** The most times it counts in one order; null for no limit. */
  readonly timesPerOrder: number | null;
  /** Whether it can be used together with other discounts. */
  readonly combinable: boolean;
  /** Null: no end set. */
  readonly endsAt: Temporal.Instant | null;
}

/**
 * Where a sale that is told as a price may apply ({@link PromotionsFacade.saleScopes}): the sellers
 * (null: any) and the goods, by one of the three lists (all empty: any product of those sellers). A
 * category stands for every category below it.
 */
export interface SaleScope {
  readonly sellerIds: readonly Id<'Seller'>[] | null;
  readonly productIds: readonly Id<'Product'>[];
  readonly categoryIds: readonly Id<'Category'>[];
  readonly brandIds: readonly Id<'Brand'>[];
  /** False when its collection could not be read: it lists no goods, which is not "any product". */
  readonly goodsKnown: boolean;
}

/** At most this many units per {@link PromotionsFacade.salePrices} call. */
export const MAX_SALE_UNITS = 200;

/** One sellable unit (an Offer's Variant) with the price `pricing` answers for it now. */
export interface SaleUnit {
  readonly offerId: Id<'Offer'>;
  readonly variantId: Id<'Variant'>;
  readonly sellerId: Id<'Seller'>;
  readonly productId: Id<'Product'>;
  readonly price: Money;
}

/** The map key of a {@link SaleUnit}. */
export const saleUnitKeyOf = (unit: Pick<SaleUnit, 'offerId' | 'variantId'>): string =>
  `${unit.offerId}/${unit.variantId}`;

/** What one unit costs any buyer now, below its price, and when that ends (null: no end set).
 * A sale that runs only in some hours ends when they close, and is back when they open. */
export interface SalePrice {
  readonly price: Money;
  readonly endsAt: Temporal.Instant | null;
  /**
   * The use-by or best-before date of the units at this price (a near-expiry sale); null for any other
   * sale. A page that shows the price shows it too.
   */
  readonly packDate: PackDate | null;
}

/** A line of a cart nobody is known for ({@link PromotionsFacade.automaticDiscount}). */
export type AutomaticDiscountLine = QuoteLine;

export interface QuoteLine {
  /** The caller's reference for the line; the allocation of every discount is keyed by it. */
  readonly id: string;
  readonly sellerId: Id<'Seller'>;
  readonly productId: Id<'Product'>;
  readonly unitPrice: Money;
  readonly quantity: number;
}

export interface QuoteShipping {
  readonly id: string;
  readonly sellerId: Id<'Seller'> | null;
  /** The delivery zone of the shipping charge (shipping's zone code). */
  readonly zoneCode: string;
  readonly amount: Money;
}

export interface QuoteRequest {
  readonly lines: readonly QuoteLine[];
  readonly shipping: readonly QuoteShipping[];
  /** The one code the customer typed; null for none. */
  readonly code: string | null;
  readonly isFirstOrder: boolean;
  /**
   * The customer's account, for the discounts aimed at a customer segment or at the followers of a
   * store. Their facts (the last order, the stores they follow) are read on the server from the
   * modules that own them; a customer that is absent or whose facts cannot be read gets none of
   * those discounts (fail closed). A browser never states the facts.
   */
  readonly customerAccountId?: Id<'Account'> | null;
  /** A test order: test-mode promotions apply to it, and to nothing else. */
  readonly testMode: boolean;
  /** The commission of the order: the platform's share of its discounts is capped by it. */
  readonly orderCommission: Money;
  /**
   * Also answer the gifts with purchase ({@link CartQuote.giftOffers}): more reads and a few more
   * calculations, so only a page that shows them asks. Absent is no: the list is then empty.
   */
  readonly giftHints?: boolean;
}

/** The calculation, and whether promotions were on (off: no discount was looked for). */
export interface QuoteResult extends CalculationOutput {
  readonly enabled: boolean;
}

/**
 * Why the entered code took nothing off, as a buyer may be told (a closed list).
 *
 * `not-usable` is one identical answer for every code this buyer cannot use and may not learn
 * about: one that does not exist, a customer group's code for somebody outside the group, another
 * person's code, a generated code (used or not), a paused one or one that has not started. The
 * other reasons are given only for a public code, or for one that is this buyer's own.
 */
export const CODE_REFUSAL_REASONS = [
  'not-usable',
  /** It ended, or everything it had to give is taken. */
  'ended',
  /** This customer has used it as often as each customer may. */
  'own-limit-reached',
  /** The goods it covers are below its minimum: see `remaining`. */
  'minimum-spend',
  /** It is valid, and takes nothing off this cart (other products, or a better offer won). */
  'no-saving',
  /** It pays for a delivery, and the cart was priced without one: none is chosen yet. */
  'delivery-not-chosen',
] as const;
export type CodeRefusalReason = (typeof CODE_REFUSAL_REASONS)[number];

export interface CodeRefusal {
  readonly reason: CodeRefusalReason;
  /** `minimum-spend` only: the minor units still to add; null for every other reason. */
  readonly remaining: bigint | null;
}

/** What a discount is called on the buyer's summary. */
export const BUYER_DISCOUNT_KINDS = ['code', 'first-order', 'gift', 'offer', 'delivery'] as const;
export type BuyerDiscountKind = (typeof BUYER_DISCOUNT_KINDS)[number];

/**
 * One line of the discounts a buyer sees. It never names the promotion, the customer group it is
 * for, or who pays for it.
 */
export interface BuyerDiscount {
  readonly kind: BuyerDiscountKind;
  /** `offer` and `gift`: the seller whose offer it is; null for an offer of the platform. */
  readonly sellerId: string | null;
  readonly amount: bigint;
}

/** A gift with purchase of a store in the cart, as its buyer is told. Never the promotion or who pays. */
export interface GiftOffer {
  /** The store the gift and the goods that earn it are of. */
  readonly sellerId: string;
  readonly productId: string;
  /** The published name of the gift, in the Market's language. */
  readonly productName: string;
  readonly state: GiftState;
  /** The free units: those given, or those to add. */
  readonly units: number;
  /** `spend-more` only: the minor units still to add to the goods that count. */
  readonly remaining: bigint | null;
  /** The highest price of one unit, in minor units: a dearer size of the product is not free. */
  readonly maxUnitPrice: bigint;
  /** Only some goods of the store count toward the minimum. */
  readonly selectedGoods: boolean;
}

/** Units of a line that a near-expiry sale sells: the buyer is told the date before paying. */
export interface LinePackDate {
  /** The caller's {@link QuoteLine} id. */
  readonly lineId: string;
  /** How many of the line's units have this date; the others are ordinary stock. */
  readonly units: number;
  readonly packDate: PackDate;
}

/** The answer of {@link PromotionsFacade.quote}: the calculation, and what the buyer is told. */
export interface CartQuote extends QuoteResult {
  /** Null without a code and for a code that applies. */
  readonly codeRefusal: CodeRefusal | null;
  /** Every discount of the cart; the amounts add up to all of its discounts. */
  readonly discounts: readonly BuyerDiscount[];
  /**
   * The gifts with purchase of the stores in the cart, at most one each: given, earned (it is free
   * once the buyer adds it) or how much more to spend. Only products a buyer can open now; whether
   * one is in stock is on its page, not here.
   */
  readonly giftOffers: readonly GiftOffer[];
  /** The units sold with a use-by or best-before date; a line has at most one entry. */
  readonly packDates: readonly LinePackDate[];
}

/**
 * One of the customer's own coupons against one cart: what it saves there, or why it saves nothing.
 * Never the promotion, its name, its budget or who pays.
 */
export interface CouponOffer {
  /** What the cart sends as its `code` to use the coupon. */
  readonly use: string;
  /** The text of a public code the customer added to their account; null for the others. */
  readonly code: string | null;
  readonly reward:
    | { readonly kind: 'percent'; readonly bps: number }
    | { readonly kind: 'fixed'; readonly amount: Money }
    /** One delivery charge of the order. */
    | { readonly kind: 'free-delivery' };
  /** The most it takes off; null for no cap. */
  readonly cap: Money | null;
  readonly endsAt: Temporal.Instant | null;
  /** The Market's IANA zone, for writing the end date. */
  readonly timeZone: string;
  /** Good for some products or shops only. */
  readonly limitedItems: boolean;
  readonly outcome:
    /** `saving`: how much more comes off this cart with the coupon than with no code; above zero. */
    | { readonly usable: true; readonly saving: Money }
    | {
        readonly usable: false;
        /** `held`: an unpaid order has it now. One that is `not-usable` is left out. */
        readonly reason: CodeRefusalReason | 'held';
        /** `minimum-spend` only: what is still to add. */
        readonly remaining: Money | null;
      };
}

export type PromotionsFacadeFailure =
  | AccessDenied
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { readonly path: string; readonly code: string }[];
    }
  /** Promotions are off in this Market (the default until an admin switches them on). */
  | { readonly code: 'promotions.disabled' }
  /** The Market has no promotions settings or a read failed: callers fail closed. */
  | { readonly code: 'promotions.unavailable' };

/** What checkout asks to redeem: the stored order, its customer, the quote it was priced with. */
export interface RedeemRequest {
  readonly orderId: Id<'Order'>;
  readonly customerAccountId: Id<'Account'>;
  /** The request the order's quote was made with. */
  readonly request: QuoteRequest;
  /** The discounts the stored order holds ({@link discountSummaryOf} of that quote). */
  readonly expected: DiscountSummary;
}

export interface RedeemResult {
  /** `nothing`: the order took no discount; `already-redeemed`: a repeat for the same order. */
  readonly outcome: 'redeemed' | 'already-redeemed' | 'nothing';
}

export type RedeemFacadeFailure =
  | PromotionsFacadeFailure
  /** The discounts changed since the quote (a budget, a limit or a code was taken): nothing was
   * reserved; `quote` is what the order would get now. */
  | { readonly code: 'promotions.quote-changed'; readonly quote: QuoteResult }
  /** The order's redemption was released (it was cancelled): it is never redeemed again. */
  | { readonly code: 'promotions.redemption-released' }
  /** A lock could not be taken in time: nothing was reserved; the caller may try again. */
  | { readonly code: 'conflict.retry' };

/** Why the safety sweep's calls failed: a malformed request, or a read or write to try again. */
export type RedemptionSweepFailure =
  AccessDenied | { readonly code: 'validation.failed' } | { readonly code: 'promotions.try-again' };

/** What the safety sweep says became of an order: paid confirms, cancelled releases. */
export type RedemptionSettlement = 'paid' | 'cancelled';

/** At most this many asks per {@link PromotionsFacade.wasPricesEligible} call. */
export const MAX_WAS_PRICE_ASKS = 200;

/** The unit of a was-price question: the seller and the product find the sales it was in. */
export interface WasPriceUnit {
  readonly offerId: Id<'Offer'>;
  readonly variantId: Id<'Variant'>;
  readonly sellerId: Id<'Seller'>;
  readonly productId: Id<'Product'>;
}

/** One was-price question: may `price` be struck through beside what the unit costs now? */
export interface WasPriceAsk extends WasPriceUnit {
  readonly price: Money;
}

/**
 * The public facade of `promotions`. Every method takes the caller's `CallContext` first,
 * unchanged, and is a thin call of one use case, so the gate runs. Other modules inject
 * {@link PROMOTIONS_FACADE}; they never read promotions' tables.
 */
export interface PromotionsFacade {
  /**
   * The discounts of one cart, calculated on the server from the prices and shipping the caller
   * supplies (rule `system`; never a browser's amounts). Layers in order: item, seller cart,
   * platform cart, shipping; wallet credit is payment and is not here. The answer carries the
   * allocation of every discount to its line with the seller and platform shares. With the Market
   * switch off the answer is the cart with no discount and `enabled: false`. In-process.
   */
  quote(
    context: CallContext,
    request: QuoteRequest,
  ): Promise<Result<CartQuote, PromotionsFacadeFailure>>;

  /**
   * The signed-in customer's own coupons against the cart of `request` (its `code` is ignored), for
   * the summary's "Your coupons": the biggest saving first, then those that cannot be used with the
   * reason (rule `own-resources`, customers only, the account of the session). Used, cancelled and
   * ended coupons are left out; at most 50. Empty while promotions are off. In-process.
   */
  couponOffers(
    context: CallContext,
    request: QuoteRequest,
  ): Promise<Result<readonly CouponOffer[], PromotionsFacadeFailure>>;

  /**
   * The checkout saga's redemption (package T2, rule `system`): after ordering stored the order
   * with the discounts of a {@link quote}, this reserves them in one unit under row locks (usage
   * counters, budgets, the per-customer and flash-sale limits, the first-order month budget, a
   * generated code), or answers `promotions.quote-changed` with the fresh quote and reserves
   * nothing. Idempotent per order. `ordering.order-paid.v1` confirms the reservation and
   * `ordering.order-cancelled.v1` releases it. In-process.
   */
  redeem(
    context: CallContext,
    request: RedeemRequest,
  ): Promise<Result<RedeemResult, RedeemFacadeFailure>>;

  /**
   * The safety sweep of package T2 (rule `system`): the orders that still hold RESERVED
   * redemptions written before `before`, oldest first, at most `limit` (1 to 100). Ordering
   * settles each by its own order's state, since a crash between the redemption and the payment
   * step leaves no event to do it. In-process.
   */
  staleRedemptions(
    context: CallContext,
    request: {
      readonly before: Temporal.Instant;
      readonly limit: number;
      /** The last order id of the previous page: the list goes on after it (by order id). */
      readonly after?: Id<'Order'>;
    },
  ): Promise<Result<readonly Id<'Order'>[], RedemptionSweepFailure>>;

  /**
   * The safety sweep's settlement of one order (rule `system`): `paid` confirms its RESERVED
   * redemptions, `cancelled` releases them and gives back the counters, budgets and code.
   * Idempotent. In-process.
   */
  settleRedemptions(
    context: CallContext,
    request: { readonly orderId: Id<'Order'>; readonly outcome: RedemptionSettlement },
  ): Promise<
    Result<
      { readonly outcome: 'confirmed' | 'released' | 'nothing' | 'already-handled' },
      RedemptionSweepFailure
    >
  >;

  /**
   * For each ask, in their order, whether the priced unit (an Offer's Variant) may show a
   * struck-through earlier price: it sold at `price` on at least the Market's minimum number of days in the Market's window (AU 28 of the
   * last 90), as `pricing` measures it, less the days a sale may have run on the product. Rule
   * `anonymous`. Unknown history is `false`. At most {@link MAX_WAS_PRICE_ASKS}, read as one batch.
   */
  wasPricesEligible(
    context: CallContext,
    asks: readonly WasPriceAsk[],
  ): Promise<Result<readonly boolean[], PromotionsFacadeFailure>>;

  /**
   * The public facts of one offer a page wants to advertise (rule `anonymous`). `null` when the
   * reference names nothing that can be advertised: no such promotion, a seller's own, a type that
   * is not a plain discount, or the first-order discount switched off. A caller hides its page
   * whenever the answer is `null`, an error, or `live: false`. In-process.
   */
  describeOffer(
    context: CallContext,
    ref: OfferRef,
  ): Promise<Result<PublicOffer | null, PromotionsFacadeFailure>>;

  /**
   * The offers buyer-site slides follow, by promotion id or `first-order` (rule `anonymous`, slider
   * PR 1.5), read in one unit. An offer that cannot be advertised is left out of the map: no such
   * promotion, a seller's own, a type that is not a plain discount, one that needs a code, a test
   * one, or another currency. A Market with promotions switched off answers every offer `held`.
   * At most 50 refs. With `includeTest` a test promotion is `held` by `test-mode` instead of left
   * out, so a panel can say why it is not shown. In-process.
   */
  siteOffers(
    context: CallContext,
    refs: readonly OfferRef[],
    options?: { readonly includeTest?: boolean },
  ): Promise<Result<ReadonlyMap<string, SiteOfferStanding>, PromotionsFacadeFailure>>;

  /**
   * The platform promotions a popup may advertise, for the popup editor's picker (needs
   * `storefront.popup.edit`, never a promotions key; popup upgrade PR 2.2). `text`: part of the
   * name. Each says whether it can be used now and, if not, why. A Market with promotions switched
   * off answers `promotions.disabled`. In-process.
   */
  advertisableOffers(
    context: CallContext,
    ask: { readonly text: string | null },
  ): Promise<Result<SiteOfferPage, PromotionsFacadeFailure>>;

  /**
   * The live automatic offers a buyer may be told about (rule `anonymous`, buyer assistant
   * stage 4): the platform's plain discounts that need no code and a customer can use now, at
   * most 6, soonest end first; with `sellerId` only those that can apply to that store. Every
   * answer is `live: true`. In-process.
   */
  liveOffers(
    context: CallContext,
    ask: { readonly sellerId: Id<'Seller'> | null },
  ): Promise<Result<readonly PublicOffer[], PromotionsFacadeFailure>>;

  /**
   * The stores with an automatic discount of their own now (rule `anonymous`; the "Has offers now"
   * filter of the buyer site's store list): a seller's own live promotion, or a platform one aimed at
   * chosen sellers, that needs no code and is open to every buyer. A discount that applies to every
   * store is left out. A store can appear more than once. The caller checks that the products are
   * on sale. It may say that the store has offers, and which ones only from `terms`. In-process.
   */
  storeOffers(
    context: CallContext,
  ): Promise<Result<readonly StoreOffer[], PromotionsFacadeFailure>>;

  /**
   * How free delivery is earned in a delivery zone, for the cart's and the checkout summary's
   * progress card (rule `anonymous`): in the whole-cart mode the goods amount of the whole order at
   * which every delivery there is free (the admin's number for the zone, or the Market default); in
   * the per-seller mode each named seller's own amount (its number, or the mode's default). `null`
   * when the quote would not give free delivery there: promotions off, the platform's money not yet
   * allowed (the tax ruling), or no threshold. At most 100 sellers. In-process.
   */
  freeShippingTerms(
    context: CallContext,
    ask: { readonly zoneCode: string; readonly sellerIds: readonly Id<'Seller'>[] },
  ): Promise<Result<FreeDeliveryTerms | null, PromotionsFacadeFailure>>;

  /**
   * The sale price of single units, for search, the product card and the product page (rule
   * `anonymous`, marketing plan PR 2.5), keyed by {@link saleUnitKeyOf}: what ONE unit costs every
   * buyer now, by the cart's own calculation. Only a sale any cart gives is answered: nothing that
   * needs a code, a customer, more units or a sum, that is limited per customer or per order, or
   * that is not used with other discounts. A unit without one is absent. The struck-through earlier
   * price is a separate question ({@link wasPricesEligible}). At most {@link MAX_SALE_UNITS} units.
   * In-process.
   */
  salePrices(
    context: CallContext,
    units: readonly SaleUnit[],
  ): Promise<Result<ReadonlyMap<string, SalePrice>, PromotionsFacadeFailure>>;

  /**
   * Where a sale that {@link salePrices} could answer may apply now (rule `anonymous`, marketing plan
   * PR 2.6), so the Offers page can find its candidates without pricing the whole Market. It is
   * never proof of a sale: the caller asks {@link salePrices} for each unit. A collection is answered
   * as its products; one that cannot be read is left out. Empty while promotions are off. In-process.
   */
  saleScopes(context: CallContext): Promise<Result<readonly SaleScope[], PromotionsFacadeFailure>>;

  /**
   * What a cart gets off its goods without a code and without knowing the customer (rule
   * `anonymous`, marketing plan PR 2.5), so a guest's cart agrees with the sale prices shown. Null
   * for nothing. The prices are the server's, never a browser's. In-process.
   */
  automaticDiscount(
    context: CallContext,
    lines: readonly AutomaticDiscountLine[],
  ): Promise<Result<Money | null, PromotionsFacadeFailure>>;
}

/** How free delivery is earned (see {@link PromotionsFacade.freeShippingTerms}). */
export type FreeDeliveryTerms =
  | { readonly mode: 'whole-cart'; readonly threshold: Money }
  | {
      readonly mode: 'per-seller';
      /** Each asked seller's goods amount; a seller absent never gets free delivery. */
      readonly sellers: ReadonlyMap<Id<'Seller'>, Money>;
    };

/** Nest token of the {@link PromotionsFacade}, provided and exported by `PromotionsModule`. */
export const PROMOTIONS_FACADE = Symbol('PROMOTIONS_FACADE');
