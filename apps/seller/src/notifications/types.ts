// Answers of the seller notice routes (apps/api seller-notices.controller.ts). Notices carry ids,
// enums and counts only: no names, reasons in text or amounts.

import { SELLER_POLL_MILLISECONDS, type RingGroup } from '@mondapac/ui';

/** A paid seller order (in-app notifications package 1). */
export const ORDER_PAID = 'seller.order-paid';
// The other seller kinds (package 4).
export const LOW_STOCK = 'seller.low-stock';
export const CERTIFICATE_DECIDED = 'seller.certificate-decided';
export const CERTIFICATE_EXPIRING = 'seller.certificate-expiring';
export const CERTIFICATE_ENDED = 'seller.certificate-ended';
export const ISSUER_REQUEST_ANSWERED = 'seller.issuer-request-answered';
export const OFFER_PUBLISHED = 'seller.offer-published';
export const OFFER_CHANGES_REQUESTED = 'seller.offer-changes-requested';
export const PRODUCT_PUBLISHED = 'seller.product-published';
export const PRODUCT_CHANGES_REQUESTED = 'seller.product-changes-requested';
export const OFFER_TAG_CHANGED = 'seller.offer-tag-changed';
export const IMAGE_TAKEN_DOWN = 'seller.image-taken-down';
export const PRICE_HOLD_DECIDED = 'seller.price-hold-decided';
/** A brand the seller proposed was decided (brands v2 phase 4): the brand id and the outcome. */
export const BRAND_PROPOSAL_DECIDED = 'seller.brand-proposal-decided';
/** A decided brand proposal waits for a decision again (brands upgrade 2.3): the brand id. */
export const BRAND_PROPOSAL_REOPENED = 'seller.brand-proposal-reopened';
// The Market's commission changes (ADR-0077): planned, cancelled or in force.
export const COMMISSION_RATE_CHANGED = 'seller.commission-rate-changed';
/** The commission of one category (`category`: its names from the root): its rate before and after. */
export const CATEGORY_COMMISSION_CHANGED = 'seller.category-commission-changed';
/** Products (`products`) that were moved to `category`, with a higher commission from a day on. */
export const MOVED_PRODUCTS_COMMISSION_CHANGED = 'seller.moved-products-commission-changed';
export const EXCLUSIVE_COMMISSION_CHANGED = 'seller.exclusive-commission-changed';
/** One of the payout terms, of all sellers or of this one: the setting, its numbers and the day. */
export const PAYOUT_SETTING_CHANGED = 'seller.payout-setting-changed';
/** The deadline to contact us about a payment dispute is another for new disputes (`change`). */
export const DISPUTE_DEADLINE_CHANGED = 'seller.dispute-deadline-changed';
/** A payment of the seller's order was disputed, and an admin's reminder to help: the order ids. */
export const ORDER_DISPUTED = 'seller.order-disputed';
export const ORDER_DISPUTE_REMINDER = 'seller.order-dispute-reminder';
export const ACCESS_CHANGED = 'seller.access-changed';
/** An admin approved or turned down the store's business activity change request. */
export const ACTIVITY_REQUEST_DECIDED = 'seller.activity-request-decided';
// Buyer reviews (package 4b).
export const REVIEW_POSTED = 'seller.review-posted';
export const REVIEW_HIDDEN = 'seller.review-hidden';
export const REVIEW_RESTORED = 'seller.review-restored';
export const DELIVERY_PROBLEM = 'seller.delivery-problem';
/** The food facts of a product were last verified a year ago: "Still correct?". The product id. */
export const FOOD_FACTS_CONFIRMATION_DUE = 'seller.food-facts-confirmation-due';

/**
 * A new order still waiting for the seller's answer, close to its acceptance deadline (seller accept
 * flow, acceptance reminder): the seller order id only.
 */
export const ORDER_ANSWER_SOON = 'seller.order-answer-soon';

/** The one switch of this panel's sound; the name its state has always had in the browser. */
export const ORDER_SOUND = 'sound';

/** The notices of orders the order ring speaks for: they stay quiet while it does. */
export const ORDER_RING_KINDS: ReadonlySet<string> = new Set([ORDER_PAID, ORDER_ANSWER_SOON]);
export const NO_KINDS: ReadonlySet<string> = new Set();

/**
 * What plays a sound (plan 6b): orders only. While orders wait for the seller's answer the order
 * ring (`useOrderRing`) rings until they are answered. These notices ring where it cannot: the
 * Market accepts orders by itself, so none waits, or the waiting orders cannot be read. Then a new
 * order rings three times, with the tone chosen on the device, and its answer reminder with its own.
 */
export const RINGS: readonly RingGroup[] = [
  {
    id: ORDER_SOUND,
    kinds: ORDER_RING_KINDS,
    onByDefault: true,
    soundOf: (kind) => (kind === ORDER_ANSWER_SOON ? 'reminder' : undefined),
    // At each poll, until the notice is seen.
    repeat: { times: 3, everyMilliseconds: SELLER_POLL_MILLISECONDS },
  },
];

/**
 * The permission behind each group of kinds: the API lists a notice only to a member who holds
 * it, and the bell is shown to a member who holds at least one. `identity.team-member.invite`
 * stands for the Seller Owner (the access notices).
 */
export const NOTICES_PERMISSIONS: readonly string[] = [
  'ordering.seller-order.view',
  'inventory.stock.view',
  'certification.own-certificate.view',
  'catalog.own-product.view',
  'pricing.price.view',
  'identity.team-member.invite',
  'reviews.seller.view',
  'commission-payouts.earnings.view',
];

/** Whether the member holds a permission behind at least one notice kind (shows the bell). */
export function showsNoticeBell(permissionKeys: readonly string[]): boolean {
  return NOTICES_PERMISSIONS.some((key) => permissionKeys.includes(key));
}

export interface NoticeParams {
  /** seller.order-paid: the seller order and its number of items. No customer data. The reminder
   * seller.order-answer-soon holds the seller order only. */
  readonly sellerOrderId?: string;
  readonly items?: number;
  /** Offer, product and price kinds. */
  readonly offerId?: string;
  readonly productId?: string;
  readonly variantId?: string;
  readonly revisionId?: string;
  readonly recordId?: string;
  readonly tagId?: string;
  /** Review kinds: the review, and for seller.review-posted its stars. */
  readonly reviewId?: string;
  readonly rating?: number;
  readonly imageId?: string;
  /** seller.brand-proposal-decided and seller.brand-proposal-reopened: the brand the seller proposed. */
  readonly brandId?: string;
  /** seller.low-stock: units left. */
  readonly onlyLeft?: number;
  /** Certificate kinds. */
  readonly sellerCertificationId?: string;
  readonly issuerRequestId?: string;
  /** seller.certificate-expiring: days to the expiry. */
  readonly days?: number;
  /** The enums of each kind (see apps/api domain/in-app-notice.ts). */
  readonly outcome?: string;
  readonly cause?: string;
  readonly reason?: string;
  readonly change?: string;
  readonly priceKind?: string;
  /** The commission kinds: the moment, the rates in basis points, and the day as 20270301. */
  readonly moment?: string;
  readonly fromBps?: number;
  readonly toBps?: number;
  readonly startsOn?: number;
  /** seller.category-commission-changed: "Pantry > Dates". */
  readonly category?: string;
  /** seller.moved-products-commission-changed: how many. */
  readonly products?: number;
  /** seller.payout-setting-changed: the setting and its numbers, as the API counts them. */
  readonly setting?: string;
  readonly from?: number;
  readonly to?: number;
}

export interface Notice {
  readonly id: string;
  readonly kind: string;
  readonly params: NoticeParams;
  readonly createdAt: string;
  readonly read: boolean;
}

/** A notice of the list: seller.order-paid adds the customer's short name ("Maryam R."). */
export interface ListedNotice extends Notice {
  /** Null without identity.customer-short-name.view, or when the customer gave no name. */
  readonly customerShortName?: string | null;
}

export interface NoticePage {
  readonly items: readonly ListedNotice[];
  readonly next: string | null;
}

export interface UnreadNotices {
  readonly unread: number;
  readonly newest: Notice | null;
}
