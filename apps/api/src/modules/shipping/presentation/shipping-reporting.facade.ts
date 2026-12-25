import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { CourierInvoiceDeliveriesQuery } from '../application/use-cases/courier-invoice-deliveries.use-case';
import type { CourierInvoicesChangedQuery } from '../application/use-cases/courier-invoices-changed.use-case';
import type { CourierInvoicesForReportQuery } from '../application/use-cases/courier-invoices-for-report.use-case';
import type { DeliveriesChangedQuery } from '../application/use-cases/deliveries-changed.use-case';
import type { DeliveryRegionsQuery } from '../application/use-cases/delivery-regions.use-case';
import type { DeliveryServiceAreasQuery } from '../application/use-cases/delivery-service-areas.use-case';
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
    private readonly invoices: CourierInvoicesForReportQuery,
    private readonly invoiceDeliveries: CourierInvoiceDeliveriesQuery,
    private readonly invoiceChanges: CourierInvoicesChangedQuery,
    private readonly serviceAreas: DeliveryServiceAreasQuery,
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

  deliveryServiceAreas(context: CallContext, request: { readonly quoteIds: readonly string[] }) {
    return this.serviceAreas.execute(context, { quoteIds: request?.quoteIds });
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

  courierInvoices(context: CallContext, request: { readonly invoiceIds: readonly string[] }) {
    return this.invoices.execute(context, { invoiceIds: request?.invoiceIds });
  }

  courierInvoiceDeliveries(
    context: CallContext,
    request: {
      readonly invoiceId: string;
      readonly after: string | null;
      readonly limit: number;
    },
  ) {
    return this.invoiceDeliveries.execute(context, {
      invoiceId: request?.invoiceId,
      after: request?.after,
      limit: request?.limit,
    });
  }

  courierInvoicesChanged(
    context: CallContext,
    request: {
      readonly window: DeliveryChangesWindow;
      readonly after: string | null;
      readonly limit: number;
    },
  ) {
    return this.invoiceChanges.execute(context, {
      window: request?.window,
      after: request?.after,
      limit: request?.limit,
    });
  }
}
