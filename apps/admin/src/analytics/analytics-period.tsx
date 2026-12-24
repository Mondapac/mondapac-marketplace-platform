'use client';

import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { PERIOD_KEY } from '../dashboard/kpi-format.ts';
import { validateRange, type KpiSelection } from '../dashboard/kpi-range.ts';
import { KPI_PERIODS } from '../dashboard/kpi-types.ts';
import { PeriodSwitch } from '../dashboard/period-switch.tsx';
import { analyticsHref, type AnalyticsPageId } from './pages.ts';

/** The title row of an Analytics page: its period, kept in the page's own address, and Export. */
export function AnalyticsPeriod({
  pageId,
  title,
  selection,
  today,
  zone,
  canExport,
  children,
}: {
  readonly pageId: AnalyticsPageId;
  readonly title: string;
  readonly selection: KpiSelection;
  readonly today: string;
  readonly zone: string;
  readonly canExport: boolean;
  readonly children: ReactNode;
}) {
  const t = useTranslations('dashboard.kpis.period');
  return (
    <PeriodSwitch
      title={title}
      label={t('label')}
      options={[...KPI_PERIODS, 'custom' as const].map((id) => ({
        id,
        label: t(PERIOD_KEY[id] as 'today'),
      }))}
      selection={selection}
      today={today}
      zone={zone}
      fields={
        selection.id === 'custom'
          ? validateRange({ from: selection.from, to: selection.to, today })
          : []
      }
      canExport={canExport}
      hrefOf={(next) => analyticsHref(pageId, next)}
    >
      {children}
    </PeriodSwitch>
  );
}
