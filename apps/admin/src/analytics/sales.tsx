import {
  ChartEmpty,
  DashboardCard,
  DefinitionHint,
  GridItem,
  KpiCard,
  colorClasses,
  type CategoryKey,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { CategoryDonut } from '../dashboard/kpi-charts.tsx';
import {
  PERIOD_KEY,
  guardDelta,
  kpiMoney,
  kpiRate,
  minorToMajor,
} from '../dashboard/kpi-format.ts';
import {
  CardSkeleton,
  Skeleton,
  Slot,
  part,
  useDelta,
  useRange,
  useStalled,
  type CardProps,
} from '../dashboard/kpi-parts.tsx';
import { MarketTargetCard } from '../dashboard/kpi-phase2.tsx';
import type { KpiMoney, KpiSectionName } from '../dashboard/kpi-types.ts';
import {
  AovCard,
  GmvCard,
  KPI_LAYOUT,
  MIN_ORDERS,
  OrdersCard,
  RevenueChart,
  financeOf,
  useCommon,
} from '../dashboard/kpis.tsx';
import { signedMinor } from '../sales/delivery-costs/report/report-format.ts';
import { numberFormat } from '../shared/intl.ts';

/** What the Sales page reads of the KPI answer, and nothing else. */
export const SALES_SECTIONS = [
  'finance',
  'operations',
  'market-target',
  'top-categories',
] as const satisfies readonly KpiSectionName[];

/** Goods refunded in the period, against the period before: more is worse. */
export function RefundedCard({ source, allowed, period }: CardProps) {
  const t = useTranslations('dashboard.kpis');
  const locale = useLocale();
  const stalled = useStalled();
  const delta = useDelta(period);
  const common = useCommon('refunded');
  const base = {
    ...common,
    icon: 'receipt' as const,
    tile: 'violet' as const,
    // The refunds list opens with the orders key; without it the card is not a link.
    ...(allowed.orders ? { href: '/refunds' } : {}),
  };
  return (
    <Slot
      source={source}
      layout={KPI_LAYOUT}
      fallback={<Skeleton icon="receipt" label={common.label} />}
    >
      {(result) => {
        const finance = financeOf(result, allowed);
        if (finance.kind === 'hidden') return null;
        if (finance.kind === 'failed') {
          return <KpiCard {...base} scope={t('refunded.scope-none')} error={stalled} />;
        }
        const { current, previous, deltas } = finance.kpis;
        const change = delta(
          guardDelta(deltas.refundedWithTax, current.refundedWithTax, previous.refundedWithTax),
          'percent',
          'worse',
        );
        return (
          <KpiCard
            {...base}
            value={kpiMoney(current.refundedWithTax, locale)}
            scope={
              current.refundRateBp === null
                ? t('refunded.scope-none')
                : t('refunded.scope', { rate: kpiRate(current.refundRateBp, locale) })
            }
            {...(change === undefined ? {} : { delta: change })}
          />
        );
      }}
    </Slot>
  );
}

const COLORS: readonly CategoryKey[] = ['cat-1', 'cat-2', 'cat-3', 'cat-4', 'cat-5'];

/** What a category sold less what it sold in the period before; the arrow and the sign say which way. */
function Change({
  now,
  before,
}: {
  readonly now: KpiMoney;
  readonly before: KpiMoney | undefined;
}) {
  const t = useTranslations('dashboard.kpis.categories');
  const locale = useLocale();
  if (before === undefined) return <span className="text-fg-muted">{t('change-none')}</span>;
  const change = BigInt(now.amountMinor) - BigInt(before.amountMinor);
  const text = signedMinor(String(change), now.currency, locale);
  if (change === 0n) return <span className="text-fg-muted">{text}</span>;
  return (
    <span className={`whitespace-nowrap ${change > 0n ? 'text-success-fg' : 'text-critical-fg'}`}>
      <span aria-hidden="true">{change > 0n ? '▲' : '▼'} </span>
      {text}
    </span>
  );
}

interface CategoryLine {
  readonly id: string;
  readonly name: string;
  readonly colorKey: CategoryKey;
  readonly now: KpiMoney;
  readonly before: KpiMoney | undefined;
}

/** The figures of the donut as a table, each category beside its own change. */
function CategoryTable({
  lines,
  caption,
  comparedWith,
}: {
  readonly lines: readonly CategoryLine[];
  readonly caption: string;
  readonly comparedWith: string;
}) {
  const t = useTranslations('dashboard.kpis.categories');
  const locale = useLocale();
  // One decimal on every row, so the column lines up.
  const share = numberFormat(locale, {
    style: 'percent',
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
  const total = lines.reduce((sum, line) => sum + BigInt(line.now.amountMinor), 0n);
  const head = 'px-2 py-2 font-medium sm:px-3';
  const cell = 'px-2 py-2 sm:px-3';
  return (
    <div className="min-w-0 overflow-x-auto">
      <table className="w-full text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead className="bg-muted text-fg-secondary">
          <tr>
            <th scope="col" className={`${head} text-start`}>
              {t('col.name')}
            </th>
            <th scope="col" className={`${head} text-end rtl:text-start`}>
              {t('col.sales')}
            </th>
            {/* A phone has no room for four columns; the donut's centre still says each share. */}
            <th scope="col" className={`${head} text-end rtl:text-start max-sm:hidden`}>
              {t('col.share')}
            </th>
            <th scope="col" className={`${head} text-end rtl:text-start`}>
              {t('col.change')}
              <span className="sr-only"> {comparedWith}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {lines.map((line) => (
            <tr key={line.id} className="border-t border-line-row">
              <th scope="row" className={`${cell} text-start font-normal text-fg`}>
                <span className="flex items-center gap-2">
                  <span
                    aria-hidden="true"
                    className={`size-3 shrink-0 rounded-full ${colorClasses(line.colorKey).bg}`}
                  />
                  <span className="min-w-0 break-words">
                    <bdi>{line.name}</bdi>
                  </span>
                </span>
              </th>
              <td className={`${cell} text-end rtl:text-start text-fg tabular-nums`}>
                {kpiMoney(line.now, locale)}
              </td>
              <td
                className={`${cell} text-end rtl:text-start text-fg-muted tabular-nums max-sm:hidden`}
              >
                {total === 0n
                  ? '-'
                  : share.format(
                      Number((BigInt(line.now.amountMinor) * 100_000n) / total) / 100_000,
                    )}
              </td>
              <td className={`${cell} text-end rtl:text-start tabular-nums`}>
                <Change now={line.now} before={line.before} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Sales by category over the whole row: the donut, and beside it a table with each category's sales,
 * share and change. The change compares a category with itself in the period before; everything past
 * the first five is Other in both periods.
 */
export function CategoryChangeCard({ source, allowed, period }: CardProps) {
  const t = useTranslations('dashboard.kpis');
  const locale = useLocale();
  const stalled = useStalled();
  const range = useRange();
  const frame = { id: 'analytics-sales-categories', title: t('categories.title') };
  return (
    <Slot source={source} layout={{ span: 12 }} fallback={<CardSkeleton {...frame} height={240} />}>
      {(result) => {
        const categories = part(result, allowed.money, (v) => v.topCategories);
        if (categories.kind === 'hidden') return null;
        if (categories.kind === 'failed') return <DashboardCard {...frame} error={stalled} />;
        const { rows, other } = categories.kpis;
        const orders = rows.reduce((sum, row) => sum + row.orders, 0);
        const currency = rows[0]?.salesWithTax.currency ?? '';
        const text = range(categories.value);
        const lines: CategoryLine[] = rows.map((row, index) => ({
          id: row.categoryId,
          name: row.name ?? t('categories.uncategorised'),
          colorKey: COLORS[index] ?? 'cat-other',
          now: row.salesWithTax,
          before: row.previousSalesWithTax,
        }));
        if (other !== null && other !== undefined) {
          lines.push({
            id: 'other',
            name: t('categories.other'),
            colorKey: 'cat-other',
            now: other.salesWithTax,
            before: other.previousSalesWithTax,
          });
        }
        return (
          <DashboardCard
            {...frame}
            scope={text === null ? t('categories.scope') : `${text} · ${t('categories.scope')}`}
            titleAdornment={
              <DefinitionHint
                label={t('def.what', { name: frame.title })}
                definition={`${t('def.categories')} ${t('def.categories-change')}`}
              />
            }
          >
            {rows.length === 0 ? (
              <ChartEmpty message={t('categories.empty')} height={176} />
            ) : orders < MIN_ORDERS ? (
              <ChartEmpty
                message={t('categories.insufficient')}
                hint={t('categories.insufficient-hint', { count: MIN_ORDERS })}
                height={176}
              />
            ) : (
              <div className="grid min-w-0 items-center gap-6 lg:grid-cols-[15rem_minmax(0,1fr)]">
                <CategoryDonut
                  title={frame.title}
                  legend={false}
                  segments={rows.map((row, index) => ({
                    id: row.categoryId,
                    label: row.name ?? t('categories.uncategorised'),
                    value: minorToMajor(row.salesWithTax.amountMinor, currency, locale),
                    colorKey: COLORS[index] ?? 'cat-other',
                  }))}
                  {...(other === null || other === undefined
                    ? {}
                    : { outside: minorToMajor(other.salesWithTax.amountMinor, currency, locale) })}
                  currency={currency}
                  locale={locale}
                />
                <CategoryTable
                  lines={lines}
                  caption={frame.title}
                  comparedWith={t(`compared.${PERIOD_KEY[period]}`)}
                />
              </div>
            )}
          </DashboardCard>
        );
      }}
    </Slot>
  );
}

/** The cards of Analytics > Sales, in order. Each shows only with its own key. */
export function SalesCards({
  editToken,
  ...cards
}: CardProps & {
  /** The session's CSRF token when it may change the monthly target. */
  readonly editToken?: string | undefined;
}) {
  // Without the target beside it the chart takes the whole row.
  const alone = !cards.allowed.target;
  return (
    <>
      <GmvCard {...cards} />
      <OrdersCard {...cards} />
      <AovCard {...cards} />
      <RefundedCard {...cards} />
      <RevenueChart {...cards} layout={{ span: alone ? 12 : 8, tabletSpan: 12 }} />
      <GridItem span={4} tabletSpan={12}>
        <MarketTargetCard {...cards} editToken={editToken} />
      </GridItem>
      <CategoryChangeCard {...cards} />
    </>
  );
}
