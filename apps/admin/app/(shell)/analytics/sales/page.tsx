import {
  analyticsMetadata,
  renderAnalyticsPage,
  type AnalyticsSearchParams,
} from '../../../../src/analytics/analytics-page.tsx';
import { SALES_SECTIONS, SalesCards } from '../../../../src/analytics/sales.tsx';
import { mayExport } from '../../../../src/dashboard/kpi-range.ts';
import { KPI_TARGET_MANAGE_PERMISSION } from '../../../../src/dashboard/kpi-types.ts';

export const generateMetadata = () => analyticsMetadata('sales');

export default function AnalyticsSalesPage({
  searchParams,
}: {
  readonly searchParams: AnalyticsSearchParams;
}) {
  return renderAnalyticsPage({
    pageId: 'sales',
    searchParams,
    sections: SALES_SECTIONS,
    mayExport,
    children: (cards, session) => (
      <SalesCards
        {...cards}
        editToken={
          session.permissionKeys.includes(KPI_TARGET_MANAGE_PERMISSION)
            ? session.csrfToken
            : undefined
        }
      />
    ),
  });
}
