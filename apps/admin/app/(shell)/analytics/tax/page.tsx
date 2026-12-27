import { headers } from 'next/headers';
import { Suspense } from 'react';
import {
  analyticsMetadata,
  renderAnalyticsShell,
  type AnalyticsPageContext,
  type AnalyticsSearchParams,
} from '../../../../src/analytics/analytics-page.tsx';
import { taxSelectionOf } from '../../../../src/analytics/tax/address.ts';
import { readTaxReport } from '../../../../src/analytics/tax/load.ts';
import { TaxSkeleton, TaxView } from '../../../../src/analytics/tax/tax-view.tsx';
import {
  TAX_REPORT_EXPORT_PERMISSION,
  TAX_REPORT_SELLERS_PERMISSION,
  type TaxSelection,
} from '../../../../src/analytics/tax/types.ts';
import { panelHostFor } from '../../../../src/server/bff.ts';
import { panelConfig } from '../../../../src/server/config.ts';
import { serverGet } from '../../../../src/server/server-fetch.ts';
import { TAX_SETTINGS_VIEW_PERMISSION } from '../../../../src/tax/settings-types.ts';

export const generateMetadata = () => analyticsMetadata('tax');

async function TaxReportPart({
  asked,
  page: { session, title, today, zone },
}: {
  readonly asked: TaxSelection | null;
  readonly page: AnalyticsPageContext;
}) {
  const holds = (key: string) => session.permissionKeys.includes(key);
  const [result, mode, host] = await Promise.all([
    readTaxReport(asked, today),
    serverGet<{ readonly listPaging: string }>('settings/admin/list-paging'),
    headers(),
  ]);
  return (
    <TaxView
      title={title}
      asked={asked}
      result={result}
      today={today}
      zone={zone}
      keys={{
        sellers: holds(TAX_REPORT_SELLERS_PERMISSION),
        export: holds(TAX_REPORT_EXPORT_PERMISSION),
        settings: holds(TAX_SETTINGS_VIEW_PERMISSION),
      }}
      csrfToken={session.csrfToken}
      accountId={session.accountId}
      marketId={panelHostFor(panelConfig(), host.get('host'))?.marketId ?? ''}
      paging={mode.kind === 'ok' && mode.body.listPaging === 'pages' ? 'pages' : 'prev-next'}
    />
  );
}

/** Analytics > Tax (reporting, tax section PR 2.3): Mondapac's own GST, and the sellers' GST. */
export default async function AnalyticsTaxPage({
  searchParams,
}: {
  readonly searchParams: AnalyticsSearchParams;
}) {
  const asked = taxSelectionOf(await searchParams);
  return renderAnalyticsShell({
    pageId: 'tax',
    searchParams,
    children: (page) => (
      <Suspense fallback={<TaxSkeleton title={page.title} />}>
        <TaxReportPart asked={asked} page={page} />
      </Suspense>
    ),
  });
}
