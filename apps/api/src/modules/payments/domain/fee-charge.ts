import type { Temporal } from '@mondapac/shared-kernel';

// Stripe's fees (net revenue PR 1.3; payments.md 2.1 and 4.10). A fee is what Stripe took on one of
// its balance transactions: a fact, never a percentage worked out here. The Connect kinds of the
// design come with the job that reads them.

export const FEE_KINDS = ['payment-processing', 'dispute'] as const;
export type FeeKind = (typeof FEE_KINDS)[number];

/** One fee Stripe took; written once per balance transaction and never changed. */
export interface FeeCharge {
  readonly id: string;
  readonly kind: FeeKind;
  readonly orderId: string;
  /** Set for a dispute fee only. */
  readonly disputeId: string | null;
  /** Minor units, above zero, the tax included. */
  readonly amountMinor: bigint;
  /** The tax Stripe states inside the amount; null when it states none (never worked out). */
  readonly taxMinor: bigint | null;
  /** Upper-case ISO 4217 of the Stripe balance. */
  readonly currency: string;
  readonly providerBalanceTxnRef: string;
  readonly chargedAt: Temporal.Instant;
  readonly recordedAt: Temporal.Instant;
}

/** pending: still to read. read: Stripe answered. failed: given up, the fee stays unknown. */
export const FEE_READ_STATES = ['pending', 'read', 'failed'] as const;
export type FeeReadState = (typeof FEE_READ_STATES)[number];

/** A definite refusal from Stripe is tried this many times (about a day) before it is `failed`. */
export const MAX_REFUSED_FEE_READS = 12;
const FIRST_RETRY_SECONDS = 60;
const LAST_RETRY_SECONDS = 6 * 3600;

/** The wait after the n-th attempt: a minute, doubling, at most six hours. */
export const feeRetrySeconds = (attempts: number): number =>
  Math.min(LAST_RETRY_SECONDS, FIRST_RETRY_SECONDS * 2 ** Math.min(20, Math.max(0, attempts - 1)));

/** Whether every fee of an order is known. */
export type OrderFeeState = 'read' | 'waiting' | 'unreadable';

/**
 * An order's fees are `read` when its payment and every dispute that withdrew money were read.
 * `unreadable` wins over `waiting`: once one part can never be known, neither can the order.
 */
export function orderFeeStateOf(
  payment: FeeReadState | null,
  withdrawnDisputes: readonly (FeeReadState | null)[],
): OrderFeeState {
  const parts = [payment, ...withdrawnDisputes];
  if (parts.includes('failed')) return 'unreadable';
  return parts.every((part) => part === 'read') ? 'read' : 'waiting';
}
