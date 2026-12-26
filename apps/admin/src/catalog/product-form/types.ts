// Answers of the platform product routes (apps/api platform-product.dto.ts). Instants are ISO 8601
// strings in UTC. The admin panel writes the default language only: the buyer languages are
// translated after publishing (john, 25 Oct and 31 Oct).

export const EDIT_PERMISSION = 'catalog.platform-product.edit';
export const BASE = 'catalog/admin/platform-products';
/** The bulk route; the form calls it with one id to turn a published product off or on. */
export const BULK = 'catalog/admin/products/bulk';
export const PAUSE_PERMISSION = 'catalog.product.pause';
/** Reading the tag list: without it the Tags field shows the saved tags and cannot change them. */
export const TOPIC_READ_PERMISSION = 'catalog.topic.read';
export const API_TOPICS = 'catalog/admin/topics';
/** The most tags a product carries (the API's MAX_TOPICS_PER_PRODUCT). */
export const MAX_TAGS = 10;
/** The API's page maximum: the search narrows the list instead of paging it. */
export const TAG_PAGE = 100;

export interface FormOption {
  readonly code: string;
  readonly labels: Readonly<Record<string, string>>;
}

/** One field of the product family. */
export interface FormField {
  readonly code: string;
  readonly dataType: string;
  readonly localizable: boolean;
  readonly required: boolean;
  readonly isVariantOption: boolean;
  readonly bounds: { readonly maxLength?: number; readonly min?: number; readonly max?: number };
  readonly names: Readonly<Record<string, string>>;
  readonly options: readonly FormOption[];
}

export interface FormCategory {
  readonly categoryId: string;
  readonly parentId: string | null;
  readonly names: Readonly<Record<string, string>>;
  /**
   * The tax category a new product in it starts with; null when the author must choose. Absent in
   * the answer of an older API.
   */
  readonly taxCategoryCode?: string | null;
}

export type { TaxCategory } from '../../shared/tax-category-options.ts';
import type { TaxCategory } from '../../shared/tax-category-options.ts';

export interface ProductForm {
  /** The Market's tax categories with their label keys. */
  readonly taxCategories: readonly TaxCategory[];
  readonly fields: readonly FormField[];
  readonly categories: readonly FormCategory[];
}

/** A tag (catalog topic) as a product read names it (`topicRefs`). */
export interface TopicRef {
  readonly id: string;
  readonly slug: string;
  readonly status: 'active' | 'archived';
  /** The name in the Market default locale, else any locale; null when it has none. */
  readonly name: string | null;
  readonly names: Readonly<Record<string, string>>;
}

export type TopicGroup = 'occasion' | 'cuisine' | 'use';

/** One row of the tag list the Tags field searches (`GET catalog/admin/topics`). */
export interface TopicChoice {
  readonly id: string;
  readonly slug: string;
  readonly group: TopicGroup;
  readonly status: 'active' | 'archived';
  readonly names: Readonly<Record<string, string>>;
}

/** `GET catalog/admin/topics`. */
export interface TopicPage {
  readonly items: readonly TopicChoice[];
  readonly nextAfterId: string | null;
}

export interface Locales {
  readonly default: string;
  readonly supported: readonly string[];
}

/** `GET catalog/admin/platform-products/options`. */
export interface ProductOptions {
  readonly productTypes: readonly string[];
  readonly locales: Locales;
  /** The Market's tax categories and the active platform categories, as the product read lists them. */
  /** The Market's tax categories with their label keys. */
  readonly taxCategories: readonly TaxCategory[];
  readonly categories: readonly FormCategory[];
}

/** `POST catalog/admin/platform-products`. */
export interface ProductCreated {
  readonly productId: string;
  readonly productCode: string;
  readonly variantIds: readonly string[];
}

/** `GET catalog/admin/platform-products/:id`. */
export interface ProductView {
  readonly productId: string;
  readonly productCode: string;
  readonly typeCode: string;
  readonly familyCode: string;
  /** `single`: one fixed variant; `configurable`: variants defined by option values. */
  readonly variantModel: string;
  readonly status: string;
  /** When an admin paused the product (offers off sale); null when it is not paused. */
  readonly pausedAt: string | null;
  /** The offers on it (not deleted), every seller; read only. */
  readonly offers: { readonly sellerCount: number; readonly offerCount: number };
  readonly variants: readonly { readonly variantId: string; readonly state: string }[];
  readonly maxVariants: number;
  /** The Market's cap on the types a product varies on; older answers leave it out. */
  readonly maxAxes?: number;
  /** The product version Add sizes names; older answers leave it out. */
  readonly version?: number;
  /** A revision waits for review; older answers leave it out. */
  readonly pendingSubmittedAt?: string | null;
  readonly lastChangedAt: string;
  readonly createdAt: string;
  readonly form: ProductForm;
  readonly locales: Locales;
  readonly workingCopy: {
    readonly content: Readonly<Record<string, unknown>>;
    readonly lastSavedAt: string;
    readonly baseRevisionId: string | null;
  } | null;
  /**
   * Values the form offers in place of stored ones its fields no longer read (a country of origin
   * typed as text before the field became the country list); the admin confirms by saving.
   */
  readonly valueSuggestions?: readonly ListValueSuggestion[];
  /**
   * The retired Description detail's text per language (core group phase 3): `fill` puts it in an
   * empty description; `differs` shows it beside a filled one. A publish drops it.
   */
  readonly descriptionOffers?: readonly DescriptionOffer[];
  readonly published: {
    readonly revisionId: string;
    readonly revisionNo: number;
    readonly submittedAt: string;
    readonly content: Readonly<Record<string, unknown>>;
  } | null;
  /** The tags named by the draft and the published version, each once. */
  readonly topicRefs?: readonly TopicRef[];
}

/** `PUT catalog/admin/platform-products/:id/draft`. */
export interface DraftSaved {
  readonly variantIds: readonly string[];
  readonly refusedFields: readonly {
    readonly field: string;
    readonly ref: string | null;
    readonly locale: string;
    readonly code: string;
  }[];
  /** Advice about the saved variants; never a refusal. */
  readonly variantNotices?: readonly {
    readonly variantId: string;
    readonly code: 'gtin.duplicate';
    /** The PLATFORM product that already carries the barcode, when there is one to sell on. */
    readonly sellOnProductCode: string | null;
  }[];
}

/** `POST catalog/admin/platform-products/:id/submit`. */
export interface Submitted {
  readonly revisionId: string;
  readonly revisionNo: number;
  readonly published: boolean;
}

export { readable } from '../../shared/tax-category-options.ts';

/** One photo of a platform product's library: `GET catalog/admin/platform-products/:id/images`. */
export interface ProductImage {
  readonly imageId: string;
  readonly width: number;
  readonly height: number;
  readonly createdAt: string;
  /** What the photo studio did for the photo; absent in older answers. */
  readonly studio?: {
    readonly state: 'none' | 'processing' | 'studio' | 'original-used' | 'unavailable';
    readonly choice: 'studio' | 'original';
    readonly flags: readonly string[];
    /** The Original was forced in the product version review (photo studio 3c). */
    readonly originalForced?: true;
  };
}

/** `POST catalog/admin/products/bulk` with one product id. */
export interface BulkAnswer {
  readonly counts: { readonly done: number; readonly skipped: number; readonly failed: number };
  readonly results: readonly {
    readonly productId: string;
    readonly outcome: 'done' | 'skipped' | 'failed';
    readonly reason?: string;
  }[];
}

/** The retired Description detail's text offered for the product description in one language. */
export interface DescriptionOffer {
  readonly locale: string;
  readonly text: string;
  readonly kind: 'fill' | 'differs';
}

/** A value of a field's list offered for a stored text the field no longer reads. */
export interface ListValueSuggestion {
  readonly code: string;
  readonly from: string;
  /** Null when the text names no value of the list: the form clears the field. */
  readonly value: string | null;
}
