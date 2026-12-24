import { Temporal } from '@mondapac/shared-kernel';
import type { BalanceTransactionFee } from '../application/ports/stripe-intent-reader';

const TXN_ID = /^txn_[A-Za-z0-9_]{1,200}$/;
const CURRENCY = /^[a-z]{3}$/;
/** Unix seconds Stripe can send: 2000-01-01 to 2100-01-01. */
const MIN_SECONDS = 946_684_800;
const MAX_SECONDS = 4_102_444_800;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const isMinor = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

/**
 * The fee on a Stripe balance transaction, or null when it cannot be understood: a negative fee
 * (money given back, which Australia never showed in test mode), or lines that do not add up to
 * the fee in its own currency. `fee` holds the tax; the line of type `tax` states it (F-1).
 */
export function balanceTransactionFee(value: unknown): BalanceTransactionFee | null {
  if (
    !isObject(value) ||
    value.object !== 'balance_transaction' ||
    typeof value.id !== 'string' ||
    !TXN_ID.test(value.id) ||
    typeof value.currency !== 'string' ||
    !CURRENCY.test(value.currency) ||
    !isMinor(value.fee) ||
    !isMinor(value.created) ||
    value.created < MIN_SECONDS ||
    value.created > MAX_SECONDS ||
    !Array.isArray(value.fee_details)
  ) {
    return null;
  }
  let sum = 0n;
  let tax: bigint | null = null;
  for (const line of value.fee_details as unknown[]) {
    if (!isObject(line) || !isMinor(line.amount) || line.currency !== value.currency) return null;
    sum += BigInt(line.amount);
    if (line.type === 'tax') tax = (tax ?? 0n) + BigInt(line.amount);
  }
  if (sum !== BigInt(value.fee)) return null;
  return {
    ref: value.id,
    amount: BigInt(value.fee),
    tax,
    currency: value.currency,
    createdAt: Temporal.Instant.fromEpochMilliseconds(value.created * 1000),
  };
}
