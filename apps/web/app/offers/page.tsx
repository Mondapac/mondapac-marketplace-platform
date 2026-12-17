import { getTranslations } from 'next-intl/server';
import { OffersPage } from '../../src/offers/offers-page.tsx';
import { pageMetadata, seoDescription } from '../../src/seo/metadata.ts';
import { loadOffers } from '../../src/storefront/source.ts';
import { loadSystemPageSeo } from '../../src/storefront/system-page-seo.ts';

export async function generateMetadata() {
  const [t, fallback, own] = await Promise.all([
    getTranslations('offers'),
    seoDescription('offers'),
    loadSystemPageSeo('offers'),
  ]);
  return pageMetadata({
    name: own.title ?? t('title'),
    description: own.description ?? fallback,
    path: '/offers',
    // The shelf changes with every special; the page stays out of the index like the listings.
    noindex: true,
  });
}

export default async function OffersRoute() {
  return <OffersPage page={await loadOffers()} />;
}
