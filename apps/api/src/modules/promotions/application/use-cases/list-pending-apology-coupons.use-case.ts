import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { PROMOTIONS_APOLOGY_COUPON_APPROVE } from '../../contracts/permissions';
import { listPendingApologies, type PendingApologies } from '../apology-flow';
import type { PromotionsFailure } from '../failures';
import type { CouponListDependencies } from '../promotions-dependencies';

export type { PendingApologies };

type Input = Record<string, never>;
type Output = PendingApologies;

/** `promotions.list-pending-apology-coupons`: the apology coupons that wait for a second admin. */
export class ListPendingApologyCoupons extends UseCase<Input, Output, PromotionsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.list-pending-apology-coupons',
    rule: { kind: 'permissions', allOf: [PROMOTIONS_APOLOGY_COUPON_APPROVE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CouponListDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext): Promise<Result<Output, PromotionsFailure>> {
    return listPendingApologies(this.deps, context);
  }
}
