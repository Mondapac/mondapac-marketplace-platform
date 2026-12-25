import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { AccountSourceRecord, SellerSourceRecord } from '../../domain/source';

/** `marketing.account_sources` and `marketing.seller_sources`; every call is inside a unit. */
export interface SourceRepository {
  findAccount(market: MarketContext, accountId: Id<'Account'>): Promise<AccountSourceRecord | null>;
  /** False when the account already has a source; nothing is written then. */
  insertAccount(market: MarketContext, record: AccountSourceRecord): Promise<boolean>;
  /** Inserts the claims (one per account) of accounts that have no source yet; answers how many. */
  addAccounts(market: MarketContext, records: readonly AccountSourceRecord[]): Promise<number>;

  findSeller(market: MarketContext, sellerId: Id<'Seller'>): Promise<SellerSourceRecord | null>;
  /** False when the shop already has a source; nothing is written then. */
  insertSeller(market: MarketContext, record: SellerSourceRecord): Promise<boolean>;
}

export const SOURCE_REPOSITORY = Symbol('MARKETING_SOURCE_REPOSITORY');
