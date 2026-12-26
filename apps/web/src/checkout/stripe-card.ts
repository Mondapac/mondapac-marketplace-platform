'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { platformLanguage } from '@mondapac/ui/languages';
import { DEFAULT_LOCALE, languageTag } from '../i18n/locale.ts';
import { browser } from '../account/social-sign-in.tsx';
import { googleScriptInDocument } from '../one-tap/google-script.ts';
import type { Money } from '../storefront/types.ts';
import { cardScript } from './stripe-stand-in.ts';

// The Card tile's fields: Stripe's Payment Element, loaded from js.stripe.com (Stripe requires
// that origin) with a test-mode publishable key. The card number, expiry and security code are
// typed into Stripe's own frames; this page only gets a confirmation token (`ctoken_...`), which
// Pay sends to the server. The amount follows the total; capture is manual (ordering captures
// once the seller accepts). Only the types used here are declared, so no Stripe package is added.

/** The Payment Element's tabs that are a wallet: it gives the buyer's name itself. Any other tab
 * (the card, or a method the configuration adds later) keeps the name on the card. */
const WALLETS: ReadonlySet<string> = new Set(['apple_pay', 'google_pay']);
/** How long Pay waits for Stripe to make the token before it says the payment failed. */
const TOKEN_TIMEOUT_MS = 30_000;

interface StripeError {
  readonly type?: string;
  readonly code?: string;
  readonly message?: string;
}
interface StripeElement {
  mount(target: HTMLElement): void;
  destroy(): void;
  focus(): void;
  on(event: 'ready' | 'loaderror', handler: () => void): void;
  on(
    event: 'change',
    handler: (event: { readonly value?: { readonly type?: unknown } }) => void,
  ): void;
}
interface StripeElements {
  create(type: 'payment', options: Record<string, unknown>): StripeElement;
  update(options: Record<string, unknown>): void;
  submit(): Promise<{ readonly error?: StripeError }>;
}
interface StripeJs {
  elements(options: Record<string, unknown>): StripeElements;
  createConfirmationToken(options: {
    readonly elements: StripeElements;
    readonly params: Record<string, unknown>;
  }): Promise<{
    readonly confirmationToken?: { readonly id: string };
    readonly error?: StripeError;
  }>;
  handleNextAction(options: { readonly clientSecret: string }): Promise<{
    readonly paymentIntent?: { readonly status: string };
    readonly error?: StripeError;
  }>;
}
type StripeFactory = (publishableKey: string) => StripeJs;

/**
 * What the bank's check (Stripe's handleNextAction) means for the buyer. `ok` once the card holds
 * the money (capture is manual: `requires_capture`); `declined` when the bank refused the card or
 * the buyer failed the check (Stripe answers a failed 3D Secure as an `invalid_request_error` with
 * the code `payment_intent_authentication_failure`, not as a card error); `failed` otherwise.
 */
export function nextActionAnswer(done: {
  readonly paymentIntent?: { readonly status: string };
  readonly error?: StripeError;
}): 'ok' | 'declined' | 'failed' {
  if (done.error) {
    return done.error.type === 'card_error' ||
      done.error.code === 'payment_intent_authentication_failure'
      ? 'declined'
      : 'failed';
  }
  const status = done.paymentIntent?.status;
  // Any status other than `requires_capture` (a misconfigured intent included) is not a hold this
  // page can count on.
  if (status === 'requires_capture') return 'ok';
  return status === 'requires_payment_method' || status === 'canceled' ? 'declined' : 'failed';
}

declare global {
  interface Window {
    Stripe?: StripeFactory;
  }
}

let loading: Promise<StripeFactory> | null = null;

const RELOADED = 'mp-card-reload';

/**
 * No card field is ever shown in a document that loaded Google's One Tap script (PCI DSS 4.0 6.4.3).
 * Checkout is a document of its own, so this never happens; should it all the same, the page loads
 * again once, which gives a clean document, and after that the fields fail. False: all is well.
 */
function besideGoogle(): 'reloading' | 'refused' | false {
  let store: Storage;
  try {
    store = window.sessionStorage;
    if (!googleScriptInDocument()) {
      store.removeItem(RELOADED);
      return false;
    }
    if (store.getItem(RELOADED) !== null) return 'refused';
    store.setItem(RELOADED, '1');
  } catch {
    // Without a memory of the reload it could go on for ever.
    return googleScriptInDocument() ? 'refused' : false;
  }
  browser.reload();
  return 'reloading';
}

/** Loads Stripe.js once per page; a failed load can be tried again. */
function loadStripe(publishableKey: string): Promise<StripeFactory> {
  const beside = besideGoogle();
  if (beside === 'reloading') return new Promise(() => undefined);
  if (beside === 'refused') return Promise.reject(new Error('Another script is in this document'));
  if (window.Stripe) return Promise.resolve(window.Stripe);
  loading ??= new Promise<StripeFactory>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = cardScript(publishableKey);
    script.async = true;
    const fail = () => {
      loading = null;
      script.remove();
      reject(new Error('Stripe.js did not load'));
    };
    script.onload = () => (window.Stripe ? resolve(window.Stripe) : fail());
    script.onerror = fail;
    document.head.append(script);
  });
  return loading;
}

export type CardFieldsState = 'loading' | 'ready' | 'failed';

/** The result of turning the card fields into a token. */
export type CardToken =
  | { readonly kind: 'token'; readonly id: string }
  /** Stripe shows what to fix inside its fields. */
  | { readonly kind: 'invalid' }
  | { readonly kind: 'failed' };

/** The page's colours for Stripe's frames, read from the storefront tokens. */
function appearance(): Record<string, unknown> {
  const css = getComputedStyle(document.documentElement);
  const token = (name: string) => css.getPropertyValue(name).trim() || undefined;
  return {
    theme: 'stripe',
    variables: {
      colorPrimary: token('--sf-teal'),
      colorText: token('--sf-ink'),
      colorDanger: token('--sf-error'),
      borderRadius: '10px',
    },
  };
}

/** What the card fields need from the Card tile's setup: the key and the API's `pmc_`. */
export interface StripeCardKeys {
  readonly publishableKey: string;
  readonly paymentMethodConfiguration: string;
  /** The Market's country: the field starts there instead of where Stripe guesses the buyer is. */
  readonly country?: string;
}

/**
 * The language of Stripe's own texts in the card fields: the page's where Stripe has it, English
 * otherwise (Persian and Hindi). The registry says which (`stripeCardSupported`); its codes are
 * Stripe's too. Stripe lays its fields out in the direction of that language.
 */
export function stripeLocale(locale: string): string {
  const entry = platformLanguage(languageTag(locale));
  return entry?.stripeCardSupported === true ? entry.code : DEFAULT_LOCALE;
}

/**
 * Mounts the Payment Element (cards, and Apple Pay or Google Pay where the buyer's browser offers
 * them) into the returned ref while `keys` is set, and turns it into a confirmation token on Pay.
 * A wallet is a card to Stripe: its token carries the card behind it, so the API's brand check,
 * manual capture and 3D Secure handling apply unchanged. The fields use
 * the API's payment method configuration, never their own list of types: the API's PaymentIntent
 * uses that configuration with automatic payment methods, and Stripe refuses (400) a confirmation
 * token collected under `paymentMethodTypes` for such an intent (BUG-040).
 */
export function useStripeCard(keys: StripeCardKeys | null, total: Money | null, locale: string) {
  const fieldLocale = stripeLocale(locale);
  const publishableKey = keys?.publishableKey ?? null;
  const paymentMethodConfiguration = keys?.paymentMethodConfiguration ?? null;
  const country = keys?.country ?? null;
  const target = useRef<HTMLDivElement>(null);
  const stripe = useRef<{
    js: StripeJs;
    elements: StripeElements;
    element: StripeElement;
  } | null>(null);
  const [state, setState] = useState<CardFieldsState>('loading');
  const [attempt, setAttempt] = useState(0);
  // Apple Pay or Google Pay is the chosen tab: the wallet gives the name, so the page asks none.
  const [wallet, setWallet] = useState(false);
  // The fields mount with the total of the moment (also after a switch back to Card or a retry);
  // later totals update them (below).
  const latest = useRef(total);
  latest.current = total;

  useEffect(() => {
    if (publishableKey === null || paymentMethodConfiguration === null) return;
    let element: StripeElement | null = null;
    let live = true;
    setState('loading');
    setWallet(false);
    loadStripe(publishableKey).then(
      (factory) => {
        const node = target.current;
        const amount = latest.current;
        if (!live || !node || !amount) return;
        const js = factory(publishableKey);
        const elements = js.elements({
          mode: 'payment',
          amount: amount.amount,
          currency: amount.currency.toLowerCase(),
          captureMethod: 'manual',
          paymentMethodConfiguration,
          appearance: appearance(),
          // Always named: without it Stripe follows the browser's language, not the page's.
          locale: fieldLocale,
        });
        element = elements.create('payment', {
          layout: 'tabs',
          wallets: { applePay: 'auto', googlePay: 'auto' },
          // The country starts on the Market's (BUG-F11): Stripe's own guess follows the buyer's network.
          ...(country === null
            ? {}
            : { defaultValues: { billingDetails: { address: { country } } } }),
        });
        element.on('ready', () => live && setState('ready'));
        element.on('change', (event) => {
          const type = event.value?.type;
          if (live && typeof type === 'string') setWallet(WALLETS.has(type));
        });
        element.on('loaderror', () => live && setState('failed'));
        element.mount(node);
        stripe.current = { js, elements, element };
      },
      () => live && setState('failed'),
    );
    return () => {
      live = false;
      element?.destroy();
      stripe.current = null;
    };
  }, [publishableKey, paymentMethodConfiguration, country, fieldLocale, attempt]);

  const amount = total?.amount;
  const currency = total?.currency;
  useEffect(() => {
    if (amount === undefined || currency === undefined) return;
    stripe.current?.elements.update({ amount, currency: currency.toLowerCase() });
  }, [amount, currency]);

  /** `name` is the name on the card; null for a wallet, which gives its own billing details. */
  const tokenize = useCallback(async (name: string | null): Promise<CardToken> => {
    const current = stripe.current;
    if (!current) return { kind: 'failed' };
    const make = async (): Promise<CardToken> => {
      const submitted = await current.elements.submit();
      if (submitted.error) return { kind: 'invalid' };
      const made = await current.js.createConfirmationToken({
        elements: current.elements,
        params: name === null ? {} : { payment_method_data: { billing_details: { name } } },
      });
      if (made.confirmationToken) return { kind: 'token', id: made.confirmationToken.id };
      return made.error?.type === 'validation_error' ? { kind: 'invalid' } : { kind: 'failed' };
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<CardToken>((resolve) => {
      timer = setTimeout(() => resolve({ kind: 'failed' }), TOKEN_TIMEOUT_MS);
    });
    try {
      return await Promise.race([make(), late]);
    } catch {
      return { kind: 'failed' };
    } finally {
      clearTimeout(timer);
    }
  }, []);

  /**
   * The bank's check of a card that needs one (3D Secure), in Stripe's own frame. `ok` once the
   * card holds the money (capture is manual, so the intent waits for capture); `declined` when
   * the bank or the buyer refused it; `failed` for anything else. The secret is used here only: never stored or logged.
   */
  const handleNextAction = useCallback(
    async (clientSecret: string): Promise<'ok' | 'declined' | 'failed'> => {
      const current = stripe.current;
      if (!current) return 'failed';
      try {
        return nextActionAnswer(await current.js.handleNextAction({ clientSecret }));
      } catch {
        return 'failed';
      }
    },
    [],
  );

  /** Puts the focus in Stripe's fields, where Stripe shows what to fix. */
  const focus = useCallback(() => stripe.current?.element.focus(), []);

  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  return { target, state, wallet, tokenize, handleNextAction, retry, focus };
}
