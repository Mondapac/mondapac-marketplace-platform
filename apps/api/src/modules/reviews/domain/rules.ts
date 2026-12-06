import { parsePlainText, Temporal } from '@mondapac/shared-kernel';

// The pure rules of reviews (buyer reviews and ratings package 1; owner decisions N2, N4). No
// number here is a Market's: the windows and the length limits come from Market config
// (`reviews`) and are passed in. Time is only ever added to an instant given by the caller (the
// injected Clock reads "now"); a window is a fixed number of 24-hour days, not a calendar span.

export const REVIEW_STATUSES = [
  'published',
  'held',
  'hidden',
  'removed',
  'deleted-by-author',
] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

/** A seller rating is text-free, so it has no `held` or author-delete state. */
export const SELLER_RATING_STATUSES = ['published', 'hidden', 'removed'] as const;
export type SellerRatingStatus = (typeof SELLER_RATING_STATUSES)[number];

export const SELLER_RATING_REASONS = ['damaged', 'missing-items', 'temperature', 'other'] as const;
export type SellerRatingReason = (typeof SELLER_RATING_REASONS)[number];

/** Whether a review in this status is shown to the public. */
export const isPublic = (status: ReviewStatus): boolean => status === 'published';

/** The author may still change a review that is live (published) or waiting for a human (held). */
export const isEditableStatus = (status: ReviewStatus): boolean =>
  status === 'published' || status === 'held';

const HOURS_PER_DAY = 24;

/** When a window of `days` days that opened at `from` closes. */
export function windowEndsAt(from: Temporal.Instant, days: number): Temporal.Instant {
  return from.add({ hours: days * HOURS_PER_DAY });
}

/**
 * Whether a buyer may still review or rate: from the delivery instant to `days` days after it,
 * both ends included (N4).
 */
export function isWithinReviewWindow(
  deliveredAt: Temporal.Instant,
  now: Temporal.Instant,
  days: number,
): boolean {
  return (
    Temporal.Instant.compare(now, deliveredAt) >= 0 &&
    Temporal.Instant.compare(now, windowEndsAt(deliveredAt, days)) <= 0
  );
}

/** Whether the author may still edit: up to `days` days after the first submit (N4). */
export function isWithinEditWindow(
  firstSubmittedAt: Temporal.Instant,
  now: Temporal.Instant,
  days: number,
): boolean {
  return Temporal.Instant.compare(now, windowEndsAt(firstSubmittedAt, days)) <= 0;
}

export interface FieldProblem {
  readonly path: string;
  readonly code: string;
}

export interface TextLimits {
  readonly titleMaxLength: number;
  readonly bodyMaxLength: number;
}

/**
 * The Market's content rules of a product review (reviews v2 phase 0, PR 1b), over the lengths.
 * Absent: today's behaviour (title and text optional, no minimum, anonymous allowed).
 */
export interface ContentRules extends TextLimits {
  /** `none`: no title (a title sent is refused); `required`: every review has one. */
  readonly titleMode?: 'optional' | 'required' | 'none';
  /** `required-low-stars`: a 1 or 2 star review has a text; `required`: every review has one. */
  readonly textMode?: 'optional' | 'required-low-stars' | 'required';
  /** The shortest title and text a buyer may send (0: none). */
  readonly titleMinLength?: number;
  readonly bodyMinLength?: number;
  /** Whether a buyer may post as "Verified buyer"; false refuses `anonymous: true`. */
  readonly anonymous?: boolean;
}

/** The fields of a review a request sets, for the rules that refuse what was sent. */
export type ContentField = 'title' | 'body' | 'anonymous';
const ALL_FIELDS: ReadonlySet<ContentField> = new Set(['title', 'body', 'anonymous']);

export interface ProductReviewContent {
  readonly rating: number;
  readonly title: string | null;
  readonly body: string | null;
  readonly anonymous: boolean;
}

export type Validated<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: readonly FieldProblem[] };

const isStar = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 5;

/** Characters, as a person counts them (code points), not UTF-16 units or bytes. */
const lengthOf = (text: string): number => Array.from(text).length;

function optionalText(
  input: Record<string, unknown>,
  key: 'title' | 'body',
  max: number,
  problems: FieldProblem[],
): string | null {
  const raw = input[key];
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'string') {
    problems.push({ path: key, code: 'type' });
    return null;
  }
  const text = raw.trim();
  if (text === '') return null;
  if (!parsePlainText(text).ok) {
    problems.push({ path: key, code: 'invisible-character' });
    return null;
  }
  if (lengthOf(text) > max) {
    problems.push({ path: key, code: 'length' });
    return null;
  }
  return text;
}

const asRecord = (input: unknown): Record<string, unknown> =>
  typeof input === 'object' && input !== null && !Array.isArray(input)
    ? (input as Record<string, unknown>)
    : {};

/** Whether the Market's text mode asks for a text with this rating. */
export const textRequired = (mode: ContentRules['textMode'], rating: number): boolean =>
  mode === 'required' || (mode === 'required-low-stars' && rating <= 2);

/**
 * A product review's content as the buyer sends it: rating (required), title, body, anonymous, under
 * the Market's content rules. The rules that refuse what was sent (a title while titles are off, a
 * text below the shortest, anonymous while it is off) apply only to the fields in `sent`: an edit
 * that changes the rating keeps a title written before titles were switched off. The rules that ask
 * for something (a required title or text) apply to the review as it would stand.
 */
export function validateProductReviewInput(
  input: unknown,
  rules: ContentRules,
  sent: ReadonlySet<ContentField> = ALL_FIELDS,
): Validated<ProductReviewContent> {
  const source = asRecord(input);
  const problems: FieldProblem[] = [];
  if (!isStar(source.rating)) problems.push({ path: 'rating', code: 'range' });
  const title = optionalText(source, 'title', rules.titleMaxLength, problems);
  const body = optionalText(source, 'body', rules.bodyMaxLength, problems);
  let anonymous = false;
  if (source.anonymous !== undefined) {
    if (typeof source.anonymous === 'boolean') anonymous = source.anonymous;
    else problems.push({ path: 'anonymous', code: 'type' });
  }
  if (sent.has('title') && title !== null) {
    if (rules.titleMode === 'none') problems.push({ path: 'title', code: 'not-allowed' });
    else if (lengthOf(title) < (rules.titleMinLength ?? 0)) {
      problems.push({ path: 'title', code: 'length' });
    }
  }
  if (sent.has('body') && body !== null && lengthOf(body) < (rules.bodyMinLength ?? 0)) {
    problems.push({ path: 'body', code: 'length' });
  }
  if (sent.has('anonymous') && anonymous && rules.anonymous === false) {
    problems.push({ path: 'anonymous', code: 'not-allowed' });
  }
  if (
    rules.titleMode === 'required' &&
    title === null &&
    !problems.some((p) => p.path === 'title')
  ) {
    problems.push({ path: 'title', code: 'required' });
  }
  if (
    isStar(source.rating) &&
    textRequired(rules.textMode, source.rating) &&
    body === null &&
    !problems.some((p) => p.path === 'body')
  ) {
    problems.push({ path: 'body', code: 'required' });
  }
  if (problems.length > 0) return { ok: false, error: problems };
  return { ok: true, value: { rating: source.rating as number, title, body, anonymous } };
}

export interface SellerRatingContent {
  readonly satisfaction: number;
  /** Null when the Market does not ask the question. */
  readonly asDescribed: boolean | null;
  readonly arrivedOk: boolean | null;
  readonly reasonCode: SellerRatingReason | null;
}

/**
 * The Market's seller rating questions (reviews v2 phase 0, PR 1b). Absent: both asked and every
 * reason offered (today's behaviour).
 */
export interface SellerRatingQuestions {
  readonly askAsDescribed?: boolean;
  readonly askArrivedOk?: boolean;
  /** The "arrived not OK" reasons the Market offers. */
  readonly arrivedReasons?: readonly SellerRatingReason[];
}

/**
 * A seller rating as the buyer sends it (N2): no question about timeliness, courier never rated. A
 * question the Market does not ask is not answered (an answer sent is ignored, so a form that
 * still shows it keeps working); a reason must be one the Market offers.
 */
export function validateSellerRatingInput(
  input: unknown,
  questions: SellerRatingQuestions = {},
): Validated<SellerRatingContent> {
  const source = asRecord(input);
  const problems: FieldProblem[] = [];
  const askAsDescribed = questions.askAsDescribed ?? true;
  const askArrivedOk = questions.askArrivedOk ?? true;
  const offered = questions.arrivedReasons ?? SELLER_RATING_REASONS;
  if (!isStar(source.satisfaction)) problems.push({ path: 'satisfaction', code: 'range' });
  if (askAsDescribed && typeof source.asDescribed !== 'boolean') {
    problems.push({ path: 'asDescribed', code: 'type' });
  }
  if (askArrivedOk && typeof source.arrivedOk !== 'boolean') {
    problems.push({ path: 'arrivedOk', code: 'type' });
  }
  let reasonCode: SellerRatingReason | null = null;
  const rawReason = source.reasonCode;
  if (askArrivedOk && rawReason !== undefined && rawReason !== null) {
    if (typeof rawReason !== 'string' || !(offered as readonly string[]).includes(rawReason)) {
      problems.push({ path: 'reasonCode', code: 'value' });
    } else if (source.arrivedOk === true) {
      problems.push({ path: 'reasonCode', code: 'not-allowed' });
    } else {
      reasonCode = rawReason as SellerRatingReason;
    }
  }
  if (problems.length > 0) return { ok: false, error: problems };
  return {
    ok: true,
    value: {
      satisfaction: source.satisfaction as number,
      asDescribed: askAsDescribed ? (source.asDescribed as boolean) : null,
      arrivedOk: askArrivedOk ? (source.arrivedOk as boolean) : null,
      reasonCode,
    },
  };
}
