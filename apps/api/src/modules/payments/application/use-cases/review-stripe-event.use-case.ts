import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { PAYMENTS_STRIPE_EVENT_REVIEW } from '../../contracts/permissions';
import {
  reviewStripeEvent,
  type AdminStripeEventDependencies,
  type ReviewStripeEventFailure,
  type ReviewStripeEventInput,
  type StripeEventReviewedView,
} from '../admin-stripe-event-flow';

export type { StripeEventReviewedView };

/**
 * `payments.review-stripe-event`: marks a refused card payment event as reviewed, once, with a note;
 * audited. Rule: the key `payments.stripe-event.review`, platform admins only.
 */
export class ReviewStripeEvent extends UseCase<
  ReviewStripeEventInput,
  StripeEventReviewedView,
  ReviewStripeEventFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'payments.review-stripe-event',
    rule: { kind: 'permissions', allOf: [PAYMENTS_STRIPE_EVENT_REVIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AdminStripeEventDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: ReviewStripeEventInput) {
    return reviewStripeEvent(this.deps, context, input);
  }
}
