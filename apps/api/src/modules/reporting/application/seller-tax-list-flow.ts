import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { isPlatformAdminActor } from '../../../platform/authz';
import type { SortDirection } from '../../../platform/list-query';
import {
  sellerTaxList,
  type SellerTaxFilter,
  type SellerTaxListRow,
  type SellerTaxSort,
} from '../domain/seller-tax-list';
import type { TaxPeriodRequest } from '../domain/tax-period';
import type { DeliveryListLabels } from './ports/delivery-report-labels';
import {
  openTaxPeriod,
  readSellerTax,
  type TaxReportDependencies,
  type TaxReportFailure,
  type TaxReportScope,
} from './tax-report-flow';

export interface SellerTaxListDependencies extends TaxReportDependencies {
  readonly labels: Pick<DeliveryListLabels, 'storeNames' | 'approvedStoreNames'>;
}

export interface SellerTaxSelection {
  readonly period: TaxPeriodRequest | null;
  readonly filter: SellerTaxFilter;
  readonly sort: SellerTaxSort;
  readonly direction: SortDirection;
}

export interface SelectedSellerTax extends TaxReportScope {
  readonly history: 'complete' | 'running' | 'failed';
  /** Every row the filter keeps, in order; without names when nothing asked for them. */
  readonly rows: readonly SellerTaxListRow[];
}

/** The sellers' rows of a period; none while the history is not complete. */
export async function selectSellerTax(
  deps: SellerTaxListDependencies,
  context: CallContext,
  { period, filter, sort, direction }: SellerTaxSelection,
): Promise<Result<SelectedSellerTax, TaxReportFailure>> {
  if (!isPlatformAdminActor(context.actor)) return err({ code: 'access.denied' });
  const opened = await openTaxPeriod(deps, context, period);
  if (!opened.ok) return opened;
  const scope = opened.value;
  const read = await readSellerTax(deps, context, scope.period.range, scope.currency);
  if (read.history !== 'complete') return ok({ ...scope, history: read.history, rows: [] });
  // A search or an order by name without every name would hide or misplace sellers: it is refused.
  const names = new Map<Id<'Seller'>, string>();
  if (filter.q !== null || sort === 'name') {
    const approved = await deps.labels.approvedStoreNames(context);
    if (approved === null) return err({ code: 'access.unavailable' });
    // A seller without an approved name is shown, so also found, by the name on its file.
    const others = distinct(read.rows).filter((id) => !approved.has(id));
    for (const source of [approved, await deps.labels.storeNames(context, others)]) {
      for (const [id, name] of source) names.set(id, name);
    }
  }
  return ok({
    ...scope,
    history: read.history,
    rows: sellerTaxList(read.rows, names, filter, sort, direction),
  });
}

const distinct = (rows: readonly { readonly sellerId: Id<'Seller'> }[]) => [
  ...new Set(rows.map(({ sellerId }) => sellerId)),
];

/** The rows with the names of their stores, for those a page or a file shows. */
export async function withSellerNames(
  { labels }: SellerTaxListDependencies,
  context: CallContext,
  rows: readonly SellerTaxListRow[],
): Promise<readonly SellerTaxListRow[]> {
  const unnamed = distinct(rows.filter(({ name }) => name === null));
  if (unnamed.length === 0) return rows;
  const names = await labels.storeNames(context, unnamed);
  return rows.map((row) => ({ ...row, name: row.name ?? names.get(row.sellerId) ?? null }));
}
