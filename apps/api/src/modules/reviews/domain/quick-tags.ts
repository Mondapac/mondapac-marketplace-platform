import type { FieldProblem, Validated } from './rules';

// Quick tags (reviews v2 phase 3, design section 4.1; owner decision of 5 Dec 2026: public). A
// buyer may tap a few ready-made tags while writing a review, with no text. The list is closed and
// code-owned: an admin switches each tag on or off and sets how many one review may carry, and
// the words of each tag in each language come from the site's message catalogues (language
// module). Tags are not free text, so they need no moderation and never hold a review.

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
export type QuickTag = (typeof QUICK_TAGS)[number];

/** The most tags a review can ever carry (the table CHECK); the Market's own number is lower. */
export const MAX_TAGS_PER_REVIEW = QUICK_TAGS.length;

export interface QuickTagRules {
  /** The tags the Market offers today, in the list's order; empty: quick tags are off. */
  readonly offered: readonly QuickTag[];
  /** The most tags one review may carry. */
  readonly max: number;
}

/**
 * The tags as the buyer sends them: a list of offered codes, each once, at most the Market's
 * number. Absent is no tags. Kept in the list's own order, so the same choice is stored the same.
 */
export function validateQuickTags(input: unknown, rules: QuickTagRules): Validated<QuickTag[]> {
  if (input === undefined) return { ok: true, value: [] };
  const problem = (code: string): Validated<QuickTag[]> => ({
    ok: false,
    error: [{ path: 'tags', code } satisfies FieldProblem],
  });
  if (!Array.isArray(input) || !input.every((tag) => typeof tag === 'string')) {
    return problem('type');
  }
  if (input.length === 0) return { ok: true, value: [] };
  if (rules.offered.length === 0) return problem('not-allowed');
  if (!input.every((tag) => (rules.offered as readonly string[]).includes(tag))) {
    return problem('unknown');
  }
  if (new Set(input).size !== input.length) return problem('duplicate');
  if (input.length > rules.max) return problem('too-many');
  return { ok: true, value: QUICK_TAGS.filter((tag) => input.includes(tag)) };
}

/** The tags a reader is shown: those the Market still offers (a tag switched off disappears). */
export const shownTags = (stored: readonly string[], offered: readonly QuickTag[]): QuickTag[] =>
  offered.filter((tag) => stored.includes(tag));
