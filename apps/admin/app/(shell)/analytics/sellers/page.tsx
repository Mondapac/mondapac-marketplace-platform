import {
  analyticsMetadata,
  renderAnalyticsPage,
  type AnalyticsSearchParams,
} from '../../../../src/analytics/analytics-page.tsx';
import { SELLERS_SECTIONS, SellersCards } from '../../../../src/analytics/sellers.tsx';
import { KPI_SELLERS_PERMISSION } from '../../../../src/dashboard/kpi-types.ts';
import { startSellerCounts } from '../../../../src/dashboard/load.ts';

export const generateMetadata = () => analyticsMetadata('sellers');

export default function AnalyticsSellersPage({
  searchParams,
}: {
  readonly searchParams: AnalyticsSearchParams;
}) {
  return renderAnalyticsPage({
    pageId: 'sellers',
    searchParams,
    sections: SELLERS_SECTIONS,
    children: (cards, session) => {
      // A refused range shows only the way back to a good one, and costs no call.
      const refused =
        cards.source !== null && 'kind' in cards.source && cards.source.kind === 'invalid';
      return (
        <SellersCards
          {...cards}
          sellers={refused ? null : startSellerCounts(session)}
          canOpenSellers={session.permissionKeys.includes(KPI_SELLERS_PERMISSION)}
        />
      );
    },
  });
}
