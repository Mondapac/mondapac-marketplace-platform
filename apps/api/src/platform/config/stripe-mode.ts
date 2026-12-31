/** Whether a Stripe secret, restricted or publishable key is not a test-mode one. A missing key is not live. */
export const isLiveStripeKey = (key: string | null): boolean =>
  key !== null && !/^(sk|rk|pk)_test_/.test(key);

/** A secret key, or a restricted one with the rights docs/security/runbooks/stripe-live.md names. */
export const isStripeApiKey = (key: string): boolean => /^(sk|rk)_(test|live)_/.test(key);

/**
 * Real payouts to sellers stay closed in live mode (ADR-0086 decision 4): the mail that tells an owner
 * that the payout account changed (security condition HP-2 of docs/design/domain/payments.md 4.6) is
 * not built. Opening them is a change of its own, with the security review.
 */
export const LIVE_SELLER_PAYOUTS_OPEN: boolean = false;

/** DI token of `AppConfig.stripeLiveMode`, for a module whose application layer compares Stripe's `livemode`. */
export const STRIPE_LIVE_MODE = Symbol('STRIPE_LIVE_MODE');
