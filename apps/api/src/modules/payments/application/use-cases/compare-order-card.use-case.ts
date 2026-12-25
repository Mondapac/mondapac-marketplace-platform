import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { CardComparisonFailure, CardComparisonRequest, CardMatch } from '../../contracts';
import { compareOrderCard } from '../card-comparison-flow';
import type { PaymentsDependencies } from '../payments-dependencies';

/**
 * `payments.compare-order-card`: whether an order was paid with a card another account paid with
 * (R16: the check of a friend referral). Rule `system`. Only same, different or unknown is
 * answered; Stripe out of reach is unknown.
 */
export class CompareOrderCard extends UseCase<
  CardComparisonRequest,
  CardMatch,
  CardComparisonFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'payments.compare-order-card',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PaymentsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, request: CardComparisonRequest) {
    return compareOrderCard(this.deps, context, request);
  }
}
