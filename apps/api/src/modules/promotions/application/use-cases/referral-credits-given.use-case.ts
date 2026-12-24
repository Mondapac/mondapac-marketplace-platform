import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type {
  CreditReportFailure,
  CreditReportPage,
} from '../../contracts/promotions-reporting.facade';
import {
  referralCreditsGiven,
  type CreditReportDependencies,
  type ReferralCreditsGivenInput,
} from '../credit-report-flow';

/**
 * `promotions.referral-credits-given` (Net revenue PR 1.2): the referral rewards given in a window,
 * a page at a time, for reporting's backfill and reconcile. Rule `system`.
 */
export class ReferralCreditsGivenQuery extends UseCase<
  ReferralCreditsGivenInput,
  CreditReportPage,
  CreditReportFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.referral-credits-given',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CreditReportDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: ReferralCreditsGivenInput,
  ): Promise<Result<CreditReportPage, CreditReportFailure>> {
    return referralCreditsGiven(this.deps, context, input);
  }
}
