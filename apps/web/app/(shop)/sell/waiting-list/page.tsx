import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { AreaWaitingLink } from '../../../../src/sell/area-waiting-link.tsx';
import { pageMetadata, seoDescription } from '../../../../src/seo/metadata.ts';

// The page the mails of the sellers' waiting list open (`sellers.areaWaitingList.listPage` of the
// Market, the token in the fragment). Never indexed; its address goes to no other site.

export async function generateMetadata(): Promise<Metadata> {
  const [t, description] = await Promise.all([
    getTranslations('sell.waiting.link'),
    seoDescription('sell'),
  ]);
  const base = await pageMetadata({
    name: t('name'),
    description,
    path: '/sell/waiting-list',
    noindex: true,
  });
  return { ...base, referrer: 'same-origin' };
}

export default function AreaWaitingListPage() {
  return <AreaWaitingLink />;
}
