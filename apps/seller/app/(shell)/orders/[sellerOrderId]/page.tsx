import { BackLink, EmptyState, LoadError, PageHeader } from '@mondapac/ui';
import { getTranslations } from 'next-intl/server';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import { OrderDetail } from '../../../../src/orders/order-detail.tsx';
import {
  ORDER_CONFIRM_PICKUP_PERMISSION,
  ORDER_DELIVER_PERMISSION,
  ORDER_NOTE_PERMISSION,
  ORDER_READY_PERMISSION,
  ORDER_UNAVAILABLE_PERMISSION,
} from '../../../../src/orders/types.ts';
import { panelHostFor } from '../../../../src/server/bff.ts';
import { isUuid } from '../../../../src/server/catalog-page.ts';
import { panelConfig } from '../../../../src/server/config.ts';
import { loadOrderDetailPage } from '../../../../src/server/orders-page.ts';
import { SellerShell } from '../../../../src/server/seller-shell.tsx';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('orders.title') };
}

export default async function OrderPage({
  params,
}: {
  readonly params: Promise<{ sellerOrderId: string }>;
}) {
  const { sellerOrderId } = await params;
  // Ids are UUID v7; any other text is an unknown order, not a failed read.
  if (!isUuid(sellerOrderId) || sellerOrderId[14] !== '7') notFound();
  const t = await getTranslations();
  const title = t('orders.title');
  const page = await loadOrderDetailPage(sellerOrderId);
  if (page.kind === 'unavailable') {
    return (
      <div className="p-6">
        <PageHeader title={title} className="mb-4" />
        <LoadError
          message={t('orders.error.unavailable')}
          retryLabel={t('load.retry')}
          className="w-full"
        />
      </div>
    );
  }
  if (page.kind === 'no-access') {
    return (
      <SellerShell session={page.session} activeId="s_orders" title={title}>
        <EmptyState
          size="page"
          icon="lock"
          title={t('orders.no-access.title')}
          body={t('orders.no-access.body')}
          action={<BackLink href="/" label={t('catalog.back-home')} />}
        />
      </SellerShell>
    );
  }
  if (page.kind === 'not-found') {
    return (
      <SellerShell session={page.session} activeId="s_orders" title={title}>
        <EmptyState
          size="page"
          icon="clipboard"
          title={t('orders.not-found.title')}
          body={t('orders.not-found.body')}
          action={<BackLink href="/orders" label={t('orders.back')} />}
        />
      </SellerShell>
    );
  }
  const { permissionKeys, csrfToken } = page.session;
  const marketId = panelHostFor(panelConfig(), (await headers()).get('host'))?.marketId ?? '';
  return (
    <SellerShell session={page.session} activeId="s_orders" title={title}>
      <OrderDetail
        hasInvoice={page.hasInvoice}
        initial={page.order}
        marketId={marketId}
        dispute={page.dispute}
        supportEmail={page.supportEmail}
        showExtras
        notes={page.notes}
        activity={page.activity}
        canMarkUnavailable={permissionKeys.includes(ORDER_UNAVAILABLE_PERMISSION)}
        canNote={permissionKeys.includes(ORDER_NOTE_PERMISSION)}
        csrfToken={csrfToken}
        canMarkReady={permissionKeys.includes(ORDER_READY_PERMISSION)}
        canDeliver={permissionKeys.includes(ORDER_DELIVER_PERMISSION)}
        canConfirmPickup={permissionKeys.includes(ORDER_CONFIRM_PICKUP_PERMISSION)}
      />
    </SellerShell>
  );
}
