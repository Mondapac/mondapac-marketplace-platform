import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { PROMOTIONS_REFERRAL_VIEW } from '../../contracts/permissions';
import type { PromotionListFailure } from '../promotion-list-flow';
import type { ReferralListDependencies } from '../promotions-dependencies';
import { countReferralList, type ReferralListCounts } from '../referral-list-flow';

export type { ReferralListCounts };

type Input = { readonly query?: unknown };
type Output = ReferralListCounts;

/** `promotions.count-referrals`: how many referrals each tab holds. */
export class CountReferrals extends UseCase<Input, Output, PromotionListFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.count-referrals',
    rule: { kind: 'permissions', allOf: [PROMOTIONS_REFERRAL_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ReferralListDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: Input,
  ): Promise<Result<Output, PromotionListFailure>> {
    return countReferralList(this.deps, context, input);
  }
}
