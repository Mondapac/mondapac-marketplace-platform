import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { SellerOrderReviewState } from '../contracts/reviews.facade';
import { REVIEWS_STATUS_CODE } from '../../settings';
import { windowEndsAt } from '../domain/rules';
import type { FieldIssue } from './failures';
import { activeSettings } from './market-switch';
import type { ReviewsDependencies } from './reviews-dependencies';

// Reviews v2 phase 5: whether a "How was your order?" mail still makes sense for one delivered
// seller order. Notifications asks right before each send, as the system actor; it learns one
// word, never a review, a rating or a setting.

export type ReviewRequestStateFailure =
  | { readonly code: 'validation.failed'; readonly fields: readonly FieldIssue[] }
  | { readonly code: 'reviews.unavailable' };

/** An ISO instant, or null for anything else. */
function instantOf(value: unknown): Temporal.Instant | null {
  if (typeof value !== 'string') return null;
  try {
    return Temporal.Instant.from(value);
  } catch {
    return null;
  }
}

export interface ReviewRequestStateInput {
  readonly accountId?: unknown;
  readonly sellerOrderId?: unknown;
  readonly deliveredAt?: unknown;
}

/**
 * `open` while reviews are `on` (not `internal`, `read-only` or stopped), the review window of the
 * delivery is open and the buyer has neither rated the seller order nor reviewed a product of it;
 * `reviewed` once they did; `closed` otherwise. Read-only.
 */
export async function sellerOrderReviewState(
  deps: ReviewsDependencies,
  context: CallContext,
  input: ReviewRequestStateInput,
): Promise<Result<SellerOrderReviewState, ReviewRequestStateFailure>> {
  const fields: FieldIssue[] = [];
  const accountId =
    typeof input?.accountId === 'string' ? parseId<'Account'>(input.accountId) : null;
  if (accountId === null || !accountId.ok) fields.push({ path: 'accountId', code: 'format' });
  const sellerOrderId =
    typeof input?.sellerOrderId === 'string' ? parseId<'SellerOrder'>(input.sellerOrderId) : null;
  if (sellerOrderId === null || !sellerOrderId.ok) {
    fields.push({ path: 'sellerOrderId', code: 'format' });
  }
  const deliveredAt = instantOf(input?.deliveredAt);
  if (deliveredAt === null) fields.push({ path: 'deliveredAt', code: 'format' });
  if (fields.length > 0 || deliveredAt === null || !accountId?.ok || !sellerOrderId?.ok) {
    return err({ code: 'validation.failed', fields });
  }

  // Only a Market whose reviews are open to everyone: `internal` lets the system actor through as
  // a team caller, and `read-only` takes no new review. The live settings are read in their own
  // unit first (units do not nest).
  const stored = await deps.settings.read(context);
  if (stored === null) return err({ code: 'reviews.unavailable' });
  if ((stored[REVIEWS_STATUS_CODE] ?? 'off') !== 'on') return ok('closed');
  const switched = await activeSettings(deps, context, 'write');
  if (!switched.ok) {
    return switched.error.code === 'reviews.disabled' ? ok('closed') : err(switched.error);
  }
  const settings = switched.value;
  const now = deps.clock.now();
  if (
    Temporal.Instant.compare(now, deliveredAt) < 0 ||
    Temporal.Instant.compare(now, windowEndsAt(deliveredAt, settings.reviewWindowDays)) > 0
  ) {
    return ok('closed');
  }
  const reviewed = await deps.unitOfWork.run(
    context.market,
    async () =>
      ok(
        await deps.reviews.reviewedSellerOrder(
          context.market,
          accountId.value,
          sellerOrderId.value,
        ),
      ),
    { readOnly: true },
  );
  if (!reviewed.ok) return err({ code: 'reviews.unavailable' });
  return ok(reviewed.value ? 'reviewed' : 'open');
}
