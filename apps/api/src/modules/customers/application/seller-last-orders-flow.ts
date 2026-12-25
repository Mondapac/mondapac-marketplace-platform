import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext, Result } from '@mondapac/shared-kernel';
import type { SellerCustomerDependencies } from './seller-customers-flow';

/** The most sellers one question may name (a cart has at most this many lines). */
export const MAX_SELLERS_ASKED = 100;

/** When the customer last had an order confirmed with each seller asked about; null for never. */
export type SellerLastOrders = ReadonlyMap<Id<'Seller'>, Temporal.Instant | null>;

export type SellerLastOrdersFailure =
  | { readonly code: 'validation.failed' }
  /** The customer's orders per seller are not known (yet): never a guess. */
  | { readonly code: 'customers.customer-unknown' };

/** The sellers of the question, each once; null when it is not a list of 1 to 100 seller ids. */
export function askedSellers(raw: unknown): readonly Id<'Seller'>[] | null {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_SELLERS_ASKED) return null;
  const out = new Set<Id<'Seller'>>();
  for (const item of raw as readonly unknown[]) {
    const parsed = typeof item === 'string' ? parseId<'Seller'>(item) : null;
    if (parsed === null || !parsed.ok) return null;
    out.add(parsed.value);
  }
  return [...out];
}

/**
 * The account's last confirmed order with each of these sellers, from `customers.seller_customers`.
 * "Never ordered here" is only said when it is known: a customer without a directory row, and one
 * whose newest order is not in the per-seller rows yet (the two read models are synced by separate
 * deliveries), are `customers.customer-unknown`. While both are behind, for the moment after a first
 * order, it is still "never": the caller bounds that with its own limit per customer.
 */
export function readSellerLastOrders(
  deps: Pick<SellerCustomerDependencies, 'unitOfWork' | 'readModels' | 'sellerCustomers'>,
  market: MarketContext,
  accountId: Id<'Account'>,
  sellerIds: readonly Id<'Seller'>[],
): Promise<Result<SellerLastOrders, SellerLastOrdersFailure>> {
  return deps.unitOfWork.run<SellerLastOrders, SellerLastOrdersFailure>(
    market,
    async () => {
      if (!(await deps.readModels.hasDirectory(market, accountId))) {
        return err({ code: 'customers.customer-unknown' });
      }
      const newest = (await deps.readModels.findStats(market, accountId))?.lastOrderAt ?? null;
      const bySeller = await deps.sellerCustomers.lastOrdersOfAccount(market, accountId);
      const isCaughtUp =
        newest === null ||
        [...bySeller.values()].some((at) => Temporal.Instant.compare(at, newest) >= 0);
      if (!isCaughtUp) return err({ code: 'customers.customer-unknown' });
      return ok(new Map(sellerIds.map((sellerId) => [sellerId, bySeller.get(sellerId) ?? null])));
    },
    { readOnly: true },
  );
}
