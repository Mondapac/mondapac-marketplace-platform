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
export const ALIAS_MAX = 20;
export const MERGE_SOURCES_MAX = 10;

export type BrandStatus = 'draft' | 'active' | 'archived';

export interface BrandRow {
  readonly id: string;
  readonly slug: string;
  readonly name: string;
  readonly summary: string | null;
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

export interface MergeBody {
  readonly brand: BrandRow;
  readonly merged: readonly { readonly brandId: string; readonly productsMoved: number }[];
  readonly aliasesAdded: readonly string[];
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
  /** `edit`, `merge`, `deactivate` (archive, or turn down a proposal), by caller and status. */
  readonly actions: readonly string[];
  /** Published products of this Market with this brand, and the sellers who own them. */
  readonly productCount: number;
  readonly sellerCount: number;
  readonly aliasCount: number;
  /** The store name of the proposing seller, when known. */
  readonly proposedBySellerName: string | null;
  readonly mergedIntoName: string | null;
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
  readonly aliases: readonly string[];
  readonly publishedProductCount: number;
  readonly sellerCount: number;
  readonly logo: BrandPicture | null;
  readonly header: BrandPicture | null;
  readonly proposedBySellerName: string | null;
  readonly mergedIntoName: string | null;
}

/** `PUT catalog/admin/brands/{id}/aliases`. */
export interface AliasesAnswer {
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
