import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type {
  CardPaymentFact,
  MoneyCheckFailure,
  MoneyCheckNamedRequest,
} from '../../contracts/ordering-money-check.facade';
import { isNamed, readIf, type MoneyCheckDependencies } from '../money-check-read';

/** `ordering.card-payments`: the card payments of these orders or PaymentIntents. */
export class CardPaymentsQuery extends UseCase<
  MoneyCheckNamedRequest,
  readonly CardPaymentFact[],
  MoneyCheckFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.card-payments',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MoneyCheckDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, request: MoneyCheckNamedRequest) {
    return readIf(isNamed(request), this.deps, context, (reader) =>
      reader.cardPayments(context.market, request),
    );
  }
}
