import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { ExportFile } from '../../../../platform/list-export';
import { PROMOTIONS_PROMOTION_VIEW } from '../../contracts/permissions';
import { exportCouponList } from '../coupon-list-flow';
import type { PromotionListFailure } from '../promotion-list-flow';
import type { CouponListDependencies } from '../promotions-dependencies';

type Input = { readonly query?: unknown };
type Output = ExportFile;

/** `promotions.export-admin-coupons`: the coupons as a CSV or XLSX file (admin viewer; the cost only for a manager). */
export class ExportAdminCoupons extends UseCase<Input, Output, PromotionListFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.export-admin-coupons',
    rule: { kind: 'permissions', allOf: [PROMOTIONS_PROMOTION_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CouponListDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: Input,
  ): Promise<Result<Output, PromotionListFailure>> {
    return exportCouponList(this.deps, context, input);
  }
}
