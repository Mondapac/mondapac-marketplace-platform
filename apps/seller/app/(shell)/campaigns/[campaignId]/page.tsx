import { getTranslations } from 'next-intl/server';
import { CampaignPage } from '../../../../src/campaigns/campaign-page.tsx';
import { OFFERS_VIEW } from '../../../../src/discounts/types.ts';
import { PRICE_VIEW_PERMISSION } from '../../../../src/price/types.ts';
import { campaignsPage } from '../../../../src/server/campaigns-page.tsx';

export async function generateMetadata() {
  const t = await getTranslations('campaigns');
  return { title: t('detail.title') };
}

/** One shared campaign: its terms, what the store would receive, and Join. */
export default async function CampaignDetailPage({
  params,
}: {
  readonly params: Promise<{ readonly campaignId: string }>;
}) {
  const { campaignId } = await params;
  return campaignsPage(
    ({ session, campaign, marketId }) =>
      campaign === null ? null : (
        <CampaignPage
          initial={campaign}
          marketId={marketId}
          canReadProducts={session.permissionKeys.includes(OFFERS_VIEW)}
          canReadPrices={session.permissionKeys.includes(PRICE_VIEW_PERMISSION)}
          csrfToken={session.csrfToken}
          timeZone={session.timezone}
        />
      ),
    campaignId,
  );
}
