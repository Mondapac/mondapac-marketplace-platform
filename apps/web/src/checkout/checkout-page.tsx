'use client';

import { useLocale, useTranslations } from 'next-intl';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { EnglishOnlyLinks } from '../info/english-only.tsx';
import {
  cartKey,
  viewCart,
  type CartView,
  type CreditSplit,
  type DeliveryChoice,
} from '../cart/cart.ts';
import { codeForPay, codeToSend } from '../cart/discount-code.ts';
import { useServerSummary } from '../cart/cart-pricing.ts';
import { DiscountBox, SummaryTotals, TrustLines } from '../cart/cart-parts.tsx';
import { recipientLine } from '../account/address-line.ts';
import { formatMoney } from '../format/money.ts';
import { useAreaCheck } from '../delivery/area-check.ts';
import { Icon } from '../icons/icon.tsx';
import { useStore } from '../shell/store-context.tsx';
import { useSupportEmail } from '../shell/support-email.tsx';
import type {
  CheckoutSource,
  Money,
  PayAnswer,
  PayRequest,
  QuoteAddress,
} from '../storefront/types.ts';
import {
  AddressSection,
  EMPTY_ADDRESS,
  Field,
  newAddressComplete,
  newAddressLine,
  newPostcode,
  splitName,
  newRegion,
  type NewAddress,
  type SaveNewAddress,
} from './address-section.tsx';
import {
  DeliverySection,
  deliveryChoices,
  deliveryStatus,
  useDeliveryOptions,
} from './delivery-section.tsx';
import { payOrder } from './actions.ts';
import { orderBody, payLive } from './live-pay.ts';
import { useCheckoutSummary, withGoodsSummary, withSummary } from './live-summary.ts';
import * as api from '../account/customer-api.ts';
import { AuthForms } from '../account/auth-forms.tsx';
import { onOtherFormsCode } from '../account/pending-code.ts';
import { forgetWallet } from '../account/wallet-api.ts';
import { liveCartOf } from '../cart/live-cart.ts';
import { CreditBox, CreditConfirm } from './credit-box.tsx';
import { firstFieldToFix, revealField } from './focus-error.ts';
import {
  legalLinks,
  PaymentSection,
  PayButton,
  type PayBlock,
  type PayNotice,
} from './payment-section.tsx';
import { CheckoutProgress } from './progress.tsx';
import { SellerGroups } from './seller-groups.tsx';
import { useStripeCard } from './stripe-card.ts';

/**
 * The longest Pay waits after a card payment whose outcome is not known (BUG-041). The API refuses
 * a new payment of the buyer while the first is still being made (at most this minute), and says
 * how long with `Retry-After`.
 */
const CHECKING_HOLD_MS = 60_000;

// Checkout of the approved design (cart-a-teal, 21 Oct 2026): a guest logs in first; signed in,
// one page holds Delivery address, Delivery method and Payment method with one Pay button. From
// 1000px the order summary and a help card sit on the right; below, the summary folds on top, the
// discount code sits under it and Pay ends the form. An account is required (no guest checkout);
// the guest cart is kept and merged on log-in. Sample data: the log-in, the address book and the
// courier are not wired yet. Pay checks the order again on the server (Express prices, stock):
// the Card tile sends Stripe's confirmation token (the only way to pay).

/** The delivery choices as Pay and the summary send them (the price only for the comparison). */
function payDelivery(choices: Readonly<Record<string, DeliveryChoice>>): PayRequest['delivery'] {
  return Object.fromEntries(
    Object.entries(choices).map(([id, c]) => [
      id,
      { method: c.method, quoteId: c.quoteId, window: c.window, total: c.total },
    ]),
  );
}

export function CheckoutPage({ source }: { readonly source: CheckoutSource }) {
  const t = useTranslations('checkout');
  const locale = useLocale();
  const methodName = (method: string | undefined) =>
    t('method-label', { method: method ?? 'other' });
  const router = useRouter();
  const reason = useId();
  const {
    cart,
    cartSource,
    discount,
    deliveryWish,
    customer,
    setCustomer,
    online,
    notes,
    leftWith,
    setLeftWith,
    limitLines,
    setStockChanges,
    cartOrdered,
    cartNotOrdered,
    cartReady,
    tabRead,
    noteCodeAnswer,
    setPlacedOrder,
    live,
    refreshCart,
    setLoginOpen,
    sessionReady,
  } = useStore();
  const sellerIds = viewCart(cart, cartSource)?.groups.map((g) => g.seller.id) ?? [];
  const addresses = customer?.addresses ?? [];
  // Live, the address book is the session's (it may arrive after the first render); the sample
  // customer's book is only for the local preview.
  const [choice, setChoice] = useState<string>(
    () =>
      (live ? (customer?.addresses ?? []) : source.customer.addresses).find((a) => a.isDefault)
        ?.id ?? 'new',
  );
  const pickedDefault = useRef(customer !== null);
  useEffect(() => {
    if (!live || pickedDefault.current || customer === null) return;
    pickedDefault.current = true;
    const fallback = customer.addresses.find((a) => a.isDefault);
    if (fallback && !customer.addresses.some((a) => a.id === choice)) setChoice(fallback.id);
  }, [live, customer, choice]);
  // Live, a new address is typed in the separate fields: the place search is the sample's.
  const [fresh, setFresh] = useState<NewAddress>(() =>
    live ? { ...EMPTY_ADDRESS, mode: 'manual' } : EMPTY_ADDRESS,
  );
  const [savingNew, setSavingNew] = useState<SaveNewAddress['state']>('idle');
  const areaCheck = useAreaCheck(source, newPostcode(fresh));
  const saved = addresses.find((a) => a.id === choice);
  const freshReady = newAddressComplete(fresh) && areaCheck.state === 'in';
  // Live, only a saved address is priced and ordered: a new one is saved first (below).
  const quoteAddress: QuoteAddress | null = saved
    ? { kind: 'saved', id: saved.id }
    : freshReady && !live
      ? { kind: 'new', postcode: newPostcode(fresh) }
      : null;
  const { states, retry, replace } = useDeliveryOptions(
    customer ? quoteAddress : null,
    sellerIds,
    online,
    source.areaCheck === 'api',
  );
  const [now] = useState(() => new Date());
  const choices = deliveryChoices(
    sellerIds,
    deliveryWish,
    states,
    now,
    viewCart(cart, cartSource)?.total.currency ?? 'AUD',
  );
  const priced = viewCart(cart, cartSource, live ? null : discount, choices);
  // Live, the server prices what Pay would charge once the address and every delivery are chosen
  // (BUG-054): its discounts and total are shown, and its total is the one Pay sends.
  const summaryOrder =
    live &&
    customer !== null &&
    saved !== undefined &&
    deliveryStatus(sellerIds, states, choices) === 'ok'
      ? orderBody(
          {
            address: { kind: 'saved', id: saved.id },
            delivery: payDelivery(choices),
            discountCode: codeToSend(discount),
          },
          {},
        )
      : null;
  const summary = useCheckoutSummary(summaryOrder, cartKey(cart), api.readCheckoutSummary);
  const answered = summary.state.kind === 'ready' ? summary.state.summary : null;
  const sentCode = summaryOrder?.code ?? null;
  useEffect(() => {
    if (answered !== null) noteCodeAnswer(sentCode, answered);
  }, [answered, sentCode, noteCodeAnswer]);
  // The code this order is paid with; the confirmation names it.
  const paidCode = live
    ? codeForPay(discount, answered !== null, answered?.code ?? null)
    : (discount?.code ?? null);
  // The totals name it from the order's own price: the goods priced alone refuse a free delivery
  // coupon, and that answer may come last.
  const namedCode = answered === null ? undefined : paidCode;
  // Before every delivery is chosen, and when the order's own price cannot be read, the goods are
  // priced alone, as in the cart, so the coupon the box shows as used is off the total too.
  const goods = useServerSummary(
    summaryOrder === null || summary.state.kind === 'failed',
    priced !== null,
    0,
  );
  const view =
    priced === null
      ? null
      : answered !== null
        ? withSummary(priced, answered)
        : goods !== null
          ? withGoodsSummary(priced, goods)
          : priced;
  // Store credit (marketing plan PR 3.1): off until the buyer switches it on. While the amounts are
  // asked again (Pay waits then) the last answer stays, so the box and the card fields do not blink.
  const [useCredit, setUseCredit] = useState(false);
  const [asking, setAsking] = useState(false);
  const [creditConfirmed, setCreditConfirmed] = useState(false);
  const lastCredit = useRef<api.CheckoutCredit | null>(null);
  if (summary.state.kind !== 'loading') lastCredit.current = answered?.credit ?? null;
  const credit = customer === null ? null : lastCredit.current;
  const creditOn =
    useCredit && credit !== null && credit.lockedUntil === null && credit.usable.amount > 0;
  const split: CreditSplit | null = creditOn
    ? { used: credit.usable, card: credit.cardAmount }
    : null;
  /** What the card pays: the whole total without credit. */
  const due = split?.card ?? view?.total ?? null;
  const byCredit = split?.card.amount === 0;
  // Signed out: the next account on this page starts with the switch off and no confirmation.
  useEffect(() => {
    if (customer !== null) return;
    setUseCredit(false);
    setAsking(false);
    setCreditConfirmed(false);
  }, [customer]);
  const switchCredit = (on: boolean) => {
    setUseCredit(on);
    setAsking(false);
    setNotice(null);
  };
  const [cardName, setCardName] = useState('');
  const [nameError, setNameError] = useState(false);
  const [notice, setNotice] = useState<PayNotice | null>(null);
  const [paying, setPaying] = useState(false);
  // A card payment whose outcome is not known (BUG-041): Pay waits, so a second press cannot
  // charge the card again while the first payment may still be running.
  // The hold in milliseconds, or null when Pay is not held.
  const [checkingHold, setCheckingHold] = useState<number | null>(null);
  useEffect(() => {
    if (checkingHold === null) return;
    const timer = window.setTimeout(() => setCheckingHold(null), checkingHold);
    return () => window.clearTimeout(timer);
  }, [checkingHold]);
  // No card fields for an order the credit pays in full.
  const stripeKey = customer && source.card.kind === 'stripe' && !byCredit ? source.card : null;
  const stripeCard = useStripeCard(stripeKey, due, locale);

  // Back from a store page opened from the summary: the prices are asked again (the summary does
  // that on every visit), and if the total moved meanwhile the buyer is told once.
  const [changedTotal, setChangedTotal] = useState<{
    readonly was: Money;
    readonly now: Money;
  } | null>(null);
  const total = view?.total ?? null;
  const summaryKind = summary.state.kind;
  useEffect(() => {
    if (leftWith === null || total === null) return;
    // Live, the server's answer is what counts; before it the total may still be the cart's own.
    if (live && summaryKind !== 'ready' && summaryKind !== 'failed') return;
    if (leftWith.currency === total.currency && leftWith.amount !== total.amount) {
      setChangedTotal({ was: leftWith, now: total });
    }
    setLeftWith(null);
  }, [leftWith, total, live, summaryKind, setLeftWith]);

  // Back from Stripe's page through the browser's cache: the page is not still paying.
  useEffect(() => {
    const shown = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      payingNow.current = false;
      setPaying(false);
    };
    window.addEventListener('pageshow', shown);
    return () => window.removeEventListener('pageshow', shown);
  }, []);

  // Signed in from the Log in step: the address section takes the focus (the form is gone).
  const wasGuest = useRef(customer === null);
  useLayoutEffect(() => {
    if (customer === null) {
      // Also a session that ended at Pay: the next log-in moves on the same way.
      wasGuest.current = true;
      return;
    }
    if (!wasGuest.current) return;
    wasGuest.current = false;
    document.querySelector<HTMLElement>('#checkout-address h2')?.focus();
  }, [customer]);

  // Nothing to check out, or a seller below its minimum: back to the cart (not once the order is
  // placed: the cart is emptied as the confirmation opens).
  const placed = useRef(false);
  // One Pay at a time: a second press before the first answers is dropped (the state value is
  // only seen on the next render, so a ref holds it).
  const payingNow = useRef(false);
  const setBusy = (busy: boolean) => {
    payingNow.current = busy;
    setPaying(busy);
  };
  const blocked = !view || view.blocked.length > 0;
  // An empty cart counts once it was read: when the server could not, the browser still asks.
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    if (cartReady) return;
    const timer = setTimeout(() => setWaited(true), SESSION_WAIT_MS);
    return () => clearTimeout(timer);
  }, [cartReady]);
  const known = tabRead && (cartReady || waited);
  useEffect(() => {
    if (blocked && known && !placed.current) router.replace('/cart');
  }, [blocked, known, router]);
  const title = (
    <div className="ctitle">
      <h1>{t('title')}</h1>
    </div>
  );
  if (!view || blocked) {
    return known ? null : (
      <div className="cwrap" aria-busy>
        {title}
      </div>
    );
  }

  const addressLine = saved
    ? recipientLine(saved, locale)
    : newAddressLine(fresh, newRegion(fresh, areaCheck), t('new-address-summary'));
  const ready = deliveryStatus(sellerIds, states, choices);
  const block: PayBlock = !online
    ? 'offline'
    : checkingHold !== null
      ? 'checking'
      : !saved && (!freshReady || live)
        ? 'address'
        : ready === 'loading'
          ? 'loading'
          : ready === 'problem'
            ? 'delivery'
            : ready === 'choose'
              ? 'choose'
              : summary.state.kind === 'loading'
                ? 'loading'
                : notice?.kind === 'stock-changed'
                  ? 'stock'
                  : stripeKey !== null && stripeCard.state !== 'ready'
                    ? 'card'
                    : null;

  /** The sign-in details changed lately: the credit goes off and the card stays open. */
  const creditLocked = (until: string | null) => {
    setAsking(false);
    setUseCredit(false);
    summary.reload();
    setNotice({ kind: 'credit-locked', until });
  };

  /** What Pay found: the order is placed, Stripe's page opens, or the page says what changed. */
  const settle = (answer: PayAnswer) => {
    if (answer.kind === 'paid') {
      placed.current = true;
      setStockChanges(null);
      setPlacedOrder({
        reference: answer.reference,
        parts: answer.parts,
        orderId: answer.orderId,
        view,
        address: addressLine,
        discountCode: paidCode,
        notes,
        credit: split,
      });
      // The credit page and the Rewards page read the new balance.
      if (split !== null) forgetWallet();
      cartOrdered(answer.orderId);
      router.push('/checkout/confirmation');
      return;
    }
    setBusy(false);
    if (answer.kind === 'price-changed') {
      replace(answer.options);
      setNotice({
        kind: 'price-changed',
        changes: answer.changes.map((c) => ({
          seller: cartSource.sellers[c.sellerId]?.name ?? c.sellerId,
          method: methodName(choices[c.sellerId]?.method),
          was: c.was,
          now: c.now,
        })),
      });
    } else if (answer.kind === 'stock-changed') {
      const changes = answer.changes.map((c) => ({
        item: cartSource.items[c.itemId]?.name ?? c.itemId,
        was: c.was,
        now: c.now,
      }));
      // The cart says it too: with every line gone, or a seller now below its minimum, checkout
      // sends the buyer there.
      setStockChanges(changes);
      // Live, the API's cart is the truth: it is read again (the lines keep their quantities
      // there until the buyer changes them). Otherwise the sample cart is limited here.
      if (live) void refreshCart();
      else limitLines(Object.fromEntries(answer.changes.map((c) => [c.itemId, c.now])));
      setNotice({ kind: 'stock-changed', changes });
    } else if (answer.kind === 'refused' && answer.reason === 'cart') {
      // The cart cannot be ordered as it is (a seller below its minimum, a line not for sale):
      // the cart page says what to change.
      if (live) void refreshCart();
      router.replace('/cart');
      return;
    } else if (answer.kind === 'signed-out') {
      // The session ended: the log-in dialog opens; the cart is kept and merged at log-in.
      setAsking(false);
      setCustomer(null);
      cartNotOrdered();
      setLoginOpen(true, { for: 'pay' });
      setNotice(answer);
    } else if (answer.kind === 'total-changed') {
      // A price moved on the server: the cart shows the prices of now, and the server's summary
      // is asked again, so the next Pay sends the total of now (BUG-054).
      void refreshCart();
      summary.reload();
      setNotice(answer);
    } else if (answer.kind === 'refused' && answer.reason === 'discount') {
      // The code gives nothing any more: the summary is asked again, so the box says why and the
      // next Pay goes without it at the total shown.
      summary.reload();
      setNotice(answer);
    } else if (answer.kind === 'confirm-credit') {
      // The step says what to do and takes the focus itself.
      setCreditConfirmed(false);
      setAsking(true);
      return;
    } else if (answer.kind === 'credit-changed') {
      summary.reload();
      setAsking(false);
      if (answer.now === null) setUseCredit(false);
      setNotice(answer);
    } else if (answer.kind === 'credit-locked') {
      creditLocked(answer.until);
    } else if (answer.kind === 'already-ordered') {
      // Paid already in that order: the cart is read again (the clear may have happened since).
      if (live) void refreshCart();
      setNotice(answer);
    } else if (answer.kind === 'checking') {
      // The card may have been charged: never "nothing was charged", and Pay waits: the API's
      // own wait when it gave one (Ali, PR #1465), else a minute.
      setCheckingHold(
        answer.retryAfterSeconds === null
          ? CHECKING_HOLD_MS
          : Math.min(answer.retryAfterSeconds * 1000, CHECKING_HOLD_MS),
      );
      setNotice({ ...answer, byCredit });
    } else setNotice(answer);
    document.querySelector<HTMLElement>('#checkout-payment h2')?.focus();
  };

  /** `confirmed`: the emailed code was right just now (the state is only seen on the next render). */
  const pay = async (confirmed = creditConfirmed) => {
    if (paying || payingNow.current) return;
    if (block === null && quoteAddress !== null) {
      let token: string | null = null;
      if (stripeKey !== null && !stripeCard.wallet && cardName.trim() === '') {
        setNameError(true);
        const nameField = document.querySelector<HTMLElement>('#checkout-payment .cfm input');
        if (nameField) revealField(nameField);
        return;
      }
      // The code comes before the card's token: a token is single use and lives a short time.
      if (creditOn && credit.needsConfirmation && !confirmed) {
        setNotice(null);
        setAsking(true);
        const step = document.querySelector('.ckcf');
        // Open already: back to the boxes, or to its title while no code was sent.
        (step?.querySelector('input') ?? step?.querySelector('h3'))?.focus();
        return;
      }
      if (stripeKey !== null) {
        setBusy(true);
        const made = await stripeCard.tokenize(stripeCard.wallet ? null : cardName.trim());
        if (made.kind !== 'token') {
          setBusy(false);
          if (made.kind === 'invalid') stripeCard.focus();
          else {
            setNotice({ kind: 'failed' });
            document.querySelector<HTMLElement>('#checkout-payment h2')?.focus();
          }
          return;
        }
        token = made.id;
      }
      setBusy(true);
      setNotice(null);
      const request: PayRequest = {
        method: 'card',
        confirmationToken: token,
        address: quoteAddress,
        lines: Object.fromEntries(Object.entries(cart).map(([id, line]) => [id, line.quantity])),
        delivery: payDelivery(choices),
        discountCode: paidCode,
        total: view.total,
        credit: split?.used ?? null,
      };
      const answer = live
        ? payLive(request, notes, {
            payByCard: api.payByCard,
            handleNextAction: stripeCard.handleNextAction,
            readDeliveryOptions: api.readDeliveryOptions,
            readStockLeft,
            readOrderReferences: api.readOrderReferences,
          })
        : payOrder(request);
      settle(await answer.catch((): PayAnswer => ({ kind: 'failed' })));
      return;
    }
    // Blocked: the focus goes to the first thing to fix.
    const address = document.getElementById('checkout-address');
    const target =
      block === 'address'
        ? address
          ? firstFieldToFix(address)
          : null
        : block === 'delivery'
          ? document.querySelector<HTMLElement>('.dcard .dwarn2 button, .dcard .dwarn2 a')
          : block === 'choose'
            ? document.querySelector<HTMLElement>('.dcard input[type=radio]:not(:disabled)')
            : null;
    if (target) revealField(target);
  };
  /** Live: the new address goes into the address book, then it is the chosen one. */
  const saveNewAddress = async () => {
    const name = splitName(fresh.name);
    if (savingNew === 'saving' || name === null || !freshReady) return;
    setSavingNew('saving');
    const created = await api.createAddress({
      ...name,
      phone: fresh.phone.trim(),
      street: fresh.street.trim(),
      line2: null,
      suburb: fresh.suburb.trim(),
      region: newRegion(fresh, areaCheck),
      postcode: newPostcode(fresh),
      deliveryNotes: fresh.note.trim() === '' ? null : fresh.note.trim(),
    });
    if (created.kind !== 'ok') {
      const region = created.kind === 'invalid' && created.fields.some((f) => f.path === 'region');
      setSavingNew(region ? 'region' : 'failed');
      return;
    }
    const book = await api.listAddresses();
    const next = book.kind === 'ok' ? book.value : [...addresses, created.value];
    setCustomer((current) => (current ? { ...current, addresses: next } : current));
    setChoice(created.value.id);
    setFresh({ ...EMPTY_ADDRESS, mode: 'manual' });
    setSavingNew('idle');
  };
  if (!customer)
    return (
      <div className="cwrap">
        {title}
        <CheckoutProgress current="login" signedIn={false} />
        <div className="cgrid">
          <div className="clist">
            {live ? (
              // Live: the real log-in in the page itself; the session then gives the customer.
              <LiveAccountStep ready={sessionReady} />
            ) : (
              <AccountStep
                // The local preview's sample log-in.
                onSignedIn={() => setCustomer(source.customer)}
              />
            )}
          </div>
          <div className="cs stick alt">
            <MiniSummary view={view} signedIn={false} />
          </div>
        </div>
      </div>
    );

  return (
    <div className="cwrap">
      {title}
      <CheckoutProgress current="pay" signedIn />
      {changedTotal === null ? null : (
        <div className="cnote" role="status">
          <Icon name="info" />
          {/* Lower or higher, said plainly: Pay charges the new total either way. */}
          <p>
            {t(changedTotal.now.amount < changedTotal.was.amount ? 'total-lower' : 'total-higher', {
              total: formatMoney(changedTotal.now, locale),
              was: formatMoney(changedTotal.was, locale),
            })}
          </p>
          <button type="button" onClick={() => setChangedTotal(null)}>
            {t('dismiss')}
          </button>
        </div>
      )}
      <SummaryDisclosure view={view} credit={split} discountCode={namedCode} />
      <div className="ckdc" inert={paying}>
        <DiscountBox
          folded
          startOpen
          answer={answered?.code ?? null}
          coupons={answered?.coupons ?? null}
        />
      </div>
      <div className="cgrid">
        <div className="cklist">
          {/* While Pay waits for its answer, the order cannot change under it. */}
          <div className="ckwait" inert={paying}>
            <AddressSection
              source={source}
              addresses={addresses}
              choice={choice}
              onChoice={setChoice}
              fresh={fresh}
              onFresh={setFresh}
              areaCheck={areaCheck}
              {...(live
                ? { saveNew: { onSave: () => void saveNewAddress(), state: savingNew } }
                : {})}
            />
            <DeliverySection view={view} states={states} onRetry={retry} />
          </div>
          <PaymentSection
            due={due ?? view.total}
            split={split}
            credit={
              credit === null ? null : (
                <>
                  <CreditBox
                    credit={credit}
                    on={creditOn}
                    onSwitch={switchCredit}
                    busy={paying || summary.state.kind === 'loading'}
                    confirmed={creditConfirmed && !paying}
                  />
                  {asking && creditOn ? (
                    <CreditConfirm
                      email={customer.email}
                      submitLabel={
                        stripeKey !== null && stripeCard.wallet
                          ? t('credit.confirm')
                          : byCredit
                            ? t('credit.confirm-pay-credit')
                            : t('credit.confirm-pay', { amount: formatMoney(due!, locale) })
                      }
                      order={JSON.stringify([summaryOrder, cartKey(cart), view.total, split])}
                      blocked={block !== null || paying}
                      onConfirmed={(same) => {
                        setAsking(false);
                        setCreditConfirmed(true);
                        document.querySelector<HTMLElement>('#checkout-payment h2')?.focus();
                        // Never another amount than the pressed button had: the buyer presses Pay
                        // then. Apple Pay and Google Pay open only from the buyer's own press too.
                        if (same && (stripeKey === null || !stripeCard.wallet)) void pay(true);
                      }}
                      onLocked={(until) => {
                        creditLocked(until);
                        document.querySelector<HTMLElement>('#checkout-payment h2')?.focus();
                      }}
                      onSignedOut={() => settle({ kind: 'signed-out' })}
                      onCancel={() => {
                        switchCredit(false);
                        document.querySelector<HTMLElement>('#checkout-payment h2')?.focus();
                      }}
                    />
                  ) : null}
                </>
              )
            }
            card={{
              setup: source.card,
              target: stripeCard.target,
              state: stripeCard.state,
              wallet: stripeCard.wallet,
              onRetry: stripeCard.retry,
              name: cardName,
              onName: setCardName,
              nameError,
            }}
            notice={notice}
            block={block}
            paying={paying}
            onPay={() => void pay()}
            reasonId={`${reason}-form`}
          />
        </div>
        <div className="ckside" ref={measureSide}>
          <div className="cs stick alt">
            <div className="cks2">
              <h2>{t('summary-toggle')}</h2>
              <Link className="lnk" href="/cart">
                {t('edit-cart')}
              </Link>
            </div>
            <ItemList view={view} />
            <div className="ckwait" inert={paying}>
              <DiscountBox
                startOpen
                answer={answered?.code ?? null}
                coupons={answered?.coupons ?? null}
              />
            </div>
            <SummaryTotals
              view={view}
              discountCode={namedCode}
              deliveryLoading={ready === 'loading'}
              progress
              credit={answered === null ? null : split}
            />
            <PayButton
              due={due ?? view.total}
              byCredit={byCredit}
              block={block}
              paying={paying}
              onPay={() => void pay()}
              className="ckpd"
              reasonId={`${reason}-side`}
            />
            {block !== null && block !== 'stock' ? (
              <small id={`${reason}-side`}>{t(`pay-block-${block}`)}</small>
            ) : null}
            <small className="legal">
              {t.rich('agree-order', legalLinks)}
              <EnglishOnlyLinks />
            </small>
          </div>
          <HelpCard />
        </div>
      </div>
      <PayBar
        due={due ?? view.total}
        byCredit={byCredit}
        block={block}
        paying={paying}
        onPay={() => void pay()}
        reasonId={`${reason}-bar`}
      />
    </div>
  );
}

/**
 * The folded order summary on phone and tablet: one button showing the item count and the total,
 * which opens the same summary the guest sees. A button with aria-expanded and aria-controls, not
 * a native disclosure, so the state is the page's own and the label can carry the count.
 */
function SummaryDisclosure({
  view,
  credit,
  discountCode,
}: {
  readonly view: CartView;
  readonly credit: CreditSplit | null;
  readonly discountCode: string | null | undefined;
}) {
  const t = useTranslations('checkout');
  const locale = useLocale();
  // Folded, until the buyer opens it; open from the start when a line has a use-by or best-before
  // date, which has to be seen before Pay (marketing plan PR 2.4).
  const [chosen, setOpen] = useState<boolean | null>(null);
  const open = chosen ?? view.packDates.length > 0;
  const panel = useId();
  const count = view.groups.reduce(
    (sum, g) => sum + g.lines.reduce((lines, l) => lines + l.quantity, 0),
    0,
  );
  return (
    <div className="cmob" data-open={open ? '' : undefined}>
      <button
        className="cmob-btn"
        type="button"
        aria-expanded={open}
        aria-controls={panel}
        onClick={() => setOpen(!open)}
      >
        <span className="cmob-t">
          {t('summary-toggle')}
          <small>{t('summary-items', { count })}</small>
        </span>
        <span className="cmob-v">
          <b className="num">{formatMoney(view.total, locale)}</b>
          <Icon name="chevd" />
        </span>
      </button>
      <div className="cs" id={panel} hidden={!open}>
        <MiniSummary
          view={view}
          discount={false}
          heading={false}
          credit={credit}
          discountCode={discountCode}
        />
      </div>
    </div>
  );
}

/** The sticky Pay bar of phone and tablet: the same Pay button (one action, `pay`), always in reach. */
function PayBar({
  due,
  byCredit,
  block,
  paying,
  onPay,
  reasonId,
}: {
  readonly due: Money;
  readonly byCredit: boolean;
  readonly block: PayBlock;
  readonly paying: boolean;
  readonly onPay: () => void;
  readonly reasonId: string;
}) {
  const t = useTranslations('checkout');
  return (
    <div className="paybar">
      {block !== null && block !== 'stock' ? (
        <small id={reasonId}>{t(`pay-block-${block}`)}</small>
      ) : null}
      <PayButton
        due={due}
        byCredit={byCredit}
        block={block}
        paying={paying}
        onPay={onPay}
        reasonId={reasonId}
      />
      <small className="legal">
        {t.rich('agree-order', legalLinks)}
        <EnglishOnlyLinks />
      </small>
    </div>
  );
}

/** The right column's items, grouped by seller: photo, name and quantity, line total. */
function ItemList({ view }: { readonly view: CartView }) {
  return <SellerGroups view={view} delivery photos />;
}

/** The folded summary (phone and tablet) and the guest's summary: lines by seller and totals. */
function MiniSummary({
  view,
  discount = true,
  heading = true,
  signedIn = true,
  credit = null,
  discountCode,
}: {
  readonly view: CartView;
  readonly credit?: CreditSplit | null;
  readonly discountCode?: string | null | undefined;
  /** False for the guest, who has no delivery step yet. */
  readonly signedIn?: boolean;
  readonly discount?: boolean;
  /** False inside the folded summary, whose button already names it. */
  readonly heading?: boolean;
}) {
  const t = useTranslations('cart');
  return (
    <>
      {heading ? <h2>{t('summary')}</h2> : null}
      <SellerGroups view={view} delivery={signedIn} photos={false} />
      {discount ? <DiscountBox /> : null}
      <SummaryTotals view={view} progress={signedIn} credit={credit} discountCode={discountCode} />
      <TrustLines sellerCount={view.groups.length} />
    </>
  );
}

/**
 * The sticky side column's height, kept in `--ckside-h` for its `top` (globals.css): a column
 * taller than the viewport then scrolls with the page until its bottom (Pay, help) is in view,
 * and sticks there, with no scroll of its own. A ref callback, so it follows the column as it
 * mounts and unmounts (React 19 runs the returned cleanup).
 */
function measureSide(node: HTMLDivElement | null) {
  if (!node || typeof ResizeObserver === 'undefined') return;
  const observer = new ResizeObserver(() => {
    node.style.setProperty('--ckside-h', `${node.offsetHeight}px`);
  });
  observer.observe(node);
  return () => observer.disconnect();
}

/** "Need help?": email and the delivery and returns answers (no chat or phone: not decided). */
function HelpCard() {
  const t = useTranslations('checkout');
  const email = useSupportEmail();
  return (
    <div className="ckhelp">
      <h2>{t('help-title')}</h2>
      <a href={`mailto:${email}`}>
        <Icon name="mail" />
        <span>
          <b>{t('help-email')}</b>
          <small>{email}</small>
        </span>
      </a>
      <Link href="/help/delivery">
        <Icon name="info" />
        <span>
          <b>{t('help-delivery')}</b>
          <small>{t('help-delivery-note')}</small>
        </span>
      </Link>
    </div>
  );
}

/** How long the Account step waits for the session read before it shows its form anyway. */
const SESSION_WAIT_MS = 5000;

/**
 * The guest's Account step, live: the email, the code and Welcome in the page itself (guest sign-up
 * PR 2.1); the cart is kept and merged. Until the session is read (`ready`) it shows no form, so a
 * signed-in buyer never sees one. A session that ends at Pay still opens the log-in dialog, over
 * this step.
 */
function LiveAccountStep({ ready }: { readonly ready: boolean }) {
  const t = useTranslations('checkout');
  const { loginOpen, signIn, finishCodeSignIn } = useStore();
  const id = useId();
  // One browser has one code request. When the dialog (or the popup) asked for a code or gave its
  // request up, this step starts again from what is left of it: once the dialog is closed, or at
  // once when the answer came after that. A dialog opened and closed changes nothing here.
  const [round, setRound] = useState(0);
  const open = useRef(loginOpen);
  const outdated = useRef(false);
  useEffect(
    () =>
      onOtherFormsCode(() => {
        if (open.current) outdated.current = true;
        else setRound((n) => n + 1);
      }),
    [],
  );
  useEffect(() => {
    open.current = loginOpen;
    if (loginOpen || !outdated.current) return;
    outdated.current = false;
    setRound((n) => n + 1);
  }, [loginOpen]);
  // A session read that hangs must not lock a guest out: the form shows after a few seconds.
  const [waited, setWaited] = useState(false);
  useEffect(() => {
    if (ready) return;
    const timer = setTimeout(() => setWaited(true), SESSION_WAIT_MS);
    return () => clearTimeout(timer);
  }, [ready]);
  const shown = ready || waited;
  return (
    <section className="stp cur" aria-labelledby={`${id}-h`} aria-busy={!shown || undefined}>
      <div className="sth">
        <span className="stn" aria-hidden="true">
          1
        </span>
        <h2 id={`${id}-h`}>{t('account')}</h2>
      </div>
      <div className="stb ckacc">
        {shown ? (
          <AuthForms
            key={round}
            inline
            codeSource="checkout"
            heading={(title) => <h3>{title}</h3>}
            signIn={signIn}
            finishCodeSignIn={finishCodeSignIn}
            // The store holds the signed-in customer already: the page draws the next step.
            onSignedIn={() => undefined}
          />
        ) : (
          <>
            <div className="skel line" aria-hidden="true" />
            <div className="skel title" aria-hidden="true" />
          </>
        )}
      </div>
    </section>
  );
}

/** The guest's Log in step: log in or create an account; the cart is kept. */
function AccountStep({ onSignedIn }: { readonly onSignedIn: () => void }) {
  const t = useTranslations('checkout');
  const [tab, setTab] = useState<'login' | 'new'>('login');
  const login = tab === 'login';
  const id = useId();
  return (
    <section className="stp cur" aria-labelledby={`${id}-h`}>
      <div className="sth">
        <span className="stn" aria-hidden="true">
          1
        </span>
        <h2 id={`${id}-h`}>{t('account')}</h2>
      </div>
      <div className="stb">
        <div className="tabs2" role="group" aria-label={t('account')}>
          <button
            type="button"
            aria-pressed={login}
            aria-controls={`${id}-form`}
            onClick={() => setTab('login')}
          >
            {t('log-in')}
          </button>
          <button
            type="button"
            aria-pressed={!login}
            aria-controls={`${id}-form`}
            onClick={() => setTab('new')}
          >
            {t('create-account')}
          </button>
        </div>
        <form
          method="post"
          className="stb flush"
          id={`${id}-form`}
          onSubmit={(event) => {
            event.preventDefault();
            onSignedIn();
          }}
        >
          {login ? (
            <>
              <Field label={t('email')} type="email" autoComplete="email" />
              <Field label={t('password')} type="password" autoComplete="current-password" />
              <Link className="lnk" href="/account">
                {t('forgot')}
              </Link>
            </>
          ) : (
            <>
              <Field label={t('full-name')} autoComplete="name" />
              <Field label={t('email')} type="email" autoComplete="email" />
              <Field
                label={t('password')}
                type="password"
                autoComplete="new-password"
                hint={t('password-hint')}
              />
              <p className="legal">
                {t.rich('agree-account', legalLinks)}
                <EnglishOnlyLinks />
              </p>
            </>
          )}
          <div className="infob">
            <Icon name="info" />
            <span>{t('cart-kept')}</span>
          </div>
          <div>
            <button className="btn" type="submit">
              {login ? t('log-in-continue') : t('create-continue')}
            </button>
          </div>
        </form>
      </div>
    </section>
  );
}

/** How many of each cart item can be bought now, from a fresh read of the API's cart. */
async function readStockLeft(): Promise<Readonly<Record<string, number>> | null> {
  const read = await api.readCart();
  const cart = read.kind === 'ok' ? liveCartOf(read.value, null) : null;
  if (cart === null) return null;
  // A line the cart lists as not buyable has none left; a buyable one without a low-stock count
  // has more than the buyer asked for (the page then says only that stock changed).
  return Object.fromEntries([
    ...cart.unavailable.map((line) => [line.key, 0] as const),
    ...Object.keys(cart.cart).map(
      (key) => [key, cart.source.items[key]?.lowStock ?? Number.MAX_SAFE_INTEGER] as const,
    ),
  ]);
}
