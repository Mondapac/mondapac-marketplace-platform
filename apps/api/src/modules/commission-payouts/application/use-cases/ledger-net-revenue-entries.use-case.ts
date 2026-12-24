import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type {
  LedgerNetRevenueEntry,
  LedgerReportFailure,
} from '../../contracts/commission-payouts-reporting.facade';
import {
  ledgerNetRevenueEntries,
  type LedgerReportDependencies,
  type LedgerReportEntriesInput,
} from '../ledger-report-flow';

/**
 * `commission-payouts.ledger-net-revenue-entries` (net revenue, PR 1.1): what refunds and lost
 * disputes took back from the sellers of some seller orders, and what was returned of it. Rule
 * `system`. Ids and money only, read only.
 */
export class LedgerNetRevenueEntriesQuery extends UseCase<
  LedgerReportEntriesInput,
  readonly LedgerNetRevenueEntry[],
  LedgerReportFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.ledger-net-revenue-entries',
    rule: { kind: 'system' },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: LedgerReportDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: LedgerReportEntriesInput,
  ): Promise<Result<readonly LedgerNetRevenueEntry[], LedgerReportFailure>> {
    return ledgerNetRevenueEntries(this.deps, context, input);
  }
}
