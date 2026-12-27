import { stripeKeysFrom } from '../../../platform/stripe/stripe-keys';

// Violation (stripe-keys-only-in-the-stripe-adapters): only the adapters that call Stripe read its
// keys (ADR-0080 decision 9).
export const violation = stripeKeysFrom;
