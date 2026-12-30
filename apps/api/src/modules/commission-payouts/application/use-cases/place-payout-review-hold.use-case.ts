import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { EventDelivery } from '../../../../platform/events/event-delivery';
import type { CommissionPayoutsDependencies } from '../commission-payouts-dependencies';
import { placePayoutReviewHold, type PayoutReviewHoldFailure } from '../hold-flow';

interface Input {
  readonly delivery: EventDelivery;
  readonly sellerId: string;
  readonly caseId: string;
}

/** `commission-payouts.place-payout-review-hold`, from the subscription of the same name on `sellers.payout-account-notice-due.v1`: places a system `admin-review` hold on a seller without a payout account, once per case, while the case is in review. Rule `system`. */
export class PlacePayoutReviewHold extends UseCase<
  Input,
  'placed' | 'already-placed' | 'not-in-review',
  PayoutReviewHoldFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.place-payout-review-hold',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CommissionPayoutsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input) {
    return placePayoutReviewHold(this.deps, context, input);
  }
}
