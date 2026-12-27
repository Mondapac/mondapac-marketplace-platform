import type { MarketContext } from '@mondapac/shared-kernel';
import type { MarketDay } from '../../domain/facts';
import type { OwnTaxCostGroup, OwnTaxSupplyGroup } from '../../domain/own-tax';

/** Market days, both included. */
export interface MarketDays {
  readonly from: MarketDay;
  readonly to: MarketDay;
}

/**
 * Reads what Mondapac's own tax is made of. Whoever calls it checks first that the backfill kinds in
 * {@link OWN_TAX_BACKFILL_KINDS} of the Market have all finished without a failed fact: until then the
 * figures are incomplete (docs/modules/reporting/notes.md). Mondapac's own money: a caller needs its
 * own protected permission.
 */
export interface OwnTaxReader {
  /**
   * The commission and the deliveries of the period and what was given back of them, each on its own
   * day: paid, or refunded. Runs inside a READ-WRITE unit of the caller (a named statement), though
   * it writes nothing.
   */
  supplies(
    market: MarketContext,
    currency: string,
    period: MarketDays,
  ): Promise<readonly OwnTaxSupplyGroup[]>;
  /**
   * The courier invoices by the day on them and Stripe's fees by the day they were charged, on any of
   * the days asked for: a cost from before the registration is left out by not asking for its day.
   */
  costs(market: MarketContext, days: readonly MarketDays[]): Promise<readonly OwnTaxCostGroup[]>;
  /**
   * The orders paid up to `until` of which Stripe's fees are not all known. A dispute months later
   * brings a fee, and the day of a fee nobody read is unknown, so each of them can make the costs of
   * any period up to then too low: it may warn too much, never too little.
   */
  ordersWithUnknownFees(market: MarketContext, until: MarketDay): Promise<number>;
}

/** The passes that bring in what the reader reads, for the time before these facts were recorded. */
export const OWN_TAX_BACKFILL_KINDS = [
  'seller-orders',
  'refunds',
  'ledger',
  'own-tax-sales',
  'net-revenue',
  'fee-charges',
  'invoice-tax',
] as const;

export const OWN_TAX_READER = Symbol('reporting.OwnTaxReader');
