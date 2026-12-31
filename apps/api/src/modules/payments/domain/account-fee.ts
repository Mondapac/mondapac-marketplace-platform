import type { Temporal } from '@mondapac/shared-kernel';

// Stripe's own bills on the platform account (payments.md 4.10): the Connect fees, the fee for
// answering a dispute, Smart Disputes. They name no payment and no dispute, so no order carries them.

/** Stripe's types of balance transactions that are a bill of its own. */
export const ACCOUNT_FEE_TYPES = ['stripe_fee', 'stripe_fx_fee', 'tax_fee'] as const;
export type AccountFeeType = (typeof ACCOUNT_FEE_TYPES)[number];

export type AccountFeeKind =
  'connect' | 'currency-conversion' | 'dispute-countered' | 'other' | 'smart-disputes' | 'tax';

/** One bill as Stripe states it. */
export interface AccountFeeEntry {
  /** txn_... */
  readonly id: string;
  readonly kind: AccountFeeKind;
  /** Minor units, the tax included; below zero when Stripe gave it back. */
  readonly costMinor: bigint;
  /** The tax Stripe states inside `costMinor`, of the same sign; null when it states none. */
  readonly taxMinor: bigint | null;
  /** Upper-case ISO 4217 of the Stripe balance. */
  readonly currency: string;
  readonly createdAt: Temporal.Instant;
}

/** Stripe names a bill only in its text; an unknown one is `other` and counts all the same. */
export function accountFeeKindOf(type: AccountFeeType, description: unknown): AccountFeeKind {
  if (type === 'tax_fee') return 'tax';
  if (type === 'stripe_fx_fee') return 'currency-conversion';
  const text = typeof description === 'string' ? description : '';
  if (/smart disputes?/i.test(text)) return 'smart-disputes';
  if (/countered/i.test(text)) return 'dispute-countered';
  return /connect/i.test(text) ? 'connect' : 'other';
}
