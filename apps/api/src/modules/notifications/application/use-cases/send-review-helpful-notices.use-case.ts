import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, IdGenerator, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { ReviewsFacade } from '../../../reviews';
import { CUSTOMER_REVIEW_HELPFUL, NOTICES_PER_CUSTOMER } from '../../domain/in-app-notice';
import type { InAppNoticeRepository } from '../ports/in-app-notice.repository';
import type { ReviewHelpfulNoticeRepository } from '../ports/review-helpful-notice.repository';

const DAY_MS = 24 * 60 * 60 * 1000;
/** A buyer hears about one review at most once in this many days. */
export const REVIEW_HELPFUL_NOTICE_EVERY_DAYS = 7;
/** Votes this recent are looked at: a week and a day, so a missed daily run loses nothing. */
export const REVIEW_HELPFUL_LOOKBACK_DAYS = 8;
/** Reviews read per page, and pages per run; the next run continues. */
export const REVIEW_HELPFUL_PAGE_SIZE = 500;
export const MAX_REVIEW_HELPFUL_PAGES = 10;

export interface ReviewHelpfulNoticeDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly notices: InAppNoticeRepository;
  readonly helpful: ReviewHelpfulNoticeRepository;
  readonly reviews: ReviewsFacade;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}

export interface SendReviewHelpfulNoticesOutput {
  readonly told: number;
  readonly unchanged: number;
}

export type SendReviewHelpfulNoticesFailure =
  { readonly code: 'access.denied' } | { readonly code: 'notifications.review-helpful-failed' };

/**
 * `notifications.send-review-helpful-notices` (reviews v2 phase 5b; rule `system`, run once a day
 * by the job `notifications.review-helpful-notices` for each hosted Market): the buyer's in-account
 * notice "your review of {product} was marked helpful N times". Reviews names the published
 * reviews voted helpful in the last days, with the author and the count now (none while reviews
 * are not `on`). A buyer is told only when the count grew since they were last told, and at most
 * once a week per review. The record is moved in the same unit as the notice is written, so
 * overlapping runs tell once. Ids and a count only; the notice names no voter. In-account only:
 * no mail, so no marketing consent is needed.
 */
export class SendReviewHelpfulNotices extends UseCase<
  Record<string, never>,
  SendReviewHelpfulNoticesOutput,
  SendReviewHelpfulNoticesFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'notifications.send-review-helpful-notices',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('SendReviewHelpfulNotices');

  constructor(
    gate: UseCaseGate,
    private readonly deps: ReviewHelpfulNoticeDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
  ): Promise<Result<SendReviewHelpfulNoticesOutput, SendReviewHelpfulNoticesFailure>> {
    if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
    const { market } = context;
    const { reviews, helpful, notices, unitOfWork, ids, clock } = this.deps;
    const now = clock.now();
    const since = now.subtract({ milliseconds: REVIEW_HELPFUL_LOOKBACK_DAYS * DAY_MS });
    const notBefore = now.subtract({ milliseconds: REVIEW_HELPFUL_NOTICE_EVERY_DAYS * DAY_MS });
    let told = 0;
    let unchanged = 0;
    let after: Id<'ProductReview'> | null = null;

    for (let page = 0; page < MAX_REVIEW_HELPFUL_PAGES; page += 1) {
      const read = await reviews.recentlyHelpfulReviews(context, {
        since,
        after,
        limit: REVIEW_HELPFUL_PAGE_SIZE,
      });
      if (!read.ok) return this.#failed(context, `reviews:${read.error.code}`);
      const items = read.value.items;
      const known = await unitOfWork.run(
        market,
        async () =>
          ok(
            await helpful.notified(
              market,
              items.map((item) => item.reviewId),
            ),
          ),
        { readOnly: true },
      );
      if (!known.ok) return this.#failed(context, 'read-refused');
      for (const item of items) {
        const last = known.value.get(item.reviewId);
        if (
          last !== undefined &&
          (last.count >= item.helpfulCount ||
            last.at.epochMilliseconds > notBefore.epochMilliseconds)
        ) {
          unchanged += 1;
          continue;
        }
        const owner = { audience: 'customer' as const, accountId: item.accountId };
        const written = await unitOfWork.run(market, async () => {
          const taken = await helpful.record(
            market,
            item.reviewId,
            item.helpfulCount,
            now,
            notBefore,
          );
          if (!taken) return ok(false);
          await notices.add(market, [
            {
              id: ids.next<'InAppNotice'>(),
              owner,
              kind: CUSTOMER_REVIEW_HELPFUL,
              params: {
                reviewId: item.reviewId,
                productId: item.productId,
                count: item.helpfulCount,
              },
              createdAt: now,
            },
          ]);
          await notices.trim(market, owner, NOTICES_PER_CUSTOMER, CUSTOMER_REVIEW_HELPFUL);
          return ok(true);
        });
        if (!written.ok) return this.#failed(context, 'write-refused');
        if (written.value) told += 1;
        else unchanged += 1;
      }
      if (read.value.next === null) break;
      after = read.value.next;
    }
    return ok({ told, unchanged });
  }

  #failed(context: CallContext, reason: string) {
    // Codes only: never an account or a review.
    this.#logger.warn({
      msg: 'notifications.review-helpful-failed',
      reason,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return err({ code: 'notifications.review-helpful-failed' as const });
  }
}
