import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type {
  MoneyCheckRequestFailure,
  PaymentsMoneyCheckFacade,
  MoneyCheckDay,
} from '../../contracts/payments-money-check.facade';
import type { MoneyCheckDependencies } from '../money-check-dependencies';
import { checkMoneyDay } from '../money-check-flow';

type Request = Parameters<PaymentsMoneyCheckFacade['checkDay']>[1];

/**
 * `payments.check-money-day`: every movement of the Stripe balance in one day against our books, and back
 * (accounting 1.3). Rule `system`. Test mode only; nothing is corrected.
 */
export class CheckMoneyDay extends UseCase<Request, MoneyCheckDay, MoneyCheckRequestFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'payments.check-money-day',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MoneyCheckDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, request: Request) {
    return checkMoneyDay(this.deps, context, request);
  }
}
