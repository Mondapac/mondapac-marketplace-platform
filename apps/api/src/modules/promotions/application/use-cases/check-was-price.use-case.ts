import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { PromotionsFailure } from '../failures';
import type { PromotionsDependencies } from '../promotions-dependencies';
import { checkWasPrice, type WasPriceAskInput } from '../read-flow';

interface Input {
  readonly asks: readonly WasPriceAskInput[];
}

/**
 * `promotions.check-was-price`: may each of these priced units (an Offer's Variant) show a
 * struck-through earlier price? Answered in the order asked. Yes only if it sold at that price on at least the Market's minimum of days in the
 * Market's window (AU 28 of the last 90), as `pricing` measures it, less the days a sale ran on it. The system decides; no seller
 * input reaches the answer. Anonymous: cards and the product page ask. Unknown history is "not eligible".
 */
export class CheckWasPrice extends UseCase<
  Input,
  readonly boolean[],
  PromotionsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.check-was-price',
    rule: { kind: 'anonymous' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PromotionsDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: Input,
  ): Promise<Result<readonly boolean[], PromotionsFailure>> {
    return checkWasPrice(this.deps, context, input.asks);
  }
}
