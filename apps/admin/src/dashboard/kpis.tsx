import {
  ActivityTable,
  ChartEmpty,
  DashboardCard,
  DashboardSlot,
  DefinitionHint,
  KpiCard,
  formatCount,
  type ActivityColumn,
  type ColorKey,
  type GridLayout,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { RevenueChartCard, StatusBar, type Measure, type RevenueDay } from './kpi-charts.tsx';
import {
  CHART_HEIGHT,
  kpiDayLabel,
  kpiMoney,
  kpiRate,
  guardDelta,
  PERIOD_KEY,
  minorToMajor,
  minutesBetween,
} from './kpi-format.ts';
import { selectionHref } from './kpi-range.ts';
import {
  CardSkeleton,
  Skeleton,
  Slot,
  part,
  useDelta,
  useRange,
  useStalled,
  type CardProps,
  type Source,
} from './kpi-parts.tsx';
import {
  type AdminKpis,
  type KpiAllowed,
  type FinanceKpis,
  type KpiAnswer,
  type OperationsKpis,
  type SameDayShare,
  type TopSellerRow,
} from './kpi-types.ts';
import { ordersHref, type OrdersLink } from '../orders/orders-link.ts';

/** The four headline cards: four across on desktop, two by two on a tablet and wide phone. */
export const KPI_LAYOUT: GridLayout = { span: 3, tabletSpan: 6, phoneSpan: 6, mobileOrder: 'kpi' };
/** A headline card: its place in the grid is the page's to give. */
type HeadlineProps = CardProps & { readonly layout?: GridLayout };
const CHART_LAYOUT: GridLayout = { span: 8, tabletSpan: 12 };
const WIDE_LAYOUT: GridLayout = { span: 12 };

/**
 * The Orders list placed in the shown period (drill-down). The KPI days are Market days of paid
 * orders; the list filters placed days on the admin's clock, so the list is the closest match,
 * not the same count. Without a period (an older answer) the plain list.
 */
const periodOrders = (value: { readonly period: AdminKpis['period'] }): string =>
  value.period === null
    ? ordersHref()
    : ordersHref({ from: value.period.current.from, to: value.period.current.to });

/**
 * The link to the Orders list, only with that list's own key: figures of money show to an admin who
 * may not open the orders, and must not lead them to a refusal.
 */
const ordersLink = (
  allowed: KpiAllowed,
  href: string = ordersHref(),
): { readonly href?: string } => (allowed.orders ? { href } : {});

export const financeOf = (result: KpiAnswer, allowed: KpiAllowed) =>
  part<FinanceKpis>(result, allowed.money, (v) => v.finance);
export const operationsOf = (result: KpiAnswer, allowed: KpiAllowed) =>
  part<OperationsKpis>(result, allowed.orders, (v) => v.operations);

export function useCommon(
  id: 'gmv' | 'orders' | 'net' | 'aov' | 'refunded' | 'take' | 'holds' | 'disputes',
) {
  const t = useTranslations('dashboard.kpis');
  const label = t(`${id}.label`);
  return {
    label,
    definition: t(`def.${id}`),
    definitionLabel: t('def.what', { name: label }),
  };
}

const TRENDS = (series: readonly string[], currency: string, locale: string): number[] =>
  series.map((amount) => minorToMajor(amount, currency, locale));

export function GmvCard({ source, allowed, period, layout = KPI_LAYOUT }: HeadlineProps) {
  const t = useTranslations('dashboard.kpis');
  const locale = useLocale();
  const stalled = useStalled();
  const delta = useDelta(period);
  const common = useCommon('gmv');
  const base = {
    ...common,
    icon: 'wallet' as const,
    tile: 'blue' as const,
    ...ordersLink(allowed),
    highlight: true,
  };
  return (
    <Slot
      source={source}
      layout={layout}
      fallback={<Skeleton icon="wallet" label={common.label} />}
    >
      {(result) => {
        const finance = financeOf(result, allowed);
        if (finance.kind === 'hidden') return null;
        if (finance.kind === 'failed') {
          return <KpiCard {...base} scope={t(`compared.${PERIOD_KEY[period]}`)} error={stalled} />;
        }
        const { current, deltas, series, currency } = finance.kpis;
        const change = delta(
          guardDelta(deltas.gmvWithTax, current.gmvWithTax, finance.kpis.previous.gmvWithTax),
          'percent',
          'better',
        );
        return (
          <KpiCard
            {...base}
            {...ordersLink(allowed, periodOrders(finance.value))}
            value={kpiMoney(current.gmvWithTax, locale)}
            scope={t('gmv.scope', { excl: kpiMoney(current.gmvWithoutTax, locale) })}
            {...(change === undefined ? {} : { delta: change })}
            sparkline={TRENDS(
              series.map((point) => point.gmvWithTax),
              currency,
              locale,
            )}
          />
        );
      }}
    </Slot>
  );
}

export function OrdersCard({ source, allowed, period, layout = KPI_LAYOUT }: HeadlineProps) {
  const t = useTranslations('dashboard.kpis');
  const locale = useLocale();
  const stalled = useStalled();
  const delta = useDelta(period);
  const common = useCommon('orders');
  const base = {
    ...common,
    icon: 'package' as const,
    tile: 'aqua' as const,
    ...ordersLink(allowed),
    scope: t('orders.scope'),
  };
  return (
    <Slot
      source={source}
      layout={layout}
      fallback={<Skeleton icon="package" label={common.label} />}
    >
      {(result) => {
        const operations = operationsOf(result, allowed);
        if (operations.kind === 'hidden') return null;
        if (operations.kind === 'failed') return <KpiCard {...base} error={stalled} />;
        const { current, deltas, series } = operations.kpis;
        const change = delta(
          guardDelta(deltas.ordersPaid, current.ordersPaid, operations.kpis.previous.ordersPaid),
          'percent',
          'better',
        );
        return (
          <KpiCard
            {...base}
            href={periodOrders(operations.value)}
            value={formatCount(current.ordersPaid, false, locale)}
            {...(change === undefined ? {} : { delta: change })}
            sparkline={series.map((point) => point.ordersPaid)}
          />
        );
      }}
    </Slot>
  );
}

/**
 * Mondapac net revenue. Until the Market has a week of matching ledger the API sends no figure and
 * the card says so; a total with a part not recorded is never drawn as a number (the card names
 * what is missing); a failed net read is an error in place while the GMV card still shows.
 */
export function NetCard({ source, allowed, period, layout = KPI_LAYOUT }: HeadlineProps) {
  const t = useTranslations('dashboard.kpis');
  const locale = useLocale();
  const delta = useDelta(period);
  const common = useCommon('net');
  const base = {
    ...common,
    icon: 'receipt' as const,
    tile: 'violet' as const,
    ...ordersLink(allowed),
  };
  return (
    <Slot
      source={source}
      layout={layout}
      fallback={<Skeleton icon="receipt" label={common.label} />}
    >
      {(result) => {
        const finance = financeOf(result, allowed);
        if (finance.kind === 'hidden') return null;
        const scope = t('net.scope-empty');
        if (finance.kind === 'failed') {
          return <KpiCard {...base} scope={scope} error={t('net.failed')} />;
        }
        const { net } = finance.kpis;
        if (net === null) return <KpiCard {...base} scope={scope} error={t('net.failed')} />;
        const { current } = net;
        if (!net.readiness.ready || current === null) {
          return <KpiCard {...base} scope={scope} note={t('net.not-ready')} />;
        }
        if (current.total.status === 'partial') {
          const missing = current.total.missing
            .map((name) =>
              t.has(`component.${name}`) ? t(`component.${name}` as 'component.commission') : name,
            )
            .join(', ');
          return <KpiCard {...base} scope={scope} note={t('net.partial', { missing })} />;
        }
        const rate = net.takeRate.current;
        const rateScope =
          rate === null || rate.status === 'no-sales' || rate.rateBp === undefined
            ? t('net.scope-none')
            : rate.status === 'complete'
              ? t('net.scope', { rate: kpiRate(rate.rateBp, locale) })
              : t('net.scope-partial', {
                  rate: kpiRate(rate.rateBp, locale),
                  basis: (rate.basis ?? [])
                    .map((name) =>
                      t.has(`component.${name}`)
                        ? t(`component.${name}` as 'component.commission')
                        : name,
                    )
                    .join(', '),
                });
        const before = net.previous?.total.status === 'complete' ? net.previous.total.amount : null;
        const change = delta(
          guardDelta(net.deltas.total, current.total.amount, before),
          'percent',
          'better',
        );
        return (
          <KpiCard
            {...base}
            value={kpiMoney(current.total.amount, locale)}
            scope={rateScope}
            {...(change === undefined ? {} : { delta: change })}
          />
        );
      }}
    </Slot>
  );
}

export function AovCard({ source, allowed, period, layout = KPI_LAYOUT }: HeadlineProps) {
  const t = useTranslations('dashboard.kpis');
  const locale = useLocale();
  const stalled = useStalled();
  const delta = useDelta(period);
  const common = useCommon('aov');
  const base = {
    ...common,
    icon: 'tag' as const,
    tile: 'slate' as const,
    ...ordersLink(allowed),
    scope: t('aov.scope'),
  };
  return (
    <Slot source={source} layout={layout} fallback={<Skeleton icon="tag" label={common.label} />}>
      {(result) => {
        const finance = financeOf(result, allowed);
        if (finance.kind === 'hidden') return null;
        if (finance.kind === 'failed') return <KpiCard {...base} error={stalled} />;
        const { current, deltas } = finance.kpis;
        if (current.averageOrderWithTax === null) {
          return <KpiCard {...base} note={t('aov.none')} />;
        }
        const change = delta(
          guardDelta(
            deltas.averageOrderWithTax,
            current.averageOrderWithTax,
            finance.kpis.previous.averageOrderWithTax,
          ),
          'percent',
          'better',
        );
        return (
          <KpiCard
            {...base}
            value={kpiMoney(current.averageOrderWithTax, locale)}
            {...(change === undefined ? {} : { delta: change })}
          />
        );
      }}
    </Slot>
  );
}

export function RevenueChart({
  source,
  allowed,
  period,
  layout = CHART_LAYOUT,
}: CardProps & {
  /**
   * Beside the monthly target by default; the whole row where no card stands beside it; null for a
   * page that places the card itself.
   */
  readonly layout?: GridLayout | null;
}) {
  const t = useTranslations('dashboard.kpis');
  const locale = useLocale();
  const stalled = useStalled();
  const range = useRange();
  const frame = { id: 'dash-gmv', title: t('chart.title') };
  return (
    <Slot
      source={source}
      {...(layout === null ? {} : { layout })}
      fallback={<CardSkeleton {...frame} height={CHART_HEIGHT} />}
    >
      {(result) => {
        const finance = financeOf(result, allowed);
        const operations = operationsOf(result, allowed);
        if (finance.kind === 'hidden' && operations.kind === 'hidden') return null;
        if (finance.kind !== 'ok' && operations.kind !== 'ok') {
          return <DashboardCard {...frame} error={stalled} />;
        }
        const measures: Measure[] = [
          ...(finance.kind === 'ok' ? (['gmv'] as const) : []),
          ...(operations.kind === 'ok' ? (['orders'] as const) : []),
          ...(finance.kind === 'ok' ? (['refunded'] as const) : []),
        ];
        const failed: Measure[] = [
          ...(finance.kind === 'failed' ? (['gmv'] as const) : []),
          ...(operations.kind === 'failed' ? (['orders'] as const) : []),
        ];
        const currency = finance.kind === 'ok' ? finance.kpis.currency : '';
        const days = (rows: 'series' | 'previousSeries'): RevenueDay[] => {
          const money = finance.kind === 'ok' ? finance.kpis[rows] : null;
          const count = operations.kind === 'ok' ? operations.kpis[rows] : null;
          const orders = new Map((count ?? []).map((point) => [point.day, point.ordersPaid]));
          const base = money ?? count ?? [];
          return base.map((point, index) => {
            const gmv = money?.[index];
            const ordersToday = orders.get(point.day);
            const label = kpiDayLabel(point.day, locale);
            return {
              label,
              ...(rows === 'series' && allowed.orders
                ? {
                    link: {
                      href: ordersHref({ from: point.day, to: point.day }),
                      label: t('chart.open-day', { day: label }),
                    },
                  }
                : {}),
              ...(gmv === undefined
                ? {}
                : {
                    gmv: minorToMajor(gmv.gmvWithTax, currency, locale),
                    refunded: minorToMajor(gmv.refundedWithTax, currency, locale),
                  }),
              ...(ordersToday === undefined ? {} : { orders: ordersToday }),
            };
          });
        };
        const value =
          finance.kind === 'ok'
            ? finance.value
            : operations.kind === 'ok'
              ? operations.value
              : null;
        const refreshed = [value?.finance, value?.operations]
          .map((section) => (section?.status === 'ok' ? section.refreshedAt : null))
          .filter((at): at is string => at !== null && at !== undefined)
          .sort()
          .at(-1);
        const minutes =
          value === null || refreshed === undefined
            ? null
            : minutesBetween(refreshed, value.generatedAt);
        const scope = [
          value === null ? null : range(value),
          t('market-time'),
          minutes === null ? t('no-data-yet') : t('updated', { minutes }),
        ]
          .filter((part): part is string => part !== null)
          .join(' · ');
        return (
          <RevenueChartCard
            id={frame.id}
            scope={scope}
            currency={currency}
            locale={locale}
            periodLabel={t(`period.${PERIOD_KEY[period]}`)}
            days={days('series')}
            previousDays={days('previousSeries')}
            measures={measures}
            failed={failed}
            definition={t('def.chart')}
            {...(allowed.orders
              ? { actionHref: value === null ? ordersHref() : periodOrders(value) }
              : {})}
          />
        );
      }}
    </Slot>
  );
}

/** Fewer orders than this say too little to rank or split. */
export const MIN_ORDERS = 5;

function Tile({
  label,
  children,
  hint,
}: {
  readonly label: string;
  readonly children: ReactNode;
  readonly hint?: string | undefined;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5 rounded-md border border-line bg-muted p-3">
      <span className="text-xs text-fg-muted">{label}</span>
      {children}
      {hint === undefined ? null : <span className="text-xs text-fg-muted">{hint}</span>}
    </div>
  );
}

const FIGURE = 'text-xl font-semibold tabular-nums text-fg';
const WORDS = 'text-sm font-medium text-fg-secondary';

function SameDayTile({ same }: { readonly same: SameDayShare }) {
  const t = useTranslations('dashboard.kpis.status.same-day');
  const locale = useLocale();
  if (same.status === 'available') {
    return (
      <Tile
        label={t('label')}
        hint={t('of', {
          sameDay: formatCount(same.sameDay, false, locale),
          paid: formatCount(same.paid, false, locale),
        })}
      >
        <span className={FIGURE}>{kpiRate(same.rateBp, locale)}</span>
      </Tile>
    );
  }
  if (same.status === 'not-enough-data') {
    return (
      <Tile
        label={t('label')}
        hint={t('not-enough-hint', { minimum: same.minimum, paid: same.paid })}
      >
        <span className={WORDS}>{t('not-enough')}</span>
      </Tile>
    );
  }
  return (
    <Tile label={t('label')} hint={t('unavailable-hint', { count: same.unknownMethod })}>
      <span className={WORDS}>{t('unavailable')}</span>
    </Tile>
  );
}

/**
 * The parts of the status bar, in its order, and the Orders list filter each opens (drill-down).
 * Refunded has no matching filter on the list (refunds have their own list by refund day): it
 * stays a plain row.
 */
const STATUS_PARTS: readonly {
  readonly id: 'delivered' | 'shipped' | 'to-ship' | 'cancelled' | 'refunded';
  readonly key: 'delivered' | 'shipped' | 'toShip' | 'cancelled' | 'refunded';
  readonly colorKey: ColorKey;
  readonly link: Pick<OrdersLink, 'status' | 'fulfilment'> | null;
}[] = [
  { id: 'delivered', key: 'delivered', colorKey: 'cat-1', link: { fulfilment: 'delivered' } },
  { id: 'shipped', key: 'shipped', colorKey: 'cat-2', link: { fulfilment: 'shipped' } },
  { id: 'to-ship', key: 'toShip', colorKey: 'cat-3', link: { fulfilment: 'to-ship' } },
  { id: 'cancelled', key: 'cancelled', colorKey: 'status-danger', link: { status: 'cancelled' } },
  { id: 'refunded', key: 'refunded', colorKey: 'status-attention', link: null },
];

export function OrdersByStatus({ source, allowed }: CardProps) {
  const t = useTranslations('dashboard.kpis');
  const locale = useLocale();
  const stalled = useStalled();
  const range = useRange();
  const frame = { id: 'dash-orders-status', title: t('status.title') };
  return (
    <Slot source={source} fallback={<CardSkeleton {...frame} height={220} />}>
      {(result) => {
        const status = part(result, allowed.orders, (v) => v.ordersByStatus);
        if (status.kind === 'hidden') return null;
        if (status.kind === 'failed') return <DashboardCard {...frame} error={stalled} />;
        const k = status.kpis;
        const operations = status.value.operations;
        const state = k.paid === 0 ? 'empty' : k.paid < MIN_ORDERS ? 'insufficient' : undefined;
        const text = range(status.value);
        const days = status.value.period?.current;
        const statusLink = (filter: Pick<OrdersLink, 'status' | 'fulfilment'>) =>
          ordersHref({
            ...filter,
            ...(days === undefined ? {} : { from: days.from, to: days.to }),
          });
        return (
          <DashboardCard
            {...frame}
            scope={text === null ? t('status.scope') : `${text} · ${t('status.scope')}`}
            action={{ href: periodOrders(status.value), label: t('status.action') }}
            titleAdornment={
              <DefinitionHint
                label={t('def.what', { name: frame.title })}
                definition={t('def.status')}
              />
            }
          >
            <div className="flex flex-col gap-3">
              <StatusBar
                title={frame.title}
                locale={locale}
                {...(state === undefined ? {} : { state })}
                items={STATUS_PARTS.map((part) => {
                  const label = t(`status.${part.id}`);
                  const link = part.link === null ? null : statusLink(part.link);
                  return {
                    id: part.id,
                    label,
                    value: k[part.key],
                    colorKey: part.colorKey,
                    ...(link === null
                      ? {}
                      : {
                          href: link,
                          linkLabel:
                            text === null
                              ? t('status.open', { state: label })
                              : t('status.open-range', { state: label, range: text }),
                        }),
                  };
                })}
              />
              {state === 'insufficient' ? (
                <p className="text-xs text-fg-muted">
                  {t('status.insufficient-hint', { count: MIN_ORDERS })}
                </p>
              ) : null}
              <div className="grid grid-cols-2 gap-3">
                {operations === null ? null : operations.status === 'ok' ? (
                  <Tile
                    label={t('status.on-time.label')}
                    hint={t('status.on-time.value', {
                      count: formatCount(operations.kpis.current.ordersShipped, false, locale),
                    })}
                  >
                    {operations.kpis.current.onTimeRateBp === null ? (
                      <span className={WORDS}>{t('status.on-time.none')}</span>
                    ) : (
                      <span className={FIGURE}>
                        {kpiRate(operations.kpis.current.onTimeRateBp, locale)}
                      </span>
                    )}
                  </Tile>
                ) : (
                  <Tile label={t('status.on-time.label')}>
                    <span role="alert" className="text-sm text-critical-fg">
                      {stalled}
                    </span>
                  </Tile>
                )}
                <SameDayTile same={k.sameDayShare} />
              </div>
            </div>
          </DashboardCard>
        );
      }}
    </Slot>
  );
}

export function TopSellers({
  source,
  allowed,
  canOpenSellers,
}: CardProps & { readonly canOpenSellers: boolean }) {
  const t = useTranslations('dashboard.kpis');
  const locale = useLocale();
  const stalled = useStalled();
  const range = useRange();
  const frame = { id: 'dash-top-sellers', title: t('sellers.title') };
  return (
    <Slot source={source} layout={WIDE_LAYOUT} fallback={<CardSkeleton {...frame} height={160} />}>
      {(result) => {
        const sellers = part(result, allowed.money, (v) => v.topSellers);
        if (sellers.kind === 'hidden') return null;
        if (sellers.kind === 'failed') return <DashboardCard {...frame} error={stalled} />;
        const { rows } = sellers.kpis;
        const top = Math.max(
          0,
          ...rows
            .map((row) => minorToMajor(row.gmvWithTax.amountMinor, row.gmvWithTax.currency, locale))
            .filter(Number.isFinite),
        );
        const columns: ActivityColumn<TopSellerRow>[] = [
          {
            id: 'store',
            header: t('sellers.col.store'),
            kind: 'title',
            cell: (row) => {
              const name = row.storeName ?? t('sellers.unnamed');
              const width =
                top > 0
                  ? Math.max(
                      2,
                      (minorToMajor(row.gmvWithTax.amountMinor, row.gmvWithTax.currency, locale) /
                        top) *
                        100,
                    )
                  : 0;
              return (
                <div className="flex flex-col gap-1.5">
                  {canOpenSellers ? (
                    <a
                      className="font-medium text-link underline"
                      href={`/sellers/${encodeURIComponent(row.sellerId)}`}
                    >
                      {name}
                    </a>
                  ) : (
                    <span className="font-medium">{name}</span>
                  )}
                  <span
                    aria-hidden="true"
                    className="block h-1.5 w-full max-w-64 overflow-hidden rounded-full bg-chart-track"
                  >
                    <span
                      className="block h-full rounded-full bg-chart-series"
                      style={{ width: `${width}%` }}
                    />
                  </span>
                </div>
              );
            },
          },
          {
            id: 'gmv',
            header: t('sellers.col.gmv'),
            kind: 'labelled',
            size: 'figure',
            align: 'end',
            cell: (row) => kpiMoney(row.gmvWithTax, locale),
          },
          {
            id: 'orders',
            header: t('sellers.col.orders'),
            kind: 'labelled',
            size: 'figure',
            align: 'end',
            cell: (row) => formatCount(row.ordersPaid, false, locale),
          },
          {
            id: 'on-time',
            header: t('sellers.col.on-time'),
            kind: 'labelled',
            size: 'figure',
            align: 'end',
            cell: (row) => kpiRate(row.onTimeRateBp, locale),
          },
          {
            id: 'refunds',
            header: t('sellers.col.refunds'),
            kind: 'labelled',
            size: 'figure',
            align: 'end',
            cell: (row) => kpiRate(row.refundRateBp, locale),
          },
        ];
        const text = range(sellers.value);
        return (
          <DashboardCard
            {...frame}
            scope={text === null ? t('sellers.scope') : `${text} · ${t('sellers.scope')}`}
            {...(canOpenSellers
              ? { action: { href: '/sellers', label: t('sellers.action') } }
              : {})}
            titleAdornment={
              <DefinitionHint
                label={t('def.what', { name: frame.title })}
                definition={t('def.sellers')}
              />
            }
            flush={rows.length > 0}
          >
            {rows.length === 0 ? (
              <ChartEmpty message={t('sellers.empty')} height={120} />
            ) : (
              <ActivityTable
                caption={frame.title}
                columns={columns}
                rows={rows}
                rowKey={(row) => row.sellerId}
              />
            )}
          </DashboardCard>
        );
      }}
    </Slot>
  );
}

/**
 * In place of the figures when the range is refused: one line with the way out. The reason is
 * under the field in the page header, so it is not said twice.
 */
export function InvalidRangeNote({
  source,
  backHref = selectionHref({ id: '30d' }),
}: {
  readonly source: Source;
  /** The page's own address on a good period; the home page's by default. */
  readonly backHref?: string;
}) {
  const t = useTranslations('dashboard.kpis.range');
  return (
    <DashboardSlot layout={{ span: 12, mobileOrder: 'kpi' }} source={source} fallback={null}>
      {(result) =>
        result === null || result.kind !== 'invalid' ? null : (
          <p className="w-full min-w-0 rounded-lg border border-line bg-surface p-4 text-sm text-fg-secondary">
            {t('choose')}{' '}
            <a className="font-medium text-link underline" href={backHref}>
              {t('back')}
            </a>
          </p>
        )
      }
    </DashboardSlot>
  );
}
