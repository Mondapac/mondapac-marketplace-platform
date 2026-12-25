import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { PROMOTIONS_APOLOGY_COUPON_GIVE } from '../../contracts/permissions';
import { giveApology, type ApologyView, type GiveApologyInput } from '../apology-flow';
import type { PromotionsFailure } from '../failures';
import type { PromotionsDependencies } from '../promotions-dependencies';

export type { ApologyView };

type Input = GiveApologyInput;
type Output = ApologyView;

/** `promotions.give-apology-coupon`: an admin gives the customer of a paid order an apology coupon, or asks for a second admin's approval above a limit of the Market. */
export class GiveApologyCoupon extends UseCase<Input, Output, PromotionsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.give-apology-coupon',
    rule: { kind: 'permissions', allOf: [PROMOTIONS_APOLOGY_COUPON_GIVE.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PromotionsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input): Promise<Result<Output, PromotionsFailure>> {
    return giveApology(this.deps, context, input);
  }
}
