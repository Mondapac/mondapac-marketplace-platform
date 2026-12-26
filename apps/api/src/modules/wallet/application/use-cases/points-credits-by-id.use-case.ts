import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type {
  AdminCreditReportFailure,
  PointsCreditReportRow,
} from '../../contracts/wallet-reporting.facade';
import {
  creditsById,
  type CreditReportDependencies,
  type CreditsByIdInput,
} from '../admin-credit-report-flow';

/**
 * `wallet.points-credits-by-id` (marketing plan PR 6.3): some credits buyers took with points, by the
 * grant's journal, for reporting's worker. Rule `system`. Ids and money only.
 */
export class PointsCreditsByIdQuery extends UseCase<
  CreditsByIdInput<'WalletJournal'>,
  readonly PointsCreditReportRow[],
  AdminCreditReportFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'wallet.points-credits-by-id',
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
    input: CreditsByIdInput<'WalletJournal'>,
  ): Promise<Result<readonly PointsCreditReportRow[], AdminCreditReportFailure>> {
    return creditsById(this.deps, context, input);
  }
}
