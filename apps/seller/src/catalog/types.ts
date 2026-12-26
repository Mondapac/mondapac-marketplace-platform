// Answers of the seller catalog read routes (apps/api own-reads.dto.ts). Instants are ISO 8601
// strings in UTC.

export const VIEW_PERMISSION = 'catalog.own-product.view';
export const EDIT_PERMISSION = 'catalog.own-product.edit';

export interface ProductListItem {
  readonly productId: string;
  readonly productCode: string;
  readonly typeCode: string;
  readonly status: string;
  readonly draftName: string | null;
  readonly hasPublishedRevision: boolean;
  readonly hasPendingRevision: boolean;
  readonly pendingSubmittedAt: string | null;
  readonly lastChangedAt: string;
  readonly createdAt: string;
}

export interface Page<T> {
  readonly items: readonly T[];
  readonly nextAfterId: string | null;
}

export interface RevisionView {
  readonly revisionId: string;
  readonly revisionNo: number;
  readonly submittedAt: string;
  readonly authorKind: string;
  readonly sensitive: boolean;
  readonly sensitiveReasons: readonly string[];
  readonly content: Readonly<Record<string, unknown>>;
}

export interface FormOption {
  readonly code: string;
  readonly labels: Readonly<Record<string, string>>;
}

/** One field of the product family (apps/api OwnFormField). */
export interface FormField {
  readonly code: string;
  readonly dataType: string;
  readonly localizable: boolean;
  readonly required: boolean;
  readonly isVariantOption: boolean;
  /** For a `measure` field, `min` and `max` are in base units (g, ml, mm, count). */
  readonly bounds: { readonly maxLength?: number; readonly min?: number; readonly max?: number };
  /** A `measure` field only: dimension, the unit codes offered, the default and decimal places. */
  readonly measure?: {
    readonly dimension: string;
    readonly units: readonly string[];
    readonly defaultUnit: string;
    readonly decimals: number;
  };
  readonly names: Readonly<Record<string, string>>;
  readonly options: readonly FormOption[];
}

/** A unit of the Market with its label per locale (apps/api OwnFormUnit). */
export interface FormUnit {
  readonly code: string;
  readonly labels: Readonly<Record<string, string>>;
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

/** A tag (catalog topic) as a product read names it (`GET catalog/seller/products/:id` -> `topicRefs`). */
export interface TopicRef {
  readonly id: string;
  readonly slug: string;
  readonly status: 'active' | 'archived';
  /** The name in the Market default locale, else any locale; null when it has none. */
  readonly name: string | null;
  readonly names: Readonly<Record<string, string>>;
}

export type TopicGroup = 'occasion' | 'cuisine' | 'use';

/** One active tag of the picker (`GET catalog/seller/topics`). */
export interface TopicChoice {
  readonly id: string;
  readonly slug: string;
  readonly group: TopicGroup;
  readonly name: string | null;
  readonly names: Readonly<Record<string, string>>;
}

/** `GET catalog/seller/topics`. */
export interface TopicPage {
  readonly items: readonly TopicChoice[];
  readonly nextAfterId: string | null;
  /** The most tags a product may carry. */
  readonly maxPerProduct: number;
}

/** A tax category of the Market with the message key it is shown by (from its Market file). */
export interface TaxCategory {
  readonly code: string;
  readonly labelKey: string;
}

/** What the product form is drawn from: `GET catalog/seller/products/:id` -> `form`. */
export interface ProductForm {
  /** The Market's tax categories with their label keys. */
  readonly taxCategories: readonly TaxCategory[];
  /** The Market's units; a measure field names the ones it offers by code. */
  readonly units: readonly FormUnit[];
  readonly fields: readonly FormField[];
  readonly categories: readonly FormCategory[];
}

/** A value the seller asked for on a select field (`GET catalog/seller/products/:id` -> `suggestions`). */
export interface ValueSuggestion {
  readonly id: string;
  readonly attributeCode: string;
  /** The seller's own text: shown as plain text only. */
  readonly label: string;
  readonly status: 'open' | 'approved' | 'mapped' | 'rejected';
  readonly optionCode: string | null;
  /** The reviewer's words, when the suggestion was rejected. */
  readonly rejectReason: string | null;
  readonly createdAt: string;
}

export interface ProductView {
  readonly productId: string;
  readonly productCode: string;
  readonly typeCode: string;
  readonly familyCode: string;
  /** `single`: one fixed variant; `configurable`: variants defined by option values. */
  readonly variantModel: string;
  readonly status: string;
  /** The seller says the product carries their own brand (brands v2 phase 4 switch). */
  readonly ownBrand?: boolean;
  /** When an admin paused the product (the seller's offers are off sale); null when not paused. */
  readonly pausedAt: string | null;
  readonly variants: readonly {
    readonly variantId: string;
    readonly state: string;
    /** `{productCode}-{nn}` (design 2, M-7). */
    readonly variantCode: string;
  }[];
  readonly maxVariants: number;
  /** The Market's cap on the types a product varies on; older answers leave it out. */
  readonly maxAxes?: number;
  /** The product version Add sizes names; older answers leave it out. */
  readonly version?: number;
  readonly sensitiveFields: readonly string[];
  readonly lastChangedAt: string;
  readonly createdAt: string;
  readonly pendingSubmittedAt: string | null;
  readonly form: ProductForm;
  readonly workingCopy: {
    readonly content: Readonly<Record<string, unknown>>;
    readonly lastSavedAt: string;
    readonly baseRevisionId: string | null;
  } | null;
  readonly published: RevisionView | null;
  readonly pending: RevisionView | null;
  /**
   * Values the form offers in place of stored ones its fields no longer read (a country of origin
   * typed as text before the field became the country list); the seller confirms by saving.
   */
  readonly valueSuggestions?: readonly ListValueSuggestion[];
  /**
   * The retired Description detail's text per language (core group phase 3): `fill` puts it in an
   * empty description; `differs` shows it beside a filled one. A submit drops it.
   */
  readonly descriptionOffers?: readonly DescriptionOffer[];
  /** Newest first. An open one keeps its field empty. */
  readonly suggestions?: readonly ValueSuggestion[];
  /** The tags named by the draft, the published and the pending version, each once. */
  readonly topicRefs?: readonly TopicRef[];
}

/** One badge of an offer as the seller sees it (`tags` of the single offer read). */
export interface OfferTag {
  readonly typeCode: string;
  /** `active`, `pending-publish` or `suspended`; a status this panel does not know reads as waiting. */
  readonly status: string;
  readonly basis: string | null;
  readonly reasonCode: string | null;
}

export interface OfferView {
  readonly offerId: string;
  readonly productId: string;
  readonly product: {
    readonly productCode: string | null;
    readonly typeCode: string | null;
    readonly name: string | null;
    /** Which route serves the thumbnail; null when the product was not found. */
    readonly scope: 'PLATFORM' | 'SELLER' | null;
    /** The first clean photo of the published revision, else null. */
    readonly primaryImageId: string | null;
  };
  readonly sellerSku: string;
  readonly conditionCode: string;
  readonly description: Readonly<Record<string, string>>;
  readonly status: string;
  readonly listed: boolean;
  readonly offSaleCauses: readonly string[];
  readonly handling: string | null;
  readonly attestationRecorded: boolean;
  readonly submittedAt: string | null;
  readonly firstPublishedAt: string | null;
  readonly createdAt: string;
  readonly version: number;
  /** Stored sell-unit rows (V5); a variant with no row sells and has no SKU. Single read only. */
  readonly sellUnits?: readonly {
    variantId: string;
    variantSku: string | null;
    selling: boolean;
  }[];
  /** The offer's certification badges (single read only); absent from the list rows. */
  readonly tags?: readonly OfferTag[];
  /** The latest held change of a live offer in any status (single read only); `pending` means it waits for our check. */
  readonly pendingChange?: {
    readonly status: string;
    readonly proposedTagTypes: readonly string[];
  } | null;
  /**
   * Set while a once-published offer is off sale after our take-down (single read only): the
   * reason code and the time. Never an admin note.
   */
  readonly takeDown?: { readonly reasonCode: string; readonly at: string } | null;
}

/** `GET catalog/seller/review-standing`: the seller's own probation progress, nothing more. */
export interface ReviewStanding {
  readonly status: 'probation' | 'trusted';
  readonly count: number;
  readonly target: number;
  /** True while the shorter probation after a take-down runs. */
  readonly restarted: boolean;
}

/** The row actions the list names (`actions` of a list row); Prices and Stock are added by the panel. */
export const OFFER_ROW_ACTIONS = ['open', 'edit', 'submit', 'delete'] as const;

/** One row of the Offer list: the Offer and what the caller may run on it. */
export interface OfferListRow extends OfferView {
  readonly actions: readonly string[];
}

/** The seller's Offers per status for the same search and on-sale filter, and all together. */
export interface OfferListCounts {
  readonly draft: number;
  readonly pendingFirstPublish: number;
  readonly changesNeeded: number;
  readonly published: number;
  readonly all: number;
}

/** `GET catalog/seller/offers` in list mode. */
export interface OfferListPage {
  readonly items: readonly OfferListRow[];
  /** `pages` mode only; null in `prev-next`. */
  readonly total: number | null;
  readonly page: number;
  readonly pageSize: number;
  readonly paging: 'pages' | 'prev-next';
  readonly hasNext: boolean;
  readonly counts: OfferListCounts;
}

/** One sell unit (variant) of an offer: `GET catalog/seller/offers/:id/sell-units` -> `units`. */
export interface SellUnitView {
  readonly variantId: string;
  readonly variantNo: number;
  readonly variantCode: string;
  readonly state: 'proposed' | 'published';
  /** The published variant label in the Market's default locale, else null. */
  readonly label: string | null;
  readonly selling: boolean;
  readonly variantSku: string | null;
  /** What exports and invoices show: the variant SKU, else `{sellerSku}-{variantNo}`. */
  readonly displaySku: string;
}

/** `GET catalog/seller/offers/:id/sell-units`. */
export interface OfferSellUnitsView {
  readonly productScope: 'PLATFORM' | 'SELLER';
  readonly sellerSku: string;
  readonly units: readonly SellUnitView[];
}

/** `GET catalog/seller/products/options`: what the create form offers. */
export interface ProductOptions {
  readonly productTypes: readonly string[];
  readonly conditions: readonly string[];
  readonly locales: { readonly default: string; readonly supported: readonly string[] };
  /** The Market's tax categories with their label keys. */
  readonly taxCategories: readonly TaxCategory[];
  /** The categories a product may be filed under, as `form.categories` of a product read. */
  readonly categories: readonly FormCategory[];
  readonly sellerCanCreateProduct: boolean;
  /** Set while the seller may prepare products before its approval (ADR-0071); else null. */
  readonly beforeApproval?: BeforeApproval | null;
}

/** How many products a waiting seller holds and how many it may prepare. */
export interface BeforeApproval {
  readonly products: number;
  readonly maxProducts: number;
}

/** `POST catalog/seller/products`: the new draft product and its draft Offer. */
export interface ProductCreated {
  readonly productId: string;
  readonly productCode: string;
  readonly variantIds: readonly string[];
  readonly offerId: string;
}

/** `PUT catalog/seller/products/:id/draft`: the variant ids the server holds and the texts it kept. */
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

/** `POST catalog/seller/products/:id/submit`. */
export interface Submitted {
  readonly revisionId: string;
  readonly revisionNo: number;
  readonly published: boolean;
}

/** One photo of the product library (`GET catalog/seller/products/:id/images`). */
export interface ProductPhoto {
  readonly imageId: string;
  readonly width: number;
  readonly height: number;
  readonly createdAt: string;
  /** What the photo studio did for the photo; absent in older answers. */
  readonly studio?: {
    readonly state: 'none' | 'processing' | 'studio' | 'original-used' | 'unavailable';
    readonly choice: 'studio' | 'original';
    readonly flags: readonly string[];
    /** The background removal (phase 2d); absent in older answers (read as `kept`). */
    readonly background?: 'removed' | 'requested' | 'kept';
    /** Mondapac forced the Original (photo studio 3c): the studio version cannot be chosen. */
    readonly originalForced?: true;
  };
}

/** The seller's background removal this month (`GET catalog/seller/photo-studio/quota`). */
export interface PhotoQuota {
  /** False: the Market's studio or cutout engine is off; nothing about it is shown. */
  readonly available: boolean;
  readonly cutoutMode: 'automatic' | 'manual' | 'off';
  readonly cutoutsPerMonth: number;
  readonly used: number;
  /** `YYYY-MM-DD`, the first day of the next Market month. */
  readonly resetsOn: string;
}

export interface PhotoList {
  readonly images: readonly ProductPhoto[];
}

/** One of the seller's value suggestions (`GET catalog/seller/attribute-suggestions` -> `items`). */
export interface OwnSuggestion {
  readonly id: string;
  readonly status: 'open' | 'approved' | 'mapped' | 'rejected';
  /** The seller's own text: shown as plain text only. */
  readonly label: string;
  readonly createdAt: string;
  readonly decidedAt: string | null;
  /** The reviewer's words, when the suggestion was rejected. Plain text. */
  readonly rejectReason: string | null;
  /** Null when the field can no longer be read. */
  readonly attribute: {
    readonly code: string;
    readonly names: Readonly<Record<string, string>>;
  } | null;
  /** The value added (approved) or matched (mapped). */
  readonly value: {
    readonly code: string;
    readonly labels: Readonly<Record<string, string>>;
  } | null;
  readonly product: {
    readonly id: string;
    /** Null when the product can no longer be read. */
    readonly productCode: string | null;
    readonly name: string | null;
  };
}

export interface OwnSuggestionList {
  readonly items: readonly OwnSuggestion[];
  readonly nextAfterId: string | null;
  /** How many wait for a decision, whatever the filter. */
  readonly openCount: number;
  readonly maxOpen: number;
  readonly locales: { readonly default: string; readonly supported: readonly string[] };
}

export const SUGGESTION_STATUSES = ['open', 'approved', 'mapped', 'rejected'] as const;

/** One of the seller's tag suggestions (`GET catalog/seller/topic-suggestions` -> `items`). */
export interface OwnTopicSuggestion {
  readonly id: string;
  readonly status: 'open' | 'approved' | 'mapped' | 'rejected';
  /** The seller's own text: shown as plain text only. */
  readonly label: string;
  readonly createdAt: string;
  readonly decidedAt: string | null;
  /** The reviewer's words, when the suggestion was rejected. Plain text. */
  readonly rejectReason: string | null;
  /** The tag created (approved) or matched (mapped). */
  readonly topic: {
    readonly id: string;
    readonly slug: string;
    readonly status: 'active' | 'archived';
    readonly names: Readonly<Record<string, string>>;
  } | null;
  readonly product: {
    readonly id: string;
    /** Null when the product can no longer be read. */
    readonly productCode: string | null;
    readonly name: string | null;
  };
}

export interface OwnTopicSuggestionList {
  readonly items: readonly OwnTopicSuggestion[];
  readonly nextAfterId: string | null;
  /** How many wait for a decision, whatever the filter. */
  readonly openCount: number;
  readonly maxOpen: number;
  readonly locales: { readonly default: string; readonly supported: readonly string[] };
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
