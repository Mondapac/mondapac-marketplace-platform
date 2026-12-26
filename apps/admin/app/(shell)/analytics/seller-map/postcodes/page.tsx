import { headers } from 'next/headers';
import { getTranslations } from 'next-intl/server';
import {
  renderAnalyticsShell,
  type AnalyticsSearchParams,
} from '../../../../../src/analytics/analytics-page.tsx';
import {
  KPI_MONEY_PERMISSION,
  KPI_ORDERS_PERMISSION,
} from '../../../../../src/dashboard/kpi-types.ts';
import { mapAddressOf } from '../../../../../src/seller-map/place.ts';
import { PostcodesPage } from '../../../../../src/seller-map/postcodes-page.tsx';
import {
  BUSINESS_DETAILS_PERMISSION,
  PRODUCTS_PERMISSION,
} from '../../../../../src/seller-map/types.ts';
import {
  DEFAULT_MAP_PERIOD,
  MAP_FILTERS_PATH,
  type MapFilterOptions,
} from '../../../../../src/sellers/seller-map-filters.ts';
import { panelHostFor } from '../../../../../src/server/bff.ts';
import { panelConfig } from '../../../../../src/server/config.ts';
import { serverGet } from '../../../../../src/server/server-fetch.ts';

export async function generateMetadata() {
  const t = await getTranslations();
  return {
    title: t('analytics.page-name', { page: t('analytics.seller-map-postcodes.title') }),
  };
}

/** "Show all" of the seller map: the postcodes of one service area (dashboard, ADR-0074). */
export default async function SellerMapPostcodesPage({
  searchParams,
}: {
  readonly searchParams: AnalyticsSearchParams;
}) {
  const t = await getTranslations('analytics.seller-map-postcodes');
  const asked = await searchParams;
  const one = Object.entries(asked).flatMap(([name, value]) =>
    typeof value === 'string' ? [[name, value]] : [],
  );
  const { place, activityId } = mapAddressOf(new URLSearchParams(one));
  const [filters, mode, host] = await Promise.all([
    serverGet<MapFilterOptions>(MAP_FILTERS_PATH),
    serverGet<{ readonly listPaging: string }>('settings/admin/list-paging'),
    headers(),
  ]);
  const market = filters.kind === 'ok' ? filters.body : null;
  return renderAnalyticsShell({
    pageId: 'seller-map',
    sub: t('title'),
    searchParams,
    defaultPeriod: DEFAULT_MAP_PERIOD,
    children: ({ session, title, selection, today, zone }) => {
      const holds = (key: string) => session.permissionKeys.includes(key);
      return (
        <PostcodesPage
          title={title}
          place={place}
          activityId={activityId}
          tab={asked['tab'] === 'far' || asked['tab'] === 'sales' ? asked['tab'] : 'all'}
          keys={{
            postcodes: holds(BUSINESS_DETAILS_PERMISSION),
            products: holds(PRODUCTS_PERMISSION),
            money: holds(KPI_MONEY_PERMISSION),
            orders: holds(KPI_ORDERS_PERMISSION),
          }}
          market={
            market === null
              ? null
              : {
                  // Null without the key of postcodes, and then the page shows no list.
                  postcodeLabel: market.postcodeLabel ?? '',
                  councilLabel: market.councilLabel,
                  coverage: market.coverage,
                }
          }
          selection={selection}
          today={today}
          zone={zone}
          csrfToken={session.csrfToken}
          accountId={session.accountId}
          marketId={panelHostFor(panelConfig(), host.get('host'))?.marketId ?? ''}
          paging={mode.kind === 'ok' && mode.body.listPaging === 'pages' ? 'pages' : 'prev-next'}
        />
      );
    },
  });
}
