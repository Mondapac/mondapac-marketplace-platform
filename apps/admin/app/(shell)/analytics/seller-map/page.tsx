import { headers } from 'next/headers';
import {
  analyticsMetadata,
  renderAnalyticsShell,
  type AnalyticsPageContext,
  type AnalyticsSearchParams,
} from '../../../../src/analytics/analytics-page.tsx';
import { SellerMapPage } from '../../../../src/seller-map/seller-map-page.tsx';
import {
  BUSINESS_DETAILS_PERMISSION,
  PRODUCTS_PERMISSION,
} from '../../../../src/seller-map/types.ts';
import { KPI_MONEY_PERMISSION } from '../../../../src/dashboard/kpi-types.ts';
import {
  DEFAULT_MAP_PERIOD,
  MAP_FILTERS_PATH,
  type MapFilterOptions,
} from '../../../../src/sellers/seller-map-filters.ts';
import { panelHostFor } from '../../../../src/server/bff.ts';
import { panelConfig } from '../../../../src/server/config.ts';
import { serverGet } from '../../../../src/server/server-fetch.ts';
import { streetMapIn } from '../../../../src/server/street-map-source.ts';

export const generateMetadata = () => analyticsMetadata('seller-map');

/** The page is as good without the names of the regions: it does not wait. */
const OPTIONS_MS = 2_000;

async function MapOfMarket({ session, title, selection, today, zone }: AnalyticsPageContext) {
  const incoming = await headers();
  const marketId = panelHostFor(panelConfig(), incoming.get('host'))?.marketId ?? '';
  const read = await serverGet<MapFilterOptions>(MAP_FILTERS_PATH, { timeoutMs: OPTIONS_MS });
  const options = read.kind === 'ok' ? read.body : null;
  return (
    <SellerMapPage
      title={title}
      csrfToken={session.csrfToken}
      marketId={marketId}
      // The proxy read it, and wrote the page's policy from it; the token goes to the browser only
      // where the Market's switch is on (ADR-0074, 3.4).
      mapbox={streetMapIn(incoming)}
      regions={options?.regions ?? []}
      canSeePostcodes={session.permissionKeys.includes(BUSINESS_DETAILS_PERMISSION)}
      canSeeProducts={session.permissionKeys.includes(PRODUCTS_PERMISSION)}
      canSeeMoney={session.permissionKeys.includes(KPI_MONEY_PERMISSION)}
      selection={selection}
      today={today}
      zone={zone}
    />
  );
}

export default function AnalyticsSellerMapPage({
  searchParams,
}: {
  readonly searchParams: AnalyticsSearchParams;
}) {
  return renderAnalyticsShell({
    pageId: 'seller-map',
    searchParams,
    defaultPeriod: DEFAULT_MAP_PERIOD,
    children: (page) => <MapOfMarket {...page} />,
  });
}
