import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { BuyerTermsRecord, BuyerTermsRepository } from '../ports/buyer-terms.repository';

/** Test double of the accepted Terms of use: never changed, one per (Market, customer, version). */
export class InMemoryBuyerTerms implements BuyerTermsRepository {
  readonly rows: (BuyerTermsRecord & { readonly marketId: string })[] = [];

  add(market: MarketContext, record: BuyerTermsRecord): Promise<boolean> {
    const isNew = !this.#of(market, record.accountId).some(
      ({ versionNo }) => versionNo === record.versionNo,
    );
    if (isNew) this.rows.push({ ...record, marketId: market.marketId });
    return Promise.resolve(isNew);
  }

  latestOf(market: MarketContext, accountId: Id<'Account'>): Promise<BuyerTermsRecord | null> {
    const [latest] = this.#of(market, accountId).sort((a, b) => b.versionNo - a.versionNo);
    return Promise.resolve(latest ?? null);
  }

  #of(market: MarketContext, accountId: Id<'Account'>) {
    return this.rows.filter(
      (row) => row.marketId === market.marketId && row.accountId === accountId,
    );
  }
}
