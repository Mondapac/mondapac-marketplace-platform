'use client';

import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { formatMoney } from '../format/money.ts';
import { Icon } from '../icons/icon.tsx';
import { isolate, ltr } from '../i18n/bidi.ts';
import type { AccountOrder, Money, OrderPart } from '../storefront/types.ts';
import { LineThumb, useInstantDay } from './account-area.tsx';
import { useAccount } from './account-state.tsx';
import { partStep } from './order-details.tsx';
import { BuyAgain } from './orders.tsx';
import { Shelf } from './shelf.tsx';

/** How long a delivered part stays in the row (days). */
export const RECENT_DAYS = 14;
/** The most cards the row shows; See all orders opens the rest. */
export const MOST_CARDS = 10;
/** The most product pictures a card shows; more lines add a "+N". */
const MOST_THUMBS = 3;

/** The part states the row counts as on their way (the quick button's badge counts them too). */
export const GOING: ReadonlySet<OrderPart['status']> = new Set<OrderPart['status']>([
  'waiting',
  'paid',
  'awaiting-acceptance',
  'preparing',
  'confirmed',
  'out-for-delivery',
]);

/** One card of the row: a seller's part and the order it belongs to (its page, its position). */
export interface RecentPart {
  readonly order: AccountOrder;
  readonly part: OrderPart;
  /** The part's position in its order (from 0), for the order page's `#part-N` heading. */
  readonly index: number;
}

const DAY_MS = 86_400_000;

/** The instant a delivered part was handed over (else the day), in ms; null when it says neither. */
function deliveredMs(part: OrderPart): number | null {
  const value = part.deliveredAt ?? part.deliveredOn;
  if (value === undefined) return null;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : ms;
}

/**
 * The parts the "Your orders" row shows: every part still on its way, newest order first, then the
 * parts delivered or collected in the last 14 days, most recent first. Cancelled, rejected and
 * expired parts are left out (the Orders page has them). At most ten.
 */
export function recentParts(orders: readonly AccountOrder[], now: number): readonly RecentPart[] {
  const going: RecentPart[] = [];
  const done: { readonly card: RecentPart; readonly at: number }[] = [];
  for (const order of orders) {
    order.parts.forEach((part, index) => {
      if (GOING.has(part.status)) going.push({ order, part, index });
      else if (part.status === 'delivered') {
        const at = deliveredMs(part);
        if (at !== null && now - at <= RECENT_DAYS * DAY_MS)
          done.push({ card: { order, part, index }, at });
      }
    });
  }
  done.sort((a, b) => b.at - a.at);
  return [...going, ...done.map((d) => d.card)].slice(0, MOST_CARDS);
}

/** What the part cost the buyer: its items and delivery, less what promotions took off. */
export function partTotal(part: OrderPart): Money {
  let amount = part.deliveryFee.amount;
  amount -= part.discount?.amount ?? 0;
  amount -= part.deliveryDiscount?.amount ?? 0;
  for (const line of part.lines) amount += line.unitPrice.amount * line.quantity;
  return { amount, currency: part.deliveryFee.currency };
}

/**
 * "Your orders" on the account home: one card per recent part, sideways (see `recentParts`).
 * A card has the products' pictures, one status line, a progress bar only while the part is on its
 * way, the seller, item count and total, and one action: Show pickup code (a ready pickup part with
 * a code), Track order (others on their way) or Buy it again (delivered). A buyer with no order
 * gets a Start shopping card; one whose orders are all older or ended gets the row's See all link
 * and a short line.
 */
export function YouOrders() {
  const t = useTranslations('account.you');
  const { orders } = useAccount();
  const cards = recentParts(orders, Date.now());
  if (orders.length === 0)
    return (
      <section className="you-start" aria-labelledby="you-start">
        <span className="you-ring" aria-hidden="true">
          <Icon name="bag" />
        </span>
        <div>
          <h2 id="you-start">{t('start.title')}</h2>
          <p>{t('start.body')}</p>
        </div>
        <Link className="btn" href="/">
          {t('start.action')}
        </Link>
      </section>
    );
  return (
    <Shelf
      id="you-orders"
      title={t('orders.title')}
      seeAll={{ href: '/account/orders', label: t('orders.all') }}
    >
      {cards.length === 0 ? (
        <li className="you-none">{t('orders.none-recent')}</li>
      ) : (
        cards.map((card) => (
          <PartCard
            key={`${card.order.id ?? card.order.reference}:${card.part.reference}`}
            {...card}
          />
        ))
      )}
    </Shelf>
  );
}

function PartCard({ order, part, index }: RecentPart) {
  const t = useTranslations('account.you.orders');
  const locale = useLocale();
  const day = useInstantDay();
  const pickup = part.deliveryMethod === 'pickup';
  const href = `/account/orders/${order.id ?? order.reference}`;
  const going = GOING.has(part.status);
  const count = part.lines.reduce((n, line) => n + line.quantity, 0);
  const extra = part.lines.length - MOST_THUMBS;
  const titleId = `you-o-${order.id ?? order.reference}-${index}`;
  // The order page shows a part's pickup code whenever the API gave one; the card says it too
  // while the part is ready, unless five wrong tries locked it (the order page renews it).
  const code =
    part.status === 'confirmed' && part.pickup && !part.pickup.locked ? part.pickup.code : null;

  let status: string;
  if (part.status === 'delivered') {
    const when = part.deliveredOn ? day(part.deliveredAt, part.deliveredOn, false) : null;
    status =
      when === null
        ? t(pickup ? 'collected' : 'delivered')
        : t(pickup ? 'collected-on' : 'delivered-on', { day: when });
  } else if (code !== null) status = t('ready-code', { code: ltr(code, locale) });
  else if (part.status === 'confirmed') status = t(pickup ? 'ready-collect' : 'ready-send');
  else if (part.status === 'out-for-delivery') status = t(pickup ? 'ready-collect' : 'on-the-way');
  else if (part.status === 'preparing') status = t('preparing');
  else status = t('waiting');

  const step =
    going && part.status !== 'delivered'
      ? partStep(part.status as Parameters<typeof partStep>[0], pickup)
      : null;

  return (
    <li className="you-card you-oc">
      <article aria-labelledby={titleId}>
        <div className="you-thumbs">
          {part.lines.slice(0, MOST_THUMBS).map((line, k) => (
            <LineThumb
              key={`${line.offerId}-${k}`}
              imageUrl={line.imageUrl}
              category={line.category}
            />
          ))}
          {extra > 0 ? (
            <span className="you-more" aria-hidden="true">
              {`+${extra}`}
            </span>
          ) : null}
        </div>
        <h3 id={titleId} className={going ? 'go' : 'ok'}>
          {status}
        </h3>
        {step === null ? null : (
          <div className="you-bar">
            <span
              aria-hidden="true"
              style={{ inlineSize: `${Math.round(((step.at + 1) / step.total) * 100)}%` }}
            />
            <span className="sr-only">{t('step', { at: step.at + 1, total: step.total })}</span>
          </div>
        )}
        <p className="you-meta">
          {/* The item count and the total stay on one line, so a narrow card never leaves the
              price alone on a line (Reza, PR 1 review). */}
          {t.rich('meta', {
            seller: isolate(part.sellerName, locale),
            count,
            total: formatMoney(partTotal(part), locale),
            keep: (chunks) => <span className="you-keep">{chunks}</span>,
          })}
        </p>
        <div className="you-act">
          {part.status === 'delivered' ? (
            <BuyAgain order={{ ...order, parts: [part] }} ghost label={t('buy-again')} />
          ) : (
            <Link className="btn small" href={`${href}#part-${index}`}>
              {code !== null ? t('show-code') : t('track')}
              <span className="sr-only">{` ${ltr(order.reference, locale)}`}</span>
            </Link>
          )}
        </div>
      </article>
    </li>
  );
}
