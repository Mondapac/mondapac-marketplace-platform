import { getTranslations } from 'next-intl/server';
import { OwnAmountsPage } from '../../../../../src/free-delivery-list/own-amounts-page.tsx';

export async function generateMetadata() {
  const t = await getTranslations('free-delivery-list.areas');
  return { title: t('title') };
}

/** Settings › Marketing › Free delivery by area. */
export default function FreeDeliveryAreasPage() {
  return <OwnAmountsPage kind="areas" />;
}
