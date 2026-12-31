import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { PAYMENTS_STRIPE_EVENT_REVIEW } from '../../contracts/permissions';

/**
 * `payments.stripe-event-review-probe`: asks the gate whether the caller holds the key
 * `payments.stripe-event.review`. It reads and writes nothing. The page Stripe events calls it to name the row actions
 * the caller may run (the row Actions menu); `access.denied` means "no". The action itself checks
 * its key again when it runs.
 */
export class StripeEventReviewProbe extends UseCase<
  Record<string, never>,
  { readonly held: true },
  { readonly code: 'access.denied' }
> {
  static override readonly access: AccessDeclaration = {
    name: 'payments.stripe-event-review-probe',
    rule: { kind: 'permissions', allOf: [PAYMENTS_STRIPE_EVENT_REVIEW.key] },
  };

  constructor(gate: UseCaseGate) {
    super(gate);
  }

  protected handle(
    context: CallContext,
  ): Promise<Result<{ readonly held: true }, { readonly code: 'access.denied' }>> {
    void context;
    return Promise.resolve(ok({ held: true }));
  }
}
