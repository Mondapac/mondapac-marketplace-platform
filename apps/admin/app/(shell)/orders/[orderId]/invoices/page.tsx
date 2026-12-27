import { BackLink, LoadError, type Invoice } from '@mondapac/ui';
import { notFound, redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { OrderInvoicesView } from '../../../../../src/orders/order-invoices.tsx';
import { VIEW_PERMISSION } from '../../../../../src/orders/types.ts';
import { AdminShell } from '../../../../../src/server/admin-shell.tsx';
import { serverGet } from '../../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../../src/server/session.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('orders.invoice.many-title') };
}

/** The printable invoices of an order, one per seller (order detail, Documents). */
export default async function OrderInvoicesPage({
  params,
}: {
  readonly params: Promise<{ readonly orderId: string }>;
}) {
  const { orderId } = await params;
  if (!UUID.test(orderId)) notFound();
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const shell = (body: React.ReactNode) => (
    <AdminShell session={gate.session} activeId="orders" title={t('orders.title')}>
      {body}
    </AdminShell>
  );
  const message = (text: string) =>
    shell(
      <div className="flex flex-col gap-4">
        <BackLink href={`/orders/${orderId}`} label={t('orders.invoice.back')} />
        <p className="text-fg-muted">{text}</p>
      </div>,
    );
  if (!gate.session.permissionKeys.includes(VIEW_PERMISSION)) return message(t('orders.no-access'));
  const read = await serverGet<{ readonly invoices: readonly Invoice[] }>(
    `ordering/admin/orders/${orderId}/invoices`,
  );
  if (read.kind === 'signed-out') redirect('/session-ended');
  if (read.kind === 'forbidden') return message(t('orders.no-access'));
  if (read.kind === 'not-found') return message(t('orders.not-found'));
  if (read.kind !== 'ok') {
    return shell(
      <LoadError message={t('orders.error.unavailable')} retryLabel={t('load.retry')} />,
    );
  }
  const { invoices } = read.body;
  if (invoices.length === 0) return message(t('orders.invoice.none'));
  return shell(<OrderInvoicesView orderId={orderId} invoices={invoices} />);
}
