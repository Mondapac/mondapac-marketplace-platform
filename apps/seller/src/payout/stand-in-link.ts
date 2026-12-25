/**
 * Where a payout link leads. In development the local Stripe stand-in (scripts/stripe-test/stand-in)
 * answers links under `/stand-in/`, which Stripe never makes: they open its page on this machine. A
 * production build replaces NODE_ENV, so it always opens the address the API returned.
 */
export function payoutLinkTarget(url: string): string {
  const standIn = 'https://connect.stripe.com/stand-in/';
  return process.env.NODE_ENV === 'development' && url.startsWith(standIn)
    ? `http://127.0.0.1:4010/connect/${url.slice(standIn.length)}`
    : url;
}
