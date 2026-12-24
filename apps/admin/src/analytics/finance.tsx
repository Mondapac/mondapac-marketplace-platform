import { ChartEmpty, DashboardCard, DefinitionHint, KpiCard, formatCount } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { kpiMoney, kpiRate } from '../dashboard/kpi-format.ts';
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
import {
  type KpiAllowed,
  type KpiAnswer,
  type KpiMoney,
  type KpiSectionName,
  type MarketHealth,
  type NetRevenue,
} from '../dashboard/kpi-types.ts';
import { KPI_LAYOUT, NetCard, financeOf, useCommon } from '../dashboard/kpis.tsx';

/** What the Finance page reads of the KPI answer, and nothing else. */
export const FINANCE_SECTIONS = [
  'finance',
  'payouts-on-hold',
  'dispute-rate',
] as const satisfies readonly KpiSectionName[];

/** The names of net revenue's parts in a sentence; a part this panel does not know keeps its own. */
function usePartNames() {
  const t = useTranslations('dashboard.kpis');
  return (names: readonly string[]): string =>
    names
      .map((name) =>
        t.has(`component.${name}`) ? t(`component.${name}` as 'component.commission') : name,
      )
      .join(', ');
}

/**
 * Net revenue as a share of GMV without GST. While a part of net revenue has no source the API
 * works the rate out from the parts it has: the card then names them, so it never passes for the
 * whole rate.
 */
export function TakeRateCard({ source, allowed, period }: CardProps) {
  const t = useTranslations('dashboard.kpis');
  const locale = useLocale();
  const stalled = useStalled();
  const delta = useDelta(period);
  const partNames = usePartNames();
  const common = useCommon('take');
  const base = { ...common, icon: 'tag' as const, tile: 'blue' as const, scope: t('take.scope') };
  return (
    <Slot
      source={source}
      layout={KPI_LAYOUT}
      fallback={<Skeleton icon="tag" label={common.label} />}
    >
      {(result) => {
        const finance = financeOf(result, allowed);
        if (finance.kind === 'hidden') return null;
        if (finance.kind === 'failed' || finance.kpis.net === null) {
          return <KpiCard {...base} error={stalled} />;
        }
        const { net } = finance.kpis;
        const rate = net.takeRate.current;
        if (!net.readiness.ready || rate === null) {
          return <KpiCard {...base} note={t('net.not-ready')} />;
        }
        if (rate.status === 'no-sales' || rate.rateBp === undefined) {
          return <KpiCard {...base} note={t('take.none')} />;
        }
        // The API gives a change only between two rates made of the same parts. A higher rate is
        // not simply better (sellers pay it), so it carries no judgement colour.
        const change = delta(net.deltas.takeRateBp, 'points', 'better');
        return (
          <KpiCard
            {...base}
            value={kpiRate(rate.rateBp, locale)}
            {...(rate.status === 'partial'
              ? { scope: t('take.scope-partial', { basis: partNames(rate.basis ?? []) }) }
              : {})}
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
    // The key that shows the figure also opens the list.
    href: '/disputes',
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

/**
 * The parts of net revenue in the order they are read, and whether each is taken away. The API
 * sends every part as a positive amount under its own name.
 */
const PARTS = [
  { name: 'commission', takenAway: false },
  { name: 'deliveryMargin', takenAway: false },
  { name: 'platformFundedDiscounts', takenAway: true },
  { name: 'platformFundedCashback', takenAway: true },
  { name: 'fleetFees', takenAway: true },
] as const;

const negated = (money: KpiMoney): KpiMoney => ({
  ...money,
  amountMinor: /^-/.test(money.amountMinor)
    ? money.amountMinor.slice(1)
    : /^0+$/.test(money.amountMinor)
      ? money.amountMinor
      : `-${money.amountMinor}`,
});

function BreakdownTable({ net, caption }: { readonly net: NetRevenue; readonly caption: string }) {
  const t = useTranslations('dashboard.kpis.breakdown');
  const locale = useLocale();
  const name = 'py-3 pe-4 text-start align-top font-normal text-fg';
  const amount = 'py-3 text-end align-top font-medium whitespace-nowrap tabular-nums';
  const hint = 'block text-xs font-normal text-fg-muted';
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
          {PARTS.map((part) => {
            const value = net.components[part.name];
            // A part without a figure says so: never a zero, and never left out of the list.
            const recorded = value?.status === 'available' ? value.amount : undefined;
            return (
              <tr key={part.name} className="border-b border-line-row">
                <th scope="row" className={name}>
                  {t(`part.${part.name}`)}
                  {part.name === 'commission' ? (
                    <span className={hint}>{t('commission-hint')}</span>
                  ) : null}
                </th>
                <td className={`${amount} ${recorded === undefined ? 'text-fg-muted' : 'text-fg'}`}>
                  {recorded === undefined
                    ? t('not-recorded')
                    : kpiMoney(part.takenAway ? negated(recorded) : recorded, locale)}
                </td>
              </tr>
            );
          })}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row" className={`${name} font-semibold`}>
              {t('total')}
              {net.total.status === 'partial' ? (
                <span className={hint}>{t('total-hint')}</span>
              ) : null}
            </th>
            <td className={`${amount} font-semibold text-fg`}>
              {net.total.status === 'complete'
                ? kpiMoney(net.total.amount, locale)
                : t('not-complete')}
            </td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

/**
 * What net revenue is made of. The total is the API's own and only when it is complete: the panel
 * never adds the parts up, so a sum with a part missing cannot be read as net revenue.
 */
export function NetBreakdownCard({ source, allowed }: CardProps) {
  const t = useTranslations('dashboard.kpis');
  const range = useRange();
  const frame = { id: 'analytics-net-breakdown', title: t('breakdown.title') };
  return (
    <Slot source={source} layout={{ span: 12 }} fallback={<CardSkeleton {...frame} height={280} />}>
      {(result) => {
        const finance = financeOf(result, allowed);
        if (finance.kind === 'hidden') return null;
        if (finance.kind === 'failed' || finance.kpis.net === null) return failedCard(frame);
        const { readiness, current } = finance.kpis.net;
        return (
          <DashboardCard
            {...frame}
            scope={joined(t('breakdown.scope'), range(finance.value))}
            titleAdornment={
              <DefinitionHint
                label={t('def.what', { name: frame.title })}
                definition={t('def.breakdown')}
              />
            }
          >
            {!readiness.ready || current === null ? (
              <ChartEmpty message={t('net.not-ready')} height={160} />
            ) : (
              <BreakdownTable net={current} caption={frame.title} />
            )}
          </DashboardCard>
        );
      }}
    </Slot>
  );
}

/** The cards of Analytics > Finance, in order. A card without its key holds no place, even loading. */
export function FinanceCards(cards: CardProps) {
  const { money, disputes }: KpiAllowed = cards.allowed;
  return (
    <>
      {money ? (
        <>
          <NetCard {...cards} />
          <TakeRateCard {...cards} />
          <PayoutsOnHoldCard {...cards} />
        </>
      ) : null}
      {disputes ? <DisputeRateCard {...cards} /> : null}
      {money ? <NetBreakdownCard {...cards} /> : null}
    </>
  );
}
