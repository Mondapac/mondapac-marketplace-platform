import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { PAYMENTS_STRIPE_EVENT_VIEW } from '../../contracts/permissions';
import {
  listStripeEvents,
  type AdminStripeEventDependencies,
  type StripeEventListInput,
  type StripeEventPage,
  type StripeEventPageFailure,
  type StripeEventRow,
} from '../admin-stripe-event-flow';

export type { StripeEventPage, StripeEventRow };

/**
 * `payments.list-stripe-events` (accounting 1.5): one page of the Stripe events that need a person.
 * Rule: the key `payments.stripe-event.view`, platform admins only.
 */
export class ListStripeEvents extends UseCase<
  StripeEventListInput,
  StripeEventPage,
  StripeEventPageFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'payments.list-stripe-events',
    rule: { kind: 'permissions', allOf: [PAYMENTS_STRIPE_EVENT_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AdminStripeEventDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: StripeEventListInput) {
    return listStripeEvents(this.deps, context, input);
  }
}
