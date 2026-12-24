import { DashboardGrid, DashboardSlot, GridItem } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import type { Source } from '../dashboard/kpi-parts.tsx';
import type { KpiSelection } from '../dashboard/kpi-range.ts';
import { InvalidRangeNote } from '../dashboard/kpis.tsx';
import { AnalyticsPeriod } from './analytics-period.tsx';
import { analyticsHref, type AnalyticsPageId } from './pages.ts';

/**
 * The frame every Analytics page shares: the title row with the period (kept in the address, as on
 * the dashboard) and, where the page has a file, Export; then the page's cards on the dashboard
 * grid. It stays while another period loads. A refused range shows one line with the way out, and a
 * read the API refuses (a role changed since sign-in) says so instead of leaving an empty page.
 */
export function AnalyticsFrame({
  pageId,
  source,
  selection,
  today,
  zone,
  canExport = false,
  children,
}: {
  readonly pageId: AnalyticsPageId;
  readonly source: Source;
  readonly selection: KpiSelection;
  /** The Market's day now. */
  readonly today: string;
  readonly zone: string;
  /** The page offers the daily report and the session holds its three keys. */
  readonly canExport?: boolean;
  readonly children: ReactNode;
}) {
  const t = useTranslations();
  const title = t(`nav.analytics.${pageId}`);
  return (
    <section
      aria-label={t('analytics.page-name', { page: title })}
      className="flex min-w-0 flex-col gap-4"
    >
      <AnalyticsPeriod
        pageId={pageId}
        title={title}
        selection={selection}
        today={today}
        zone={zone}
        canExport={canExport}
      >
        <DashboardGrid>
          <InvalidRangeNote source={source} backHref={analyticsHref(pageId, { id: '30d' })} />
          <DashboardSlot source={source} fallback={null}>
            {(result) =>
              result === null ? (
                <GridItem span={12}>
                  <p className="text-fg-muted">{t('analytics.no-access')}</p>
                </GridItem>
              ) : null
            }
          </DashboardSlot>
          {children}
        </DashboardGrid>
      </AnalyticsPeriod>
    </section>
  );
}
