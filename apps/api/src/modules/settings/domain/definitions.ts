import type { Money } from '@mondapac/shared-kernel';

// The admin-editable Market settings (ADR-0026), declared in code: code, allowed values, the
// value in force while no admin has changed it, and the safe value used when the store cannot be
// read. Adding a setting is adding a definition here (and its translation keys in the panels).

export const LIST_PAGING_CODE = 'list-paging';

/** `pages`: page numbers with the total. `prev-next`: Previous and Next, no jump to a page. */
export const LIST_PAGING_VALUES = ['pages', 'prev-next'] as const;
export type ListPaging = (typeof LIST_PAGING_VALUES)[number];

export const CART_MODE_CODE = 'cart-mode';

/**
 * How a buyer's cart treats several stores. `multi-store`: one cart may hold lines from several
 * stores (one order per store). `single-store`: a cart holds one store only. This setting only
 * stores the choice; the cart and ordering read it in their own packages.
 */
export const CART_MODE_VALUES = ['multi-store', 'single-store'] as const;
export type CartMode = (typeof CART_MODE_VALUES)[number];

export const AI_DESCRIPTION_WRITER_CODE = 'ai-description-writer';

/**
 * Whether the AI description writer (AIS-03, admin and seller) may be used in the Market. Off by
 * default and when the store cannot be read (ADR-0019 R8, ADR-0026 decision 5). Turned on only
 * after the real-model evaluation of its prompt version is recorded as passed (decision 9).
 */
export const AI_DESCRIPTION_WRITER_VALUES = ['off', 'on'] as const;
export type AiDescriptionWriter = (typeof AI_DESCRIPTION_WRITER_VALUES)[number];

// `ai-description-writer-tier` (the writer's model tier) was a setting until AI Gateway G4d1: the
// writer's models are now the Market's list for the write task type (`ai-models-write`). Its
// stored rows stay (no setting is deleted, ADR-0026 decision 4); with no definition, every reader
// skips them and a review of an old change reverts as `gone`.

/**
 * Codes of settings that were retired. Their stored rows stay (ADR-0026 decision 4), so a new
 * definition must never reuse one: the old rows would quietly come back into force (checked by a
 * unit test against {@link SETTING_CODES}).
 */
export const RETIRED_SETTING_CODES: readonly string[] = ['ai-description-writer-tier'];

export const MONTHLY_REVENUE_TARGET_CODE = 'monthly-revenue-target';

/**
 * The Market's monthly revenue target (dashboards v2 phase 2): the GMV with tax the marketplace
 * aims for in each calendar month of the Market's zone, the basis of the admin KPI GMV. `none`
 * (the default and the safe value) or `<ISO 4217 code>:<minor units>`, for example
 * `AUD:24000000`; the currency is the Market's when it is set, never assumed. It stays in force
 * for every month until it is changed; the history keeps the earlier targets.
 */
export const MONTHLY_REVENUE_TARGET_NONE = 'none';
/** At most 15 digits of minor units (inside a BIGINT and below 2^53). */
const MONEY_VALUE = /^([A-Z]{3}):([1-9][0-9]{0,14})$/;

/** The target a stored value names; null for `none` or anything else. */
export function targetOf(value: string): Money | null {
  const match = MONEY_VALUE.exec(value);
  if (match === null) return null;
  return Object.freeze({ amount: BigInt(match[2]!), currency: match[1]! });
}

/** The stored value of a target (null: `none`). */
export function targetValue(target: Money | null): string {
  return target === null
    ? MONTHLY_REVENUE_TARGET_NONE
    : `${target.currency}:${target.amount.toString()}`;
}

export const OFFER_REVIEW_MODE_CODE = 'offer-review-mode';

/**
 * How a new Offer on a platform product is approved (risk-based Offer approval, catalog brief
 * CAT-36). `all`: every first publication waits for an admin, as before. `risk-based`: an Offer
 * that passes the automatic checks goes live at once and only the risky ones wait (R0 to R7).
 * `off`: no Offer waits for an admin. This PR only stores the choice; catalog reads it later.
 */
export const OFFER_REVIEW_MODE_VALUES = ['all', 'risk-based', 'off'] as const;
export type OfferReviewMode = (typeof OFFER_REVIEW_MODE_VALUES)[number];

/** How many of a new seller's first Offers wait for an admin (R1 probation). */
export const OFFER_REVIEW_PROBATION_CODE = 'offer-review-probation-offers';
/**
 * How many live Offers from different businesses (ABNs) a Variant needs before their median
 * regular price is the reference; until then an Offer's first price is taken as it is and the
 * Offer is always checked after it goes live (R4).
 */
export const OFFER_REVIEW_REFERENCE_SELLERS_CODE = 'offer-review-reference-sellers';
/** How far, in percent above or below the reference, a first price may be before it waits (R4). */
export const OFFER_REVIEW_PRICE_BAND_CODE = 'offer-review-price-band';
/** The percent of Offers that went live automatically that are checked afterwards. */
export const OFFER_REVIEW_SAMPLING_CODE = 'offer-review-sampling';
/** Whether an Offer with a certification badge always waits for an admin (R2). */
export const OFFER_REVIEW_BADGES_CODE = 'offer-review-certificate-badges';
export const OFFER_REVIEW_BADGES_VALUES = ['review', 'automatic'] as const;
export type OfferReviewBadges = (typeof OFFER_REVIEW_BADGES_VALUES)[number];

/**
 * How many Offers waiting in the Offer review queue raise the backlog alert (risk-based Offer
 * approval, slice 8). One alert per crossing of the limit.
 */
export const OFFER_REVIEW_BACKLOG_COUNT_CODE = 'offer-review-backlog-count';
/**
 * How many business hours (Monday to Friday, in the Market's time zone) the oldest Offer may wait
 * in the review queue before the backlog alert is raised.
 */
export const OFFER_REVIEW_BACKLOG_HOURS_CODE = 'offer-review-backlog-hours';
/**
 * The Offer review emergency stop (R0, design 9.5 b): while `on`, every new Offer of the Market
 * waits for an admin, even from a Trusted seller; live Offers stay live. Changed only through its
 * own protected permission with a reason, never with the page's other settings.
 */
export const OFFER_REVIEW_EMERGENCY_STOP_CODE = 'offer-review-emergency-stop';
export const OFFER_REVIEW_EMERGENCY_STOP_VALUES = ['off', 'on'] as const;

/** Every code of the Offer review policy, as one page shows and saves them. */
export const OFFER_REVIEW_CODES: readonly string[] = Object.freeze([
  OFFER_REVIEW_MODE_CODE,
  OFFER_REVIEW_PROBATION_CODE,
  OFFER_REVIEW_REFERENCE_SELLERS_CODE,
  OFFER_REVIEW_PRICE_BAND_CODE,
  OFFER_REVIEW_SAMPLING_CODE,
  OFFER_REVIEW_BADGES_CODE,
  OFFER_REVIEW_BACKLOG_COUNT_CODE,
  OFFER_REVIEW_BACKLOG_HOURS_CODE,
]);

/**
 * How the Market's paid seller orders are accepted (seller accept flow, owner decisions of 30 Nov
 * 2026). `manual`: each seller accepts or rejects its part within the acceptance time, else the
 * platform cancels and refunds it. `automatic`: the platform accepts every part at payment, through
 * the same accepted event, so the rest of the flow is one process. Changed only with the admin's
 * fresh two-step code. `ordering` reads it, with the times below, through the settings facade.
 */
export const ORDER_ACCEPTANCE_MODE_CODE = 'order-acceptance-mode';
export const ORDER_ACCEPTANCE_MODE_VALUES = ['manual', 'automatic'] as const;
export type OrderAcceptanceMode = (typeof ORDER_ACCEPTANCE_MODE_VALUES)[number];
/** Minutes an `instant` or `same_day` order waits for its seller's answer. */
export const ORDER_ACCEPTANCE_FAST_MINUTES_CODE = 'order-acceptance-fast-minutes';
/** Business minutes a `scheduled` or `pickup` order waits, counted inside the business hours. */
export const ORDER_ACCEPTANCE_BUSINESS_MINUTES_CODE = 'order-acceptance-business-minutes';
/**
 * The target times inside those, on the same clocks (seller health, late acceptance; owner
 * decision of 30 Nov 2026): an order accepted after its target, or never, counts against the
 * seller's health. Never longer than the acceptance time (checked on save).
 */
export const ORDER_ACCEPTANCE_FAST_TARGET_MINUTES_CODE = 'order-acceptance-fast-target-minutes';
export const ORDER_ACCEPTANCE_BUSINESS_TARGET_MINUTES_CODE =
  'order-acceptance-business-target-minutes';
/**
 * The business days (ISO weekdays, 1 Monday to 7 Sunday, ascending, comma-separated) and the
 * opening and closing time (local `HH:MM`, in the seller's own zone) the business minutes count in.
 */
export const ORDER_ACCEPTANCE_BUSINESS_DAYS_CODE = 'order-acceptance-business-days';
export const ORDER_ACCEPTANCE_OPENS_CODE = 'order-acceptance-opens';
export const ORDER_ACCEPTANCE_CLOSES_CODE = 'order-acceptance-closes';
/** Hours past its ready-by promise an accepted order may stay not ready before it is cancelled. */
export const ORDER_READY_GRACE_HOURS_CODE = 'order-ready-grace-hours';

/**
 * Minutes before its acceptance deadline a seller whose order is still unanswered gets one
 * reminder (seller accept flow, reminder; owner decision of 30 Nov 2026). 0 turns the reminder off.
 * Must stay below both acceptance times (checked when the page is saved).
 */
export const ORDER_ACCEPTANCE_REMINDER_MINUTES_CODE = 'order-acceptance-reminder-minutes';

/**
 * Whether checkout and the order deadlines follow each store's own opening hours and status
 * (ADR-0064 decision 10). Off means exactly the Market's business hours, as before. Switched on
 * only once every API and worker node runs the version that stores the deadlines (seller panel
 * upgrade PR 1.3): nothing here can see that, so the panel asks the admin to confirm it.
 */
export const ORDER_ACCEPTANCE_STORE_HOURS_CODE = 'order-acceptance-store-hours';
export const ORDER_ACCEPTANCE_STORE_HOURS_VALUES = ['off', 'on'] as const;
/**
 * The limits of what a store sets as its hours and status (ADR-0064 decision 10). A Market without
 * a row uses its own Market config value (`sellers.storeHours`); the bounds are the config's.
 * A lower limit holds for the next save: what a store has set already stays as it is.
 */
/** The longest busy time or pause, in hours. */
export const STORE_HOURS_PAUSE_MAX_HOURS_CODE = 'store-hours-pause-max-hours';
/** The extra preparation minutes a busy store chooses from: ascending, comma-separated. */
export const STORE_HOURS_BUSY_STEPS_CODE = 'store-hours-busy-steps';
export const STORE_HOURS_BUSY_STEPS_MAX = 6;
const STORE_HOURS_BUSY_STEP_BOUNDS = { min: 5, max: 240 } as const;
/** The longest closing in days, closed special days included. */
export const STORE_HOURS_CLOSED_DAYS_MAX_CODE = 'store-hours-closed-days-max';
/** Within how many days a closed store must open to take a Pickup order. */
export const STORE_HOURS_PICKUP_DAYS_AHEAD_CODE = 'store-hours-pickup-days-ahead';
/** The open periods of one day, and the special days a store may have ahead. */
export const STORE_HOURS_PERIODS_PER_DAY_CODE = 'store-hours-periods-per-day';
export const STORE_HOURS_SPECIAL_DAYS_CODE = 'store-hours-special-days';
/** The audit row of a store's save lists every special period and holds at most this many. */
export const STORE_HOURS_SPECIAL_PERIODS_MAX = 256;
export const STORE_HOURS_LIMIT_CODES: readonly string[] = Object.freeze([
  STORE_HOURS_PAUSE_MAX_HOURS_CODE,
  STORE_HOURS_BUSY_STEPS_CODE,
  STORE_HOURS_CLOSED_DAYS_MAX_CODE,
  STORE_HOURS_PICKUP_DAYS_AHEAD_CODE,
  STORE_HOURS_PERIODS_PER_DAY_CODE,
  STORE_HOURS_SPECIAL_DAYS_CODE,
]);
/** Up to {@link STORE_HOURS_BUSY_STEPS_MAX} decimal numbers, comma-separated. */
const BUSY_STEPS_VALUE = /^[1-9][0-9]{0,2}(,[1-9][0-9]{0,2}){0,5}$/;
/** The minutes of a stored busy steps value. */
export const busyStepsOf = (value: string): number[] => value.split(',').map(Number);
const busyStepsRise = (value: string): boolean =>
  busyStepsOf(value).every(
    (step, i, steps) =>
      step >= STORE_HOURS_BUSY_STEP_BOUNDS.min &&
      step <= STORE_HOURS_BUSY_STEP_BOUNDS.max &&
      (i === 0 || step > steps[i - 1]!),
  );
/** Whether a store could then save more special periods than its audit row holds. */
export const tooManySpecialPeriods = (periodsPerDay: number, specialDays: number): boolean =>
  periodsPerDay * specialDays > STORE_HOURS_SPECIAL_PERIODS_MAX;

/** Ascending distinct ISO weekdays, such as `1,2,3,4,5,6`. */
const BUSINESS_DAYS_VALUE = /^(?=[1-7](,[1-7])*$)(?!.*(\d).*\2)1?,?2?,?3?,?4?,?5?,?6?,?7?$/;
/** A local time of day, `00:00` to `23:59`. */
const LOCAL_TIME_VALUE = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;

/** Every code of the Order acceptance settings, as one page shows and saves them. */
export const ORDER_ACCEPTANCE_CODES: readonly string[] = Object.freeze([
  ORDER_ACCEPTANCE_MODE_CODE,
  ORDER_ACCEPTANCE_FAST_MINUTES_CODE,
  ORDER_ACCEPTANCE_BUSINESS_MINUTES_CODE,
  ORDER_ACCEPTANCE_FAST_TARGET_MINUTES_CODE,
  ORDER_ACCEPTANCE_BUSINESS_TARGET_MINUTES_CODE,
  ORDER_ACCEPTANCE_BUSINESS_DAYS_CODE,
  ORDER_ACCEPTANCE_OPENS_CODE,
  ORDER_ACCEPTANCE_CLOSES_CODE,
  ORDER_READY_GRACE_HOURS_CODE,
  ORDER_ACCEPTANCE_REMINDER_MINUTES_CODE,
  ORDER_ACCEPTANCE_STORE_HOURS_CODE,
  ...STORE_HOURS_LIMIT_CODES,
]);

/**
 * Buyer reviews and ratings (reviews v2 phase 0, settings proposal of 5 Dec 2026): the Market's
 * review settings move from Market config and the old runtime switch (`reviews.market_settings`)
 * to these live settings, read by `reviews` through the settings facade. Market config keeps the
 * initial value of each number (a Market without a row uses its own config value); the bounds
 * here are the panel's limits. Every change asks the admin's fresh two-step code.
 *
 * `reviews-status`: `off` nothing is written or shown; `internal` only team accounts write and see
 * reviews; `read-only` reviews already published are shown, no new review, rating, reply or vote;
 * `on` everyone. Replaces the old off/active switch (its `active` row migrates to `on`).
 */
export const REVIEWS_STATUS_CODE = 'reviews-status';
export const REVIEWS_STATUS_VALUES = ['off', 'internal', 'read-only', 'on'] as const;
export type ReviewsLiveStatus = (typeof REVIEWS_STATUS_VALUES)[number];
/**
 * The reviews emergency stop: while `on`, every review and rating is hidden from the buyer site
 * and the seller panel and nothing new is written; nothing is deleted and moderation goes on.
 * Changed only on its own, with a reason, like the Offer review emergency stop.
 */
export const REVIEWS_EMERGENCY_STOP_CODE = 'reviews-emergency-stop';
export const REVIEWS_EMERGENCY_STOP_VALUES = ['off', 'on'] as const;
/** Whether buyers review products, and whether they rate sellers (each on its own). */
export const REVIEWS_PRODUCT_REVIEWS_CODE = 'reviews-product-reviews';
export const REVIEWS_SELLER_RATINGS_CODE = 'reviews-seller-ratings';
/** Days after delivery a buyer may review or rate (Market config `reviewWindowDays`). */
export const REVIEWS_REVIEW_WINDOW_CODE = 'reviews-review-window-days';
/** Days after submitting a buyer may edit a review (Market config `editWindowDays`). */
export const REVIEWS_EDIT_WINDOW_CODE = 'reviews-edit-window-days';
/** The longest title and text (Market config `titleMaxLength`, `bodyMaxLength`). */
export const REVIEWS_TITLE_MAX_CODE = 'reviews-title-max-length';
export const REVIEWS_BODY_MAX_CODE = 'reviews-body-max-length';
/**
 * When a review goes live. `publish-clean`: a review the automatic checks pass publishes at once,
 * a flagged one waits (today's behaviour). `hold-text`: every review with a title or text waits for
 * a moderator, star-only ones publish. `hold-all`: every review waits. Never by star rating: the
 * same rule for every star (ACCC; proposal section 4).
 */
export const REVIEWS_PUBLISH_MODE_CODE = 'reviews-publish-mode';
export const REVIEWS_PUBLISH_MODE_VALUES = ['publish-clean', 'hold-text', 'hold-all'] as const;
export type ReviewsPublishMode = (typeof REVIEWS_PUBLISH_MODE_VALUES)[number];
/** The automatic text checks, each on or off; their codes are reviews' text signals. */
export const REVIEWS_CHECKS = [
  'profanity',
  'phone-number',
  'email-address',
  'web-address',
  'street-address',
  'markup',
  'repeated-text',
] as const;
export type ReviewsCheck = (typeof REVIEWS_CHECKS)[number];
export const reviewsCheckCode = (check: ReviewsCheck): string => `reviews-check-${check}`;
/** The repeated-text thresholds (Market config `autoChecks`): a run of one character, a word share. */
export const REVIEWS_REPEATED_CHAR_RUN_CODE = 'reviews-repeated-char-run';
/** Percent (Market config `repeatedWordShareBps` / 100). */
export const REVIEWS_REPEATED_WORD_SHARE_CODE = 'reviews-repeated-word-share';
/** Product reviews plus seller ratings one account may write in 24 hours (config). */
export const REVIEWS_DAILY_CAP_CODE = 'reviews-daily-cap';
/** Whether a store may reply, how long it may edit the reply, and its longest reply (config). */
export const REVIEWS_SELLER_REPLY_CODE = 'reviews-seller-reply';
export const REVIEWS_REPLY_EDIT_WINDOW_CODE = 'reviews-reply-edit-window-days';
export const REVIEWS_REPLY_MAX_CODE = 'reviews-reply-max-length';
/** Whether a store may report a review to the moderators. */
export const REVIEWS_SELLER_REPORT_CODE = 'reviews-seller-report';
/**
 * The lawyer's answer 15 (26 December 2026): whether a review that describes an illness, which the
 * store says is not true, is hidden until a person has checked it, and in how many hours the check
 * is due (1 to 168). Off: such a report is like any other, and the review stays.
 */
export const REVIEWS_HIDE_DISPUTED_ILLNESS_CODE = 'reviews-hide-disputed-illness';
export const REVIEWS_DISPUTED_ILLNESS_HOURS_CODE = 'reviews-disputed-illness-check-hours';
export const REVIEWS_ON_OFF_VALUES = ['on', 'off'] as const;

// Reviews v2 phase 0, PR 1b (settings proposal section 2.2 and 2.3).
/**
 * The review title: `optional` (today), `required`, or `none` (no title field; a title sent is
 * refused). A stored title of an earlier review stays.
 */
export const REVIEWS_TITLE_MODE_CODE = 'reviews-title-mode';
export const REVIEWS_TITLE_MODE_VALUES = ['optional', 'required', 'none'] as const;
export type ReviewsTitleMode = (typeof REVIEWS_TITLE_MODE_VALUES)[number];
/**
 * The review text: `optional` (today), `required-low-stars` (needed for a 1 or 2 star review, so a
 * low rating says why), or `required` (every review).
 */
export const REVIEWS_TEXT_MODE_CODE = 'reviews-text-mode';
export const REVIEWS_TEXT_MODE_VALUES = ['optional', 'required-low-stars', 'required'] as const;
export type ReviewsTextMode = (typeof REVIEWS_TEXT_MODE_VALUES)[number];
/** The shortest title and text a buyer may send (0: no minimum); never above the longest. */
export const REVIEWS_TITLE_MIN_CODE = 'reviews-title-min-length';
export const REVIEWS_BODY_MIN_CODE = 'reviews-body-min-length';
/** Whether a refunded purchase may still be reviewed or rated (default on: a true bad review stays). */
export const REVIEWS_REFUNDED_ORDERS_CODE = 'reviews-refunded-orders';
/** Whether a Pickup purchase (collected by the buyer) may be reviewed or rated. */
export const REVIEWS_PICKUP_ORDERS_CODE = 'reviews-pickup-orders';
/** Whether a buyer may post as "Verified buyer" instead of their name. */
export const REVIEWS_ANONYMOUS_CODE = 'reviews-anonymous';
/** The seller rating questions, each asked or not: "Matched description", "Arrived OK". */
export const REVIEWS_QUESTION_AS_DESCRIBED_CODE = 'reviews-question-as-described';
export const REVIEWS_QUESTION_ARRIVED_OK_CODE = 'reviews-question-arrived-ok';
/** The reasons a buyer may pick when an order did not arrive OK, each offered or not. */
export const REVIEWS_ARRIVED_REASONS = [
  'damaged',
  'missing-items',
  'temperature',
  'other',
] as const;
export type ReviewsArrivedReason = (typeof REVIEWS_ARRIVED_REASONS)[number];
export const reviewsArrivedReasonCode = (reason: ReviewsArrivedReason): string =>
  `reviews-arrived-reason-${reason}`;
// Reviews v2 phase 3 (settings proposal section 2.4, "Buyer report").
/**
 * Whether a signed-in buyer may report a review to the moderators (the review stays as it is), and
 * how many buyers must report a review before it goes to the Reported tab of the queue (1 to 10).
 * A store's report still goes to the queue at once.
 */
export const REVIEWS_BUYER_REPORT_CODE = 'reviews-buyer-report';
export const REVIEWS_BUYER_REPORT_THRESHOLD_CODE = 'reviews-buyer-report-threshold';
/** The reasons a buyer may pick when reporting a review, each offered or not. */
export const REVIEWS_BUYER_REPORT_REASONS = [
  'personal-information',
  'abusive',
  'irrelevant',
  'fake',
] as const;
export type ReviewsBuyerReportReason = (typeof REVIEWS_BUYER_REPORT_REASONS)[number];
export const reviewsBuyerReportReasonCode = (reason: ReviewsBuyerReportReason): string =>
  `reviews-buyer-report-reason-${reason}`;
/**
 * Quick tags (reviews v2 phase 3, design section 4.1): whether buyers may tap ready-made tags on a
 * review, which tags are offered (one switch each) and how many one review may carry (1 to 8). The
 * words of each tag are in the site's message catalogues, per language.
 */
export const REVIEWS_QUICK_TAGS_CODE = 'reviews-quick-tags';
export const REVIEWS_QUICK_TAGS_MAX_CODE = 'reviews-quick-tags-max';
export const REVIEWS_QUICK_TAGS = [
  'fresh',
  'well-packed',
  'arrived-cold',
  'good-value',
  'would-buy-again',
  'short-dated',
  'damaged',
  'not-fresh',
] as const;
export type ReviewsQuickTag = (typeof REVIEWS_QUICK_TAGS)[number];
export const reviewsQuickTagCode = (tag: ReviewsQuickTag): string => `reviews-quick-tag-${tag}`;
/**
 * Photos on reviews (reviews v2 phase 6, design section 4.2): whether buyers may add photos to
 * their review (off by default: every photo is checked by a human before it shows), and how many
 * one review may carry (1 to 3).
 */
export const REVIEWS_PHOTOS_CODE = 'reviews-photos';
export const REVIEWS_PHOTOS_MAX_CODE = 'reviews-photos-max';
/**
 * The customer group whose members are the team accounts of the `internal` status (owner decision
 * of 5 Dec 2026: a manual customer group, by default named "Team"). `none`: no group, so
 * `internal` is open to platform admins only. A group that no longer exists, or is archived, has
 * no members (fail closed).
 */
export const REVIEWS_TEAM_GROUP_CODE = 'reviews-team-group';
export const REVIEWS_TEAM_GROUP_NONE = 'none';
const UUID_VALUE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The bounds of the number settings (proposal section 2; Market config is checked within them). */
export const REVIEWS_BOUNDS = {
  [REVIEWS_REVIEW_WINDOW_CODE]: { min: 7, max: 180 },
  [REVIEWS_EDIT_WINDOW_CODE]: { min: 0, max: 90 },
  [REVIEWS_TITLE_MAX_CODE]: { min: 20, max: 200 },
  [REVIEWS_BODY_MAX_CODE]: { min: 100, max: 5000 },
  [REVIEWS_REPEATED_CHAR_RUN_CODE]: { min: 4, max: 100 },
  [REVIEWS_REPEATED_WORD_SHARE_CODE]: { min: 50, max: 100 },
  [REVIEWS_DAILY_CAP_CODE]: { min: 1, max: 200 },
  [REVIEWS_REPLY_EDIT_WINDOW_CODE]: { min: 0, max: 90 },
  [REVIEWS_REPLY_MAX_CODE]: { min: 100, max: 2000 },
  [REVIEWS_TITLE_MIN_CODE]: { min: 0, max: 50 },
  [REVIEWS_BODY_MIN_CODE]: { min: 0, max: 500 },
  [REVIEWS_BUYER_REPORT_THRESHOLD_CODE]: { min: 1, max: 10 },
  [REVIEWS_QUICK_TAGS_MAX_CODE]: { min: 1, max: 8 },
  [REVIEWS_PHOTOS_MAX_CODE]: { min: 1, max: 3 },
  [REVIEWS_DISPUTED_ILLNESS_HOURS_CODE]: { min: 1, max: 168 },
} as const satisfies Readonly<Record<string, IntegerBounds>>;

/** Every code of the Reviews page's tabs, as the page shows and saves them (not the stop). */
export const REVIEWS_CODES: readonly string[] = Object.freeze([
  REVIEWS_STATUS_CODE,
  REVIEWS_PRODUCT_REVIEWS_CODE,
  REVIEWS_SELLER_RATINGS_CODE,
  REVIEWS_REVIEW_WINDOW_CODE,
  REVIEWS_EDIT_WINDOW_CODE,
  REVIEWS_TITLE_MAX_CODE,
  REVIEWS_BODY_MAX_CODE,
  REVIEWS_PUBLISH_MODE_CODE,
  ...REVIEWS_CHECKS.map(reviewsCheckCode),
  REVIEWS_REPEATED_CHAR_RUN_CODE,
  REVIEWS_REPEATED_WORD_SHARE_CODE,
  REVIEWS_DAILY_CAP_CODE,
  REVIEWS_SELLER_REPLY_CODE,
  REVIEWS_REPLY_EDIT_WINDOW_CODE,
  REVIEWS_REPLY_MAX_CODE,
  REVIEWS_SELLER_REPORT_CODE,
  // PR 1b.
  REVIEWS_TITLE_MODE_CODE,
  REVIEWS_TEXT_MODE_CODE,
  REVIEWS_TITLE_MIN_CODE,
  REVIEWS_BODY_MIN_CODE,
  REVIEWS_REFUNDED_ORDERS_CODE,
  REVIEWS_PICKUP_ORDERS_CODE,
  REVIEWS_ANONYMOUS_CODE,
  REVIEWS_QUESTION_AS_DESCRIBED_CODE,
  REVIEWS_QUESTION_ARRIVED_OK_CODE,
  ...REVIEWS_ARRIVED_REASONS.map(reviewsArrivedReasonCode),
  REVIEWS_TEAM_GROUP_CODE,
  // Phase 3.
  REVIEWS_BUYER_REPORT_CODE,
  REVIEWS_BUYER_REPORT_THRESHOLD_CODE,
  ...REVIEWS_BUYER_REPORT_REASONS.map(reviewsBuyerReportReasonCode),
  REVIEWS_QUICK_TAGS_CODE,
  REVIEWS_QUICK_TAGS_MAX_CODE,
  ...REVIEWS_QUICK_TAGS.map(reviewsQuickTagCode),
  REVIEWS_PHOTOS_CODE,
  REVIEWS_PHOTOS_MAX_CODE,
  REVIEWS_HIDE_DISPUTED_ILLNESS_CODE,
  REVIEWS_DISPUTED_ILLNESS_HOURS_CODE,
]);

/** Every reviews code the facade answers, the emergency stop included. */
export const REVIEWS_ALL_CODES: readonly string[] = Object.freeze([
  ...REVIEWS_CODES,
  REVIEWS_EMERGENCY_STOP_CODE,
]);

/**
 * The Market's AI emergency stop (AI Gateway page, docs/design/domain/platform-ai.md section 8):
 * while `on`, every AI capability of the Market is off. Switching it on never needs the admin's
 * two-step code; switching it off (AI on again) does. A store that cannot be read is AI off.
 */
export const AI_GATEWAY_EMERGENCY_STOP_CODE = 'ai-gateway-emergency-stop';
export const AI_GATEWAY_EMERGENCY_STOP_VALUES = ['off', 'on'] as const;

/** No cap: the counter is counted and not enforced. */
export const AI_CAP_NONE = 'none';
/**
 * An AI budget cap in US micro-dollars (1 = US$0.000001): a whole number up to 10^12 (US$1
 * million), the bound the Market configuration's `aiBudget` had before G4. 0 allows nothing.
 */
const AI_CAP_VALUE = /^(0|[1-9][0-9]{0,11}|1000000000000)$/;

/** The AI Gateway's caps (the Limits tab, design section 7): the Market's day and month, each
 * capability's day, each seller's day and the guest pool's day. */
export const AI_CAP_MARKET_DAY_CODE = 'ai-cap-market-day';
export const AI_CAP_MARKET_MONTH_CODE = 'ai-cap-market-month';
export const AI_CAP_CAPABILITY_DAY_CODE = 'ai-cap-capability-day';
export const AI_CAP_SELLER_DAY_CODE = 'ai-cap-seller-day';
export const AI_CAP_GUEST_DAY_CODE = 'ai-cap-guest-day';
/**
 * The evaluation budget's month (AI Gateway G4c, design section 8): what evaluation runs and the
 * playground may spend, apart from the caps above. Never `none`, default 0 (no evaluation call
 * until a senior admin sets it).
 */
export const AI_CAP_EVALUATION_MONTH_CODE = 'ai-cap-evaluation-month';

/**
 * The buyer assistant's chat (`assistant.buyer-chat`, registered by `assistant`), the one
 * capability with caps of its own (G4d2). A string here, so settings imports no module; a contract
 * test checks it is a registered capability.
 */
export const AI_BUYER_CHAT_CAPABILITY = 'assistant.buyer-chat';
/**
 * The buyer chat's own day and month caps (G4d2; they replace the assistant settings' spend caps):
 * `none` or micro-dollars like the caps above. The defaults are the assistant's former defaults
 * (US$10 a day, US$200 a month), so a Market that never set them is not uncapped. The day cap is
 * never above the month cap when both are numbers (server check on the Limits tab).
 */
export const AI_CAP_BUYER_CHAT_DAY_CODE = 'ai-cap-buyer-chat-day';
export const AI_CAP_BUYER_CHAT_MONTH_CODE = 'ai-cap-buyer-chat-month';
export const AI_CAP_BUYER_CHAT_DAY_DEFAULT = '10000000';
export const AI_CAP_BUYER_CHAT_MONTH_DEFAULT = '200000000';

/** Every AI cap code, as the Limits tab shows and saves them. */
export const AI_CAP_CODES: readonly string[] = Object.freeze([
  AI_CAP_MARKET_DAY_CODE,
  AI_CAP_MARKET_MONTH_CODE,
  AI_CAP_CAPABILITY_DAY_CODE,
  AI_CAP_SELLER_DAY_CODE,
  AI_CAP_GUEST_DAY_CODE,
  AI_CAP_EVALUATION_MONTH_CODE,
  AI_CAP_BUYER_CHAT_DAY_CODE,
  AI_CAP_BUYER_CHAT_MONTH_CODE,
]);

/**
 * The Limits tab's check of the page as it would stand (G4d2): a capability's own day cap is never
 * above its month cap when both are numbers. `none` on either side passes.
 */
export function capPairIssues(
  values: ReadonlyMap<string, string>,
): readonly { readonly path: string; readonly code: string }[] {
  const day = capOf(values.get(AI_CAP_BUYER_CHAT_DAY_CODE) ?? AI_CAP_NONE);
  const month = capOf(values.get(AI_CAP_BUYER_CHAT_MONTH_CODE) ?? AI_CAP_NONE);
  if (day !== null && month !== null && day > month) {
    return [{ path: AI_CAP_BUYER_CHAT_DAY_CODE, code: 'range' }];
  }
  return [];
}

/**
 * The per-capability switches of the AI Gateway page (G4d3, design section 5): one Market setting
 * per registered capability, read by the gateway right after the emergency stop and before the
 * seller switch. `on` by default (nothing live changes: a new capability is still closed by its
 * module switch and the evaluation gate), `off` when a stored value is not allowed; a capability
 * without a switch, or a store that cannot be read, is off. Switching one off needs no two-step
 * code; switching one on does, and a revert of a review never switches one on. The capability ids
 * are strings here, so settings imports no module; a contract test checks them against the
 * registry. Codes use dashes: a setting code cannot hold a dot.
 */
export const AI_CAPABILITY_SWITCH_VALUES = ['off', 'on'] as const;
export const AI_CAPABILITY_SWITCHES: Readonly<Record<string, string>> = Object.freeze({
  'ai-capability-assistant-buyer-chat': AI_BUYER_CHAT_CAPABILITY,
  'ai-capability-catalog-description-writer-seller': 'catalog.description-writer.seller',
  'ai-capability-catalog-description-writer-admin': 'catalog.description-writer.admin',
  // The seller assistant (build phase 0): its chat and its price-list reading (phase 1).
  'ai-capability-assistant-seller-chat': 'assistant.seller-chat',
  'ai-capability-assistant-seller-extract': 'assistant.seller-extract',
  // Reading a picture or PDF of a price list (seller assistant phase 4).
  'ai-capability-assistant-seller-read-file': 'assistant.seller-read-file',
  // Reading a food label photo into the Food facts card (diet and allergen plan, DA2 part 5).
  'ai-capability-catalog-label-read': 'catalog.label-read',
  // Reading a buyer's photo of a shopping list (buyer assistant stage 3, ADR-0062).
  'ai-capability-assistant-buyer-read-list': 'assistant.buyer-read-list',
});
/** Every capability switch code, as the AI Gateway page shows and saves them. */
export const AI_CAPABILITY_SWITCH_CODES: readonly string[] = Object.freeze(
  Object.keys(AI_CAPABILITY_SWITCHES),
);

/** Every AI Gateway setting code (the AI Gateway page). */
export const AI_GATEWAY_CODES: readonly string[] = Object.freeze([
  AI_GATEWAY_EMERGENCY_STOP_CODE,
  ...AI_CAP_CODES,
  ...AI_CAPABILITY_SWITCH_CODES,
]);

/** A cap's stored value in micro-dollars; null for `none` or anything else. */
export function capOf(value: string): number | null {
  return AI_CAP_VALUE.test(value) ? Number(value) : null;
}

/**
 * Whether changing an AI Gateway setting from `was` to `next` allows more AI (design section 8): a
 * cap raised or lifted, or the emergency stop switched off. Such a change needs the admin's fresh
 * two-step code and is never made by a revert; tightening never needs either. A capability switch
 * moved to `on` loosens too (G4d3). A value the definition does not allow is taken as the
 * tightest (cap 0, stop on, switch off), so leaving it loosens.
 */
export function loosensAi(code: string, was: string, next: string): boolean {
  if (code === AI_GATEWAY_EMERGENCY_STOP_CODE) return was !== 'off' && next === 'off';
  if (AI_CAPABILITY_SWITCH_CODES.includes(code)) return was !== 'on' && next === 'on';
  // The in-house model's settings (G6b): more calls or data to it, or a slower rollback.
  if (AI_IN_HOUSE_CODES.includes(code)) return loosensInHouse(code, was, next);
  if (!AI_CAP_CODES.includes(code)) return false;
  const before = was === AI_CAP_NONE ? Infinity : (capOf(was) ?? 0);
  const after = next === AI_CAP_NONE ? Infinity : (capOf(next) ?? 0);
  return after > before;
}

/** The AI task types a Market chooses models for (platform/ai `CAPABILITY_TASKS`, design section 6). */
export const AI_MODEL_TASKS = ['chat', 'extract', 'write', 'vision'] as const;
export type AiModelTask = (typeof AI_MODEL_TASKS)[number];

/** No model chosen: the list is empty, so the task type has no route and its AI is off (G4d1). */
export const AI_MODELS_NONE = 'none';
/** A model family of the route catalogue as a setting holds it: at most 20 characters (`none` is
 * never a family). */
const AI_FAMILY = '[a-z0-9][a-z0-9.-]{0,19}';
/** A priority list: 1 to 3 families, comma-separated, in the order to try (64 characters at most). */
const AI_MODEL_LIST_VALUE = new RegExp(`^${AI_FAMILY}(?:,${AI_FAMILY}){0,2}$`);
const AI_SAVER_VALUE = new RegExp(`^${AI_FAMILY}$`);

/** The priority list of one task type (the External models tab, design section 7). */
export const aiModelsCode = (task: AiModelTask): string => `ai-models-${task}`;
/** The saver model of one task type, put first from the saver threshold. */
export const aiSaverCode = (task: AiModelTask): string => `ai-saver-${task}`;
/** The share of the Market's month cap (50 to 99 %) from which a task's saver model goes first. */
export const AI_SAVER_PERCENT_CODE = 'ai-saver-percent';

export const AI_MODEL_LIST_CODES: readonly string[] = Object.freeze(
  AI_MODEL_TASKS.map(aiModelsCode),
);
export const AI_SAVER_CODES: readonly string[] = Object.freeze(AI_MODEL_TASKS.map(aiSaverCode));
/** Every AI model setting code, as the External models tab shows and saves them. */
export const AI_MODEL_CODES: readonly string[] = Object.freeze([
  ...AI_MODEL_LIST_CODES,
  ...AI_SAVER_CODES,
  AI_SAVER_PERCENT_CODE,
]);

/**
 * The in-house model's stages (Mondapac Intelligence tab, design section 8; AI Gateway G6b), the
 * values of platform/ai's `IN_HOUSE_STAGES` (a contract test checks they match; settings imports
 * no AI code here). Off by default and when a stored value is not allowed.
 */
export const AI_IN_HOUSE_STAGE_VALUES = ['off', 'shadow', 'percent', 'default'] as const;
export type AiInHouseStage = (typeof AI_IN_HOUSE_STAGE_VALUES)[number];
const AI_IN_HOUSE_FAMILY_VALUE = new RegExp(`^${AI_FAMILY}$`);

/** A task type's in-house stage. */
export const aiInHouseStageCode = (task: AiModelTask): string => `ai-in-house-stage-${task}`;
/** A task type's in-house model family (`none` or one family; "roll back to the previous version"
 * is a change of this value). */
export const aiInHouseModelCode = (task: AiModelTask): string => `ai-in-house-model-${task}`;
/** The share (0 to 100 %) of a task type's calls also sent to the in-house model in shadow. */
export const aiInHouseShadowCode = (task: AiModelTask): string => `ai-in-house-shadow-${task}`;
/** The share (0 to 99 %) of a task type's calls the in-house model answers in percent. */
export const aiInHouseRolloutCode = (task: AiModelTask): string => `ai-in-house-rollout-${task}`;
/**
 * The auto-rollback limits of the Market (design section 8, "Auto rollback"), for every task type
 * in percent or default: the error rate and the guard-rejection rate in tenths of a percent (1 to
 * 50, the server ceiling of 5 %, platform/ai `ROLLBACK_LIMIT_CEILING_PERMILLE`), and the fewest
 * in-house calls before they are judged (100 to 10,000, `ROLLBACK_MIN_SAMPLE_FLOOR` and `_TOP`).
 */
export const AI_IN_HOUSE_ROLLBACK_ERRORS_CODE = 'ai-in-house-rollback-errors';
export const AI_IN_HOUSE_ROLLBACK_GUARD_CODE = 'ai-in-house-rollback-guard';
export const AI_IN_HOUSE_ROLLBACK_SAMPLE_CODE = 'ai-in-house-rollback-sample';
export const AI_IN_HOUSE_ROLLBACK_LIMIT = { min: 1, max: 50 } as const;
export const AI_IN_HOUSE_ROLLBACK_SAMPLE = { min: 100, max: 10_000 } as const;

export const AI_IN_HOUSE_STAGE_CODES: readonly string[] = Object.freeze(
  AI_MODEL_TASKS.map(aiInHouseStageCode),
);
export const AI_IN_HOUSE_MODEL_CODES: readonly string[] = Object.freeze(
  AI_MODEL_TASKS.map(aiInHouseModelCode),
);
export const AI_IN_HOUSE_SHARE_CODES: readonly string[] = Object.freeze([
  ...AI_MODEL_TASKS.map(aiInHouseShadowCode),
  ...AI_MODEL_TASKS.map(aiInHouseRolloutCode),
]);
export const AI_IN_HOUSE_ROLLBACK_CODES: readonly string[] = Object.freeze([
  AI_IN_HOUSE_ROLLBACK_ERRORS_CODE,
  AI_IN_HOUSE_ROLLBACK_GUARD_CODE,
  AI_IN_HOUSE_ROLLBACK_SAMPLE_CODE,
]);
/** Every in-house model setting code, as the Mondapac Intelligence tab shows and saves them. */
export const AI_IN_HOUSE_CODES: readonly string[] = Object.freeze([
  ...AI_IN_HOUSE_STAGE_CODES,
  ...AI_IN_HOUSE_MODEL_CODES,
  ...AI_IN_HOUSE_SHARE_CODES,
  ...AI_IN_HOUSE_ROLLBACK_CODES,
]);

/**
 * Whether changing an in-house setting from `was` to `next` sends more calls or data to the
 * in-house model, or makes its rollback slower (design section 8, In-place confirmation): any
 * change of the stage or the model but to off or `none`, a share raised, a rollback limit or the
 * minimum sample raised. Such a change needs the admin's fresh two-step code and is never made by
 * a review revert; switching off, lowering a share and tightening a limit need neither. A stored
 * value the definition does not allow is taken as the tightest (stage off, no model, share 0,
 * limit 1, sample 100), so leaving it loosens.
 */
export function loosensInHouse(code: string, was: string, next: string): boolean {
  if (AI_IN_HOUSE_STAGE_CODES.includes(code)) return next !== 'off' && next !== was;
  if (AI_IN_HOUSE_MODEL_CODES.includes(code)) return next !== AI_MODELS_NONE && next !== was;
  const definition = findDefinition(code);
  if (definition?.integer === undefined || !AI_IN_HOUSE_CODES.includes(code)) return false;
  const tightest = definition.integer.min;
  const before = acceptedValue(definition, was);
  return Number(next) > (before === null ? tightest : Number(before));
}

/** The families of a stored list or saver value, in order; none for `none` or anything else. */
export function familiesOf(value: string): readonly string[] {
  if (value === AI_MODELS_NONE || !AI_MODEL_LIST_VALUE.test(value)) return [];
  return value.split(',');
}

/** A whole number setting: its value is stored as a decimal text such as "10". */
export interface IntegerBounds {
  readonly min: number;
  readonly max: number;
  /** When set, the value must be a multiple of it (the listing sizes, so grid rows stay full). */
  readonly multipleOf?: number;
}

export interface SettingDefinition {
  readonly code: string;
  /** The English name admins know it by, as the System requests queue labels its changes. */
  readonly label: string;
  /** The allowed values of a choice; empty for a whole number setting. */
  readonly values: readonly string[];
  /** A setting whose values are not a list (an amount) accepts the values this matches too. */
  readonly pattern?: RegExp;
  /** Set for a whole number setting: the value is a decimal text within these bounds. */
  readonly integer?: IntegerBounds;
  /** An extra check a value that matches `pattern` must pass too (the ABN check digits). */
  readonly valid?: (value: string) => boolean;
  /** In force while the Market has no row. */
  readonly defaultValue: string;
  /** Used when the store cannot be read: restrictive and cheap, never a Market choice. */
  readonly safeValue: string;
}

/**
 * The storefront footer's social media links (footer pages, phase 4; the company ABN moved to the
 * Business details below in footer management phase 4). Each
 * network has two settings: `social-<network>-enabled` (off by default) and `social-<network>-url`
 * (`none` until an admin enters one). The footer shows a network only when it is on AND has a
 * link; the link must be `https` on that network's own host. The public route
 * `GET settings/public/footer` answers exactly those links, and the business details below, to the
 * buyer site.
 */
export const SOCIAL_NETWORKS = [
  'instagram',
  'facebook',
  'tiktok',
  'youtube',
  'x',
  'linkedin',
  'pinterest',
  'whatsapp',
  'telegram',
] as const;
export type SocialNetwork = (typeof SOCIAL_NETWORKS)[number];

/** The hosts each network's links may use (the host itself or any sub-domain of it). */
export const SOCIAL_HOSTS: Readonly<Record<SocialNetwork, readonly string[]>> = {
  instagram: ['instagram.com'],
  facebook: ['facebook.com', 'fb.com'],
  tiktok: ['tiktok.com'],
  youtube: ['youtube.com', 'youtu.be'],
  x: ['x.com', 'twitter.com'],
  linkedin: ['linkedin.com'],
  pinterest: ['pinterest.com', 'pinterest.com.au'],
  whatsapp: ['wa.me', 'whatsapp.com'],
  telegram: ['t.me', 'telegram.me'],
};

/** What an unset link is stored as (the value is never empty). */
export const SOCIAL_NONE = 'none';
/** The longest link kept (the settings value limit is 1000 characters). */
export const SOCIAL_URL_MAX = 300;

export const socialEnabledCode = (network: SocialNetwork): string => `social-${network}-enabled`;
export const socialUrlCode = (network: SocialNetwork): string => `social-${network}-url`;

/**
 * A link: `https://` plus the network's host in lower case, then nothing or a path, query or
 * fragment without white space or markup characters. A user name, a port or a look-alike host
 * (`instagram.com.evil.example`, `instagram.com@evil.example`) never matches.
 */
function socialUrlPattern(network: SocialNetwork): RegExp {
  const hosts = SOCIAL_HOSTS[network].map((host) => host.replaceAll('.', '\\.')).join('|');
  return new RegExp(
    `^(?=.{1,${SOCIAL_URL_MAX}}$)https://(?:[a-z0-9-]+\\.)*(?:${hosts})(?:[/?#][^\\s<>"'\\\\]*)?$`,
  );
}

export const COMPANY_ABN_CODE = 'company-abn';
/** The ABN as eleven digits; its check digits are verified (the ATO weighting rule). */
const ABN_VALUE = /^[0-9]{11}$/;
const ABN_WEIGHTS = [10, 1, 3, 5, 7, 9, 11, 13, 15, 17, 19];
export function isValidAbn(value: string): boolean {
  if (!ABN_VALUE.test(value)) return false;
  const digits = [...value].map(Number);
  digits[0] = digits[0]! - 1;
  const sum = digits.reduce((total, digit, index) => total + digit * ABN_WEIGHTS[index]!, 0);
  return sum % 89 === 0;
}
/** The scheme of the company's number, as a seller's identifier names its own. */
export const COMPANY_NUMBER_SCHEME = 'abn';
/** The eleven digits the way people write them: `51 824 753 556`. */
export const writtenAbn = (value: string): string =>
  value.replace(/^(\d{2})(\d{3})(\d{3})(\d{3})$/, '$1 $2 $3 $4');

/** Every code of the Social media page (the switches and the links), as it shows and saves them. */
export const SOCIAL_CODES: readonly string[] = Object.freeze(
  SOCIAL_NETWORKS.flatMap((network) => [socialEnabledCode(network), socialUrlCode(network)]),
);

/**
 * The company's business details (footer management phase 4, owner decision Q4 of 19 Dec 2026):
 * Settings › General › Business details is the one place the legal name, trading name, ABN and
 * address are kept. The footer's company line, the search engines' organisation data and the mail
 * footer read them from here; no other page edits them. Each is `none` until an admin enters it.
 * `company-abn` keeps its code (it was on the Social media page), so a stored ABN stays in force.
 */
export const BUSINESS_LEGAL_NAME_CODE = 'business-legal-name';
export const BUSINESS_TRADING_NAME_CODE = 'business-trading-name';
export const BUSINESS_STREET_CODE = 'business-address-street';
export const BUSINESS_CITY_CODE = 'business-address-city';
export const BUSINESS_STATE_CODE = 'business-address-state';
export const BUSINESS_POSTCODE_CODE = 'business-address-postcode';
export const BUSINESS_COUNTRY_CODE = 'business-address-country';

/** The longest value of each free-text field, in characters (as the SEO page allowed). */
export const BUSINESS_TEXT_MAX = Object.freeze({
  [BUSINESS_LEGAL_NAME_CODE]: 150,
  [BUSINESS_TRADING_NAME_CODE]: 100,
  [BUSINESS_STREET_CODE]: 100,
  [BUSINESS_CITY_CODE]: 60,
  [BUSINESS_STATE_CODE]: 30,
}) as Readonly<Record<string, number>>;

// Controls, invisible format characters (bidirectional marks, overrides and isolates: a visual
// spoof), line and paragraph separators, surrogates, private-use and unassigned code points,
// invisible letters that render as a blank (Hangul fillers, the braille blank, the combining
// grapheme joiner) and markup characters. U+200C (zero-width non-joiner) stays allowed: Persian
// needs it (Hassan, PR 1930 finding 2).
const FORBIDDEN_TEXT =
  /(?!\u200C)[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\p{Zl}\p{Zp}\u034F\u115F\u1160\u2800\u3164\uFFA0<>]/u;
/** More than two combining marks in a row ("Zalgo" text spilling over the footer). */
const STACKED_MARKS = /\p{M}{3,}/u;
const LATIN = /\p{Script=Latin}/u;
const CYRILLIC_OR_GREEK = /[\p{Script=Cyrillic}\p{Script=Greek}]/u;

/**
 * Plain text of 1 to `max` characters (code points): in NFC, trimmed (no white space at either
 * end), no double spaces, no character of {@link FORBIDDEN_TEXT}, at most two combining marks in a
 * row, and no word that mixes Latin with Cyrillic or Greek letters (a look-alike legal name,
 * Hassan finding 3). Any spelling of `none` is refused: the word itself stands for "not set".
 */
export function isPlainBusinessText(value: string, max: number): boolean {
  const count = Array.from(value).length;
  return (
    count >= 1 &&
    count <= max &&
    value.normalize('NFC') === value &&
    value.trim() === value &&
    value.toLowerCase() !== SOCIAL_NONE &&
    !/\s{2,}/u.test(value) &&
    !FORBIDDEN_TEXT.test(value) &&
    !STACKED_MARKS.test(value) &&
    !value.split(/\s+/u).some((word) => LATIN.test(word) && CYRILLIC_OR_GREEK.test(word))
  );
}

/** A postcode: 3 to 12 Latin letters, digits, spaces or hyphens (any Market's format). */
const POSTCODE_VALUE = /^(?=.{3,12}$)[A-Za-z0-9](?:[A-Za-z0-9 -]*[A-Za-z0-9])?$/;
/** A country as its ISO 3166-1 alpha-2 code in capitals, such as `AU`. */
const COUNTRY_VALUE = /^[A-Z]{2}$/;
const REGION_NAMES = new Intl.DisplayNames(['en'], { type: 'region', fallback: 'none' });
/**
 * Whether two capitals name a country or territory the platform's ICU data knows (Hassan finding
 * 4): `XX`, `ZZ` and other unassigned codes have no name and are refused.
 */
export function isKnownCountry(value: string): boolean {
  if (!COUNTRY_VALUE.test(value) || value === 'ZZ' || value === 'EU' || value === 'UN')
    return false;
  try {
    return REGION_NAMES.of(value) !== undefined;
  } catch {
    return false;
  }
}

/** Every code of the Business details page, in the page's order, as it shows and saves them. */
export const BUSINESS_CODES: readonly string[] = Object.freeze([
  BUSINESS_LEGAL_NAME_CODE,
  BUSINESS_TRADING_NAME_CODE,
  COMPANY_ABN_CODE,
  BUSINESS_STREET_CODE,
  BUSINESS_CITY_CODE,
  BUSINESS_STATE_CODE,
  BUSINESS_POSTCODE_CODE,
  BUSINESS_COUNTRY_CODE,
]);

/**
 * The codes whose value is free text (a link, the ABN, a business detail): audited as set or not
 * set, never as text (ADR-0009); the text itself is on the setting's history row.
 */
export const TEXT_VALUE_CODES: readonly string[] = Object.freeze([
  ...SOCIAL_NETWORKS.map(socialUrlCode),
  ...BUSINESS_CODES,
]);

const SOCIAL_DEFINITIONS: readonly SettingDefinition[] = SOCIAL_NETWORKS.flatMap(
  (network): SettingDefinition[] => [
    {
      code: socialEnabledCode(network),
      label: `Footer: show ${network}`,
      values: ['off', 'on'],
      defaultValue: 'off',
      safeValue: 'off',
    },
    {
      code: socialUrlCode(network),
      label: `Footer: ${network} link`,
      values: [SOCIAL_NONE],
      pattern: socialUrlPattern(network),
      defaultValue: SOCIAL_NONE,
      safeValue: SOCIAL_NONE,
    },
  ],
);

/** A Business details text field: `none`, or plain text of its own length. */
const businessText = (code: string, label: string): SettingDefinition => {
  const max = BUSINESS_TEXT_MAX[code]!;
  return {
    code,
    label,
    values: [SOCIAL_NONE],
    // A first, cheap bound; `valid` checks the characters and the length in code points.
    pattern: new RegExp(`^[^\\s][\\s\\S]{0,${max * 2 - 1}}$`, 'u'),
    valid: (value) => isPlainBusinessText(value, max),
    defaultValue: SOCIAL_NONE,
    safeValue: SOCIAL_NONE,
  };
};

const BUSINESS_DEFINITIONS: readonly SettingDefinition[] = [
  businessText(BUSINESS_LEGAL_NAME_CODE, 'Business details: legal name'),
  businessText(BUSINESS_TRADING_NAME_CODE, 'Business details: trading name'),
  {
    code: COMPANY_ABN_CODE,
    label: 'Business details: ABN',
    values: [SOCIAL_NONE],
    pattern: ABN_VALUE,
    valid: isValidAbn,
    defaultValue: SOCIAL_NONE,
    safeValue: SOCIAL_NONE,
  },
  businessText(BUSINESS_STREET_CODE, 'Business details: street address'),
  businessText(BUSINESS_CITY_CODE, 'Business details: suburb or city'),
  businessText(BUSINESS_STATE_CODE, 'Business details: state'),
  {
    code: BUSINESS_POSTCODE_CODE,
    label: 'Business details: postcode',
    values: [SOCIAL_NONE],
    pattern: POSTCODE_VALUE,
    valid: (value) => value.toLowerCase() !== SOCIAL_NONE,
    defaultValue: SOCIAL_NONE,
    safeValue: SOCIAL_NONE,
  },
  {
    code: BUSINESS_COUNTRY_CODE,
    label: 'Business details: country',
    values: [SOCIAL_NONE],
    pattern: COUNTRY_VALUE,
    valid: isKnownCountry,
    defaultValue: SOCIAL_NONE,
    safeValue: SOCIAL_NONE,
  },
];

/**
 * The Agents (marketers) module settings (ADR-0045 decision 9, data design `agents.md` section 6;
 * owner request of 13 Dec 2026 10:32Z): the module switch, the two payout switches, the rates, the
 * join code lifetimes, the referral backdate, the statement and payout days and the conversation
 * write limit, on one page (Settings › Marketing › Agents). `agents` reads them through the
 * settings facade; an unreadable store answers every safe value (module off, payouts off). The
 * bounds here are the hard bounds an admin can never exceed (code, not Market config, so a
 * release is needed to widen one). Every change is protected and spends a fresh two-step code.
 */
export const AGENTS_ENABLED_CODE = 'agents-enabled';
export const AGENTS_PAYOUT_AUTOMATIC_CODE = 'agents-payout-automatic';
export const AGENTS_PAYOUT_MANUAL_CODE = 'agents-payout-manual';
/** Basis points (1000 = 10 %) given to a new agent when its join code carries no rate. */
export const AGENTS_DEFAULT_RATE_CODE = 'agents-default-rate-bps';
/** The highest rate, in basis points, an admin may give one agent (still capped per line, Q1). */
export const AGENTS_MAX_RATE_CODE = 'agents-max-rate-bps';
/** Default and longest lifetime of a join code, in hours. */
export const AGENTS_CODE_TTL_CODE = 'agents-code-ttl-hours';
export const AGENTS_CODE_MAX_TTL_CODE = 'agents-code-max-ttl-hours';
/** How many days before now a referral may start. */
export const AGENTS_REFERRAL_BACKDATE_CODE = 'agents-referral-backdate-days';
/** Day of the month (Market zone) on which the previous month closes. */
export const AGENTS_STATEMENT_CLOSE_DAY_CODE = 'agents-statement-close-day';
/**
 * Below this total (minor units of the statement's currency, applied per currency) a month rolls
 * into the next one.
 */
export const AGENTS_STATEMENT_MIN_AMOUNT_CODE = 'agents-statement-min-amount';
/** Months a negative balance may carry forward before admins are alerted. */
export const AGENTS_NEGATIVE_ALERT_MONTHS_CODE = 'agents-negative-balance-alert-months';
/** Day of the month approved statements are paid (after seller payouts). */
export const AGENTS_PAYOUT_DAY_CODE = 'agents-payout-day';
/** Messages one account may send in the agent conversation per hour. */
export const AGENTS_CONVERSATION_WRITES_CODE = 'agents-conversation-writes-per-hour';
export const AGENTS_ON_OFF_VALUES = ['off', 'on'] as const;

/** Every code of the Agents settings page, in page order. */
export const AGENTS_CODES: readonly string[] = Object.freeze([
  AGENTS_ENABLED_CODE,
  AGENTS_PAYOUT_AUTOMATIC_CODE,
  AGENTS_PAYOUT_MANUAL_CODE,
  AGENTS_DEFAULT_RATE_CODE,
  AGENTS_MAX_RATE_CODE,
  AGENTS_CODE_TTL_CODE,
  AGENTS_CODE_MAX_TTL_CODE,
  AGENTS_REFERRAL_BACKDATE_CODE,
  AGENTS_STATEMENT_CLOSE_DAY_CODE,
  AGENTS_STATEMENT_MIN_AMOUNT_CODE,
  AGENTS_NEGATIVE_ALERT_MONTHS_CODE,
  AGENTS_PAYOUT_DAY_CODE,
  AGENTS_CONVERSATION_WRITES_CODE,
]);

const AGENTS_DEFINITIONS: readonly SettingDefinition[] = [
  {
    code: AGENTS_ENABLED_CODE,
    label: 'Agents module',
    values: AGENTS_ON_OFF_VALUES,
    // Off by default (owner, 13 Dec 2026): no codes, no joins, no new lines, portal closed.
    defaultValue: 'off',
    safeValue: 'off',
  },
  {
    code: AGENTS_PAYOUT_AUTOMATIC_CODE,
    label: 'Agents: automatic payout by Stripe transfer',
    values: AGENTS_ON_OFF_VALUES,
    // Off until the tax adviser answers (owner decision Q3).
    defaultValue: 'off',
    safeValue: 'off',
  },
  {
    code: AGENTS_PAYOUT_MANUAL_CODE,
    label: 'Agents: manual mark-paid fallback',
    values: AGENTS_ON_OFF_VALUES,
    defaultValue: 'off',
    safeValue: 'off',
  },
  {
    code: AGENTS_DEFAULT_RATE_CODE,
    label: 'Agents: default rate for new agents (basis points)',
    values: [],
    integer: { min: 0, max: 10000 },
    defaultValue: '1000',
    safeValue: '0',
  },
  {
    code: AGENTS_MAX_RATE_CODE,
    label: 'Agents: highest rate for one agent (basis points)',
    values: [],
    integer: { min: 0, max: 10000 },
    defaultValue: '3000',
    safeValue: '0',
  },
  {
    code: AGENTS_CODE_TTL_CODE,
    label: 'Agents: join code lifetime (hours)',
    values: [],
    integer: { min: 1, max: 168 },
    defaultValue: '72',
    safeValue: '24',
  },
  {
    code: AGENTS_CODE_MAX_TTL_CODE,
    label: 'Agents: longest join code lifetime (hours)',
    values: [],
    integer: { min: 1, max: 168 },
    defaultValue: '168',
    safeValue: '24',
  },
  {
    code: AGENTS_REFERRAL_BACKDATE_CODE,
    label: 'Agents: days a referral may be backdated',
    values: [],
    integer: { min: 0, max: 90 },
    defaultValue: '30',
    safeValue: '0',
  },
  {
    code: AGENTS_STATEMENT_CLOSE_DAY_CODE,
    label: 'Agents: statement closing day of the month',
    values: [],
    integer: { min: 1, max: 28 },
    defaultValue: '1',
    safeValue: '1',
  },
  {
    code: AGENTS_STATEMENT_MIN_AMOUNT_CODE,
    label: 'Agents: lowest statement total to pay (minor units)',
    values: [],
    integer: { min: 0, max: 100000 },
    defaultValue: '2000',
    safeValue: '100000',
  },
  {
    code: AGENTS_NEGATIVE_ALERT_MONTHS_CODE,
    label: 'Agents: months of negative balance before an alert',
    values: [],
    integer: { min: 1, max: 12 },
    defaultValue: '3',
    safeValue: '1',
  },
  {
    code: AGENTS_PAYOUT_DAY_CODE,
    label: 'Agents: payout day of the month',
    values: [],
    integer: { min: 1, max: 28 },
    defaultValue: '10',
    safeValue: '28',
  },
  {
    code: AGENTS_CONVERSATION_WRITES_CODE,
    label: 'Agents: conversation messages per account per hour',
    values: [],
    integer: { min: 1, max: 300 },
    defaultValue: '30',
    safeValue: '10',
  },
];

/**
 * The buyer site's product listings (lazy load phase 1, design 16 Dec 2026): how the category,
 * search, brand, store and offers pages bring more products, one setting for every device.
 * `numbered` is numbered pages (today on desktop), `load-more` a button, `auto` loading on scroll
 * with the button after `storefront-listing-auto-loads` loads (0: never a button). The first batch
 * is always in the server HTML, so the numbered links stay for crawlers. The public route
 * `GET settings/public/storefront-listing` answers these four numbers and the style to the site.
 */
export const STOREFRONT_LISTING_STYLE_VALUES = ['numbered', 'load-more', 'auto'] as const;
export type StorefrontListingStyle = (typeof STOREFRONT_LISTING_STYLE_VALUES)[number];
export const STOREFRONT_LISTING_STYLE_CODE = 'storefront-listing-style';
export const STOREFRONT_LISTING_PAGE_SIZE_CODE = 'storefront-listing-page-size';
export const STOREFRONT_LISTING_AUTO_LOADS_CODE = 'storefront-listing-auto-loads';
export const STOREFRONT_LISTING_MAX_PRODUCTS_CODE = 'storefront-listing-max-products';

/** Every code of the Product listings tab, in page order. */
export const STOREFRONT_LISTING_CODES: readonly string[] = Object.freeze([
  STOREFRONT_LISTING_STYLE_CODE,
  STOREFRONT_LISTING_PAGE_SIZE_CODE,
  STOREFRONT_LISTING_AUTO_LOADS_CODE,
  STOREFRONT_LISTING_MAX_PRODUCTS_CODE,
]);

const STOREFRONT_LISTING_DEFINITIONS: readonly SettingDefinition[] = [
  {
    code: STOREFRONT_LISTING_STYLE_CODE,
    label: 'Storefront listing loading style',
    values: STOREFRONT_LISTING_STYLE_VALUES,
    defaultValue: 'auto',
    // An unreadable store keeps the numbered pages every crawler and browser already handles.
    safeValue: 'numbered',
  },
  {
    code: STOREFRONT_LISTING_PAGE_SIZE_CODE,
    label: 'Storefront listing products per load',
    values: [],
    // 12 to 60 in steps of 12, so rows of 2, 3, 4 and 6 columns are always full.
    integer: { min: 12, max: 60, multipleOf: 12 },
    defaultValue: '24',
    safeValue: '24',
  },
  {
    code: STOREFRONT_LISTING_AUTO_LOADS_CODE,
    label: 'Storefront listing automatic loads before the button (0 = never)',
    values: [],
    integer: { min: 0, max: 10 },
    defaultValue: '3',
    safeValue: '3',
  },
  {
    code: STOREFRONT_LISTING_MAX_PRODUCTS_CODE,
    label: 'Storefront listing maximum products on one page',
    values: [],
    integer: { min: 96, max: 480, multipleOf: 12 },
    defaultValue: '240',
    safeValue: '240',
  },
];

/**
 * Whether people can create a seller account themselves in the Market (seller sign-up journey PR
 * 0.4). Off by default and whenever the store cannot be read. A Market without a row uses its own
 * Market config value (`identity.sellerSignUp.open`). `identity` asks it through the platform port
 * `SELLER_SIGN_UP_SWITCH`; it stops new accounts only, never a seller who has one.
 */
export const SELLER_SIGN_UP_CODE = 'seller-sign-up';
export const SELLER_SIGN_UP_VALUES = ['off', 'on'] as const;

/**
 * Within how many business days a seller's application is answered (ADR-0071 decision 5). A Market
 * without a row uses its own config value (`sellers.reviewAnswer.days`). `sellers` reads it when an
 * application is submitted; an application that waits already keeps its own time.
 */
export const SELLER_ANSWER_DAYS_CODE = 'seller-application-answer-days';
/**
 * Whether the Market asks its business register about a seller's business number (Connections PR 2).
 * A Market without a row uses its own config value (`sellers.registerLookup.enabled`, off when
 * absent). It has no effect without the register's key; off, a reviewer checks by hand. `sellers`
 * reads it through the platform's `LiveBusinessRegisterSwitch`.
 */
export const SELLER_REGISTER_LOOKUP_CODE = 'seller-register-lookup';
/**
 * Whether sellers who left their application unfinished are reminded by mail (seller sign-up journey PR
 * 4.1). Off everywhere until an admin turns it on. `sellers`' hourly job reads it.
 */
export const SELLER_REMINDERS_CODE = 'seller-application-reminders';
/**
 * Whether a courier takes new orders (Settings › Delivery fleets, Connections PR 6b), one switch each. A
 * Market without a row uses the `enabled` of its own config. It has no effect without the courier's
 * keys. `shipping` reads it through the platform's `LiveCourierSwitches`.
 */
const COURIER_SWITCHES = {
  'courier-mondapac-drive': 'Mondapac Drive takes new orders',
  'courier-uber-direct': 'Uber Direct takes new orders',
  'courier-zoom2u': 'Zoom2u takes new orders',
  'courier-doordash-drive': 'DoorDash Drive takes new orders',
  'courier-auspost': 'Australia Post takes new orders',
} as const;
export const courierSwitchCode = (courier: string): string => `courier-${courier}`;
export const COURIER_SWITCH_CODES: readonly string[] = Object.freeze(Object.keys(COURIER_SWITCHES));
/**
 * Whether the Market's email goes out through Amazon SES (Connections PR 9). Off: it goes the way it
 * went before there was a switch. `platform/mail` reads it through `LiveMailSendingSwitch`.
 */
export const MAIL_SENDING_CODE = 'mail-sending-ses';
/** The Seller sign-up page (Settings › Sellers). */
export const SELLER_SIGN_UP_CODES: readonly string[] = [
  SELLER_SIGN_UP_CODE,
  SELLER_ANSWER_DAYS_CODE,
  SELLER_REGISTER_LOOKUP_CODE,
  SELLER_REMINDERS_CODE,
];

/**
 * The Tax settings page (ADR-0073 decision 6.2; tax section PR 1.1). Dated facts of tax (rates, GST
 * statuses, adviser answers) are never here.
 *
 * The threshold and percentage of the sellers' warning left this page with PR 4.2: they are the law and
 * tax rule `seller-registration-warning` (ADR-0076). Nothing ever read their rows.
 */
/** The period a tax report opens on. */
export const TAX_REPORT_PERIOD_CODE = 'tax-report-period';
export const TAX_REPORT_PERIOD_VALUES = ['month', 'quarter'] as const;
export type TaxReportPeriod = (typeof TAX_REPORT_PERIOD_VALUES)[number];
export const TAX_PAGE_CODES: readonly string[] = Object.freeze([TAX_REPORT_PERIOD_CODE]);

/**
 * The tax controls (decision 10): changed only through a stored proposal, a reason and a two-step
 * code for that proposal. `tax-difference-days`: how long a seller has to settle a difference with
 * the register; a deadline that is stored never moves with it. `tax-second-admin`: whether the admin
 * who proposes a sensitive tax change may also approve it; unreadable counts as on.
 */
export const TAX_DIFFERENCE_DAYS_CODE = 'tax-difference-days';
export const TAX_DIFFERENCE_DAYS_MAX = 30;
export const TAX_SECOND_ADMIN_CODE = 'tax-second-admin';
export const TAX_CONTROL_CODES: readonly string[] = Object.freeze([
  TAX_DIFFERENCE_DAYS_CODE,
  TAX_SECOND_ADMIN_CODE,
]);

const TAX_DEFINITIONS: readonly SettingDefinition[] = [
  {
    code: TAX_REPORT_PERIOD_CODE,
    label: 'Tax: report period',
    values: TAX_REPORT_PERIOD_VALUES,
    defaultValue: 'quarter',
    safeValue: 'quarter',
  },
  {
    code: TAX_DIFFERENCE_DAYS_CODE,
    label: 'Tax: days to settle a difference with the register',
    values: [],
    integer: { min: 0, max: TAX_DIFFERENCE_DAYS_MAX },
    defaultValue: '14',
    safeValue: '0',
  },
  {
    code: TAX_SECOND_ADMIN_CODE,
    label: 'Tax: second admin required',
    values: ['off', 'on'],
    defaultValue: 'off',
    safeValue: 'on',
  },
];

/**
 * The Orders › Order alerts page (panel sound phase 1): how the seller panel rings for an order that
 * waits for its seller. The tone, the volume and "repeat" are what a shop starts with and may change
 * for itself; the timing, "outside business hours" and "sellers may turn it off" are the Market's
 * alone. An unreadable store rings as at launch: a missed order costs more than an unwanted ring.
 */
export const ALERT_TONE_VALUES = ['rising', 'bell', 'phone'] as const;
export type AlertTone = (typeof ALERT_TONE_VALUES)[number];
export const ALERT_VOLUME_VALUES = ['normal', 'loud', 'maximum'] as const;
export type AlertVolume = (typeof ALERT_VOLUME_VALUES)[number];
export const ORDER_ALERTS_TONE_CODE = 'order-alerts-tone';
export const ORDER_ALERTS_VOLUME_CODE = 'order-alerts-volume';
/** Rings until the order is accepted or rejected; off: once per order, and once near the deadline. */
export const ORDER_ALERTS_REPEAT_CODE = 'order-alerts-repeat';
/** Seconds between two rings in the first two minutes of a new order, and after them. */
export const ORDER_ALERTS_FIRST_SECONDS_CODE = 'order-alerts-first-seconds';
export const ORDER_ALERTS_LATER_SECONDS_CODE = 'order-alerts-later-seconds';
/** How long the "Silence" button of the seller panel keeps quiet. */
export const ORDER_ALERTS_SILENCE_MINUTES_CODE = 'order-alerts-silence-minutes';
/** Whether a scheduled or pickup order goes on ringing outside the shop's business hours. */
export const ORDER_ALERTS_OUTSIDE_HOURS_CODE = 'order-alerts-outside-hours';
export const ORDER_ALERTS_SELLER_OFF_CODE = 'order-alerts-seller-off';
/** Whether shops may open the Counter screen, the full-screen order page for a shop's tablet. */
export const ORDER_ALERTS_COUNTER_SCREEN_CODE = 'order-alerts-counter-screen';
/** Whether a shop's team may be told of an order on their phones (Web Push); off: nothing is sent. */
export const ORDER_ALERTS_PHONE_CODE = 'order-alerts-phone-notifications';

/** Every code of the Order alerts page, in its order. */
export const ORDER_ALERTS_CODES: readonly string[] = Object.freeze([
  ORDER_ALERTS_TONE_CODE,
  ORDER_ALERTS_VOLUME_CODE,
  ORDER_ALERTS_REPEAT_CODE,
  ORDER_ALERTS_FIRST_SECONDS_CODE,
  ORDER_ALERTS_LATER_SECONDS_CODE,
  ORDER_ALERTS_SILENCE_MINUTES_CODE,
  ORDER_ALERTS_OUTSIDE_HOURS_CODE,
  ORDER_ALERTS_SELLER_OFF_CODE,
  ORDER_ALERTS_COUNTER_SCREEN_CODE,
  ORDER_ALERTS_PHONE_CODE,
]);

const ORDER_ALERTS_DEFINITIONS: readonly SettingDefinition[] = [
  {
    code: ORDER_ALERTS_TONE_CODE,
    label: 'Order alerts sound',
    values: ALERT_TONE_VALUES,
    defaultValue: 'rising',
    safeValue: 'rising',
  },
  {
    code: ORDER_ALERTS_VOLUME_CODE,
    label: 'Order alerts volume',
    values: ALERT_VOLUME_VALUES,
    defaultValue: 'maximum',
    safeValue: 'maximum',
  },
  {
    code: ORDER_ALERTS_REPEAT_CODE,
    label: 'Order alerts keep ringing until the order is answered',
    values: ['on', 'off'],
    defaultValue: 'on',
    safeValue: 'on',
  },
  {
    code: ORDER_ALERTS_FIRST_SECONDS_CODE,
    label: 'Order alerts seconds between rings in the first two minutes',
    values: [],
    integer: { min: 5, max: 30 },
    defaultValue: '10',
    safeValue: '10',
  },
  {
    code: ORDER_ALERTS_LATER_SECONDS_CODE,
    label: 'Order alerts seconds between rings after the first two minutes',
    values: [],
    integer: { min: 5, max: 30 },
    defaultValue: '30',
    safeValue: '30',
  },
  {
    code: ORDER_ALERTS_SILENCE_MINUTES_CODE,
    label: 'Order alerts minutes of the Silence button',
    values: [],
    integer: { min: 1, max: 15 },
    defaultValue: '5',
    safeValue: '5',
  },
  {
    code: ORDER_ALERTS_OUTSIDE_HOURS_CODE,
    label: 'Order alerts repeat outside business hours',
    values: ['on', 'off'],
    defaultValue: 'off',
    safeValue: 'off',
  },
  {
    code: ORDER_ALERTS_SELLER_OFF_CODE,
    label: 'Order alerts can be turned off by sellers',
    values: ['on', 'off'],
    defaultValue: 'on',
    safeValue: 'on',
  },
  {
    code: ORDER_ALERTS_COUNTER_SCREEN_CODE,
    label: 'Order alerts Counter screen is open to sellers',
    values: ['on', 'off'],
    defaultValue: 'on',
    safeValue: 'on',
  },
  {
    // Off at launch: an admin turns it on once a failed delivery raises an alert (web-push.md).
    code: ORDER_ALERTS_PHONE_CODE,
    label: 'Order alerts phone notifications',
    values: ['on', 'off'],
    defaultValue: 'off',
    safeValue: 'off',
  },
];

/**
 * The Orders › Admin alerts page (panel sound phase 1): which admin notices are urgent (they ring in
 * every admin's panel until seen) and how many times they ring, a minute apart. A stored list is
 * notice kinds in this order, comma-separated, or `none`: without their `admin.` prefix, so that all
 * of them fit the store's 1000 characters. The overdue system request notices of every area are one
 * choice. `notifications` owns the kinds: a test holds the two lists together.
 */
export const ADMIN_ALERTS_URGENT_CODE = 'admin-alerts-urgent';
export const ADMIN_ALERTS_RINGS_CODE = 'admin-alerts-rings';
export const ADMIN_ALERTS_NONE = 'none';
export const ADMIN_ALERT_KINDS = [
  'seller-refund-limit-reached',
  'assistant-spend-cap-reached',
  'ai-in-house-rolled-back',
  'language-turned-off',
  'page-schedule-alert',
  'push-delivery-failing',
  'wallet-books-mismatch',
  'cancels-held',
  'payout-account-reported',
  'order-credit-stuck',
  'email-code-cap',
  'system-request-overdue',
  'offer-queue-backlog',
  'price-hold-opened',
  'delivery-fallback-over-cap',
  'seller-review-alert',
  'review-reported',
  'review-held',
  'seller-file-submitted',
  'seller-certificate-submitted',
  'product-revision-submitted',
  'platform-import-finished',
  'slider-alert',
  'campaign-budget-alert',
  'mail-text-changed',
  'commission-change',
  'seller-setting-change',
  'seller-rate-change',
  'law-rule-risk',
  'wallet-limit-changed',
  'connection-changed',
  'mail-delivery-problem',
] as const;
export type AdminAlertKind = (typeof ADMIN_ALERT_KINDS)[number];

/** The kinds a stored list names; null when it is not such a list, in order and without repeats. */
export function adminAlertKindsOf(value: string): readonly AdminAlertKind[] | null {
  if (value === ADMIN_ALERTS_NONE) return [];
  const wanted = new Set(value.split(','));
  const kinds = ADMIN_ALERT_KINDS.filter((kind) => wanted.has(kind));
  return kinds.length > 0 && kinds.join(',') === value ? kinds : null;
}

export const ADMIN_ALERTS_CODES: readonly string[] = Object.freeze([
  ADMIN_ALERTS_URGENT_CODE,
  ADMIN_ALERTS_RINGS_CODE,
]);

/** Urgent at launch: something stopped or passed a limit and waits for an admin. */
const URGENT_AT_LAUNCH = ADMIN_ALERT_KINDS.slice(0, 12).join(',');

const ADMIN_ALERTS_DEFINITIONS: readonly SettingDefinition[] = [
  {
    code: ADMIN_ALERTS_URGENT_CODE,
    label: 'Admin alerts that are urgent',
    values: [ADMIN_ALERTS_NONE],
    pattern: /^[a-z][a-z,-]+$/,
    valid: (value) => adminAlertKindsOf(value) !== null,
    defaultValue: URGENT_AT_LAUNCH,
    safeValue: URGENT_AT_LAUNCH,
  },
  {
    code: ADMIN_ALERTS_RINGS_CODE,
    label: 'Admin alerts rings of an urgent alert',
    values: [],
    integer: { min: 1, max: 5 },
    defaultValue: '3',
    safeValue: '3',
  },
];

/**
 * The Catalogue › Allergen data entry page (diet and allergen plan, DA1; owner decision of 18 Dec
 * 2026): how sellers fill a food product's diet and allergen data, the thresholds of the labels
 * computed from the nutrition panel, and when the buyer site offers a "free from" filter. Manual
 * entry is always possible and has no switch. `catalog` reads these through the settings facade.
 *
 * - `food-entry-label-photo`: AI reads the pack label photo and prefills the form, each value kept
 *   only once the seller confirms it. It works only while the platform AI is on and its capability
 *   switch (`ai-capability-catalog-label-read`, DA2) is on; otherwise sellers enter by hand.
 * - `food-entry-barcode`: prefill from the GTIN in an open product database. It cannot be switched
 *   on until the database's licence is cleared ({@link FOOD_ENTRY_BARCODE_CLEARED}).
 * - The three thresholds are per 100 g or 100 mL, whole grams (sugars, carbohydrate) and
 *   milligrams (sodium). The defaults are starting values that each Market checks against its own
 *   food code before release; a safe value of 0 lets no product read "low" on a guess.
 * - `food-free-from-coverage-percent`: the share of a category's products with a complete allergen
 *   statement before the category offers a "free from" filter (decision P4: 50 %).
 * - `food-buyer-display` (owner request of 19 Dec 2026): whether the buyer site shows diet and
 *   allergen data at all (product page, filters, cart warning) and offers the Food preferences page.
 *   Off by default and on an unreadable store, so nothing shows before the Market is ready.
 */
export const FOOD_BUYER_DISPLAY_CODE = 'food-buyer-display';
export const FOOD_ENTRY_LABEL_PHOTO_CODE = 'food-entry-label-photo';
export const FOOD_ENTRY_BARCODE_CODE = 'food-entry-barcode';
export const FOOD_LOW_SUGAR_MAX_CODE = 'food-low-sugar-max-g';
export const FOOD_LOW_SALT_MAX_CODE = 'food-low-salt-max-mg';
export const FOOD_LOW_CARB_MAX_CODE = 'food-low-carb-max-g';
export const FOOD_FREE_FROM_COVERAGE_CODE = 'food-free-from-coverage-percent';
export const FOOD_ENTRY_ON_OFF_VALUES = ['off', 'on'] as const;

/**
 * Whether the barcode lookup's data licence is cleared (security and legal review). While false, a
 * change that switches `food-entry-barcode` on is refused; clearing it is a reviewed code change.
 */
export const FOOD_ENTRY_BARCODE_CLEARED = false;

/** The two entry methods that can be switched (manual entry has no switch). */
export const FOOD_ENTRY_METHOD_CODES: readonly string[] = Object.freeze([
  FOOD_ENTRY_LABEL_PHOTO_CODE,
  FOOD_ENTRY_BARCODE_CODE,
]);

/**
 * The buyer site's food warning texts (owner decision of 20 Dec 2026, DA4): an admin may replace
 * the English text of each line the product page's match line and the cart's allergy warning show.
 * Each is `none` (the site's own text) or plain text of up to {@link FOOD_TEXT_MAX} characters.
 * A text that names allergens or a count must keep its placeholder (`{names}`, `{count}`), and no
 * other brace is allowed: the buyer site puts the names in, nothing else is read as a template.
 * Other languages come from the Translations page; these replace the Market's default language.
 */
export const FOOD_TEXT_MAX = 200;
export const FOOD_TEXTS = Object.freeze({
  match: '{names}',
  'clash-allergy-contains': '{names}',
  'clash-allergy-may-contain': '{names}',
  'clash-preference-contains': '{names}',
  'not-recorded': null,
  checking: null,
  unconfirmed: null,
  unknown: null,
  'cart-count': '{count}',
  'cart-footer': null,
  'cart-unknown': null,
  'cart-line-unknown': null,
} as const satisfies Readonly<Record<string, '{names}' | '{count}' | null>>);
export type FoodTextKey = keyof typeof FOOD_TEXTS;
export const FOOD_TEXT_KEYS = Object.freeze(Object.keys(FOOD_TEXTS) as FoodTextKey[]);
export const foodTextCode = (key: FoodTextKey): string => `food-text-${key}`;
/** The buyer text codes: free text, audited as set or not set like {@link TEXT_VALUE_CODES}. */
export const FOOD_TEXT_CODES: readonly string[] = Object.freeze(FOOD_TEXT_KEYS.map(foodTextCode));

/** Plain text that keeps its placeholder once and has no other brace. */
export function isFoodText(value: string, placeholder: '{names}' | '{count}' | null): boolean {
  if (!isPlainBusinessText(value, FOOD_TEXT_MAX)) return false;
  const rest = placeholder === null ? value : value.split(placeholder).join('');
  if (/[{}]/u.test(rest)) return false;
  return placeholder === null || value.split(placeholder).length === 2;
}

const FOOD_TEXT_LABELS: Readonly<Record<FoodTextKey, string>> = {
  match: 'Buyer text: matches food preferences',
  'clash-allergy-contains': 'Buyer text: contains an allergy',
  'clash-allergy-may-contain': 'Buyer text: may contain an allergy',
  'clash-preference-contains': 'Buyer text: contains an avoided allergen',
  'not-recorded': 'Buyer text: allergens not recorded',
  checking: 'Buyer text: details being checked',
  unconfirmed: 'Buyer text: cannot confirm',
  unknown: 'Buyer text: cannot check now',
  'cart-count': 'Buyer text: cart items that do not suit',
  'cart-footer': 'Buyer text: cart warning footer',
  'cart-unknown': 'Buyer text: cart cannot be checked',
  'cart-line-unknown': 'Buyer text: cart line cannot be checked',
};

/** Every code of the Allergen data entry page, in page order. */
export const FOOD_DATA_CODES: readonly string[] = Object.freeze([
  FOOD_BUYER_DISPLAY_CODE,
  ...FOOD_ENTRY_METHOD_CODES,
  FOOD_LOW_SUGAR_MAX_CODE,
  FOOD_LOW_SALT_MAX_CODE,
  FOOD_LOW_CARB_MAX_CODE,
  FOOD_FREE_FROM_COVERAGE_CODE,
  ...FOOD_TEXT_CODES,
]);

/**
 * Which sign-in providers the buyer site offers (john, 25 Dec 2026; Settings › Storefront › Buyer
 * sign-in): one switch per provider. The email ways (one-time code, password) have no switch, so
 * no buyer is ever locked out: an account opened with a provider signs in with a code sent to its
 * email when that provider is switched off. `identity` reads these through the settings facade and
 * refuses a provider that is off, whatever the site shows. A switch that is on shows nothing until
 * the server also holds the provider's keys and the Market its redirect URI.
 *
 * Google is on by default (as before this setting), Facebook off (john, 25 Dec 2026). Every provider is off when the store cannot
 * be read.
 */
export const SIGN_IN_GOOGLE_CODE = 'buyer-sign-in-google';
export const SIGN_IN_FACEBOOK_CODE = 'buyer-sign-in-facebook';
export const SIGN_IN_METHOD_VALUES = ['off', 'on'] as const;
/** The switch of each provider, in page order. */
export const SIGN_IN_METHOD_SWITCHES = Object.freeze({
  google: SIGN_IN_GOOGLE_CODE,
  facebook: SIGN_IN_FACEBOOK_CODE,
});
export type SwitchedSignInMethod = keyof typeof SIGN_IN_METHOD_SWITCHES;
export const SIGN_IN_METHOD_CODES: readonly string[] = Object.freeze(
  Object.values(SIGN_IN_METHOD_SWITCHES),
);

const SIGN_IN_METHOD_DEFINITIONS: readonly SettingDefinition[] = [
  {
    code: SIGN_IN_GOOGLE_CODE,
    label: 'Buyer sign-in: Google',
    values: SIGN_IN_METHOD_VALUES,
    defaultValue: 'on',
    safeValue: 'off',
  },
  {
    code: SIGN_IN_FACEBOOK_CODE,
    label: 'Buyer sign-in: Facebook',
    values: SIGN_IN_METHOD_VALUES,
    defaultValue: 'off',
    safeValue: 'off',
  },
];

const FOOD_DATA_DEFINITIONS: readonly SettingDefinition[] = [
  {
    code: FOOD_BUYER_DISPLAY_CODE,
    label: 'Buyer site: show diet and allergen data and Food preferences',
    values: FOOD_ENTRY_ON_OFF_VALUES,
    defaultValue: 'off',
    safeValue: 'off',
  },
  {
    code: FOOD_ENTRY_LABEL_PHOTO_CODE,
    label: 'Allergen data entry: read from label photo, seller confirms',
    values: FOOD_ENTRY_ON_OFF_VALUES,
    defaultValue: 'off',
    safeValue: 'off',
  },
  {
    code: FOOD_ENTRY_BARCODE_CODE,
    label: 'Allergen data entry: barcode lookup, seller confirms',
    values: FOOD_ENTRY_ON_OFF_VALUES,
    defaultValue: 'off',
    safeValue: 'off',
  },
  {
    code: FOOD_LOW_SUGAR_MAX_CODE,
    label: 'Low sugar: most sugars per 100 g or 100 mL (g)',
    values: [],
    integer: { min: 0, max: 50 },
    defaultValue: '5',
    safeValue: '0',
  },
  {
    code: FOOD_LOW_SALT_MAX_CODE,
    label: 'Low salt: most sodium per 100 g or 100 mL (mg)',
    values: [],
    integer: { min: 0, max: 2000 },
    defaultValue: '120',
    safeValue: '0',
  },
  {
    code: FOOD_LOW_CARB_MAX_CODE,
    label: 'Low carb: most carbohydrate per 100 g or 100 mL (g)',
    values: [],
    integer: { min: 0, max: 50 },
    defaultValue: '5',
    safeValue: '0',
  },
  {
    code: FOOD_FREE_FROM_COVERAGE_CODE,
    label: 'Free from filter: products with a complete allergen statement (%)',
    values: [],
    integer: { min: 1, max: 100 },
    defaultValue: '50',
    // An unreadable store shows the filter only where every product has a complete statement.
    safeValue: '100',
  },
  ...FOOD_TEXT_KEYS.map((key): SettingDefinition => ({
    code: foodTextCode(key),
    label: FOOD_TEXT_LABELS[key],
    values: [SOCIAL_NONE],
    // A first, cheap bound; `valid` checks the characters, the length and the placeholder.
    pattern: new RegExp(`^[^\\s][\\s\\S]{0,${FOOD_TEXT_MAX * 2 - 1}}$`, 'u'),
    valid: (value) => isFoodText(value, FOOD_TEXTS[key]),
    defaultValue: SOCIAL_NONE,
    // An unreadable store shows the site's own texts.
    safeValue: SOCIAL_NONE,
  })),
];

export const SETTING_DEFINITIONS: readonly SettingDefinition[] = Object.freeze([
  {
    code: LIST_PAGING_CODE,
    label: 'List paging',
    values: LIST_PAGING_VALUES,
    defaultValue: 'pages',
    safeValue: 'prev-next',
  },
  {
    code: CART_MODE_CODE,
    label: 'Cart mode',
    values: CART_MODE_VALUES,
    defaultValue: 'multi-store',
    // An unreadable store keeps today's behaviour; the cart's own read decides what to enforce.
    safeValue: 'multi-store',
  },
  {
    code: AI_DESCRIPTION_WRITER_CODE,
    label: 'AI description writer',
    values: AI_DESCRIPTION_WRITER_VALUES,
    defaultValue: 'off',
    safeValue: 'off',
  },
  {
    code: OFFER_REVIEW_EMERGENCY_STOP_CODE,
    label: 'Offer review emergency stop',
    values: OFFER_REVIEW_EMERGENCY_STOP_VALUES,
    defaultValue: 'off',
    // A failed read of the policy already answers mode `all` (every Offer waits), so the safe
    // value stays `off`: an unreadable row must not raise a stop banner nobody switched on.
    safeValue: 'off',
  },
  {
    code: OFFER_REVIEW_MODE_CODE,
    label: 'Offer review mode',
    values: OFFER_REVIEW_MODE_VALUES,
    defaultValue: 'risk-based',
    // Every Offer waits for an admin, as before the risk rules.
    safeValue: 'all',
  },
  {
    code: OFFER_REVIEW_PROBATION_CODE,
    label: 'New seller offers reviewed',
    values: [],
    integer: { min: 0, max: 100 },
    defaultValue: '10',
    safeValue: '100',
  },
  {
    code: OFFER_REVIEW_REFERENCE_SELLERS_CODE,
    label: 'Sellers needed for a reference price',
    values: [],
    integer: { min: 2, max: 20 },
    defaultValue: '3',
    // More Offers are checked after they go live.
    safeValue: '20',
  },
  {
    code: OFFER_REVIEW_PRICE_BAND_CODE,
    label: 'Price band around the reference (%)',
    values: [],
    integer: { min: 5, max: 200 },
    defaultValue: '50',
    // The narrowest band: more first prices wait.
    safeValue: '5',
  },
  {
    code: OFFER_REVIEW_SAMPLING_CODE,
    label: 'Offers checked after going live (%)',
    values: [],
    integer: { min: 0, max: 100 },
    defaultValue: '5',
    safeValue: '100',
  },
  {
    code: OFFER_REVIEW_BADGES_CODE,
    label: 'Offers with a certification badge',
    values: OFFER_REVIEW_BADGES_VALUES,
    defaultValue: 'review',
    safeValue: 'review',
  },
  {
    code: OFFER_REVIEW_BACKLOG_COUNT_CODE,
    label: 'Offer queue size that raises an alert',
    values: [],
    integer: { min: 1, max: 10000 },
    defaultValue: '50',
    // Not used for the alert: its strict read answers nothing for an unreadable store.
    safeValue: '50',
  },
  {
    code: OFFER_REVIEW_BACKLOG_HOURS_CODE,
    label: 'Business hours before an Offer waiting raises an alert',
    values: [],
    integer: { min: 1, max: 720 },
    defaultValue: '24',
    safeValue: '24',
  },
  {
    code: AI_GATEWAY_EMERGENCY_STOP_CODE,
    label: 'AI emergency stop',
    values: AI_GATEWAY_EMERGENCY_STOP_VALUES,
    defaultValue: 'off',
    // An invalid stored value stops AI (R8); an unreadable store is off at the gateway anyway.
    safeValue: 'on',
  },
  {
    code: AI_CAP_MARKET_DAY_CODE,
    label: 'AI cap: Market per day (US micro-dollars)',
    values: [AI_CAP_NONE],
    pattern: AI_CAP_VALUE,
    defaultValue: AI_CAP_NONE,
    // An invalid stored value is read as 0: nothing allowed (ADR-0019 R8).
    safeValue: '0',
  },
  {
    code: AI_CAP_MARKET_MONTH_CODE,
    label: 'AI cap: Market per month (US micro-dollars)',
    values: [AI_CAP_NONE],
    pattern: AI_CAP_VALUE,
    defaultValue: AI_CAP_NONE,
    // An invalid stored value is read as 0: nothing allowed (ADR-0019 R8).
    safeValue: '0',
  },
  {
    code: AI_CAP_CAPABILITY_DAY_CODE,
    label: 'AI cap: each capability per day (US micro-dollars)',
    values: [AI_CAP_NONE],
    pattern: AI_CAP_VALUE,
    defaultValue: AI_CAP_NONE,
    // An invalid stored value is read as 0: nothing allowed (ADR-0019 R8).
    safeValue: '0',
  },
  {
    code: AI_CAP_SELLER_DAY_CODE,
    label: 'AI cap: each seller per day (US micro-dollars)',
    values: [AI_CAP_NONE],
    pattern: AI_CAP_VALUE,
    defaultValue: AI_CAP_NONE,
    // An invalid stored value is read as 0: nothing allowed (ADR-0019 R8).
    safeValue: '0',
  },
  {
    code: AI_CAP_GUEST_DAY_CODE,
    label: 'AI cap: guest share per day (US micro-dollars)',
    values: [AI_CAP_NONE],
    pattern: AI_CAP_VALUE,
    defaultValue: AI_CAP_NONE,
    // An invalid stored value is read as 0: nothing allowed (ADR-0019 R8).
    safeValue: '0',
  },
  {
    code: AI_CAP_EVALUATION_MONTH_CODE,
    label: 'AI cap: evaluation runs per month (US micro-dollars)',
    // No `none`: the evaluation budget is never uncapped (fail-closed, G4c).
    values: [],
    pattern: AI_CAP_VALUE,
    defaultValue: '0',
    safeValue: '0',
  },
  {
    code: AI_CAP_BUYER_CHAT_DAY_CODE,
    label: 'AI cap: buyer assistant chat per day (US micro-dollars)',
    values: [AI_CAP_NONE],
    pattern: AI_CAP_VALUE,
    defaultValue: AI_CAP_BUYER_CHAT_DAY_DEFAULT,
    // An invalid stored value is read as 0: nothing allowed (ADR-0019 R8).
    safeValue: '0',
  },
  {
    code: AI_CAP_BUYER_CHAT_MONTH_CODE,
    label: 'AI cap: buyer assistant chat per month (US micro-dollars)',
    values: [AI_CAP_NONE],
    pattern: AI_CAP_VALUE,
    defaultValue: AI_CAP_BUYER_CHAT_MONTH_DEFAULT,
    // An invalid stored value is read as 0: nothing allowed (ADR-0019 R8).
    safeValue: '0',
  },
  {
    code: 'ai-capability-assistant-buyer-chat',
    label: 'AI capability switch: buyer assistant chat',
    values: AI_CAPABILITY_SWITCH_VALUES,
    defaultValue: 'on',
    // An invalid stored value switches the capability off (ADR-0019 R8).
    safeValue: 'off',
  },
  {
    code: 'ai-capability-catalog-description-writer-seller',
    label: 'AI capability switch: description writer (sellers)',
    values: AI_CAPABILITY_SWITCH_VALUES,
    defaultValue: 'on',
    // An invalid stored value switches the capability off (ADR-0019 R8).
    safeValue: 'off',
  },
  {
    code: 'ai-capability-catalog-description-writer-admin',
    label: 'AI capability switch: description writer (admins)',
    values: AI_CAPABILITY_SWITCH_VALUES,
    defaultValue: 'on',
    // An invalid stored value switches the capability off (ADR-0019 R8).
    safeValue: 'off',
  },
  {
    code: 'ai-capability-assistant-seller-chat',
    label: 'AI capability switch: seller assistant chat',
    values: AI_CAPABILITY_SWITCH_VALUES,
    defaultValue: 'on',
    // An invalid stored value switches the capability off (ADR-0019 R8).
    safeValue: 'off',
  },
  {
    code: 'ai-capability-assistant-seller-extract',
    label: 'AI capability switch: seller assistant price-list reading',
    values: AI_CAPABILITY_SWITCH_VALUES,
    defaultValue: 'on',
    // An invalid stored value switches the capability off (ADR-0019 R8).
    safeValue: 'off',
  },
  {
    code: 'ai-capability-assistant-seller-read-file',
    label: 'AI capability switch: seller assistant picture and PDF reading',
    values: AI_CAPABILITY_SWITCH_VALUES,
    defaultValue: 'on',
    // An invalid stored value switches the capability off (ADR-0019 R8).
    safeValue: 'off',
  },
  {
    code: 'ai-capability-catalog-label-read',
    label: 'AI capability switch: food label photo reading',
    values: AI_CAPABILITY_SWITCH_VALUES,
    defaultValue: 'on',
    // An invalid stored value switches the capability off (ADR-0019 R8).
    safeValue: 'off',
  },
  {
    code: 'ai-capability-assistant-buyer-read-list',
    label: 'AI capability switch: buyer assistant photo of a shopping list',
    values: AI_CAPABILITY_SWITCH_VALUES,
    defaultValue: 'on',
    // An invalid stored value switches the capability off (ADR-0019 R8).
    safeValue: 'off',
  },

  {
    code: 'ai-models-chat',
    label: 'AI models: chat priority list',
    values: [AI_MODELS_NONE],
    pattern: AI_MODEL_LIST_VALUE,
    defaultValue: AI_MODELS_NONE,
    // An invalid stored value is no list; the router still checks every route on each call.
    safeValue: AI_MODELS_NONE,
  },
  {
    code: 'ai-models-extract',
    label: 'AI models: extract priority list',
    values: [AI_MODELS_NONE],
    pattern: AI_MODEL_LIST_VALUE,
    defaultValue: AI_MODELS_NONE,
    // An invalid stored value is no list; the router still checks every route on each call.
    safeValue: AI_MODELS_NONE,
  },
  {
    code: 'ai-models-write',
    label: 'AI models: write priority list',
    values: [AI_MODELS_NONE],
    pattern: AI_MODEL_LIST_VALUE,
    defaultValue: AI_MODELS_NONE,
    // An invalid stored value is no list; the router still checks every route on each call.
    safeValue: AI_MODELS_NONE,
  },
  {
    code: 'ai-models-vision',
    label: 'AI models: vision priority list',
    values: [AI_MODELS_NONE],
    pattern: AI_MODEL_LIST_VALUE,
    defaultValue: AI_MODELS_NONE,
    // An invalid stored value is no list; the router still checks every route on each call.
    safeValue: AI_MODELS_NONE,
  },
  {
    code: 'ai-saver-chat',
    label: 'AI models: chat saver model',
    values: [AI_MODELS_NONE],
    pattern: AI_SAVER_VALUE,
    defaultValue: AI_MODELS_NONE,
    safeValue: AI_MODELS_NONE,
  },
  {
    code: 'ai-saver-extract',
    label: 'AI models: extract saver model',
    values: [AI_MODELS_NONE],
    pattern: AI_SAVER_VALUE,
    defaultValue: AI_MODELS_NONE,
    safeValue: AI_MODELS_NONE,
  },
  {
    code: 'ai-saver-write',
    label: 'AI models: write saver model',
    values: [AI_MODELS_NONE],
    pattern: AI_SAVER_VALUE,
    defaultValue: AI_MODELS_NONE,
    safeValue: AI_MODELS_NONE,
  },
  {
    code: 'ai-saver-vision',
    label: 'AI models: vision saver model',
    values: [AI_MODELS_NONE],
    pattern: AI_SAVER_VALUE,
    defaultValue: AI_MODELS_NONE,
    safeValue: AI_MODELS_NONE,
  },
  {
    code: AI_SAVER_PERCENT_CODE,
    label: 'AI models: saver threshold (% of the month cap)',
    values: [],
    integer: { min: 50, max: 99 },
    defaultValue: '80',
    // The cheaper model from half the month cap on: the cheap side.
    safeValue: '50',
  },
  {
    code: 'ai-in-house-stage-chat',
    label: 'Mondapac Intelligence: chat stage',
    values: AI_IN_HOUSE_STAGE_VALUES,
    defaultValue: 'off',
    safeValue: 'off',
  },
  {
    code: 'ai-in-house-stage-extract',
    label: 'Mondapac Intelligence: extract stage',
    values: AI_IN_HOUSE_STAGE_VALUES,
    defaultValue: 'off',
    safeValue: 'off',
  },
  {
    code: 'ai-in-house-stage-write',
    label: 'Mondapac Intelligence: write stage',
    values: AI_IN_HOUSE_STAGE_VALUES,
    defaultValue: 'off',
    safeValue: 'off',
  },
  {
    code: 'ai-in-house-stage-vision',
    label: 'Mondapac Intelligence: vision stage',
    values: AI_IN_HOUSE_STAGE_VALUES,
    defaultValue: 'off',
    safeValue: 'off',
  },
  {
    code: 'ai-in-house-model-chat',
    label: 'Mondapac Intelligence: chat model',
    values: [AI_MODELS_NONE],
    pattern: AI_IN_HOUSE_FAMILY_VALUE,
    defaultValue: AI_MODELS_NONE,
    safeValue: AI_MODELS_NONE,
  },
  {
    code: 'ai-in-house-model-extract',
    label: 'Mondapac Intelligence: extract model',
    values: [AI_MODELS_NONE],
    pattern: AI_IN_HOUSE_FAMILY_VALUE,
    defaultValue: AI_MODELS_NONE,
    safeValue: AI_MODELS_NONE,
  },
  {
    code: 'ai-in-house-model-write',
    label: 'Mondapac Intelligence: write model',
    values: [AI_MODELS_NONE],
    pattern: AI_IN_HOUSE_FAMILY_VALUE,
    defaultValue: AI_MODELS_NONE,
    safeValue: AI_MODELS_NONE,
  },
  {
    code: 'ai-in-house-model-vision',
    label: 'Mondapac Intelligence: vision model',
    values: [AI_MODELS_NONE],
    pattern: AI_IN_HOUSE_FAMILY_VALUE,
    defaultValue: AI_MODELS_NONE,
    safeValue: AI_MODELS_NONE,
  },
  {
    code: 'ai-in-house-shadow-chat',
    label: 'Mondapac Intelligence: chat shadow share (%)',
    values: [],
    integer: { min: 0, max: 100 },
    defaultValue: '0',
    safeValue: '0',
  },
  {
    code: 'ai-in-house-shadow-extract',
    label: 'Mondapac Intelligence: extract shadow share (%)',
    values: [],
    integer: { min: 0, max: 100 },
    defaultValue: '0',
    safeValue: '0',
  },
  {
    code: 'ai-in-house-shadow-write',
    label: 'Mondapac Intelligence: write shadow share (%)',
    values: [],
    integer: { min: 0, max: 100 },
    defaultValue: '0',
    safeValue: '0',
  },
  {
    code: 'ai-in-house-shadow-vision',
    label: 'Mondapac Intelligence: vision shadow share (%)',
    values: [],
    integer: { min: 0, max: 100 },
    defaultValue: '0',
    safeValue: '0',
  },
  {
    code: 'ai-in-house-rollout-chat',
    label: 'Mondapac Intelligence: chat percent share (%)',
    values: [],
    integer: { min: 0, max: 99 },
    defaultValue: '0',
    safeValue: '0',
  },
  {
    code: 'ai-in-house-rollout-extract',
    label: 'Mondapac Intelligence: extract percent share (%)',
    values: [],
    integer: { min: 0, max: 99 },
    defaultValue: '0',
    safeValue: '0',
  },
  {
    code: 'ai-in-house-rollout-write',
    label: 'Mondapac Intelligence: write percent share (%)',
    values: [],
    integer: { min: 0, max: 99 },
    defaultValue: '0',
    safeValue: '0',
  },
  {
    code: 'ai-in-house-rollout-vision',
    label: 'Mondapac Intelligence: vision percent share (%)',
    values: [],
    integer: { min: 0, max: 99 },
    defaultValue: '0',
    safeValue: '0',
  },
  {
    code: AI_IN_HOUSE_ROLLBACK_ERRORS_CODE,
    label: 'Mondapac Intelligence: rollback error rate (tenths of a %)',
    values: [],
    integer: AI_IN_HOUSE_ROLLBACK_LIMIT,
    defaultValue: '20',
    // The tightest limit: the gateway returns to the external models soonest.
    safeValue: '1',
  },
  {
    code: AI_IN_HOUSE_ROLLBACK_GUARD_CODE,
    label: 'Mondapac Intelligence: rollback guard-rejection rate (tenths of a %)',
    values: [],
    integer: AI_IN_HOUSE_ROLLBACK_LIMIT,
    defaultValue: '10',
    safeValue: '1',
  },
  {
    code: AI_IN_HOUSE_ROLLBACK_SAMPLE_CODE,
    label: 'Mondapac Intelligence: rollback minimum sample (calls)',
    values: [],
    integer: AI_IN_HOUSE_ROLLBACK_SAMPLE,
    defaultValue: '200',
    // The smallest sample: the rates are judged soonest.
    safeValue: '100',
  },
  // Buyer reviews (reviews v2 phase 0). The number defaults are AU's Market config values; a
  // Market without a row uses its own config value (reviews and the page read it from there).
  {
    code: REVIEWS_STATUS_CODE,
    label: 'Reviews status',
    values: REVIEWS_STATUS_VALUES,
    defaultValue: 'off',
    // An unreadable store is never read as on: reviews answer unavailable (fail closed).
    safeValue: 'off',
  },
  {
    code: REVIEWS_EMERGENCY_STOP_CODE,
    label: 'Reviews emergency stop',
    values: REVIEWS_EMERGENCY_STOP_VALUES,
    defaultValue: 'off',
    safeValue: 'on',
  },
  ...[
    [REVIEWS_PRODUCT_REVIEWS_CODE, 'Product reviews'],
    [REVIEWS_SELLER_RATINGS_CODE, 'Seller ratings'],
    [REVIEWS_SELLER_REPLY_CODE, 'Seller replies'],
    [REVIEWS_SELLER_REPORT_CODE, 'Seller reports'],
    [REVIEWS_BUYER_REPORT_CODE, 'Buyer reports'],
    [REVIEWS_QUICK_TAGS_CODE, 'Review quick tags'],
  ].map(([code, label]) => ({
    code: code!,
    label: label!,
    values: REVIEWS_ON_OFF_VALUES,
    defaultValue: 'on',
    safeValue: 'off',
  })),
  ...(
    [
      [REVIEWS_REVIEW_WINDOW_CODE, 'Review window (days after delivery)', '60', '7'],
      [REVIEWS_EDIT_WINDOW_CODE, 'Review edit window (days)', '30', '0'],
      [REVIEWS_TITLE_MAX_CODE, 'Review title, longest (characters)', '120', '20'],
      [REVIEWS_BODY_MAX_CODE, 'Review text, longest (characters)', '2000', '100'],
      [REVIEWS_REPEATED_CHAR_RUN_CODE, 'Repeated text: one character in a row', '8', '4'],
      [REVIEWS_REPEATED_WORD_SHARE_CODE, 'Repeated text: share of one word (percent)', '60', '50'],
      [REVIEWS_DAILY_CAP_CODE, 'Reviews and ratings per buyer a day', '20', '1'],
      [REVIEWS_REPLY_EDIT_WINDOW_CODE, 'Seller reply edit window (days)', '7', '0'],
      [REVIEWS_REPLY_MAX_CODE, 'Seller reply, longest (characters)', '2000', '100'],
    ] as const
  ).map(([code, label, defaultValue, safeValue]) => ({
    code,
    label,
    values: [] as readonly string[],
    integer: REVIEWS_BOUNDS[code],
    defaultValue,
    safeValue,
  })),
  {
    code: REVIEWS_PUBLISH_MODE_CODE,
    label: 'Reviews publish mode',
    values: REVIEWS_PUBLISH_MODE_VALUES,
    defaultValue: 'publish-clean',
    safeValue: 'hold-all',
  },
  // PR 1b: the content rules, who may review, the seller rating questions and the team group.
  {
    code: REVIEWS_TITLE_MODE_CODE,
    label: 'Review title',
    values: REVIEWS_TITLE_MODE_VALUES,
    defaultValue: 'optional',
    safeValue: 'optional',
  },
  {
    code: REVIEWS_TEXT_MODE_CODE,
    label: 'Review text',
    values: REVIEWS_TEXT_MODE_VALUES,
    defaultValue: 'optional',
    safeValue: 'optional',
  },
  ...(
    [
      [REVIEWS_TITLE_MIN_CODE, 'Review title, shortest (characters)'],
      [REVIEWS_BODY_MIN_CODE, 'Review text, shortest (characters)'],
    ] as const
  ).map(([code, label]) => ({
    code,
    label,
    values: [] as readonly string[],
    integer: REVIEWS_BOUNDS[code],
    defaultValue: '0',
    safeValue: '0',
  })),
  ...(
    [
      // An unreadable value never widens who may review: refunded and Pickup purchases are left out.
      [REVIEWS_REFUNDED_ORDERS_CODE, 'Refunded orders can review', 'off'],
      [REVIEWS_PICKUP_ORDERS_CODE, 'Pickup orders can review', 'off'],
      // An unreadable value never takes a buyer's choice of anonymity away.
      [REVIEWS_ANONYMOUS_CODE, 'Anonymous reviews', 'on'],
      [REVIEWS_QUESTION_AS_DESCRIBED_CODE, 'Seller rating question: matched description', 'on'],
      [REVIEWS_QUESTION_ARRIVED_OK_CODE, 'Seller rating question: arrived OK', 'on'],
      ...REVIEWS_ARRIVED_REASONS.map(
        (reason) =>
          [
            reviewsArrivedReasonCode(reason),
            `Arrived not OK reason: ${reason.replace('-', ' ')}`,
            'on',
          ] as const,
      ),
    ] as const
  ).map(([code, label, safeValue]) => ({
    code,
    label,
    values: REVIEWS_ON_OFF_VALUES,
    defaultValue: 'on',
    safeValue,
  })),
  // A disputed illness. Reviews fail closed on an unreadable store, so the safe values keep the defaults.
  {
    code: REVIEWS_HIDE_DISPUTED_ILLNESS_CODE,
    label: 'Hide a disputed illness review until it is checked',
    values: REVIEWS_ON_OFF_VALUES,
    defaultValue: 'on',
    safeValue: 'on',
  },
  {
    code: REVIEWS_DISPUTED_ILLNESS_HOURS_CODE,
    label: 'Disputed illness review: hours to check it',
    values: [] as readonly string[],
    integer: REVIEWS_BOUNDS[REVIEWS_DISPUTED_ILLNESS_HOURS_CODE],
    defaultValue: '48',
    safeValue: '48',
  },
  // Phase 3: buyer reports. Reviews fail closed on an unreadable store, so the safe values only
  // keep today's defaults: two buyers, every reason offered.
  {
    code: REVIEWS_BUYER_REPORT_THRESHOLD_CODE,
    label: 'Buyer reports before a review goes to the queue',
    values: [] as readonly string[],
    integer: REVIEWS_BOUNDS[REVIEWS_BUYER_REPORT_THRESHOLD_CODE],
    defaultValue: '2',
    safeValue: '2',
  },
  ...REVIEWS_BUYER_REPORT_REASONS.map((reason) => ({
    code: reviewsBuyerReportReasonCode(reason),
    label: `Buyer report reason: ${reason.replace('-', ' ')}`,
    values: REVIEWS_ON_OFF_VALUES,
    defaultValue: 'on',
    safeValue: 'on',
  })),
  // Phase 3: quick tags. Safe values keep the defaults (reviews fail closed on an unreadable store).
  {
    code: REVIEWS_QUICK_TAGS_MAX_CODE,
    label: 'Quick tags per review, most',
    values: [] as readonly string[],
    integer: REVIEWS_BOUNDS[REVIEWS_QUICK_TAGS_MAX_CODE],
    defaultValue: '3',
    safeValue: '3',
  },
  ...REVIEWS_QUICK_TAGS.map((tag) => ({
    code: reviewsQuickTagCode(tag),
    label: `Quick tag: ${tag.replaceAll('-', ' ')}`,
    values: REVIEWS_ON_OFF_VALUES,
    defaultValue: 'on',
    safeValue: 'on',
  })),
  // Phase 6: photos. Off by default and when the store is unreadable (a photo is user content).
  {
    code: REVIEWS_PHOTOS_CODE,
    label: 'Review photos',
    values: REVIEWS_ON_OFF_VALUES,
    defaultValue: 'off',
    safeValue: 'off',
  },
  {
    code: REVIEWS_PHOTOS_MAX_CODE,
    label: 'Photos per review, most',
    values: [] as readonly string[],
    integer: REVIEWS_BOUNDS[REVIEWS_PHOTOS_MAX_CODE],
    defaultValue: '3',
    safeValue: '3',
  },
  {
    code: REVIEWS_TEAM_GROUP_CODE,
    label: 'Reviews team group',
    values: [REVIEWS_TEAM_GROUP_NONE],
    pattern: UUID_VALUE,
    defaultValue: REVIEWS_TEAM_GROUP_NONE,
    safeValue: REVIEWS_TEAM_GROUP_NONE,
  },
  ...REVIEWS_CHECKS.map((check) => ({
    code: reviewsCheckCode(check),
    label: `Review check: ${check.replace('-', ' ')}`,
    values: REVIEWS_ON_OFF_VALUES,
    defaultValue: 'on',
    safeValue: 'on',
  })),
  {
    code: ORDER_ACCEPTANCE_MODE_CODE,
    label: 'Order acceptance',
    values: ORDER_ACCEPTANCE_MODE_VALUES,
    // Owner decision of 30 Nov 2026: sellers accept by hand by default.
    defaultValue: 'manual',
    // Never acted on: ordering reads these strictly and retries or waits on an unreadable store.
    safeValue: 'manual',
  },
  {
    code: ORDER_ACCEPTANCE_FAST_MINUTES_CODE,
    label: 'Acceptance time for Instant and Same day orders (minutes)',
    values: [],
    integer: { min: 5, max: 1440 },
    defaultValue: '30',
    safeValue: '30',
  },
  {
    code: ORDER_ACCEPTANCE_BUSINESS_MINUTES_CODE,
    label: 'Acceptance time for Scheduled and Pickup orders (business minutes)',
    values: [],
    integer: { min: 15, max: 2880 },
    defaultValue: '120',
    safeValue: '120',
  },
  {
    code: ORDER_ACCEPTANCE_FAST_TARGET_MINUTES_CODE,
    label: 'Acceptance target for Instant and Same day orders (minutes)',
    values: [],
    integer: { min: 1, max: 1440 },
    defaultValue: '10',
    safeValue: '10',
  },
  {
    code: ORDER_ACCEPTANCE_BUSINESS_TARGET_MINUTES_CODE,
    label: 'Acceptance target for Scheduled and Pickup orders (business minutes)',
    values: [],
    integer: { min: 1, max: 2880 },
    defaultValue: '60',
    safeValue: '60',
  },
  {
    code: ORDER_ACCEPTANCE_BUSINESS_DAYS_CODE,
    label: 'Acceptance business days',
    values: [],
    pattern: BUSINESS_DAYS_VALUE,
    // Monday to Saturday (owner decision of 30 Nov 2026).
    defaultValue: '1,2,3,4,5,6',
    safeValue: '1,2,3,4,5,6',
  },
  {
    code: ORDER_ACCEPTANCE_OPENS_CODE,
    label: 'Acceptance business hours open',
    values: [],
    pattern: LOCAL_TIME_VALUE,
    defaultValue: '09:00',
    safeValue: '09:00',
  },
  {
    code: ORDER_ACCEPTANCE_CLOSES_CODE,
    label: 'Acceptance business hours close',
    values: [],
    pattern: LOCAL_TIME_VALUE,
    defaultValue: '18:00',
    safeValue: '18:00',
  },
  {
    code: ORDER_READY_GRACE_HOURS_CODE,
    label: 'Hours past the ready-by time before a not-ready order is cancelled',
    values: [],
    integer: { min: 1, max: 168 },
    defaultValue: '24',
    safeValue: '24',
  },
  {
    code: ORDER_ACCEPTANCE_REMINDER_MINUTES_CODE,
    label: 'Minutes before the acceptance deadline to remind the seller (0 = off)',
    values: [],
    integer: { min: 0, max: 1439 },
    defaultValue: '10',
    // Never acted on: ordering reads these strictly.
    safeValue: '10',
  },
  {
    code: ORDER_ACCEPTANCE_STORE_HOURS_CODE,
    label: "Follow each store's opening hours",
    values: ORDER_ACCEPTANCE_STORE_HOURS_VALUES,
    defaultValue: 'off',
    // Never acted on: ordering reads this strictly, like the settings above.
    safeValue: 'off',
  },
  // The defaults below stand only in a Market whose config has no `sellers.storeHours`; the safe
  // values are never acted on (the limits are read strictly).
  {
    code: STORE_HOURS_PAUSE_MAX_HOURS_CODE,
    label: 'Longest busy time or pause of a store (hours)',
    values: [],
    integer: { min: 1, max: 168 },
    defaultValue: '72',
    safeValue: '72',
  },
  {
    code: STORE_HOURS_BUSY_STEPS_CODE,
    label: 'Extra preparation minutes a busy store chooses from',
    values: [],
    pattern: BUSY_STEPS_VALUE,
    valid: busyStepsRise,
    defaultValue: '15,30,45',
    safeValue: '15,30,45',
  },
  {
    code: STORE_HOURS_CLOSED_DAYS_MAX_CODE,
    label: 'Longest closing of a store (days)',
    values: [],
    integer: { min: 1, max: 46 },
    defaultValue: '30',
    safeValue: '30',
  },
  {
    code: STORE_HOURS_PICKUP_DAYS_AHEAD_CODE,
    label: 'Days ahead a closed store takes a Pickup order',
    values: [],
    integer: { min: 7, max: 30 },
    defaultValue: '7',
    safeValue: '7',
  },
  {
    code: STORE_HOURS_PERIODS_PER_DAY_CODE,
    label: 'Open periods a store may have in one day',
    values: [],
    integer: { min: 1, max: 12 },
    defaultValue: '4',
    safeValue: '4',
  },
  {
    code: STORE_HOURS_SPECIAL_DAYS_CODE,
    label: 'Special days a store may have ahead',
    values: [],
    integer: { min: 1, max: 100 },
    defaultValue: '60',
    safeValue: '60',
  },
  {
    code: MONTHLY_REVENUE_TARGET_CODE,
    label: 'Monthly revenue target',
    values: [MONTHLY_REVENUE_TARGET_NONE],
    pattern: MONEY_VALUE,
    defaultValue: MONTHLY_REVENUE_TARGET_NONE,
    // An unreadable store is never read as a target; the dashboard section answers `error`.
    safeValue: MONTHLY_REVENUE_TARGET_NONE,
  },
  ...TAX_DEFINITIONS,
  ...SOCIAL_DEFINITIONS,
  ...BUSINESS_DEFINITIONS,
  ...AGENTS_DEFINITIONS,
  ...STOREFRONT_LISTING_DEFINITIONS,
  ...FOOD_DATA_DEFINITIONS,
  ...ORDER_ALERTS_DEFINITIONS,
  ...ADMIN_ALERTS_DEFINITIONS,
  ...SIGN_IN_METHOD_DEFINITIONS,
  {
    code: SELLER_SIGN_UP_CODE,
    label: 'Seller sign-up',
    values: SELLER_SIGN_UP_VALUES,
    defaultValue: 'off',
    safeValue: 'off',
  },
  {
    code: SELLER_ANSWER_DAYS_CODE,
    label: 'Business days to answer a seller application',
    values: [],
    integer: { min: 1, max: 10 },
    defaultValue: '2',
    // Shown, so that an admin can save over it; the strict read promises no time.
    safeValue: '2',
  },
  {
    code: MAIL_SENDING_CODE,
    label: 'Send email through Amazon SES',
    values: SELLER_SIGN_UP_VALUES,
    defaultValue: 'off',
    safeValue: 'off',
  },
  {
    code: SELLER_REGISTER_LOOKUP_CODE,
    label: 'Check business numbers with the register',
    values: SELLER_SIGN_UP_VALUES,
    defaultValue: 'off',
    safeValue: 'off',
  },
  {
    code: SELLER_REMINDERS_CODE,
    label: 'Remind sellers of an unfinished application',
    values: SELLER_SIGN_UP_VALUES,
    defaultValue: 'off',
    safeValue: 'off',
  },
  ...Object.entries(COURIER_SWITCHES).map(([code, label]): SettingDefinition => ({
    code,
    label,
    values: SELLER_SIGN_UP_VALUES,
    defaultValue: 'off',
    safeValue: 'off',
  })),
]);

export const SETTING_CODES: readonly string[] = SETTING_DEFINITIONS.map((d) => d.code);

export function findDefinition(code: unknown): SettingDefinition | null {
  return SETTING_DEFINITIONS.find((definition) => definition.code === code) ?? null;
}

const DECIMAL = /^(0|[1-9][0-9]{0,8})$/;

/**
 * The value as the store keeps it when the definition allows it, or null: one of a choice's values
 * or a text its pattern matches (an amount), or a whole number within the bounds written as plain decimal text (a JSON number is accepted and
 * written as text; "07", "1e2" and "10.0" are not).
 */
export function acceptedValue(definition: SettingDefinition, value: unknown): string | null {
  if (definition.integer === undefined) {
    if (typeof value !== 'string') return null;
    if (definition.values.includes(value)) return value;
    return (definition.pattern?.test(value) ?? false) && (definition.valid?.(value) ?? true)
      ? value
      : null;
  }
  const text = typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : value;
  if (typeof text !== 'string' || !DECIMAL.test(text)) return null;
  const number = Number(text);
  const { min, max, multipleOf } = definition.integer;
  if (multipleOf !== undefined && number % multipleOf !== 0) return null;
  return number >= min && number <= max ? text : null;
}
