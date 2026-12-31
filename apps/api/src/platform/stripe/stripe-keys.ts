import type { AppConfig } from '../config/app-config';
import type { Connections } from '../connections/connections';
import { isLiveStripeKey } from '../config/stripe-mode';

/**
 * The Stripe keys that count now, from the Connections page or the server's environment (ADR-0080).
 * Ask at each call and keep nothing. Holds secrets: never log.
 */
export interface StripeKeys {
  /** Null: no call to Stripe is made. */
  readonly secretKey: () => string | null;
  /** Null: no card payment is started. */
  readonly paymentMethodConfiguration: () => string | null;
  /**
   * What the browser's card fields need. `unknown`: this server holds no key, or not the browser's
   * half, so whoever shows the fields may know them from its own environment. `off`: an admin took the
   * keys away, or they cannot be read now; no other value may take their place.
   */
  readonly browserKeys: () => StripeBrowserKeys;
}

export type StripeBrowserKeys =
  | {
      readonly state: 'ready';
      readonly publishableKey: string;
      readonly paymentMethodConfiguration: string;
    }
  | { readonly state: 'unknown' | 'off' };

/** A key, or how to get the one that counts now. */
export type StripeKeySource = string | null | (() => string | null);

export const stripeKeyNow = (source: StripeKeySource): string | null =>
  typeof source === 'function' ? source() : source;

/** A set of the other mode than the server's (`STRIPE_MODE`) counts as taken away: nothing is sent with it. */
export function stripeKeysFrom(
  connections: Pick<Connections, 'siteStateOf'>,
  { stripeLiveMode }: Pick<AppConfig, 'stripeLiveMode'>,
): StripeKeys {
  const value = (field: string): string | null => {
    const state = connections.siteStateOf('stripe');
    if (state.source === 'none' || !state.values.has('secret-key')) return null;
    if (isLiveStripeKey(state.values.get('secret-key')) !== stripeLiveMode) return null;
    return state.values.has(field) ? state.values.get(field) : null;
  };
  return {
    secretKey: () => value('secret-key'),
    paymentMethodConfiguration: () => value('payment-method-configuration'),
    browserKeys: () => {
      const state = connections.siteStateOf('stripe');
      if (state.source === 'none') return { state: state.reason === 'not-set' ? 'unknown' : 'off' };
      const { values } = state;
      if (!values.has('publishable-key') || !values.has('payment-method-configuration')) {
        return { state: 'unknown' };
      }
      const publishableKey = values.get('publishable-key');
      if (value('secret-key') === null || isLiveStripeKey(publishableKey) !== stripeLiveMode) {
        return { state: 'off' };
      }
      return {
        state: 'ready',
        publishableKey,
        paymentMethodConfiguration: values.get('payment-method-configuration'),
      };
    },
  };
}
