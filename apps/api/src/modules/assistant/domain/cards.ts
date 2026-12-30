import type { Money } from '@mondapac/shared-kernel';
import type { BasketProposal } from './plan-basket';
import type { BasketDietSummary } from './diet-constraint';
import type { SitePage } from './tools';

/**
 * What the buyer sees of a tool result: a card built by the server from the owning module's data,
 * never from model text (plan section 5, guardrail 1). The storefront renders each card with its
 * own components and builds every link from these ids (R9).
 */
export type AssistantCard =
  | {
      readonly kind: 'product';
      readonly offerId: string;
      readonly productId: string;
      readonly sellerId: string;
      readonly name: string;
      readonly shortText: string | null;
      /** The public store name of the seller, as sellers answered it; null when unreadable. */
      readonly sellerName: string | null;
      /**
       * The lowest buyer price of the Offer now, as pricing answered it (Money, never Cost); null
       * when pricing could not be read, and then the card shows none. Never from model text.
       */
      readonly price: Money | null;
      /** The regular price, only while `price` is a special and the Market's was-price rule allows showing it; otherwise null. */
      readonly regularPrice: Money | null;
      readonly taxInclusive: boolean | null;
      /** True when the Offer has Variants at different prices: `price` is then a "from" price. */
      readonly priceFrom: boolean;
      /**
       * Certification badges as catalog answered them live, only on the card of `get_product`.
       * Display only: never model text and never an input to `evaluateClaim` (ADR-0019 R1).
       */
      readonly badges: readonly {
        readonly typeCode: string;
        readonly typeName: string;
        /** True when the seller only declared it: the storefront shows it as it does on the page. */
        readonly sellerClaim: boolean;
      }[];
    }
  | {
      readonly kind: 'seller';
      readonly sellerId: string;
      /** The store's own page address (`/stores/<slug>`); the storefront builds the link. */
      readonly slug: string;
      readonly name: string;
      readonly city: string | null;
      readonly sellingSince: number;
      /** How many products the store has on sale; null means unknown, never zero. */
      readonly productCount: number | null;
    }
  /**
   * A shopping list planned by the server (`plan_basket`): the products, packs, stores and totals
   * all come from {@link BasketProposal}, never from model text. The storefront shows it with an
   * edit step and adds to the cart only when the buyer clicks, with the buyer's own session.
   */
  | {
      readonly kind: 'basket-proposal';
      readonly proposal: BasketProposal;
      /**
       * The diet and allergy filter of the plan (stage 5), when one applied: codes and counts only,
       * from catalog's recorded facts and the buyer's own saved preferences (never model text).
       */
      readonly diet?: BasketDietSummary;
    }
  | CartActionCard
  | CartCard
  | DeliveryAreaCard
  | RatingCard
  | OffersCard
  | OrderStatusCard
  | { readonly kind: 'page'; readonly page: SitePage; readonly categoryId: string | null }
  | { readonly kind: 'support'; readonly email: string | null };

/**
 * Whether the Market delivers to a postcode (stage 4, `check_delivery_area`), as shipping and the
 * Market's service areas answered it, never from model text. No fee and no time: the cart and
 * checkout show those.
 */
export interface DeliveryAreaCard {
  readonly kind: 'delivery-area';
  /** The postcode asked, as checked (letters, digits and one space; upper case). */
  readonly postcode: string;
  /** True when the postcode is in a service area open for delivery. */
  readonly delivers: boolean;
  /** The service area's English name; null when the postcode is in none or it is unreadable. */
  readonly areaName: string | null;
  /**
   * The store asked about, when one was: whether it may deliver to that postcode (same area, or a
   * cross-area lane the Market allows). `serves` is false whenever `delivers` is.
   */
  readonly store: {
    readonly sellerId: string;
    readonly slug: string;
    readonly name: string;
    readonly serves: boolean;
  } | null;
}

/**
 * The published rating of one product or one store (stage 4, `review_summary`), as reviews
 * answered it: counts and averages only, no review text and no model verdict. A store's numbers
 * are null until it has the Market's minimum of rated orders (`shown` false).
 */
export interface RatingCard {
  readonly kind: 'rating';
  readonly subject: 'product' | 'seller';
  /** The product id or seller id. */
  readonly id: string;
  /** Published reviews (product) or rated seller orders (store). */
  readonly count: number;
  /** Hundredths of a star (433 is 4.33); null while nothing is shown. */
  readonly averageTimes100: number | null;
  /** Reviews of 1 to 5 stars; null while nothing is shown. */
  readonly histogram: readonly [number, number, number, number, number] | null;
  /** False: the storefront shows "no reviews yet" (or "not enough ratings yet" for a store). */
  readonly shown: boolean;
}

/**
 * The signed-in buyer's own orders and where they stand (stage 4, `order_status`), as ordering
 * answered them for the session's account. No amount, address, pickup code, tracking link or
 * line: the order page (`/account/orders/<orderId>`, built by the storefront) has those.
 */
export interface OrderStatusCard {
  readonly kind: 'order-status';
  /** The reference asked for, or null for the newest orders. */
  readonly reference: string | null;
  readonly orders: readonly {
    readonly orderId: string;
    readonly reference: string;
    readonly status: 'pending-payment' | 'confirmed' | 'cancelled';
    /** ISO instant. */
    readonly placedAt: string;
    readonly parts: readonly {
      readonly sellerId: string;
      readonly storeName: string | null;
      readonly stage: string | null;
      readonly deliveryMethod: string;
    }[];
  }[];
}

/** One automatic offer a buyer may be told about (promotions' public facts, no code). */
export interface OfferLine {
  readonly promotionId: string;
  readonly reward:
    | { readonly kind: 'percent'; readonly bps: number }
    | { readonly kind: 'fixed'; readonly amount: Money };
  readonly cap: Money | null;
  readonly minSpend: Money | null;
  /** ISO instant; null for an offer with no end. */
  readonly endsAt: string | null;
  /** The Market's IANA zone, for writing the end date. */
  readonly timeZone: string;
  readonly audience: 'everyone' | 'first-order' | 'returning';
  readonly oncePerCustomer: boolean;
  readonly limitedAreas: boolean;
  readonly limitedItems: boolean;
}

/**
 * The live automatic offers of the Market, or those that can apply to one store (stage 4,
 * `list_offers`), as promotions answered them. Nothing is applied: the cart applies its own
 * discounts at checkout, and a code is never shown or applied here.
 */
export interface OffersCard {
  readonly kind: 'offers';
  /** The store asked about; null for the whole Market. */
  readonly sellerId: string | null;
  readonly offers: readonly OfferLine[];
}

/** One sell unit a cart-action card offers; the buyer picks one when there are several. */
export interface CartActionUnit {
  readonly variantId: string;
  /** The published Variant label (seller-entered text; the storefront escapes it), or null. */
  readonly label: string | null;
  /** The buyer price of one unit now, from pricing through the cart (never Cost, never model text). */
  readonly price: Money | null;
  readonly taxInclusive: boolean | null;
  /** "max N": the most one cart line of it may hold now; null when it cannot be bought now. */
  readonly maxQuantity: number | null;
  /** The buyer's cart line of this unit; null when none or the cart is unread. */
  readonly lineId: string | null;
  /** The quantity of that line; 0 when none; null when the cart is unread (a guest). */
  readonly inCart: number | null;
  /**
   * How many more of this unit the cart accepts now: `maxQuantity - inCart` (the cart's add caps
   * the sum), 0 when the cart is full and this unit has no line yet; `maxQuantity` when the cart
   * is unread. Null on line cards. The widget clamps the card's `quantity` to the chosen unit's
   * `addable` and offers no button for a unit at 0.
   */
  readonly addable: number | null;
}

/**
 * A proposed cart change (stage 1, S1-B1). Built by the server from the cart's own reads, never
 * from model text, and never applied by the server: the storefront calls the cart's own routes
 * with the buyer's session and CSRF token only after the buyer clicks (ADR-0019 R4).
 * - `add`: POST cart items with `units[i].variantId` and `quantity` (how many more).
 * - `set-quantity`: PUT the line `lineId` to `quantity` (the new total).
 * - `remove`: DELETE the line `lineId` (`quantity` is 0).
 */
export interface CartActionCard {
  readonly kind: 'cart-action';
  readonly action: 'add' | 'set-quantity' | 'remove';
  readonly offerId: string;
  readonly productId: string | null;
  readonly sellerId: string | null;
  /** The public store name, as the cart answered it; null when unreadable. */
  readonly sellerName: string | null;
  /** The published product name (seller-entered text), or null. */
  readonly name: string | null;
  /** For `set-quantity` and `remove`: the line; for `add`: null (see the units). */
  readonly lineId: string | null;
  /** For `set-quantity` and `remove`: the line's quantity now. */
  readonly currentQuantity: number | null;
  /**
   * add: how many more, already lowered to the `addable` of the unit when there is one unit, or to
   * the largest `addable` when the buyer picks among several (the widget clamps for the chosen
   * one); set-quantity: the new total, lowered to the line's max; remove: 0.
   */
  readonly quantity: number;
  /** True when the proposed quantity was lowered (the card says "max N"). */
  readonly limited: boolean;
  /** add only: true when the cart holds its most lines (a unit with no line cannot be added). */
  readonly cartFull: boolean | null;
  /** One to ten units, in catalog's order; the line's own unit for `set-quantity` and `remove`. */
  readonly units: readonly CartActionUnit[];
  readonly cartMode: 'multi-store' | 'single-store';
  /**
   * `single-store` only: true when the buyer's cart holds lines of another store, so the widget
   * first asks to move them to saved items or remove them; null when it is not known (a guest's
   * cart is not read here, or a line's store could not be checked): the widget then reads the
   * cart itself first, and null never means "safe". Always false in `multi-store`.
   */
  readonly otherStore: boolean | null;
}

/** The signed-in buyer's own cart, as the cart page composes it (stage 1, S1-B1). */
export interface CartCard {
  readonly kind: 'cart';
  readonly lineCount: number;
  /** The sum of the store subtotals; null when one is unknown or currencies mix. */
  readonly total: Money | null;
  readonly groups: readonly {
    readonly sellerId: string | null;
    readonly sellerName: string | null;
    readonly subtotal: Money | null;
    readonly minimumOrder: {
      readonly state: 'not-applicable' | 'none' | 'met' | 'below-minimum' | 'check-unavailable';
      readonly minimum: Money | null;
    };
    readonly lines: readonly {
      readonly lineId: string;
      readonly offerId: string;
      readonly variantId: string;
      readonly productId: string | null;
      readonly name: string | null;
      readonly variantLabel: string | null;
      readonly quantity: number;
      readonly state: 'buyable' | 'unavailable' | 'check-unavailable';
      readonly unitPrice: Money | null;
      readonly maxQuantity: number | null;
    }[];
  }[];
}

/**
 * A fixed message the storefront shows in the buyer's language:
 * - `see-cards`, `see-certification`: the guard removed a claim (reply-guard.ts).
 * - `cart-actions-not-ready`: cart cards are not in the Market's scope (`read-only`).
 * - `support-form-not-ready`: the in-window support form is not built yet (plan section 11).
 * - `cart-sign-in`: the buyer's cart can be read here only when signed in; the cart page link
 *   follows.
 * - `orders-sign-in`: a buyer's orders can be shown here only when signed in; the account page
 *   link follows (stage 4, `order_status`).
 * - `unavailable`: the model could not answer; the storefront offers its normal search.
 * - `refused`: the model declined; the support card follows.
 * - `tool-failed`: a store read failed; nothing was guessed.
 * - `blocked-word`: the buyer's message held a blocked word; it was not sent to the model, and the
 *   fixed polite reply is shown (unified blocked words, phase 5).
 */
export type AssistantNotice =
  | 'see-cards'
  | 'see-certification'
  | 'cart-actions-not-ready'
  | 'support-form-not-ready'
  | 'cart-sign-in'
  | 'orders-sign-in'
  | 'unavailable'
  | 'refused'
  | 'tool-failed'
  | 'blocked-word'
  | 'food-consent';

/**
 * Notices shown to the buyer but never stored with the conversation: the text of a stored message
 * is sealed, its notice codes are not, and this one says that the buyer saved food preferences.
 */
const NEVER_STORED: ReadonlySet<AssistantNotice> = new Set(['food-consent']);

export const storedNotices = (notices: Iterable<AssistantNotice>): AssistantNotice[] =>
  [...notices].filter((notice) => !NEVER_STORED.has(notice));

/**
 * The kind of every card in a reply, as stored with it (ids only, no text). A cart-action card is
 * kept as its product and a cart card as the cart page link: history never replays an action
 * button or an old cart.
 */
export const cardRefOf = (card: AssistantCard): string =>
  card.kind === 'product' || card.kind === 'cart-action'
    ? `product:${card.offerId}`
    : card.kind === 'cart'
      ? 'page:cart'
      : card.kind === 'seller'
        ? `seller:${card.sellerId}`
        : card.kind === 'basket-proposal'
          ? 'basket'
          : card.kind === 'delivery-area' ||
              card.kind === 'rating' ||
              card.kind === 'offers' ||
              card.kind === 'order-status'
            ? // Live answers: history keeps the kind only and does not replay them.
              card.kind
            : card.kind === 'page'
              ? `page:${card.page}`
              : 'support';
