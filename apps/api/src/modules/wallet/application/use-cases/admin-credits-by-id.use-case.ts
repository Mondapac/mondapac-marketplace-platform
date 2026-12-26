import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type {
  AdminCreditReportFailure,
  AdminCreditReportRow,
} from '../../contracts/wallet-reporting.facade';
import {
  creditsById,
  type CreditReportDependencies,
  type CreditsByIdInput,
} from '../admin-credit-report-flow';

/**
 * `wallet.admin-credits-by-id` (Net revenue PR 1.2): some admin credits that were given, by id, for
 * reporting's worker. Rule `system`. Ids and money only.
 */
export class AdminCreditsByIdQuery extends UseCase<
  CreditsByIdInput<'WalletCreditRequest'>,
  readonly AdminCreditReportRow[],
  AdminCreditReportFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'wallet.admin-credits-by-id',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: CreditReportDependencies<'WalletCreditRequest'>,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: CreditsByIdInput<'WalletCreditRequest'>,
  ): Promise<Result<readonly AdminCreditReportRow[], AdminCreditReportFailure>> {
    return creditsById(this.deps, context, input);
  }
}
