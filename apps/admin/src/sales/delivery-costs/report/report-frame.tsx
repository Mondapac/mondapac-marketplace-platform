'use client';

import { ReportExportMenu, type ReportExportFile } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { PERIOD_KEY } from '../../../dashboard/kpi-format.ts';
import {
  periodQuery,
  validateRange,
  type KpiSelection,
  type RangeField,
} from '../../../dashboard/kpi-range.ts';
import { KPI_PERIODS } from '../../../dashboard/kpi-types.ts';
import { PeriodSwitch } from '../../../dashboard/period-switch.tsx';
import { BreakdownProvider, useBreakdown } from './report-breakdown.tsx';
import { reportHref } from './report-href.ts';
import { REPORT_EXPORT_PATH } from './report-types.ts';

/** The file of the shown period: the breakdown on the page, or one row for each day. */
function ExportButton({
  selection,
  today,
  zone,
}: {
  readonly selection: KpiSelection;
  readonly today: string;
  readonly zone: string;
}) {
  const t = useTranslations('delivery-costs.report.export');
  const k = useTranslations('dashboard.kpis.export');
  const { value: breakdown } = useBreakdown();
  const invalid =
    selection.id === 'custom' &&
    validateRange({ from: selection.from, to: selection.to, today }).length > 0;
  const query = (by: string, format: string) => {
    const params = periodQuery(selection);
    params.set('breakdown', by);
    params.set('format', format);
    return params.toString();
  };
  const files = ([breakdown, 'day'] as const).flatMap((by) =>
    (['csv', 'xlsx'] as const).map((format): ReportExportFile => ({
      id: `${by}-${format}`,
      format,
      label: t('file', { by: t(`by.${by}`), format: k(format) }),
      description: t(`help.${by}`),
      query: query(by, format),
    })),
  );
  return (
    <ReportExportMenu
      labels={{
        button: k('label'),
        title: k('title'),
        csv: k('csv'),
        csvHelp: '',
        xlsx: k('xlsx'),
        xlsxHelp: '',
        done: k('done'),
        denied: k('denied'),
        invalidFile: k('error.invalid'),
        unavailable: k('error.unavailable'),
        invalidRange: k('invalid-range'),
      }}
      path={REPORT_EXPORT_PATH}
      queryFor={(format) => query(breakdown, format)}
      files={files}
      fallbackName="delivery-costs"
      zone={zone}
      disabled={invalid}
    />
  );
}

/**
 * The frame of the report: the title row with the period and Export, what sits above the report, then
 * the report. It stays while another period loads and when the report could not be read.
 */
export function ReportFrame({
  title,
  selection,
  today,
  zone,
  fields,
  canExport,
  above,
  children,
}: {
  readonly title: string;
  readonly selection: KpiSelection;
  readonly today: string;
  readonly zone: string;
  readonly fields: readonly RangeField[];
  readonly canExport: boolean;
  readonly above: ReactNode;
  readonly children: ReactNode;
}) {
  const t = useTranslations('dashboard.kpis.period');
  return (
    <BreakdownProvider>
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
        fields={fields}
        canExport={false}
        hrefOf={reportHref}
        belowTitle={above}
        {...(canExport
          ? { exportMenu: <ExportButton selection={selection} today={today} zone={zone} /> }
          : {})}
      >
        {children}
      </PeriodSwitch>
    </BreakdownProvider>
  );
}
