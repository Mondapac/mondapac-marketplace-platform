import { GridItem, KpiCard, formatCount } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { kpiRate } from '../dashboard/kpi-format.ts';
import { Skeleton, Slot, useDelta, useStalled, type CardProps } from '../dashboard/kpi-parts.tsx';
import { OrdersByStateCard } from '../dashboard/kpi-phase2.tsx';
import type { KpiDelta, KpiSectionName, OperationsValues } from '../dashboard/kpi-types.ts';
import {
  KPI_LAYOUT,
  MIN_ORDERS,
  OrdersByStatus,
  OrdersCard,
  operationsOf,
} from '../dashboard/kpis.tsx';
import { ordersHref } from '../orders/orders-link.ts';

/** What the Orders page reads of the KPI answer, and nothing else. */
export const ORDERS_SECTIONS = [
  'operations',
  'orders-by-status',
  'orders-by-state',
] as const satisfies readonly KpiSectionName[];

/** Refunds made for each paid order of the period, in basis points; null without a paid order. */
const refundRateBp = ({ refunds, ordersPaid }: OperationsValues): number | null =>
  ordersPaid > 0 ? Math.round((refunds * 10_000) / ordersPaid) : null;

/** The move of the refund rate in points, "n/a" on too few orders before (as the API's own rates). */
function refundRateChange(now: OperationsValues, before: OperationsValues): KpiDelta {
  const current = refundRateBp(now);
  const previous = refundRateBp(before);
  if (current === null || previous === null || before.ordersPaid < MIN_ORDERS) {
    return { value: 0, direction: 'flat', state: 'na' };
  }
  const value = current - previous;
  return { value, direction: value > 0 ? 'up' : value < 0 ? 'down' : 'flat', state: 'ok' };
}

function useCommon(id: 'on-time' | 'cancelled' | 'refunded') {
  const t = useTranslations('analytics.orders');
  const label = t(`${id}.label`);
  return {
    label,
    definition: t(`${id}.definition`),
    definitionLabel: useTranslations('dashboard.kpis')('def.what', { name: label }),
  };
}

/** Shipped orders that left by their promise, of the orders shipped in the period. */
export function ShippedOnTimeCard({ source, allowed, period }: CardProps) {
  const t = useTranslations('analytics.orders');
  const locale = useLocale();
  const stalled = useStalled();
  const delta = useDelta(period);
  const common = useCommon('on-time');
  const base = { ...common, icon: 'clock' as const, tile: 'aqua' as const };
  return (
    <Slot
      source={source}
      layout={KPI_LAYOUT}
      fallback={<Skeleton icon="clock" label={common.label} />}
    >
      {(result) => {
        const operations = operationsOf(result, allowed);
        if (operations.kind === 'hidden') return null;
        if (operations.kind === 'failed') {
          return <KpiCard {...base} scope={t('on-time.scope-none')} error={stalled} />;
        }
        const { current, deltas } = operations.kpis;
        const scope = t('on-time.scope', {
          count: formatCount(current.ordersShipped, false, locale),
        });
        if (current.onTimeRateBp === null) {
          return <KpiCard {...base} scope={scope} note={t('on-time.none')} />;
        }
        const change = delta(deltas.onTimeRateBp, 'points', 'better');
        return (
          <KpiCard
            {...base}
            scope={scope}
            value={kpiRate(current.onTimeRateBp, locale)}
            {...(change === undefined ? {} : { delta: change })}
          />
        );
      }}
    </Slot>
  );
}

/**
 * What happened in the period (cancellations or refunds) for every order paid in it, less being
 * better. Both sides are counted on their own day, so two periods compare fairly: a count of the
 * period's own orders (Orders by status) always looks better for the newest ones, which had less
 * time to be cancelled or refunded.
 */
function LossRateCard({
  id,
  source,
  allowed,
  period,
}: CardProps & { readonly id: 'cancelled' | 'refunded' }) {
  const t = useTranslations('analytics.orders');
  const locale = useLocale();
  const stalled = useStalled();
  const delta = useDelta(period);
  const common = useCommon(id);
  const icon = id === 'cancelled' ? 'x' : 'receipt';
  const base = {
    ...common,
    icon,
    tile: id === 'cancelled' ? 'slate' : 'violet',
  } as const;
  return (
    <Slot
      source={source}
      layout={KPI_LAYOUT}
      fallback={<Skeleton icon={icon} label={common.label} />}
    >
      {(result) => {
        const operations = operationsOf(result, allowed);
        if (operations.kind === 'hidden') return null;
        if (operations.kind === 'failed') {
          return <KpiCard {...base} scope={t(`${id}.scope-none`)} error={stalled} />;
        }
        const { current, previous, deltas } = operations.kpis;
        const days = operations.value.period?.current;
        const href =
          id === 'refunded'
            ? '/refunds'
            : ordersHref({
                status: 'cancelled',
                ...(days === undefined ? {} : { from: days.from, to: days.to }),
              });
        const scope = t(`${id}.scope`, {
          count: id === 'cancelled' ? current.ordersCancelled : current.refunds,
          paid: formatCount(current.ordersPaid, false, locale),
        });
        const rate = id === 'cancelled' ? current.cancelRateBp : refundRateBp(current);
        if (rate === null || current.ordersPaid < MIN_ORDERS) {
          return (
            <KpiCard
              {...base}
              href={href}
              scope={scope}
              note={t('too-few', { count: MIN_ORDERS })}
            />
          );
        }
        const change = delta(
          id === 'cancelled' ? deltas.cancelRateBp : refundRateChange(current, previous),
          'points',
          'worse',
        );
        return (
          <KpiCard
            {...base}
            href={href}
            scope={scope}
            value={kpiRate(rate, locale)}
            {...(change === undefined ? {} : { delta: change })}
          />
        );
      }}
    </Slot>
  );
}

/** The cards of Analytics > Orders, in order. All need the orders key. */
export function OrdersCards(cards: CardProps) {
  return (
    <>
      <OrdersCard {...cards} />
      <ShippedOnTimeCard {...cards} />
      <LossRateCard id="cancelled" {...cards} />
      <LossRateCard id="refunded" {...cards} />
      <GridItem span={6} tabletSpan={12}>
        <OrdersByStatus {...cards} />
      </GridItem>
      <GridItem span={6} tabletSpan={12}>
        <OrdersByStateCard {...cards} />
      </GridItem>
    </>
  );
}
