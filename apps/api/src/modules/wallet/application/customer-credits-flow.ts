import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type {
  AdminCustomerCredits,
  AdminCustomersWithCredit,
  WalletFailure,
} from '../contracts/wallet.facade';
import { isActingAs } from './settings-flow';
import type { WalletDependencies } from './wallet-dependencies';
import { gate } from './wallet-flow';

// The credit of many customers at once, for the admin Customers list and its export: the cached
// balance the customer page shows, a page (or an export chunk) at a time.

/** Customers one call may name: a page of a list or a chunk of an export. */
export const CUSTOMER_CREDITS_MAX = 500;

function isPlatformAdmin(context: CallContext): boolean {
  const { actor } = context;
  return (
    actor.kind === 'authenticated' &&
    actor.population === 'admin' &&
    actor.sellerId === null &&
    !isActingAs(context)
  );
}

export async function customerCredits(
  deps: WalletDependencies,
  context: CallContext,
  customerAccountIds: readonly Id<'Account'>[],
): Promise<Result<AdminCustomerCredits, WalletFailure>> {
  if (!isPlatformAdmin(context)) return err({ code: 'access.denied' });
  if (customerAccountIds.length > CUSTOMER_CREDITS_MAX) {
    return err({
      code: 'validation.failed',
      fields: [{ path: 'customerAccountIds', code: 'range' }],
    });
  }
  const { market } = context;
  const policy = deps.policy.settings(market);
  if (policy === null) return err({ code: 'wallet.unavailable' });
  return deps.unitOfWork.run<AdminCustomerCredits, WalletFailure>(
    market,
    async () => {
      const refusal = await gate(deps, context, 'read');
      if (refusal !== null) return err(refusal);
      const held = await deps.wallet.availableOf(market, customerAccountIds);
      return ok({
        currency: policy.currency,
        availableMinor: new Map(customerAccountIds.map((id) => [id, held.get(id) ?? 0n] as const)),
      });
    },
    { readOnly: true },
  );
}

export async function customersWithCredit(
  deps: WalletDependencies,
  context: CallContext,
  limit: number,
): Promise<Result<AdminCustomersWithCredit, WalletFailure>> {
  if (!isPlatformAdmin(context)) return err({ code: 'access.denied' });
  const { market } = context;
  if (deps.policy.settings(market) === null) return err({ code: 'wallet.unavailable' });
  return deps.unitOfWork.run<AdminCustomersWithCredit, WalletFailure>(
    market,
    async () => {
      const refusal = await gate(deps, context, 'read');
      if (refusal !== null) return err(refusal);
      const found = await deps.wallet.customersWithCredit(market, limit + 1);
      return ok({ customerAccountIds: found.slice(0, limit), more: found.length > limit });
    },
    { readOnly: true },
  );
}
