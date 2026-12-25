import {
  DashboardGrid,
  DashboardLoading,
  DashboardSlot,
  EmptyState,
  PageHeader,
  gridItemClass,
  type DashboardSource,
  type GridLayout,
} from '@mondapac/ui';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { NeedsAction } from '../work-queue/needs-action.tsx';
import { AnalyticsHighlightsCard } from './highlights.tsx';
import { PERIOD_KEY } from './kpi-format.ts';
import { MarketTargetCard } from './kpi-phase2.tsx';
import { validateRange, type KpiSelection } from './kpi-range.ts';
import {
  DEFAULT_KPI_PERIOD,
  KPI_PERIODS,
  KPI_TARGET_MANAGE_PERMISSION,
  allowedOf,
  type AdminKpiSource,
  type KpiAllowed,
} from './kpi-types.ts';
import {
  AovCard,
  GmvCard,
  InvalidRangeNote,
  KPI_LAYOUT,
  OrdersCard,
  RevenueChart,
} from './kpis.tsx';
import { NetCard } from './net-revenue.tsx';
import { PeriodSwitch } from './period-switch.tsx';
import type { AdminDashboardSources } from './types.ts';

/** True once every read the page made has answered with nothing to show (the API refused). */
function allRefused(
  data: AdminDashboardSources,
  kpis: AdminKpiSource | null,
): DashboardSource<boolean> {
  const values: readonly unknown[] = [data.workQueue, kpis];
  if (!values.some((value) => value instanceof Promise)) return values.every((v) => v === null);
  return Promise.all(values).then((answers) => answers.every((answer) => answer === null));
}

/**
 * One row of the grid whose cards share it: a card that turns out absent leaves no hole, and the
 * row itself is gone while it holds none. Until the menu leaves room for
 * two cards (xl) they stand one under another.
 */
function Row({ children }: { readonly children: ReactNode }) {
  return (
    <div
      className={`hidden flex-col gap-4 has-[>div:not(:empty)]:flex xl:flex-row ${gridItemClass()}`}
    >
      {children}
    </div>
  );
}

function Cell({
  wide = false,
  children,
}: {
  /** Two thirds of the row beside another card. */
  readonly wide?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <div className={`flex min-w-0 empty:hidden ${wide ? 'xl:flex-2' : 'xl:flex-1'}`}>
      {children}
    </div>
  );
}

/** Four headline cards with both keys, three with the money key alone, one with the orders key. */
const headlineLayout = ({ money, orders }: KpiAllowed): GridLayout =>
  money && orders
    ? KPI_LAYOUT
    : money
      ? { span: 4, tabletSpan: 6, mobileOrder: 'kpi' }
      : { span: 3, tabletSpan: 12, mobileOrder: 'kpi' };

/**
 * The admin dashboard (the home page): the state of the business in one look, and what needs work.
 * Seven cards and "Analytics highlights", and no more: a new total goes to its page in the Analytics
 * section, never here. Order: the four headline cards, the revenue chart beside "Needs action", the
 * monthly target beside the highlights. Every card is present only when the session holds the key
 * its read needs, and the others fill its place; a failed one says so in place. Given promises (the
 * page), each card shows its skeleton until its own read answers (panel loading L4). The period
 * switch sits in the title row and lives in the address (`?period=`).
 */
export function AdminDashboard({
  title,
  data,
  permissionKeys,
  zone,
  kpis = null,
  selection = { id: DEFAULT_KPI_PERIOD },
  today = '',
  csrfToken,
}: {
  /** The page title (the h1 of the title row, which holds the period switch). */
  readonly title: string;
  readonly data: AdminDashboardSources;
  readonly permissionKeys: readonly string[];
  /** The IANA zone of the viewer's times (ADR-0005). */
  readonly zone: string;
  /** The KPI read; null when the session holds no key of any figure here. */
  readonly kpis?: AdminKpiSource | null;
  /** What the address asks for: a preset or a custom range. */
  readonly selection?: KpiSelection;
  /** The Market's day now (`YYYY-MM-DD`): the last day a custom range may end on. */
  readonly today?: string;
  /** The session's CSRF token, for the writes a card offers (the monthly target). */
  readonly csrfToken?: string;
}) {
  const t = useTranslations('dashboard');
  const tk = useTranslations('dashboard.kpis');
  const none = <EmptyState size="card" icon="home" title={t('none.title')} body={t('none.body')} />;
  if (kpis === null && data.workQueue === null) {
    return (
      <div className="flex flex-col gap-4">
        <PageHeader title={title} />
        {none}
      </div>
    );
  }
  const refused = (
    // Every read the session may ask for came back refused: say so, as for a role with none.
    <DashboardSlot source={allRefused(data, kpis)} fallback={null}>
      {(all) => (all ? none : null)}
    </DashboardSlot>
  );
  if (kpis === null) {
    return (
      <DashboardLoading label={t('loading')} className="flex flex-col gap-4">
        <PageHeader title={title} />
        {refused}
        <DashboardGrid>
          <NeedsAction source={data.workQueue} zone={zone} layout={{ span: 12 }} />
        </DashboardGrid>
      </DashboardLoading>
    );
  }
  const allowed = allowedOf(permissionKeys);
  const cards = { source: kpis, allowed, period: selection.id };
  const headline = { ...cards, layout: headlineLayout(allowed) };
  // With the money key alone the third card would break the tablet's pairs: GMV takes its own row.
  const gmv =
    allowed.money && !allowed.orders
      ? { ...headline, layout: { ...headline.layout, tabletSpan: 12 as const } }
      : headline;
  const queue = <NeedsAction source={data.workQueue} zone={zone} />;
  const highlights = (
    <AnalyticsHighlightsCard
      source={kpis}
      permissionKeys={permissionKeys}
      selection={selection}
      sellers={data.sellerCounts}
    />
  );
  // With the orders key alone one headline card is left: the highlights stand beside it.
  const beside = allowed.orders && !allowed.money;
  return (
    <DashboardLoading label={t('loading')} className="flex flex-col gap-4">
      <PeriodSwitch
        title={title}
        label={tk('period.label')}
        options={[...KPI_PERIODS, 'custom' as const].map((id) => ({
          id,
          label: tk(`period.${PERIOD_KEY[id]}`),
        }))}
        selection={selection}
        today={today}
        zone={zone}
        fields={
          selection.id === 'custom'
            ? validateRange({ from: selection.from, to: selection.to, today })
            : []
        }
        // The file is the daily sales report: its button is on Analytics > Sales.
        canExport={false}
      >
        {refused}
        <DashboardGrid>
          <InvalidRangeNote source={kpis} />
          {allowed.money ? <GmvCard {...gmv} /> : null}
          {allowed.orders ? <OrdersCard {...headline} /> : null}
          {allowed.money ? (
            <>
              <NetCard {...headline} />
              <AovCard {...headline} />
            </>
          ) : null}
          {beside ? (
            <div className={`flex empty:hidden ${gridItemClass({ span: 9, tabletSpan: 12 })}`}>
              {highlights}
            </div>
          ) : null}
          {allowed.money || allowed.orders ? (
            <Row>
              <Cell wide>
                <RevenueChart {...cards} layout={null} />
              </Cell>
              <Cell>{queue}</Cell>
            </Row>
          ) : (
            // One or two tiles would stand nearly empty beside the queue: they get a row of their own.
            <>
              <Row>
                <Cell>{queue}</Cell>
              </Row>
              <Row>
                <Cell>{highlights}</Cell>
              </Row>
            </>
          )}
          {allowed.money ? (
            <Row>
              <Cell>
                {allowed.target ? (
                  <MarketTargetCard
                    {...cards}
                    editToken={
                      permissionKeys.includes(KPI_TARGET_MANAGE_PERMISSION) ? csrfToken : undefined
                    }
                  />
                ) : null}
              </Cell>
              <Cell wide>{highlights}</Cell>
            </Row>
          ) : null}
        </DashboardGrid>
      </PeriodSwitch>
    </DashboardLoading>
  );
}
