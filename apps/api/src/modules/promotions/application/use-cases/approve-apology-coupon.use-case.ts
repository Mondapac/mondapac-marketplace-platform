import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { PROMOTIONS_APOLOGY_COUPON_APPROVE } from '../../contracts/permissions';
import { approveApology, type ApologyView } from '../apology-flow';
import type { PromotionsFailure } from '../failures';
import type { PromotionsDependencies } from '../promotions-dependencies';

type Input = { readonly apologyId?: unknown };
type Output = ApologyView;

/** `promotions.approve-apology-coupon`: a second admin gives an apology coupon above a limit, with a fresh two-step code. */
export class ApproveApologyCoupon extends UseCase<Input, Output, PromotionsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.approve-apology-coupon',
    rule: { kind: 'permissions', allOf: [PROMOTIONS_APOLOGY_COUPON_APPROVE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PromotionsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input): Promise<Result<Output, PromotionsFailure>> {
    return approveApology(this.deps, context, input);
  }
}
