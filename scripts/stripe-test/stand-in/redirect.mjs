// Loaded with `node --import` into the API, the worker and the event forwarder while the local Stripe
// stand-in runs (scripts/pilot-stand-in.bat): every call to api.stripe.com goes to the stand-in on this
// machine instead, so none can reach Stripe. The application's own code knows nothing of it.
import { STAND_IN_ORIGIN, STAND_IN_SECRET_KEY } from './names.mjs';

const STRIPE = 'https://api.stripe.com/';
const realFetch = globalThis.fetch;

globalThis.fetch = async (input, init) => {
  const url = input instanceof Request ? input.url : String(input);
  if (!url.startsWith(STRIPE)) return realFetch(input, init);
  const request = new Request(input, init);
  // A real key stays on this side: the stand-in would refuse it, and nothing may even see it.
  if (request.headers.get('authorization') !== `Bearer ${STAND_IN_SECRET_KEY}`)
    throw new Error('The Stripe stand-in is on, but STRIPE_SECRET_KEY is another key');
  return realFetch(new Request(`${STAND_IN_ORIGIN}/${url.slice(STRIPE.length)}`, request));
};
