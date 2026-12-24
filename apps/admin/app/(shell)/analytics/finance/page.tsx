import {
  analyticsMetadata,
  renderAnalyticsPage,
  type AnalyticsSearchParams,
} from '../../../../src/analytics/analytics-page.tsx';
import { FINANCE_SECTIONS, FinanceCards } from '../../../../src/analytics/finance.tsx';

export const generateMetadata = () => analyticsMetadata('finance');

export default function AnalyticsFinancePage({
  searchParams,
}: {
  readonly searchParams: AnalyticsSearchParams;
}) {
  return renderAnalyticsPage({
    pageId: 'finance',
    searchParams,
    sections: FINANCE_SECTIONS,
    children: (cards) => <FinanceCards {...cards} />,
  });
}
