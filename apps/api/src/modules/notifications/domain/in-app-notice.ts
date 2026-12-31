import { parseId } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { MAIL_TEXT_ACTIONS } from './mail-text';
import { OFFER_QUEUE_BACKLOG_REASONS } from './offer-queue-backlog';
import { PUSH_DELIVERY_REASONS } from './push-delivery-health';
import { PUSH_SERVICES } from './push-device';

// In-app notices (in-app notifications package 1). A notice says what happened, as a kind and a
// few ids or counts; the panel renders the text in its own language and builds the link to the
// item from the same fields. Nothing personal is kept: no name, no address, no email.

/** A notice stays this many days; older ones are neither shown nor kept. */
export const NOTICE_RETENTION_DAYS = 90;
/**
 * At most this many notices per seller and kind; the oldest beyond it are deleted (a cap per kind,
 * so a flood of one kind, low stock say, never pushes the seller's orders out).
 */
export const NOTICES_PER_SELLER = 200;
/** At most this many admin notices per Market and kind; the oldest beyond it are deleted. */
export const ADMIN_NOTICES_PER_MARKET = 200;
/** At most this many notices per customer and kind; the oldest beyond it are deleted. */
export const NOTICES_PER_CUSTOMER = 50;
/** One page of the list. */
export const NOTICE_PAGE_SIZE = 20;

/** A new paid seller order: the seller order id (the link) and the number of items in it. */
export const SELLER_ORDER_PAID = 'seller.order-paid';

export interface SellerOrderPaidParams {
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly items: number;
}

/**
 * A new order still waits for the seller's answer and its acceptance deadline is close (seller
 * accept flow, acceptance reminder, owner request of 30 Nov 2026): one per seller order, from
 * `ordering.seller-order-acceptance-due-soon.v1`. Holds the seller order id only (the panel builds
 * the link); it rings its own sound, different from a new order's.
 */
export const SELLER_ORDER_ANSWER_SOON = 'seller.order-answer-soon';

export interface SellerOrderAnswerSoonParams {
  readonly sellerOrderId: Id<'SellerOrder'>;
}

// The other seller notices (package 4): what happened to the seller's stock, certificates,
// catalog, prices and access. Each holds the ids of its item (the panel builds the link) and
// enums or counts; never a name, a reason text or an amount. The enum lists copy the publishing
// module's event vocabulary; a contract test fails when one drifts, since a value missing here
// would dead-letter the event.

/** A sell unit's stock fell to low. */
export const SELLER_LOW_STOCK = 'seller.low-stock';
/** A reviewer approved, declined or asked for changes on a certificate. */
export const SELLER_CERTIFICATE_DECIDED = 'seller.certificate-decided';
/** An approved certificate expires in a few days (a warning threshold of the Market). */
export const SELLER_CERTIFICATE_EXPIRING = 'seller.certificate-expiring';
/** A certificate expired or was revoked. */
export const SELLER_CERTIFICATE_ENDED = 'seller.certificate-ended';
/** An admin answered the seller's "my issuer is not listed" request. */
export const SELLER_ISSUER_REQUEST_ANSWERED = 'seller.issuer-request-answered';
/** An Offer was published. */
export const SELLER_OFFER_PUBLISHED = 'seller.offer-published';
/** A reviewer asked for changes to an Offer. */
export const SELLER_OFFER_CHANGES_REQUESTED = 'seller.offer-changes-requested';
/** A product revision of the seller was published. */
export const SELLER_PRODUCT_PUBLISHED = 'seller.product-published';
/** A reviewer sent a product revision of the seller back. */
export const SELLER_PRODUCT_CHANGES_REQUESTED = 'seller.product-changes-requested';
/** A seller import finished or stopped part way (catalog design 14c). Ids, an enum and counts. */
export const SELLER_IMPORT_FINISHED = 'seller.import-finished';
/** An admin approved or turned down the seller's business activity change request. */
export const SELLER_ACTIVITY_REQUEST_DECIDED = 'seller.activity-request-decided';
/** A certification tag of an Offer was suspended, removed or restored. */
export const SELLER_OFFER_TAG_CHANGED = 'seller.offer-tag-changed';
/** An image of the seller's product was taken down. */
export const SELLER_IMAGE_TAKEN_DOWN = 'seller.image-taken-down';
/** A held price was approved or rejected. */
export const SELLER_PRICE_HOLD_DECIDED = 'seller.price-hold-decided';
/** A brand the seller proposed was approved, turned down or joined with a listed brand. */
export const SELLER_BRAND_PROPOSAL_DECIDED = 'seller.brand-proposal-decided';
/** A decided brand proposal waits for a decision again (brands upgrade PR 2.3). The brand id only. */
export const SELLER_BRAND_PROPOSAL_REOPENED = 'seller.brand-proposal-reopened';
/** The seller's access was approved or reinstated. */
export const SELLER_ACCESS_CHANGED = 'seller.access-changed';
/** A payment of the seller's order was disputed; its money is on hold (package 8b). Ids only. */
export const SELLER_ORDER_DISPUTED = 'seller.order-disputed';
/** An admin reminded the seller to help with a disputed payment (accounting PR 3.1). Ids only. */
export const SELLER_ORDER_DISPUTE_REMINDER = 'seller.order-dispute-reminder';
/** The seller's payout terms were set or cleared by an admin (package 6d); not written any more (ADR-0077). */
export const SELLER_PAYOUT_TERMS_CHANGED = 'seller.payout-terms-changed';

/**
 * The Market's general commission rate changes (ADR-0077): the rates in basis points and the day it
 * starts as a number (20270301). Only to sellers without a rate of their own. No reason: it stays in the log.
 */
export const SELLER_COMMISSION_RATE_CHANGED = 'seller.commission-rate-changed';
/**
 * The commission in one category changes (ADR-0077, PR 8): the category's names, the rates before and
 * after, and the day it starts. Only to sellers without a rate of their own.
 */
export const SELLER_CATEGORY_COMMISSION_CHANGED = 'seller.category-commission-changed';
/**
 * Products of the seller were moved to a category with a higher commission (ADR-0077): how many, the names of
 * the new category, the rates before and after, and the day the new one starts.
 */
export const SELLER_MOVED_PRODUCTS_COMMISSION_CHANGED = 'seller.moved-products-commission-changed';
/** The most characters of a category's names a notice keeps: the end says which one it is. */
export const MAX_NOTICE_CATEGORY = 160;
/** The lower commission for sellers' exclusive customers changes (ADR-0077): the day it starts. */
export const SELLER_EXCLUSIVE_COMMISSION_CHANGED = 'seller.exclusive-commission-changed';
/**
 * One of the payout terms changes, the Market's or the seller's own (ADR-0077, PR 3): the setting, its
 * numbers before and after, and the day it starts.
 */
export const SELLER_PAYOUT_SETTING_CHANGED = 'seller.payout-setting-changed';
/** commission-payouts' codes; in-app-notice-use-cases.spec checks they match. */
export const PAYOUT_SETTING_CODES = [
  'payout-days',
  'payout-time',
  'payout-minimum',
  'payout-hold-carrier',
  'payout-hold-seller-click',
  'payout-approval',
] as const;
/**
 * Sellers have more or less time to help with a new disputed payment (ADR-0077): the day it starts and
 * which way it goes. Never the number of days: with it a seller could work out the bank's own date.
 */
export const SELLER_DISPUTE_DEADLINE_CHANGED = 'seller.dispute-deadline-changed';
export const DISPUTE_DEADLINE_CHANGES = ['earlier', 'later'] as const;
/** Something worse is planned, that plan was cancelled, or anything else is in force. */
export const COMMISSION_CHANGE_MOMENTS = ['scheduled', 'cancelled', 'started'] as const;

/** A buyer's review of the seller's product became visible (buyer reviews, package 4b). */
export const SELLER_REVIEW_POSTED = 'seller.review-posted';
/** An admin hid or removed a review of the seller's product. No reason: it stays in the log. */
export const SELLER_REVIEW_HIDDEN = 'seller.review-hidden';
/** An admin restored a hidden review of the seller's product. */
export const SELLER_REVIEW_RESTORED = 'seller.review-restored';
/**
 * A buyer said an order did not arrive in good order. It names the seller order and nothing of
 * the buyer; the star answers stay in the ratings.
 */
export const SELLER_DELIVERY_PROBLEM = 'seller.delivery-problem';
/**
 * The food facts of the seller's product were last verified a year ago: "Still correct?" (diet and
 * allergen DA2 part 4, catalog's `food-facts-confirmation-due.v1`). The product id only.
 */
export const SELLER_FOOD_FACTS_CONFIRMATION_DUE = 'seller.food-facts-confirmation-due';

export const IMPORT_FINISH_OUTCOMES = ['completed', 'stopped'] as const;
export const CERTIFICATE_OUTCOMES = ['approved', 'changes-requested', 'declined'] as const;
export const CERTIFICATE_END_CAUSES = ['expired', 'revoked'] as const;
export const ISSUER_REQUEST_OUTCOMES = ['issuer-added', 'not-accepted'] as const;
export const CHANGE_REASONS = [
  'content-unclear',
  'description-claim',
  'sku-or-condition',
  'handling-unclear',
  'other',
] as const;
/** The reasons a product revision is sent back for (catalog's product list, D2). */
export const PRODUCT_CHANGE_REASONS = [
  'content-unclear',
  'description-claim',
  'sku-or-condition',
  'handling-unclear',
  'photos',
  'category',
  'tax-category',
  'duplicate',
  'other',
] as const;
export const TAG_CHANGES = ['suspended', 'removed', 'restored'] as const;
export const IMAGE_TAKEDOWN_REASONS = [
  'certification-mark',
  'misleading',
  'rights',
  'unsafe-or-illegal',
  'other',
] as const;
export const HOLD_OUTCOMES = ['approved', 'rejected'] as const;
export const PRICE_KINDS = ['regular', 'special'] as const;
export const ACCESS_CHANGES = ['approved', 'reinstated'] as const;
export const ACTIVITY_REQUEST_OUTCOMES = ['approved', 'turned-down'] as const;
/** What became of a brand proposal (catalog's `brand-proposal-decided.v1`, brands v2 phase 4). */
export const BRAND_PROPOSAL_DECISIONS = ['approved', 'turned-down', 'merged'] as const;

/** Every kind a seller may see. */
export type SellerNoticeKind =
  | typeof SELLER_ORDER_PAID
  | typeof SELLER_LOW_STOCK
  | typeof SELLER_CERTIFICATE_DECIDED
  | typeof SELLER_CERTIFICATE_EXPIRING
  | typeof SELLER_CERTIFICATE_ENDED
  | typeof SELLER_ISSUER_REQUEST_ANSWERED
  | typeof SELLER_OFFER_PUBLISHED
  | typeof SELLER_OFFER_CHANGES_REQUESTED
  | typeof SELLER_PRODUCT_PUBLISHED
  | typeof SELLER_PRODUCT_CHANGES_REQUESTED
  | typeof SELLER_OFFER_TAG_CHANGED
  | typeof SELLER_IMAGE_TAKEN_DOWN
  | typeof SELLER_PRICE_HOLD_DECIDED
  | typeof SELLER_BRAND_PROPOSAL_DECIDED
  | typeof SELLER_BRAND_PROPOSAL_REOPENED
  | typeof SELLER_ACCESS_CHANGED
  | typeof SELLER_ORDER_ANSWER_SOON
  | typeof SELLER_ORDER_DISPUTED
  | typeof SELLER_ORDER_DISPUTE_REMINDER
  | typeof SELLER_PAYOUT_TERMS_CHANGED
  | typeof SELLER_COMMISSION_RATE_CHANGED
  | typeof SELLER_CATEGORY_COMMISSION_CHANGED
  | typeof SELLER_MOVED_PRODUCTS_COMMISSION_CHANGED
  | typeof SELLER_EXCLUSIVE_COMMISSION_CHANGED
  | typeof SELLER_PAYOUT_SETTING_CHANGED
  | typeof SELLER_DISPUTE_DEADLINE_CHANGED
  | typeof SELLER_REVIEW_POSTED
  | typeof SELLER_REVIEW_HIDDEN
  | typeof SELLER_REVIEW_RESTORED
  | typeof SELLER_DELIVERY_PROBLEM
  | typeof SELLER_IMPORT_FINISHED
  | typeof SELLER_ACTIVITY_REQUEST_DECIDED
  | typeof SELLER_FOOD_FACTS_CONFIRMATION_DUE;
export const SELLER_NOTICE_KINDS: readonly SellerNoticeKind[] = [
  SELLER_ORDER_PAID,
  SELLER_LOW_STOCK,
  SELLER_CERTIFICATE_DECIDED,
  SELLER_CERTIFICATE_EXPIRING,
  SELLER_CERTIFICATE_ENDED,
  SELLER_ISSUER_REQUEST_ANSWERED,
  SELLER_OFFER_PUBLISHED,
  SELLER_OFFER_CHANGES_REQUESTED,
  SELLER_PRODUCT_PUBLISHED,
  SELLER_PRODUCT_CHANGES_REQUESTED,
  SELLER_OFFER_TAG_CHANGED,
  SELLER_IMAGE_TAKEN_DOWN,
  SELLER_PRICE_HOLD_DECIDED,
  SELLER_BRAND_PROPOSAL_DECIDED,
  SELLER_BRAND_PROPOSAL_REOPENED,
  SELLER_ACCESS_CHANGED,
  SELLER_ORDER_ANSWER_SOON,
  SELLER_ORDER_DISPUTED,
  SELLER_ORDER_DISPUTE_REMINDER,
  SELLER_PAYOUT_TERMS_CHANGED,
  SELLER_COMMISSION_RATE_CHANGED,
  SELLER_CATEGORY_COMMISSION_CHANGED,
  SELLER_MOVED_PRODUCTS_COMMISSION_CHANGED,
  SELLER_EXCLUSIVE_COMMISSION_CHANGED,
  SELLER_PAYOUT_SETTING_CHANGED,
  SELLER_DISPUTE_DEADLINE_CHANGED,
  SELLER_REVIEW_POSTED,
  SELLER_REVIEW_HIDDEN,
  SELLER_REVIEW_RESTORED,
  SELLER_DELIVERY_PROBLEM,
  SELLER_IMPORT_FINISHED,
  SELLER_ACTIVITY_REQUEST_DECIDED,
  SELLER_FOOD_FACTS_CONFIRMATION_DUE,
];

/**
 * The seller kinds that ring (plan 6b): orders only, a new order and the reminder that one is still
 * unanswered close to its deadline. The panel picks the sound by the kind of the newest of them.
 */
export const SELLER_RINGING_KINDS: readonly SellerNoticeKind[] = [
  SELLER_ORDER_PAID,
  SELLER_ORDER_ANSWER_SOON,
];

// Admin approval notices (package 3): something waits in a review queue of the Market. One notice
// per Market, shown to every admin who holds the kind's permission when reading.

/** A seller submitted a certificate for review. */
export const ADMIN_SELLER_CERTIFICATE_SUBMITTED = 'admin.seller-certificate-submitted';
/** A seller's product revision waits for review (an auto-published one makes no notice). */
export const ADMIN_PRODUCT_REVISION_SUBMITTED = 'admin.product-revision-submitted';
/** A seller's business file (a new application or changed details) waits for review. */
export const ADMIN_SELLER_FILE_SUBMITTED = 'admin.seller-file-submitted';
/** A price was held for approval. */
export const ADMIN_PRICE_HOLD_OPENED = 'admin.price-hold-opened';
/** A seller was reinstated but a hold on its payouts remains (package 6d). */
export const ADMIN_SELLER_REINSTATED_HOLD_REMAINS = 'admin.seller-reinstated-hold-remains';
/**
 * A seller order was booked with another courier than the one the buyer was charged for and the
 * platform's extra cost passed the Market's cap, or could not be worked out (delivery models,
 * package 5). The notice holds ids only; the figures are in `shipping.delivery_fallbacks`.
 */
export const ADMIN_DELIVERY_FALLBACK_OVER_CAP = 'admin.delivery-fallback-over-cap';

/**
 * An admin's platform import (a CSV of new products) finished or stopped part way (catalog design
 * 14a). The notice holds the import's id and its outcome only; the counts are in the import's report.
 */
export const ADMIN_PLATFORM_IMPORT_FINISHED = 'admin.platform-import-finished';

/**
 * A seller's refund (units marked unavailable) was refused because it would pass the seller's cap
 * of refunds or amount in 24 hours (order detail decision 6; Hassan F2), or because no cap is in
 * force. At most one a day per seller. The notice holds the seller id and which cap only.
 */
export const ADMIN_SELLER_REFUND_LIMIT_REACHED = 'admin.seller-refund-limit-reached';
/** `unset`: a seller refund was refused because no cap is in force (the admin must set one). */
export const REFUND_LIMIT_KINDS = ['count', 'amount', 'unset'] as const;

/**
 * A spend cap switched the Market's buyer assistant off until the next day or month (assistant
 * stage 0, B4). At most one a Market day. Which cap only: no amount.
 */
export const ADMIN_ASSISTANT_SPEND_CAP_REACHED = 'admin.assistant-spend-cap-reached';
/** The caps of the assistant; in-app-notice-use-cases.spec checks they match assistant's event. */
export const ASSISTANT_SPEND_CAPS = ['daily', 'monthly'] as const;

/**
 * The in-house model's live stage of a task type was rolled back on its error or guard-rejection
 * rate (AI Gateway G6e2): its calls go to the external models until an admin changes the task
 * type's settings. Codes only: the task type, the stage and the limit passed.
 */
export const ADMIN_AI_IN_HOUSE_ROLLED_BACK = 'admin.ai-in-house-rolled-back';
/** settings' codes; in-app-notice-use-cases.spec checks they match settings' event. */
export const AI_IN_HOUSE_ROLLBACK_TASK_CODES = ['chat', 'extract', 'write', 'vision'] as const;
export const AI_IN_HOUSE_ROLLBACK_STAGE_CODES = ['percent', 'default'] as const;
export const AI_IN_HOUSE_ROLLBACK_REASON_CODES = ['errors', 'guard'] as const;

/**
 * An admin saved, replaced, restored or removed the key of an outside service (ADR-0080 decision 7):
 * the admins of the Connections page see it, so a key changed by a stolen session is noticed. Codes
 * only: never the key nor its last characters.
 */
export const ADMIN_CONNECTION_CHANGED = 'admin.connection-changed';
/** settings' codes; settings' connections.spec checks they match its event. */
export const CONNECTION_SERVICE_CODES = [
  'google-sign-in',
  'facebook-sign-in',
  'abn-lookup',
  'mapbox-maps',
  'mapbox-search',
  'claude-bedrock',
  'claude-anthropic',
  'mondapac-intelligence',
  'stripe',
  'stripe-webhooks',
  'mondapac-drive',
  'uber-direct',
  'zoom2u',
  'doordash-drive',
  'auspost',
  'amazon-ses',
] as const;
export const CONNECTION_ACTION_CODES = [
  'saved',
  'replaced',
  'restored',
  'removed',
  'leaked',
  'confirmed',
] as const;

/**
 * An admin turned a published buyer language of the Market off (ADR-0057 decision 7; owner
 * decision Q3, 5 Dec 2026): the immediate alert to the admins who manage languages. The language
 * code only; the reason and the admin are on the language's history.
 */
export const ADMIN_LANGUAGE_TURNED_OFF = 'admin.language-turned-off';
/**
 * A change of a law and tax rule that takes something away was scheduled, or one that would have given it
 * was cancelled (ADR-0076): for every admin who may still change it. The rule only; its values and reason are on the page.
 */
export const ADMIN_LAW_RULE_RISK = 'admin.law-rule-risk';
/** settings' rules; in-app-notice-use-cases.spec checks they match its event. */
export const LAW_RULE_DECISIONS = [
  'scheduled',
  'cancelled',
  'hold-placed',
  'hold-ended',
  'proposed',
] as const;
export const LAW_RULE_CODES = [
  'invoice-limits',
  'tax-year',
  'tax-status-evidence',
  'seller-applications',
  'area-waiting-list',
  'email-mark',
  'sign-in-records',
  'unverified-accounts',
  'behaviour',
  'diet-reports',
  'accounting-packages',
  'platform-discount-tax',
  'commission-tax',
  'commission-returned',
  'own-tax-costs',
  'was-price',
  'marketing-mail',
  'points-notice',
  'plan-notice',
  'seller-registration-warning',
  'seller-terms-acceptance',
  'seller-payout-account',
  'buyer-terms-notice',
  'buying-gate',
] as const;
/** languages' registry codes; in-app-notice-use-cases.spec checks they match languages' event. */
export const LANGUAGE_CODES = [
  'en',
  'fa',
  'ar',
  'zh',
  'hi',
  'ru',
  'it',
  'fil',
  'ms',
  'de',
  'el',
  'ko',
  'ja',
] as const;

/**
 * A page's schedule needs an admin (storefront page editor PR 4.1): it published late, was
 * refused, came back after its return time, or its automatic return was skipped or refused. The
 * page id and the alert only; the admins open the page to see more.
 */
export const ADMIN_PAGE_SCHEDULE_ALERT = 'admin.page-schedule-alert';
/** storefront's alert codes; in-app-notice-use-cases.spec checks they match storefront's event. */
export const PAGE_SCHEDULE_ALERT_CODES = [
  'late',
  'publish-failed',
  'return-time-passed',
  'revert-skipped',
  'revert-failed',
] as const;

/**
 * A slider that buyers see needs an admin (slider PR 4.2): a slide ends soon, a slide's link no
 * longer opens, a slide has no phone picture, or a page shows it with no slide to show. The slider id and the alert only; the
 * admins open the slider to see more.
 */
export const ADMIN_SLIDER_ALERT = 'admin.slider-alert';
/** storefront's alert codes; in-app-notice-use-cases.spec checks they match storefront's event. */
export const SLIDER_ALERT_CODES = [
  'no-live-slide',
  'link-broken',
  'ending-soon',
  'no-phone-picture',
] as const;

/**
 * A running marketing campaign reached 80% of its budget, or used it up and its promotions were
 * stopped (marketing plan PR 4.1). The campaign id and the alert only, never a name or an amount.
 */
export const ADMIN_CAMPAIGN_BUDGET_ALERT = 'admin.campaign-budget-alert';
/** marketing's alert codes; in-app-notice-use-cases.spec checks they match marketing's event. */
export const CAMPAIGN_BUDGET_ALERT_CODES = ['near-limit', 'used-up'] as const;

/**
 * The hourly cap of mailed sign-in codes is half or 80% used, or used up; or the sign-up popup used
 * up its share of it (guest sign-up PR 0.1). Codes only: no number, address or origin.
 */
export const ADMIN_EMAIL_CODE_CAP = 'admin.email-code-cap';
/** identity's codes; in-app-notice-use-cases.spec checks they match identity's event. */
export const EMAIL_CODE_CAP_SHARE_CODES = ['market', 'popup'] as const;
export const EMAIL_CODE_CAP_LEVEL_CODES = ['half', 'most', 'reached'] as const;

/**
 * The daily check of the store credit wallet found places where the books disagree (marketing
 * 3.1a2). How many only (at most 100); the error log has the wallet accounts and journals.
 */
export const ADMIN_WALLET_BOOKS_MISMATCH = 'admin.wallet-books-mismatch';

/**
 * One of the store credit numbers (the most a customer may hold, the caps of an admin's credit, …) was
 * changed, will change, waits for a second admin, or its change was cancelled (commission, payouts and
 * money settings, PR 6). Codes only: never an amount, a reason or an admin.
 */
export const ADMIN_WALLET_LIMIT_CHANGED = 'admin.wallet-limit-changed';
/** wallet's codes; in-app-notice-use-cases.spec checks they match wallet's event. */
export const WALLET_LIMIT_SETTING_CODES = [
  'balance-cap',
  'promo-expiry-months',
  'admin-issue-cap',
  'admin-daily-cap',
  'request-expiry-days',
  'expiring-soon-days',
  'spend-confirm-above',
] as const;
export const WALLET_LIMIT_NEWS_CODES = [
  'waiting',
  'scheduled',
  'changed',
  'cancelled',
  'started',
] as const;

/**
 * The automatic cancels of unanswered orders stand still because sellers cannot answer: a store's
 * opening hours, or the Market's order acceptance rules, cannot be read. At most one a day per store
 * and one per Market for the rules. The seller id and the cause only.
 */
export const ADMIN_CANCELS_HELD = 'admin.cancels-held';
/** ordering's causes; in-app-notice-use-cases.spec checks they match ordering's event. */
export const CANCELS_HELD_CAUSE_CODES = ['store-hours', 'acceptance-rules'] as const;

/**
 * "This wasn't me" about a seller's payout account (condition HP-2): somebody may be taking the seller's
 * money. An admin looks at it on the seller's page under Payout accounts.
 */
export const ADMIN_PAYOUT_ACCOUNT_REPORTED = 'admin.payout-account-reported';
/** `reported` from `payments.payout-account-change-reported.v1`, the others from `...-report-noted.v1`. */
export const PAYOUT_ACCOUNT_REPORT_NEWS_CODES = [
  'reported',
  'withdrawn',
  'pause-ended',
  'pause-ending',
  'no-pause',
] as const;

/**
 * The store credit of an order waits for a person (marketing 3.1b): the credit part of a refund
 * was refused or not answered for long, or a payment with credit could not be finished.
 */
export const ADMIN_ORDER_CREDIT_STUCK = 'admin.order-credit-stuck';
/** `refund` from `ordering.order-credit-stuck.v1`, `payment` from `ordering.order-payment-stuck.v1`. */
export const ORDER_CREDIT_STEP_CODES = ['refund', 'payment'] as const;

/**
 * The text of an email that is sent changed (email texts plan PR 1.1): the row of the text and what happened to
 * it. No word of it and nobody's name: the email's history has both. `all-reset` is every email at once.
 */
export const ADMIN_MAIL_TEXT_CHANGED = 'admin.mail-text-changed';

/**
 * A change of the Market's commission was scheduled, was cancelled or came into force (ADR-0077): the
 * alert to every admin who may change it, so another one can stop it before its start. The setting and
 * what happened only; the values, the reason and the admin are on the page's history.
 */
export const ADMIN_COMMISSION_CHANGE = 'admin.commission-change';
/** commission-payouts' codes; in-app-notice-use-cases.spec checks they match its event. */
export const COMMISSION_SETTING_CODES = [
  'general-rate',
  'exclusive-customer',
  ...PAYOUT_SETTING_CODES,
  'dispute-lead-days',
  'category-difference',
] as const;
export const COMMISSION_DECISION_CODES = ['scheduled', 'cancelled', 'started'] as const;
/** The same for the terms of one seller (ADR-0077, PR 3), to every admin who may change them. */
export const ADMIN_SELLER_SETTING_CHANGE = 'admin.seller-setting-change';
/** The same for the commission rate of one seller (PR 5): another permission sees it. */
export const ADMIN_SELLER_RATE_CHANGE = 'admin.seller-rate-change';

/** A review waits in the held tab of the moderation queue (buyer reviews, package 4b). */
export const ADMIN_REVIEW_HELD = 'admin.review-held';
/** A seller reported a review; it waits in the reported tab. */
export const ADMIN_REVIEW_REPORTED = 'admin.review-reported';
/** A seller's reviews need an admin's eye: a wave of first-time reviewers or many arrival problems. */
export const ADMIN_SELLER_REVIEW_ALERT = 'admin.seller-review-alert';
/** reviews' alert kinds; in-app-notice-use-cases.spec checks they match reviews' event. */
export const SELLER_REVIEW_ALERT_KINDS = ['burst', 'arrival-problems'] as const;

// Customer notices (reviews v2 phase 5): what happened to the buyer's own review, shown in the
// buyer's account on the storefront. Addressed to one customer account; the storefront renders the
// text in the buyer's language and names the product from the buyer's own orders. The review and
// product ids, and for a hide or removal the moderator's reason code; never a text or a seller.

/** A held review was released by an admin and is visible now. */
export const CUSTOMER_REVIEW_PUBLISHED = 'customer.review-published';
/** The automatic checks (or an edit) held the review; an admin looks at it. */
export const CUSTOMER_REVIEW_HELD = 'customer.review-held';
/** The shop says the illness the review describes is not true: hidden until an admin checked it. */
export const CUSTOMER_REVIEW_HELD_DISPUTED = 'customer.review-held-disputed';
/** An admin hid the review (reversible), with the reason code. */
export const CUSTOMER_REVIEW_HIDDEN = 'customer.review-hidden';
/** An admin removed the review (final), with the reason code. */
export const CUSTOMER_REVIEW_REMOVED = 'customer.review-removed';
/** An admin restored a hidden review. */
export const CUSTOMER_REVIEW_RESTORED = 'customer.review-restored';
/** The shop replied to the review. */
export const CUSTOMER_REVIEW_REPLIED = 'customer.review-replied';
/**
 * Other shoppers marked the review helpful (reviews v2 phase 5b): the count now, sent when it grew,
 * at most once a week per review. Params: the review and product ids and `count`.
 */
export const CUSTOMER_REVIEW_HELPFUL = 'customer.review-helpful';
/** The moderator reasons a buyer is told (reviews' hide and remove codes). */
export const CUSTOMER_REVIEW_REASONS = [
  'personal-information',
  'abusive',
  'irrelevant',
  'not-a-purchase',
  'extortion',
  'incentivised',
  'spam',
  'other',
  'illegal',
  'defamatory',
] as const;

/** Every kind a customer may see. */
export type CustomerNoticeKind =
  | typeof CUSTOMER_REVIEW_PUBLISHED
  | typeof CUSTOMER_REVIEW_HELD
  | typeof CUSTOMER_REVIEW_HELD_DISPUTED
  | typeof CUSTOMER_REVIEW_HIDDEN
  | typeof CUSTOMER_REVIEW_REMOVED
  | typeof CUSTOMER_REVIEW_RESTORED
  | typeof CUSTOMER_REVIEW_REPLIED
  | typeof CUSTOMER_REVIEW_HELPFUL;
export const CUSTOMER_NOTICE_KINDS: readonly CustomerNoticeKind[] = [
  CUSTOMER_REVIEW_PUBLISHED,
  CUSTOMER_REVIEW_HELD,
  CUSTOMER_REVIEW_HELD_DISPUTED,
  CUSTOMER_REVIEW_HIDDEN,
  CUSTOMER_REVIEW_REMOVED,
  CUSTOMER_REVIEW_RESTORED,
  CUSTOMER_REVIEW_REPLIED,
  CUSTOMER_REVIEW_HELPFUL,
];

/**
 * The areas of a system request (the same codes as system-requests' `REVIEW_AREAS`; a test holds
 * the two lists equal). One notice kind per area, so each is shown only to the admins who hold
 * that area's review key.
 */
export const SYSTEM_REQUEST_AREAS = [
  'people',
  'money',
  'delivery',
  'catalogue',
  'certification',
  'marketplace',
  'content',
  'review-policy',
] as const;
export type SystemRequestArea = (typeof SYSTEM_REQUEST_AREAS)[number];

/**
 * An open system request is past its review date (reminders for overdue requests): one notice per
 * reminder, an id, the SR number and the age in days only; never the note or the values.
 */
export const ADMIN_SYSTEM_REQUEST_OVERDUE_KINDS = {
  people: 'admin.system-request-overdue-people',
  money: 'admin.system-request-overdue-money',
  delivery: 'admin.system-request-overdue-delivery',
  catalogue: 'admin.system-request-overdue-catalogue',
  certification: 'admin.system-request-overdue-certification',
  marketplace: 'admin.system-request-overdue-marketplace',
  content: 'admin.system-request-overdue-content',
  'review-policy': 'admin.system-request-overdue-review-policy',
} as const satisfies Record<SystemRequestArea, string>;
export type AdminSystemRequestOverdueKind =
  (typeof ADMIN_SYSTEM_REQUEST_OVERDUE_KINDS)[SystemRequestArea];

/**
 * The Offer review queue is past a limit (risk-based Offer approval, slice 8): the oldest Offer has
 * waited more than the set business hours, or more Offers wait than the set size. One notice for
 * each crossing of a limit. The notice holds the reason, the queue size and the oldest wait in
 * business hours only: no Offer, product or seller.
 */
export const ADMIN_OFFER_QUEUE_BACKLOG = 'admin.offer-queue-backlog';

/**
 * A push service refuses our key or does not answer, so sellers' phones get no order notifications
 * from it (Web Push, panel sound phase 2). One notice each time a service starts to fail: the
 * service and the reason only.
 */
export const ADMIN_PUSH_DELIVERY_FAILING = 'admin.push-delivery-failing';

/**
 * Something is wrong with the email through Amazon SES (Connections PR 9), at most once an hour each:
 * - `staff-address`: a mail to one of our own people bounced or was marked as spam;
 * - `account-list`: Amazon's own list of the account stopped a mail, so it must be switched off there;
 * - `events-stopped`: Amazon was told to send us no more bounces and complaints.
 * No address and no person.
 */
export const ADMIN_MAIL_DELIVERY_PROBLEM = 'admin.mail-delivery-problem';
export const MAIL_DELIVERY_PROBLEMS = ['staff-address', 'account-list', 'events-stopped'] as const;
export type MailDeliveryProblem = (typeof MAIL_DELIVERY_PROBLEMS)[number];

export const PLATFORM_IMPORT_OUTCOMES = ['completed', 'stopped'] as const;
export const CERTIFICATE_SUBMISSIONS = ['initial', 'resubmission', 'renewal'] as const;
export const SELLER_FILE_KINDS = ['onboarding', 'identity-change'] as const;
export const HOLD_DIRECTIONS = ['up', 'down'] as const;

export interface SellerCertificateSubmittedParams {
  readonly sellerId: Id<'Seller'>;
  readonly sellerCertificationId: Id<'SellerCertification'>;
  readonly submission: (typeof CERTIFICATE_SUBMISSIONS)[number];
}

export interface ProductRevisionSubmittedParams {
  readonly productId: Id<'Product'>;
  readonly revisionId: Id<'ProductRevision'>;
}

export interface SellerFileSubmittedParams {
  readonly sellerId: Id<'Seller'>;
  readonly fileKind: (typeof SELLER_FILE_KINDS)[number];
}

export interface PlatformImportFinishedParams {
  readonly importId: Id<'PlatformImport'>;
  readonly outcome: (typeof PLATFORM_IMPORT_OUTCOMES)[number];
}

export interface DeliveryFallbackOverCapParams {
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly sellerId: Id<'Seller'>;
}

export interface PriceHoldOpenedParams {
  readonly recordId: Id<'PriceRecord'>;
  readonly offerId: Id<'Offer'>;
  readonly direction: (typeof HOLD_DIRECTIONS)[number];
}

/** Every kind an admin may see. */
export type AdminNoticeKind =
  | typeof ADMIN_SELLER_CERTIFICATE_SUBMITTED
  | typeof ADMIN_PRODUCT_REVISION_SUBMITTED
  | typeof ADMIN_SELLER_FILE_SUBMITTED
  | typeof ADMIN_PRICE_HOLD_OPENED
  | typeof ADMIN_SELLER_REINSTATED_HOLD_REMAINS
  | typeof ADMIN_DELIVERY_FALLBACK_OVER_CAP
  | typeof ADMIN_PLATFORM_IMPORT_FINISHED
  | typeof ADMIN_SELLER_REFUND_LIMIT_REACHED
  | typeof ADMIN_REVIEW_HELD
  | typeof ADMIN_REVIEW_REPORTED
  | typeof ADMIN_SELLER_REVIEW_ALERT
  | typeof ADMIN_ASSISTANT_SPEND_CAP_REACHED
  | typeof ADMIN_AI_IN_HOUSE_ROLLED_BACK
  | typeof ADMIN_LANGUAGE_TURNED_OFF
  | typeof ADMIN_PAGE_SCHEDULE_ALERT
  | typeof ADMIN_SLIDER_ALERT
  | typeof ADMIN_CAMPAIGN_BUDGET_ALERT
  | typeof ADMIN_WALLET_BOOKS_MISMATCH
  | typeof ADMIN_WALLET_LIMIT_CHANGED
  | typeof ADMIN_EMAIL_CODE_CAP
  | typeof ADMIN_CANCELS_HELD
  | typeof ADMIN_PAYOUT_ACCOUNT_REPORTED
  | typeof ADMIN_ORDER_CREDIT_STUCK
  | typeof ADMIN_OFFER_QUEUE_BACKLOG
  | typeof ADMIN_PUSH_DELIVERY_FAILING
  | typeof ADMIN_MAIL_DELIVERY_PROBLEM
  | typeof ADMIN_MAIL_TEXT_CHANGED
  | typeof ADMIN_CONNECTION_CHANGED
  | typeof ADMIN_COMMISSION_CHANGE
  | typeof ADMIN_SELLER_SETTING_CHANGE
  | typeof ADMIN_SELLER_RATE_CHANGE
  | typeof ADMIN_LAW_RULE_RISK
  | AdminSystemRequestOverdueKind;
export const ADMIN_NOTICE_KINDS: readonly AdminNoticeKind[] = [
  ADMIN_SELLER_CERTIFICATE_SUBMITTED,
  ADMIN_PRODUCT_REVISION_SUBMITTED,
  ADMIN_SELLER_FILE_SUBMITTED,
  ADMIN_PRICE_HOLD_OPENED,
  ADMIN_SELLER_REINSTATED_HOLD_REMAINS,
  ADMIN_DELIVERY_FALLBACK_OVER_CAP,
  ADMIN_PLATFORM_IMPORT_FINISHED,
  ADMIN_SELLER_REFUND_LIMIT_REACHED,
  ADMIN_REVIEW_HELD,
  ADMIN_REVIEW_REPORTED,
  ADMIN_SELLER_REVIEW_ALERT,
  ADMIN_ASSISTANT_SPEND_CAP_REACHED,
  ADMIN_AI_IN_HOUSE_ROLLED_BACK,
  ADMIN_LANGUAGE_TURNED_OFF,
  ADMIN_PAGE_SCHEDULE_ALERT,
  ADMIN_SLIDER_ALERT,
  ADMIN_CAMPAIGN_BUDGET_ALERT,
  ADMIN_WALLET_BOOKS_MISMATCH,
  ADMIN_WALLET_LIMIT_CHANGED,
  ADMIN_EMAIL_CODE_CAP,
  ADMIN_CANCELS_HELD,
  ADMIN_PAYOUT_ACCOUNT_REPORTED,
  ADMIN_ORDER_CREDIT_STUCK,
  ADMIN_OFFER_QUEUE_BACKLOG,
  ADMIN_PUSH_DELIVERY_FAILING,
  ADMIN_MAIL_DELIVERY_PROBLEM,
  ADMIN_MAIL_TEXT_CHANGED,
  ADMIN_CONNECTION_CHANGED,
  ADMIN_COMMISSION_CHANGE,
  ADMIN_SELLER_SETTING_CHANGE,
  ADMIN_SELLER_RATE_CHANGE,
  ADMIN_LAW_RULE_RISK,
  ...SYSTEM_REQUEST_AREAS.map((area) => ADMIN_SYSTEM_REQUEST_OVERDUE_KINDS[area]),
];

/**
 * The params of a seller kind other than the order (package 4): ids, enums and counts as
 * {@link PARAM_SHAPES} lists them for the kind.
 */
export type SellerItemParams = Readonly<Record<string, string | number>>;

export type NoticeParams =
  | SellerOrderPaidParams
  | SellerItemParams
  | SellerCertificateSubmittedParams
  | ProductRevisionSubmittedParams
  | SellerFileSubmittedParams
  | PriceHoldOpenedParams
  | DeliveryFallbackOverCapParams
  | PlatformImportFinishedParams;

interface ParamShape {
  readonly ids: readonly string[];
  readonly enums: Readonly<Record<string, readonly string[]>>;
  /** Whole numbers, zero or more. */
  readonly counts?: readonly string[];
  /** Names of our own catalogue, never something a person wrote about somebody, and their most characters. */
  readonly texts?: Readonly<Record<string, number>>;
}

/**
 * The id, enum and count fields each kind keeps (but the order notice, read on its own); nothing
 * else is read back.
 */
const PARAM_SHAPES: Readonly<
  Record<
    Exclude<SellerNoticeKind, typeof SELLER_ORDER_PAID> | AdminNoticeKind | CustomerNoticeKind,
    ParamShape
  >
> = {
  [CUSTOMER_REVIEW_PUBLISHED]: { ids: ['reviewId', 'productId'], enums: {} },
  [CUSTOMER_REVIEW_HELD]: { ids: ['reviewId', 'productId'], enums: {} },
  [CUSTOMER_REVIEW_HELD_DISPUTED]: { ids: ['reviewId', 'productId'], enums: {} },
  [CUSTOMER_REVIEW_HIDDEN]: {
    ids: ['reviewId', 'productId'],
    enums: { reason: CUSTOMER_REVIEW_REASONS },
  },
  [CUSTOMER_REVIEW_REMOVED]: {
    ids: ['reviewId', 'productId'],
    enums: { reason: CUSTOMER_REVIEW_REASONS },
  },
  [CUSTOMER_REVIEW_RESTORED]: { ids: ['reviewId', 'productId'], enums: {} },
  [CUSTOMER_REVIEW_REPLIED]: { ids: ['reviewId', 'productId'], enums: {} },
  [CUSTOMER_REVIEW_HELPFUL]: { ids: ['reviewId', 'productId'], enums: {}, counts: ['count'] },
  [SELLER_LOW_STOCK]: { ids: ['offerId', 'variantId'], enums: {}, counts: ['onlyLeft'] },
  [SELLER_CERTIFICATE_DECIDED]: {
    ids: ['sellerCertificationId'],
    enums: { outcome: CERTIFICATE_OUTCOMES },
  },
  [SELLER_CERTIFICATE_EXPIRING]: {
    ids: ['sellerCertificationId'],
    enums: {},
    counts: ['days'],
  },
  [SELLER_CERTIFICATE_ENDED]: {
    ids: ['sellerCertificationId'],
    enums: { cause: CERTIFICATE_END_CAUSES },
  },
  [SELLER_ISSUER_REQUEST_ANSWERED]: {
    ids: ['issuerRequestId'],
    enums: { outcome: ISSUER_REQUEST_OUTCOMES },
  },
  [SELLER_OFFER_PUBLISHED]: { ids: ['offerId', 'productId'], enums: {} },
  [SELLER_OFFER_CHANGES_REQUESTED]: {
    ids: ['offerId', 'productId'],
    enums: { reason: CHANGE_REASONS },
  },
  [SELLER_PRODUCT_PUBLISHED]: { ids: ['productId', 'revisionId'], enums: {} },
  [SELLER_PRODUCT_CHANGES_REQUESTED]: {
    ids: ['productId', 'revisionId'],
    enums: { reason: PRODUCT_CHANGE_REASONS },
  },
  [SELLER_OFFER_TAG_CHANGED]: { ids: ['offerId', 'tagId'], enums: { change: TAG_CHANGES } },
  [SELLER_IMAGE_TAKEN_DOWN]: {
    ids: ['productId', 'imageId'],
    enums: { reason: IMAGE_TAKEDOWN_REASONS },
  },
  [SELLER_PRICE_HOLD_DECIDED]: {
    ids: ['offerId', 'variantId', 'recordId'],
    enums: { outcome: HOLD_OUTCOMES, priceKind: PRICE_KINDS },
  },
  [SELLER_BRAND_PROPOSAL_DECIDED]: {
    ids: ['brandId'],
    enums: { outcome: BRAND_PROPOSAL_DECISIONS },
  },
  [SELLER_BRAND_PROPOSAL_REOPENED]: { ids: ['brandId'], enums: {} },
  [SELLER_ACCESS_CHANGED]: { ids: [], enums: { change: ACCESS_CHANGES } },
  [SELLER_ORDER_ANSWER_SOON]: { ids: ['sellerOrderId'], enums: {} },
  [SELLER_ORDER_DISPUTED]: { ids: ['sellerOrderId', 'orderId'], enums: {} },
  [SELLER_ORDER_DISPUTE_REMINDER]: { ids: ['sellerOrderId', 'orderId'], enums: {} },
  [SELLER_PAYOUT_TERMS_CHANGED]: { ids: [], enums: {} },
  [SELLER_COMMISSION_RATE_CHANGED]: {
    ids: [],
    enums: { moment: COMMISSION_CHANGE_MOMENTS },
    counts: ['fromBps', 'toBps', 'startsOn'],
  },
  [SELLER_MOVED_PRODUCTS_COMMISSION_CHANGED]: {
    ids: [],
    enums: { moment: COMMISSION_CHANGE_MOMENTS },
    counts: ['fromBps', 'toBps', 'startsOn', 'products'],
    texts: { category: MAX_NOTICE_CATEGORY },
  },
  [SELLER_CATEGORY_COMMISSION_CHANGED]: {
    ids: [],
    enums: { moment: COMMISSION_CHANGE_MOMENTS },
    counts: ['fromBps', 'toBps', 'startsOn'],
    texts: { category: MAX_NOTICE_CATEGORY },
  },
  [SELLER_EXCLUSIVE_COMMISSION_CHANGED]: {
    ids: [],
    enums: { moment: COMMISSION_CHANGE_MOMENTS },
    counts: ['startsOn'],
  },
  [SELLER_PAYOUT_SETTING_CHANGED]: {
    ids: [],
    enums: { setting: PAYOUT_SETTING_CODES, moment: COMMISSION_CHANGE_MOMENTS },
    counts: ['from', 'to', 'startsOn'],
  },
  [SELLER_DISPUTE_DEADLINE_CHANGED]: {
    ids: [],
    enums: { change: DISPUTE_DEADLINE_CHANGES },
    counts: ['startsOn'],
  },
  [SELLER_REVIEW_POSTED]: { ids: ['reviewId', 'productId'], enums: {}, counts: ['rating'] },
  [SELLER_REVIEW_HIDDEN]: { ids: ['reviewId', 'productId'], enums: {} },
  [SELLER_REVIEW_RESTORED]: { ids: ['reviewId', 'productId'], enums: {} },
  [SELLER_DELIVERY_PROBLEM]: { ids: [], enums: {} },
  [SELLER_ACTIVITY_REQUEST_DECIDED]: {
    ids: ['requestId'],
    enums: { outcome: ACTIVITY_REQUEST_OUTCOMES },
  },
  [SELLER_FOOD_FACTS_CONFIRMATION_DUE]: { ids: ['productId'], enums: {} },
  [SELLER_IMPORT_FINISHED]: {
    ids: ['importId', 'sellerId'],
    enums: { outcome: IMPORT_FINISH_OUTCOMES },
    counts: ['created', 'updated', 'failed'],
  },
  ...(Object.fromEntries(
    SYSTEM_REQUEST_AREAS.map((area) => [
      ADMIN_SYSTEM_REQUEST_OVERDUE_KINDS[area],
      { ids: ['requestId'], enums: {}, counts: ['number', 'ageDays'] },
    ]),
  ) as unknown as Record<AdminSystemRequestOverdueKind, ParamShape>),
  [ADMIN_REVIEW_HELD]: { ids: ['reviewId'], enums: {} },
  [ADMIN_REVIEW_REPORTED]: { ids: ['reviewId'], enums: {} },
  [ADMIN_SELLER_REVIEW_ALERT]: { ids: ['sellerId'], enums: { alert: SELLER_REVIEW_ALERT_KINDS } },
  [ADMIN_SELLER_REINSTATED_HOLD_REMAINS]: { ids: ['sellerId'], enums: {} },
  [ADMIN_SELLER_CERTIFICATE_SUBMITTED]: {
    ids: ['sellerId', 'sellerCertificationId'],
    enums: { submission: CERTIFICATE_SUBMISSIONS },
  },
  [ADMIN_PRODUCT_REVISION_SUBMITTED]: { ids: ['productId', 'revisionId'], enums: {} },
  [ADMIN_SELLER_FILE_SUBMITTED]: { ids: ['sellerId'], enums: { fileKind: SELLER_FILE_KINDS } },
  [ADMIN_PRICE_HOLD_OPENED]: {
    ids: ['recordId', 'offerId'],
    enums: { direction: HOLD_DIRECTIONS },
  },
  [ADMIN_DELIVERY_FALLBACK_OVER_CAP]: { ids: ['sellerOrderId', 'sellerId'], enums: {} },
  [ADMIN_PLATFORM_IMPORT_FINISHED]: {
    ids: ['importId'],
    enums: { outcome: PLATFORM_IMPORT_OUTCOMES },
  },
  [ADMIN_SELLER_REFUND_LIMIT_REACHED]: { ids: ['sellerId'], enums: { limit: REFUND_LIMIT_KINDS } },
  [ADMIN_ASSISTANT_SPEND_CAP_REACHED]: { ids: [], enums: { cap: ASSISTANT_SPEND_CAPS } },
  [ADMIN_AI_IN_HOUSE_ROLLED_BACK]: {
    ids: [],
    enums: {
      task: AI_IN_HOUSE_ROLLBACK_TASK_CODES,
      stage: AI_IN_HOUSE_ROLLBACK_STAGE_CODES,
      reason: AI_IN_HOUSE_ROLLBACK_REASON_CODES,
    },
  },
  [ADMIN_CONNECTION_CHANGED]: {
    ids: [],
    enums: { service: CONNECTION_SERVICE_CODES, action: CONNECTION_ACTION_CODES },
  },
  [ADMIN_LANGUAGE_TURNED_OFF]: { ids: [], enums: { language: LANGUAGE_CODES } },
  [ADMIN_LAW_RULE_RISK]: { ids: [], enums: { rule: LAW_RULE_CODES, decision: LAW_RULE_DECISIONS } },
  [ADMIN_PAGE_SCHEDULE_ALERT]: { ids: ['pageId'], enums: { alert: PAGE_SCHEDULE_ALERT_CODES } },
  [ADMIN_SLIDER_ALERT]: { ids: ['sliderId'], enums: { alert: SLIDER_ALERT_CODES } },
  [ADMIN_CAMPAIGN_BUDGET_ALERT]: {
    ids: ['campaignId'],
    enums: { alert: CAMPAIGN_BUDGET_ALERT_CODES },
  },
  [ADMIN_WALLET_BOOKS_MISMATCH]: { ids: [], enums: {}, counts: ['mismatches'] },
  [ADMIN_WALLET_LIMIT_CHANGED]: {
    ids: [],
    enums: { setting: WALLET_LIMIT_SETTING_CODES, news: WALLET_LIMIT_NEWS_CODES },
  },
  [ADMIN_EMAIL_CODE_CAP]: {
    ids: [],
    enums: { share: EMAIL_CODE_CAP_SHARE_CODES, level: EMAIL_CODE_CAP_LEVEL_CODES },
  },
  [ADMIN_COMMISSION_CHANGE]: {
    ids: [],
    enums: { setting: COMMISSION_SETTING_CODES, decision: COMMISSION_DECISION_CODES },
  },
  [ADMIN_SELLER_SETTING_CHANGE]: {
    ids: ['sellerId'],
    enums: { setting: PAYOUT_SETTING_CODES, decision: COMMISSION_DECISION_CODES },
  },
  [ADMIN_SELLER_RATE_CHANGE]: {
    ids: ['sellerId'],
    enums: { decision: COMMISSION_DECISION_CODES },
  },
  [ADMIN_MAIL_TEXT_CHANGED]: {
    ids: ['textId'],
    enums: { action: MAIL_TEXT_ACTIONS },
  },
  [ADMIN_PAYOUT_ACCOUNT_REPORTED]: {
    ids: ['sellerId'],
    enums: { news: PAYOUT_ACCOUNT_REPORT_NEWS_CODES },
  },
  [ADMIN_CANCELS_HELD]: { ids: ['sellerId'], enums: { cause: CANCELS_HELD_CAUSE_CODES } },
  [ADMIN_ORDER_CREDIT_STUCK]: { ids: ['orderId'], enums: { step: ORDER_CREDIT_STEP_CODES } },
  [ADMIN_OFFER_QUEUE_BACKLOG]: {
    ids: [],
    enums: { reason: OFFER_QUEUE_BACKLOG_REASONS },
    counts: ['count', 'hours'],
  },
  [ADMIN_PUSH_DELIVERY_FAILING]: {
    ids: [],
    enums: { service: PUSH_SERVICES, reason: PUSH_DELIVERY_REASONS },
  },
  [ADMIN_MAIL_DELIVERY_PROBLEM]: { ids: [], enums: { problem: MAIL_DELIVERY_PROBLEMS } },
};

/**
 * Reads stored params back for one kind, keeping only the known fields. `null` when a row does
 * not have the shape its kind promises; such a row is left out rather than shown half-built.
 */
export function parseNoticeParams(kind: string, raw: unknown): NoticeParams | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const value = raw as Record<string, unknown>;
  if (kind === SELLER_ORDER_PAID) {
    if (typeof value.sellerOrderId !== 'string') return null;
    const sellerOrderId = parseId(value.sellerOrderId);
    const items = value.items;
    if (!sellerOrderId.ok) return null;
    if (typeof items !== 'number' || !Number.isSafeInteger(items) || items < 0) return null;
    return { sellerOrderId: sellerOrderId.value as Id<'SellerOrder'>, items };
  }
  if (!Object.hasOwn(PARAM_SHAPES, kind)) return null;
  const shape: ParamShape = PARAM_SHAPES[kind as keyof typeof PARAM_SHAPES];
  const params: Record<string, string | number> = {};
  for (const field of shape.ids) {
    const id = typeof value[field] === 'string' ? parseId(value[field]) : null;
    if (id === null || !id.ok) return null;
    params[field] = id.value;
  }
  for (const [field, allowed] of Object.entries(shape.enums)) {
    const member = value[field];
    if (typeof member !== 'string' || !allowed.includes(member)) return null;
    params[field] = member;
  }
  for (const field of shape.counts ?? []) {
    const count = value[field];
    if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0) return null;
    params[field] = count;
  }
  for (const [field, most] of Object.entries(shape.texts ?? {})) {
    const text = value[field];
    if (typeof text !== 'string' || text === '' || Array.from(text).length > most) return null;
    params[field] = text;
  }
  return params;
}
