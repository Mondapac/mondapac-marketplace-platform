import {
  analyticsMetadata,
  renderAnalyticsShell,
  type AnalyticsSearchParams,
} from '../../../../src/analytics/analytics-page.tsx';
import { CostsToCheckNote } from '../../../../src/analytics/costs-to-check.tsx';
import { maySeeCard } from '../../../../src/analytics/pages.ts';
import { startAdminKpis } from '../../../../src/dashboard/kpi-load.ts';
import {
  COSTS_PERMISSION,
  VIEW_PERMISSION,
} from '../../../../src/sales/delivery-costs/delivery-costs-types.ts';
import { DEFAULT_REPORT_PERIOD } from '../../../../src/sales/delivery-costs/report/report-href.ts';
import { startDeliveryReport } from '../../../../src/sales/delivery-costs/report/report-load.ts';
import { REPORT_EXPORT_PERMISSION } from '../../../../src/sales/delivery-costs/report/report-types.ts';
import { ReportView } from '../../../../src/sales/delivery-costs/report/report-view.tsx';

export const generateMetadata = () => analyticsMetadata('delivery-costs');

export default function AnalyticsDeliveryCostsPage({
  searchParams,
}: {
  readonly searchParams: AnalyticsSearchParams;
}) {
  return renderAnalyticsShell({
    pageId: 'delivery-costs',
    searchParams,
    defaultPeriod: DEFAULT_REPORT_PERIOD,
    children: ({ session, title, selection, today, zone }) => {
      const keys = session.permissionKeys;
      const mayOpenList = keys.includes(VIEW_PERMISSION);
      return (
        <ReportView
          title={title}
          source={startDeliveryReport(selection, today)}
          selection={selection}
          today={today}
          zone={zone}
          canExport={keys.includes(REPORT_EXPORT_PERMISSION)}
          canOpenOrders={mayOpenList}
          canOpenRows={mayOpenList && keys.includes(COSTS_PERMISSION)}
          above={
            maySeeCard('delivery-costs', 'costs-to-check', keys) ? (
              // The count is of now, whatever the period: it asks for the shortest one, so a long or
              // refused range neither slows it down nor hides it.
              <CostsToCheckNote
                source={startAdminKpis(session, { id: 'today' }, today, ['delivery-costs'])}
                selection={selection}
              />
            ) : null
          }
        />
      );
    },
  });
}
