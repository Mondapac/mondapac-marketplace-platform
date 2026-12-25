import {
  analyticsMetadata,
  renderAnalyticsPage,
  type AnalyticsSearchParams,
} from '../../../../src/analytics/analytics-page.tsx';
import { MARKETING_SECTIONS, MarketingCards } from '../../../../src/analytics/marketing.tsx';
import { localZone } from '../../../../src/shared/format.ts';

export const generateMetadata = () => analyticsMetadata('marketing');

export default function AnalyticsMarketingPage({
  searchParams,
}: {
  readonly searchParams: AnalyticsSearchParams;
}) {
  return renderAnalyticsPage({
    pageId: 'marketing',
    searchParams,
    sections: MARKETING_SECTIONS,
    children: (cards, session) => (
      <MarketingCards
        {...cards}
        permissionKeys={session.permissionKeys}
        zone={localZone(session.timezone, session.marketTimezone)}
      />
    ),
  });
}
