import type { MarketContext } from '@mondapac/shared-kernel';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { PostPreviewSite } from '../application/ports/post-preview';

/** {@link PostPreviewSite} from the Market's config: the first `allowedOrigins.customer` origin. */
export class ConfigPostPreviewSite implements PostPreviewSite {
  constructor(private readonly markets: MarketRegistry) {}

  originOf(market: MarketContext): string | null {
    const origin = this.markets.get(market.marketId).allowedOrigins.customer[0];
    if (origin === undefined) return null;
    try {
      const url = new URL(origin);
      return url.protocol === 'https:' || url.protocol === 'http:' ? url.origin : null;
    } catch {
      return null;
    }
  }
}
