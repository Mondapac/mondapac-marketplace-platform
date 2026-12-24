import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type {
  DeliveryCredit,
  LedgerReportFailure,
} from '../../contracts/commission-payouts-reporting.facade';
import {
  deliveryCredits,
  type LedgerReportDependencies,
  type LedgerReportEntriesInput,
} from '../ledger-report-flow';

/**
 * `commission-payouts.delivery-credits` (delivery cost report, PR 1.2): the delivery fee the ledger
 * credited to, and took back from, the sellers of some seller orders. Rule `system`. Ids and money
 * only, read only.
 */
export class DeliveryCreditsQuery extends UseCase<
  LedgerReportEntriesInput,
  readonly DeliveryCredit[],
  LedgerReportFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.delivery-credits',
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
  ): Promise<Result<readonly DeliveryCredit[], LedgerReportFailure>> {
    return deliveryCredits(this.deps, context, input);
  }
}
