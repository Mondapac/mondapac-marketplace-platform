import { headers } from 'next/headers';
import {
  analyticsMetadata,
  renderAnalyticsShell,
  type AnalyticsSearchParams,
} from '../../../../src/analytics/analytics-page.tsx';
import { SellerMapPage } from '../../../../src/seller-map/seller-map-page.tsx';
import { BUSINESS_DETAILS_PERMISSION } from '../../../../src/seller-map/types.ts';
import { DEFAULT_MAP_PERIOD } from '../../../../src/sellers/seller-map-filters.ts';
import { panelHostFor } from '../../../../src/server/bff.ts';
import { panelConfig } from '../../../../src/server/config.ts';

export const generateMetadata = () => analyticsMetadata('seller-map');

export default async function AnalyticsSellerMapPage({
  searchParams,
}: {
  readonly searchParams: AnalyticsSearchParams;
}) {
  const config = panelConfig();
  const marketId = panelHostFor(config, (await headers()).get('host'))?.marketId ?? '';
  return renderAnalyticsShell({
    pageId: 'seller-map',
    searchParams,
    defaultPeriod: DEFAULT_MAP_PERIOD,
    children: ({ session, title, selection, today, zone }) => (
      <SellerMapPage
        title={title}
        csrfToken={session.csrfToken}
        marketId={marketId}
        mapbox={config.sellerMap ?? null}
        canSeePostcodes={session.permissionKeys.includes(BUSINESS_DETAILS_PERMISSION)}
        selection={selection}
        today={today}
        zone={zone}
      />
    ),
  });
}
