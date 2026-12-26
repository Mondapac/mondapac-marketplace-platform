import type { MarketContext } from '@mondapac/shared-kernel';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { PreviewSite } from '../application/ports/preview-site';
import type { PreviewSurface } from '../domain/preview';

const POPULATION = {
  site: 'customer',
  'seller-panel': 'seller',
  'admin-panel': 'admin',
} as const satisfies Record<PreviewSurface, string>;

/** {@link PreviewSite} from the Market's config: the first `allowedOrigins` origin of the surface. */
export class ConfigPreviewSite implements PreviewSite {
  constructor(private readonly markets: MarketRegistry) {}

  originOf(market: MarketContext, surface: PreviewSurface): string | null {
    const origin = this.markets.get(market.marketId).allowedOrigins[POPULATION[surface]][0];
    if (origin === undefined) return null;
    try {
      const url = new URL(origin);
      return url.protocol === 'https:' || url.protocol === 'http:' ? url.origin : null;
    } catch {
      return null;
    }
  }
}
