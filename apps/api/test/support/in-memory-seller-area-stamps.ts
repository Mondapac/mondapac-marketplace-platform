import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type {
  AreaCodeChange,
  SellerAreaStamp,
  SellerAreaStamps,
  UnfilledPostcode,
} from '../../src/modules/sellers/application/ports/seller-area-stamps';

/**
 * {@link SellerAreaStamps} in memory for tests that move sellers (ADR-0060 decision 7): stamps per
 * Market, the changes each `restamp` applied, in order. The fill methods are not served here (the
 * fill job's spec has its own fake).
 */
export class InMemorySellerAreaStamps implements SellerAreaStamps {
  readonly #stamps = new Map<string, SellerAreaStamp[]>();
  readonly restamped: AreaCodeChange[][] = [];

  put(
    market: MarketContext,
    given: Omit<SellerAreaStamp, 'sellerId'> & { readonly sellerId: string },
  ): void {
    const stamp: SellerAreaStamp = { ...given, sellerId: given.sellerId as Id<'Seller'> };
    const list = this.#stamps.get(market.marketId) ?? [];
    const rest = list.filter((entry) => entry.sellerId !== stamp.sellerId);
    rest.push(stamp);
    rest.sort((a, b) => (a.sellerId < b.sellerId ? -1 : a.sellerId > b.sellerId ? 1 : 0));
    this.#stamps.set(market.marketId, rest);
  }

  codeOf(market: MarketContext, sellerId: string): string | null | undefined {
    return this.#stamps.get(market.marketId)?.find((entry) => entry.sellerId === sellerId)
      ?.serviceAreaCode;
  }

  stampsOf(market: MarketContext): Promise<readonly SellerAreaStamp[]> {
    return Promise.resolve(
      (this.#stamps.get(market.marketId) ?? []).filter(
        (entry) => entry.operatingPostcode !== null || entry.serviceAreaCode !== null,
      ),
    );
  }

  restamp(market: MarketContext, changes: readonly AreaCodeChange[]): Promise<number> {
    this.restamped.push([...changes]);
    let changed = 0;
    const list = this.#stamps.get(market.marketId) ?? [];
    for (const change of changes) {
      const index = list.findIndex(
        (entry) => entry.sellerId === change.sellerId && entry.serviceAreaCode === change.from,
      );
      if (index < 0) continue;
      list[index] = { ...list[index]!, serviceAreaCode: change.to };
      changed += 1;
    }
    return Promise.resolve(changed);
  }

  unfilled(): Promise<readonly UnfilledPostcode[]> {
    return Promise.resolve([]);
  }

  fill(): Promise<{ written: boolean; codeBefore: string | null }> {
    return Promise.resolve({ written: false, codeBefore: null });
  }
}
