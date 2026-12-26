import type { Temporal } from '@mondapac/shared-kernel';
import type { ContentHash, Id } from '@mondapac/shared-kernel';
import type { SensitiveReason } from './product-revision-policy';
import type { FieldProvenance } from './field-provenance';
import type { TaxDefaultSeen } from './product-tax';
import type { RevisionContent } from './revision-content';

/** `submission`, `revert`, `tax-override` or `category-override` (C5a) (data design 3.7; D 4.2 rows 1 and 6, D 4.3). */
export type RevisionKind = 'submission' | 'revert' | 'tax-override' | 'category-override';

/**
 * A frozen revision as the store keeps it (data design 3.7 to 3.10): the record around the
 * content (who, when, how it was classified, the hash) and the content itself. Insert-only; the
 * published or pending status is derived from the product's pointers and the decision row.
 */
export interface StoredRevision {
  readonly id: Id<'ProductRevision'>;
  readonly productId: Id<'Product'>;
  /** Counts up from 1 per product. */
  readonly revisionNo: number;
  /**
   * The product type the revision was frozen with (data design 3.7; M-9). The product row's type
   * can differ from it after Add sizes, so any reader of a revision's content takes the handler
   * of this type, never the row's.
   */
  readonly typeCode: string;
  readonly kind: RevisionKind;
  /** The published revision it was built on; always set for a tax override. */
  readonly baseRevisionId: Id<'ProductRevision'> | null;
  readonly revertedFromRevisionId: Id<'ProductRevision'> | null;
  readonly sensitive: boolean;
  readonly sensitiveReasons: readonly SensitiveReason[];
  readonly contentHash: ContentHash;
  readonly authorKind: 'seller' | 'admin';
  readonly authorAccountId: Id<'Account'>;
  /** Acting-as (IMP-06): the admin behind a seller-authored revision. */
  readonly actingAdminAccountId: Id<'Account'> | null;
  readonly submittedAt: Temporal.Instant;
  /**
   * Where the descriptions came from (catalog design 13.1 R6), server-built at submit; null or
   * absent when the product had no AI suggestion, and for revisions that are not a submit.
   */
  readonly fieldProvenance?: FieldProvenance | null;
  /**
   * The tax category the main category gave at submit (ADR-0073 decision 8); null or absent when it
   * was not recorded: a revision stored before the record, or one that is not a submit.
   */
  readonly taxDefault?: TaxDefaultSeen | null;
  readonly content: RevisionContent;
}
