import type { MarketContext } from '@mondapac/shared-kernel';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { TaxEvidencePolicy } from '../application/ports/tax-evidence';

/** {@link TaxEvidencePolicy} on `sellers.taxEvidenceRetentionDays`; left out, files are kept. */
export class MarketConfigTaxEvidencePolicy implements TaxEvidencePolicy {
  constructor(private readonly markets: MarketRegistry) {}

  retentionDays(market: MarketContext): number | null {
    return this.markets.get(market.marketId).sellers?.taxEvidenceRetentionDays ?? null;
  }
}
