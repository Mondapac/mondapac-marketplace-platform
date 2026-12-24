import type { KpiSelection } from '../../../dashboard/kpi-range.ts';
import { periodQuery } from '../../../dashboard/kpi-range.ts';
import type { KpiPeriod } from '../../../dashboard/kpi-types.ts';
import { TABS, type Tab } from '../delivery-costs-types.ts';
import { toId } from '../../search-route.ts';

// The addresses of /delivery-costs. `?tab=report` with `period` (and `from`, `to` for a custom
// range) opens the report of that range; `?tab=deliveries`, any tab of the list or `?sellerId=`
// opens the list, so every link made before the report still leads to the same rows. The
// dashboard card builds the same report address.

export const DEFAULT_REPORT_PERIOD: KpiPeriod = '30d';

type Params = Readonly<Record<string, string | string[] | undefined>>;

export type PageView =
  | { readonly kind: 'report' }
  | { readonly kind: 'deliveries'; readonly tab: Tab | null; readonly sellerId: string | null };

/** What the address opens, for what the session may see; null when it may see neither. */
export function viewOf(
  params: Params,
  may: { readonly report: boolean; readonly list: boolean },
): PageView | null {
  if (!may.report && !may.list) return null;
  const seller = typeof params.sellerId === 'string' ? toId(params.sellerId) : null;
  const tab = TABS.find((value) => value === params.tab) ?? null;
  const asked =
    params.tab === 'report'
      ? 'report'
      : params.tab === 'deliveries' || tab !== null || seller !== null
        ? 'deliveries'
        : null;
  if (!may.list || (may.report && asked !== 'deliveries')) return { kind: 'report' };
  return { kind: 'deliveries', tab, sellerId: seller };
}

/** The report of a period or range. */
export const reportHref = (selection: KpiSelection): string =>
  `/delivery-costs?tab=report&${periodQuery(selection).toString()}`;

/** The list; it carries the period, so going back to the report keeps it. */
export const deliveriesHref = (selection: KpiSelection): string =>
  `/delivery-costs?tab=deliveries&${periodQuery(selection).toString()}`;
