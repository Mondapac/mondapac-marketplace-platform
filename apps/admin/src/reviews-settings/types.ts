// Answers and keys of the Market's buyer reviews settings routes (apps/api settings module;
// reviews v2 phase 0). The panel follows what the API answers; it decides nothing.

export const REVIEWS_SETTINGS_VIEW_PERMISSION = 'settings.reviews.view';
export const REVIEWS_SETTINGS_MANAGE_PERMISSION = 'settings.reviews.manage';

export const REVIEWS_SETTINGS_HREF = '/settings/reviews';
export const REVIEWS_SETTINGS_PATH = 'settings/admin/reviews';
export const REVIEWS_STOP_PATH = 'settings/admin/reviews/emergency-stop';
export const REVIEWS_HISTORY_PATH = 'settings/admin/reviews/history';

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

export const STATUS_VALUES = ['off', 'internal', 'read-only', 'on'] as const;
export const PUBLISH_MODE_VALUES = ['publish-clean', 'hold-text', 'hold-all'] as const;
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
} as const satisfies Readonly<Record<string, { min: number; max: number }>>;
export type NumberCode = keyof typeof NUMBER_BOUNDS;
export const NUMBER_CODES = Object.keys(NUMBER_BOUNDS) as readonly NumberCode[];

/** Every code the page saves in one form (the emergency stop is switched on its own). */
export const FORM_CODES = [
  STATUS_CODE,
  PRODUCT_REVIEWS_CODE,
  SELLER_RATINGS_CODE,
  REVIEW_WINDOW_CODE,
  EDIT_WINDOW_CODE,
  TITLE_MAX_CODE,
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
  [TITLE_MAX_CODE]: 'general',
  [BODY_MAX_CODE]: 'general',
  [PUBLISH_MODE_CODE]: 'moderation',
  ...(Object.fromEntries(CHECK_CODES.map((code) => [code, 'moderation'])) as Record<
    (typeof CHECK_CODES)[number],
    'moderation'
  >),
  [CHAR_RUN_CODE]: 'moderation',
  [WORD_SHARE_CODE]: 'moderation',
  [DAILY_CAP_CODE]: 'moderation',
  [SELLER_REPLY_CODE]: 'sellers',
  [REPLY_EDIT_WINDOW_CODE]: 'sellers',
  [REPLY_MAX_CODE]: 'sellers',
  [SELLER_REPORT_CODE]: 'sellers',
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
