import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { StoredRevision } from '../../domain/stored-revision';

/** The parts of a stored revision a claim query is built from. */
export interface RevisionClaimShape {
  readonly productId: Id<'Product'>;
  readonly revisionId: Id<'ProductRevision'>;
  readonly categoryIds: readonly string[];
  /** In position order. */
  readonly variantIds: readonly string[];
}

/**
 * The store of product revisions (catalog data design 3.7 to 3.10). Every method runs in the open
 * unit of the caller, through the Market-scoped client. Revisions are insert-only: there is no
 * update and no delete. `field_provenance` (D 13.1 R6) is written by the submit from the AI
 * writer's stored fingerprints, and is NULL when the product had none.
 */
export interface ProductRevisionRepository extends ProductRevisionDecisions {
  /**
   * The number the next revision of the product takes: one more than the highest, or 1. Only a
   * hint: two concurrent units can read the same number, and the unique key on (product,
   * number) fails the second `add`, which the caller maps to a stale conflict and retries.
   */
  nextRevisionNo(market: MarketContext, productId: Id<'Product'>): Promise<number>;

  /**
   * Writes the revision row with its texts, categories, variants and ordered images. The database
   * refuses an image of another product or one that is not clean, a variant of another product
   * or a retired one, a category of another Market, a repeated option key.
   */
  add(market: MarketContext, revision: StoredRevision): Promise<void>;

  /**
   * What a claim needs of several revisions, in one statement (multi-culture package 3a): per
   * found revision of the named product, its category ids and its variant ids in position order.
   * A pair that does not match (another product's revision, another Market's) is absent.
   */
  claimShapes(
    market: MarketContext,
    refs: readonly {
      readonly productId: Id<'Product'>;
      readonly revisionId: Id<'ProductRevision'>;
    }[],
  ): Promise<readonly RevisionClaimShape[]>;

  /** The revision of this product in this Market, or null (also for another product's id). */
  find(
    market: MarketContext,
    productId: Id<'Product'>,
    revisionId: Id<'ProductRevision'>,
  ): Promise<StoredRevision | null>;
}

/** A reviewer's decision on a pending revision, as the decision row keeps it (data design 3.12). */
export interface ReviewDecision {
  readonly revisionId: Id<'ProductRevision'>;
  readonly outcome: 'published' | 'changes-requested';
  /** How it was published: `reviewed` when left out, or by an admin's own correction. */
  readonly publishKind?: 'reviewed' | 'admin-authored';
  /** The reason code of a changes request; null for an approval. */
  readonly reasonCode: string | null;
  /**
   * Why the reviewer published a tax category other than the category's (approvals only), or why an
   * admin corrected the tax category.
   */
  readonly taxReason?: string | null;
  /** The checks the server derived for the revision (design 8.3a). */
  readonly requiredChecks: readonly string[];
  /** The checks the reviewer confirmed; an approval holds every required one. */
  readonly confirmedChecks: readonly string[];
  readonly decidedByAccountId: Id<'Account'>;
  /** The product version the reviewer saw. */
  readonly productVersion: number;
  readonly decidedAt: Temporal.Instant;
}

/** The last change request on a product, while it is still the product's latest revision. */
export interface ChangeRequestView {
  readonly revisionId: Id<'ProductRevision'>;
  readonly revisionNo: number;
  readonly reasonCode: string;
  readonly decidedAt: Temporal.Instant;
}

/**
 * One revision of a product with its decision, as the reviewer's history shows it (product version
 * review B1). Codes, instants and the reviewer's tax reason; the other words (`reason_text`, VER-13)
 * and account ids are not carried.
 */
export interface RevisionHistoryEntry {
  readonly revisionId: Id<'ProductRevision'>;
  readonly revisionNo: number;
  readonly kind: 'submission' | 'revert' | 'tax-override' | 'category-override';
  readonly authorKind: 'seller' | 'admin';
  readonly submittedAt: Temporal.Instant;
  /** null while the revision has no decision (it is pending, or nothing decided it). */
  readonly decision: {
    readonly outcome: 'published' | 'changes-requested' | 'superseded';
    /** reviewed | auto | admin-authored; set for a published outcome. */
    readonly publishKind: string | null;
    /** resubmitted | withdrawn | promoted | matched; set for a superseded outcome. */
    readonly supersededCause: string | null;
    readonly reasonCode: string | null;
    /** The reviewer's words for a tax category other than the category's; administrators only. */
    readonly taxReason: string | null;
    readonly decidedByKind: 'admin' | 'seller' | 'system';
    readonly decidedAt: Temporal.Instant;
  } | null;
}

export interface ProductRevisionDecisions {
  /**
   * Stores the decision of an admin (`published`/`reviewed`, `published`/`admin-authored` or
   * `changes-requested`) in the open unit. One outcome per revision: a second decision on the same revision fails on the key.
   */
  recordDecision(market: MarketContext, decision: ReviewDecision): Promise<void>;

  /**
   * The change request on the product's newest revision, or null when that revision has no
   * request (a newer submit, an approval, or none ever). The seller sees it until they resubmit.
   */
  latestChangeRequest(
    market: MarketContext,
    productId: Id<'Product'>,
  ): Promise<ChangeRequestView | null>;

  /** The product's revisions with their decisions, newest first, at most `limit` (1 to 100). */
  history(
    market: MarketContext,
    productId: Id<'Product'>,
    limit: number,
  ): Promise<readonly RevisionHistoryEntry[]>;
}

export const PRODUCT_REVISION_REPOSITORY = Symbol('PRODUCT_REVISION_REPOSITORY');
