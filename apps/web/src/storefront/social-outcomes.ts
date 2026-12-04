// The outcomes of a Google round trip, as the API's callback names them (identity,
// `SOCIAL_OUTCOMES` in customer-social-sign-in.controller.ts). Shared by the relay, which reads
// them from the API's redirect, and the account page, which shows them.

export const SOCIAL_OUTCOMES = [
  'signed-in',
  'signed-up',
  'linked',
  'link-required',
  'sign-in-required',
  'email-unverified',
  'email-mismatch',
  'already-linked',
  'account-disabled',
  'cancelled',
  'expired',
  'not-configured',
  'failed',
] as const;
export type SocialOutcome = (typeof SOCIAL_OUTCOMES)[number];

export const isSocialOutcome = (value: unknown): value is SocialOutcome =>
  (SOCIAL_OUTCOMES as readonly unknown[]).includes(value);
