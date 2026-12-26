import {
  Badge,
  BarList,
  ChartEmpty,
  DashboardCard,
  DefinitionHint,
  Gauge,
  StatDelta,
  formatCount,
  type BarListItem,
  type StatDeltaProps,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { PROMOTIONS_HREF } from '../promotions/types.ts';
import { ltr } from '@mondapac/ui/format';
import { numberFormat } from '../shared/intl.ts';
import {
  figureOf,
  guardDelta,
  kpiDayLabel,
  kpiMinor,
  kpiMoney,
  kpiMonthDay,
  kpiMonthName,
  kpiRate,
  withMinus,
} from './kpi-format.ts';
import { CardSkeleton, Slot, part, useDelta, useRange, type CardProps } from './kpi-parts.tsx';
import type {
  AdminKpis,
  DeliveryCostsKpis,
  DiscountCostKpis,
  DiscountKindCost,
  FunnelStepKpi,
  KpiDelta,
  MarketTargetKpis,
  ShoppingFunnelKpis,
} from './kpi-types.ts';
import { RetryError } from './retry-error.tsx';
import { TargetEditButton } from './target-editor.tsx';

// The dashboards v2 phase 2 cards of the admin dashboard: the month against the Market's target,
// the shopping funnel, abandoned carts, zero-result searches, orders by state and the discount
// cost. Each reads its own section of the one KPI answer: left out without its key (null), an
// in-place error when it failed, and "not enough data" in words when the API holds figures back.

export const FIGURE = 'text-xl font-semibold tabular-nums text-fg';
export const MUTED = 'text-xs text-fg-muted';

export function Tile({
  label,
  children,
  hint,
}: {
  readonly label: string;
  readonly children: ReactNode;
  readonly hint?: string | undefined;
}) {
  return (
    <div className="flex min-w-0 flex-col items-start gap-0.5 rounded-md border border-line bg-muted p-3">
      <span className={MUTED}>{label}</span>
      {children}
      {hint === undefined ? null : <span className={MUTED}>{hint}</span>}
    </div>
  );
}

export function Hint({ name, definition }: { readonly name: string; readonly definition: string }) {
  const t = useTranslations('dashboard.kpis');
  return <DefinitionHint label={t('def.what', { name })} definition={definition} />;
}

/** "12 of 30 days counted" when the nightly rows do not cover the whole period yet. */
function useCoverage() {
  const t = useTranslations('dashboard.kpis');
  return (recorded: number, days: number): string | null =>
    recorded < days ? t('coverage', { recorded, days }) : null;
}

/** A card whose section failed: the error in place, with a secondary "Try again". */
export const failedCard = (frame: { readonly id: string; readonly title: string }) => (
  <DashboardCard {...frame}>
    <RetryError />
  </DashboardCard>
);

export const joined = (...parts: readonly (string | null)[]): string =>
  parts.filter((text): text is string => text !== null && text !== '').join(' · ');

/** True while older deliveries that belong to the period, or to the one before, may be missing. */
export function historyMissing(
  { finished, completeFrom }: DeliveryCostsKpis['history'],
  { period }: AdminKpis,
): boolean {
  if (finished) return false;
  return completeFrom === null || period === null || completeFrom > period.previous.from;
}

/** The month to date against the target; the forecast is always labelled an estimate. */
function TargetBody({
  k,
  canEditTarget,
}: {
  readonly k: MarketTargetKpis;
  readonly canEditTarget: boolean;
}) {
  const t = useTranslations('dashboard.kpis.target');
  const locale = useLocale();
  const money = (amount: string) => kpiMinor(amount, k.currency, locale);
  const lastMonth = kpiMonthName(k.lastMonth, locale);
  const monthEnd = kpiMonthDay(k.month, k.daysInMonth, locale);
  const forecast =
    k.forecast.status === 'estimate'
      ? t('forecast', {
          amount: money(k.forecast.amount),
          day: monthEnd,
          month: lastMonth,
          last: money(k.lastMonthTotal),
        })
      : t('forecast-not-enough', {
          day: k.forecast.minimumDays + 1,
          month: lastMonth,
          last: money(k.lastMonthTotal),
        });
  const pace =
    k.paceBp === null ? null : (
      <Badge tone={k.paceBp >= 10000 ? 'success' : 'info'}>
        {t(k.paceBp >= 10000 ? 'pace' : 'behind', { rate: kpiRate(k.paceBp, locale) })}
      </Badge>
    );
  return (
    <div className="flex flex-col gap-3">
      {k.target === null || k.progressBp === null ? (
        <ChartEmpty
          height={96}
          message={t('none')}
          hint={canEditTarget ? t('none-hint-edit') : t('none-hint')}
        />
      ) : (
        <Gauge
          label={t('title')}
          value={k.progressBp / 100}
          max={100}
          display={kpiRate(k.progressBp, locale)}
          caption={t('of-target')}
          // The text alternative says the same figure as the centre (n is a percentage).
          formatValue={(n) => kpiRate(Math.round(n * 100), locale)}
          emptyLabel={t('none')}
        />
      )}
      {pace === null && k.forecast.status !== 'estimate' ? null : (
        <div className="flex flex-wrap items-center gap-2">
          {pace}
          {k.forecast.status === 'estimate' ? <Badge tone="neutral">{t('estimate')}</Badge> : null}
        </div>
      )}
      <p className="m-0 text-sm text-fg-secondary">{forecast}</p>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(9.75rem,1fr))] gap-3">
        <Tile label={t('target')}>
          {k.target === null ? (
            <span className="text-sm font-medium text-fg-secondary">{t('not-set')}</span>
          ) : (
            <span className={FIGURE}>{money(k.target)}</span>
          )}
        </Tile>
        <Tile
          label={t('to-date', { month: kpiMonthName(k.month, locale) })}
          hint={
            k.toGo === null || k.perDayToGo === null
              ? undefined
              : t('to-go', {
                  days: k.daysLeft,
                  amount: money(k.toGo),
                  perDay: money(k.perDayToGo),
                })
          }
        >
          <span className={FIGURE}>{money(k.monthToDate)}</span>
        </Tile>
      </div>
    </div>
  );
}

/**
 * The current calendar month of the Market against its monthly revenue target. With the manage key
 * (and the session's CSRF token) the header has an Edit button that opens the target dialog.
 */
export function MarketTargetCard({
  source,
  allowed,
  editToken,
}: CardProps & {
  /** The CSRF token when the session may change the target; absent: read-only. */
  readonly editToken?: string | undefined;
}) {
  const t = useTranslations('dashboard.kpis');
  const locale = useLocale();
  const frame = { id: 'dash-market-target', title: t('target.title') };
  return (
    <Slot source={source} fallback={<CardSkeleton {...frame} height={220} />}>
      {(result) => {
        const target = part(result, allowed.target, (v) => v.marketTarget);
        if (target.kind === 'hidden') return null;
        if (target.kind === 'failed') return failedCard(frame);
        const k = target.kpis;
        return (
          <DashboardCard
            {...frame}
            scope={t('target.scope', { month: kpiMonthName(k.month, locale) })}
            titleAdornment={<Hint name={frame.title} definition={t('def.target')} />}
            {...(editToken === undefined
              ? {}
              : {
                  headerRight: <TargetEditButton currency={k.currency} csrfToken={editToken} />,
                })}
          >
            <TargetBody k={k} canEditTarget={editToken !== undefined} />
          </DashboardCard>
        );
      }}
    </Slot>
  );
}

const STEPS = ['viewed', 'carted', 'checkedOut', 'paid'] as const;
type StepId = (typeof STEPS)[number];

function FunnelRow({
  id,
  step,
  first,
  period,
  ...props
}: {
  readonly id: StepId;
  readonly step: FunnelStepKpi;
  readonly first: number | null;
  readonly period: CardProps['period'];
  readonly previous: StepId | null;
}) {
  const t = useTranslations('dashboard.kpis.funnel');
  const locale = useLocale();
  const delta = useDelta(period);
  const hidden = step.count === null;
  const width =
    step.count === null || first === null || first <= 0
      ? 0
      : Math.max(2, Math.min(100, (step.count / first) * 100));
  const change: StatDeltaProps | undefined = hidden
    ? undefined
    : props.previous === null
      ? delta(step.change, 'percent', 'better')
      : delta(step.rateChange, 'points', 'better');
  const rate =
    props.previous === null || step.rateBp === null
      ? props.previous === null
        ? t('shoppers')
        : null
      : t('rate', { rate: kpiRate(step.rateBp, locale), of: t(`of.${props.previous}`) });
  return (
    <li className="flex flex-col gap-1">
      <span className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-sm">
        <span className="min-w-0 break-words text-fg">{t(`step.${id}`)}</span>
        <span className="shrink-0 font-semibold tabular-nums text-fg">
          {hidden ? (
            <span className="font-medium text-fg-secondary">{t('hidden')}</span>
          ) : (
            formatCount(step.count ?? 0, false, locale)
          )}
        </span>
      </span>
      <span
        aria-hidden="true"
        className="block h-3 w-full overflow-hidden rounded-sm bg-chart-track"
      >
        {width === 0 ? null : (
          <span
            className={`block h-full rounded-sm ${props.previous === null ? 'bg-chart-series' : 'bg-chart-split'}`}
            style={{ width: `${width}%` }}
          />
        )}
      </span>
      <span className="flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5">
        <span className={MUTED}>{rate}</span>
        {change === undefined ? null : <StatDelta {...change} />}
      </span>
    </li>
  );
}

function FunnelBody({
  k,
  period,
}: {
  readonly k: ShoppingFunnelKpis;
  readonly period: CardProps['period'];
}) {
  const t = useTranslations('dashboard.kpis.funnel');
  if (k.status === 'not-enough-data') {
    return (
      <ChartEmpty
        height={160}
        message={t('not-enough')}
        hint={t('not-enough-hint', { minimum: k.minimum ?? 20 })}
      />
    );
  }
  const first = k.viewed?.count ?? null;
  return (
    <ol aria-label={t('list')} className="flex flex-col gap-3">
      {STEPS.map((id, index) => {
        const step = k[id];
        if (step === undefined) return null;
        return (
          <FunnelRow
            key={id}
            id={id}
            step={step}
            first={first}
            period={period}
            previous={index === 0 ? null : (STEPS[index - 1] ?? null)}
          />
        );
      })}
    </ol>
  );
}

/** Viewed, carted, checked out and paid, as customer-days of the period. */
export function ShoppingFunnelCard({ source, allowed, period }: CardProps) {
  const t = useTranslations('dashboard.kpis');
  const range = useRange();
  const coverage = useCoverage();
  const frame = { id: 'dash-shopping-funnel', title: t('funnel.title') };
  return (
    <Slot source={source} fallback={<CardSkeleton {...frame} height={220} />}>
      {(result) => {
        const funnel = part(result, allowed.orders, (v) => v.shoppingFunnel);
        if (funnel.kind === 'hidden') return null;
        if (funnel.kind === 'failed') return failedCard(frame);
        const k = funnel.kpis;
        return (
          <DashboardCard
            {...frame}
            scope={joined(
              t('funnel.scope'),
              range(funnel.value),
              coverage(k.recordedDays, k.periodDays),
            )}
            titleAdornment={<Hint name={frame.title} definition={t('def.funnel')} />}
          >
            <FunnelBody k={k} period={period} />
          </DashboardCard>
        );
      }}
    </Slot>
  );
}

/**
 * Carts untouched for a day or more on the latest snapshot day of the period: a level, not a sum.
 * A compact card under the funnel (the same card structure as its neighbours).
 */
export function AbandonedCartsCard({ source, allowed, period }: CardProps) {
  const t = useTranslations('dashboard.kpis');
  const locale = useLocale();
  const delta = useDelta(period);
  const frame = { id: 'dash-abandoned-carts', title: t('carts.title') };
  return (
    <Slot source={source} fallback={<CardSkeleton {...frame} height={72} />}>
      {(result) => {
        const carts = part(result, allowed.orders, (v) => v.abandonedCarts);
        if (carts.kind === 'hidden') return null;
        const card = (scope: string, body: ReactNode) => (
          <DashboardCard
            {...frame}
            scope={scope}
            titleAdornment={<Hint name={frame.title} definition={t('def.carts')} />}
          >
            {body}
          </DashboardCard>
        );
        if (carts.kind === 'failed') {
          return (
            <DashboardCard {...frame}>
              <RetryError height={72} />
            </DashboardCard>
          );
        }
        const k = carts.kpis;
        if (k.status === 'not-enough-data' || k.carts === undefined) {
          return card(
            t('carts.scope'),
            <p className="m-0 text-sm text-fg-secondary">
              {k.recordedDays === 0
                ? t('carts.no-snapshot')
                : t('carts.not-enough', { minimum: k.minimum ?? 5 })}
            </p>,
          );
        }
        const value =
          k.approximateValue === null || k.approximateValue === undefined
            ? t('carts.value-mixed')
            : t('carts.value', { amount: kpiMoney(k.approximateValue, locale) });
        const change = delta(k.change, 'percent', 'worse');
        return card(
          k.asOfDay === undefined
            ? t('carts.scope')
            : t('carts.as-of', { day: kpiDayLabel(k.asOfDay, locale) }),
          <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
            <span className="text-2xl font-semibold tabular-nums text-fg">
              {formatCount(k.carts, false, locale)}
            </span>
            <span className="text-sm text-fg-secondary">{value}</span>
            {change === undefined ? null : <StatDelta {...change} />}
          </div>,
        );
      }}
    </Slot>
  );
}

/**
 * The texts shoppers searched that found nothing. Each text is data typed by shoppers: it is
 * rendered only as a plain React text node (never HTML, never a link, never a title attribute
 * built into markup), so markup in it shows as the characters it is.
 */
export function ZeroResultSearchesCard({ source, allowed }: CardProps) {
  const t = useTranslations('dashboard.kpis');
  const locale = useLocale();
  const range = useRange();
  const coverage = useCoverage();
  const frame = { id: 'dash-zero-results', title: t('searches.title') };
  return (
    <Slot source={source} fallback={<CardSkeleton {...frame} height={220} />}>
      {(result) => {
        const searches = part(result, allowed.searches, (v) => v.zeroResultSearches);
        if (searches.kind === 'hidden') return null;
        if (searches.kind === 'failed') return failedCard(frame);
        const k = searches.kpis;
        const queries = k.queries ?? [];
        const body =
          k.status === 'not-enough-data' ? (
            <ChartEmpty
              height={160}
              message={t('searches.not-enough')}
              hint={t('searches.not-enough-hint', { minimum: k.minimumSearchers ?? 10 })}
            />
          ) : queries.length === 0 ? (
            <ChartEmpty height={160} message={t('searches.empty')} />
          ) : (
            <ol aria-label={frame.title} className="flex flex-col">
              {queries.map((row, index) => (
                <li
                  // The text is unique in the answer; the index keeps the key safe anyway.
                  key={`${index}-${row.query}`}
                  className="flex items-start justify-between gap-4 border-t border-line-row py-2 first:border-t-0 first:pt-0 last:pb-0"
                >
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span data-zero-result-query="" className="break-words text-sm text-fg">
                      <bdi>{row.query}</bdi>
                    </span>
                    <span className={MUTED}>
                      {t('searches.days', {
                        days: row.days,
                        shoppers: formatCount(row.searcherDays, false, locale),
                      })}
                    </span>
                  </span>
                  <span className="shrink-0 text-sm font-semibold tabular-nums text-fg">
                    {formatCount(row.searches, false, locale)}
                  </span>
                </li>
              ))}
            </ol>
          );
        return (
          <DashboardCard
            {...frame}
            scope={joined(
              t('searches.scope'),
              range(searches.value),
              coverage(k.recordedDays, k.periodDays),
            )}
            titleAdornment={<Hint name={frame.title} definition={t('def.searches')} />}
          >
            {body}
          </DashboardCard>
        );
      }}
    </Slot>
  );
}

/** Seller orders paid in the period by the state they were delivered to. */
export function OrdersByStateCard({ source, allowed }: CardProps) {
  const t = useTranslations('dashboard.kpis');
  const locale = useLocale();
  const range = useRange();
  const frame = { id: 'dash-orders-by-state', title: t('by-state.title') };
  return (
    <Slot source={source} fallback={<CardSkeleton {...frame} height={220} />}>
      {(result) => {
        const states = part(result, allowed.orders, (v) => v.ordersByState);
        if (states.kind === 'hidden') return null;
        if (states.kind === 'failed') return failedCard(frame);
        const k = states.kpis;
        const scope = joined(t('by-state.scope'), range(states.value));
        const item = (id: string, label: string, orders: number, shareBp: number): BarListItem => ({
          id,
          label,
          value: orders,
          display: t('by-state.row', {
            orders: formatCount(orders, false, locale),
            share: kpiRate(shareBp, locale),
          }),
        });
        const body =
          k.status === 'not-enough-data' ? (
            <ChartEmpty
              height={160}
              message={k.paid === 0 ? t('by-state.empty') : t('by-state.not-enough')}
              {...(k.paid === 0
                ? {}
                : { hint: t('by-state.not-enough-hint', { minimum: k.minimum }) })}
            />
          ) : (
            <BarList
              label={frame.title}
              items={[
                ...k.states.map((row) =>
                  item(`state-${row.state}`, row.state, row.orders, row.shareBp),
                ),
                ...(k.other === null || k.other.orders === 0
                  ? []
                  : [item('other', t('by-state.other'), k.other.orders, k.other.shareBp)]),
                ...(k.unknown === null || k.unknown.orders === 0
                  ? []
                  : [item('unknown', t('by-state.unknown'), k.unknown.orders, k.unknown.shareBp)]),
              ]}
            />
          );
        return (
          <DashboardCard
            {...frame}
            scope={scope}
            titleAdornment={<Hint name={frame.title} definition={t('def.by-state')} />}
          >
            {body}
          </DashboardCard>
        );
      }}
    </Slot>
  );
}

function KindRow({ row }: { readonly row: DiscountKindCost }) {
  const t = useTranslations('dashboard.kpis.discounts');
  const locale = useLocale();
  // These two are not only discounts that were used: they count something else and say what they are.
  const own = row.kind === 'seller-referral' || row.kind === 'points-reward' ? row.kind : null;
  return (
    <li className="flex items-start justify-between gap-4 border-t border-line-row py-2 first:border-t-0 first:pt-0 last:pb-0">
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="text-sm text-fg">{t(`kind.${row.kind}`)}</span>
        <span className={MUTED}>
          {row.uses === null
            ? t(own === null ? 'held-back' : `${own}-held-back`)
            : t(own === null ? 'uses' : `${own}-uses`, { count: row.uses })}
        </span>
        {own === null ? null : <span className={MUTED}>{t(`${own}-note`)}</span>}
      </span>
      <span className="flex shrink-0 flex-col items-end gap-0.5">
        <span className="text-sm font-semibold tabular-nums text-fg">
          {row.amount === null ? (
            <span className="font-medium text-fg-secondary">{t('held')}</span>
          ) : (
            kpiMoney(row.amount, locale)
          )}
        </span>
        {row.shareBp === null ? null : (
          <span className={MUTED}>{kpiRate(row.shareBp, locale)}</span>
        )}
      </span>
    </li>
  );
}

/** Discounts that cancelled or refunded orders gave back; no line when none did. */
function GivenBack({
  kind,
  part: given,
}: {
  readonly kind: 'released' | 'returned';
  readonly part: DiscountCostKpis['released'];
}) {
  const t = useTranslations('dashboard.kpis.discounts');
  const locale = useLocale();
  if (given === undefined || given?.orders === 0) return null;
  return (
    <p className={`m-0 ${MUTED}`}>
      {given === null
        ? t(`${kind}-held`)
        : t(kind, { count: given.orders, amount: kpiMoney(given.amount, locale) })}
    </p>
  );
}

/** What the discounts of the period's paid orders cost, with GST, and who funded them. */
export function DiscountCostCard({
  source,
  allowed,
  period,
  canOpenPromotions = false,
}: CardProps & {
  /** The key of the Promotions list the card links to. */
  readonly canOpenPromotions?: boolean;
}) {
  const t = useTranslations('dashboard.kpis');
  const locale = useLocale();
  const range = useRange();
  const delta = useDelta(period);
  const frame = { id: 'dash-discount-cost', title: t('discounts.title') };
  return (
    <Slot source={source} fallback={<CardSkeleton {...frame} height={220} />}>
      {(result) => {
        const cost = part(result, allowed.discounts, (v) => v.discountCost);
        if (cost.kind === 'hidden') return null;
        if (cost.kind === 'failed') return failedCard(frame);
        const k = cost.kpis;
        const scope = joined(t('discounts.scope'), range(cost.value));
        const card = (body: ReactNode) => (
          <DashboardCard
            {...frame}
            scope={scope}
            {...(canOpenPromotions
              ? { action: { href: PROMOTIONS_HREF, label: t('discounts.action') } }
              : {})}
            titleAdornment={<Hint name={frame.title} definition={t('def.discounts')} />}
          >
            {body}
          </DashboardCard>
        );
        if (k.status === 'not-enough-data' || k.amount === undefined) {
          return card(
            <ChartEmpty
              height={160}
              message={k.orders === 0 ? t('discounts.empty') : t('discounts.not-enough')}
              {...(k.orders === 0
                ? {}
                : {
                    hint: t('discounts.not-enough-hint', {
                      minimum: k.minimum ?? 5,
                    }),
                  })}
            />,
          );
        }
        const raw = delta(guardDelta(k.change, k.amount, k.previousAmount), 'percent', 'worse');
        // More spend is a choice, not a fault: the change is shown without a judgement colour.
        const change = raw === undefined ? undefined : { ...raw, sentiment: 'neutral' as const };
        const ofTotal = (bp: number | null | undefined) =>
          bp === null || bp === undefined
            ? undefined
            : t('discounts.of-total', { share: kpiRate(bp, locale) });
        const { platformShareBp } = k;
        const sellersBp =
          platformShareBp === null || platformShareBp === undefined
            ? null
            : 10_000 - platformShareBp;
        // What costs nothing is left out: a kind that is off would otherwise read as $0.00.
        const platformPays = figureOf(k.platformShare) !== 0;
        const kinds = (k.byKind ?? []).filter((row) => row.uses !== 0);
        return card(
          <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-1">
              <span className="text-2xl font-semibold tabular-nums text-fg">
                {kpiMoney(k.amount, locale)}
              </span>
              <span className={MUTED}>
                {joined(
                  k.gmvShareBp === null || k.gmvShareBp === undefined
                    ? null
                    : t('discounts.of-gmv', { share: kpiRate(k.gmvShareBp, locale) }),
                  t('discounts.orders', { count: k.orders }),
                )}
              </span>
              {change === undefined ? null : <StatDelta {...change} />}
            </div>
            <div className="grid grid-cols-2 gap-3">
              {platformPays ? (
                <Tile label={t('discounts.platform')} hint={ofTotal(platformShareBp)}>
                  <span className={FIGURE}>
                    {k.platformShare === undefined ? '-' : kpiMoney(k.platformShare, locale)}
                  </span>
                </Tile>
              ) : null}
              <Tile label={t('discounts.sellers')} hint={ofTotal(sellersBp)}>
                <span className={FIGURE}>
                  {k.sellerShare === undefined ? '-' : kpiMoney(k.sellerShare, locale)}
                </span>
              </Tile>
            </div>
            {kinds.length === 0 ? null : (
              <ul aria-label={t('discounts.by-kind')} className="flex flex-col">
                {kinds.map((row) => (
                  <KindRow key={row.kind} row={row} />
                ))}
              </ul>
            )}
            <GivenBack kind="released" part={k.released} />
            {k.refundsCounted === false ? (
              <p className={`m-0 ${MUTED}`}>{t('discounts.refunds-not-counted')}</p>
            ) : (
              <GivenBack kind="returned" part={k.returned} />
            )}
          </div>,
        );
      }}
    </Slot>
  );
}

/** A change line that names its figure, for a card with more than one. */
function ChangeRow({ label, ...change }: StatDeltaProps & { readonly label: string }) {
  return (
    <>
      <dt className={MUTED}>{label}</dt>
      <dd className="m-0">
        <StatDelta {...change} />
      </dd>
    </>
  );
}

/**
 * Reviews published in the last 30 Market days (always 30, whatever period the page shows) against
 * the 30 before: count, average, the five star counts and the share of 1 and 2 stars. Counts only;
 * "off" and "not enough data" are said in words, never shown as zeros.
 */
export function ReviewsCard({ source, allowed }: CardProps) {
  const t = useTranslations('dashboard.kpis');
  const locale = useLocale();
  const delta = useDelta('30d');
  const frame = { id: 'dash-reviews', title: t('reviews.title') };
  return (
    <Slot source={source} fallback={<CardSkeleton {...frame} height={220} />}>
      {(result) => {
        const reviews = part(result, allowed.reviews, (v) => v.reviews);
        if (reviews.kind === 'hidden') return null;
        if (reviews.kind === 'failed') return failedCard(frame);
        const k = reviews.kpis;
        const window = reviews.value.reviews?.period;
        const scope = joined(
          t('reviews.scope'),
          window === undefined
            ? null
            : `${kpiDayLabel(window.current.from, locale)} - ${kpiDayLabel(window.current.to, locale)}`,
        );
        const card = (body: ReactNode) => (
          <DashboardCard
            {...frame}
            scope={scope}
            titleAdornment={<Hint name={frame.title} definition={t('def.reviews')} />}
          >
            {body}
          </DashboardCard>
        );
        if (k.status === 'off') {
          return card(<p className="m-0 text-sm text-fg-secondary">{t('reviews.off')}</p>);
        }
        if (
          k.status === 'not-enough-data' ||
          k.reviews === undefined ||
          k.averageTimes100 === undefined ||
          k.histogram === undefined
        ) {
          return card(
            <ChartEmpty
              height={160}
              message={t('reviews.not-enough')}
              hint={t('reviews.not-enough-hint', { minimum: k.minimum ?? 5 })}
            />,
          );
        }
        const inStars = (times100: number) =>
          numberFormat(locale, {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
          }).format(times100 / 100);
        const signedStars = ({ value }: KpiDelta) =>
          ltr(`${value > 0 ? '+' : ''}${withMinus(inStars(value))}`, locale);
        const average = inStars(k.averageTimes100);
        const countChange = delta(k.reviewsChange, 'percent', 'better');
        // The rating's change is in stars (hundredths of one), never a percentage of anything.
        const averageChange = delta(k.averageChangeTimes100, 'points', 'better');
        const stars =
          k.averageChangeTimes100?.state === 'ok'
            ? { value: t('reviews.change-stars', { value: signedStars(k.averageChangeTimes100) }) }
            : {};
        const lowChange = delta(k.lowStarShareChange, 'points', 'worse');
        const total = k.reviews;
        const items: BarListItem[] = [5, 4, 3, 2, 1].map((stars) => {
          const count = k.histogram?.[stars - 1] ?? 0;
          return {
            id: `stars-${stars}`,
            label: t('reviews.stars', { stars }),
            value: count,
            display: formatCount(count, false, locale),
          };
        });
        return card(
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
              <span className="text-2xl font-semibold tabular-nums text-fg">{average}</span>
              <span className="text-sm text-fg-secondary">
                {t('reviews.count', { count: total })}
              </span>
            </div>
            {averageChange === undefined && countChange === undefined ? null : (
              // Two changes of one shape: each says which figure it belongs to.
              <dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] items-baseline gap-x-3 gap-y-1">
                {averageChange === undefined ? null : (
                  <ChangeRow label={t('reviews.change-average')} {...averageChange} {...stars} />
                )}
                {countChange === undefined ? null : (
                  <ChangeRow label={t('reviews.change-count')} {...countChange} />
                )}
              </dl>
            )}
            <BarList label={frame.title} items={items} />
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <span className="text-sm text-fg-secondary">
                {t('reviews.low-star', { share: kpiRate(k.lowStarShareBp ?? 0, locale) })}
              </span>
              {lowChange === undefined ? null : <StatDelta {...lowChange} />}
            </div>
          </div>,
        );
      }}
    </Slot>
  );
}
