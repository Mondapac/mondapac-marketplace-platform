import type { CallContext, Money, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { AutomaticDiscountLine } from '../../contracts/promotions.facade';
import type { PromotionsFailure } from '../failures';
import type { PromotionsDependencies } from '../promotions-dependencies';
import { automaticDiscount } from '../sale-prices-flow';

/**
 * `promotions.view-automatic-discount`: what a cart gets off its goods without a code and without
 * knowing the customer, so that a guest's cart agrees with the sale prices the site shows (marketing
 * plan PR 2.5). Anonymous: one amount, never which promotions made it. In-process only: the prices
 * come from the caller, never from a browser.
 */
export class ViewAutomaticDiscount extends UseCase<
  { readonly lines: readonly AutomaticDiscountLine[] },
  Money | null,
  PromotionsFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.view-automatic-discount',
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
    input: { readonly lines: readonly AutomaticDiscountLine[] },
  ): Promise<Result<Money | null, PromotionsFailure>> {
    return automaticDiscount(this.deps, context, input.lines);
  }
}
