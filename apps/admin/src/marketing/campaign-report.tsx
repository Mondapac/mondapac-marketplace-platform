'use client';

import {
  Banner,
  Card,
  DataList,
  EmptyState,
  LoadError,
  SkeletonRows,
  type DataListRow,
} from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import { Fragment, type ReactNode } from 'react';
import { kpiMinor } from '../dashboard/kpi-format.ts';
import { FIGURE, Hint, MUTED, Tile, joined } from '../dashboard/kpi-phase2.tsx';
import { listText, numberFormat } from '../shared/intl.ts';
import {
  GOAL_FIGURE,
  type CampaignFigures,
  type CampaignMargin,
  type CampaignReport,
} from './report-types.ts';
import type { CampaignGoal } from './types.ts';
import type { CampaignReportRead } from './use-campaign-report.ts';

/** Words in the place of a figure: a missing one is said, never shown as zero. */
const WORDS = 'text-sm font-medium text-fg-secondary';

const words = (text: string): ReactNode => <span className={WORDS}>{text}</span>;
const figure = (text: string): ReactNode => (
  <span className={`${FIGURE} wrap-anywhere`}>{text}</span>
);

/** What the campaign's orders left Mondapac; its reason in words while no amount can be shown. */
function MarginTile({
  margin,
  currency,
}: {
  readonly margin: CampaignMargin;
  readonly currency: string;
}) {
  const t = useTranslations('campaigns.report');
  const locale = useLocale();
  const { status, reason, net, perOrder, counted, orders } = margin;
  if (net !== null && perOrder !== null) {
    return (
      <Tile
        label={t('net')}
        hint={t('net-hint', {
          amount: kpiMinor(perOrder, currency, locale),
          counted: counted ?? 0,
          orders: orders ?? 0,
        })}
      >
        {figure(kpiMinor(net, currency, locale))}
      </Tile>
    );
  }
  const why = status === 'withheld' ? (reason ?? 'history-not-loaded') : null;
  return (
    <Tile label={t('net')} hint={why === null ? undefined : t(`withheld.${why}`)}>
      {words(
        t(
          why !== null
            ? 'not-yet'
            : status === 'unavailable'
              ? 'net-unavailable'
              : status === 'not-enough-data'
                ? 'not-enough'
                : 'not-yet',
        ),
      )}
    </Tile>
  );
}

function Figures({
  goal,
  orders,
  figures,
  margin,
  currency,
}: {
  readonly goal: CampaignGoal;
  readonly orders: number;
  readonly figures: CampaignFigures;
  readonly margin: CampaignMargin | null;
  readonly currency: string;
}) {
  const t = useTranslations('campaigns.report');
  const locale = useLocale();
  const money = (amount: string) => kpiMinor(amount, currency, locale);
  const count = (value: number) => numberFormat(locale).format(value);
  const { buyers } = figures;
  const aim = GOAL_FIGURE[goal];
  /** The line under a figure: whether it is the campaign's goal, then what else it needs. */
  const under = (name: typeof aim, more: string | null = null) =>
    joined(aim === name ? t('goal') : null, more) || undefined;
  const buyersOf = (value: number | undefined) =>
    value === undefined ? words(t('not-enough')) : figure(count(value));
  const unknown =
    buyers === null
      ? t('buyers-few')
      : buyers.unknownOrders === 0
        ? null
        : t('unknown-buyers', { count: buyers.unknownOrders });
  const total = String(BigInt(figures.platformCost) + BigInt(figures.sellersCost));
  const tiles = [
    {
      name: 'orders',
      tile: <Tile label={t('orders')}>{figure(count(orders))}</Tile>,
    },
    {
      name: 'sales',
      tile: (
        <Tile
          label={t('sales')}
          hint={t(figures.salesIncomplete ? 'sales-incomplete' : 'sales-hint')}
        >
          {figure(money(figures.sales))}
        </Tile>
      ),
    },
    {
      name: 'averageOrder',
      tile: (
        <Tile
          label={t('average')}
          hint={under('averageOrder', figures.salesIncomplete ? t('average-incomplete') : null)}
        >
          {figure(money(figures.averageOrder))}
        </Tile>
      ),
    },
    {
      name: 'newBuyers',
      tile: (
        <Tile label={t('new-buyers')} hint={under('newBuyers', unknown)}>
          {buyersOf(buyers?.newBuyers)}
        </Tile>
      ),
    },
    {
      name: 'repeatOrders',
      tile: (
        <Tile label={t('repeat')} hint={under('repeatOrders', unknown)}>
          {buyersOf(buyers?.repeatOrders)}
        </Tile>
      ),
    },
    {
      name: 'cost',
      tile: (
        <Tile
          label={t('cost')}
          hint={t('cost-hint', {
            platform: money(figures.platformCost),
            sellers: money(figures.sellersCost),
          })}
        >
          {figure(money(total))}
        </Tile>
      ),
    },
    ...(margin === null
      ? []
      : [{ name: 'net', tile: <MarginTile margin={margin} currency={currency} /> }]),
  ];
  // The figure the campaign was made for comes first.
  const ordered = [
    ...tiles.filter(({ name }) => name === aim),
    ...tiles.filter(({ name }) => name !== aim),
  ];
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {ordered.map(({ name, tile }) => (
        <Fragment key={name}>{tile}</Fragment>
      ))}
    </div>
  );
}

/** Where the orders came from, and those that do not count. A source that cannot be is left out. */
function Orders({ report }: { readonly report: CampaignReport }) {
  const t = useTranslations('campaigns.report');
  const locale = useLocale();
  const { bySource, leftOut } = report.results;
  if (bySource === null || leftOut === null) return null;
  const count = (value: number | null) =>
    value === null ? t('held-back') : numberFormat(locale).format(value);
  const rows: readonly DataListRow[] = [
    ...(report.countsLinks || bySource.links !== 0
      ? [{ label: t('source.links'), value: count(bySource.links) }]
      : []),
    { label: t('source.partners'), value: count(bySource.partners) },
    { label: t('source.discount'), value: count(bySource.discountOnly) },
  ];
  const left = (['cancelled', 'refunded', 'waiting'] as const).filter((why) => leftOut[why] > 0);
  return (
    <>
      {report.results.orders === 0 ? null : (
        <div className="flex flex-col gap-2">
          <h3 className="m-0 text-sm font-semibold text-fg">{t('source.title')}</h3>
          <DataList rows={rows} missing={t('held-back')} />
          {rows.some(({ value }) => value === t('held-back')) ? (
            <p className={`m-0 ${MUTED}`}>{t('held-back-why')}</p>
          ) : null}
        </div>
      )}
      {left.length === 0 ? null : (
        <p className="m-0 text-sm text-fg-muted">
          {t('left-out', {
            reasons: listText(
              left.map((why) => t(`left.${why}`, { count: leftOut[why] })),
              locale,
            ),
          })}
        </p>
      )}
    </>
  );
}

function Results({
  report,
  goal,
  at,
}: {
  readonly report: CampaignReport;
  readonly goal: CampaignGoal;
  readonly at: (instant: string) => string;
}) {
  const t = useTranslations('campaigns.report');
  const { results, margin, currency, countsLinks, state } = report;
  const { status, figures, orders, minimum } = results;
  // `ready` always has figures; without them the card says what a later look will show.
  const missing =
    orders === 0
      ? state === 'ENDED'
        ? 'none-ended'
        : 'none'
      : status === 'ready'
        ? 'preparing'
        : status;
  return (
    <>
      {countsLinks ? null : (
        <Banner tone="info">
          {t(
            results.bySource !== null && results.bySource.links !== 0
              ? 'links-off-earlier'
              : 'links-off',
          )}
        </Banner>
      )}
      {status === 'ready' && figures !== null && orders !== null ? (
        <>
          <Figures
            goal={goal}
            orders={orders}
            figures={figures}
            margin={margin}
            currency={currency}
          />
          {GOAL_FIGURE[goal] === null ? (
            <p className="m-0 text-sm text-fg-muted">
              {t(goal === 'NEW_SELLERS' ? 'goal-sellers' : 'goal-category')}
            </p>
          ) : null}
        </>
      ) : (
        <EmptyState
          size="compact"
          icon="chart"
          title={t(`state.${missing}.title`)}
          body={t(`state.${missing}.body`, { minimum })}
        />
      )}
      <Orders report={report} />
      <p className={`m-0 ${MUTED}`}>{t('as-of', { at: at(report.generatedAt) })}</p>
    </>
  );
}

/**
 * What a campaign that has started brought and cost (marketing plan PR 4.4): orders, sales, buyers,
 * discount cost and net revenue, with the figure of its goal marked. Absent before the start and
 * for an admin without the keys; every figure that cannot be shown says why.
 */
export function CampaignReportCard({
  read: { report, retry },
  goal,
  at,
}: {
  readonly read: CampaignReportRead;
  readonly goal: CampaignGoal;
  /** An instant in the page's zone. */
  readonly at: (instant: string) => string;
}) {
  const t = useTranslations('campaigns.report');
  if (report === null) return null;
  return (
    <Card title={t('title')}>
      <div className="flex items-start gap-2 text-fg-muted">
        <p className="m-0">{t('help')}</p>
        <Hint name={t('title')} definition={t('definition')} />
      </div>
      {report === 'loading' ? (
        <SkeletonRows label={t('loading')} />
      ) : report === 'failed' ? (
        <LoadError message={t('unavailable')} retryLabel={t('retry')} onRetry={retry} />
      ) : (
        <Results report={report} goal={goal} at={at} />
      )}
    </Card>
  );
}
