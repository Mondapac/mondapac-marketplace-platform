import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { SellerDocument } from '../../domain/seller-documents';
import type {
  SellerAcceptanceRecord,
  SellerAcceptanceRepository,
} from '../ports/seller-acceptance.repository';

/** Test double of the acceptances: never changed, one per (Market, seller, document, version). */
export class InMemorySellerAcceptances implements SellerAcceptanceRepository {
  readonly rows: (SellerAcceptanceRecord & { readonly marketId: string })[] = [];

  async add(market: MarketContext, acceptances: readonly SellerAcceptanceRecord[]): Promise<void> {
    for (const row of acceptances) {
      const known = await this.find(market, row.sellerId, row.document, row.versionNo);
      if (known === null) this.rows.push({ ...row, marketId: market.marketId });
    }
  }

  find(market: MarketContext, sellerId: Id<'Seller'>, document: SellerDocument, versionNo: number) {
    return Promise.resolve(
      this.own(market, sellerId).find(
        (row) => row.document === document && row.versionNo === versionNo,
      ) ?? null,
    );
  }

  acceptedBy(
    market: MarketContext,
    sellerIds: readonly Id<'Seller'>[],
    document: SellerDocument,
    versionNo: number,
  ) {
    return Promise.resolve(
      new Set(
        sellerIds.filter((sellerId) =>
          this.own(market, sellerId).some(
            (row) => row.document === document && row.versionNo === versionNo,
          ),
        ),
      ),
    );
  }

  findByIds(market: MarketContext, sellerId: Id<'Seller'>, ids: readonly Id<'SellerAcceptance'>[]) {
    return Promise.resolve(this.own(market, sellerId).filter((row) => ids.includes(row.id)));
  }

  deleteOf(market: MarketContext, sellerId: Id<'Seller'>): Promise<number> {
    const own = this.own(market, sellerId);
    for (const row of own) this.rows.splice(this.rows.indexOf(row), 1);
    return Promise.resolve(own.length);
  }

  private own(market: MarketContext, sellerId: Id<'Seller'>) {
    return this.rows.filter((row) => row.marketId === market.marketId && row.sellerId === sellerId);
  }
}
