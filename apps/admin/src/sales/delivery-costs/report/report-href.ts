import { analyticsHref } from '../../../analytics/pages.ts';
import type { KpiSelection } from '../../../dashboard/kpi-range.ts';
import { COSTS_TO_CHECK_PATH, periodQuery } from '../../../dashboard/kpi-range.ts';
import type { KpiPeriod } from '../../../dashboard/kpi-types.ts';
import { linkOf, linkParams, type ListLink } from '../list-link.ts';

// The addresses of the delivery cost report and of the deliveries behind it. The report is a page of
// Analytics (`/analytics/delivery-costs`); `/delivery-costs` holds the list of deliveries and the
// courier invoices. `?tab=deliveries`, any tab of the list or `?sellerId=` opens the list and
// `?tab=invoices` the invoices (each has its own page under /delivery-costs/invoices). The report was
// a tab there until it moved: `?tab=report`, with its `period` (and `from`, `to`), still leads to the
// same report. A figure of the report opens the list on its own rows (`../list-link.ts`).

export const DEFAULT_REPORT_PERIOD: KpiPeriod = '30d';

type Params = Readonly<Record<string, string | string[] | undefined>>;

export type PageView =
  /** Not on this page any more: the caller sends the session to the report's own page. */
  | { readonly kind: 'report' }
  | { readonly kind: 'deliveries'; readonly link: ListLink }
  | { readonly kind: 'invoices' };

/** What /delivery-costs opens, for what the session may see; null when it may see nothing here. */
export function viewOf(
  params: Params,
  may: { readonly report: boolean; readonly list: boolean; readonly invoices: boolean },
): PageView | null {
  // What the address names, when the session may open it; else the first it may open.
  if (may.report && params.tab === 'report') return { kind: 'report' };
  if (may.invoices && params.tab === 'invoices') return { kind: 'invoices' };
  if (may.list) return { kind: 'deliveries', link: linkOf(params) };
  if (may.invoices) return { kind: 'invoices' };
  return may.report ? { kind: 'report' } : null;
}

/** The report of a period or range. */
export const reportHref = (selection: KpiSelection): string =>
  analyticsHref('delivery-costs', selection);

/** The list; it carries the period, so going back to the report keeps it. */
export const deliveriesHref = (selection: KpiSelection): string =>
  `/delivery-costs?tab=deliveries&${periodQuery(selection).toString()}`;

/** The open deliveries over the cost cap; the period is for the way back. */
export const costsToCheckHref = (selection: KpiSelection): string =>
  `${COSTS_TO_CHECK_PATH}&${periodQuery(selection).toString()}`;

/** The courier invoices; it carries the period too, so going back to the report keeps it. */
export const invoicesHref = (selection: KpiSelection): string =>
  `/delivery-costs?tab=invoices&${periodQuery(selection).toString()}`;

/**
 * The deliveries behind one figure of the report: the same days, and `period` for the way back.
 * `query` names the rest; without a tab it is all of them.
 */
export function rowsHref(
  selection: KpiSelection,
  range: { readonly from: string; readonly to: string },
  { filters, ...query }: ListLink['query'],
): string {
  const params = linkParams({
    query: {
      tab: 'all',
      ...query,
      filters: { ...filters, paid: `${range.from}..${range.to}` },
    },
  });
  for (const [name, value] of periodQuery(selection)) params.set(name, value);
  return `/delivery-costs?${params.toString()}`;
}

/** The deliveries in the report's amounts: a courier cost that is confirmed or an estimate. */
export const IN_RESULT = { costStatus: 'known' } as const;
