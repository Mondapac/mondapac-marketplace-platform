// Answers of the admin brand routes (apps/api brand.dto.ts) and the limits of their fields. Text
// is what an admin or a seller typed: rendered as plain text only.

export const READ_PERMISSION = 'catalog.brand.read';
export const EDIT_PERMISSION = 'catalog.brand.edit';
export const BRANDS_PATH = '/catalog/brands';
export const API_BRANDS = 'catalog/admin/brands';
export const API_BULK = 'catalog/admin/brands/bulk';
export const DUPLICATES_PATH = '/catalog/brands/duplicates';
export const API_QUEUE = 'catalog/admin/brands/merge-queue';
export const API_BRAND_IMAGES = 'catalog/admin/brands/images';
/** The languages a brand's short description may have (the languages module, never a fixed list). */
export const API_BRAND_LANGUAGES = 'catalog/admin/brands/languages';
export const NEW_BRAND_PATH = '/catalog/brands/new';
/** The brand page (brands v2 phase 2). */
export const brandPath = (id: string): string => `/catalog/brands/${id}`;
/** The admin Products list with only this brand's products (phase 1 link). */
export const productsHref = (brand: { readonly id: string; readonly name: string }): string =>
  `/catalog/products?brandId=${brand.id}&brandName=${encodeURIComponent(brand.name.slice(0, 120))}`;
/** The same for one unlinked name: the products without a brand that typed it, in any spelling. */
export const typedProductsHref = (row: {
  readonly nameKey: string;
  readonly name: string;
}): string =>
  `/catalog/products?brandTextKey=${encodeURIComponent(row.nameKey)}&brandName=${encodeURIComponent(row.name.slice(0, 120))}`;
export const PAGE_SIZE = 25;
export const SOURCE_PAGE_SIZE = 50;
export const NAME_MAX = 120;
export const SUMMARY_MAX = 1000;
export const ALT_MAX = 200;
export const SEO_TITLE_MAX = 60;
export const SEO_DESCRIPTION_MAX = 160;
export const ALIAS_MAX = 20;
/** The proposals one export compares for its Similar column (the API's limit). */
export const EXPORT_SIMILAR_MAX = 200;
/** The brands one bulk decision takes (and its previews read). */
export const BULK_MAX = 50;

export type BrandStatus = 'draft' | 'active' | 'archived';

/** One language of `GET catalog/admin/brands/languages`, the Market's default first. */
export interface BrandLanguage {
  readonly code: string;
  /** Null when the language registry does not list it. */
  readonly nativeName: string | null;
  readonly englishName: string | null;
  readonly direction: 'ltr' | 'rtl' | null;
  readonly state: 'draft' | 'published' | 'turned-off';
  readonly isDefault: boolean;
  /** Whether a text may be saved in it now. */
  readonly writable: boolean;
}

/** One stored translation of the short description. A language without one has no entry. */
export interface BrandText {
  readonly locale: string;
  readonly summary: string;
  readonly status: 'translated' | 'needs-update';
  readonly sourceFingerprint: string;
  readonly updatedAt: string;
}

/** Up-to-date translations of the languages texts are written in, the source not counted. */
export interface BrandTranslationCounts {
  readonly done: number;
  readonly total: number;
}

/** The search texts, in English; null is the automatic text. */
export interface BrandSeo {
  readonly title: string | null;
  readonly description: string | null;
  readonly noindex: boolean;
}

/** The point of the header picture that stays in view, in whole percent. */
export interface BrandFocus {
  readonly x: number;
  readonly y: number;
}

export interface BrandRow {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
  /** The short description in the language `summaryLocale`: the source text of the translations. */
  readonly summary: string | null;
  readonly summaryLocale: string;
  readonly summaryChangedAt: string | null;
  /** Which source text this is, made by the server and sent back with a translation of it. */
  readonly sourceFingerprint: string;
  readonly seo: BrandSeo;
  readonly headerFocus: BrandFocus;
  readonly originCountry: string | null;
  readonly logoImageId: string | null;
  readonly logoAlt: string | null;
  readonly headerImageId: string | null;
  readonly status: BrandStatus;
  readonly proposedBySellerId: string | null;
  readonly approvedBy: string | null;
  readonly mergedIntoId: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly version: number;
}

export interface BrandPage {
  readonly items: readonly BrandRow[];
  readonly nextAfterId: string | null;
}

export interface BrandWrap {
  readonly brand: BrandRow;
}

export interface QueueBrand extends BrandRow {
  readonly productCount: number;
  /** Sellers who own its published products (brands v2 phase 3). */
  readonly sellerCount: number;
}

export interface QueueGroup {
  readonly groupKey: string;
  readonly brands: readonly QueueBrand[];
}

export interface QueueBody {
  readonly groups: readonly QueueGroup[];
}

/** A brand as the merge answers name it. */
export interface MergeBrand {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
  readonly status: BrandStatus;
}

/** `GET catalog/admin/brands/{id}/merge-impact`: what a merge into the brand would do. */
export interface MergeImpact {
  readonly target: MergeBrand;
  readonly sources: readonly (MergeBrand & {
    readonly products: number;
    readonly sellers: number;
    /** Published products without a brand that would be linked (a proposal, an archived brand). */
    readonly productsLinked: number;
    readonly spellings: readonly string[];
    readonly redirect: { readonly from: string; readonly to: string } | null;
    /** Why the merge would leave this brand alone; null when it may go ahead. */
    readonly refusal: string | null;
    /** Merged already in another Market: only this Market's products move. */
    readonly repeat: boolean;
    /** Null when the site's content could not be read. */
    readonly content: {
      readonly sliders: readonly { readonly id: string; readonly name: string }[];
      readonly showcases: readonly { readonly id: string; readonly name: string }[];
    } | null;
  })[];
  readonly totals: {
    readonly products: number;
    readonly sellers: number;
    readonly productsLinked: number;
    readonly spellings: number;
    readonly duplicatesClosed: number;
    readonly redirects: number;
    readonly content: {
      readonly sliders: number;
      readonly showcases: number;
      readonly menuPages: number;
    } | null;
  };
  readonly undoDays: number;
}

/** One merge of `GET catalog/admin/brands/{id}/merges`, newest first. */
export interface BrandMerge {
  readonly mergeId: string;
  /** The brand of the page was merged away (`source`) or took the products (`target`). */
  readonly role: 'source' | 'target';
  readonly source: MergeBrand;
  readonly target: MergeBrand;
  /** What the source was before the merge, and is again after an Undo. */
  readonly sourcePriorStatus: BrandStatus;
  readonly mergedAt: string;
  readonly mergedBy: { readonly displayName: string | null };
  readonly undoneAt: string | null;
  /** This Market's part; null when the merge never ran here. */
  readonly here: {
    readonly mergedAt: string;
    readonly undoUntil: string;
    readonly undoneAt: string | null;
    /** How many moved products would go back now; null when not counted. */
    readonly returnable: { readonly back: number; readonly total: number } | null;
  } | null;
  readonly canUndo: boolean;
  readonly undoBlockedBy: { readonly mergeId: string; readonly brandId: string } | null;
}

/** `POST catalog/admin/brands/merges/{mergeId}/undo`. */
export interface UndoAnswer {
  readonly mergeId: string;
  readonly productsBack: number;
  readonly productsKept: number;
  /** False while another Market's part of the merge stands. */
  readonly brandBack: boolean;
  readonly source: BrandRow;
  readonly target: BrandRow;
}

/** `GET catalog/admin/brands/archive-impact`. */
export interface ArchiveImpact {
  readonly totals: { readonly products: number; readonly sellers: number };
}

/** `POST catalog/admin/brands/{id}/restore`. */
export interface RestoreAnswer {
  readonly brand: BrandRow;
  readonly spellingsBack: number;
  /** What waits under Unlinked names with this brand's name or spellings. */
  readonly unlinked: { readonly products: number; readonly names: number };
}

/** Why a brand looks like a proposal, the nearest first. */
export type BrandSimilarity = 'same-name' | 'close-spelling' | 'one-word' | 'same-start';

/** One brand of `GET catalog/admin/brands/{id}/similar`: an active brand with a similar name. */
export interface SimilarBrand {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
  readonly logoImageId: string | null;
  readonly logoAlt: string | null;
  /** Its published products in this Market. */
  readonly productCount: number;
  readonly similarity: BrandSimilarity;
  /** 1 or 2 for `close-spelling`, else null. */
  readonly lettersApart: number | null;
  /** The other spelling that is similar, when it is nearer than the name. */
  readonly matchedAlias: string | null;
}

export interface SimilarBrands {
  /** The nearest first, at most 5. */
  readonly items: readonly SimilarBrand[];
  readonly total: number;
}

/** The views of the list: three are one status each, `all` is every brand. */
export const TABS = ['active', 'draft', 'archived', 'all'] as const;
export type Tab = (typeof TABS)[number];

export const STATUS_OF: Readonly<Record<Exclude<Tab, 'all'>, BrandStatus>> = {
  active: 'active',
  draft: 'draft',
  archived: 'archived',
};

/** One row of the page-numbered brands list: the brand and the row actions the caller may run. */
export interface BrandListRow extends BrandRow {
  /** `edit`, `merge`, `deactivate` (archive, or turn down a proposal), `restore`, by caller and status. */
  readonly actions: readonly string[];
  /** Published products of this Market with this brand, and the sellers who own them. */
  readonly productCount: number;
  readonly sellerCount: number;
  readonly aliasCount: number;
  readonly translations: BrandTranslationCounts;
  /** The store name of the proposing seller, when known. */
  readonly proposedBySellerName: string | null;
  readonly mergedIntoName: string | null;
  /** A proposal's nearest active brand and how many more are similar; null for none. */
  readonly similar: { readonly id: string; readonly name: string; readonly others: number } | null;
}

/** A logo or header picture: the id and the size of its largest rendition. */
export interface BrandPicture {
  readonly imageId: string;
  readonly width: number;
  readonly height: number;
}

export type BrandSlot = 'logo' | 'header';

/** The picture types the upload takes (checked again by signature on the server; no SVG). */
export const IMAGE_TYPES: readonly string[] = ['image/jpeg', 'image/png', 'image/webp'];
export const IMAGE_ACCEPT = IMAGE_TYPES.join(',');
export const MAX_IMAGE_BYTES: Readonly<Record<BrandSlot, number>> = {
  logo: 2 * 1024 * 1024,
  header: 4 * 1024 * 1024,
};

/** A logo's small size (128 px, PNG) for list rows, through the panel relay. */
export const logoThumbUrl = (imageId: string): string => `/api/${API_BRAND_IMAGES}/${imageId}/l128`;

/** The admin preview of a picture, one size per slot, through the panel relay. */
export const previewUrl = (slot: BrandSlot, imageId: string): string =>
  `/api/${API_BRAND_IMAGES}/${imageId}/${slot === 'logo' ? 'l256' : 'h800'}`;

/** `GET catalog/admin/brands/{id}`: the brand with what its page shows. */
export interface BrandDetail extends BrandRow {
  readonly texts: readonly BrandText[];
  readonly translations: BrandTranslationCounts;
  readonly aliases: readonly string[];
  /** The spellings an archive set free; a Restore gives them back. */
  readonly archivedAliases: readonly string[];
  /** Per saved spelling, the published products of this Market that typed it. */
  readonly aliasProducts: readonly { readonly alias: string; readonly productCount: number }[];
  /** Similar names still under Unlinked names, the most used first (a live brand only). */
  readonly unlinkedNames: readonly { readonly name: string; readonly productCount: number }[];
  /** A proposal: the published products that typed its name; null for any other brand. */
  readonly unbrandedProductCount: number | null;
  readonly publishedProductCount: number;
  readonly sellerCount: number;
  readonly logo: BrandPicture | null;
  readonly header: BrandPicture | null;
  readonly proposedBySellerName: string | null;
  readonly mergedIntoName: string | null;
}

/** `PUT catalog/admin/brands/{id}/page`: every part of the page, saved together. */
export interface PageSaveAnswer {
  readonly brand: BrandRow;
  readonly aliases: readonly string[];
  readonly added: number;
  readonly removed: number;
  readonly productsLinked: number;
  readonly moreToLink: boolean;
}

/** The Unlinked names page (brands v2 phase 3): brand names sellers typed that match no brand. */
export const UNLINKED_PATH = '/catalog/brands/unlinked';
export const API_UNLINKED = 'catalog/admin/unlinked-brand-names';
/** The new brand page, filled with a typed name; after the save, that name is linked to it. */
export const newBrandFromName = (name: string, nameKey: string): string =>
  `${NEW_BRAND_PATH}?${new URLSearchParams({ name: name.slice(0, NAME_MAX), fromUnlinked: nameKey }).toString()}`;

/** The views of the Unlinked names list. */
export const UNLINKED_TABS = ['open', 'ignored'] as const;
export type UnlinkedTab = (typeof UNLINKED_TABS)[number];

/** One row of `GET catalog/admin/unlinked-brand-names`: one name key, every spelling under it. */
export interface UnlinkedNameRow {
  readonly nameKey: string;
  /** The most used spelling. */
  readonly name: string;
  readonly spellings: readonly { readonly text: string; readonly productCount: number }[];
  readonly spellingCount: number;
  readonly productCount: number;
  readonly sellerCount: number;
  readonly ignoredAt: string | null;
  readonly closestBrand: {
    readonly id: string;
    readonly name: string;
    readonly slug: string;
    readonly logoImageId: string | null;
  } | null;
  /** `link` (also Create brand…), `ignore`, `unignore`, by the caller's keys and the row. */
  readonly actions: readonly string[];
}

/** `POST catalog/admin/unlinked-brand-names/link`. */
export interface UnlinkedLinkAnswer {
  readonly brand: BrandRow;
  readonly aliasesAdded: readonly string[];
  readonly productsLinked: number;
}
