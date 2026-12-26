import { getTranslations } from 'next-intl/server';
import { pageMetadata, seoDescription } from '../../../../src/seo/metadata.ts';
import { PaymentReturned, PaymentNotCompleted } from '../../../../src/checkout/payment-result.tsx';
import { loadReturnedOrder } from '../../../../src/storefront/source.ts';

export async function generateMetadata() {
  const [t, description] = await Promise.all([
    getTranslations('checkout'),
    seoDescription('confirmation'),
  ]);
  return pageMetadata({
    name: t('title'),
    description,
    path: '/checkout/success',
    noindex: true,
  });
}

/**
 * Where Stripe returns after a bank check (3D Secure) done as a full-page redirect (the API's
 * return URL for a card payment). The URL proves nothing, so the page never says the payment went through: the order
 * is confirmed by Stripe's signed event and then shows in the buyer's orders.
 */
export default async function PaymentReturnRoute({
  searchParams,
}: {
  readonly searchParams: Promise<Readonly<Record<string, string | string[] | undefined>>>;
}) {
  const params = await searchParams;
  // Stripe also returns here after a bank check (3D Secure) done as a full-page redirect, with
  // `redirect_status`: anything but `succeeded` means the card was not authorised.
  const status = params.redirect_status;
  if (status !== undefined && status !== 'succeeded') return <PaymentNotCompleted />;
  const order = params.order;
  const { reference, waiting } =
    typeof order === 'string' ? await loadReturnedOrder(order) : { reference: null, waiting: null };
  return <PaymentReturned reference={reference} orderId={waiting} />;
}
