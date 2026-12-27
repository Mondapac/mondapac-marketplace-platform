import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type {
  MoneyCheckRequestFailure,
  PaymentsMoneyCheckFacade,
  MoneySubjectAnswer,
} from '../../contracts/payments-money-check.facade';
import type { MoneyCheckDependencies } from '../money-check-dependencies';
import { lookAtMoneyAgain } from '../money-check-flow';

type Request = Parameters<PaymentsMoneyCheckFacade['lookAgain']>[1];

/**
 * `payments.look-at-money-again`: earlier differences again, both sides read by id
 * (accounting 1.3). Rule `system`. Test mode only; nothing is corrected.
 */
export class LookAtMoneyAgain extends UseCase<
  Request,
  readonly MoneySubjectAnswer[],
  MoneyCheckRequestFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'payments.look-at-money-again',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MoneyCheckDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, request: Request) {
    return lookAtMoneyAgain(this.deps, context, request);
  }
}
