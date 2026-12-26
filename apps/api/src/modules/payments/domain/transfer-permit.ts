import type { Temporal } from '@mondapac/shared-kernel';

// The one-time permit of a transfer above the Market's limit (accounting 0.4; design 4.7): an
// admin named what they checked, for this one key, seller, amount and payout account. It opens
// nothing else, and it is never changed.

/** What the admin checked, a closed list (`transfer_permits_reason_code_check` is the same rule). */
export const TRANSFER_PERMIT_REASONS = [
  'order-checked',
  'buyer-confirmed',
  'seller-confirmed',
] as const;
export type TransferPermitReason = (typeof TRANSFER_PERMIT_REASONS)[number];

export const isTransferPermitReason = (value: unknown): value is TransferPermitReason =>
  (TRANSFER_PERMIT_REASONS as readonly unknown[]).includes(value);

export interface TransferPermit {
  readonly id: string;
  readonly instructionKey: string;
  readonly sellerId: string;
  readonly amountMinor: bigint;
  readonly currency: string;
  /** The Market's limit per transfer when it was granted. */
  readonly limitMinor: bigint;
  readonly reason: TransferPermitReason;
  /** The payout account it was granted for, and the keyed hash of its bank account. */
  readonly accountRef: string;
  readonly externalAccountHmac: string;
  readonly grantedBy: string;
  readonly grantedAt: Temporal.Instant;
}

/** Whether the permit is for exactly this transfer; the bank account is compared live, apart. */
export const permitsTransfer = (
  permit: TransferPermit,
  request: { readonly sellerId: string; readonly amountMinor: bigint; readonly currency: string },
  accountRef: string,
): boolean =>
  permit.sellerId === request.sellerId &&
  permit.amountMinor === request.amountMinor &&
  permit.currency === request.currency &&
  permit.accountRef === accountRef;
