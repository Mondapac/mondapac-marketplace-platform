import {
  analyticsMetadata,
  renderAnalyticsPage,
  type AnalyticsSearchParams,
} from '../../../../src/analytics/analytics-page.tsx';
import {
  CATALOGUE_SECTIONS,
  CERTIFICATES_PERMISSION,
  CatalogueCards,
} from '../../../../src/analytics/catalogue.tsx';

export const generateMetadata = () => analyticsMetadata('catalogue');

export default function AnalyticsCataloguePage({
  searchParams,
}: {
  readonly searchParams: AnalyticsSearchParams;
}) {
  return renderAnalyticsPage({
    pageId: 'catalogue',
    searchParams,
    sections: CATALOGUE_SECTIONS,
    children: (cards, session) => (
      <CatalogueCards
        {...cards}
        mayCertificates={session.permissionKeys.includes(CERTIFICATES_PERMISSION)}
      />
    ),
  });
}
