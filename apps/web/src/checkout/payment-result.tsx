'use client';

import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  readOrderOutcome,
  readOrderReferences,
  type ApiResult,
  type OrderOutcome,
  type OrderReferences,
} from '../account/customer-api.ts';
import { ItemThumb, SummaryTotals } from '../cart/cart-parts.tsx';
import { isCouponReference } from '../cart/discount-code.ts';
import { formatMoney } from '../format/money.ts';
import { Icon } from '../icons/icon.tsx';
import { useStore } from '../shell/store-context.tsx';
import { readKeptOrder } from '../shell/tab-state.ts';
import { CheckoutProgress } from './progress.tsx';
import { ltr } from '../i18n/bidi.ts';

/** A page heading that takes the focus when the page opens (after the redirect back). */
function PageTitle({
  className,
  children,
}: {
  readonly className?: string;
  readonly children: string;
}) {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return (
    <h1 ref={ref} className={className} tabIndex={-1}>
      {children}
    </h1>
  );
}

// The pages after Pay: "Payment not completed" (a bank check that failed on the full-page return,
// and the preview's /checkout/not-completed), the confirmation of Pay on this page, and the return
// from a bank check done as a full-page redirect (/checkout/success), where the order is known only
// by its id.

export function PaymentNotCompleted() {
  const t = useTranslations('checkout');
  const { customer, live, refreshCart, cartNotOrdered } = useStore();
  // Back from the bank check: the cart is the API's again (the order was not paid).
  useEffect(() => {
    cartNotOrdered();
    if (live) void refreshCart();
  }, [live, refreshCart, cartNotOrdered]);
  return (
    <div className="cwrap">
      <CheckoutProgress current="pay" signedIn={customer !== null} />
      <div className="done">
        <div className="cnote" role="alert">
          <Icon name="info" />
          <p>{t.rich('not-paid', { b: (chunks) => <b>{chunks}</b> })}</p>
        </div>
        <PageTitle className="dtitle">{t('try-again')}</PageTitle>
        <p className="legal">{t('not-paid-body')}</p>
        <div className="dact">
          <Link className="btn" href="/checkout">
            {t('try-again')}
          </Link>
          <Link className="btn ghost" href="/cart">
            {t('back-to-cart')}
          </Link>
        </div>
      </div>
    </div>
  );
}

/**
 * How long the confirmation page waits before each read of a live order (BUG-044): quickly at
 * first (Stripe's signed event usually comes within seconds), then less often, about a minute in
 * all. After the last one the page keeps saying the payment is being confirmed.
 */
export const OUTCOME_READ_DELAYS_MS: readonly number[] = [
  1000, 2000, 3000, 4000, 5000, 5000, 10_000, 10_000, 15_000,
];

/** The longest the return page waits for the cart, whose lines it keeps with the order. */
const CART_READ_WAIT_MS = 5000;

/** The same for an order read by its id alone: the page has nothing to show before the first answer. */
const KEPT_READ_DELAYS_MS: readonly number[] = [0, ...OUTCOME_READ_DELAYS_MS];

/** What the confirmation page knows of the payment: `slow` once it stopped reading. */
export type ConfirmationState = 'confirming' | 'slow' | 'confirmed' | 'not-paid';

/**
 * Reads a live order until its payment is settled (BUG-044). The card holding the money is not
 * the order being paid: only Stripe's signed event confirms it, so until the API says
 * `confirmed` the page never says "paid". Without an order id (sample data) it is `confirmed`.
 */
export function useConfirmationState(
  orderId: string | null,
  read: (orderId: string) => Promise<ApiResult<OrderOutcome>> = readOrderOutcome,
  delays: readonly number[] = OUTCOME_READ_DELAYS_MS,
): { readonly state: ConfirmationState; readonly checkAgain: () => void } {
  const [state, setState] = useState<ConfirmationState>(
    orderId === null ? 'confirmed' : 'confirming',
  );
  // Check again (after the reads stopped) starts them over.
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (orderId === null) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const next = (attempt: number) => {
      const delay = delays[attempt];
      if (delay === undefined) {
        setState('slow');
        return;
      }
      timer = setTimeout(() => {
        void read(orderId).then((answer) => {
          if (stopped) return;
          if (answer.kind === 'ok' && answer.value === 'confirmed') setState('confirmed');
          else if (answer.kind === 'ok' && answer.value === 'not-paid') setState('not-paid');
          // Signed out: nothing more can be read; the orders page says the rest.
          else if (answer.kind === 'signed-out') setState('slow');
          // Still waiting for the event, or a read that failed: never a "not paid".
          else next(attempt + 1);
        });
      }, delay);
    };
    next(0);
    return () => {
      stopped = true;
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [orderId, read, delays, round]);
  const checkAgain = useCallback(() => {
    setState('confirming');
    setRound((n) => n + 1);
  }, []);
  return { state, checkAgain };
}

/** How long the page waits before each further read of the references (BUG-F13), in all about a minute. */
export const REFERENCE_READ_DELAYS_MS: readonly number[] = [
  1000, 2000, 3000, 5000, 5000, 10_000, 10_000, 15_000,
];

/**
 * The order's references when the page did not get them at Pay (BUG-F13: the read right after Pay
 * failed or came too early, so the page said "Your order" with no number). Read at once, again
 * each time the payment state changes, and, while none was read, after each of `delays`: a read
 * that failed or was throttled while the payment event was late is never the last word. Null
 * while unknown.
 */
export function useLateReferences(
  known: string | null,
  orderId: string | null,
  state: ConfirmationState,
  read: (orderId: string) => Promise<ApiResult<OrderReferences>> = readOrderReferences,
  delays: readonly number[] = REFERENCE_READ_DELAYS_MS,
): OrderReferences | null {
  const [late, setLate] = useState<OrderReferences | null>(null);
  const has = late !== null;
  useEffect(() => {
    if (known !== null || orderId === null || has || state === 'not-paid') return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const attempt = (n: number) => {
      void read(orderId)
        .then((answer) => (answer.kind === 'ok' ? answer.value : null))
        .catch((): null => null)
        .then((value) => {
          if (stopped) return;
          if (value !== null) {
            setLate(value);
            return;
          }
          const delay = delays[n];
          if (delay !== undefined) timer = setTimeout(() => attempt(n + 1), delay);
        });
    };
    attempt(0);
    return () => {
      stopped = true;
      if (timer !== undefined) clearTimeout(timer);
    };
  }, [known, orderId, state, has, read, delays]);
  return late;
}

export function Confirmation() {
  const { placedOrder: order, customer, tabRead, sessionReady } = useStore();
  // Read once: an order that was not paid is forgotten by the page that says so.
  const [keptId, setKeptId] = useState<string | null>();
  useEffect(() => {
    if (tabRead) setKeptId(readKeptOrder()?.orderId ?? null);
  }, [tabRead]);
  if (!customer) return sessionReady ? <NoOrder /> : null;
  // Back from the shop, or a reload: this document only knows the id of the order it placed.
  if (!order) {
    if (keptId === undefined) return null;
    if (keptId === null) return <NoOrder />;
    return <KeptConfirmation orderId={keptId} firstName={customer.firstName} />;
  }
  return <PlacedConfirmation order={order} firstName={customer.firstName} email={customer.email} />;
}

/** The confirmation of an order this tab placed, read again by its id (nothing else is kept). */
function KeptConfirmation({
  orderId,
  firstName,
}: {
  readonly orderId: string;
  readonly firstName: string;
}) {
  const t = useTranslations('checkout');
  // Nothing is said of the payment before the API answered once.
  const [asked, setAsked] = useState(false);
  const read = useCallback(async (id: string) => {
    const answer = await readOrderOutcome(id);
    setAsked(true);
    return answer;
  }, []);
  const { state, checkAgain } = useConfirmationState(orderId, read, KEPT_READ_DELAYS_MS);
  const late = useLateReferences(null, orderId, state);
  if (state === 'not-paid') return <PaymentNotCompleted />;
  if (!asked) return null;
  const confirmed = state === 'confirmed';
  return (
    <OrderReturned
      title={
        confirmed ? t('thanks', { name: firstName }) : t('confirming-title', { name: firstName })
      }
      reference={late?.reference ?? null}
      signedIn
      state={confirmed ? 'confirmed' : 'confirming'}
      {...(state === 'slow' ? { onCheckAgain: checkAgain } : {})}
    />
  );
}

function NoOrder() {
  const t = useTranslations('checkout');
  return (
    <div className="cwrap">
      <div className="done">
        <PageTitle className="dtitle">{t('title')}</PageTitle>
        <p>{t('no-order')}</p>
        <div className="dact">
          <Link className="btn" href="/">
            {t('continue-shopping')}
          </Link>
        </div>
      </div>
    </div>
  );
}

/** A part's reference: the API's; only sample data (no parts read) numbers them here; '' when unknown. */
function partReferenceOf(
  order: { readonly reference: string | null; readonly parts: Readonly<Record<string, string>> },
  sellerId: string,
  n: number,
): string {
  return order.parts[sellerId] ?? (order.reference === null ? '' : `${order.reference}-${n + 1}`);
}

function PlacedConfirmation({
  order,
  firstName,
  email,
}: {
  readonly order: NonNullable<ReturnType<typeof useStore>['placedOrder']>;
  readonly firstName: string;
  readonly email: string;
}) {
  const t = useTranslations('checkout');
  const locale = useLocale();
  const { state, checkAgain } = useConfirmationState(order.orderId);
  const late = useLateReferences(order.reference, order.orderId, state);
  // Cancelled before it was paid (declined after the hold, expired, stock gone): the hold was
  // released, and the cart is the API's again.
  if (state === 'not-paid') return <PaymentNotCompleted />;
  const total = formatMoney(order.view.total, locale);
  const confirmed = state === 'confirmed';
  const reference = order.reference ?? late?.reference ?? '';
  const has = reference === '' ? 'no' : 'yes';
  // Read left to right inside a right-to-left sentence (src/i18n/bidi.ts).
  const shownReference = ltr(reference, locale);
  const shownEmail = ltr(email, locale);
  // What the code itself took off: the order may have other discounts beside it.
  const codeDiscount =
    order.view.discountLines.find((line) => line.kind === 'code')?.amount ?? order.view.discount;
  // Parts: the API's, from Pay or from the late read; never made up from the order's reference
  // unless the order's own was known at Pay (sample data).
  const partRef = (sellerId: string, n: number): string =>
    late?.parts[sellerId] ?? partReferenceOf(order, sellerId, n);
  return (
    <div className="cwrap">
      <CheckoutProgress current="done" signedIn />
      <div className="done">
        <div className="okc" role="status">
          <span className="tk">
            <Icon name={confirmed ? 'check' : 'info'} />
          </span>
          <PageTitle>
            {confirmed
              ? t('thanks', { name: firstName })
              : t('confirming-title', { name: firstName })}
          </PageTitle>
          <p>
            {!confirmed
              ? t(
                  state === 'slow'
                    ? 'confirming-slow'
                    : order.credit?.card.amount === 0
                      ? 'confirming-body-credit'
                      : 'confirming-body',
                  {
                    has,
                    reference: shownReference,
                    total,
                  },
                )
              : order.discountCode && codeDiscount.amount > 0
                ? t(isCouponReference(order.discountCode) ? 'placed-coupon' : 'placed-discount', {
                    has,
                    reference: shownReference,
                    total,
                    discount: formatMoney(codeDiscount, locale),
                    code: ltr(order.discountCode, locale),
                    email: shownEmail,
                  })
                : t('placed', { has, reference: shownReference, total, email: shownEmail })}
          </p>
        </div>
        {order.view.groups.length >= 2 ? (
          <div className="infob">
            <Icon name="truck" />
            <span>
              {t('split-done', {
                count: order.view.groups.length,
                kind: order.view.groups.every((g) => g.delivery?.method === 'pickup')
                  ? 'pickup'
                  : order.view.groups.some((g) => g.delivery?.method === 'pickup')
                    ? 'mixed'
                    : 'delivery',
              })}
            </span>
          </div>
        ) : null}
        {order.view.groups.map((g, n) => (
          <article className="dord" key={g.seller.id}>
            <header>
              <h2>{g.seller.name}</h2>
              <span className="badge">
                {confirmed ? t('waiting-seller') : t('confirming-badge')}
              </span>
            </header>
            <small className="legal">
              {t('part', {
                has: partRef(g.seller.id, n) === '' ? 'no' : 'yes',
                reference: ltr(partRef(g.seller.id, n), locale),
                method: g.delivery?.method ?? 'scheduled',
              })}
            </small>
            <ul role="list">
              {g.lines.map((l) => (
                <li key={l.id}>
                  <ItemThumb item={l.item} />
                  <span>{t('line', { quantity: l.quantity, name: l.item.name })}</span>
                </li>
              ))}
            </ul>
            {order.notes[g.seller.id] ? (
              <p className="legal dnt">
                <b>{t('your-note')}</b> {order.notes[g.seller.id]}
              </p>
            ) : null}
          </article>
        ))}
        <div className="cs">
          <h2>{confirmed ? t('paid-summary') : t('order-summary')}</h2>
          <SummaryTotals
            view={order.view}
            discountCode={order.discountCode}
            credit={order.credit}
          />
        </div>
        {order.view.groups.every((g) => g.delivery?.method === 'pickup') ? null : (
          <div className="dord">
            <h2>{t('delivering-to')}</h2>
            <span>{order.address}</span>
          </div>
        )}
        <div className="dact">
          {state === 'slow' ? (
            <button className="btn" type="button" onClick={checkAgain}>
              {t('check-again')}
            </button>
          ) : null}
          <Link className={state === 'slow' ? 'btn ghost' : 'btn'} href="/account">
            {t('view-orders')}
          </Link>
          <Link className="btn ghost" href="/">
            {t('continue-shopping')}
          </Link>
        </div>
      </div>
    </div>
  );
}

/**
 * The return URL of a bank check done as a full-page redirect (`/checkout/success?order=<id>`):
 * the order is confirmed when Stripe's signed event arrives, so the page says the payment is being confirmed and points to the
 * orders. The id comes from the URL; the server reads that order as the buyer's own, or not at all.
 */
export function PaymentReturned({
  reference,
  orderId = null,
}: {
  readonly reference: string | null;
  /** The order, while the API still waits for its payment event: its lines are still in the cart. */
  readonly orderId?: string | null;
}) {
  const t = useTranslations('checkout');
  const { customer, cartOrdered, tabRead, cartReady } = useStore();
  // The API empties the cart once Stripe's signed event confirms the order, which can come after
  // this page: reading it now could show the paid items again, so this page only clears its own.
  useEffect(() => {
    if (!tabRead) return;
    if (cartReady) {
      cartOrdered(orderId);
      return;
    }
    // A cart that cannot be read is not waited for: the picks of the paid order go all the same.
    const timer = setTimeout(() => cartOrdered(orderId), CART_READ_WAIT_MS);
    return () => clearTimeout(timer);
  }, [tabRead, cartReady, cartOrdered, orderId]);
  return (
    <OrderReturned
      title={t('hosted-done-title')}
      reference={reference}
      signedIn={customer !== null}
    />
  );
}

/** What the page says of an order it knows only by its reference. */
function OrderReturned({
  title,
  reference,
  signedIn,
  state = 'returned',
  onCheckAgain,
}: {
  readonly title: string;
  readonly reference: string | null;
  readonly signedIn: boolean;
  /** `returned`: straight from the bank's page, nothing was read yet. */
  readonly state?: 'returned' | 'confirming' | 'confirmed';
  /** The page stopped reading: the buyer can have it start again. */
  readonly onCheckAgain?: () => void;
}) {
  const t = useTranslations('checkout');
  const locale = useLocale();
  return (
    <div className="cwrap">
      <CheckoutProgress current="done" signedIn={signedIn} />
      <div className="done">
        <div className="okc" role="status">
          <span className="tk">
            <Icon name={state === 'confirming' ? 'info' : 'check'} />
          </span>
          <PageTitle>{title}</PageTitle>
          <p>
            {state === 'confirmed'
              ? t('kept-confirmed', {
                  has: reference === null ? 'no' : 'yes',
                  reference: ltr(reference ?? '', locale),
                })
              : reference === null
                ? t('hosted-done-body-plain')
                : t('hosted-done-body', { reference: ltr(reference, locale) })}
          </p>
        </div>
        <div className="dact">
          {onCheckAgain ? (
            <button className="btn" type="button" onClick={onCheckAgain}>
              {t('check-again')}
            </button>
          ) : null}
          <Link className={onCheckAgain ? 'btn ghost' : 'btn'} href="/account">
            {t('view-orders')}
          </Link>
          <Link className="btn ghost" href="/">
            {t('continue-shopping')}
          </Link>
        </div>
      </div>
    </div>
  );
}
