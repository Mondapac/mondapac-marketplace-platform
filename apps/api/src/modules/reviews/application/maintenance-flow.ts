import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { REVIEWS_STATUS_CODE } from '../../settings';
import type { FieldIssue } from './failures';
import { crossedArrivalLimit } from '../domain/seller-overlap';
import type { StoredSellerSummary } from './ports/review.repository';
import { recordSellerAlert } from './review-events';
import type { ReviewsDependencies } from './reviews-dependencies';

// The system's two jobs in reviews: rebuild the summaries from the source tables (worker), and
// drop the author link of a deleted account (owner decision N11).

export type MaintenanceFailure =
  | { readonly code: 'validation.failed'; readonly fields: readonly FieldIssue[] }
  | { readonly code: 'reviews.unavailable' };

/** Subjects per unit: short transactions, so the repair never blocks the write path. */
export const REBUILD_BATCH = 100;

/**
 * Repairs every summary of the Market from the published reviews and ratings; a no-op while
 * reviews are off. The subjects are listed in one read-only unit, then rebuilt in batches, each
 * in its own short unit that writes only the rows whose numbers changed. Safe to run twice and
 * concurrently: each batch recomputes from the source rows and writes the same numbers.
 */
export async function rebuildSummaries(
  deps: ReviewsDependencies,
  context: CallContext,
): Promise<Result<{ readonly rebuilt: number }, MaintenanceFailure>> {
  const now = deps.clock.now();
  const settings = deps.policy.settings(context.market);
  if (settings === null) return err({ code: 'reviews.unavailable' });
  // The live settings in their own unit first (units do not nest). Summaries are rebuilt in
  // every status but off; the emergency stop hides them, it does not stop their repair.
  const live = await deps.settings.read(context);
  if (live === null) return err({ code: 'reviews.unavailable' });
  if ((live[REVIEWS_STATUS_CODE] ?? 'off') === 'off') return ok({ rebuilt: 0 });
  const listed = await deps.unitOfWork.run(
    context.market,
    async () => ok(await deps.reviews.summarySubjects(context.market)),
    { readOnly: true },
  );
  if (!listed.ok) return err({ code: 'reviews.unavailable' });

  const subjects = [
    ...listed.value.products.map((id) => ({ kind: 'product' as const, id })),
    ...listed.value.sellers.map((id) => ({ kind: 'seller' as const, id })),
  ];
  let rebuilt = 0;
  for (let from = 0; from < subjects.length; from += REBUILD_BATCH) {
    const batch = subjects.slice(from, from + REBUILD_BATCH);
    const done = await deps.unitOfWork.run<number, MaintenanceFailure>(context.market, async () => {
      const sellers = batch.flatMap((s) => (s.kind === 'seller' ? [s.id] : []));
      // The stored seller numbers before the rebuild, to tell the admins about a seller whose share
      // of "did not arrive in good order" has just crossed the limit (once, not on every rebuild).
      const before = new Map<string, StoredSellerSummary | null>();
      for (const sellerId of sellers) {
        before.set(sellerId, await deps.reviews.readSellerSummary(context.market, sellerId));
      }
      const written = await deps.reviews.rebuildSummaries(
        context.market,
        { products: batch.flatMap((s) => (s.kind === 'product' ? [s.id] : [])), sellers },
        now,
      );
      for (const sellerId of sellers) {
        const after = await deps.reviews.readSellerSummary(context.market, sellerId);
        if (crossedArrivalLimit(before.get(sellerId) ?? null, after)) {
          await recordSellerAlert(deps, context, sellerId, 'arrival-problems', now);
        }
      }
      return ok(written);
    });
    if (!done.ok) return done;
    rebuilt += done.value;
  }
  return ok({ rebuilt });
}

/**
 * Detaches a deleted account from its reviews and ratings: the account id goes to null, the
 * rating and the text stay, and the review shows as "Former customer". It works whether reviews
 * are on or off: a person's wish to be forgotten does not wait for a switch. Idempotent.
 */
export async function detachAuthor(
  deps: ReviewsDependencies,
  context: CallContext,
  input: { readonly accountId?: unknown },
): Promise<Result<{ readonly reviews: number; readonly ratings: number }, MaintenanceFailure>> {
  const accountId =
    typeof input?.accountId === 'string' ? parseId<'Account'>(input.accountId) : null;
  if (accountId === null || !accountId.ok) {
    return err({ code: 'validation.failed', fields: [{ path: 'accountId', code: 'format' }] });
  }
  return deps.unitOfWork.run<
    { readonly reviews: number; readonly ratings: number },
    MaintenanceFailure
  >(context.market, async () => {
    // Reviews v2 phase 6: the person's photos go (their face or home may show), before the reviews
    // lose the account id that finds them. The sweep deletes the files.
    await deps.photos.markDeleting(
      context.market,
      { accountId: accountId.value },
      deps.clock.now(),
    );
    return ok(await deps.reviews.detachAccount(context.market, accountId.value));
  });
}
