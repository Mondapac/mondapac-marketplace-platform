import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { PROMOTIONS_REFERRAL_VIEW } from '../../contracts/permissions';
import type { PromotionListFailure } from '../promotion-list-flow';
import type { ReferralListDependencies } from '../promotions-dependencies';
import { listReferralPage, type ReferralListPage } from '../referral-list-flow';

export {
  REFERRAL_EXPORT_COLUMNS,
  REFERRAL_LIST_SORTS,
  REFERRAL_LIST_VIEWS,
  type ReferralListRow,
} from '../referral-list-flow';
export type { ReferralListPage };

type Input = { readonly query?: unknown };
type Output = ReferralListPage;

/** `promotions.list-referrals`: one page of the buyer referrals (whose they are only with
 * `customers.customers.view`). */
export class ListReferrals extends UseCase<Input, Output, PromotionListFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.list-referrals',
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
    return listReferralPage(this.deps, context, input);
  }
}
