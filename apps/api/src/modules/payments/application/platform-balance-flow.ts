import { err, money, ok } from '@mondapac/shared-kernel';
import type { CallContext, Money, Result, Temporal } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';
import type { PaymentsDependencies } from './payments-dependencies';

/** The platform's own money at Stripe in the Market's currency. */
export interface PlatformBalanceView {
  readonly available: Money;
  readonly pending: Money;
  readonly readAt: Temporal.Instant;
}

export type PlatformBalanceFailure = AccessDenied | { readonly code: 'payments.unavailable' };

const UNAVAILABLE = { code: 'payments.unavailable' } as const;

/**
 * `payments.platform-balance`. What cannot be read for certain is `payments.unavailable`, whatever
 * the cause: the caller must never take it for an empty balance.
 */
export async function platformBalance(
  deps: Pick<PaymentsDependencies, 'transferGateway' | 'policy' | 'clock'>,
  { market }: CallContext,
): Promise<Result<PlatformBalanceView, PlatformBalanceFailure>> {
  let currency: string;
  try {
    currency = deps.policy.marketCurrency(market);
  } catch {
    return err(UNAVAILABLE);
  }
  // The instant before the call: the balance is at least this fresh.
  const readAt = deps.clock.now();
  const balance = await deps.transferGateway.readBalance(currency);
  if (!balance.ok) return err(UNAVAILABLE);
  const { availableMinor, pendingMinor } = balance.value;
  return ok({
    available: money(availableMinor, currency),
    pending: money(pendingMinor, currency),
    readAt,
  });
}
