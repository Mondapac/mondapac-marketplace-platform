import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { EventDelivery } from '../../../../platform/events/event-delivery';
import type { CommissionPayoutsDependencies } from '../commission-payouts-dependencies';
import { placePayoutReportHold, type HoldEventFailure } from '../hold-flow';

interface Input {
  readonly delivery: EventDelivery;
  readonly sellerId: string;
  readonly reportId: string;
}

/** `commission-payouts.place-payout-report-hold`, from the subscription of the same name on `payments.payout-account-change-reported.v1`: places a system `admin-review` hold on a seller whose owner says that a change of the payout account was not theirs, once per report. Rule `system`. */
export class PlacePayoutReportHold extends UseCase<
  Input,
  'placed' | 'already-placed',
  HoldEventFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.place-payout-report-hold',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CommissionPayoutsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input) {
    return placePayoutReportHold(this.deps, context, input);
  }
}
