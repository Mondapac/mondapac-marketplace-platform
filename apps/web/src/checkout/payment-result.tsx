'use client';

import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { readOrderOutcome, type ApiResult, type OrderOutcome } from '../account/customer-api.ts';
import { SummaryTotals } from '../cart/cart-parts.tsx';
import { viewCart } from '../cart/cart.ts';
import { formatMoney } from '../format/money.ts';
import { Icon } from '../icons/icon.tsx';
import { useStore } from '../shell/store-context.tsx';
import { CheckoutProgress } from './progress.tsx';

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

// The pages around Stripe's hosted payment page: the sample stand-in for it, "Payment not
// completed" (Stripe's cancel URL, /checkout/cancelled; the preview's /checkout/not-completed),
// the confirmation of Pay on this page, and the return from Stripe's success URL
// (/checkout/success), where the order is known only by its id.

/**
 * Stands in for the redirect to Stripe's hosted Checkout page until payment is wired: no Stripe
 * call and no order is made; it only lets the two ways back be tried on sample data.
 */
export function SamplePayment({ reference }: { readonly reference: string }) {
  const t = useTranslations('checkout');
  const router = useRouter();
  const {
    cart,
    cartSource,
    discount,
    delivery,
    notes,
    clearCart,
    customer,
    deliveryAddress,
    setPlacedOrder,
  } = useStore();
  const view = viewCart(cart, cartSource, discount, delivery);
  return (
    <div className="cwrap">
      <CheckoutProgress current="pay" signedIn={customer !== null} />
      <div className="done">
        <div className="cnote" role="status">
          <Icon name="info" />
          <p>
            <b>{t('sample-title')}</b> {t('sample-body')}
          </p>
        </div>
        <div className="dact">
          {view ? (
            <button
              className="btn"
              type="button"
              onClick={() => {
                setPlacedOrder({
                  reference,
                  parts: {},
                  orderId: null,
                  view,
                  address: deliveryAddress,
                  discountCode: discount?.code ?? null,
                  notes,
                });
                clearCart();
                router.push('/checkout/confirmation');
              }}
            >
              {t('sample-paid')}
            </button>
          ) : null}
          <Link className="btn ghost" href="/checkout/not-completed">
            {t('sample-cancel')}
          </Link>
        </div>
      </div>
    </div>
  );
}

export function PaymentNotCompleted() {
  const t = useTranslations('checkout');
  const { customer, live, refreshCart } = useStore();
  // Back from Stripe's page: the cart is the API's again (the order was not paid).
  useEffect(() => {
    if (live) void refreshCart();
  }, [live, refreshCart]);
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
          <Link className="btn" href={live ? '/checkout' : '/checkout/payment'}>
            {live ? t('try-again') : t('pay-again')}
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

export function Confirmation() {
  const { placedOrder: order, customer } = useStore();
  if (!order || !customer) return <NoOrder />;
  return <PlacedConfirmation order={order} firstName={customer.firstName} email={customer.email} />;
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
  // Cancelled before it was paid (declined after the hold, expired, stock gone): the hold was
  // released, and the cart is the API's again.
  if (state === 'not-paid') return <PaymentNotCompleted />;
  const total = formatMoney(order.view.total, locale);
  const confirmed = state === 'confirmed';
  const reference = order.reference ?? '';
  const has = order.reference === null ? 'no' : 'yes';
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
              ? t(state === 'slow' ? 'confirming-slow' : 'confirming-body', {
                  has,
                  reference,
                  total,
                })
              : order.discountCode && order.view.discount.amount > 0
                ? t('placed-discount', {
                    has,
                    reference,
                    total,
                    discount: formatMoney(order.view.discount, locale),
                    code: order.discountCode,
                    email,
                  })
                : t('placed', { has, reference, total, email })}
          </p>
        </div>
        <div className="infob">
          <Icon name="truck" />
          <span>{t('split-done')}</span>
        </div>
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
                has: partReferenceOf(order, g.seller.id, n) === '' ? 'no' : 'yes',
                reference: partReferenceOf(order, g.seller.id, n),
                method: g.delivery?.method ?? 'scheduled',
              })}
            </small>
            <ul>
              {g.lines.map((l) => (
                <li key={l.id}>{t('line', { quantity: l.quantity, name: l.item.name })}</li>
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
          <SummaryTotals view={order.view} discountCode={order.discountCode} />
        </div>
        <div className="dord">
          <h2>{t('delivering-to')}</h2>
          <span>{order.address}</span>
        </div>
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
 * Stripe's success URL (`/checkout/success?order=<id>`): the order is confirmed when Stripe's
 * signed event arrives, so the page says the payment is being confirmed and points to the
 * orders. The id comes from the URL and is only shown as the reference; nothing is read with it.
 */
export function HostedPaymentDone({ reference }: { readonly reference: string | null }) {
  const t = useTranslations('checkout');
  const { customer, clearCart } = useStore();
  // The API empties the cart once Stripe's signed event confirms the order, which can come after
  // this page: reading it now could show the paid items again, so this page only clears its own.
  useEffect(() => {
    clearCart();
  }, [clearCart]);
  return (
    <div className="cwrap">
      <CheckoutProgress current="done" signedIn={customer !== null} />
      <div className="done">
        <div className="okc">
          <span className="tk">
            <Icon name="check" />
          </span>
          <PageTitle>{t('hosted-done-title')}</PageTitle>
          <p>
            {reference === null
              ? t('hosted-done-body-plain')
              : t('hosted-done-body', { reference })}
          </p>
        </div>
        <div className="dact">
          <Link className="btn" href="/account">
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
