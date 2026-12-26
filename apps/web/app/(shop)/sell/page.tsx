import { getTranslations } from 'next-intl/server';
import { pageMetadata, seoDescription } from '../../../src/seo/metadata.ts';
import { SellPage } from '../../../src/sell/sell-page.tsx';
import { loadInfoPage } from '../../../src/storefront/info-page-source.ts';
import { planPageIsLive } from '../../../src/storefront/plan-page-source.ts';
import { loadSellerSignUp } from '../../../src/storefront/source.ts';

export async function generateMetadata() {
  const [t, description] = await Promise.all([getTranslations('sell'), seoDescription('sell')]);
  return pageMetadata({ name: t('title'), description, path: '/sell' });
}

export default async function SellRoute() {
  // The Seller terms line under the form shows only once that legal page is published.
  // The plans line shows only while the plan page is open.
  const [setup, terms, plansLive] = await Promise.all([
    loadSellerSignUp(),
    loadInfoPage('seller-terms'),
    planPageIsLive('sell-plans'),
  ]);
  return <SellPage setup={setup} sellerTermsLive={terms.kind === 'page'} plansLive={plansLive} />;
}
