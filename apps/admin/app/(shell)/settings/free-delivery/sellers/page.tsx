import { getTranslations } from 'next-intl/server';
import { OwnAmountsPage } from '../../../../../src/free-delivery-list/own-amounts-page.tsx';

export async function generateMetadata() {
  const t = await getTranslations('free-delivery-list.sellers');
  return { title: t('title') };
}

/** Settings › Marketing › Promotion rules › Free delivery by seller. */
export default function FreeDeliverySellersPage() {
  return <OwnAmountsPage kind="sellers" />;
}
