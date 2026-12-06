import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { buyerReportPlacement, validateBuyerReportReason } from '../domain/buyer-report';
import { buyerAccountId } from './caller';
import type { ReviewsFailure } from './failures';
import { activeSettings } from './market-switch';
import { PUBLIC_ID } from './read-flow';
import { recordReported } from './review-events';
import type { ReviewsDependencies } from './reviews-dependencies';

// A buyer's report of a review (reviews v2 phase 3, design section 4.4). Any signed-in buyer may
// report a PUBLISHED review once, with a reason from the Market's closed list. The review is never
// hidden by reports. The report waits until the Market's number of buyers has reported the review;
// then the waiting reports open together, the review shows in the Reported tab of the admin queue
// and the moderators get one notice. Not on the buyer's own review, not by a member of the review's
// seller (a store reports through its own panel, where the report opens at once).

const DAY_HOURS = 24;
/**
 * Reports one account may make in 24 hours. A constant until the Market needs another number
 * (FE-20261206-reviews-buyer-report-daily-cap-setting); it bounds a script reporting every review.
 */
export const BUYER_REPORTS_PER_DAY = 20;

export interface BuyerReportInput {
  /** The random public id of the review (the one the public list shows). */
  readonly reviewId?: unknown;
  readonly reasonCode?: unknown;
}

const denied = err({ code: 'access.denied' } as const);

/**
 * `POST`: idempotent per account (a second report of the same review by the same buyer changes
 * nothing and gets the same answer). The answer never says whether the review reached the queue.
 */
export async function reportReviewAsBuyer(
  deps: ReviewsDependencies,
  context: CallContext,
  input: BuyerReportInput,
): Promise<Result<{ readonly reported: true }, ReviewsFailure>> {
  const accountId = buyerAccountId(context);
  if (accountId === null) return denied;
  const switched = await activeSettings(deps, context, 'write');
  if (!switched.ok) return switched;
  const settings = switched.value;
  if (!settings.buyerReport) return err({ code: 'reviews.disabled' });
  const publicId =
    typeof input?.reviewId === 'string' && PUBLIC_ID.test(input.reviewId) ? input.reviewId : null;
  if (publicId === null) return err({ code: 'reviews.not-found' });
  const reason = validateBuyerReportReason(input, settings.buyerReportReasons);
  if (!reason.ok) return err({ code: 'validation.failed', fields: reason.error });

  const looked = await deps.unitOfWork.run(
    context.market,
    async () => ok(await deps.reviews.findPublishedByPublicId(context.market, publicId)),
    { readOnly: true },
  );
  if (!looked.ok) return err({ code: 'reviews.unavailable' });
  const review = looked.value;
  if (review === null) return err({ code: 'reviews.not-found' });
  if (review.accountId === accountId) return err({ code: 'reviews.own-review' });
  // Facade-backed, so asked outside any unit (a failure to answer fails the request closed).
  if (await deps.affinity.isTiedToSeller(context, accountId, review.sellerId)) {
    return err({ code: 'reviews.own-store' });
  }

  const now = deps.clock.now();
  return deps.unitOfWork.run<{ readonly reported: true }, ReviewsFailure>(
    context.market,
    async () => {
      // The lock orders two buyers' reports of one review, so the number is crossed exactly once.
      if (!(await deps.reviews.lockPublishedReview(context.market, review.id))) {
        return err({ code: 'reviews.not-found' } as const);
      }
      const before = await deps.reviews.reportStateOf(context.market, review.id);
      const placement = buyerReportPlacement({
        openReports: before.open,
        waitingReports: before.waiting + 1,
        threshold: settings.buyerReportThreshold,
      });
      const reportId = deps.ids.next<'ReviewReport'>();
      const inserted = await deps.reviews.insertReportIfAbsent(context.market, {
        id: reportId,
        reviewId: review.id,
        reporterAccountId: accountId,
        reasonCode: reason.value,
        createdAt: now,
        status: placement === 'open' ? 'open' : 'waiting',
      });
      // A second report by the same buyer changes nothing (and is not counted again).
      if (!inserted) return ok({ reported: true } as const);
      // The limit counts the report just made; over it the unit ends with an error and rolls back.
      const recent = await deps.reviews.countReportsSince(
        context.market,
        accountId,
        now.subtract({ hours: DAY_HOURS }),
      );
      if (recent > BUYER_REPORTS_PER_DAY) return err({ code: 'reviews.rate-limited' } as const);
      if (placement === 'escalate') {
        await deps.reviews.openWaitingReports(context.market, review.id);
        await recordReported(deps, context, review.id, reportId, now);
      }
      return ok({ reported: true } as const);
    },
  );
}
