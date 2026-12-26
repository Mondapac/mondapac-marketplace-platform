// Answers of the admin product revision routes (apps/api product-review.dto.ts and
// product-image-review.controller.ts). Ids, codes and the seller's own product content only.

export const REVIEW_CHECKS = [
  'photos-no-certification-mark',
  'category-fits',
  'tax-category-fits',
  'not-a-duplicate',
] as const;

/** Why a reviewer sends a product revision back (apps/api PRODUCT_CHANGE_REASONS). */
export const PRODUCT_CHANGE_REASONS = [
  'content-unclear',
  'description-claim',
  'sku-or-condition',
  'handling-unclear',
  'photos',
  'category',
  'tax-category',
  'duplicate',
  'other',
] as const;

/** Why a reviewer takes a photo down (apps/api IMAGE_TAKEDOWN_REASONS). */
export const TAKEDOWN_REASONS = [
  'certification-mark',
  'misleading',
  'rights',
  'unsafe-or-illegal',
  'other',
] as const;

export interface RevisionText {
  readonly name: string;
  readonly shortDescription: string | null;
  readonly description: string | null;
}

export interface RevisionVariant {
  readonly variantId: string;
  readonly position: number;
  /** Option code to value. */
  readonly optionValues: Readonly<Record<string, string>>;
  /** Locale to label. */
  readonly labels: Readonly<Record<string, string>>;
  readonly gtin: string | null;
  readonly shippingWeightGrams: number | null;
  readonly shippingLengthMm: number | null;
  readonly shippingWidthMm: number | null;
  readonly shippingHeightMm: number | null;
  /** How much product the pack holds (core group phase 2); absent from an older API answer. */
  readonly netQuantity?: { readonly amount: number; readonly unit: string } | null;
  readonly imageIds: readonly string[];
}

/** A tag as the review read names it (`topicRefs`). */
export interface RevisionTopicRef {
  readonly id: string;
  readonly slug: string;
  readonly status: 'active' | 'archived';
  /** The name in the Market default locale, else any locale; null when it has none. */
  readonly name: string | null;
  readonly names: Readonly<Record<string, string>>;
}

export interface RevisionContent {
  readonly revisionId: string;
  readonly revisionNo: number;
  readonly kind: string;
  readonly authorKind: string;
  readonly submittedAt: string;
  /** Locale to texts. */
  readonly texts: Readonly<Record<string, RevisionText>>;
  readonly categoryIds: readonly string[];
  /** Tag ids in the order entered; named in the read's `topicRefs`. */
  readonly topicIds: readonly string[];
  readonly taxCategoryCode: string;
  readonly attributeValues: Readonly<Record<string, unknown>>;
  readonly variants: readonly RevisionVariant[];
  /** Photo ids in order; the first is the primary. */
  readonly imageIds: readonly string[];
  /**
   * Where each description came from, built by the server at submit (catalog design 13.1 R6):
   * `description.<locale>` to typed, ai-unchanged or ai-edited. Absent or null when the product had
   * no AI suggestion.
   */
  readonly fieldProvenance?: Readonly<Record<string, ProvenanceLabel>> | null;
}

export type ProvenanceLabel = 'typed' | 'ai-unchanged' | 'ai-edited';

export interface RevisionDecision {
  readonly outcome: string;
  readonly publishKind: string | null;
  readonly supersededCause: string | null;
  readonly reasonCode: string | null;
  /** Why the reviewer accepted a tax category other than the category's; absent in older answers. */
  readonly taxReason?: string | null;
  readonly decidedByKind: string;
  readonly decidedAt: string;
}

export interface RevisionHistoryEntry {
  readonly revisionId: string;
  readonly revisionNo: number;
  readonly kind: string;
  readonly authorKind: string;
  readonly submittedAt: string;
  readonly decision: RevisionDecision | null;
}

/** The version's tax category against its main category's; a null code is "seller must choose". */
export interface RevisionTax {
  /** What the main category gives now. */
  readonly categoryDefault: string | null;
  /** What it gave when the seller submitted; null when that was not recorded. */
  readonly atSubmit: { readonly taxCategoryCode: string | null } | null;
  readonly sellerReason: string | null;
  /** Differs from what the category gives now: approving needs a reason, unless `accepted`. */
  readonly differs: boolean;
  /**
   * An admin accepted this difference before and the version does not touch it: no reason is
   * needed. Absent from an API that does not know it yet.
   */
  readonly accepted?: boolean;
}

/** GET catalog/admin/products/:p/revisions/:r */
export interface RevisionRead {
  readonly productId: string;
  readonly productCode: string;
  readonly typeCode: string;
  readonly status: string;
  /** The product version a decision must name. */
  readonly version: number;
  readonly sellerId: string;
  readonly storeName: string | null;
  readonly state: 'pending' | 'published' | 'closed';
  readonly firstPublication: boolean;
  readonly reasons: readonly string[];
  /** The checks an approval must confirm; empty unless pending. */
  readonly requiredChecks: readonly string[];
  readonly warnings: readonly string[];
  readonly revision: RevisionContent;
  /** Absent in the answer of an older API. */
  readonly tax?: RevisionTax;
  /** The tags of the version and of the published one, each once. */
  readonly topicRefs: readonly RevisionTopicRef[];
  /** The published revision; null before the first publication. */
  readonly published: RevisionContent | null;
  /** Newest first, at most 50. */
  readonly history: readonly RevisionHistoryEntry[];
}

/** One photo of GET .../revisions/:r/images. */
export interface RevisionImage {
  readonly imageId: string;
  /** 1 is the primary photo. */
  readonly position: number;
  readonly state: 'clean' | 'taken-down';
  readonly width: number;
  readonly height: number;
  /** What the photo studio did for the photo (photo studio 3c); absent in older answers. */
  readonly studio?: RevisionImageStudio;
  /**
   * The same picture was checked earlier on another seller's product (photo studio 3e): that
   * product, with its code while it exists. Absent when not found.
   */
  readonly copiedFrom?: {
    readonly productId: string;
    readonly imageId: string;
    readonly productCode: string | null;
  };
  /**
   * An admin marked the photo's quality warnings «Looks fine» (photo studio 3d-2): it no longer
   * counts in «Photo needs attention». Absent otherwise.
   */
  readonly looksFine?: true;
}

/** The studio quality warnings a photo can carry (the API's `flags`). */
export const PHOTO_FLAGS = ['small', 'blurry', 'dark', 'bright', 'cut-off', 'duplicate'] as const;
export type PhotoFlag = (typeof PHOTO_FLAGS)[number];

/** The photo studio part of one revision photo. */
export interface RevisionImageStudio {
  readonly state: 'none' | 'processing' | 'studio' | 'original-used' | 'unavailable';
  /** The version the shop shows. */
  readonly choice: 'studio' | 'original';
  /** Quality warnings; unknown codes are dropped before they are shown. */
  readonly flags: readonly string[];
  readonly background: 'removed' | 'requested' | 'kept';
  /** Present when an admin forced the Original (photo studio 3c, PR 2). */
  readonly originalForced?: true;
}

export interface RevisionImageList {
  readonly images: readonly RevisionImage[];
}
