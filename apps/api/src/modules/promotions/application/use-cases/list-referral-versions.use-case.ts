import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { PROMOTIONS_REFERRAL_VIEW } from '../../contracts/permissions';
import type { PromotionsFailure } from '../failures';
import type { PromotionsDependencies } from '../promotions-dependencies';
import { listReferralVersions, type ReferralVersions } from '../referral-program-flow';

export type { ReferralVersions };

type Input = { readonly before?: unknown };
type Output = ReferralVersions;

/** `promotions.list-referral-versions`: the published versions of the buyer referral reward, the newest first. */
export class ListReferralVersions extends UseCase<Input, Output, PromotionsFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.list-referral-versions',
    rule: { kind: 'permissions', allOf: [PROMOTIONS_REFERRAL_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: PromotionsDependencies,
  ) {
    super(gate);
  }

  protected handle(context: CallContext, input: Input): Promise<Result<Output, PromotionsFailure>> {
    return listReferralVersions(this.deps, context, input);
  }
}
