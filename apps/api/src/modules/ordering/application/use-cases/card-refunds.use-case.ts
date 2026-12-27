import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type {
  CardRefundFact,
  MoneyCheckFailure,
  MoneyCheckNamedRequest,
} from '../../contracts/ordering-money-check.facade';
import { isNamed, readIf, type MoneyCheckDependencies } from '../money-check-read';

/** `ordering.card-refunds`: the card part of these refunds, by our id or Stripe's. */
export class CardRefundsQuery extends UseCase<
  MoneyCheckNamedRequest,
  readonly CardRefundFact[],
  MoneyCheckFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'ordering.card-refunds',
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
      reader.cardRefunds(context.market, request),
    );
  }
}
