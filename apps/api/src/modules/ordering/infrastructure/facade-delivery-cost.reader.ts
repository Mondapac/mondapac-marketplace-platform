import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { ShippingFacade } from '../../shipping';
import type { DeliveryCostExtra } from '../domain/admin-delivery-cost-list';
import type {
  DeliveryCostAnswer,
  DeliveryCostReader,
} from '../application/ports/delivery-cost.reader';

/** A new answer each time: a shared Map could be changed by one caller for every other. */
const notAvailable = (): DeliveryCostAnswer => ({ available: false, costs: new Map() });

/**
 * {@link DeliveryCostReader} over shipping's `deliveryCostsOf`: ONE call with the distinct ids of
 * the page (a page holds at most 100, shipping's cap). shipping's `access.denied` is the expected
 * answer for an admin without `shipping.carrier-delivery.view` (not available); `validation.failed`
 * and `shipping.unavailable` throw, and the caller shows no costs. Only the ids asked for are kept.
 */
export class FacadeDeliveryCostReader implements DeliveryCostReader {
  constructor(private readonly shipping: ShippingFacade) {}

  async costsOf(
    context: CallContext,
    sellerOrderIds: readonly Id<'SellerOrder'>[],
  ): Promise<DeliveryCostAnswer> {
    const requested = new Set(sellerOrderIds);
    if (requested.size === 0) return { available: true, costs: new Map() };
    const answer = await this.shipping.deliveryCostsOf(context, [...requested]);
    if (!answer.ok) {
      if (answer.error.code === 'access.denied') return notAvailable();
      throw new Error(`shipping.deliveryCostsOf: ${answer.error.code}`);
    }
    const costs = new Map<Id<'SellerOrder'>, DeliveryCostExtra>();
    for (const [sellerOrderId, value] of answer.value) {
      if (!requested.has(sellerOrderId)) continue;
      costs.set(sellerOrderId, {
        fallbackFleet: value.fallbackFleet,
        bookedPrice: value.bookedPrice,
        absorbed: value.absorbed,
        capMinor: value.capMinor,
        overCap: value.overCap,
        feesPaid: value.feesPaid,
        chargedPrice: value.chargedPrice,
        chargedOther: value.chargedOther,
      });
    }
    return { available: true, costs };
  }
}
