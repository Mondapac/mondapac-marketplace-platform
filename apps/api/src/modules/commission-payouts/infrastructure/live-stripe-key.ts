/**
 * Whether the Stripe secret key is not a test-mode key. A missing key is not live. The boot config
 * and the Connections page refuse a live key today; the payout run asks this too, in case that ever
 * changes first.
 */
export const isLiveStripeKey = (key: string | null): boolean =>
  key !== null && !/^(sk|rk)_test_/.test(key);
