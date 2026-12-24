import { HelpTab, LoadError, PageHeader, Tabs } from '@mondapac/ui';
import { getTranslations } from 'next-intl/server';
import { headers } from 'next/headers';
import { marketToday, selectionOf } from '../../../src/dashboard/kpi-range.ts';
import { DeliveryCostsList } from '../../../src/sales/delivery-costs/delivery-costs-list.tsx';
import {
  COSTS_PERMISSION,
  VIEW_PERMISSION,
} from '../../../src/sales/delivery-costs/delivery-costs-types.ts';
import {
  INVOICE_MANAGE_PERMISSION,
  INVOICE_VIEW_PERMISSION,
} from '../../../src/sales/delivery-costs/invoices/invoice-types.ts';
import { InvoicesTab } from '../../../src/sales/delivery-costs/invoices/invoices-tab.tsx';
import {
  DEFAULT_REPORT_PERIOD,
  deliveriesHref,
  invoicesHref,
  reportHref,
  viewOf,
} from '../../../src/sales/delivery-costs/report/report-href.ts';
import { startDeliveryReport } from '../../../src/sales/delivery-costs/report/report-load.ts';
import { ReportTab } from '../../../src/sales/delivery-costs/report/report-tab.tsx';
import {
  REPORT_EXPORT_PERMISSION,
  REPORT_PERMISSION,
} from '../../../src/sales/delivery-costs/report/report-types.ts';
import { serverGet } from '../../../src/server/server-fetch.ts';
import { AdminShell } from '../../../src/server/admin-shell.tsx';
import { panelHostFor } from '../../../src/server/bff.ts';
import { panelConfig } from '../../../src/server/config.ts';
import { requireSession } from '../../../src/server/session.ts';
import { localZone } from '../../../src/shared/format.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('delivery-costs.page-title') };
}

export default async function DeliveryCostsPage({
  searchParams,
}: {
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const { session } = gate;
  const title = t('delivery-costs.title');
  const zone = localZone(session.timezone, session.marketTimezone);
  const keys = session.permissionKeys;
  const may = {
    report: keys.includes(REPORT_PERMISSION),
    list: keys.includes(VIEW_PERMISSION),
    invoices: keys.includes(INVOICE_VIEW_PERMISSION),
  };
  const canSeeCosts = keys.includes(COSTS_PERMISSION);
  const params = await searchParams;
  const view = viewOf(params, may);
  const selection = selectionOf(params, DEFAULT_REPORT_PERIOD);

  if (view === null) {
    return (
      <AdminShell session={session} activeId="delivery-costs" title={title}>
        <PageHeader title={title} className="mb-4" />
        <p className="text-fg-muted">{t('delivery-costs.no-access')}</p>
        <p className="mt-4">
          <a className="font-medium text-link underline" href="/">
            {t('delivery-costs.back-home')}
          </a>
        </p>
      </AdminShell>
    );
  }

  // With one of the three keys there is one view and no tab row; the Help panel still knows it.
  const views = [
    ...(may.report ? [{ id: 'report', href: reportHref(selection) } as const] : []),
    ...(may.list ? [{ id: 'deliveries', href: deliveriesHref(selection) } as const] : []),
    ...(may.invoices ? [{ id: 'invoices', href: invoicesHref(selection) } as const] : []),
  ];
  const tabs =
    views.length > 1 ? (
      <Tabs
        label={t('delivery-costs.page-tab.label')}
        activeId={view.kind}
        items={views.map(({ id, href }) => ({
          id,
          label: t(`delivery-costs.page-tab.${id}`),
          help: t(`delivery-costs.page-tab.${id}`),
          href,
        }))}
      />
    ) : (
      <HelpTab label={t(`delivery-costs.page-tab.${view.kind}`)} />
    );

  if (view.kind === 'report') {
    // The Market's day (never the viewer's): a range may end today at the latest.
    const today = marketToday(session.marketTimezone);
    return (
      <AdminShell session={session} activeId="delivery-costs" title={title}>
        <ReportTab
          title={title}
          source={startDeliveryReport(selection, today)}
          selection={selection}
          today={today}
          zone={zone}
          canExport={keys.includes(REPORT_EXPORT_PERMISSION)}
          canOpenOrders={may.list}
          canOpenRows={may.list && canSeeCosts}
          tabs={tabs}
        />
      </AdminShell>
    );
  }

  // List paging (settings): page numbers only when the Market says so. A value that cannot be
  // read means Previous and next, which works for any number of rows.
  const mode = await serverGet<{ readonly listPaging: string }>('settings/admin/list-paging');
  const paging = mode.kind === 'ok' && mode.body.listPaging === 'pages' ? 'pages' : 'prev-next';
  const marketId = panelHostFor(panelConfig(), (await headers()).get('host'))?.marketId ?? '';
  return (
    <AdminShell session={session} activeId="delivery-costs" title={title}>
      <PageHeader title={title} className="mb-4" />
      <div className="mb-4 empty:hidden">{tabs}</div>
      {view.kind === 'invoices' ? (
        <InvoicesTab
          paging={paging}
          accountId={session.accountId}
          marketId={marketId}
          csrfToken={session.csrfToken}
          zone={zone}
          canManage={keys.includes(INVOICE_MANAGE_PERMISSION)}
        />
      ) : (
        <DeliveryCostsList
          paging={paging}
          accountId={session.accountId}
          marketId={marketId}
          csrfToken={session.csrfToken}
          zone={zone}
          marketZone={session.marketTimezone}
          canSeeCosts={canSeeCosts}
          link={view.link}
        />
      )}
    </AdminShell>
  );
}
