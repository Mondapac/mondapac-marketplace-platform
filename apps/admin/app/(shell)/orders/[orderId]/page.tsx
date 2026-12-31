import { BackLink, LoadError, PageHeader } from '@mondapac/ui';
import { notFound, redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { canSeeAuditLog } from '../../../../src/activity-log/audit-link.tsx';
import { OrderDetail } from '../../../../src/orders/order-detail.tsx';
import type { OrderDocuments } from '../../../../src/orders/documents-card.tsx';
import type { DocumentsPage } from '../../../../src/sales/invoices/invoices-types.ts';
import { backHrefOf, customerOriginOf } from '../../../../src/orders/order-href.ts';
import {
  NOTE_PERMISSION,
  DELIVERY_CHECK_PERMISSION,
  DELIVERY_REBOOK_PERMISSION,
  PICKUP_REISSUE_PERMISSION,
  REFUND_PERMISSION,
  VIEW_PERMISSION,
  type AdminNote,
  type AdminOrderDetail,
  type OrderDelivery,
} from '../../../../src/orders/types.ts';
import { AdminShell } from '../../../../src/server/admin-shell.tsx';
import { serverGet } from '../../../../src/server/server-fetch.ts';
import { requireSession } from '../../../../src/server/session.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('orders.detail.page-title') };
}

export default async function OrderPage({
  params,
  searchParams,
}: {
  readonly params: Promise<{ readonly orderId: string }>;
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { orderId } = await params;
  const query = await searchParams;
  const from = customerOriginOf(query['customer'], query['from']);
  // "Cancel order…" in the list's Actions menu lands here with the cancel dialog ready.
  const startCancel = query['do'] === 'cancel';
  if (!UUID.test(orderId)) notFound();
  const gate = await requireSession();
  const t = await getTranslations();
  if (gate.kind === 'unavailable') {
    return <LoadError message={t('identity.error.unknown')} retryLabel={t('load.retry')} />;
  }
  const title = t('orders.title');
  const shell = (body: React.ReactNode) => (
    <AdminShell session={gate.session} activeId="orders" title={title}>
      {body}
    </AdminShell>
  );
  const message = (key: 'no-access' | 'not-found') =>
    shell(
      <div className="flex flex-col gap-4">
        <BackLink
          href={backHrefOf(from)}
          label={t(from === undefined ? 'orders.detail.back' : 'orders.detail.back-customer')}
        />
        <div>
          <PageHeader title={t(`orders.${key}-title`)} className="mb-2" />
          <p className="text-fg-muted">{t(`orders.${key}`)}</p>
        </div>
      </div>,
    );
  if (!gate.session.permissionKeys.includes(VIEW_PERMISSION)) return message('no-access');
  // The Documents card: the Invoices route filtered to this order, one kind per call (q is the
  // order id, exact). Previous/Next paging: 100 rows hold every document of one order.
  const documentsOf = (kind: 'order-confirmation' | 'credit-note') =>
    serverGet<DocumentsPage>(`ordering/admin/documents?kind=${kind}&q=${orderId}&limit=100`);
  const [result, notes, delivery, confirmations, creditNotes] = await Promise.all([
    serverGet<AdminOrderDetail>(`ordering/admin/orders/${orderId}`),
    serverGet<{ readonly notes: readonly AdminNote[] }>(`ordering/admin/orders/${orderId}/notes`),
    serverGet<OrderDelivery>(`ordering/admin/orders/${orderId}/delivery`),
    documentsOf('order-confirmation'),
    documentsOf('credit-note'),
  ]);
  const documents: OrderDocuments | null =
    confirmations.kind === 'ok' && creditNotes.kind === 'ok'
      ? {
          confirmations: confirmations.body.documents.filter((row) => row.orderId === orderId),
          creditNotes: creditNotes.body.documents.filter((row) => row.orderId === orderId),
        }
      : null;
  if (result.kind === 'signed-out') redirect('/session-ended');
  const keys = gate.session.permissionKeys;
  if (result.kind === 'ok')
    return shell(
      <OrderDetail
        order={result.body}
        canViewCustomer={keys.includes('identity.customer-account.view')}
        canRefund={keys.includes(REFUND_PERMISSION)}
        canReissuePickupCode={keys.includes(PICKUP_REISSUE_PERMISSION)}
        canRebookDelivery={keys.includes(DELIVERY_REBOOK_PERMISSION)}
        canCheckDelivery={keys.includes(DELIVERY_CHECK_PERMISSION)}
        auditLog={canSeeAuditLog(keys)}
        canNote={keys.includes(NOTE_PERMISSION)}
        notes={notes.kind === 'ok' ? notes.body.notes : null}
        delivery={delivery.kind === 'ok' ? delivery.body : null}
        documents={documents}
        zone={gate.session.marketTimezone}
        csrfToken={gate.session.csrfToken}
        {...(from === undefined ? {} : { from })}
        startCancel={startCancel}
      />,
    );
  if (result.kind === 'forbidden') return message('no-access');
  if (result.kind === 'not-found') return message('not-found');
  return shell(<LoadError message={t('orders.error.unavailable')} retryLabel={t('load.retry')} />);
}
