'use client';

import { ReportExportMenu } from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { periodQuery, type RangeField } from '../../dashboard/kpi-range.ts';
import { PeriodSwitch } from '../../dashboard/period-switch.tsx';
import { taxHref } from './address.ts';
import { OWN_TAX_EXPORT_PATH, TAX_PERIODS, type TaxSelection } from './types.ts';

/** The title row of Analytics > Tax: its own periods, and the file of Mondapac's own GST. */
export function TaxFrame({
  title,
  selection,
  today,
  zone,
  fields,
  canExport,
  hasFigure,
  children,
}: {
  readonly title: string;
  readonly selection: TaxSelection;
  readonly today: string;
  readonly zone: string;
  readonly fields: readonly RangeField[];
  readonly canExport: boolean;
  /** Mondapac's card shows a figure: without one there is no file either. */
  readonly hasFigure: boolean;
  readonly children: ReactNode;
}) {
  const t = useTranslations('analytics.tax');
  const k = useTranslations('dashboard.kpis.export');
  return (
    <PeriodSwitch
      title={title}
      label={t('period.label')}
      options={[...TAX_PERIODS, 'custom' as const].map((id) => ({ id, label: t(`period.${id}`) }))}
      selection={selection}
      today={today}
      zone={zone}
      fields={fields}
      canExport={false}
      hrefOf={taxHref}
      {...(canExport
        ? {
            exportMenu: (
              <ReportExportMenu
                labels={{
                  button: k('label'),
                  title: t('export.title'),
                  csv: k('csv'),
                  csvHelp: t('export.csv-help'),
                  xlsx: k('xlsx'),
                  xlsxHelp: t('export.xlsx-help'),
                  done: k('done'),
                  denied: k('denied'),
                  invalidFile: k('error.invalid'),
                  unavailable: k('error.unavailable'),
                  invalidRange: t('export.no-figure'),
                }}
                path={OWN_TAX_EXPORT_PATH}
                queryFor={(format) => {
                  const params = periodQuery(selection);
                  params.set('format', format);
                  return params.toString();
                }}
                fallbackName="mondapac-tax"
                zone={zone}
                disabled={!hasFigure}
              />
            ),
          }
        : {})}
    >
      {children}
    </PeriodSwitch>
  );
}
