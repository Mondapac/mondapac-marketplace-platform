import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { ExportFile } from '../../../../platform/list-export';
import { PROMOTIONS_REFERRAL_VIEW } from '../../contracts/permissions';
import type { PromotionListFailure } from '../promotion-list-flow';
import type { ReferralListDependencies } from '../promotions-dependencies';
import { exportReferralList } from '../referral-list-flow';

type Input = { readonly query?: unknown };
type Output = ExportFile;

/** `promotions.export-referrals`: the referrals as a CSV or XLSX file. */
export class ExportReferrals extends UseCase<Input, Output, PromotionListFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.export-referrals',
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
    return exportReferralList(this.deps, context, input);
  }
}
