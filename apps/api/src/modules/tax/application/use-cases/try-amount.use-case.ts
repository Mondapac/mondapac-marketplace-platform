import type { CallContext } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { TAX_STRATEGY_VIEW } from '../../contracts/permissions';
import type { TaxDependencies } from '../tax-dependencies';
import { type RateVersionFailure } from '../rate-version-flow';
import { tryAmount, type TryAmountAnswer } from '../try-amount-flow';

export type { TriedAmount, TryAmountAnswer } from '../try-amount-flow';

/** `tax.try-amount`: works out the tax of one amount; stores nothing. */
export class TryAmount extends UseCase<
  Readonly<Record<string, unknown>>,
  TryAmountAnswer,
  RateVersionFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'tax.try-amount',
    rule: { kind: 'permissions', allOf: [TAX_STRATEGY_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: TaxDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Readonly<Record<string, unknown>>) {
    return tryAmount(this.deps, context, input);
  }
}
