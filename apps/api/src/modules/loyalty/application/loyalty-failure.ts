export type LoyaltyFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'validation.failed' }
  /** Another module could not answer now. */
  | { readonly code: 'loyalty.unavailable' };
