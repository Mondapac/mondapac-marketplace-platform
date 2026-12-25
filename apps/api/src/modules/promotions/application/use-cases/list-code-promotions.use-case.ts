import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { COMMISSION_PAYOUTS_SETTLEMENT_VIEW } from '../../../commission-payouts';
import { PROMOTIONS_PROMOTION_MANAGE } from '../../contracts/permissions';
import type {
  DiscountCostFailure,
  PromotionCodeKind,
} from '../../contracts/promotions-reporting.facade';
import {
  codePromotions,
  type CodePromotionsInput,
  type CouponFiguresDependencies,
} from '../coupon-figures-flow';

/**
 * `promotions.list-code-promotions` (marketing plan PR 1.6): which discounts of an order were used with
 * a code or a coupon, so that reporting can tell their cost from the other promotions'. The keys of
 * `promotions.sum-discount-cost`; a platform admin acting as themselves only.
 */
export class ListCodePromotions extends UseCase<
  CodePromotionsInput,
  ReadonlyMap<string, PromotionCodeKind>,
  DiscountCostFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.list-code-promotions',
    rule: {
      kind: 'permissions',
      allOf: [COMMISSION_PAYOUTS_SETTLEMENT_VIEW.key, PROMOTIONS_PROMOTION_MANAGE.key],
    },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CouponFiguresDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: CodePromotionsInput,
  ): Promise<Result<ReadonlyMap<string, PromotionCodeKind>, DiscountCostFailure>> {
    return codePromotions(this.deps, context, input);
  }
}
