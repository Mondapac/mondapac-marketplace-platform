import type { ContentHash, Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { SellerDocument } from '../../domain/seller-documents';

/** One acceptance, written once and never changed. */
export interface SellerAcceptanceRecord {
  readonly id: Id<'SellerAcceptance'>;
  readonly sellerId: Id<'Seller'>;
  /** The member who accepted for the seller. */
  readonly accountId: Id<'Account'>;
  readonly document: SellerDocument;
  readonly versionNo: number;
  /** The published page version of the Seller terms; null for the statement kept in code. */
  readonly pageVersionId: Id<'StorefrontPageVersion'> | null;
  readonly textHash: ContentHash;
  readonly acceptedAt: Temporal.Instant;
  readonly correlationId: string;
}

/**
 * `legal.seller_acceptances`, never changed: one row per seller, document and version. Every read
 * and write is scoped by the Market and the seller; runs inside the caller's unit of work.
 */
export interface SellerAcceptanceRepository {
  /** Writes the acceptances, except those of a version this seller already accepted. */
  add(market: MarketContext, acceptances: readonly SellerAcceptanceRecord[]): Promise<void>;

  /** The seller's acceptance of one version of a document. */
  find(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    document: SellerDocument,
    versionNo: number,
  ): Promise<SellerAcceptanceRecord | null>;

  /** Of these sellers, those that accepted one version of a document. At most 100 ids. */
  acceptedBy(
    market: MarketContext,
    sellerIds: readonly Id<'Seller'>[],
    document: SellerDocument,
    versionNo: number,
  ): Promise<ReadonlySet<Id<'Seller'>>>;

  /** Those of `ids` that are this seller's. */
  findByIds(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    ids: readonly Id<'SellerAcceptance'>[],
  ): Promise<readonly SellerAcceptanceRecord[]>;

  /**
   * Marks the seller as purged, which alone lets the database delete, and deletes every acceptance of
   * it. Answers how many. Safe to repeat.
   */
  deleteOf(market: MarketContext, sellerId: Id<'Seller'>, at: Temporal.Instant): Promise<number>;
}

export const SELLER_ACCEPTANCE_REPOSITORY = Symbol('SELLER_ACCEPTANCE_REPOSITORY');
