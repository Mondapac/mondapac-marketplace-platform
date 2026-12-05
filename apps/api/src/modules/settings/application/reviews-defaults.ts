import type { DefaultOf } from './settings-flow';
import {
  REVIEWS_BODY_MAX_CODE,
  REVIEWS_DAILY_CAP_CODE,
  REVIEWS_EDIT_WINDOW_CODE,
  REVIEWS_REPEATED_CHAR_RUN_CODE,
  REVIEWS_REPEATED_WORD_SHARE_CODE,
  REVIEWS_REPLY_EDIT_WINDOW_CODE,
  REVIEWS_REPLY_MAX_CODE,
  REVIEWS_REVIEW_WINDOW_CODE,
  REVIEWS_TITLE_MAX_CODE,
} from '../domain/definitions';

/** The part of a Market's `reviews` config whose numbers are the initial values of the settings. */
export interface ReviewsConfigNumbers {
  readonly reviewWindowDays: number;
  readonly editWindowDays: number;
  readonly maxSubmissionsPerAccountPerDay: number;
  readonly titleMaxLength: number;
  readonly bodyMaxLength: number;
  readonly replyEditWindowDays: number;
  readonly replyMaxLength: number;
  readonly autoChecks: {
    readonly repeatedCharRun: number;
    readonly repeatedWordShareBps: number;
  };
}

/**
 * The initial value of each reviews number setting in one Market: its Market config value (the
 * value in force while the setting has no row; reviews reads config the same way). A Market without
 * a `reviews` section, and every other code, falls back to the definition's default.
 */
export function reviewsDefaultOf(config: ReviewsConfigNumbers | undefined): DefaultOf {
  if (config === undefined) return () => undefined;
  const values: Readonly<Record<string, number>> = {
    [REVIEWS_REVIEW_WINDOW_CODE]: config.reviewWindowDays,
    [REVIEWS_EDIT_WINDOW_CODE]: config.editWindowDays,
    [REVIEWS_DAILY_CAP_CODE]: config.maxSubmissionsPerAccountPerDay,
    [REVIEWS_TITLE_MAX_CODE]: config.titleMaxLength,
    [REVIEWS_BODY_MAX_CODE]: config.bodyMaxLength,
    [REVIEWS_REPLY_EDIT_WINDOW_CODE]: config.replyEditWindowDays,
    [REVIEWS_REPLY_MAX_CODE]: config.replyMaxLength,
    [REVIEWS_REPEATED_CHAR_RUN_CODE]: config.autoChecks.repeatedCharRun,
    // The setting is a whole percent; the config is basis points.
    [REVIEWS_REPEATED_WORD_SHARE_CODE]: Math.round(config.autoChecks.repeatedWordShareBps / 100),
  };
  return (code) => (code in values ? String(values[code]) : undefined);
}
