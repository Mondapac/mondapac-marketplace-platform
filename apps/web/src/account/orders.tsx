'use client';

import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { lineLimit } from '../cart/cart.ts';
import { unitOf } from '../cart/live-cart.ts';
import { formatMoney } from '../format/money.ts';
import { useStore } from '../shell/store-context.tsx';
import type { AccountOrder, OrderStatus, OrderTabCounts } from '../storefront/types.ts';
import {
  AccountEmpty,
  AccountFrame,
  LineThumb,
  OrderBadge,
  PartBadge,
  useInstantDay,
} from './account-area.tsx';
import { orderTotals, useAccount } from './account-state.tsx';
import { ReviewsPrompt } from './reviews.tsx';
import { reviewLinkOf, type PendingOrder } from '../reviews/reviews-model.ts';
import { usePendingOrders } from '../reviews/use-reviews.ts';
import { ltr } from '../i18n/bidi.ts';

type Filter = 'all' | OrderStatus;
const FILTERS: readonly Filter[] = ['all', 'in-progress', 'delivered', 'cancelled'];
const isFilter = (value: string | null): value is Filter =>
  value !== null && (FILTERS as readonly string[]).includes(value);

const tabCountsOf = (orders: readonly AccountOrder[]): OrderTabCounts => ({
  all: orders.length,
  'in-progress': orders.filter((o) => o.status === 'in-progress').length,
  delivered: orders.filter((o) => o.status === 'delivered').length,
  cancelled: orders.filter((o) => o.status === 'cancelled').length,
});

/** Orders: a filter and one card per order with each seller's part, View order and Buy again. */
export function AccountOrders() {
  const t = useTranslations('account');
  const locale = useLocale();
  const placedDay = useInstantDay();
  const { orders, source } = useAccount();
  // `?status=delivered` opens a tab (the account home's Buy again button); anything else is All.
  const asked = useSearchParams().get('status');
  const [filter, setFilter] = useState<Filter>(isFilter(asked) ? asked : 'all');
  const pending = usePendingOrders(source.live);
  // Future enhancement (docs/future-enhancements, orders-list-load-more): the list reads 100 orders,
  // the counts cover all of them; over 100 orders a Load more is needed.
  // Live, the API's counts cover every order; otherwise (sample data, a failed read) the orders in hand.
  const counts = source.live ? source.orderCounts : tabCountsOf(orders);
  const shown = orders.filter((o) => filter === 'all' || o.status === filter);
  return (
    <AccountFrame title={t('titles.orders')}>
      <ReviewsPrompt pending={pending} />
      <div className="ac-seg" role="group" aria-label={t('orders.filter')}>
        {FILTERS.map((f) => (
          <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)}>
            {t(`orders.${f}`)}
            {counts === undefined ? null : <span className="ac-seg-n num">{counts[f]}</span>}
          </button>
        ))}
      </div>
      {orders.length === 0 ? (
        <AccountEmpty icon="bag" title={t('no-orders')}>
          <p>{t('no-orders-body')}</p>
          <Link className="btn" href="/">
            {t('browse')}
          </Link>
        </AccountEmpty>
      ) : shown.length === 0 ? (
        <AccountEmpty icon="search" title={t('orders.none-here')}>
          <button className="btn ghost" type="button" onClick={() => setFilter('all')}>
            {t('orders.show-all')}
          </button>
        </AccountEmpty>
      ) : (
        <div className="ac-ords">
          {shown.map((order) => (
            <article
              className="ac-ord"
              key={order.id ?? order.reference}
              aria-label={ltr(order.reference, locale)}
            >
              <div className="ac-oh">
                <div>
                  <small>{t('overview.order')}</small>
                  <b>{ltr(order.reference, locale)}</b>
                </div>
                <div>
                  <small>{t('overview.placed')}</small>
                  <b>{placedDay(order.placedAt, order.placedOn)}</b>
                </div>
                <div>
                  <small>{t('overview.total')}</small>
                  <b className="num">{formatMoney(orderTotals(order).total, locale)}</b>
                </div>
                <OrderBadge
                  status={order.status}
                  pickup={order.parts.every((x) => x.deliveryMethod === 'pickup')}
                />
              </div>
              <div className="ac-ob">
                {order.parts.map((part) => (
                  <div className="ac-part" key={part.sellerId}>
                    <h3>
                      {part.sellerName}
                      <PartBadge status={part.status} pickup={part.deliveryMethod === 'pickup'} />
                    </h3>
                    <div className="ac-thumbs">
                      {part.lines.map((line) => (
                        <LineThumb
                          key={line.offerId}
                          imageUrl={line.imageUrl}
                          category={line.category}
                        />
                      ))}
                    </div>
                  </div>
                ))}
                <ReviewWaiting order={order} pending={pending} />
                <div className="ac-acts">
                  <Link
                    className="btn"
                    href={`/account/orders/${order.id ?? order.reference}`}
                    aria-label={t('orders.view-order', { reference: ltr(order.reference, locale) })}
                  >
                    {t('overview.view-order')}
                  </Link>
                  {order.status === 'cancelled' ? null : <BuyAgain order={order} ghost />}
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </AccountFrame>
  );
}

/**
 * The pending card of one order on the Orders list (reviews v2 phase 5b): a delivered part of it
 * still waits for the buyer's review. The link opens that part's one form; nothing while reviews
 * are off or nothing waits.
 */
function ReviewWaiting({
  order,
  pending,
}: {
  readonly order: AccountOrder;
  readonly pending: readonly PendingOrder[] | null;
}) {
  const t = useTranslations('reviews.pending');
  const waiting = (pending ?? []).filter((item) =>
    order.parts.some((part) => part.sellerOrderId?.toLowerCase() === item.sellerOrderId),
  );
  const first = waiting[0];
  if (first === undefined) return null;
  return (
    <div className="rv-pending">
      <span className="rv-pending-star" aria-hidden="true">
        ★
      </span>
      <span>{t('waiting')}</span>
      <Link
        className="btn ghost"
        href={reviewLinkOf({ sellerOrderId: first.sellerOrderId, productId: null, stars: null })}
      >
        {t('review')}
      </Link>
    </div>
  );
}

/**
 * Buy again: each line still sold is added to the cart with its quantity, at today's price and
 * within the line's limit. The button then says it is done.
 */
export function BuyAgain({
  order,
  ghost = false,
  label,
}: {
  readonly order: AccountOrder;
  readonly ghost?: boolean;
  /** The button's words before the press (default "Buy again"). */
  readonly label?: string;
}) {
  const t = useTranslations('account.orders');
  const { addMany, cartSource } = useStore();
  const [done, setDone] = useState(false);
  // aria-disabled, not disabled: the button keeps focus after the press.
  return (
    <>
      <button
        className={ghost ? 'btn ghost' : 'btn'}
        type="button"
        aria-disabled={done || undefined}
        onClick={() => {
          if (done) return;
          for (const part of order.parts)
            for (const line of part.lines) {
              const item = cartSource.items[line.offerId];
              // A real order's line is a sell unit: the cart takes it at today's price.
              const price = item?.price ?? (unitOf(line.offerId) ? line.unitPrice : null);
              if (price === null) continue;
              // One change per line: a live cart sends the line once, not once per unit.
              addMany(line.offerId, price, lineLimit(item?.lowStock), line.quantity);
            }
          setDone(true);
        }}
      >
        {done ? t('added') : (label ?? t('buy-again'))}
      </button>
      <span className="sr-only" role="status">
        {done ? t('added') : ''}
      </span>
    </>
  );
}
