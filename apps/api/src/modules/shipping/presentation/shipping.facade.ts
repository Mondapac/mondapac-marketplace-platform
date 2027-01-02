import type { CallContext, Id, Money, Result } from '@mondapac/shared-kernel';
import type { AdminCarrierDetail } from '../application/use-cases/admin-carrier-detail.use-case';
import type { BookCarrierDelivery } from '../application/use-cases/book-carrier-delivery.use-case';
import type { RebookCarrierDelivery } from '../application/use-cases/rebook-carrier-delivery.use-case';
import type { ClearCarrierAttempt } from '../application/use-cases/clear-carrier-attempt.use-case';
import type { CancelCarrierDelivery } from '../application/use-cases/cancel-carrier-delivery.use-case';
import type { SignalCarrierReady } from '../application/use-cases/signal-carrier-ready.use-case';
import type { CarrierProgressOf } from '../application/use-cases/carrier-progress-of.use-case';
import type { DeliveryCostsOf } from '../application/use-cases/delivery-costs-of.use-case';
import type { CarrierShipmentQuery } from '../application/use-cases/carrier-shipment.use-case';
import type { CarrierTrackingLinks } from '../application/use-cases/carrier-tracking-links.use-case';
import type { DeliveryDelays } from '../application/use-cases/delivery-delays.use-case';
import type { DeliveryAvailability } from '../application/use-cases/delivery-availability.use-case';
import type { DeliveryChoice } from '../application/use-cases/delivery-choice.use-case';
import type { PriceDelivery } from '../application/use-cases/price-delivery.use-case';
import type { DeliveryArea } from '../application/use-cases/delivery-area.use-case';
import type { PickupAvailability } from '../application/use-cases/pickup-availability.use-case';
import type { ChargeDelivery } from '../application/use-cases/charge-delivery.use-case';
import type { QuoteDeliveries } from '../application/use-cases/quote-deliveries.use-case';
import type { RecordFleetFee } from '../application/use-cases/record-fleet-fee.use-case';
import type {
  CarrierDeliveryRequest,
  QuoteDropoff,
  QuoteSeller,
  ShippingFacade,
  ShippingFailure,
} from '../contracts';

/** The use cases behind the facade. */
export interface ShippingFacadeUseCases {
  readonly area: DeliveryArea;
  readonly pickup: PickupAvailability;
  readonly book: BookCarrierDelivery;
  readonly rebook: RebookCarrierDelivery;
  readonly clearAttempt: ClearCarrierAttempt;
  readonly shipment: CarrierShipmentQuery;
  readonly cancel: CancelCarrierDelivery;
  readonly signalReady: SignalCarrierReady;
  readonly trackingLinks: CarrierTrackingLinks;
  readonly delays: DeliveryDelays;
  readonly progress: CarrierProgressOf;
  readonly detail: AdminCarrierDetail;
  readonly costs: DeliveryCostsOf;
  readonly availability: DeliveryAvailability;
  readonly choice: DeliveryChoice;
  readonly price: PriceDelivery;
  readonly quote: QuoteDeliveries;
  readonly charge: ChargeDelivery;
  readonly fee: RecordFleetFee;
}

/** The facade's failure set: a refusal, a bad input, or "unavailable" for any other cause. */
function failuresOf<T>(result: Result<T, { readonly code: string }>): Result<T, ShippingFailure> {
  if (result.ok) return result;
  return {
    ok: false,
    error:
      result.error.code === 'validation.failed'
        ? { code: 'validation.failed' }
        : result.error.code === 'access.denied'
          ? { code: 'access.denied' }
          : { code: 'shipping.unavailable' },
  };
}

/** Passes the caller's `CallContext` unchanged to one use case each, so the gate runs. */
export class ShippingFacadeImplementation implements ShippingFacade {
  constructor(private readonly useCases: ShippingFacadeUseCases) {}

  quoteDeliveries(
    context: CallContext,
    request: { readonly sellers: readonly QuoteSeller[]; readonly dropoff: QuoteDropoff },
  ) {
    return this.useCases.quote.execute(context, {
      sellers: request?.sellers,
      dropoff: request?.dropoff,
    });
  }

  chargeDelivery(context: CallContext, request: Parameters<ShippingFacade['chargeDelivery']>[1]) {
    return this.useCases.charge.execute(context, {
      seller: request?.seller,
      method: request?.method,
      quoteId: request?.quoteId,
      dropoff: request?.dropoff,
    });
  }

  recordFleetFee(context: CallContext, report: Parameters<ShippingFacade['recordFleetFee']>[1]) {
    return this.useCases.fee.execute(context, report);
  }

  async pickupAvailability(context: CallContext, sellerIds: readonly Id<'Seller'>[]) {
    const result = await this.useCases.pickup.execute(context, { sellerIds });
    return result.ok
      ? result
      : ({
          ok: false,
          error:
            result.error.code === 'validation.failed'
              ? ({ code: 'validation.failed' } as const)
              : result.error.code === 'access.denied'
                ? result.error
                : ({ code: 'shipping.unavailable' } as const),
        } as const);
  }

  async deliveryAvailability(context: CallContext, sellerIds: readonly Id<'Seller'>[]) {
    return failuresOf(await this.useCases.availability.execute(context, { sellerIds }));
  }

  async deliveryChoice(
    context: CallContext,
    request: Parameters<ShippingFacade['deliveryChoice']>[1],
  ) {
    return failuresOf(
      await this.useCases.choice.execute(context, {
        sellerId: request?.sellerId,
        method: request?.method,
        window: request?.window,
      }),
    );
  }

  async priceDelivery(context: CallContext, quote: Money) {
    return failuresOf(await this.useCases.price.execute(context, { quote }));
  }

  async deliversTo(context: CallContext, postcode: string) {
    const result = await this.useCases.area.execute(context, { postcode });
    return result.ok
      ? ({ ok: true, value: result.value.delivers } as const)
      : ({
          ok: false,
          error: {
            code:
              result.error.code === 'validation.failed'
                ? 'validation.failed'
                : 'shipping.unavailable',
          },
        } as const);
  }

  bookCarrierDelivery(context: CallContext, request: CarrierDeliveryRequest) {
    // `rebook` is only ever set by `rebookCarrierDelivery`.
    return this.useCases.book.execute(context, { ...request, rebook: false });
  }

  carrierShipment(context: CallContext, sellerOrderId: string) {
    return this.useCases.shipment.execute(context, { sellerOrderId });
  }

  async carrierTrackingLinks(
    context: CallContext,
    orderId: string,
    sellerOrderIds: readonly string[],
  ) {
    const result = await this.useCases.trackingLinks.execute(context, { orderId, sellerOrderIds });
    return result.ok
      ? result
      : ({
          ok: false,
          error:
            result.error.code === 'access.denied'
              ? result.error
              : result.error.code === 'validation.failed'
                ? ({ code: 'validation.failed' } as const)
                : ({ code: 'shipping.unavailable' } as const),
        } as const);
  }

  async deliveryDelays(context: CallContext, orderId: string, sellerOrderIds: readonly string[]) {
    return failuresOf(await this.useCases.delays.execute(context, { orderId, sellerOrderIds }));
  }

  async carrierProgressOf(context: CallContext, sellerOrderIds: readonly Id<'SellerOrder'>[]) {
    return failuresOf(await this.useCases.progress.execute(context, { sellerOrderIds }));
  }

  async deliveryCostsOf(context: CallContext, sellerOrderIds: readonly Id<'SellerOrder'>[]) {
    return failuresOf(await this.useCases.costs.execute(context, { sellerOrderIds }));
  }

  async adminCarrierDetail(context: CallContext, sellerOrderId: Id<'SellerOrder'>) {
    return failuresOf(await this.useCases.detail.execute(context, { sellerOrderId }));
  }

  rebookCarrierDelivery(context: CallContext, request: CarrierDeliveryRequest) {
    // Under the admin's own context and key: the `system` booking use case refuses an admin.
    return this.useCases.rebook.execute(context, request);
  }

  clearCarrierAttempt(context: CallContext, sellerOrderId: string, asked: unknown) {
    return this.useCases.clearAttempt.execute(context, { sellerOrderId, asked });
  }

  cancelCarrierDelivery(context: CallContext, sellerOrderId: string) {
    return this.useCases.cancel.execute(context, { sellerOrderId });
  }

  signalCarrierReady(context: CallContext, sellerOrderId: string) {
    return this.useCases.signalReady.execute(context, { sellerOrderId });
  }
}
