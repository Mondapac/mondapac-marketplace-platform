import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { PAYMENTS_STRIPE_EVENT_VIEW } from '../../contracts/permissions';
import {
  viewStripeEvent,
  type AdminStripeEventDependencies,
  type StripeEventInput,
  type StripeEventDetail,
  type StripeEventPageFailure,
} from '../admin-stripe-event-flow';

export type { StripeEventDetail };

/**
 * `payments.view-stripe-event` (accounting 1.5): one Stripe event and who ran it again.
 * Rule: the key `payments.stripe-event.view`, platform admins only.
 */
export class ViewStripeEvent extends UseCase<
  StripeEventInput,
  StripeEventDetail,
  StripeEventPageFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'payments.view-stripe-event',
    rule: { kind: 'permissions', allOf: [PAYMENTS_STRIPE_EVENT_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AdminStripeEventDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: StripeEventInput) {
    return viewStripeEvent(this.deps, context, input);
  }
}
