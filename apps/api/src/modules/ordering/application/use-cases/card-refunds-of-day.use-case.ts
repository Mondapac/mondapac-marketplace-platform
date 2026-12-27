import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type {
  CardRefundFact,
  MoneyCheckDayRequest,
  MoneyCheckFailure,
  MoneyCheckPage,
} from '../../contracts/ordering-money-check.facade';
import { isDay, readIf, type MoneyCheckDependencies } from '../money-check-read';

/** `ordering.card-refunds-of-day`: the refunds whose card money went back in a window. */
export class CardRefundsOfDayQuery extends UseCase<
  MoneyCheckDayRequest,
  MoneyCheckPage<CardRefundFact>,
  MoneyCheckFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.card-refunds-of-day',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: MoneyCheckDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, request: MoneyCheckDayRequest) {
    return readIf(isDay(request), this.deps, context, (reader) =>
      reader.cardRefundsOfDay(context.market, request),
    );
  }
}
