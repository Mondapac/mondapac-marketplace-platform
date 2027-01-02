import { err, type MarketContext, type Result } from '@mondapac/shared-kernel';
import type {
  CarrierBookingRequest,
  CarrierFailure,
  CarrierGateway,
  CarrierQuoteRequest,
} from '../application/ports/carrier-gateway';

const OFF: Result<never, CarrierFailure> = Object.freeze(
  err({ code: 'carrier.not-configured' as const }),
);

/**
 * A courier behind the admin's switch (Settings, Delivery fleets). Off, it gets no new order: nothing
 * is quoted or booked. A delivery it already has goes on: its status is still read and it can still be
 * cancelled, for as long as its keys are there.
 */
export class SwitchedCarrier implements CarrierGateway {
  readonly fleet;
  /** Only when the courier behind the switch takes the signal; like a cancel, also while off. */
  readonly ready?: NonNullable<CarrierGateway['ready']>;
  /** Only when the courier behind the switch tells its charges; also while off, for what it carried. */
  readonly charges?: NonNullable<CarrierGateway['charges']>;

  constructor(
    private readonly carrier: CarrierGateway,
    private readonly isOn: (market: MarketContext) => boolean,
  ) {
    this.fleet = carrier.fleet;
    if (carrier.ready !== undefined) {
      this.ready = (market, carrierReference) => carrier.ready!(market, carrierReference);
    }
    if (carrier.charges !== undefined) {
      this.charges = (market, from) => carrier.charges!(market, from);
    }
  }

  capabilities(market: MarketContext) {
    return this.isOn(market) ? this.carrier.capabilities(market) : null;
  }

  reachable(market: MarketContext): boolean {
    return this.carrier.reachable(market);
  }

  dedupes(market: MarketContext): boolean {
    return this.carrier.dedupes(market);
  }

  async quote(market: MarketContext, request: CarrierQuoteRequest) {
    return this.isOn(market) ? await this.carrier.quote(market, request) : OFF;
  }

  async book(market: MarketContext, request: CarrierBookingRequest) {
    return this.isOn(market) ? await this.carrier.book(market, request) : OFF;
  }

  cancel(market: MarketContext, carrierReference: string) {
    return this.carrier.cancel(market, carrierReference);
  }

  status(market: MarketContext, carrierReference: string) {
    return this.carrier.status(market, carrierReference);
  }
}
