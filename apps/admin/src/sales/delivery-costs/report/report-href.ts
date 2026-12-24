import type { KpiSelection } from '../../../dashboard/kpi-range.ts';
import { periodQuery } from '../../../dashboard/kpi-range.ts';
import type { KpiPeriod } from '../../../dashboard/kpi-types.ts';
import { linkOf, linkParams, type ListLink } from '../list-link.ts';

// The addresses of /delivery-costs. `?tab=report` with `period` (and `from`, `to` for a custom
// range) opens the report of that range; `?tab=deliveries`, any tab of the list or `?sellerId=`
// opens the list; `?tab=invoices` the courier invoices (each has its own page under
// /delivery-costs/invoices). Every link made before the report still leads to the same rows. A
// figure of the report opens the list on its own rows (`../list-link.ts`). The dashboard card builds
// the same report address.

export const DEFAULT_REPORT_PERIOD: KpiPeriod = '30d';

type Params = Readonly<Record<string, string | string[] | undefined>>;

export type PageView =
  | { readonly kind: 'report' }
  | { readonly kind: 'deliveries'; readonly link: ListLink }
  | { readonly kind: 'invoices' };

/** What the address opens, for what the session may see; null when it may see nothing here. */
export function viewOf(
  params: Params,
  may: { readonly report: boolean; readonly list: boolean; readonly invoices: boolean },
): PageView | null {
  const link = linkOf(params);
  const list = { kind: 'deliveries', link } as const;
  const asksList =
    params.tab === 'deliveries' ||
    link.query.tab !== undefined ||
    link.query.sellerId !== undefined;
  // The view the address names, when the session may open it; else the first it may open.
  if (may.invoices && params.tab === 'invoices') return { kind: 'invoices' };
  if (may.report && params.tab === 'report') return { kind: 'report' };
  if (may.list && asksList) return list;
  if (may.report) return { kind: 'report' };
  if (may.list) return list;
  return may.invoices ? { kind: 'invoices' } : null;
}

/** The report of a period or range. */
export const reportHref = (selection: KpiSelection): string =>
  `/delivery-costs?tab=report&${periodQuery(selection).toString()}`;

/** The list; it carries the period, so going back to the report keeps it. */
export const deliveriesHref = (selection: KpiSelection): string =>
  `/delivery-costs?tab=deliveries&${periodQuery(selection).toString()}`;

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

/**
 * The deliveries that are in the report's amounts: the ones whose courier cost is known. A new
 * cost status that joins the amounts (a cost confirmed by the courier's invoice) must join here.
 */
export const IN_RESULT = { costStatus: 'estimate' } as const;
