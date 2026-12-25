// Answer of GET commission-payouts/seller/disputes (package 8b, widened by the seller panel
// upgrade 0.4, condition R20): a reason category of our own closed list and the seller's own
// deadline. The bank's reason code or date, a provider id and buyer data are never on the route.

/** The reason categories the panel has words for; any other value reads as `other`. */
export const DISPUTE_REASONS = [
  'not-received',
  'not-as-described',
  'payment-not-recognised',
  'refund-not-received',
  'charged-twice',
  'other',
] as const;
export type DisputeReason = (typeof DISPUTE_REASONS)[number];

export interface OwnDispute {
  readonly sellerOrderId: string;
  readonly orderId: string;
  /** When the dispute began to hold this seller order. */
  readonly since: string;
  /** The dispute still holds the money of this seller order. */
  readonly open: boolean;
  /** What was taken from the seller after the decision, minor units; null when nothing was. */
  readonly recoveredAmount: { readonly amountMinor: string; readonly currency: string } | null;
  /** Null once closed, and for a member who may not see the earnings. */
  readonly reasonCategory: DisputeReason | null;
  /** Until when the seller should contact us; null when nothing is asked of them. */
  readonly sellerDeadline: string | null;
  /** That moment was over when the page was read (decided on the server, one clock). */
  readonly deadlinePassed: boolean;
}

export interface OwnDisputes {
  readonly disputes: readonly (Omit<
    OwnDispute,
    'reasonCategory' | 'sellerDeadline' | 'deadlinePassed'
  > & {
    readonly reasonCategory?: string | null;
    readonly sellerDeadline?: string | null;
  })[];
}
