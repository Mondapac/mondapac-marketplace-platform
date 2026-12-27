import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type {
  MoneyCheckRequestFailure,
  PaymentsMoneyCheckFacade,
} from '../../contracts/payments-money-check.facade';
import type { MoneyCheckDependencies } from '../money-check-dependencies';
import { recordMissedTransfers } from '../money-check-flow';

type Request = Parameters<PaymentsMoneyCheckFacade['recordTransfers']>[1];

/**
 * `payments.record-missed-transfers`: transfers of ours the money check found at Stripe and whose
 * event never came, recorded as the event would have done it (accounting 1.3). Rule `system`. Test
 * mode only.
 */
export class RecordMissedTransfers extends UseCase<
  Request,
  { readonly recorded: number },
  MoneyCheckRequestFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'payments.record-missed-transfers',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MoneyCheckDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, request: Request) {
    return recordMissedTransfers(this.deps, context, request);
  }
}
