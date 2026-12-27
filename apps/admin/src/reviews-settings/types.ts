// Answers and keys of the Market's buyer reviews settings routes (apps/api settings module;
// reviews v2 phase 0). The panel follows what the API answers; it decides nothing.

export const REVIEWS_SETTINGS_VIEW_PERMISSION = 'settings.reviews.view';
export const REVIEWS_SETTINGS_MANAGE_PERMISSION = 'settings.reviews.manage';

export const REVIEWS_SETTINGS_HREF = '/settings/reviews';
export const REVIEWS_SETTINGS_PATH = 'settings/admin/reviews';
export const REVIEWS_STOP_PATH = 'settings/admin/reviews/emergency-stop';
export const REVIEWS_HISTORY_PATH = 'settings/admin/reviews/history';
export const BLOCKED_WORDS_PATH = 'settings/admin/reviews/blocked-words';
export const CUSTOMER_GROUPS_PATH = 'customers/admin/groups';

export const STATUS_CODE = 'reviews-status';
export const STOP_CODE = 'reviews-emergency-stop';
export const PRODUCT_REVIEWS_CODE = 'reviews-product-reviews';
export const SELLER_RATINGS_CODE = 'reviews-seller-ratings';
export const REVIEW_WINDOW_CODE = 'reviews-review-window-days';
export const EDIT_WINDOW_CODE = 'reviews-edit-window-days';
export const TITLE_MAX_CODE = 'reviews-title-max-length';
export const BODY_MAX_CODE = 'reviews-body-max-length';
export const PUBLISH_MODE_CODE = 'reviews-publish-mode';
export const CHAR_RUN_CODE = 'reviews-repeated-char-run';
export const WORD_SHARE_CODE = 'reviews-repeated-word-share';
export const DAILY_CAP_CODE = 'reviews-daily-cap';
export const SELLER_REPLY_CODE = 'reviews-seller-reply';
export const REPLY_EDIT_WINDOW_CODE = 'reviews-reply-edit-window-days';
export const REPLY_MAX_CODE = 'reviews-reply-max-length';
export const SELLER_REPORT_CODE = 'reviews-seller-report';
/** The lawyer's answer 15: a disputed review about illness is hidden until it is checked. */
export const HIDE_DISPUTED_ILLNESS_CODE = 'reviews-hide-disputed-illness';
export const DISPUTED_ILLNESS_HOURS_CODE = 'reviews-disputed-illness-check-hours';
// PR 1b: review content, who may review, the seller rating questions and the Team group.
export const TITLE_MODE_CODE = 'reviews-title-mode';
export const TEXT_MODE_CODE = 'reviews-text-mode';
export const TITLE_MIN_CODE = 'reviews-title-min-length';
export const BODY_MIN_CODE = 'reviews-body-min-length';
export const REFUNDED_ORDERS_CODE = 'reviews-refunded-orders';
export const PICKUP_ORDERS_CODE = 'reviews-pickup-orders';
export const ANONYMOUS_CODE = 'reviews-anonymous';
export const AS_DESCRIBED_CODE = 'reviews-question-as-described';
export const ARRIVED_OK_CODE = 'reviews-question-arrived-ok';
export const TEAM_GROUP_CODE = 'reviews-team-group';
export const TEAM_GROUP_NONE = 'none';
/** The reasons a buyer may pick when an order did not arrive OK, each offered or not. */
export const ARRIVED_REASONS = ['damaged', 'missing-items', 'temperature', 'other'] as const;
export const arrivedReasonCode = (reason: (typeof ARRIVED_REASONS)[number]) =>
  `reviews-arrived-reason-${reason}` as const;
export const ARRIVED_REASON_CODES = ARRIVED_REASONS.map(arrivedReasonCode);
// Reviews v2 phase 3: buyer reports.
export const BUYER_REPORT_CODE = 'reviews-buyer-report';
export const BUYER_REPORT_THRESHOLD_CODE = 'reviews-buyer-report-threshold';
/** The reasons a buyer may pick when reporting a review, each offered or not. */
export const BUYER_REPORT_REASONS = [
  'personal-information',
  'abusive',
  'irrelevant',
  'fake',
] as const;
export const buyerReportReasonCode = (reason: (typeof BUYER_REPORT_REASONS)[number]) =>
  `reviews-buyer-report-reason-${reason}` as const;
export const BUYER_REPORT_REASON_CODES = BUYER_REPORT_REASONS.map(buyerReportReasonCode);
// Reviews v2 phase 3: grocery quick tags (public; the words come from the storefront's messages).
export const QUICK_TAGS_CODE = 'reviews-quick-tags';
export const QUICK_TAGS_MAX_CODE = 'reviews-quick-tags-max';
/** The tags a buyer may tap when writing a review, each offered or not. */
export const QUICK_TAGS = [
  'fresh',
  'well-packed',
  'arrived-cold',
  'good-value',
  'would-buy-again',
  'short-dated',
  'damaged',
  'not-fresh',
] as const;
export const quickTagCode = (tag: (typeof QUICK_TAGS)[number]) =>
  `reviews-quick-tag-${tag}` as const;
export const QUICK_TAG_CODES = QUICK_TAGS.map(quickTagCode);
// Reviews v2 phase 6: photos on reviews (off by default; a photo always holds its review).
export const PHOTOS_CODE = 'reviews-photos';
export const PHOTOS_MAX_CODE = 'reviews-photos-max';

export const STATUS_VALUES = ['off', 'internal', 'read-only', 'on'] as const;
export const PUBLISH_MODE_VALUES = ['publish-clean', 'hold-text', 'hold-all'] as const;
export const TITLE_MODE_VALUES = ['optional', 'required', 'none'] as const;
export const TEXT_MODE_VALUES = ['optional', 'required-low-stars', 'required'] as const;
/** The settings picked from a list of words (a select each). */
export const CHOICE_VALUES = {
  [STATUS_CODE]: STATUS_VALUES,
  [PUBLISH_MODE_CODE]: PUBLISH_MODE_VALUES,
  [TITLE_MODE_CODE]: TITLE_MODE_VALUES,
  [TEXT_MODE_CODE]: TEXT_MODE_VALUES,
} as const;
export type ChoiceCode = keyof typeof CHOICE_VALUES;
export const isChoiceCode = (code: string): code is ChoiceCode => code in CHOICE_VALUES;
/** The automatic text checks, in the order the page lists them. */
export const CHECKS = [
  'profanity',
  'phone-number',
  'email-address',
  'web-address',
  'street-address',
  'markup',
  'repeated-text',
] as const;
export const checkCode = (check: (typeof CHECKS)[number]) => `reviews-check-${check}` as const;
export const CHECK_CODES = CHECKS.map(checkCode);

/** The on/off settings (a checkbox each). */
export const SWITCH_CODES = [
  PRODUCT_REVIEWS_CODE,
  SELLER_RATINGS_CODE,
  ...CHECK_CODES,
  SELLER_REPLY_CODE,
  SELLER_REPORT_CODE,
  HIDE_DISPUTED_ILLNESS_CODE,
  REFUNDED_ORDERS_CODE,
  PICKUP_ORDERS_CODE,
  ANONYMOUS_CODE,
  AS_DESCRIBED_CODE,
  ARRIVED_OK_CODE,
  ...ARRIVED_REASON_CODES,
  BUYER_REPORT_CODE,
  ...BUYER_REPORT_REASON_CODES,
  QUICK_TAGS_CODE,
  ...QUICK_TAG_CODES,
  PHOTOS_CODE,
] as const;

/** The bounds the API checks; the page checks them first so a typo never leaves the page. */
export const NUMBER_BOUNDS = {
  [REVIEW_WINDOW_CODE]: { min: 7, max: 180 },
  [EDIT_WINDOW_CODE]: { min: 0, max: 90 },
  [TITLE_MAX_CODE]: { min: 20, max: 200 },
  [BODY_MAX_CODE]: { min: 100, max: 5000 },
  [CHAR_RUN_CODE]: { min: 4, max: 100 },
  [WORD_SHARE_CODE]: { min: 50, max: 100 },
  [DAILY_CAP_CODE]: { min: 1, max: 200 },
  [REPLY_EDIT_WINDOW_CODE]: { min: 0, max: 90 },
  [REPLY_MAX_CODE]: { min: 100, max: 2000 },
  [TITLE_MIN_CODE]: { min: 0, max: 50 },
  [BODY_MIN_CODE]: { min: 0, max: 500 },
  [BUYER_REPORT_THRESHOLD_CODE]: { min: 1, max: 10 },
  [QUICK_TAGS_MAX_CODE]: { min: 1, max: 8 },
  [PHOTOS_MAX_CODE]: { min: 1, max: 3 },
  [DISPUTED_ILLNESS_HOURS_CODE]: { min: 1, max: 168 },
} as const satisfies Readonly<Record<string, { min: number; max: number }>>;
export type NumberCode = keyof typeof NUMBER_BOUNDS;
export const NUMBER_CODES = Object.keys(NUMBER_BOUNDS) as readonly NumberCode[];
/** Each shortest length with its longest: the API refuses a shortest above the longest. */
export const LENGTH_PAIRS = [
  [TITLE_MIN_CODE, TITLE_MAX_CODE],
  [BODY_MIN_CODE, BODY_MAX_CODE],
] as const;

/** Every code the page saves in one form (the emergency stop is switched on its own). */
export const FORM_CODES = [
  STATUS_CODE,
  PRODUCT_REVIEWS_CODE,
  SELLER_RATINGS_CODE,
  REVIEW_WINDOW_CODE,
  EDIT_WINDOW_CODE,
  TEAM_GROUP_CODE,
  REFUNDED_ORDERS_CODE,
  PICKUP_ORDERS_CODE,
  ANONYMOUS_CODE,
  TITLE_MODE_CODE,
  TITLE_MIN_CODE,
  TITLE_MAX_CODE,
  TEXT_MODE_CODE,
  BODY_MIN_CODE,
  BODY_MAX_CODE,
  PUBLISH_MODE_CODE,
  ...CHECK_CODES,
  CHAR_RUN_CODE,
  WORD_SHARE_CODE,
  DAILY_CAP_CODE,
  SELLER_REPLY_CODE,
  REPLY_EDIT_WINDOW_CODE,
  REPLY_MAX_CODE,
  SELLER_REPORT_CODE,
  HIDE_DISPUTED_ILLNESS_CODE,
  DISPUTED_ILLNESS_HOURS_CODE,
  AS_DESCRIBED_CODE,
  ARRIVED_OK_CODE,
  ...ARRIVED_REASON_CODES,
  BUYER_REPORT_CODE,
  BUYER_REPORT_THRESHOLD_CODE,
  ...BUYER_REPORT_REASON_CODES,
  QUICK_TAGS_CODE,
  QUICK_TAGS_MAX_CODE,
  ...QUICK_TAG_CODES,
  PHOTOS_CODE,
  PHOTOS_MAX_CODE,
] as const;
export type FormCode = (typeof FORM_CODES)[number];
/** The History tab's list: every setting of the page, the emergency stop first. */
export const HISTORY_CODES: readonly string[] = [STOP_CODE, ...FORM_CODES];

/** The page's tabs; each setting lives on one (History is the read-only list of changes). */
export const TABS = ['general', 'moderation', 'sellers', 'history'] as const;
export type Tab = (typeof TABS)[number];
export const TAB_OF: Readonly<Record<FormCode, Exclude<Tab, 'history'>>> = {
  [STATUS_CODE]: 'general',
  [PRODUCT_REVIEWS_CODE]: 'general',
  [SELLER_RATINGS_CODE]: 'general',
  [REVIEW_WINDOW_CODE]: 'general',
  [EDIT_WINDOW_CODE]: 'general',
  [TEAM_GROUP_CODE]: 'general',
  [REFUNDED_ORDERS_CODE]: 'general',
  [PICKUP_ORDERS_CODE]: 'general',
  [ANONYMOUS_CODE]: 'general',
  [TITLE_MODE_CODE]: 'general',
  [TITLE_MIN_CODE]: 'general',
  [TITLE_MAX_CODE]: 'general',
  [TEXT_MODE_CODE]: 'general',
  [BODY_MIN_CODE]: 'general',
  [BODY_MAX_CODE]: 'general',
  [QUICK_TAGS_CODE]: 'general',
  [QUICK_TAGS_MAX_CODE]: 'general',
  ...(Object.fromEntries(QUICK_TAG_CODES.map((code) => [code, 'general'])) as Record<
    (typeof QUICK_TAG_CODES)[number],
    'general'
  >),
  [PHOTOS_CODE]: 'general',
  [PHOTOS_MAX_CODE]: 'general',
  [PUBLISH_MODE_CODE]: 'moderation',
  ...(Object.fromEntries(CHECK_CODES.map((code) => [code, 'moderation'])) as Record<
    (typeof CHECK_CODES)[number],
    'moderation'
  >),
  [CHAR_RUN_CODE]: 'moderation',
  [WORD_SHARE_CODE]: 'moderation',
  [DAILY_CAP_CODE]: 'moderation',
  [BUYER_REPORT_CODE]: 'moderation',
  [BUYER_REPORT_THRESHOLD_CODE]: 'moderation',
  ...(Object.fromEntries(BUYER_REPORT_REASON_CODES.map((code) => [code, 'moderation'])) as Record<
    (typeof BUYER_REPORT_REASON_CODES)[number],
    'moderation'
  >),
  [SELLER_REPLY_CODE]: 'sellers',
  [REPLY_EDIT_WINDOW_CODE]: 'sellers',
  [REPLY_MAX_CODE]: 'sellers',
  [SELLER_REPORT_CODE]: 'sellers',
  [HIDE_DISPUTED_ILLNESS_CODE]: 'sellers',
  [DISPUTED_ILLNESS_HOURS_CODE]: 'sellers',
  [AS_DESCRIBED_CODE]: 'sellers',
  [ARRIVED_OK_CODE]: 'sellers',
  ...(Object.fromEntries(ARRIVED_REASON_CODES.map((code) => [code, 'sellers'])) as Record<
    (typeof ARRIVED_REASON_CODES)[number],
    'sellers'
  >),
};

export interface ReviewsSetting {
  readonly code: string;
  readonly value: string;
  /** 0 while the initial value is in force, then 1, 2, ... per change. */
  readonly version: number;
  readonly updatedAt: string | null;
  /** Whether a change is reviewed in this Market (Admin Inbox > System requests). */
  readonly review?: { readonly reviewed: boolean; readonly risk: string };
}

export interface ReviewsSettingsAnswer {
  readonly settings: readonly ReviewsSetting[];
}

export interface HistoryEntry {
  readonly code: string;
  readonly version: number;
  readonly previousValue: string | null;
  readonly value: string;
  readonly changedAt: string;
  readonly changedBy: string | null;
  readonly note: string | null;
  readonly current: boolean;
}

/** One row of an answer (`reviewsSettingsOf` only lets through an answer that names every code). */
export function settingOf(answer: ReviewsSettingsAnswer, code: string): ReviewsSetting {
  return (
    answer.settings.find((row) => row.code === code) ?? {
      code,
      value: '',
      version: 0,
      updatedAt: null,
    }
  );
}

/** A whole number typed in the page, within its bounds, as the API stores it; null otherwise. */
export function numberValueOf(code: NumberCode, typed: string): string | null {
  const text = typed.trim();
  if (!/^(0|[1-9][0-9]{0,8})$/.test(text)) return null;
  const value = Number(text);
  const { min, max } = NUMBER_BOUNDS[code];
  return value >= min && value <= max ? text : null;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

/** The row's `review` flag when it is well formed; nothing otherwise (no note is then asked). */
function reviewOf(value: unknown): Pick<ReviewsSetting, 'review'> | Record<string, never> {
  if (!isRecord(value) || typeof value['reviewed'] !== 'boolean') return {};
  return {
    review: {
      reviewed: value['reviewed'],
      risk: typeof value['risk'] === 'string' ? value['risk'] : '',
    },
  };
}

/**
 * The settings answer checked: rows with a code, a text value and a whole version, and a row for
 * every code of the page (the stop included); else null, and the page says it could not load.
 */
export function reviewsSettingsOf(value: unknown): ReviewsSettingsAnswer | null {
  if (!isRecord(value) || !Array.isArray(value['settings'])) return null;
  const rows: ReviewsSetting[] = [];
  for (const row of value['settings'] as unknown[]) {
    if (
      !isRecord(row) ||
      typeof row['code'] !== 'string' ||
      typeof row['value'] !== 'string' ||
      !Number.isInteger(row['version'])
    ) {
      return null;
    }
    rows.push({
      code: row['code'],
      value: row['value'],
      version: row['version'] as number,
      updatedAt: typeof row['updatedAt'] === 'string' ? row['updatedAt'] : null,
      ...reviewOf(row['review']),
    });
  }
  const named = new Set(rows.map((row) => row.code));
  return HISTORY_CODES.every((code) => named.has(code)) ? { settings: rows } : null;
}

/** The history answer checked, newest first as the API sends it; null when malformed. */
export function historyOf(value: unknown): readonly HistoryEntry[] | null {
  if (!isRecord(value) || !Array.isArray(value['history'])) return null;
  const rows: HistoryEntry[] = [];
  for (const row of value['history'] as unknown[]) {
    if (
      !isRecord(row) ||
      typeof row['code'] !== 'string' ||
      typeof row['value'] !== 'string' ||
      typeof row['changedAt'] !== 'string' ||
      !Number.isInteger(row['version']) ||
      typeof row['current'] !== 'boolean'
    ) {
      return null;
    }
    rows.push({
      code: row['code'],
      version: row['version'] as number,
      previousValue: typeof row['previousValue'] === 'string' ? row['previousValue'] : null,
      value: row['value'],
      changedAt: row['changedAt'],
      changedBy: typeof row['changedBy'] === 'string' ? row['changedBy'] : null,
      note: typeof row['note'] === 'string' ? row['note'] : null,
      current: row['current'],
    });
  }
  return rows;
}

/** One live blocked word (GET settings/admin/reviews/blocked-words). */
export interface BlockedWord {
  readonly id: string;
  readonly language: string;
  readonly word: string;
  readonly addedAt: string;
}

/** The blocked words answer checked; null when malformed. */
export function blockedWordsOf(value: unknown): readonly BlockedWord[] | null {
  if (!isRecord(value) || !Array.isArray(value['words'])) return null;
  const rows: BlockedWord[] = [];
  for (const row of value['words'] as unknown[]) {
    if (
      !isRecord(row) ||
      typeof row['id'] !== 'string' ||
      typeof row['language'] !== 'string' ||
      typeof row['word'] !== 'string' ||
      typeof row['addedAt'] !== 'string'
    ) {
      return null;
    }
    rows.push({
      id: row['id'],
      language: row['language'],
      word: row['word'],
      addedAt: row['addedAt'],
    });
  }
  return rows;
}

/** Words typed one per line or separated by commas: trimmed, empty ones dropped. */
export function typedWords(text: string): readonly string[] {
  return text
    .split(/[\n,،]/)
    .map((word) => word.trim())
    .filter((word) => word.length > 0);
}

/** A language code as the API takes it: 2 or 3 lower-case letters. */
export const LANGUAGE_CODE = /^[a-z]{2,3}$/;
/** Words one add may send, and the shortest and longest word (the API checks them again). */
export const WORDS_PER_ADD = 50;
export const WORD_MIN = 2;
export const WORD_MAX = 64;
