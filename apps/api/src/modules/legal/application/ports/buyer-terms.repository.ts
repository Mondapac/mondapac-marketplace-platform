import type { ContentHash, Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { BuyerTermsAct } from '../../contracts/buyer-terms.facade';

/** One acceptance of the Terms of use, written once and never changed. */
export interface BuyerTermsRecord {
  readonly id: Id<'BuyerTermsAcceptance'>;
  readonly accountId: Id<'Account'>;
  readonly act: BuyerTermsAct;
  readonly orderId: Id<'Order'> | null;
  readonly versionNo: number;
  readonly pageVersionId: Id<'StorefrontPageVersion'>;
  readonly textHash: ContentHash;
  readonly acceptedAt: Temporal.Instant;
  readonly correlationId: string;
}

/** `legal.buyer_terms_acceptances`, one row per customer and version, scoped by the Market. */
export interface BuyerTermsRepository {
  /** Writes it unless the customer has one of this version; true when it wrote. */
  add(market: MarketContext, record: BuyerTermsRecord): Promise<boolean>;

  /** The customer's acceptance of the highest version. */
  latestOf(market: MarketContext, accountId: Id<'Account'>): Promise<BuyerTermsRecord | null>;
}

export const BUYER_TERMS_REPOSITORY = Symbol('BUYER_TERMS_REPOSITORY');
