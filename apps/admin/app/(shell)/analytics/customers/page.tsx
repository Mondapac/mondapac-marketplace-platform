import {
  analyticsMetadata,
  renderAnalyticsPage,
  type AnalyticsSearchParams,
} from '../../../../src/analytics/analytics-page.tsx';
import { CUSTOMERS_SECTIONS, CustomersCards } from '../../../../src/analytics/customers.tsx';

export const generateMetadata = () => analyticsMetadata('customers');

export default function AnalyticsCustomersPage({
  searchParams,
}: {
  readonly searchParams: AnalyticsSearchParams;
}) {
  return renderAnalyticsPage({
    pageId: 'customers',
    searchParams,
    sections: CUSTOMERS_SECTIONS,
    children: (cards) => <CustomersCards {...cards} />,
  });
}
