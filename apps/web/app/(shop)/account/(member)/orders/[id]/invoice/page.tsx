import { getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import { OrderInvoices } from '../../../../../../../src/account/invoice.tsx';
import { pageMetadata, seoDescription } from '../../../../../../../src/seo/metadata.ts';
import { loadAccountOrder, loadOrderInvoices } from '../../../../../../../src/storefront/source.ts';

// One read of the order serves the page's title and its body.
const loadOrder = cache(loadAccountOrder);

interface Props {
  readonly params: Promise<{ id: string }>;
}

export async function generateMetadata({ params }: Props) {
  const [{ id }, t] = await Promise.all([params, getTranslations('account.invoice')]);
  const order = await loadOrder(id);
  const reference = order !== null && order !== 'sample' ? order.reference : id;
  return pageMetadata({
    name: t('plain-title'),
    description: await seoDescription('account-order', { reference }),
    path: `/account/orders/${encodeURIComponent(id)}/invoice`,
    noindex: true,
  });
}

/** The invoices of one of the buyer's own orders, to print or save. No such page without one. */
export default async function OrderInvoicePage({ params }: Props) {
  const { id } = await params;
  const [order, invoices] = await Promise.all([loadOrder(id), loadOrderInvoices(id)]);
  if (order === null || order === 'sample' || invoices?.length === 0) notFound();
  return <OrderInvoices orderId={id} reference={order.reference} invoices={invoices} />;
}
