import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { PAYMENTS_STRIPE_EVENT_RERUN } from '../../contracts/permissions';
import {
  rerunStripeEvent,
  type AdminStripeEventDependencies,
  type StripeEventInput,
  type StripeEventQueuedView,
  type RerunStripeEventFailure,
} from '../admin-stripe-event-flow';

export type { StripeEventQueuedView };

/**
 * `payments.rerun-stripe-event` (accounting 1.5): puts a failed Stripe event back in the queue; a two-step code given for it, audited.
 * Rule: the key `payments.stripe-event.rerun`, platform admins only.
 */
export class RerunStripeEvent extends UseCase<
  StripeEventInput,
  StripeEventQueuedView,
  RerunStripeEventFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'payments.rerun-stripe-event',
    rule: { kind: 'permissions', allOf: [PAYMENTS_STRIPE_EVENT_RERUN.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AdminStripeEventDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: StripeEventInput) {
    return rerunStripeEvent(this.deps, context, input);
  }
}
