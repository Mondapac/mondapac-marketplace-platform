import {
  ActivityCardSkeleton,
  ChartCardSkeleton,
  DashboardGrid,
  DashboardLoading,
  DashboardSlot,
  GridItem,
  StatCardSkeleton,
} from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import type { KpiSelection } from '../../../dashboard/kpi-range.ts';
import { RetryError } from '../../../dashboard/retry-error.tsx';
import { ReportBody } from './report-body.tsx';
import { ReportFrame } from './report-frame.tsx';
import { reportHref } from './report-href.ts';
import type { ReportSource } from './report-types.ts';

/** The placeholder of the report: the same cards in the same places, with their real titles. */
function ReportSkeleton() {
  const t = useTranslations();
  const labels = { slowLabel: t('route.slow'), stalledLabel: t('dashboard.error.card') };
  const r = useTranslations('delivery-costs.report');
  const kpis = [
    ['result', 'wallet'],
    ['buyers-paid', 'receipt'],
    ['courier-cost', 'package'],
    ['free-delivery', 'tag'],
  ] as const;
  const column = (id: string, header: string, end = true) => ({
    id,
    header,
    kind: 'labelled' as const,
    ...(end ? { align: 'end' as const } : {}),
  });
  return (
    <DashboardGrid>
      {kpis.map(([key, icon]) => (
        <GridItem key={key} span={3} tabletSpan={6} phoneSpan={6} mobileOrder="kpi">
          <StatCardSkeleton
            as="div"
            icon={icon}
            label={r(`kpi.${key}.label`)}
            stalledLabel={labels.stalledLabel}
          />
        </GridItem>
      ))}
      <GridItem span={8} tabletSpan={12}>
        <ChartCardSkeleton
          id="delivery-report-daily"
          title={r('daily.title')}
          height={320}
          {...labels}
        />
      </GridItem>
      <GridItem span={4} tabletSpan={12}>
        <ChartCardSkeleton
          id="delivery-report-bridge"
          title={r('bridge.title')}
          height={320}
          {...labels}
        />
      </GridItem>
      <GridItem>
        <ActivityCardSkeleton
          id="delivery-report-breakdown"
          title={r('breakdown.title')}
          columns={[
            { id: 'name', header: r('breakdown.option.courier'), kind: 'title' },
            column('deliveries', r('breakdown.col.deliveries')),
            column('buyers-paid', r('breakdown.col.buyers-paid')),
            column('free-delivery', r('breakdown.col.free-delivery')),
            column('courier-cost', r('breakdown.col.courier-cost')),
            column('average-cost', r('breakdown.col.average-cost')),
            column('result', r('breakdown.col.result')),
          ]}
          rows={5}
          {...labels}
        />
      </GridItem>
      <GridItem span={4} tabletSpan={12}>
        <ChartCardSkeleton
          id="delivery-report-free"
          title={r('free.title')}
          height={240}
          {...labels}
        />
      </GridItem>
      <GridItem span={8} tabletSpan={12}>
        <ActivityCardSkeleton
          id="delivery-report-losses"
          title={r('losses.title')}
          columns={[
            { id: 'order', header: r('losses.col.order'), kind: 'title' },
            column('store', r('losses.col.store'), false),
            column('reason', r('losses.col.reason'), false),
            column('buyer-paid', r('losses.col.buyer-paid')),
            column('cost', r('losses.col.cost')),
            column('result', r('losses.col.result')),
          ]}
          rows={5}
          {...labels}
        />
      </GridItem>
    </DashboardGrid>
  );
}

/**
 * The report of Analytics > Delivery costs: what delivery earned or cost the platform in a period,
 * and why. It is one read, so it shows or fails as a whole; the title row, the period and what sits
 * above the report stay either way.
 */
export function ReportView({
  title,
  source,
  selection,
  today,
  zone,
  canExport,
  canOpenOrders,
  canOpenRows,
  above,
}: {
  readonly title: string;
  readonly source: ReportSource;
  readonly selection: KpiSelection;
  /** The Market's day now. */
  readonly today: string;
  readonly zone: string;
  readonly canExport: boolean;
  readonly canOpenOrders: boolean;
  readonly canOpenRows: boolean;
  /** Between the title row and the report. */
  readonly above?: ReactNode;
}) {
  const t = useTranslations();
  const range = useTranslations('dashboard.kpis.range');
  const fields =
    source !== null && !(source instanceof Promise) && source.kind === 'invalid'
      ? source.fields
      : [];
  return (
    <DashboardLoading label={t('delivery-costs.report.loading')} className="flex flex-col gap-4">
      <ReportFrame
        title={title}
        selection={selection}
        today={today}
        zone={zone}
        fields={fields}
        canExport={canExport}
        above={above}
      >
        <DashboardSlot source={source} fallback={<ReportSkeleton />}>
          {(result) => {
            if (result === null) return <p className="text-fg-muted">{t('analytics.no-access')}</p>;
            if (result.kind === 'error') return <RetryError height={240} />;
            if (result.kind === 'invalid') {
              return (
                <p className="rounded-lg border border-line bg-surface p-4 text-sm text-fg-secondary">
                  {range('choose')}{' '}
                  <a className="font-medium text-link underline" href={reportHref({ id: '30d' })}>
                    {range('back')}
                  </a>
                </p>
              );
            }
            return (
              <ReportBody
                report={result.value}
                selection={selection}
                canOpenOrders={canOpenOrders}
                canOpenRows={canOpenRows}
              />
            );
          }}
        </DashboardSlot>
      </ReportFrame>
    </DashboardLoading>
  );
}
