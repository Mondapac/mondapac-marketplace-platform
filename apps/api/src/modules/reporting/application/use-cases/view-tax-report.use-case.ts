import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import {
  isPlatformAdminActor,
  UseCase,
  type AccessDeclaration,
  type UseCaseGate,
} from '../../../../platform/authz';
import { REPORTING_TAX_REPORT_VIEW } from '../../contracts/permissions';
import type { OwnTaxReport } from '../../domain/own-tax-report';
import { sellerTaxFigures, type SellerTaxFigures } from '../../domain/seller-tax-list';
import type { TaxPeriodRequest } from '../../domain/tax-period';
import {
  openTaxPeriod,
  OWN_TAX_TIMEOUT_MS,
  readOwnTax,
  readSellerTax,
  taxReportRead,
  type TaxReportDependencies,
  type TaxReportFailure,
  type TaxReportScope,
} from '../tax-report-flow';

export interface TaxReportInput {
  /** Null: the period the Market's Tax settings name. */
  readonly period: TaxPeriodRequest | null;
}

export interface TaxReportAnswer extends TaxReportScope {
  /** What Mondapac owes. Never to be added to `sellers`, which other parties owe. */
  readonly own: OwnTaxReport;
  readonly sellers:
    | { readonly history: 'running' | 'failed' }
    | { readonly history: 'complete'; readonly totals: SellerTaxFigures };
}

/**
 * `reporting.view-tax-report` (tax section PR 2.3): Analytics > Tax, what Mondapac owes of its own tax and
 * the totals of what the sellers owe of theirs. Key `reporting.tax-report.view`; a platform admin
 * acting as themselves.
 */
export class ViewTaxReport extends UseCase<TaxReportInput, TaxReportAnswer, TaxReportFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'reporting.view-tax-report',
    rule: { kind: 'permissions', allOf: [REPORTING_TAX_REPORT_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: TaxReportDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    { period }: TaxReportInput,
  ): Promise<Result<TaxReportAnswer, TaxReportFailure>> {
    return taxReportRead(context, 'tax-report', async () => {
      if (!isPlatformAdminActor(context.actor)) return err({ code: 'access.denied' });
      const opened = await openTaxPeriod(this.deps, context, period);
      if (!opened.ok) return opened;
      const scope = opened.value;
      const { range } = scope.period;
      const [own, sellers] = await Promise.all([
        readOwnTax(this.deps, context, { ...scope, range, timeoutMs: OWN_TAX_TIMEOUT_MS }),
        readSellerTax(this.deps, context, range, scope.currency),
      ]);
      return ok({
        ...scope,
        own,
        sellers:
          sellers.history === 'complete'
            ? { history: 'complete', totals: sellerTaxFigures(sellers.rows) }
            : sellers,
      });
    });
  }
}
