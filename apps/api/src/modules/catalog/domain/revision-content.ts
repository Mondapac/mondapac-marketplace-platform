import type { DangerousGoodsClass, NetQuantity, StorageTemperature } from '@mondapac/shared-kernel';

/**
 * The frozen content of a product revision (catalog design 2.3 M-2, data design 3.7 to 3.10):
 * what a submit validates and writes as rows, and what `contentHash` covers. Provenance, author
 * and timestamps are the revision's record, not its content, so they are not here.
 */
export interface RevisionText {
  readonly name: string;
  readonly shortDescription: string | null;
  readonly description: string | null;
}

export interface RevisionVariantContent {
  readonly variantId: string;
  readonly position: number;
  /** The canonical string of the option values, built by the handler (`size=l;colour=red`). */
  readonly optionKey: string;
  readonly optionValues: Readonly<Record<string, string>>;
  /** Locale to label. */
  readonly labels: Readonly<Record<string, string>>;
  /** The GTIN as 14 digits, or null (V4). */
  readonly gtin: string | null;
  /** Shipping values of this variant; null takes the product's value (V4). */
  readonly shippingWeightGrams: number | null;
  readonly shippingLengthMm: number | null;
  readonly shippingWidthMm: number | null;
  readonly shippingHeightMm: number | null;
  /**
   * How much product the pack holds (core group plan, phase 2): a number and a unit from the
   * kernel's list. Optional; absent or null on a revision frozen before the field or when the
   * author left it empty. It joins the content hash only when set, so an older revision keeps its
   * hash. A single-variant product carries it on its one variant.
   */
  readonly netQuantity?: NetQuantity | null;
  /** Ordered subset of the revision's `imageIds`; the first is the variant's primary image (V4). */
  readonly imageIds: readonly string[];
}

export interface RevisionContent {
  /** Locale to text; the Market's default locale is required by completeness, not here. */
  readonly texts: Readonly<Record<string, RevisionText>>;
  /** Platform category ids in the order entered. */
  readonly categoryIds: readonly string[];
  /**
   * Topic ids in the order entered: unique, at most `MAX_TOPICS_PER_PRODUCT`. Empty when none. A
   * topic is a shopping theme and never a certification (ADR-0028). It joins the content hash only
   * when non-empty, so a revision stored before topics keeps its hash.
   */
  readonly topicIds: readonly string[];
  readonly taxCategoryCode: string;
  /**
   * Why the author chose another tax category than the main category gives (tax section PR 1.4):
   * read by the reviewer and the author, never by a customer. Absent or null when none was asked
   * for. It joins the content hash only when set, so an older revision keeps its hash.
   */
  readonly taxReason?: string | null;
  /**
   * Shipping and safety (core group plan, phase 1): the temperature the product is stored and
   * carried at, from the kernel's list that `shipping` matches fleets by. Absent or null on a
   * revision frozen before the field existed; a new submit requires it. It joins the content hash
   * only when set, so an older revision keeps its hash.
   */
  readonly storageTemperature?: StorageTemperature | null;
  /**
   * The product's dangerous-goods class (`none` when it is not dangerous goods); recommended, so
   * null when the author left it empty. Joins the hash only when set.
   */
  readonly dangerousGoods?: DangerousGoodsClass | null;
  /** Attribute code to value, or to a locale map for a localizable attribute (CA6). */
  readonly attributeValues: Readonly<Record<string, unknown>>;
  readonly variants: readonly RevisionVariantContent[];
  /** Image ids in position order; empty until slice 13. */
  readonly imageIds: readonly string[];
  /** The schema the content was validated against (data design 3.7). */
  readonly schemaRef: {
    readonly familyRevisionId: string;
    readonly definitionRevisionIds: readonly string[];
  };
  readonly contentSchemaVersion: number;
}
