import { ChartEmpty, DashboardCard, StatDelta, formatCount } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { analyticsHref } from '../analytics/pages.ts';
import { PERIOD_KEY, kpiMoney, longDay } from './kpi-format.ts';
import { CardSkeleton, Slot, part, useRange, type CardProps } from './kpi-parts.tsx';
import { FIGURE, Hint, MUTED, Tile, failedCard, joined } from './kpi-phase2.tsx';
import { COSTS_TO_CHECK_PATH, type KpiSelection } from './kpi-range.ts';
import type { AdminKpis, DeliveryCostsKpis, KpiPeriodId } from './kpi-types.ts';

// The delivery costs card (delivery cost report, PR 2.2): what buyers paid for courier delivery
// against what couriers cost, for the dashboard's period. Only deliveries whose cost is known are in
// the amounts; the others are counted in words, never as a zero.

const LINK = 'font-medium text-link underline';

function Line({
  label,
  note,
  children,
}: {
  readonly label: string;
  readonly note: string;
  readonly children: ReactNode;
}) {
  return (
    <li className="flex items-start justify-between gap-4 border-t border-line-row py-2 last:pb-0">
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="text-sm text-fg">{label}</span>
        <span className={MUTED}>{note}</span>
      </span>
      <span className="shrink-0 text-end text-sm font-semibold tabular-nums text-fg">
        {children}
      </span>
    </li>
  );
}

/** The shown period as the report's address takes it: a preset by name, a range by its days. */
function shownPeriod(value: AdminKpis, period: KpiPeriodId): KpiSelection | null {
  if (period !== 'custom') return { id: period };
  return value.period === null ? null : { id: 'custom', ...value.period.current };
}

/** True while older deliveries that belong to the period, or to the one before, may be missing. */
function historyMissing(k: DeliveryCostsKpis, value: AdminKpis): boolean {
  const { finished, completeFrom } = k.history;
  if (finished) return false;
  return (
    completeFrom === null || value.period === null || completeFrom > value.period.previous.from
  );
}

/** True when the period has deliveries whose cost is not known (yet). */
const someLeftOut = ({ notInResult: n }: DeliveryCostsKpis): boolean =>
  n.waiting + n.unknown + n.notRecorded > 0;

/** The deliveries that are not in the amounts, and history still being added; nothing when none. */
function Notes({ k, value }: { readonly k: DeliveryCostsKpis; readonly value: AdminKpis }) {
  const t = useTranslations('dashboard.kpis.delivery');
  const locale = useLocale();
  const { waiting, unknown, notRecorded } = k.notInResult;
  const left = joined(
    waiting > 0 ? t('left-out.waiting', { count: waiting }) : null,
    unknown > 0 ? t('left-out.unknown', { count: unknown }) : null,
    notRecorded > 0 ? t('left-out.not-recorded', { count: notRecorded }) : null,
  );
  const missing = historyMissing(k, value);
  if (left === '' && !missing) return null;
  return (
    <div className="flex flex-col gap-1 text-sm text-fg-secondary">
      {left === '' ? null : <p className="m-0">{t('left-out.line', { list: left })}</p>}
      {missing ? (
        <p className="m-0">
          {k.history.completeFrom === null
            ? t('history.adding')
            : t('history.complete-from', { day: longDay(k.history.completeFrom, locale) })}
        </p>
      ) : null}
    </div>
  );
}

function Figures({ k, period }: { readonly k: DeliveryCostsKpis; readonly period: KpiPeriodId }) {
  const t = useTranslations('dashboard.kpis.delivery');
  const tk = useTranslations('dashboard.kpis');
  const locale = useLocale();
  return (
    <>
      <div className="flex flex-col gap-1">
        <span className="text-2xl font-semibold tabular-nums text-fg">
          {kpiMoney(k.result, locale)}
        </span>
        <span className={MUTED}>{t('result', { count: k.deliveries })}</span>
        {k.previousDeliveries === 0 ? (
          <StatDelta
            value="n/a"
            direction="flat"
            sentiment="neutral"
            comparedWith={tk(`compared.${PERIOD_KEY[period]}`)}
            hint={t('no-previous')}
          />
        ) : (
          <span className={MUTED}>
            {t(`previous.${PERIOD_KEY[period]}`, { amount: kpiMoney(k.previousResult, locale) })}
          </span>
        )}
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Tile label={t('buyers-paid')}>
          <span className={FIGURE}>{kpiMoney(k.buyersPaid, locale)}</span>
        </Tile>
        <Tile label={t('courier-cost')}>
          <span className={FIGURE}>{kpiMoney(k.courierCost, locale)}</span>
        </Tile>
      </div>
    </>
  );
}

/** Open deliveries over the cost cap, as they stand now; the figure links to that list. */
function CostsToCheck({ count }: { readonly count: DeliveryCostsKpis['costsToCheck'] }) {
  const t = useTranslations('dashboard.kpis.delivery');
  const locale = useLocale();
  if (count === null) return null;
  const shown = count.status === 'ok' ? formatCount(count.count, false, locale) : null;
  return (
    <Line label={t('to-check')} note={t('to-check-note')}>
      {count.status === 'error' ? (
        <span className="font-normal text-critical-fg">{t('to-check-failed')}</span>
      ) : count.count === 0 ? (
        shown
      ) : (
        <a
          className={`-my-3 inline-flex min-h-11 min-w-11 items-center justify-end lg:my-0 lg:min-h-0 ${LINK}`}
          href={COSTS_TO_CHECK_PATH}
          aria-label={t('to-check-link', { count: count.count })}
        >
          {shown}
        </a>
      )}
    </Line>
  );
}

/**
 * The delivery result of the dashboard's period (`reporting.delivery-report.view`, which the Viewer
 * role does not hold). View report opens Analytics > Delivery costs on the same period.
 */
export function DeliveryCostsCard({ source, allowed, period }: CardProps) {
  const t = useTranslations('dashboard.kpis');
  const locale = useLocale();
  const range = useRange();
  const frame = { id: 'dash-delivery-costs', title: t('delivery.title') };
  return (
    <Slot source={source} fallback={<CardSkeleton {...frame} height={220} />}>
      {(result) => {
        const costs = part(result, allowed.deliveryCosts, (v) => v.deliveryCosts);
        if (costs.kind === 'hidden') return null;
        if (costs.kind === 'failed') return failedCard(frame);
        const { kpis: k, value } = costs;
        const shown = shownPeriod(value, period);
        return (
          <DashboardCard
            {...frame}
            scope={joined(t('delivery.scope'), range(value))}
            titleAdornment={<Hint name={frame.title} definition={t('def.delivery')} />}
            {...(shown === null
              ? {}
              : {
                  action: {
                    href: analyticsHref('delivery-costs', shown),
                    label: t('delivery.view-report'),
                  },
                })}
          >
            <div className="flex flex-col gap-3">
              {k.deliveries === 0 ? (
                <div className="flex flex-col items-center gap-2">
                  <ChartEmpty
                    height={96}
                    message={t(someLeftOut(k) ? 'delivery.none-known' : 'delivery.empty')}
                  />
                  {period === '30d' ? null : (
                    <a
                      className={`inline-flex min-h-11 items-center text-sm lg:min-h-0 ${LINK}`}
                      href="/?period=30d"
                    >
                      {t('delivery.last-30')}
                    </a>
                  )}
                </div>
              ) : (
                <Figures k={k} period={period} />
              )}
              <Notes k={k} value={value} />
              {k.deliveries === 0 && k.costsToCheck === null ? null : (
                <ul aria-label={t('delivery.details')} className="flex flex-col">
                  {k.deliveries === 0 ? null : (
                    <Line
                      label={t('delivery.free')}
                      note={t('delivery.count', { count: k.freeDeliveries })}
                    >
                      {kpiMoney(k.freeDelivery, locale)}
                    </Line>
                  )}
                  {k.averageCost === null ? null : (
                    <Line label={t('delivery.average')} note={t('delivery.average-note')}>
                      {kpiMoney(k.averageCost, locale)}
                    </Line>
                  )}
                  <CostsToCheck count={k.costsToCheck} />
                </ul>
              )}
            </div>
          </DashboardCard>
        );
      }}
    </Slot>
  );
}
