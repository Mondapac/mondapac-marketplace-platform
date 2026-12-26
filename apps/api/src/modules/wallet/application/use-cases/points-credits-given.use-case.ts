import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type {
  AdminCreditReportFailure,
  PointsCreditReportPage,
} from '../../contracts/wallet-reporting.facade';
import {
  creditsGiven,
  type CreditReportDependencies,
  type CreditsGivenInput,
} from '../admin-credit-report-flow';

/**
 * `wallet.points-credits-given` (marketing plan PR 6.3): the credits given for points in a window, a
 * page at a time, for reporting's backfill and reconcile. Rule `system`.
 */
export class PointsCreditsGivenQuery extends UseCase<
  CreditsGivenInput,
  PointsCreditReportPage,
  AdminCreditReportFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'wallet.points-credits-given',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CreditReportDependencies<'WalletJournal'>,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: CreditsGivenInput,
  ): Promise<Result<PointsCreditReportPage, AdminCreditReportFailure>> {
    return creditsGiven(this.deps, context, input);
  }
}
