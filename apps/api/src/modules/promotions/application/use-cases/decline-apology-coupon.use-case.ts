import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { PROMOTIONS_APOLOGY_COUPON_APPROVE } from '../../contracts/permissions';
import { declineApology, type ApologyView } from '../apology-flow';
import type { PromotionsFailure } from '../failures';
import type { PromotionsDependencies } from '../promotions-dependencies';

type Input = { readonly apologyId?: unknown; readonly reason?: unknown };
type Output = ApologyView;

/** `promotions.decline-apology-coupon`: a second admin declines an apology coupon above a limit. */
export class DeclineApologyCoupon extends UseCase<Input, Output, PromotionsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.decline-apology-coupon',
    rule: { kind: 'permissions', allOf: [PROMOTIONS_APOLOGY_COUPON_APPROVE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PromotionsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input): Promise<Result<Output, PromotionsFailure>> {
    return declineApology(this.deps, context, input);
  }
}
