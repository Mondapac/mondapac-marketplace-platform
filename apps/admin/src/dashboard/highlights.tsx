import { DashboardCard, DashboardSlot, Icon, StatDelta, formatCount } from '@mondapac/ui';
import { useLocale, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import {
  analyticsHref,
  highlightPages,
  type AnalyticsPage,
  type HighlightPageId,
} from '../analytics/pages.ts';
import { approvedOf, type SellerCountsSource } from '../analytics/sellers.tsx';
import { HighlightRetry } from './highlight-retry.tsx';
import {
  guardDelta,
  kpiDelta,
  kpiMoney,
  kpiRate,
  kpiSentiment,
  signedMoney,
} from './kpi-format.ts';
import { Slot, useRange, type CardProps } from './kpi-parts.tsx';
import { failedCard, historyMissing, joined } from './kpi-phase2.tsx';
import type { KpiSelection, PeriodSelection } from './kpi-range.ts';
import type { AdminKpis, AnalyticsHighlights, KpiDelta } from './kpi-types.ts';

// "Analytics highlights": one figure of each Analytics page, always the same one, and the way to
// that page. A tile shows with the key of its own figure (pages.ts `highlight`). Its foot is one of
// three things: a change (arrow and colour), a share, or that the figure is of now.

const FIELD = {
  sales: 'sales',
  orders: 'orders',
  'delivery-costs': 'deliveryCosts',
  sellers: 'sellers',
  catalogue: 'catalogue',
  customers: 'customers',
  marketing: 'marketing',
  finance: 'finance',
  tax: 'tax',
} as const satisfies Readonly<Record<HighlightPageId, keyof AnalyticsHighlights>>;

/** What a tile says. Without a figure, `words` say why: never a zero, never a dash. */
interface TileContent {
  readonly figure?: string;
  readonly words?: string;
  readonly what: string;
  readonly foot?: ReactNode;
}

const Plain = ({ children }: { readonly children: ReactNode }) => (
  <span className="text-xs text-fg-muted">{children}</span>
);

/** The change of a highlight against the period before; "n/a" says why there is none. */
function useChange() {
  const t = useTranslations('dashboard');
  const locale = useLocale();
  return (
    delta: KpiDelta,
    kind: 'percent' | 'points',
    higherIs: 'better' | 'neither' = 'better',
  ): ReactNode => {
    const value = kpiDelta(delta, kind, locale, (points) => t('kpis.delta.points', { points }));
    return (
      <StatDelta
        value={value}
        direction={delta.direction}
        sentiment={higherIs === 'neither' ? 'neutral' : kpiSentiment(delta, higherIs)}
        comparedWith={t('highlights.previous')}
        {...(value === 'n/a' ? { hint: t('kpis.delta.na') } : {})}
      />
    );
  };
}

type Contents = {
  readonly [Id in HighlightPageId]: (
    kpis: Extract<
      NonNullable<AnalyticsHighlights[(typeof FIELD)[Id]]>,
      { readonly status: 'ok' }
    >['kpis'],
    value: AdminKpis,
  ) => TileContent;
};

/** The figure and the foot of each tile, from its part of the answer. */
function useContents(sellers: SellerCountsSource): Contents {
  const t = useTranslations('dashboard.highlights');
  const tk = useTranslations('dashboard.kpis');
  const locale = useLocale();
  const change = useChange();
  const count = (n: number) => formatCount(n, false, locale);
  return {
    sales: (k) =>
      k.status === 'not-enough-data'
        ? {
            words: t('not-enough'),
            what: t('sales.what'),
            foot: <Plain>{t('sales.minimum', { count: k.minimum })}</Plain>,
          }
        : {
            figure: kpiRate(k.shareBp, locale),
            what: t('sales.top', { name: k.name ?? tk('categories.uncategorised') }),
            foot: <Plain>{t('sales.of', { amount: kpiMoney(k.salesWithTax, locale) })}</Plain>,
          },
    orders: (k) =>
      k.onTimeRateBp === null
        ? { words: t('orders.none'), what: t('orders.what') }
        : {
            figure: kpiRate(k.onTimeRateBp, locale),
            what: t('orders.what'),
            foot: change(k.change, 'points'),
          },
    'delivery-costs': (k, value) => {
      const what = t('delivery-costs.what');
      if (k.deliveries === 0) return { words: t('delivery-costs.none'), what };
      const figure = kpiMoney(k.result, locale);
      // The period before may still lack deliveries: a change against it would be wrong.
      if (historyMissing(k.history, value)) {
        return { figure, what, foot: <Plain>{t('delivery-costs.adding')}</Plain> };
      }
      if (k.previousDeliveries === 0) {
        return {
          figure,
          what,
          foot: change({ value: 0, direction: 'flat', state: 'na' }, 'points'),
        };
      }
      const moved = signedMoney(k.result, k.previousResult, locale);
      return {
        figure,
        what,
        foot: (
          <StatDelta
            value={moved.text}
            direction={moved.direction}
            sentiment={
              moved.direction === 'flat' ? 'neutral' : moved.direction === 'up' ? 'good' : 'bad'
            }
            comparedWith={t('previous')}
          />
        ),
      };
    },
    sellers: (k) => {
      const moved = change(
        guardDelta(k.change, k.sellersWithOrders, k.previousSellersWithOrders) ?? k.change,
        'percent',
      );
      return {
        figure: count(k.sellersWithOrders),
        what: t('sellers.what'),
        // The figure never waits for the other read. Without its keys the foot is the change.
        foot:
          sellers === null ? (
            moved
          ) : (
            <DashboardSlot source={sellers} fallback={<Pulse width="w-20" />}>
              {(widget) => {
                const approved = approvedOf(widget);
                return approved === null ? (
                  moved
                ) : (
                  <Plain>{t('sellers.of', { count: count(approved) })}</Plain>
                );
              }}
            </DashboardSlot>
          ),
      };
    },
    catalogue: (k) => ({
      ...(k.outOfStockRateBp === null
        ? { words: t('catalogue.none') }
        : { figure: kpiRate(k.outOfStockRateBp, locale) }),
      what: t('catalogue.what'),
      foot: (
        <Plain>
          {k.outOfStockRateBp === null
            ? t('catalogue.now')
            : t('catalogue.now-count', { count: k.outOfStock })}
        </Plain>
      ),
    }),
    customers: (k) => {
      const what = t('customers.what');
      if (k.status === 'not-enough-data') {
        return {
          words: t('not-enough'),
          what,
          foot: <Plain>{t('customers.minimum', { count: k.minimum })}</Plain>,
        };
      }
      return k.paidRateBp === null
        ? { words: t('customers.held'), what }
        : { figure: kpiRate(k.paidRateBp, locale), what, foot: change(k.change, 'points') };
    },
    marketing: (k, value) => {
      const what = t('marketing.what');
      if (k.status === 'not-enough-data') {
        return {
          words: t('not-enough'),
          what,
          foot: <Plain>{t('marketing.minimum', { count: k.minimum })}</Plain>,
        };
      }
      const gmv =
        value.finance?.status === 'ok'
          ? Number(value.finance.kpis.current.gmvWithTax.amountMinor)
          : 0;
      return {
        figure: kpiMoney(k.amount, locale),
        what,
        foot:
          gmv > 0 ? (
            <Plain>
              {t('marketing.of', {
                share: kpiRate(Math.round((Number(k.amount.amountMinor) / gmv) * 10000), locale),
              })}
            </Plain>
          ) : (
            // More spend is a choice, not a fault: no judgement colour, as on the Marketing page.
            change(
              guardDelta(k.change, k.amount, k.previousAmount) ?? k.change,
              'percent',
              'neither',
            )
          ),
      };
    },
    finance: (k) =>
      k.disputeRateBp === null
        ? { words: t('finance.none'), what: t('finance.what') }
        : {
            figure: kpiRate(k.disputeRateBp, locale),
            what: t('finance.what'),
            foot: (
              <Plain>
                {t('finance.of', { disputes: count(k.disputes), count: k.paidSellerOrders })}
              </Plain>
            ),
          },
    tax: (k) => {
      if (k.status === 'unknown') return { words: t('tax.not-set'), what: t('tax.what') };
      const what = t(k.status === 'registered' ? 'tax.what' : 'tax.income');
      if (k.history === 'running' || k.history === 'failed') {
        return { words: t(`tax.${k.history}`), what };
      }
      if (k.status === 'not-registered') {
        if (k.income === null) return { words: t('tax.not-registered'), what };
        const state = k.limitState ?? 'below';
        return {
          figure: kpiMoney(k.income, locale),
          what,
          ...(k.limit === null
            ? {}
            : {
                foot:
                  state === 'below' ? (
                    <Plain>{t('tax.limit', { limit: kpiMoney(k.limit, locale) })}</Plain>
                  ) : (
                    <span className="text-xs font-medium text-critical-fg">
                      {t(`tax.${state}`, { limit: kpiMoney(k.limit, locale) })}
                    </span>
                  ),
              }),
        };
      }
      if (k.toPay === null) {
        return { words: t(k.waiting > 0 ? 'tax.waits' : 'tax.not-recorded'), what };
      }
      const isRefund = k.toPay.amountMinor.startsWith('-');
      return {
        figure: kpiMoney({ ...k.toPay, amountMinor: k.toPay.amountMinor.replace('-', '') }, locale),
        what: isRefund ? t('tax.refund') : what,
        ...(k.incomplete ? { foot: <Plain>{t('tax.incomplete')}</Plain> } : {}),
      };
    },
  };
}

const Pulse = ({ width }: { readonly width: string }) => (
  <span
    aria-hidden="true"
    className={`my-0.5 block h-3 ${width} rounded bg-muted motion-safe:animate-pulse`}
  />
);

// Whole class names, so Tailwind finds them. The width is the card's own, not the window's: beside
// another card the tiles stand two by two until four fit.
const SPAN = {
  3: '@xl:col-span-3',
  4: '@xl:col-span-4',
  6: '@xl:col-span-6',
  12: '@xl:col-span-12',
} as const;

/** How many of 12 columns each tile takes, row by row, so that no number of tiles leaves a hole. */
const SPANS: Readonly<Record<number, readonly (keyof typeof SPAN)[]>> = {
  1: [12],
  2: [6, 6],
  3: [4, 4, 4],
  4: [3, 3, 3, 3],
  5: [4, 4, 4, 6, 6],
  6: [4, 4, 4, 4, 4, 4],
  7: [3, 3, 3, 3, 4, 4, 4],
  8: [3, 3, 3, 3, 3, 3, 3, 3],
  9: [4, 4, 4, 4, 4, 4, 4, 4, 4],
};

interface TileProps {
  readonly page: AnalyticsPage;
  /** What the tile opens its page on, when not the shown period. */
  readonly opensOn?: PeriodSelection<string>;
  readonly children: ReactNode;
}

function Tiles({
  tiles,
  selection,
}: {
  readonly tiles: readonly TileProps[];
  readonly selection: KpiSelection;
}) {
  const t = useTranslations();
  return (
    <div className="@container flex flex-1 flex-col">
      <ul
        aria-label={t('dashboard.highlights.title')}
        className="grid flex-1 auto-rows-fr grid-cols-2 gap-3 @xl:grid-cols-12"
      >
        {tiles.map(({ page, children, opensOn }, index) => (
          <li
            key={page.id}
            data-highlight={page.id}
            className={`relative flex min-w-0 flex-col gap-1 rounded-lg border border-line p-3 hover:bg-muted ${
              index === tiles.length - 1 && tiles.length % 2 === 1 ? 'col-span-2' : ''
            } ${SPAN[SPANS[tiles.length]?.[index] ?? 3]}`}
          >
            <span className="flex items-center justify-between gap-2 text-sm font-medium">
              <a
                href={analyticsHref(page.id, opensOn ?? selection)}
                aria-label={t(`nav.analytics-palette.${page.id}`)}
                className="min-w-0 break-words text-link underline after:absolute after:inset-0 after:rounded-lg"
              >
                {t(`nav.analytics.${page.id}`)}
              </a>
              <span aria-hidden="true" className="shrink-0 text-icon-muted">
                <Icon name={page.icon} />
              </span>
            </span>
            {children}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Content({ figure, words, what, foot }: TileContent) {
  return (
    <>
      {figure === undefined ? (
        <span className="text-sm font-medium text-fg-secondary">{words}</span>
      ) : (
        <span className="text-xl font-semibold tabular-nums text-fg">{figure}</span>
      )}
      <span className="break-words text-xs text-fg-secondary">{what}</span>
      {foot}
    </>
  );
}

/**
 * The card. A tile the API leaves out (a role changed since sign-in) is absent and the rest fill the
 * rows; with no tile there is no card. A failed tile says so alone, with its own Try again.
 */
export function AnalyticsHighlightsCard({
  source,
  permissionKeys,
  selection,
  sellers,
}: Pick<CardProps, 'source'> & {
  readonly permissionKeys: readonly string[];
  /** The shown period: a tile opens its page on it. */
  readonly selection: KpiSelection;
  /** The counts of the sellers list, for "Of N approved"; null without their keys. */
  readonly sellers: SellerCountsSource;
}) {
  const t = useTranslations();
  const range = useRange();
  const contents = useContents(sellers);
  const pages = highlightPages(permissionKeys);
  if (pages.length === 0) return null;
  const frame = { id: 'dash-highlights', title: t('dashboard.highlights.title') };
  const scope = t('dashboard.highlights.scope');
  const waiting = pages.map((page) => ({
    page,
    children: (
      <>
        <Pulse width="w-24" />
        <Pulse width="w-28" />
        <Pulse width="w-20" />
      </>
    ),
  }));
  const tileOf = (id: HighlightPageId, value: AdminKpis): ReactNode => {
    const section = value.highlights?.[FIELD[id]] ?? null;
    if (section === null) return null;
    if (section.status === 'error') {
      return (
        <>
          <span role="alert" className="text-sm text-critical-fg">
            {t('dashboard.highlights.failed', { figure: t(`dashboard.highlights.${id}.what`) })}
          </span>
          <HighlightRetry
            label={t('dashboard.kpis.retry')}
            name={t('dashboard.highlights.retry-name', { page: t(`nav.analytics.${id}`) })}
          />
        </>
      );
    }
    // The field and the reader of a page belong together; the compiler cannot follow that by name.
    const read = contents[id] as (kpis: unknown, whole: AdminKpis) => TileContent;
    return <Content {...read(section.kpis, value)} />;
  };
  return (
    <Slot
      source={source}
      fallback={
        <DashboardCard {...frame} scope={scope}>
          <Tiles tiles={waiting} selection={selection} />
        </DashboardCard>
      }
    >
      {(result) => {
        if (result.kind === 'error') return failedCard(frame);
        const tiles = pages.flatMap((page) => {
          const children = tileOf(page.id, result.value);
          if (children === null) return [];
          // The Tax page has periods of its own: it opens on the very days of the figure.
          const days = result.value.period?.current;
          return page.id === 'tax' && days !== undefined
            ? [{ page, children, opensOn: { id: 'custom', from: days.from, to: days.to } }]
            : [{ page, children }];
        });
        if (tiles.length === 0) return null;
        return (
          <DashboardCard {...frame} scope={joined(scope, range(result.value))}>
            <Tiles tiles={tiles} selection={selection} />
          </DashboardCard>
        );
      }}
    </Slot>
  );
}
