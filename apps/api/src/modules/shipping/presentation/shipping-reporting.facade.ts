import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { DeliveriesChangedQuery } from '../application/use-cases/deliveries-changed.use-case';
import type { DeliveryRegionsQuery } from '../application/use-cases/delivery-regions.use-case';
import type { DeliveryReportCostsQuery } from '../application/use-cases/delivery-report-costs.use-case';
import type {
  DeliveryChangesWindow,
  ShippingReportingFacade,
} from '../contracts/shipping-reporting.facade';

/** Passes the caller's `CallContext` unchanged to one use case each, so the gate runs. */
export class ShippingReportingFacadeImplementation implements ShippingReportingFacade {
  constructor(
    private readonly regions: DeliveryRegionsQuery,
    private readonly costs: DeliveryReportCostsQuery,
    private readonly changes: DeliveriesChangedQuery,
  ) {}

  deliveryRegions(
    context: CallContext,
    request: {
      readonly quoteIds: readonly string[];
      readonly pickupSellerIds: readonly Id<'Seller'>[];
    },
  ) {
    return this.regions.execute(context, {
      quoteIds: request?.quoteIds,
      pickupSellerIds: request?.pickupSellerIds,
    });
  }

  deliveryReportCosts(
    context: CallContext,
    request: { readonly sellerOrderIds: readonly Id<'SellerOrder'>[] },
  ) {
    return this.costs.execute(context, { sellerOrderIds: request?.sellerOrderIds });
  }

  deliveriesChanged(
    context: CallContext,
    request: {
      readonly window: DeliveryChangesWindow;
      readonly after: string | null;
      readonly limit: number;
    },
  ) {
    return this.changes.execute(context, {
      window: request?.window,
      after: request?.after,
      limit: request?.limit,
    });
  }
}
