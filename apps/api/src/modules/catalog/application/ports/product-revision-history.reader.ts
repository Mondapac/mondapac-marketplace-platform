import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { RevisionKind } from '../../domain/stored-revision';

/**
 * One revision of a product as its History list reads it (revision history phase 4): who sent it,
 * when, what kind of change it was (the sensitive-change codes the submit derived) and what became
 * of it. Account ids stay on the server: the use case turns them into names under identity's
 * change-actors rule and never returns them. A reviewer's words (`reason_text`, VER-13, and the
 * `tax_reason` of an approval) are not read.
 */
export interface ProductRevisionHistoryRecord {
  readonly revisionId: Id<'ProductRevision'>;
  readonly revisionNo: number;
  readonly kind: RevisionKind;
  readonly authorKind: 'seller' | 'admin';
  readonly authorAccountId: string;
  /** Acting-as (IMP-06): the admin behind a seller-authored revision, else null. */
  readonly actingAdminAccountId: string | null;
  readonly submittedAt: Temporal.Instant;
  /** The sensitive-change codes of the revision (SENSITIVE_REASONS), in stored order. */
  readonly sensitiveReasons: readonly string[];
  /** What an admin's tax correction (`tax-override`) did and why; null for any other revision. */
  readonly taxCorrection: {
    readonly fromTaxCode: string | null;
    readonly toTaxCode: string;
    /** The admin's words, written for the seller to read. */
    readonly reason: string | null;
  } | null;
  /** null while nothing decided the revision (it is pending, or never needed a decision). */
  readonly decision: {
    readonly outcome: 'published' | 'changes-requested' | 'superseded';
    readonly publishKind: string | null;
    readonly supersededCause: string | null;
    readonly reasonCode: string | null;
    readonly decidedByKind: 'admin' | 'seller' | 'system';
    readonly decidedByAccountId: string | null;
    readonly decidedAt: Temporal.Instant;
  } | null;
}

/** One page of a product's revisions, newest first, with how many the product has in all. */
export interface ProductRevisionHistoryPage {
  readonly records: readonly ProductRevisionHistoryRecord[];
  readonly total: number;
}

/**
 * The read behind a product's revision history (revision history phase 4). Runs in the caller's
 * open read-only unit, through the Market-scoped client; the caller has already checked that the
 * product is one it may read.
 */
export interface ProductRevisionHistoryReader {
  /**
   * Up to `limit` revisions of the product numbered below `below` (all when null), newest first,
   * and the count of all its revisions. Served by the unique (market_id, product_id, revision_no).
   */
  page(
    market: MarketContext,
    productId: Id<'Product'>,
    below: number | null,
    limit: number,
  ): Promise<ProductRevisionHistoryPage>;
}

export const PRODUCT_REVISION_HISTORY_READER = Symbol('PRODUCT_REVISION_HISTORY_READER');
