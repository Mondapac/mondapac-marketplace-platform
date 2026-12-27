/** What applying one `payments.transfer-changed.v1` can end in. */
export type TransferEventFailure =
  { readonly code: 'validation.failed' } | { readonly code: 'commission-payouts.try-again' };

export type TransferEventOutcome =
  | 'paid'
  | 'failed'
  | 'unchanged'
  | 'alerted'
  /** A transfer that arrived after its payout was given up is in the journal. */
  | 'late-posted'
  | 'already-handled';
