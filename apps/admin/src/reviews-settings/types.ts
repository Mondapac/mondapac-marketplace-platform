// The Market's buyer reviews switch (apps/api reviews module, `reviews/admin/settings`): off or
// active, when it last changed, and the review rules of the Market config, read-only. The panel
// shows what the API answers; it decides nothing.

export const REVIEWS_SETTINGS_PATH = 'reviews/admin/settings';
export const REVIEWS_SETTINGS_HREF = '/settings/reviews';
export const REVIEWS_SETTINGS_VIEW_PERMISSION = 'reviews.settings.view';
/** Protected: a change asks for a fresh two-step code (`reviews.settings.change`). */
export const REVIEWS_SETTINGS_MANAGE_PERMISSION = 'reviews.settings.manage';

export type ReviewsStatus = 'off' | 'active';

export interface ReviewRules {
  readonly reviewWindowDays: number;
  readonly editWindowDays: number;
  readonly maxSubmissionsPerAccountPerDay: number;
  readonly maxHelpfulVotesPerAccountPerDay: number;
  readonly titleMaxLength: number;
  readonly bodyMaxLength: number;
  readonly replyMaxLength: number;
  readonly replyEditWindowDays: number;
  readonly sellerRatingMinCount: number;
  readonly blockedTerms: readonly string[];
}

export interface ReviewsSettings {
  readonly status: ReviewsStatus;
  /** ISO instant of the last switch; null while the Market has never been switched. */
  readonly updatedAt: string | null;
  /** Null when the Market config has no review rules: reviews stay unavailable. */
  readonly rules: ReviewRules | null;
}

const RULE_NUMBERS = [
  'reviewWindowDays',
  'editWindowDays',
  'maxSubmissionsPerAccountPerDay',
  'maxHelpfulVotesPerAccountPerDay',
  'titleMaxLength',
  'bodyMaxLength',
  'replyMaxLength',
  'replyEditWindowDays',
  'sellerRatingMinCount',
] as const;

function rulesOf(value: unknown): ReviewRules | null {
  if (typeof value !== 'object' || value === null) return null;
  const record = value as Record<string, unknown>;
  for (const key of RULE_NUMBERS) {
    const n = record[key];
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 0) return null;
  }
  const terms = record.blockedTerms;
  if (!Array.isArray(terms) || !terms.every((term) => typeof term === 'string')) return null;
  return {
    ...(Object.fromEntries(RULE_NUMBERS.map((key) => [key, record[key]])) as Record<
      (typeof RULE_NUMBERS)[number],
      number
    >),
    blockedTerms: terms as string[],
  };
}

/** The answer of the GET and PUT routes, or null when it is not one. */
export function reviewsSettingsOf(body: unknown): ReviewsSettings | null {
  if (typeof body !== 'object' || body === null) return null;
  const { status, updatedAt, rules } = body as Record<string, unknown>;
  if (status !== 'off' && status !== 'active') return null;
  return {
    status,
    updatedAt: typeof updatedAt === 'string' ? updatedAt : null,
    rules: rulesOf(rules),
  };
}
