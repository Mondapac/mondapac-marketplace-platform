import { Injectable } from '@nestjs/common';
import type { MarketContext } from '@mondapac/shared-kernel';
import { MarketRegistry } from '../market-config/market-registry';
import { MarketContextFactory } from '../market-context/market-context.factory';

/**
 * A context for every Market this Region Stack hosts, for a background read that belongs to no
 * request (the languages snapshot). Contexts are minted by the platform's factory only
 * (platform-foundations 5.1); a module asks this class instead of minting one.
 */
@Injectable()
export class HostedMarketContexts {
  constructor(
    private readonly registry: MarketRegistry,
    private readonly contexts: MarketContextFactory,
  ) {}

  all(): readonly MarketContext[] {
    const out: MarketContext[] = [];
    for (const id of this.registry.hostedMarketIds()) {
      const context = this.contexts.forMarket(id);
      if (context.ok) out.push(context.value);
    }
    return out;
  }
}
