import type { MarketId } from '@mondapac/shared-kernel';
import type { MarketRegistry } from './market-registry';

/**
 * Whether a Market asks its business register about a seller's business number, as this server holds it
 * in memory (Connections PR 2). `settings` owns the admin's switch and publishes it here; `sellers`
 * asks on every request, inside and outside a unit of work, so the answer is synchronous. Until the
 * switch was read once, and while no admin ever set it, the Market file's
 * `sellers.registerLookup.enabled` counts, which is off when it is absent.
 */
export class LiveBusinessRegisterSwitch {
  readonly #published = new Map<MarketId, boolean>();

  constructor(private readonly markets: Pick<MarketRegistry, 'get'>) {}

  isOn(marketId: MarketId): boolean {
    return this.#published.get(marketId) ?? this.atStart(marketId) === true;
  }

  /** The Market file's own value; null for a Market with no register, where a switch does nothing. */
  atStart(marketId: MarketId): boolean | null {
    const lookup = this.markets.get(marketId).sellers?.registerLookup;
    return lookup === undefined || lookup.adapter === 'none' ? null : lookup.enabled === true;
  }

  publish(marketId: MarketId, on: boolean): void {
    this.#published.set(marketId, on);
  }
}
