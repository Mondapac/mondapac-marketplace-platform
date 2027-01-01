'use client';

import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { formatDeadline } from '../format/instant.ts';
import { formatMoney } from '../format/money.ts';
import { Icon } from '../icons/icon.tsx';
import { StoreStatus } from '../store-hours/store-hours-view.tsx';
import type { StoreHours } from '../store-hours/store-hours.ts';
import { useStoreHours } from '../store-hours/use-store-hours.ts';
import type { AccountOrder, OrderPart, PickupCode, UpcomingCashback } from '../storefront/types.ts';
import {
  AccountFrame,
  LineThumb,
  OrderBadge,
  PartBadge,
  useDay,
  useInstantDay,
} from './account-area.tsx';
import {
  cancellable,
  orderTotals,
  partCancellable,
  useAccount,
  withPartCancelled,
  type CancelPartOutcome,
  type RenewOutcome,
} from './account-state.tsx';
import { BuyAgain } from './orders.tsx';
import { isolate, ltr } from '../i18n/bidi.ts';
import { toCollect } from './live-orders.ts';
import { reviewLinkOf, type PendingOrder } from '../reviews/reviews-model.ts';
import { usePendingOrders } from '../reviews/use-reviews.ts';

/** The tracking link as it may be shown: an absolute https URL, else null (never rendered). */
export function safeTrackingHref(value: string | undefined): string | null {
  if (value === undefined || value.length > 500) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && url.username === '' && url.password === ''
      ? url.toString()
      : null;
  } catch {
    return null;
  }
}

/** The tracking link is useful while the part is confirmed or on its way, not once it is over. */
const TRACKABLE: ReadonlySet<OrderPart['status']> = new Set([
  'paid',
  'preparing',
  'confirmed',
  'out-for-delivery',
]);

/** The parts that are over without being delivered: no progress line, a plain sentence instead. */
type EndedStatus = 'cancelled' | 'rejected' | 'expired';
const ENDED: ReadonlySet<OrderPart['status']> = new Set<OrderPart['status']>([
  'cancelled',
  'rejected',
  'expired',
]);

const STEPS = ['placed', 'accepted', 'confirmed', 'out-for-delivery', 'delivered'] as const;
/** Handover in person has no courier leg: placed, accepted, ready, collected. */
const PICKUP_STEPS = ['placed', 'accepted', 'confirmed', 'collected'] as const;
const STEP_OF: Record<Exclude<OrderPart['status'], EndedStatus>, number> = {
  waiting: 0,
  paid: 0,
  'awaiting-acceptance': 0,
  preparing: 1,
  confirmed: 2,
  'out-for-delivery': 3,
  delivered: 4,
};

/**
 * Order details: each seller's part with its progress, lines, delivery fee and the buyer's note;
 * the summary with GST; where it went; Buy again, Get help and, until a seller confirms, Cancel.
 */
export function OrderDetails({
  reference,
  order: given,
  invoices = 0,
  upcomingCashback = [],
}: {
  /** The page's key: a sample order's reference, or a real order's id. */
  readonly reference: string;
  /** A real order the page read on the server; otherwise it is looked up in the account. */
  readonly order?: AccountOrder;
  /** How many invoices were issued for it: with one or more, a link opens them. */
  readonly invoices?: number;
  /** Cashback this order earned that is not in the wallet yet: one display line each. */
  readonly upcomingCashback?: readonly UpcomingCashback[];
}) {
  const t = useTranslations('account');
  const tc = useTranslations('checkout');
  const locale = useLocale();
  const day = useDay();
  const instantDay = useInstantDay();
  const { orders, cancelOrder, cancelPart, renewPickupCode, source, marketTimezone } = useAccount();
  const pending = usePendingOrders(source.live);
  const [asking, setAsking] = useState(false);
  // The parts this buyer cancelled on this page: the page's order was read on the server, so it
  // shows them as cancelled at once, before any reload.
  const [cancelledHere, setCancelledHere] = useState<readonly string[]>([]);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const wasAsking = useRef(false);
  // "Keep order" gives focus back to Cancel order.
  useLayoutEffect(() => {
    // After "Yes, cancel order" the button is gone: focus goes to the order's heading.
    if (wasAsking.current && !asking)
      (cancelButton.current ?? document.getElementById('order-title'))?.focus();
    wasAsking.current = asking;
  }, [asking]);
  const found = given ?? orders.find((o) => (o.id ?? o.reference) === reference);
  // Only for what is still to be collected: the buyer goes there in person.
  const hours = useStoreHours(
    (found?.parts ?? [])
      .filter((part) => part.pickupAddress !== undefined && toCollect(part))
      .map((part) => part.sellerId),
  );
  if (!found) return null;
  const order = cancelledHere.reduce((current, id) => withPartCancelled(current, id), found);
  const totals = orderTotals(order);
  const money = (m: Parameters<typeof formatMoney>[0]) => formatMoney(m, locale);
  const less = (m: Parameters<typeof formatMoney>[0]) => ltr(`−${money(m)}`, locale);
  const canCancel = cancellable(order);
  // Every part is collected from its seller: nothing is delivered, so no delivery address and no "Delivered".
  const allPickup = order.parts.every((x) => x.deliveryMethod === 'pickup');

  return (
    <AccountFrame title={t('titles.order')}>
      <Link className="back" href="/account/orders">
        <Icon name="chevl" />
        {t('order.back')}
      </Link>
      <section className="ac-card">
        <div className="ac-row">
          <div>
            <h2 id="order-title" tabIndex={-1}>
              {t('order.title', { reference: ltr(order.reference, locale) })}
            </h2>
            <small className="ac-sub">
              {t('order.placed', { date: instantDay(order.placedAt, order.placedOn) })}
            </small>
          </div>
          <OrderBadge status={order.status} pickup={allPickup} />
        </div>
        {order.parts.length > 1 ? (
          <p className="ac-note">
            <Icon name="info" />
            <span>
              {t('order.parts-note', {
                count: order.parts.length,
                kind: order.parts.every((x) => x.deliveryMethod === 'pickup')
                  ? 'pickup'
                  : order.parts.some((x) => x.deliveryMethod === 'pickup')
                    ? 'mixed'
                    : 'delivery',
              })}
            </span>
          </p>
        ) : null}
      </section>
      {order.parts.map((part, n) => (
        <section className="ac-card" key={part.sellerId} aria-labelledby={`part-${n}`}>
          <div className="ac-row">
            <h2 id={`part-${n}`}>{part.sellerName}</h2>
            <PartBadge status={part.status} pickup={part.deliveryMethod === 'pickup'} />
          </div>
          <small className="ac-sub">
            {t('order.part', { reference: ltr(part.reference, locale) })} ·{' '}
            {ENDED.has(part.status)
              ? t('order.cancelled-part')
              : part.deliveredOn
                ? t(
                    part.deliveryMethod === 'pickup' ? 'order.collected-on' : 'order.delivered-on',
                    { date: instantDay(part.deliveredAt, part.deliveredOn, false) },
                  )
                : tc('method-label', { method: part.deliveryMethod })}
          </small>
          {ENDED.has(part.status) ? (
            <p className="ac-note" role="status">
              <Icon name="info" />
              <span>
                {t(`order.ended.${endedKey(part, order.paid !== undefined)}`, {
                  seller: part.sellerName,
                })}
              </span>
            </p>
          ) : (
            <Progress
              status={part.status as Exclude<OrderPart['status'], EndedStatus>}
              pickup={part.deliveryMethod === 'pickup'}
            />
          )}
          {part.status === 'awaiting-acceptance' ? (
            <p className="ac-note">
              <Icon name="info" />
              <span>{t('order.awaiting-note', { seller: part.sellerName })}</span>
            </p>
          ) : null}
          {partCancellable(part) ? (
            <CancelPart
              order={order}
              part={part}
              onCancel={async () => {
                const outcome = await cancelPart(order, part);
                if (outcome.ok && part.sellerOrderId !== undefined) {
                  setCancelledHere((now) => [...now, part.sellerOrderId as string]);
                  // The dialog is gone: focus goes to the order's heading, so the place is kept.
                  document.getElementById('order-title')?.focus();
                }
                return outcome;
              }}
            />
          ) : null}
          {!TRACKABLE.has(part.status) || safeTrackingHref(part.trackingUrl) === null ? null : (
            <p className="ac-track">
              <a
                className="btn ghost"
                href={safeTrackingHref(part.trackingUrl) ?? undefined}
                target="_blank"
                rel="noopener noreferrer"
              >
                <Icon name="truck" />
                {t('order.track')}
                <Icon name="external" />
                <span className="sr-only"> {t('order.track-new-tab')}</span>
              </a>
            </p>
          )}
          {part.delay === undefined ? null : (
            <p className="ac-note" role="status">
              <Icon name="clock" />
              <span>
                {t('order.late', {
                  when: isolate(
                    formatDeadline(part.delay.expectedAt, locale, part.delay.zone),
                    locale,
                  ),
                })}
              </span>
            </p>
          )}
          {part.collectBy === undefined || marketTimezone === null ? null : (
            <p className="ac-note">
              <Icon name="clock" />
              <span>
                {t('order.collect-by', {
                  when: isolate(formatDeadline(part.collectBy, locale, marketTimezone), locale),
                })}
              </span>
            </p>
          )}
          {part.pickup ? (
            <PickupCodeCard
              pickup={part.pickup}
              sellerName={part.sellerName}
              onRenew={() => renewPickupCode(order, part.sellerId)}
            />
          ) : null}
          {part.pickupAddress !== undefined && toCollect(part) ? (
            <PickupAddressCard
              lines={part.pickupAddress}
              sellerName={part.sellerName}
              ready={part.status === 'confirmed'}
              hours={hours[part.sellerId.toLowerCase()]}
            />
          ) : null}
          <div>
            {part.lines.map((line) => (
              <div className="ac-li" key={line.offerId}>
                <LineThumb imageUrl={line.imageUrl} category={line.category} />
                <div>
                  <b>{line.name}</b>
                  <small className="num">
                    {t('order.line', { quantity: line.quantity, price: money(line.unitPrice) })}
                  </small>
                </div>
                <b className="num">
                  {money({
                    amount: line.unitPrice.amount * line.quantity,
                    currency: line.unitPrice.currency,
                  })}
                </b>
              </div>
            ))}
          </div>
          <PartReviewCard part={part} pending={pending} />
          {part.note ? (
            <p className="ac-note">
              <Icon name="note" />
              <span>
                <b>{t('order.your-note')}</b> {part.note}
              </span>
            </p>
          ) : null}
          <dl className="ac-dl">
            <div>
              <dt>{t('order.seller-delivery')}</dt>
              <dd className="num">{money(part.deliveryFee)}</dd>
            </div>
            {part.deliveryDiscount ? (
              <div>
                <dt>{t('order.delivery-discount')}</dt>
                <dd className="num">{less(part.deliveryDiscount)}</dd>
              </div>
            ) : null}
          </dl>
        </section>
      ))}
      <section className="ac-card" aria-labelledby="order-summary">
        <h2 id="order-summary">{t('order.summary')}</h2>
        <dl className="ac-dl">
          <div>
            <dt>{t('order.items', { count: totals.count })}</dt>
            <dd className="num">{money(totals.items)}</dd>
          </div>
          {totals.discount.amount > 0 ? (
            <div>
              <dt>{t('order.discount')}</dt>
              <dd className="num">{less(totals.discount)}</dd>
            </div>
          ) : null}
          <div>
            <dt>{t('order.delivery')}</dt>
            <dd className="num">{money(totals.delivery)}</dd>
          </div>
          {totals.deliveryDiscount.amount > 0 ? (
            <div>
              <dt>{t('order.delivery-discount')}</dt>
              <dd className="num">{less(totals.deliveryDiscount)}</dd>
            </div>
          ) : null}
          <div className="tot">
            <dt>{t('order.total')}</dt>
            <dd className="num">{money(totals.total)}</dd>
          </div>
          {order.paid === undefined ? null : (
            <>
              <div>
                <dt>{t('order.paid-credit')}</dt>
                <dd className="num">{money(order.paid.credit)}</dd>
              </div>
              {order.paid.card.amount > 0 ? (
                <div>
                  <dt>{t('order.paid-card')}</dt>
                  <dd className="num">{money(order.paid.card)}</dd>
                </div>
              ) : null}
            </>
          )}
        </dl>
        {order.taxKnown === false ? null : (
          <small className="ac-sub">{t('order.gst', { amount: money(order.includedTax) })}</small>
        )}
        {upcomingCashback.map((cashback, i) => (
          <p className="ac-note" key={i}>
            <Icon name="info" />
            <span>
              {cashback.creditOn === null
                ? t('order.cashback-soon', { amount: money(cashback.amount) })
                : t('order.cashback-on', {
                    amount: money(cashback.amount),
                    date: day(cashback.creditOn),
                  })}
            </span>
          </p>
        ))}
        {/* A sample order is cancelled only before a seller confirms it; a real one may have been paid. */}
        {order.status === 'cancelled' && order.id === undefined ? (
          <p className="ac-note">
            <Icon name="info" />
            <span>{t('order.not-charged')}</span>
          </p>
        ) : null}
      </section>
      {order.deliveredTo === '' || allPickup ? null : (
        <section className="ac-card" aria-labelledby="order-address">
          <h2 id="order-address">{t('order.delivered-to')}</h2>
          <p>{order.deliveredTo}</p>
        </section>
      )}
      <div className="ac-acts">
        {order.status === 'cancelled' ? null : <BuyAgain order={order} />}
        {invoices > 0 && order.id !== undefined ? (
          <Link className="btn ghost" href={`/account/orders/${order.id}/invoice`}>
            {t('order.invoice', { count: invoices })}
          </Link>
        ) : null}
        <Link className="btn ghost" href={`/help?order=${encodeURIComponent(order.reference)}`}>
          {t('order.get-help')}
        </Link>
        {canCancel && !asking ? (
          <button
            ref={cancelButton}
            className="btn ghost ac-danger"
            type="button"
            onClick={() => setAsking(true)}
          >
            {t('order.cancel')}
          </button>
        ) : null}
      </div>
      {canCancel && asking ? (
        <div
          className="ac-confirm"
          role="alertdialog"
          aria-labelledby="cancel-title"
          aria-describedby="cancel-body"
        >
          <b id="cancel-title">
            {t('order.cancel-title', { reference: ltr(order.reference, locale) })}
          </b>
          <span id="cancel-body">{t('order.cancel-body')}</span>
          <div className="ac-acts">
            <button
              className="btn ghost ac-danger"
              type="button"
              onClick={() => {
                cancelOrder(order);
                setAsking(false);
              }}
            >
              {t('order.cancel-yes')}
            </button>
            <button className="btn" type="button" autoFocus onClick={() => setAsking(false)}>
              {t('order.cancel-no')}
            </button>
          </div>
        </div>
      ) : null}
      {order.status === 'in-progress' && !canCancel && !order.parts.some(partCancellable) ? (
        <p className="ac-note">
          <Icon name="info" />
          <span>{t('order.cancel-late')}</span>
        </p>
      ) : null}
    </AccountFrame>
  );
}

/**
 * "Cancel this part": free until the seller marks it ready, with a full refund. Asks first (a
 * confirmation that takes the focus), says why when the answer is no, and never claims the part is
 * cancelled before the API said so.
 */
function CancelPart({
  order,
  part,
  onCancel,
}: {
  readonly order: AccountOrder;
  readonly part: OrderPart;
  readonly onCancel: () => Promise<CancelPartOutcome>;
}) {
  const t = useTranslations('account.order');
  const locale = useLocale();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<Exclude<CancelPartOutcome, { ok: true }>['reason'] | null>(
    null,
  );
  const button = useRef<HTMLButtonElement>(null);
  if (asking) {
    return (
      <div
        className="ac-confirm"
        role="alertdialog"
        aria-labelledby={`cancel-part-title-${part.reference}`}
        aria-describedby={`cancel-part-body-${part.reference}`}
      >
        <b id={`cancel-part-title-${part.reference}`}>
          {t('cancel-part-title', { reference: ltr(part.reference, locale) })}
        </b>
        <span id={`cancel-part-body-${part.reference}`}>
          {t(order.paid === undefined ? 'cancel-part-body' : 'cancel-part-body-credit', {
            seller: part.sellerName,
            count: order.parts.length,
          })}
        </span>
        <div className="ac-acts">
          <button
            className="btn ghost ac-danger"
            type="button"
            aria-disabled={busy}
            aria-busy={busy}
            onClick={() => {
              if (busy) return;
              setBusy(true);
              setProblem(null);
              void onCancel()
                .then((outcome) => {
                  if (!outcome.ok) setProblem(outcome.reason);
                })
                .catch(() => setProblem('failed'))
                .finally(() => {
                  setBusy(false);
                  setAsking(false);
                });
            }}
          >
            {t('cancel-part-yes')}
          </button>
          <button className="btn" type="button" autoFocus onClick={() => setAsking(false)}>
            {t('cancel-part-no')}
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="ac-acts">
      <button
        ref={button}
        className="btn ghost ac-danger"
        type="button"
        onClick={() => {
          setProblem(null);
          setAsking(true);
        }}
      >
        {t('cancel-part')}
      </button>
      <small className="ac-sub" role="status" aria-live="polite">
        {problem === null ? t('cancel-part-note') : t(`cancel-part-problem.${problem}`)}
      </small>
    </div>
  );
}

/** The sentence for a part that is over: who ended it (the buyer, an admin, the seller or the clock). */
function endedKey(part: OrderPart, credit: boolean): string {
  if (part.status === 'rejected') return 'rejected';
  if (part.status === 'expired') {
    return part.cancelKind === 'not-ready' || part.cancelKind === 'uncollected'
      ? part.cancelKind
      : 'expired';
  }
  const key = part.cancelKind === 'customer' ? 'customer' : 'cancelled';
  // Their sentences name the card; with store credit the money goes back to both.
  return credit ? `${key}-credit` : key;
}

/**
 * Where a part that is not over stands: the index of its current step (from 0) and how many steps
 * its kind of handover has (five for delivery, four for pickup). The order page's step line and
 * the account home's progress bar both count with it.
 */
export function partStep(
  status: Exclude<OrderPart['status'], EndedStatus>,
  pickup: boolean,
): { readonly at: number; readonly total: number } {
  // A pickup part never goes out for delivery: should the API say so, it is still just ready.
  const at = pickup
    ? Math.min(status === 'delivered' ? 3 : status === 'out-for-delivery' ? 2 : STEP_OF[status], 3)
    : STEP_OF[status];
  return { at, total: pickup ? PICKUP_STEPS.length : STEPS.length };
}

/** The delivery steps of a seller's part (three for pickup), done up to the current one. */
function Progress({
  status,
  pickup,
}: {
  readonly status: Exclude<OrderPart['status'], EndedStatus>;
  readonly pickup: boolean;
}) {
  const t = useTranslations('account.order');
  const steps: readonly string[] = pickup ? PICKUP_STEPS : STEPS;
  const { at } = partStep(status, pickup);
  return (
    <ol className="ac-tl" aria-label={t('progress')}>
      {steps.map((step, k) => (
        <li
          key={step}
          className={k <= at ? 'on' : undefined}
          aria-current={k === at ? 'step' : undefined}
        >
          <i>{k <= at ? <Icon name="check" /> : null}</i>
          {t(`steps.${step}`)}
        </li>
      ))}
    </ol>
  );
}

/**
 * The code the buyer shows the seller at the handover, in four boxes. Digits always read left to
 * right, whatever the page direction. Only this page shows it; it is not sent by email. Live, it
 * is the code the API answered to the order's own buyer (BUG-050); "Get a new code" shows the code
 * the API answered for the renewal, and a new page load shows the code an admin issued.
 */
function PickupCodeCard({
  pickup: given,
  sellerName,
  onRenew,
}: {
  readonly pickup: PickupCode;
  readonly sellerName: string;
  readonly onRenew: () => Promise<RenewOutcome>;
}) {
  const t = useTranslations('account.order.pickup');
  const heading = useId();
  const [renewed, setRenewed] = useState<PickupCode | null>(null);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<'renewed' | 'renew-gone' | 'renew-failed' | null>(null);
  // A new code from the server (a new page load) replaces the one this card renewed. The page
  // re-reads the order on a page change, which hands this card a new object with the same code
  // (or the code this card just renewed): that is not a new code, so the renewal and its message
  // stay. The comparison is by value, never by object identity.
  const [seen, setSeen] = useState(given);
  if (seen !== given) {
    setSeen(given);
    const same =
      seen.code === given.code &&
      seen.attemptsLeft === given.attemptsLeft &&
      seen.locked === given.locked;
    const ownRenewal = renewed !== null && renewed.code === given.code;
    if (!same && !ownRenewal) {
      setRenewed(null);
      setSaid(null);
    }
  }
  const pickup = renewed ?? given;
  // The part has no code any more (collected, cancelled or no longer ready): the old code is not
  // shown, so the buyer never shows the seller a code that stopped working.
  if (said === 'renew-gone') {
    return (
      <div className="ac-pickup" role="group" aria-labelledby={heading}>
        <h3 id={heading}>{t('title', { seller: sellerName })}</h3>
        <p className="ac-sub" role="status" aria-live="polite">
          {t('renew-gone')}
        </p>
      </div>
    );
  }
  return (
    <div className="ac-pickup" role="group" aria-labelledby={heading}>
      <h3 id={heading}>{t('title', { seller: sellerName })}</h3>
      <p className="ac-pickup-hint">{t('hint')}</p>
      <div
        className="ac-pickup-code"
        dir="ltr"
        role="img"
        aria-label={pickup.code.split('').join(' ')}
      >
        {pickup.code.split('').map((digit, k) => (
          <span key={k} className="num" aria-hidden="true">
            {digit}
          </span>
        ))}
      </div>
      {pickup.locked ? (
        <p className="ac-note ac-warn">
          <Icon name="info" />
          <span>{t('locked')}</span>
        </p>
      ) : pickup.attemptsLeft < 5 ? (
        <small className="ac-sub">{t('tries', { count: pickup.attemptsLeft })}</small>
      ) : null}
      <button
        className={pickup.locked ? 'btn' : 'btn ghost'}
        type="button"
        aria-disabled={busy}
        aria-busy={busy}
        onClick={() => {
          if (busy) return;
          setBusy(true);
          setSaid(null);
          void onRenew()
            .then((outcome) => {
              if (outcome.ok) setRenewed(outcome.pickup);
              setSaid(
                outcome.ok ? 'renewed' : outcome.reason === 'gone' ? 'renew-gone' : 'renew-failed',
              );
            })
            .catch(() => setSaid('renew-failed'))
            .finally(() => setBusy(false));
        }}
      >
        {t('renew')}
      </button>
      <small className="ac-sub">{t('renew-note')}</small>
      <p className="ac-sub" role="status" aria-live="polite">
        {said === null ? '' : t(said)}
      </p>
    </div>
  );
}

/** Directions to an address in the buyer's own maps app; opened only when the buyer presses it. */
export const directionsHref = (lines: readonly string[]): string =>
  `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(lines.join(', '))}`;

/**
 * Where the buyer collects the part, from payment until it is collected (seller panel upgrade
 * 0.2). Before the seller says ready it also asks the buyer to wait, so nobody goes too early.
 */
function PickupAddressCard({
  lines,
  sellerName,
  ready,
  hours,
}: {
  readonly lines: readonly string[] | null;
  readonly sellerName: string;
  readonly ready: boolean;
  /** When the store is open, so the buyer does not come to a closed door. */
  readonly hours: StoreHours | undefined;
}) {
  const t = useTranslations('account.order.pickup-address');
  const heading = useId();
  return (
    <div className="ac-pickup" role="group" aria-labelledby={heading}>
      <h3 id={heading}>{t('title', { seller: sellerName })}</h3>
      {lines === null ? (
        <p className="ac-pickup-hint">{t('unavailable')}</p>
      ) : (
        <address className="ac-pickup-address" translate="no">
          {lines.map((line, k) => (
            <bdi key={k}>{line}</bdi>
          ))}
        </address>
      )}
      <StoreStatus hours={hours} message away />
      {ready ? null : <p className="ac-pickup-hint">{t('wait')}</p>}
      {lines === null ? null : (
        <a
          className="btn ghost"
          href={directionsHref(lines)}
          target="_blank"
          rel="noopener noreferrer"
        >
          {t('directions')}
          <Icon name="external" />
          <span className="sr-only"> {t('directions-new-tab')}</span>
        </a>
      )}
    </div>
  );
}

/**
 * "How was it?" under a delivered part that still waits for the buyer's review (reviews v2 phase
 * 5b): one-tap stars for each product still open, which open the part's one form with those stars
 * filled in (nothing is sent from here), and a link to the whole form.
 */
function PartReviewCard({
  part,
  pending,
}: {
  readonly part: OrderPart;
  readonly pending: readonly PendingOrder[] | null;
}) {
  const t = useTranslations('reviews.pending');
  const waiting = (pending ?? []).find(
    (item) => item.sellerOrderId === part.sellerOrderId?.toLowerCase(),
  );
  if (waiting === undefined) return null;
  // Each product is listed under its latest purchase, which is this part: its offer is a line here.
  const nameOf = (offerId: string): string | null =>
    part.lines.find((line) => line.offerId.split(':')[0]?.toLowerCase() === offerId)?.name ?? null;
  const headingId = `rv-pending-${waiting.sellerOrderId}`;
  return (
    <section className="rv-pending-card" aria-labelledby={headingId}>
      <h3 id={headingId}>{t('title')}</h3>
      <ul>
        {waiting.products.map((product) => {
          const name = nameOf(product.offerId);
          if (name === null) return null;
          return (
            <li key={product.productId}>
              <span>{name}</span>
              <span className="rv-tap" role="group" aria-label={t('tap', { name })}>
                {[1, 2, 3, 4, 5].map((stars) => (
                  <Link
                    key={stars}
                    href={reviewLinkOf({
                      sellerOrderId: waiting.sellerOrderId,
                      productId: product.productId,
                      stars,
                    })}
                    aria-label={t('tap-stars', { stars, name })}
                  >
                    <span aria-hidden="true">★</span>
                  </Link>
                ))}
              </span>
            </li>
          );
        })}
      </ul>
      <Link
        className="btn ghost"
        href={reviewLinkOf({ sellerOrderId: waiting.sellerOrderId, productId: null, stars: null })}
      >
        {waiting.products.length === 0 ? t('rate-seller') : t('review')}
      </Link>
    </section>
  );
}
