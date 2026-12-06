import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { OrderingFacade } from '../../../ordering';
import type { NotificationsPolicy } from '../ports/notifications-policy';
import type { ReviewRequestRepository } from '../ports/review-request.repository';

export interface RecordReviewRequestDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly ordering: OrderingFacade;
  readonly requests: ReviewRequestRepository;
  readonly policy: NotificationsPolicy;
  readonly clock: Clock;
}

export interface RecordReviewRequestInput {
  readonly orderId: string;
  readonly sellerOrderId: string;
}

export type RecordReviewRequestOutcome = 'recorded' | 'already-recorded' | 'skipped';

export type RecordReviewRequestFailure =
  { readonly code: 'access.denied' } | { readonly code: 'notifications.review-request-failed' };

/**
 * `notifications.record-review-request` (reviews v2 phase 5; rule `system`, run by the subscriber
 * of `ordering.seller-order-delivered.v1`): keeps a delivered seller order for the "How was your
 * order?" mail. The buyer and the delivery instant come from ordering's facts of that seller
 * order (ids and instants are all that is kept). Nothing is kept while the Market's mail is off,
 * or, in `test` mode, for a buyer who is not a test account. A seller order is kept once: a
 * repeated delivery changes nothing. A seller order whose facts ordering cannot give (not
 * delivered, or placed before tax was recorded) is skipped.
 */
export class RecordReviewRequest extends UseCase<
  RecordReviewRequestInput,
  RecordReviewRequestOutcome,
  RecordReviewRequestFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'notifications.record-review-request',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('RecordReviewRequest');

  constructor(
    gate: UseCaseGate,
    private readonly deps: RecordReviewRequestDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: RecordReviewRequestInput,
  ): Promise<Result<RecordReviewRequestOutcome, RecordReviewRequestFailure>> {
    if (context.actor.kind !== 'system') return err({ code: 'access.denied' });
    const settings = this.deps.policy.reviewRequests(context.market);
    if (settings === null || settings.mode === 'off') return ok('skipped');
    const facts = await this.deps.ordering.deliveredSellerOrderFacts(context, {
      orderId: input.orderId,
      sellerOrderId: input.sellerOrderId,
    });
    if (!facts.ok) {
      if (
        facts.error.code === 'ordering.facts-unavailable' ||
        facts.error.code === 'ordering.order-not-found'
      ) {
        return ok('skipped');
      }
      this.#warn(context, facts.error.code);
      return err({ code: 'notifications.review-request-failed' });
    }
    const { customerAccountId, sellerOrderId, deliveredAt } = facts.value;
    if (settings.mode === 'test' && !settings.testAccountIds.includes(customerAccountId)) {
      return ok('skipped');
    }
    const recorded = await this.deps.unitOfWork.run(context.market, async () =>
      ok(
        await this.deps.requests.record(
          context.market,
          { sellerOrderId, accountId: customerAccountId, deliveredAt },
          this.deps.clock.now(),
        ),
      ),
    );
    if (!recorded.ok) {
      this.#warn(context, 'record-refused');
      return err({ code: 'notifications.review-request-failed' });
    }
    return ok(recorded.value ? 'recorded' : 'already-recorded');
  }

  #warn(context: CallContext, cause: string): void {
    this.#logger.warn({
      msg: 'notifications.review-request.record-failed',
      marketId: context.market.marketId,
      correlationId: context.correlationId,
      cause,
    });
  }
}
