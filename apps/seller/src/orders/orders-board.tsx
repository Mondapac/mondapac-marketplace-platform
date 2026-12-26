'use client';

import { Badge, Banner, Button, EmptyState, Icon, type MenuItem } from '@mondapac/ui';
import { useLocale, useTimeZone, useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { callApi } from '../api/client.ts';
import { shortInstant } from '../catalog/format.ts';
import { formatMinor } from '../price/money.ts';
import { deadlineLeft, isUrgent } from './acceptance.ts';
import { AcceptCountdown, useNow } from './accept-countdown.tsx';
import { boardQuery } from './orders-query.ts';
import { useOrderRowActions } from './orders-row-actions.tsx';
import { statusOf, TONE } from './status.ts';
import type { SellerOrderPage, SellerOrderRow } from './types.ts';
import { formatNumber } from '@mondapac/ui/format';

/**
 * The board's stages, in the order an order moves through them; each is the list's tab of the
 * same name and is read by its own status. Closed orders (rejected, expired, cancelled) are out of
 * the work and stay in the table's Closed tab.
 */
export const BOARD_STAGES = [
  'awaiting-acceptance',
  'preparing',
  'ready',
  'shipped',
  'delivered',
] as const;
export type BoardStage = (typeof BOARD_STAGES)[number];

/** The stages a card's step can change: an order leaves one for the next (or for Closed). */
const WORKING_STAGES: readonly BoardStage[] = ['awaiting-acceptance', 'preparing', 'ready'];

/** The row actions a card offers as buttons: the next step of its stage. The rest stay on the order page. */
const CARD_ACTIONS = ['accept', 'reject', 'ready'] as const;

interface Source {
  readonly orders: readonly SellerOrderRow[];
  readonly next: string | null;
  readonly loading: boolean;
  readonly failed: boolean;
  readonly loaded: boolean;
  /** The cursor of the request that failed (null: the first page), so Try again asks for it. */
  readonly retry: string | null;
}
type Sources = Readonly<Record<BoardStage, Source>>;

const EMPTY: Source = {
  orders: [],
  next: null,
  loading: true,
  failed: false,
  loaded: false,
  retry: null,
};
const FRESH: Sources = {
  'awaiting-acceptance': EMPTY,
  preparing: EMPTY,
  ready: EMPTY,
  shipped: EMPTY,
  delivered: EMPTY,
};

/**
 * The seller's paid orders as stage columns (New orders, Preparing, Ready, Shipped, Delivered),
 * the same stages as the list's tabs. Each stage lists newest first and loads more by cursor,
 * whatever the List paging setting says, so a column never hides orders behind a page number. A
 * new order's card shows the time left to answer with Accept and Reject; a preparing one, Mark
 * ready (each only when the server lists it for the caller, and each asks first, as in the
 * table). After a step every stage is read again, so the order moves to its new column. From
 * 768 px the columns sit side by side (two across on a tablet, three from 1024 px, five from
 * 1280 px); on a phone the stages are an accordion: one row each (name, count, arrow), New orders open, and opening one closes the other.
 */
export function OrdersBoard({
  csrfToken = '',
  onShowAllDelivered,
}: {
  readonly csrfToken?: string;
  /** Opens the table on its Delivered tab (the board shows only the last 30 days). */
  readonly onShowAllDelivered?: () => void;
}) {
  const t = useTranslations('orders');
  const locale = useLocale();
  const zone = useTimeZone();
  const [sources, setSources] = useState<Sources>(FRESH);
  // Phone accordion: the one open stage (New orders at first); opening another closes it.
  const [open, setOpen] = useState<BoardStage | null>('awaiting-acceptance');
  // A stage answers only the request it asked last; an older answer is dropped.
  const tickets = useRef<Record<BoardStage, number>>({
    'awaiting-acceptance': 0,
    preparing: 0,
    ready: 0,
    shipped: 0,
    delivered: 0,
  });

  const load = useCallback(async (source: BoardStage, cursor: string | null) => {
    const ticket = ++tickets.current[source];
    setSources((all) => ({ ...all, [source]: { ...all[source], loading: true, failed: false } }));
    const result = await callApi<SellerOrderPage>(
      'GET',
      // No days on the board, so the zone reads nothing.
      boardQuery(source, cursor),
    );
    if (ticket !== tickets.current[source]) return;
    if (!result.ok) {
      if (result.failure.status === 401) {
        window.location.assign('/session-ended');
        return;
      }
      setSources((all) => ({
        ...all,
        [source]: { ...all[source], loading: false, failed: true, loaded: true, retry: cursor },
      }));
      return;
    }
    setSources((all) => ({
      ...all,
      [source]: {
        orders:
          cursor === null
            ? result.body.sellerOrders
            : [...all[source].orders, ...result.body.sellerOrders],
        next: result.body.nextCursor,
        loading: false,
        failed: false,
        loaded: true,
        retry: null,
      },
    }));
  }, []);

  const reloadAll = useCallback(() => {
    for (const source of BOARD_STAGES) void load(source, null);
  }, [load]);
  useEffect(reloadAll, [reloadAll]);
  // A card's step (Accept, Reject, Mark ready) moves an order only among these stages, so
  // Shipped and Delivered keep the pages already loaded.
  const reloadWorking = useCallback(() => {
    for (const source of WORKING_STAGES) void load(source, null);
  }, [load]);
  const rowActions = useOrderRowActions(csrfToken, reloadWorking);

  const everyLoaded = BOARD_STAGES.every((s) => sources[s].loaded && !sources[s].loading);
  const nothing =
    everyLoaded && BOARD_STAGES.every((s) => sources[s].orders.length === 0 && !sources[s].failed);
  if (nothing) {
    return (
      <EmptyState icon="clipboard" title={t('empty-state.title')} body={t('empty-state.body')} />
    );
  }

  // With IntersectionObserver the next 20 load as the column scrolls: "Show more" is then only
  // for a failed read (Try again); without it the button stays the way to load more.
  const lazy = typeof IntersectionObserver !== 'undefined';
  const number = (n: number) => formatNumber(n, locale);
  const countLabel = (id: BoardStage) => {
    const source = sources[id];
    const shown = number(source.orders.length);
    return source.next !== null ? `${shown}+` : shown;
  };
  const stageLabel = (id: BoardStage) =>
    t(id === 'awaiting-acceptance' ? `filter.${id}` : `status.${id}`);

  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
        {BOARD_STAGES.map((id) => {
          const source = sources[id];
          const orders = source.orders;
          return (
            <section
              key={id}
              aria-labelledby={`board-${id}`}
              data-stage={id}
              className="flex min-w-0 flex-col gap-3 rounded-lg border border-line bg-muted p-3 max-md:py-1 max-md:data-[open=true]:py-3"
              data-open={open === id}
            >
              <h2
                id={`board-${id}`}
                className="flex items-center justify-between gap-2 px-1 text-sm font-semibold max-md:hidden"
              >
                <span>{stageLabel(id)}</span>
                <Badge tone={source.orders.length === 0 ? 'neutral' : TONE[id]}>
                  <span className="tabular-nums">{countLabel(id)}</span>
                </Badge>
              </h2>
              <h3 className="text-sm font-semibold md:hidden">
                <button
                  type="button"
                  aria-expanded={open === id}
                  aria-controls={`board-body-${id}`}
                  onClick={() => setOpen(open === id ? null : id)}
                  className="flex min-h-11 w-full items-center justify-between gap-2 rounded-md px-1 text-start focus-visible:outline-2 focus-visible:outline-focus"
                >
                  <span>{stageLabel(id)}</span>
                  <span className="flex items-center gap-2">
                    <Badge tone={source.orders.length === 0 ? 'neutral' : TONE[id]}>
                      <span className="tabular-nums">{countLabel(id)}</span>
                    </Badge>
                    <Icon name={open === id ? 'chevron-up' : 'chevron-down'} />
                  </span>
                </button>
              </h3>
              <div
                id={`board-body-${id}`}
                className={`${open === id ? 'flex' : 'max-md:hidden md:flex'} min-w-0 flex-col gap-3`}
              >
                {source.failed ? <Banner tone="critical">{t('error.unavailable')}</Banner> : null}
                {orders.length === 0 &&
                !source.loading &&
                !source.failed &&
                source.next === null ? (
                  <p className="px-1 py-4 text-sm text-fg-muted">{t('board.empty')}</p>
                ) : (
                  <ScrollList>
                    {orders.map((order) => (
                      <li key={order.sellerOrderId}>
                        <OrderCard
                          order={order}
                          locale={locale}
                          zone={zone}
                          actions={rowActions
                            .items(order)
                            .filter((item) =>
                              (CARD_ACTIONS as readonly string[]).includes(item.id),
                            )}
                        />
                      </li>
                    ))}
                    {source.next !== null && !source.failed ? (
                      <li aria-hidden="true">
                        <LoadMoreSentinel
                          disabled={source.loading}
                          onVisible={() => void load(id, source.next)}
                        />
                      </li>
                    ) : null}
                  </ScrollList>
                )}
                <p className="px-1 text-sm text-fg-muted empty:hidden" aria-live="polite">
                  {source.loading && !source.loaded ? t('board.loading') : ''}
                </p>
                {(!lazy && source.next !== null) ||
                source.failed ||
                (id === 'delivered' && onShowAllDelivered) ? (
                  <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 px-1 text-sm">
                    {(!lazy && source.next !== null) || source.failed ? (
                      <Button
                        variant="link"
                        disabled={source.loading}
                        onClick={() => void load(id, source.failed ? source.retry : source.next)}
                      >
                        {source.failed ? t('board.retry') : t('board.more')}
                      </Button>
                    ) : id === 'delivered' ? (
                      <span className="text-xs text-fg-muted">{t('board.last-30-days')}</span>
                    ) : (
                      <span />
                    )}
                    {id === 'delivered' && onShowAllDelivered ? (
                      <Button variant="link" onClick={onShowAllDelivered}>
                        {t('board.all-delivered')}
                      </Button>
                    ) : null}
                  </div>
                ) : null}
              </div>
            </section>
          );
        })}
      </div>
      {rowActions.dialogs}
    </div>
  );
}

function OrderCard({
  order,
  locale,
  zone,
  actions,
}: {
  readonly order: SellerOrderRow;
  readonly locale: string;
  readonly zone: string | undefined;
  /** The card's step buttons (Accept, Reject, Mark ready), as the server lists them. */
  readonly actions: readonly MenuItem[];
}) {
  const t = useTranslations('orders');
  const count = order.lines.reduce((sum, line) => sum + line.quantity, 0);
  const status = statusOf(order);
  const now = useNow();
  const left =
    status === 'awaiting-acceptance' && order.acceptBy !== null
      ? deadlineLeft(order.acceptBy, now)
      : null;
  const first = order.lines[0]?.productName ?? null;
  const others = order.lines.length - 1;
  // The reference is the card's link; the buttons sit beside it, never inside a link.
  return (
    <article
      aria-label={t('row-name', { id: order.reference })}
      className="flex flex-col gap-1.5 rounded-lg border border-line bg-surface p-3 text-sm"
    >
      <a
        href={`/orders/${order.sellerOrderId}`}
        className="min-h-6 w-fit max-w-full whitespace-nowrap font-medium text-link underline focus-visible:outline-2 focus-visible:outline-focus"
      >
        {t('ref', { id: order.reference })}
      </a>
      {/* What was ordered, and the total opposite it; a long name wraps, the total never does. */}
      <span className="flex items-start justify-between gap-2">
        <span className="min-w-0 font-medium">
          {first}
          {others > 0 ? (
            <span className="font-normal text-fg-muted">
              {first === null ? '' : ' '}
              {t('board.more-products', { count: others })}
            </span>
          ) : null}
        </span>
        <span className="shrink-0 font-semibold tabular-nums">
          {formatMinor(order.total.amount, order.total.currency, locale)}
        </span>
      </span>
      <span className="flex">
        {left !== null && order.acceptBy !== null ? (
          // The time left to answer takes the place of the status on a new order.
          <Badge tone={isUrgent(left) ? 'critical' : 'attention'}>
            <AcceptCountdown acceptBy={order.acceptBy} compact />
          </Badge>
        ) : (
          <Badge tone={TONE[status]}>{t(`status.${status}`)}</Badge>
        )}
      </span>
      <span className="text-fg-muted">
        {t('items-count', { count })} · {t(`method.${order.deliveryMethod}`)}
      </span>
      <span className="text-xs text-fg-muted">
        {t('board.paid')}{' '}
        <time dateTime={order.paidAt}>{shortInstant(order.paidAt, locale, zone)}</time>
      </span>
      {actions.length === 0 ? null : (
        <span className="mt-2 grid grid-flow-col auto-cols-fr gap-2">
          {actions.map((action) => (
            <Button
              key={action.id}
              size="sm"
              variant={action.tone === 'critical' ? 'secondary' : 'primary'}
              onClick={action.onSelect}
            >
              {action.label}
            </Button>
          ))}
        </span>
      )}
    </article>
  );
}

/**
 * An empty line at the end of a column's list: when it scrolls into view the next page loads.
 * The "Show more" button stays as the fallback for a browser without IntersectionObserver.
 */
function LoadMoreSentinel({
  disabled,
  onVisible,
}: {
  readonly disabled: boolean;
  readonly onVisible: () => void;
}): ReactNode {
  const ref = useRef<HTMLDivElement>(null);
  const latest = useRef(onVisible);
  latest.current = onVisible;
  useEffect(() => {
    const node = ref.current;
    if (disabled || node === null || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) latest.current();
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [disabled]);
  return <div ref={ref} aria-hidden="true" className="h-px" />;
}

/**
 * A column's cards. From md up the list scrolls inside the column (a thin scrollbar always shows
 * when it overflows), and a fade at the foot says there is more below, so a card cut at the edge
 * reads as "scroll" and not as broken. On a phone the page scrolls, as before.
 */
function ScrollList({ children }: { readonly children: ReactNode }): ReactNode {
  const ref = useRef<HTMLUListElement>(null);
  const [more, setMore] = useState(false);
  const measure = useCallback(() => {
    const node = ref.current;
    if (node === null) return;
    setMore(node.scrollHeight - node.scrollTop - node.clientHeight > 8);
  }, []);
  useEffect(() => {
    const node = ref.current;
    if (node === null) return;
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    for (const child of Array.from(node.children)) observer.observe(child);
    return () => observer.disconnect();
  }, [children, measure]);
  return (
    <div className="relative">
      <ul
        ref={ref}
        onScroll={measure}
        className="flex flex-col gap-3 md:max-h-[70vh] md:overflow-y-auto md:overscroll-contain md:pe-1 md:[scrollbar-width:thin]"
      >
        {children}
      </ul>
      {more ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 hidden h-12 bg-gradient-to-t from-muted to-transparent md:block"
        />
      ) : null}
    </div>
  );
}
