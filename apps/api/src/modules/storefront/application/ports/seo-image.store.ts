import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { SeoImageKind, SeoImageSize } from '../seo-images/seo-image';

/** One stored file of an SEO image. */
export interface StoredSeoRendition {
  readonly size: SeoImageSize;
  readonly objectKey: string;
  readonly sha256: Buffer;
  readonly byteSize: number;
  readonly width: number;
  readonly height: number;
}

/** A new SEO image, its files already written. */
export interface NewSeoImage {
  readonly id: Id<'SeoImage'>;
  readonly kind: SeoImageKind;
  readonly uploaderAccountId: Id<'Account'>;
  readonly width: number;
  readonly height: number;
  /** The size of the upload in bytes (abuse review); the upload is not kept. */
  readonly uploadedBytes: number;
  readonly createdAt: Temporal.Instant;
  readonly renditions: readonly StoredSeoRendition[];
}

/** One entry of the insert-only history of the site icon; no image means "no icon". */
export interface NewSiteIconChoice {
  readonly id: Id<'SiteIconChoice'>;
  readonly imageId: Id<'SeoImage'> | null;
  readonly chosenByAccountId: Id<'Account'>;
  readonly chosenAt: Temporal.Instant;
}

/**
 * The SEO image library and the site icon choice, behind the open unit of the caller and the
 * Market-scoped client. Rows are inserted once and never changed.
 */
export interface SeoImageStore {
  insert(market: MarketContext, image: NewSeoImage): Promise<void>;

  /** The kind of an image of this Market, or null when there is none. */
  kindOf(market: MarketContext, imageId: string): Promise<SeoImageKind | null>;

  /** One stored file of an image of this Market, or null. */
  rendition(
    market: MarketContext,
    imageId: Id<'SeoImage'>,
    size: SeoImageSize,
  ): Promise<StoredSeoRendition | null>;

  chooseSiteIcon(market: MarketContext, choice: NewSiteIconChoice): Promise<void>;

  /** The icon image in force (the newest choice), or null while there is none. */
  currentSiteIcon(market: MarketContext): Promise<Id<'SeoImage'> | null>;
}

export const SEO_IMAGE_STORE = Symbol('STOREFRONT_SEO_IMAGE_STORE');
