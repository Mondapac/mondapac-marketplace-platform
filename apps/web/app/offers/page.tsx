import { getTranslations } from 'next-intl/server';
import { maxThroughOf } from '../../src/catalog/listing-settings.ts';
import { loadListingSettings } from '../../src/catalog/listing-settings-source.ts';
import { throughOf } from '../../src/catalog/listing-state.ts';
import { OffersPage } from '../../src/offers/offers-page.tsx';
import { pageMetadata, seoDescription } from '../../src/seo/metadata.ts';
import { pageOf } from '../../src/storefront/catalog.ts';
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

interface Props {
  /** `page` pages the list; `through` is the last page a Load more reached. */
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export default async function OffersRoute({ searchParams }: Props) {
  const query = await searchParams;
  const settings = await loadListingSettings();
  const page = pageOf(query['page']);
  const through =
    settings.style === 'numbered' ? page : throughOf(query, page, maxThroughOf(settings));
  const offers = await loadOffers(page, {
    pageSize: settings.pageSize,
    span: through - page + 1,
  });
  return <OffersPage page={offers} settings={settings} through={through} />;
}
