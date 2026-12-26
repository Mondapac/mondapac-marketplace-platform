import type { CallContext, MarketContext } from '@mondapac/shared-kernel';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { ServiceAreaReader } from '../../../platform/market-config/service-area-reader';
import type { OrderingPolicy, StoreCreditRules } from '../application/ports/ordering-policy';
import type { AcceptanceRules } from '../domain/acceptance';

/** The cart's own limit (cart design 4; AU 50). */
const MAX_LINES = 50;

/**
 * The return page is built in code from the Market's storefront: the origin of the customer
 * `sign-in` link target, then a fixed path and the order id. No secret, session id or token goes
 * into the URL. A Market without a customer target has no return page: no checkout.
 */
/** Reads the Market's acceptance rules (the admin's Order acceptance settings); null when unreadable. */
export interface AcceptanceRulesReader {
  read(context: CallContext): Promise<AcceptanceRules | null>;
}

/** Reads how far ahead a closed store takes a Pickup order (the admin's setting); null: unreadable. */
export interface PickupDaysAheadReader {
  read(context: CallContext): Promise<number | null>;
}

/** Reads how many minutes a new order waits for its payment (the admin's setting); null: unreadable. */
export interface PaymentWindowReader {
  read(context: CallContext): Promise<number | null>;
}

export class ConfigOrderingPolicy implements OrderingPolicy {
  constructor(
    private readonly markets: MarketRegistry,
    private readonly areas: ServiceAreaReader,
    private readonly acceptance: AcceptanceRulesReader,
    private readonly pickupDays: PickupDaysAheadReader,
    private readonly paymentWindow: PaymentWindowReader,
  ) {}

  async deliveryZone(market: MarketContext, postcode: string): Promise<string | null> {
    try {
      return (
        (await this.areas.directoryOf(market)).areaFor(market.marketId, postcode)?.code ?? null
      );
    } catch {
      // Fail-closed (ADR-0060 decision 2): no zone, so a zone-limited promotion gives nothing.
      return null;
    }
  }

  returnUrl(market: MarketContext, orderId: string): string | null {
    const target = this.markets.get(market.marketId).identity.links.targets.customer?.['sign-in'];
    if (target === undefined) return null;
    const origin = new URL(target).origin;
    return `${origin}/checkout/success?order=${encodeURIComponent(orderId)}`;
  }

  paymentWindowMinutes(context: CallContext): Promise<number | null> {
    return this.paymentWindow.read(context);
  }

  stockHoldMinutes(market: MarketContext): number | null {
    return this.markets.get(market.marketId).inventory?.reservationMinutes ?? null;
  }

  maxLines(): number {
    return MAX_LINES;
  }

  refundsEnabled(market: MarketContext): boolean {
    return this.markets.get(market.marketId).tax?.refundCredit?.enabled === true;
  }

  storeCredit(market: MarketContext): StoreCreditRules | null {
    const spend = this.markets.get(market.marketId).wallet?.spendAtCheckout;
    if (spend?.enabled !== true || !this.refundsEnabled(market)) return null;
    return {
      minimumCardMinor: BigInt(spend.minimumCardMinor),
      confirmAboveMinor: BigInt(spend.confirmAboveMinor),
    };
  }

  currency(market: MarketContext): string {
    return this.markets.get(market.marketId).defaultCurrency;
  }

  invoicesEnabled(market: MarketContext): boolean {
    return this.markets.get(market.marketId).tax?.invoice?.enabled === true;
  }

  acceptanceRules(context: CallContext): Promise<AcceptanceRules | null> {
    return this.acceptance.read(context);
  }

  pickupDaysAhead(context: CallContext): Promise<number | null> {
    return this.pickupDays.read(context);
  }
}
