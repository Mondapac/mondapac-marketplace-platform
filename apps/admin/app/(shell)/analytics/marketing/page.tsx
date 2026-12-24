import {
  analyticsMetadata,
  renderAnalyticsPage,
  type AnalyticsSearchParams,
} from '../../../../src/analytics/analytics-page.tsx';
import { MARKETING_SECTIONS, MarketingCards } from '../../../../src/analytics/marketing.tsx';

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
    children: (cards) => <MarketingCards {...cards} />,
  });
}
