import { BackLink, LoadError, PageHeader } from '@mondapac/ui';
import { headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { VIEW_PERMISSION } from '../../../../../src/sales/delivery-costs/delivery-costs-types.ts';
import { InvoiceCheck } from '../../../../../src/sales/delivery-costs/invoices/invoice-check.tsx';
import {
  API_INVOICES,
  INVOICES_PATH,
  INVOICE_MANAGE_PERMISSION,
  INVOICE_VIEW_PERMISSION,
  type InvoiceDetail,
} from '../../../../../src/sales/delivery-costs/invoices/invoice-types.ts';
import { AdminShell } from '../../../../../src/server/admin-shell.tsx';
import { panelHostFor } from '../../../../../src/server/bff.ts';
import { panelConfig } from '../../../../../src/server/config.ts';
import { serverGet } from '../../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../../src/server/session.ts';
import { localZone } from '../../../../../src/shared/format.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('delivery-costs.invoices.check.page-title') };
}

export default async function CourierInvoicePage({
  params,
}: {
  readonly params: Promise<{ readonly invoiceId: string }>;
}) {
  const { invoiceId } = await params;
  if (!UUID.test(invoiceId)) notFound();
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const { session } = gate;
  const keys = session.permissionKeys;
  const shell = (body: React.ReactNode) => (
    <AdminShell session={session} activeId="delivery-costs" title={t('delivery-costs.title')}>
      {body}
    </AdminShell>
  );
  const message = (body: React.ReactNode) =>
    shell(
      <div className="flex flex-col gap-4">
        <BackLink href={INVOICES_PATH} label={t('delivery-costs.invoices.check.back')} />
        <PageHeader title={t('delivery-costs.invoices.check.page-title')} />
        {body}
      </div>,
    );
  const line = (key: 'no-access' | 'not-found') =>
    message(<p className="text-fg-muted">{t(`delivery-costs.invoices.check.${key}`)}</p>);
  if (!keys.includes(INVOICE_VIEW_PERMISSION)) return line('no-access');
  const [invoice, mode] = await Promise.all([
    serverGet<InvoiceDetail>(`${API_INVOICES}/${invoiceId}`),
    serverGet<{ readonly listPaging: string }>('settings/admin/list-paging'),
  ]);
  if (invoice.kind === 'signed-out') redirect('/session-ended');
  if (invoice.kind === 'forbidden') return line('no-access');
  if (invoice.kind === 'not-found') return line('not-found');
  if (invoice.kind !== 'ok') {
    return message(
      <LoadError
        message={t('delivery-costs.invoices.error.unavailable')}
        retryLabel={t('load.retry')}
      />,
    );
  }
  return shell(
    <InvoiceCheck
      initial={invoice.body}
      paging={mode.kind === 'ok' && mode.body.listPaging === 'pages' ? 'pages' : 'prev-next'}
      accountId={session.accountId}
      marketId={panelHostFor(panelConfig(), (await headers()).get('host'))?.marketId ?? ''}
      csrfToken={session.csrfToken}
      zone={localZone(session.timezone, session.marketTimezone)}
      canManage={keys.includes(INVOICE_MANAGE_PERMISSION)}
      canOpenOrders={keys.includes(VIEW_PERMISSION)}
    />,
  );
}
