import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type {
  CardPaymentFact,
  CardPaymentsOfDayRequest,
  MoneyCheckFailure,
  MoneyCheckPage,
} from '../../contracts/ordering-money-check.facade';
import { isPaymentsDay, readIf, type MoneyCheckDependencies } from '../money-check-read';

/** `ordering.card-payments-of-day`: the orders whose card money was taken in a window. */
export class CardPaymentsOfDayQuery extends UseCase<
  CardPaymentsOfDayRequest,
  MoneyCheckPage<CardPaymentFact>,
  MoneyCheckFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.card-payments-of-day',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MoneyCheckDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, request: CardPaymentsOfDayRequest) {
    return readIf(isPaymentsDay(request), this.deps, context, (reader) =>
      reader.cardPaymentsOfDay(context.market, request),
    );
  }
}
