import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { RecentlyHelpfulPage } from '../contracts/reviews.facade';
import { MAX_RECENTLY_HELPFUL_PAGE } from '../contracts/reviews.facade';
import { REVIEWS_STATUS_CODE } from '../../settings';
import type { FieldIssue } from './failures';
import type { ReviewsDependencies } from './reviews-dependencies';

// Reviews v2 phase 5b: the "your review was marked helpful N times" notice. Notifications asks, as
// the system actor, which published reviews got a helpful vote lately and how many votes each has
// now; it learns ids and a count, never a text, a voter or a setting.

export type RecentlyHelpfulFailure =
  | { readonly code: 'validation.failed'; readonly fields: readonly FieldIssue[] }
  | { readonly code: 'reviews.unavailable' };

export interface RecentlyHelpfulInput {
  readonly since?: unknown;
  readonly after?: unknown;
  readonly limit?: unknown;
}

function instantOf(value: unknown): Temporal.Instant | null {
  if (typeof value !== 'string') return null;
  try {
    return Temporal.Instant.from(value);
  } catch {
    return null;
  }
}

/**
 * One page of the published reviews with an author that got a helpful vote at or after `since`,
 * in id order. An empty last page while reviews are not `on` for everyone (`internal`,
 * `read-only`, off or stopped): nobody is told while buyers cannot see the reviews. Read-only.
 */
export async function recentlyHelpfulReviews(
  deps: ReviewsDependencies,
  context: CallContext,
  input: RecentlyHelpfulInput,
): Promise<Result<RecentlyHelpfulPage, RecentlyHelpfulFailure>> {
  const fields: FieldIssue[] = [];
  const since = instantOf(input?.since);
  if (since === null) fields.push({ path: 'since', code: 'format' });
  let after: Id<'ProductReview'> | null = null;
  if (input?.after !== undefined && input.after !== null) {
    const parsed = typeof input.after === 'string' ? parseId<'ProductReview'>(input.after) : null;
    if (parsed === null || !parsed.ok) fields.push({ path: 'after', code: 'format' });
    else after = parsed.value;
  }
  const limit = input?.limit ?? MAX_RECENTLY_HELPFUL_PAGE;
  if (
    typeof limit !== 'number' ||
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > MAX_RECENTLY_HELPFUL_PAGE
  ) {
    fields.push({ path: 'limit', code: 'range' });
  }
  if (fields.length > 0 || since === null || typeof limit !== 'number') {
    return err({ code: 'validation.failed', fields });
  }

  const stored = await deps.settings.read(context);
  if (stored === null) return err({ code: 'reviews.unavailable' });
  if ((stored[REVIEWS_STATUS_CODE] ?? 'off') !== 'on') return ok({ items: [], next: null });

  const rows = await deps.unitOfWork.run(
    context.market,
    async () =>
      ok(await deps.reviews.recentlyHelpfulReviews(context.market, { since, after, limit })),
    { readOnly: true },
  );
  if (!rows.ok) return err({ code: 'reviews.unavailable' });
  const items = rows.value;
  const last = items.at(-1);
  return ok({ items, next: items.length === limit && last !== undefined ? last.reviewId : null });
}
