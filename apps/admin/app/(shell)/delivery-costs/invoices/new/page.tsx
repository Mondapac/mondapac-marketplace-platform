import { BackLink, LoadError, PageHeader } from '@mondapac/ui';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { marketToday } from '../../../../../src/dashboard/kpi-range.ts';
import { AddInvoice } from '../../../../../src/sales/delivery-costs/invoices/add-invoice.tsx';
import {
  API_INVOICES,
  INVOICES_PATH,
  INVOICE_MANAGE_PERMISSION,
  type InvoiceListAnswer,
} from '../../../../../src/sales/delivery-costs/invoices/invoice-types.ts';
import { AdminShell } from '../../../../../src/server/admin-shell.tsx';
import { serverGet } from '../../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../../src/server/session.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('delivery-costs.invoices.add.title') };
}

export default async function AddInvoicePage() {
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const { session } = gate;
  const shell = (body: React.ReactNode) => (
    <AdminShell session={session} activeId="delivery-costs" title={t('delivery-costs.title')}>
      <div className="mb-2">
        <BackLink href={INVOICES_PATH} label={t('delivery-costs.invoices.add.back')} />
      </div>
      <PageHeader title={t('delivery-costs.invoices.add.title')} className="mb-4" />
      {body}
    </AdminShell>
  );
  const noAccess = <p className="text-fg-muted">{t('delivery-costs.invoices.add.no-access')}</p>;
  if (!session.permissionKeys.includes(INVOICE_MANAGE_PERMISSION)) return shell(noAccess);
  // The list answers the Market's currency and the couriers an invoice can be added for.
  const list = await serverGet<InvoiceListAnswer>(`${API_INVOICES}?pageSize=1`);
  if (list.kind === 'signed-out') redirect('/session-ended');
  if (list.kind === 'forbidden') return shell(noAccess);
  if (list.kind !== 'ok') {
    return shell(
      <LoadError
        message={t('delivery-costs.invoices.error.unavailable')}
        retryLabel={t('load.retry')}
      />,
    );
  }
  return shell(
    <AddInvoice
      fleets={list.body.fleets}
      currency={list.body.currency}
      today={marketToday(session.marketTimezone)}
      csrfToken={session.csrfToken}
    />,
  );
}
