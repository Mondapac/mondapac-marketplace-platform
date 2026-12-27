/**
 * What the browser needs to show the card fields of checkout. `unknown`: this server has none to give,
 * so the storefront may use its own environment's. `off`: the keys were taken away or cannot be read
 * now; no card is taken, whatever another environment holds.
 */
export type CardForm =
  | {
      readonly state: 'ready';
      readonly publishableKey: string;
      readonly paymentMethodConfiguration: string;
    }
  | { readonly state: 'unknown' | 'off' };

export interface CardFormKeys {
  now(): CardForm;
}

export const CARD_FORM_KEYS = Symbol('CARD_FORM_KEYS');
