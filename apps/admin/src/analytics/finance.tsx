import { ChartEmpty, DashboardCard, DefinitionHint, KpiCard, formatCount } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { kpiDayLabel, kpiMoney, kpiRate } from '../dashboard/kpi-format.ts';
import {
  CardSkeleton,
  Skeleton,
  Slot,
  useDelta,
  useRange,
  useStalled,
  type CardProps,
} from '../dashboard/kpi-parts.tsx';
import { failedCard, joined } from '../dashboard/kpi-phase2.tsx';
import type { KpiSelection } from '../dashboard/kpi-range.ts';
import {
  NET_REVENUE_PARTS,
  netRevenueSections,
  type AdminKpis,
  type KpiAllowed,
  type KpiAnswer,
  type KpiSectionName,
  type MarketHealth,
  type NetRevenueCoverage,
  type NetRevenueKpis,
  type NetRevenuePart,
  type NetRevenueRange,
} from '../dashboard/kpi-types.ts';
import { KPI_LAYOUT, useCommon } from '../dashboard/kpis.tsx';
import { NetCard, netRevenueOf, useWithheld } from '../dashboard/net-revenue.tsx';
import { listText } from '../shared/intl.ts';
import { GstBeside, isZero, negated } from './finance-gst.tsx';
import { analyticsHref } from './pages.ts';

/**
 * What the Finance page reads of the KPI answer, and nothing else: net revenue, or the commission in
 * its place, by what the session may see. Beside net revenue it is Mondapac's own GST, too.
 */
export const financeSections = (allowed: KpiAllowed): readonly KpiSectionName[] => [
  ...netRevenueSections(allowed),
  ...(allowed.netRevenue && allowed.ownTax ? (['highlight-tax'] as const) : []),
  'payouts-on-hold',
  'dispute-rate',
];

/**
 * Net revenue as a share of the GMV without GST of the orders it counts. It has a rate only when net
 * revenue has an amount; the card beside it says why there is none.
 */
export function TakeRateCard({ source, allowed, period }: CardProps) {
  const t = useTranslations('dashboard.kpis');
  const locale = useLocale();
  const stalled = useStalled();
  const delta = useDelta(period);
  const common = useCommon('take');
  const base = { ...common, icon: 'tag' as const, tile: 'blue' as const, scope: t('take.scope') };
  return (
    <Slot
      source={source}
      layout={KPI_LAYOUT}
      fallback={<Skeleton icon="tag" label={common.label} />}
    >
      {(result) => {
        const net = netRevenueOf(result, allowed);
        if (net.kind === 'hidden') return null;
        if (net.kind === 'failed') return <KpiCard {...base} error={stalled} />;
        const { current, deltas } = net.kpis;
        if (current.status === 'withheld') return <KpiCard {...base} note={t('take.withheld')} />;
        if (current.takeRateBp === null) return <KpiCard {...base} note={t('take.none')} />;
        // A higher rate is not simply better (sellers pay it), so it carries no judgement colour.
        const change = delta(deltas.takeRateBp, 'points', 'better');
        return (
          <KpiCard
            {...base}
            value={kpiRate(current.takeRateBp, locale)}
            {...(change === undefined ? {} : { delta: { ...change, sentiment: 'neutral' } })}
          />
        );
      }}
    </Slot>
  );
}

/** One number of the health section: left out, failed, or its value. */
function healthOf<K extends 'payoutsOnHold' | 'disputeRate'>(
  result: KpiAnswer,
  allowed: boolean,
  key: K,
): NonNullable<MarketHealth[K]> | 'hidden' | 'failed' {
  if (!allowed) return 'hidden';
  if (result.kind === 'error') return 'failed';
  const number = result.value.health?.[key];
  if (number === null || number === undefined) return 'hidden';
  return number.status === 'error' ? 'failed' : number;
}

/** Payout holds that are active now, whatever the period. The money they keep is not recorded. */
export function PayoutsOnHoldCard({ source, allowed }: CardProps) {
  const t = useTranslations('dashboard.kpis');
  const locale = useLocale();
  const stalled = useStalled();
  const common = useCommon('holds');
  const base = {
    ...common,
    icon: 'clock' as const,
    tile: 'aqua' as const,
    scope: t('holds.scope'),
  };
  return (
    <Slot
      source={source}
      layout={KPI_LAYOUT}
      fallback={<Skeleton icon="clock" label={common.label} />}
    >
      {(result) => {
        const holds = healthOf(result, allowed.money, 'payoutsOnHold');
        if (holds === 'hidden') return null;
        if (holds === 'failed' || holds.count === undefined) {
          return <KpiCard {...base} error={stalled} />;
        }
        return (
          <KpiCard
            {...base}
            value={formatCount(holds.count, false, locale)}
            {...(holds.amount?.status === 'not-available'
              ? { scope: t('holds.scope-no-amount') }
              : {})}
          />
        );
      }}
    </Slot>
  );
}

/** Disputes opened in the period as a share of the seller orders paid in it. */
export function DisputeRateCard({ source, allowed }: CardProps) {
  const t = useTranslations('dashboard.kpis');
  const locale = useLocale();
  const stalled = useStalled();
  const common = useCommon('disputes');
  const base = {
    ...common,
    icon: 'shield-check' as const,
    tile: 'slate' as const,
    scope: t('disputes.scope'),
    // The key that shows the figure also opens the list. Its views go by stage, not by the report's
    // period, so the link opens every case and not only those that wait for evidence.
    href: '/disputes?view=all',
  };
  return (
    <Slot
      source={source}
      layout={KPI_LAYOUT}
      fallback={<Skeleton icon="shield-check" label={common.label} />}
    >
      {(result) => {
        const rate = healthOf(result, allowed.disputes, 'disputeRate');
        if (rate === 'hidden') return null;
        if (rate === 'failed') return <KpiCard {...base} error={stalled} />;
        const { disputes, paidSellerOrders: paid, rateBp } = rate;
        if (!paid || disputes === undefined || rateBp === null || rateBp === undefined) {
          return <KpiCard {...base} note={t('disputes.none')} />;
        }
        return (
          <KpiCard
            {...base}
            value={kpiRate(rateBp, locale)}
            scope={t('disputes.of', {
              disputes: formatCount(disputes, false, locale),
              paid,
            })}
          />
        );
      }}
    </Slot>
  );
}

/** The two parts that are added; the API sends the others as positive costs. */
const ADDED: ReadonlySet<NetRevenuePart> = new Set(['commission', 'deliveryResult']);
/**
 * The parts paid by an offer of Mondapac's that can be off. One with nothing in the period has no
 * row; the total is not touched, since the API adds it up.
 */
const ONLY_WITH_AMOUNT: ReadonlySet<NetRevenuePart> = new Set([
  'platformDiscounts',
  'cashbackAndCredits',
]);

/** The period of an answer, for a link to another page on the same days. */
const selectionIn = ({ periodId, period }: AdminKpis): KpiSelection | undefined =>
  periodId !== 'custom'
    ? { id: periodId }
    : period === null
      ? undefined
      : { id: 'custom', from: period.current.from, to: period.current.to };

function BreakdownTable({
  range,
  estimates,
  reportHref,
  caption,
}: {
  readonly range: Extract<NetRevenueRange, { readonly status: 'complete' }>;
  readonly estimates: number | null;
  readonly reportHref: string;
  readonly caption: string;
}) {
  const t = useTranslations('dashboard.kpis.breakdown');
  const locale = useLocale();
  const name = 'py-3 pe-4 text-start align-top font-normal text-fg';
  const amount =
    'py-3 text-end rtl:text-start align-top font-medium whitespace-nowrap tabular-nums text-fg';
  const hint = 'block text-xs font-normal text-fg-muted';
  const hints: Partial<Record<NetRevenuePart, ReactNode>> = {
    commission: t('hint.commission'),
    deliveryResult: (
      <>
        {joined(
          t('hint.deliveryResult'),
          estimates === null || estimates === 0 ? null : t('hint.estimates', { count: estimates }),
        )}
        {' · '}
        <a className="font-medium text-link underline" href={reportHref}>
          {t('hint.report')}
        </a>
      </>
    ),
    platformDiscounts: t('hint.platformDiscounts'),
    ...(isZero(range.creditsWithoutOrder)
      ? {}
      : {
          cashbackAndCredits: t('hint.credits', {
            amount: kpiMoney(range.creditsWithoutOrder, locale),
          }),
        }),
    lostDisputes: t('hint.lostDisputes'),
  };
  return (
    <div className="min-w-0 overflow-x-auto">
      <table className="w-full text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead className="sr-only">
          <tr>
            <th scope="col">{t('col.part')}</th>
            <th scope="col">{t('col.amount')}</th>
          </tr>
        </thead>
        <tbody>
          {NET_REVENUE_PARTS.map((part) => {
            const value = range.parts[part];
            if (ONLY_WITH_AMOUNT.has(part) && isZero(value)) return null;
            return (
              <tr key={part} className="border-b border-line-row">
                <th scope="row" className={name}>
                  {t(`part.${part}`)}
                  {hints[part] === undefined ? null : <span className={hint}>{hints[part]}</span>}
                </th>
                <td className={amount}>
                  {kpiMoney(ADDED.has(part) ? value : negated(value), locale)}
                </td>
              </tr>
            );
          })}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row" className={`${name} font-semibold`}>
              {t('total')}
            </th>
            <td className={`${amount} font-semibold`}>{kpiMoney(range.total, locale)}</td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

/** "16 orders left out: 11 are waiting for costs, ..."; nothing when every order is counted. */
function LeftOutNote({ coverage }: { readonly coverage: NetRevenueCoverage }) {
  const t = useTranslations('dashboard.kpis.breakdown.left-out');
  const locale = useLocale();
  const { leftOut } = coverage;
  const reasons = (['waiting', 'disputed', 'unknown', 'notRecorded'] as const).filter(
    (reason) => leftOut[reason] > 0,
  );
  if (reasons.length === 0) return null;
  return (
    <p className="mt-3 mb-0 text-xs text-fg-muted">
      {t('lead', {
        count: reasons.reduce((sum, reason) => sum + leftOut[reason], 0),
        reasons: listText(
          reasons.map((reason) => t(reason, { count: leftOut[reason] })),
          locale,
        ),
      })}
    </p>
  );
}

/** Stripe's bills that belong to no order: beside net revenue, never in it. */
function AccountFeesNote({ fees }: { readonly fees: NetRevenueKpis['accountFees'] }) {
  const t = useTranslations('dashboard.kpis.breakdown.account-fees');
  const locale = useLocale();
  return (
    <p className="mt-3 mb-0 text-xs text-fg-muted">
      {fees === null
        ? t('unknown')
        : fees.amount.amountMinor.startsWith('-')
          ? t('returned', { amount: kpiMoney(negated(fees.amount), locale) })
          : t('amount', { amount: kpiMoney(fees.amount, locale) })}
      {fees?.readUntil == null
        ? null
        : ` ${t('read-until', { day: kpiDayLabel(fees.readUntil, locale) })}`}
    </p>
  );
}

/**
 * What net revenue is made of, and the orders that are left out of it. The total is the API's own:
 * the panel never adds the parts up. Only for a viewer with all three keys of the figure.
 */
export function NetBreakdownCard({ source, allowed }: CardProps) {
  const t = useTranslations('dashboard.kpis');
  const days = useRange();
  const withheld = useWithheld();
  const frame = { id: 'analytics-net-breakdown', title: t('breakdown.title') };
  return (
    <Slot source={source} layout={{ span: 12 }} fallback={<CardSkeleton {...frame} height={360} />}>
      {(result) => {
        const net = netRevenueOf(result, allowed);
        if (net.kind === 'hidden') return null;
        if (net.kind === 'failed') return failedCard(frame);
        const { current, estimatedDeliveries, accountFees } = net.kpis;
        return (
          <DashboardCard
            {...frame}
            scope={joined(days(net.value), t('breakdown.scope'))}
            titleAdornment={
              <DefinitionHint
                label={t('def.what', { name: frame.title })}
                definition={t('def.breakdown')}
              />
            }
          >
            {current.status === 'withheld' ? (
              <ChartEmpty message={withheld(current)} height={160} />
            ) : (
              <BreakdownTable
                range={current}
                estimates={estimatedDeliveries}
                reportHref={analyticsHref('delivery-costs', selectionIn(net.value))}
                caption={frame.title}
              />
            )}
            {current.status === 'complete' || current.reason === 'too-few-orders' ? (
              <LeftOutNote coverage={current.coverage} />
            ) : null}
            {current.status === 'complete' ? <AccountFeesNote fees={accountFees} /> : null}
            <GstBeside value={net.value} />
          </DashboardCard>
        );
      }}
    </Slot>
  );
}

/** The cards of Analytics > Finance, in order. A card without its key holds no place, even loading. */
export function FinanceCards(cards: CardProps) {
  const { money, netRevenue, disputes }: KpiAllowed = cards.allowed;
  return (
    <>
      {money ? (
        <>
          <NetCard {...cards} rateBeside />
          {netRevenue ? <TakeRateCard {...cards} /> : null}
          <PayoutsOnHoldCard {...cards} />
        </>
      ) : null}
      {disputes ? <DisputeRateCard {...cards} /> : null}
      {netRevenue ? <NetBreakdownCard {...cards} /> : null}
    </>
  );
}
