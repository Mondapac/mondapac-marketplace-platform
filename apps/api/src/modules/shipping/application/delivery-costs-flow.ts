import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { MAX_DELIVERY_COST_IDS } from '../contracts/shipping.facade';
import { chargedDeliveryOf, courierFeesOf } from '../domain/courier-invoice-cost';
import { deliveryCostView, type DeliveryCostView } from '../domain/delivery-cost';
import type { ShippingDependencies } from './shipping-dependencies';

export type DeliveryCostsFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'validation.failed' }
  | { readonly code: 'shipping.unavailable' };

/**
 * `delivery-costs-of`: what the platform paid fleets beyond the buyer's quote, for some seller
 * orders of an admin list. The ids are checked, deduplicated and capped; the ledger is read in one
 * read-only unit (three queries) and only a seller order with a fallback, a fee or a charge is answered. The
 * key check is the use case's rule.
 */
export async function readDeliveryCosts(
  deps: Pick<ShippingDependencies, 'unitOfWork' | 'ledger'>,
  context: CallContext,
  input: { readonly sellerOrderIds: unknown },
): Promise<Result<ReadonlyMap<Id<'SellerOrder'>, DeliveryCostView>, DeliveryCostsFailure>> {
  const raw = input?.sellerOrderIds;
  if (!Array.isArray(raw)) return err({ code: 'validation.failed' });
  const asked = new Set<Id<'SellerOrder'>>();
  for (const value of raw as unknown[]) {
    const parsed = typeof value === 'string' ? parseId<'SellerOrder'>(value) : null;
    if (parsed === null || !parsed.ok) return err({ code: 'validation.failed' });
    asked.add(parsed.value);
  }
  if (asked.size > MAX_DELIVERY_COST_IDS) return err({ code: 'validation.failed' });
  if (asked.size === 0) return ok(new Map());
  const { market } = context;
  const read = await deps.unitOfWork.run(
    market,
    async () => {
      const [costs, charges] = await Promise.all([
        deps.ledger.costsOf(market, [...asked]),
        deps.ledger.chargesOf(market, [...asked]),
      ]);
      return ok({ ...costs, charges });
    },
    { readOnly: true },
  );
  if (!read.ok) return err({ code: 'shipping.unavailable' });
  const { fallbacks, feesByReason, charges } = read.value;
  const answer = new Map<Id<'SellerOrder'>, DeliveryCostView>();
  for (const id of asked) {
    const fallback = fallbacks.get(id) ?? null;
    const told = charges.get(id) ?? [];
    const paid = courierFeesOf(feesByReason.get(id) ?? [], [], told);
    const charged = chargedDeliveryOf(told, []);
    if (fallback !== null || paid !== null || charged !== null) {
      answer.set(id, deliveryCostView(id, fallback, paid, charged));
    }
  }
  return ok(answer);
}
