import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type {
  CreditReportFailure,
  CreditReportRow,
} from '../../contracts/promotions-reporting.facade';
import {
  referralCredits,
  type CreditReportDependencies,
  type ReferralCreditsInput,
} from '../credit-report-flow';

/**
 * `promotions.referral-credits` (Net revenue PR 1.2): some referral rewards by credit id, for
 * reporting's worker. Rule `system`. Ids, codes and money only.
 */
export class ReferralCreditsQuery extends UseCase<
  ReferralCreditsInput,
  readonly CreditReportRow[],
  CreditReportFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'promotions.referral-credits',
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
    input: ReferralCreditsInput,
  ): Promise<Result<readonly CreditReportRow[], CreditReportFailure>> {
    return referralCredits(this.deps, context, input);
  }
}
