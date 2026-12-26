import {
  Badge,
  ChartCardSkeleton,
  DashboardCard,
  DashboardGrid,
  DashboardSlot,
  StatDelta,
  type BadgeTone,
} from '@mondapac/ui';
import { isolate } from '@mondapac/ui/format';
import { useLocale, useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { analyticsHref } from '../analytics/pages.ts';
import { ordersHref } from '../orders/orders-link.ts';
import type { View } from '../payouts/list/payouts-list-types.ts';
import { PROMOTIONS_MANAGE } from '../promotions/types.ts';
import { dateFormat, numberFormat } from '../shared/intl.ts';
import {
  addedCards,
  type AheadItem,
  type DashboardAhead,
  type DashboardNow,
  type TodayFigure,
} from './added-types.ts';
import { Cell, Row } from './grid-row.tsx';
import { kpiDelta, kpiMoney, kpiSentiment } from './kpi-format.ts';
import { RetryError } from './retry-error.tsx';
import type { AdminDashboardSources, Widget } from './types.ts';

// The cards below the dashboard's figures: Today so far, Orders in progress and Money to sellers in
// one row, then Next 7 days. They show now, the last seven days and what comes, never the period of
// the switch above them. Days and times are the Market's.

const LINK = 'font-medium text-link underline';

/** "5:00 pm" on the Market's clock. */
const clock = (iso: string, locale: string, zone: string): string =>
  dateFormat(locale, { hour: 'numeric', minute: '2-digit', timeZone: zone }).format(new Date(iso));

/** A Market day (`YYYY-MM-DD`) as that calendar day, whatever the viewer's zone. */
const marketDay = (day: string, locale: string, options: Intl.DateTimeFormatOptions): string =>
  dateFormat(locale, { ...options, timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`));
const shortDay = (day: string, locale: string): string =>
  marketDay(day, locale, { weekday: 'short', day: 'numeric', month: 'short' });

/** A figure's row: what it is (the link), a note under it, and the figure on the end side. */
function FigureRow({
  href,
  label,
  note,
  children,
}: {
  readonly href: string;
  readonly label: string;
  readonly note?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <li className="col-span-full grid min-h-12 grid-cols-subgrid items-center py-2">
      <span className="min-w-0">
        <a href={href} className={LINK}>
          {label}
        </a>
        {note === undefined ? null : <span className="block text-xs text-fg-muted">{note}</span>}
      </span>
      <span className="text-end font-semibold tabular-nums">
        <bdi>{children}</bdi>
      </span>
    </li>
  );
}

function Figures({ children }: { readonly children: ReactNode }) {
  return (
    <ul className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 divide-y divide-line">{children}</ul>
  );
}

/** One card over its read: its skeleton, its own error, or its content (none without the key). */
function AddedCard<T>({
  id,
  title,
  height,
  source,
  children,
}: {
  readonly id: string;
  readonly title: string;
  /** The height of its rows, so the page does not jump when they come. */
  readonly height: number;
  readonly source: Widget<T> | null | Promise<Widget<T> | null>;
  /** The card's body and scope line; `failed` when nothing in it could be read, null to leave it out. */
  readonly children: (value: T) => { scope?: string; body: ReactNode } | 'failed' | null;
}) {
  const tr = useTranslations();
  return (
    <DashboardSlot
      source={source}
      fallback={
        <ChartCardSkeleton
          id={id}
          title={title}
          height={height}
          slowLabel={tr('route.slow')}
          stalledLabel={tr('dashboard.error.card')}
        />
      }
    >
      {(widget) => {
        if (widget === null) return null;
        const content = widget.kind === 'error' ? 'failed' : children(widget.value);
        if (content === null) return null;
        return content === 'failed' ? (
          <DashboardCard id={id} title={title}>
            <RetryError />
          </DashboardCard>
        ) : (
          <DashboardCard
            id={id}
            title={title}
            {...(content.scope === undefined ? {} : { scope: content.scope })}
          >
            {content.body}
          </DashboardCard>
        );
      }}
    </DashboardSlot>
  );
}

function TodayCard({ source }: { readonly source: AdminDashboardSources['now'] }) {
  const t = useTranslations('dashboard.today');
  const tk = useTranslations('dashboard.kpis');
  const locale = useLocale();
  if (source === null) return null;
  const count = (value: number) => numberFormat(locale, {}).format(value);
  return (
    <AddedCard<DashboardNow> id="dash-today" title={t('title')} height={188} source={source}>
      {({ todaySales, todayOrders }) => {
        const parts = [todaySales, todayOrders].filter((part) => part !== null);
        if (parts.length === 0) return null;
        const read = parts.find((part) => part.status === 'ok');
        if (read === undefined) return 'failed';
        const { window } = read;
        const weekday = marketDay(window.comparedDay, locale, { weekday: 'long' });
        const change = ({ change, naReason }: TodayFigure<unknown>) =>
          change.state === 'na' ? (
            t(`no-change.${naReason ?? 'none'}`)
          ) : (
            <StatDelta
              value={kpiDelta(change, 'percent', locale, (points) =>
                tk('delta.points', { points }),
              )}
              direction={change.direction}
              sentiment={kpiSentiment(change, 'better')}
              comparedWith={t('compared', { weekday })}
            />
          );
        return {
          scope: t('scope', {
            weekday,
            time: clock(window.until, locale, window.timezone),
          }),
          body: (
            <>
              <Figures>
                {todaySales?.status === 'ok' ? (
                  <FigureRow
                    href={analyticsHref('sales', { id: 'today' })}
                    label={t('sales')}
                    note={change(todaySales.sales)}
                  >
                    {kpiMoney(todaySales.sales.value, locale)}
                  </FigureRow>
                ) : null}
                {todayOrders?.status === 'ok' ? (
                  <>
                    <FigureRow
                      href={ordersHref()}
                      label={t('orders')}
                      note={change(todayOrders.orders)}
                    >
                      {count(todayOrders.orders.value)}
                    </FigureRow>
                    <FigureRow
                      href={ordersHref()}
                      label={t('first-time')}
                      note={change(todayOrders.firstTimeBuyers)}
                    >
                      {count(todayOrders.firstTimeBuyers.value)}
                    </FigureRow>
                  </>
                ) : null}
              </Figures>
              {todaySales?.status === 'error' ? <PartFailed>{t('sales-failed')}</PartFailed> : null}
              {todayOrders?.status === 'error' ? (
                <PartFailed>{t('orders-failed')}</PartFailed>
              ) : null}
            </>
          ),
        };
      }}
    </AddedCard>
  );
}

/** A part of a card that could not be read, beside the parts that were. */
function PartFailed({ children }: { readonly children: ReactNode }) {
  return (
    <p role="alert" className="mt-2 text-sm text-critical-fg">
      {children}
    </p>
  );
}

const STAGES = ['awaiting-acceptance', 'to-prepare', 'ready', 'pickup-waiting', 'shipped'] as const;

function InProgressCard({
  source,
  zone,
}: {
  readonly source: AdminDashboardSources['now'];
  readonly zone: string;
}) {
  const t = useTranslations('dashboard.in-progress');
  const locale = useLocale();
  if (source === null) return null;
  return (
    <AddedCard<DashboardNow> id="dash-in-progress" title={t('title')} height={266} source={source}>
      {({ ordersInProgress: part }) => {
        if (part === null) return null;
        if (part.status === 'error') return 'failed';
        return {
          scope: t('scope', { time: clock(part.countedAt, locale, zone) }),
          body: (
            <Figures>
              {STAGES.map((stage) => {
                const found = part.stages.find((row) => row.stage === stage);
                return found === undefined ? null : (
                  <FigureRow
                    key={stage}
                    href={ordersHref({ tab: stage })}
                    label={t(`stage.${stage}`)}
                    {...(stage === 'ready' ? { note: t('ready-note') } : {})}
                  >
                    {numberFormat(locale, {}).format(found.orders)}
                  </FigureRow>
                );
              })}
            </Figures>
          ),
        };
      }}
    </AddedCard>
  );
}

const payoutsHref = (view: View): string => `/payouts?status=${view}`;

function MoneyCard({ source }: { readonly source: AdminDashboardSources['ahead'] }) {
  const t = useTranslations('dashboard.to-sellers');
  const locale = useLocale();
  if (source === null) return null;
  return (
    <AddedCard<DashboardAhead> id="dash-to-sellers" title={t('title')} height={188} source={source}>
      {({ moneyToSellers: part }) => {
        if (part === null) return null;
        if (part.status === 'error') return 'failed';
        const { onItsWay, nextRun, paid } = part;
        return {
          scope: t('scope'),
          body: (
            <Figures>
              <FigureRow
                href={payoutsHref('sending')}
                label={t('on-its-way')}
                note={t('payouts', { count: onItsWay.payouts })}
              >
                {kpiMoney(onItsWay.amount, locale)}
              </FigureRow>
              <FigureRow
                href={payoutsHref('all')}
                label={t('next-run')}
                {...(nextRun === null ? {} : { note: t('shops', { count: nextRun.shops }) })}
              >
                {nextRun === null ? t('no-run') : shortDay(nextRun.day, locale)}
              </FigureRow>
              <FigureRow
                href={payoutsHref('paid')}
                label={t('paid')}
                note={t('payouts', { count: paid.payouts })}
              >
                {kpiMoney(paid.amount, locale)}
              </FigureRow>
            </Figures>
          ),
        };
      }}
    </AddedCard>
  );
}

type AheadGroup = 'campaign' | 'email' | 'push' | 'discount' | 'certificates';
/** What each kind is called on its badge, and whether it goes out at a time worth showing. */
const AHEAD: Readonly<Record<string, { readonly group: AheadGroup; readonly timed?: true }>> = {
  'campaign-starts': { group: 'campaign' },
  'campaign-ends': { group: 'campaign' },
  'campaign-email': { group: 'email', timed: true },
  'campaign-push': { group: 'push', timed: true },
  'promotion-starts': { group: 'discount' },
  'promotion-ends': { group: 'discount' },
  'coupon-starts': { group: 'discount' },
  'coupon-ends': { group: 'discount' },
  'certificates-end': { group: 'certificates' },
};
const TONE: Readonly<Record<AheadGroup, BadgeTone>> = {
  campaign: 'info',
  email: 'info',
  push: 'info',
  discount: 'info',
  certificates: 'attention',
};

/** The page of the item; one promotion opens with the manage key only, the list with the view key. */
function aheadHref({ targetId }: AheadItem, group: AheadGroup, mayOpenPromotion: boolean): string {
  // The Certificates list holds what waits for a decision; the ones that expire are counted here.
  if (group === 'certificates') return analyticsHref('catalogue');
  const list = group === 'discount' ? '/promotions' : '/campaigns';
  return targetId === null || (group === 'discount' && !mayOpenPromotion)
    ? list
    : `${list}/${encodeURIComponent(targetId)}`;
}

function NextDaysCard({
  source,
  zone,
  mayOpenPromotion,
}: {
  readonly source: AdminDashboardSources['ahead'];
  readonly zone: string;
  readonly mayOpenPromotion: boolean;
}) {
  const t = useTranslations('dashboard.next-days');
  const locale = useLocale();
  if (source === null) return null;
  return (
    <AddedCard<DashboardAhead> id="dash-next-days" title={t('title')} height={188} source={source}>
      {({ nextDays: part }) => {
        if (part === null) return null;
        if (part.status === 'error') return 'failed';
        // A kind this panel does not know yet is counted with the rest, not shown half.
        const known = part.items.flatMap((item) => {
          const kind = AHEAD[item.kind];
          return kind === undefined ? [] : [{ item, ...kind }];
        });
        const more = part.more + part.items.length - known.length;
        return {
          scope: t('scope'),
          body: (
            <>
              {known.length === 0 ? null : (
                <ul className="divide-y divide-line">
                  {known.map(({ item, group, timed }, index) => (
                    <li
                      // Two emails of one campaign share kind and target: the place tells them apart.
                      key={index}
                      className="grid min-h-12 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 py-2 lg:grid-cols-[10rem_minmax(0,1fr)_auto]"
                    >
                      <span className="col-span-full text-sm text-fg-secondary lg:col-span-1">
                        {[
                          item.day === part.from ? t('today') : shortDay(item.day, locale),
                          ...(timed ? [clock(item.at, locale, zone)] : []),
                        ]
                          .map((text) => isolate(text, locale))
                          .join(' ')}
                      </span>
                      <a
                        href={aheadHref(item, group, mayOpenPromotion)}
                        className={`min-w-0 break-words ${LINK}`}
                      >
                        {t(`item.${item.kind}` as 'item.campaign-starts', {
                          name: item.name ?? '',
                          count: item.count ?? 0,
                        })}
                      </a>
                      <Badge tone={TONE[group]}>{t(`kind.${group}`)}</Badge>
                    </li>
                  ))}
                </ul>
              )}
              {known.length === 0 && more === 0 && !part.incomplete ? (
                <p className="text-sm text-fg-muted">{t('empty')}</p>
              ) : null}
              {more > 0 ? (
                <p className="mt-2 text-sm text-fg-muted">{t('more', { count: more })}</p>
              ) : null}
              {part.incomplete ? <PartFailed>{t('incomplete')}</PartFailed> : null}
            </>
          ),
        };
      }}
    </AddedCard>
  );
}

/**
 * The cards below the dashboard, each only with its key and over its own read. Nothing at all for a
 * session without one of the keys.
 */
export function AddedCards({
  data,
  permissionKeys,
  zone,
}: {
  readonly data: Pick<AdminDashboardSources, 'now' | 'ahead'>;
  readonly permissionKeys: readonly string[];
  /** The Market's IANA zone. */
  readonly zone: string;
}) {
  if (data.now === null && data.ahead === null) return null;
  const allowed = addedCards(permissionKeys);
  return (
    <DashboardGrid>
      <Row>
        <Cell>{allowed.today ? <TodayCard source={data.now} /> : null}</Cell>
        <Cell>{allowed.inProgress ? <InProgressCard source={data.now} zone={zone} /> : null}</Cell>
        <Cell>{allowed.money ? <MoneyCard source={data.ahead} /> : null}</Cell>
      </Row>
      <Row>
        <Cell>
          {allowed.nextDays ? (
            <NextDaysCard
              source={data.ahead}
              zone={zone}
              mayOpenPromotion={permissionKeys.includes(PROMOTIONS_MANAGE)}
            />
          ) : null}
        </Cell>
      </Row>
    </DashboardGrid>
  );
}
