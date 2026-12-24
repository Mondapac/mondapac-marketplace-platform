import { PageHeader } from '@mondapac/ui';
import { getTranslations } from 'next-intl/server';
import { CampaignsList } from '../../../src/campaigns/campaigns-list.tsx';
import { campaignsPage } from '../../../src/server/campaigns-page.tsx';

export async function generateMetadata() {
  const t = await getTranslations('campaigns');
  return { title: t('title') };
}

/** The open campaigns Mondapac shares with sellers. */
export default async function CampaignsPage() {
  const t = await getTranslations('campaigns');
  return campaignsPage(({ session, campaigns }) => (
    <>
      <PageHeader title={t('title')} className="mb-4" />
      <CampaignsList campaigns={campaigns} timeZone={session.timezone} />
    </>
  ));
}
