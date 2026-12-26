import { KpiCard, type GridLayout } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { listText } from '../shared/intl.ts';
import { guardDelta, kpiMoney, kpiRate } from './kpi-format.ts';
import { Skeleton, Slot, part, useDelta, useRange, type CardProps } from './kpi-parts.tsx';
import {
  NET_REVENUE_PARTS,
  type CommissionKpis,
  type KpiAllowed,
  type KpiAnswer,
  type NetRevenueCoverage,
  type NetRevenueKpis,
  type NetRevenueRange,
} from './kpi-types.ts';
import { KPI_LAYOUT, ordersLink, useCommon, type HeadlineProps } from './kpis.tsx';

// Mondapac's net revenue as a headline card, on the dashboard and on Analytics > Finance. A viewer
// without all three keys of the figure gets the commission in its place: the API sends them nothing
// else, so neither the total nor what is missing from it can be worked out.

export const netRevenueOf = (result: KpiAnswer, allowed: KpiAllowed) =>
  part<NetRevenueKpis>(result, allowed.netRevenue, (value) => value.netRevenue);

const commissionOf = (result: KpiAnswer, allowed: KpiAllowed) =>
  part<CommissionKpis>(result, allowed.money && !allowed.netRevenue, (value) => value.commission);

/**
 * Whether most of the orders left out may still be counted: their costs come in, or their dispute
 * ends. If not, waiting does not help and the words must not say "too early".
 */
const mayStillCount = ({ leftOut }: NetRevenueCoverage): boolean =>
  leftOut.waiting + leftOut.disputed >= leftOut.unknown + leftOut.notRecorded;

/** Why a range has no amount, in words. */
export function useWithheld() {
  const t = useTranslations('dashboard.kpis');
  const locale = useLocale();
  return (range: Extract<NetRevenueRange, { readonly status: 'withheld' }>): string => {
    const { reason, missing, coverage } = range;
    if (reason === 'ledger-not-ready') return t('net.not-ready');
    if (reason === 'history-not-loaded') {
      // Every part missing is one cause, the orders of the past: a list of seven says less.
      if (missing.length === 0 || NET_REVENUE_PARTS.every((name) => missing.includes(name))) {
        return t('net.history');
      }
      const names = missing.map((name) =>
        t.has(`component.${name}`) ? t(`component.${name}` as 'component.commission') : name,
      );
      return t('net.missing', { missing: listText(names, locale) });
    }
    // The sales are known before the orders behind them are read.
    if (coverage.orders === 0) return t('net.too-early-unread');
    const { counted, orders } = coverage;
    return t(mayStillCount(coverage) ? 'net.too-early' : 'net.too-few', { counted, orders });
  };
}

const LOOK = { icon: 'receipt', tile: 'violet' } as const;

function NetRevenueCard({
  source,
  allowed,
  period,
  layout,
  rateBeside,
}: CardProps & { readonly layout: GridLayout; readonly rateBeside: boolean }) {
  const t = useTranslations('dashboard.kpis');
  const locale = useLocale();
  const delta = useDelta(period);
  const range = useRange();
  const withheld = useWithheld();
  const common = useCommon('net');
  const base = { ...common, ...LOOK, ...ordersLink(allowed) };
  return (
    <Slot
      source={source}
      layout={layout}
      fallback={<Skeleton icon={LOOK.icon} label={common.label} />}
    >
      {(result) => {
        const net = netRevenueOf(result, allowed);
        if (net.kind === 'hidden') return null;
        if (net.kind === 'failed') {
          return <KpiCard {...base} scope={t('net.scope-failed')} error={t('net.failed')} />;
        }
        const { current, previous, deltas } = net.kpis;
        if (current.status === 'withheld') {
          const scope =
            current.reason === 'history-not-loaded'
              ? t('net.scope-missing')
              : (range(net.value) ?? t('net.scope-failed'));
          return <KpiCard {...base} scope={scope} note={withheld(current)} />;
        }
        const { coverage, takeRateBp } = current;
        const counted = t('net.counted', { counted: coverage.counted, orders: coverage.orders });
        const change = delta(
          guardDelta(
            deltas.total,
            current.total,
            previous.status === 'complete' ? previous.total : null,
          ),
          'percent',
          'better',
        );
        return (
          <KpiCard
            {...base}
            value={kpiMoney(current.total, locale)}
            scope={
              coverage.orders === 0
                ? t('net.scope-none')
                : rateBeside || takeRateBp === null
                  ? counted
                  : t('net.scope', { rate: kpiRate(takeRateBp, locale), counted })
            }
            {...(change === undefined ? {} : { delta: change })}
          />
        );
      }}
    </Slot>
  );
}

/** "Mondapac commission": the one part a viewer without the three keys may see. */
function CommissionCard({
  source,
  allowed,
  period,
  layout,
}: CardProps & { readonly layout: GridLayout }) {
  const t = useTranslations('dashboard.kpis');
  const locale = useLocale();
  const delta = useDelta(period);
  const common = useCommon('commission');
  const base = {
    ...common,
    ...LOOK,
    scope: t('commission.scope'),
    ...ordersLink(allowed),
  };
  return (
    <Slot
      source={source}
      layout={layout}
      fallback={<Skeleton icon={LOOK.icon} label={common.label} />}
    >
      {(result) => {
        const commission = commissionOf(result, allowed);
        if (commission.kind === 'hidden') return null;
        if (commission.kind === 'failed') {
          return <KpiCard {...base} error={t('commission.failed')} />;
        }
        const { current, previous, change: moved } = commission.kpis;
        if (current.status === 'withheld') {
          const { reason, known, orders } = current;
          const note =
            reason === 'ledger-not-ready'
              ? t('net.not-ready')
              : reason === 'history-not-loaded'
                ? t('net.history')
                : orders === 0
                  ? t('net.too-early-unread')
                  : t('commission.too-few', { known, orders });
          return <KpiCard {...base} note={note} />;
        }
        const change = delta(
          guardDelta(
            moved,
            current.amount,
            previous.status === 'complete' ? previous.amount : null,
          ),
          'percent',
          'better',
        );
        return (
          <KpiCard
            {...base}
            {...(current.known < current.orders
              ? {
                  scope: t('commission.scope-part', {
                    known: current.known,
                    orders: current.orders,
                  }),
                }
              : {})}
            value={kpiMoney(current.amount, locale)}
            {...(change === undefined ? {} : { delta: change })}
          />
        );
      }}
    </Slot>
  );
}

/**
 * Net revenue with its take rate and how many orders are counted, or the reason there is no amount.
 * `rateBeside`: the page shows the take rate on a card of its own, so this one leaves it out.
 */
export function NetCard({
  layout = KPI_LAYOUT,
  rateBeside = false,
  ...card
}: HeadlineProps & { readonly rateBeside?: boolean }) {
  return card.allowed.netRevenue ? (
    <NetRevenueCard {...card} layout={layout} rateBeside={rateBeside} />
  ) : (
    <CommissionCard {...card} layout={layout} />
  );
}
