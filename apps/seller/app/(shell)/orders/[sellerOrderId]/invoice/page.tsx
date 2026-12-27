import { BackLink, EmptyState, LoadError } from '@mondapac/ui';
import { getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { SellerInvoice } from '../../../../../src/orders/invoice.tsx';
import { isUuid } from '../../../../../src/server/catalog-page.ts';
import { loadInvoicePage } from '../../../../../src/server/orders-page.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('orders.invoice.plain-title') };
}

/** The printable invoice of one paid order. */
export default async function InvoicePage({
  params,
}: {
  readonly params: Promise<{ sellerOrderId: string }>;
}) {
  const { sellerOrderId } = await params;
  if (!isUuid(sellerOrderId) || sellerOrderId[14] !== '7') notFound();
  const t = await getTranslations();
  const page = await loadInvoicePage(sellerOrderId);
  if (page.kind === 'unavailable') {
    return (
      <div className="p-6">
        <LoadError
          message={t('orders.error.unavailable')}
          retryLabel={t('load.retry')}
          className="w-full"
        />
      </div>
    );
  }
  if (page.kind === 'ok') return <SellerInvoice invoice={page.invoice} />;
  return (
    <div className="p-6">
      <EmptyState
        size="page"
        icon={page.kind === 'no-access' ? 'lock' : 'clipboard'}
        title={t(page.kind === 'no-access' ? 'orders.no-access.title' : 'orders.invoice.none')}
        {...(page.kind === 'no-access' ? { body: t('orders.no-access.body') } : {})}
        action={<BackLink href="/orders" label={t('orders.back')} />}
      />
    </div>
  );
}
