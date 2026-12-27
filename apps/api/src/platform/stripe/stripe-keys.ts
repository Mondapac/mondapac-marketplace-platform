import type { Connections } from '../connections/connections';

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

export function stripeKeysFrom(connections: Pick<Connections, 'siteStateOf'>): StripeKeys {
  const value = (field: string): string | null => {
    const state = connections.siteStateOf('stripe');
    return state.source !== 'none' && state.values.has(field) ? state.values.get(field) : null;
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
      return {
        state: 'ready',
        publishableKey: values.get('publishable-key'),
        paymentMethodConfiguration: values.get('payment-method-configuration'),
      };
    },
  };
}
