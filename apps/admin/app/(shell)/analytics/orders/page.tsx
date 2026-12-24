import {
  analyticsMetadata,
  renderAnalyticsPage,
  type AnalyticsSearchParams,
} from '../../../../src/analytics/analytics-page.tsx';
import { ORDERS_SECTIONS, OrdersCards } from '../../../../src/analytics/orders.tsx';

export const generateMetadata = () => analyticsMetadata('orders');

export default function AnalyticsOrdersPage({
  searchParams,
}: {
  readonly searchParams: AnalyticsSearchParams;
}) {
  return renderAnalyticsPage({
    pageId: 'orders',
    searchParams,
    sections: ORDERS_SECTIONS,
    children: (cards) => <OrdersCards {...cards} />,
  });
}
