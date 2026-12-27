import { headers } from 'next/headers';
import { getTranslations } from 'next-intl/server';
import { OFFERS_VIEW } from '../../../src/discounts/types.ts';
import { ExtraPoints } from '../../../src/extra-points/extra-points.tsx';
import { SHOP_POINTS_PERMISSION } from '../../../src/extra-points/types.ts';
import { panelHostFor } from '../../../src/server/bff.ts';
import { panelConfig } from '../../../src/server/config.ts';
import { marketingPage } from '../../../src/server/marketing-page.tsx';

export async function generateMetadata() {
  const t = await getTranslations();
  return { title: t('extra-points.title') };
}

export default async function ExtraPointsPage() {
  const marketId = panelHostFor(panelConfig(), (await headers()).get('host'))?.marketId ?? '';
  return marketingPage({
    activeId: 's_extra_points',
    titleKey: 'extra-points.title',
    noAccessKey: 'extra-points.no-access',
    viewKeys: [SHOP_POINTS_PERMISSION],
    render: (session) => (
      <ExtraPoints
        marketId={marketId}
        seesProducts={session.permissionKeys.includes(OFFERS_VIEW)}
        csrfToken={session.csrfToken}
      />
    ),
  });
}
