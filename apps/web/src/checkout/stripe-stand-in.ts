// The local Stripe stand-in (scripts/stripe-test/stand-in), for a developer or owner whose network
// Stripe does not serve. It works in `next dev` only: in a production build NODE_ENV is never
// `development`, so the card fields are always Stripe's own, and the CSP names this origin nowhere.

export const STRIPE_JS = 'https://js.stripe.com/v3/';
export const STAND_IN_ORIGIN = 'http://127.0.0.1:4010';
/** The fixed key scripts/stripe-test/stand-in/names.mjs gives; Stripe knows no such key. */
const STAND_IN_KEY = 'pk_test_LOCALSTANDIN0000';

/** The script that draws the card fields for a key: Stripe's own, for every real key. */
export function cardScript(publishableKey: string): string {
  return process.env.NODE_ENV === 'development' && publishableKey === STAND_IN_KEY
    ? `${STAND_IN_ORIGIN}/card-fields.js`
    : STRIPE_JS;
}
