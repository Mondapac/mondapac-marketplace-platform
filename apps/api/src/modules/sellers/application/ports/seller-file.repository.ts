import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { SellerFile } from '../../domain/seller-file';

/**
 * The store of seller files (sellers data design 3.1, 3.7, 3.8, 3.9). Every method runs in the
 * open unit of the use case.
 */
export interface SellerFileRepository {
  /**
   * Inserts the file and, with it, the admin settings (from the defaults of the domain), the tax
   * profile and the store profile under the same id. Answers false and writes nothing when a file
   * of this id already exists in the Market, so a repeated or concurrent creation converges, and
   * when the seller's application was purged: a late event or the backfill never brings it back.
   */
  addWithRoots(market: MarketContext, file: SellerFile): Promise<boolean>;

  /** Which of the ids have a file in the Market. The caller bounds the list. */
  existingIds(
    market: MarketContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlySet<Id<'Seller'>>>;

  /**
   * The draft's operating zone of each of the ids that has a file in the Market and a zone (the
   * clear `operating_timezone`; no key is used). An id with no file, with no zone yet, or of
   * another Market is not in the answer. The caller bounds the list.
   */
  draftZones(
    market: MarketContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<Id<'Seller'>, string>>;

  /**
   * The file of this seller in the Market with its draft (ciphertext as stored), or null: a
   * seller of another Market is null, exactly like an unknown id (AC 1). The seller id comes
   * from the actor, never from a request (AC 18).
   */
  findById(market: MarketContext, sellerId: Id<'Seller'>): Promise<SellerFile | null>;

  /**
   * Writes the draft columns, `draft_complete`, the times of the setup steps, `last_changed_at` and the new version, only
   * where the stored version is still `file.persistedVersion` (optimistic, P 10). Answers false
   * and writes nothing when another unit changed the file first.
   */
  saveDraft(market: MarketContext, file: SellerFile): Promise<boolean>;

  /**
   * Writes a change that touched no draft column (a submission, a withdrawal): the new version
   * and `last_changed_at`, only where the stored version is still `file.persistedVersion`. The
   * statement takes the row's lock, so it is also how a unit holds the file against a draft save
   * for the rest of its transaction. Answers false and writes nothing when another unit changed
   * the file first.
   */
  recordChange(market: MarketContext, file: SellerFile): Promise<boolean>;

  /**
   * Takes the file row's lock for the rest of the unit without changing it (an update that writes
   * the version it read), so a decision step that starts later waits for this unit. Answers false
   * when the stored version is no longer `file.persistedVersion`.
   */
  hold(market: MarketContext, file: SellerFile): Promise<boolean>;

  /**
   * Writes a decision step (design 3.2, 7.3; slice 7a-decide): the new version, `last_changed_at`
   * and the four decision-intent columns from the file's state and, with `approval`, the V1 pointer
   * `approved_revision_id` and `public_store_name` (data design 3.1), only where the stored version
   * is still `file.persistedVersion`. The caller writes the revision's status in the same unit
   * (data design 22, open point 2). Answers false and writes nothing when another unit changed the
   * file first.
   */
  recordDecision(
    market: MarketContext,
    file: SellerFile,
    approval: {
      readonly revisionId: Id<'BusinessFileRevision'>;
      readonly publicStoreName: string;
    } | null,
  ): Promise<boolean>;

  /**
   * The sellers of the Market whose decision intent was set before `before`, oldest first, at most
   * `limit` (data design A11: the partial index holds only the in-flight rows).
   */
  staleDecisionIntents(
    market: MarketContext,
    before: Temporal.Instant,
    limit: number,
  ): Promise<readonly Id<'Seller'>[]>;
}

export const SELLER_FILE_REPOSITORY = Symbol('SELLER_FILE_REPOSITORY');
