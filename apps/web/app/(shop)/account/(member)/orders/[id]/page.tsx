import { getTranslations } from 'next-intl/server';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import { OrderDetails } from '../../../../../../src/account/order-details.tsx';
import { pageMetadata, seoDescription } from '../../../../../../src/seo/metadata.ts';
import {
  loadAccount,
  loadAccountOrder,
  loadOrderInvoices,
  loadUpcomingCashback,
} from '../../../../../../src/storefront/source.ts';

// One read of the order serves the page's title and its body.
const loadOrder = cache(loadAccountOrder);

interface Props {
  readonly params: Promise<{ id: string }>;
}

export async function generateMetadata({ params }: Props) {
  const [{ id }, t] = await Promise.all([params, getTranslations('account.order')]);
  // A real order's page key is its id; the buyer knows it by the reference the API gave it.
  const order = await loadOrder(id);
  const reference = order !== null && order !== 'sample' ? order.reference : id;
  return pageMetadata({
    name: t('title', { reference }),
    description: await seoDescription('account-order', { reference }),
    path: `/account/orders/${encodeURIComponent(id)}`,
    noindex: true,
  });
}

export default async function OrderDetailsPage({ params }: Props) {
  const { id } = await params;
  const [order, cashback, invoices] = await Promise.all([
    loadOrder(id),
    loadUpcomingCashback(id),
    loadOrderInvoices(id),
  ]);
  if (order === 'sample') {
    const account = await loadAccount();
    if (!account.orders.some((o) => o.reference === id)) notFound();
    return <OrderDetails reference={id} />;
  }
  if (order === null) notFound();
  return (
    <OrderDetails
      reference={id}
      order={order}
      upcomingCashback={cashback}
      invoices={invoices?.length ?? 0}
    />
  );
}
