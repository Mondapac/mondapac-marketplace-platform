import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { BrandImageFormat, BrandImageSize, BrandImageSlot } from '../../domain/brand-image';

/** One stored size and format of a brand picture. */
export interface StoredBrandRendition {
  readonly size: BrandImageSize;
  readonly format: BrandImageFormat;
  readonly objectKey: string;
  readonly sha256: Buffer;
  readonly byteSize: number;
  readonly width: number;
  readonly height: number;
}

/** A new brand picture, its files already written. */
export interface NewBrandImage {
  readonly id: Id<'BrandImage'>;
  readonly slot: BrandImageSlot;
  readonly uploaderAccountId: Id<'Account'>;
  /** The size of the largest rendition. */
  readonly width: number;
  readonly height: number;
  /** The size of the upload in bytes (abuse review); the upload is not kept. */
  readonly uploadedBytes: number;
  readonly createdAt: Temporal.Instant;
  readonly renditions: readonly StoredBrandRendition[];
}

/** What a brand needs to know about one picture. */
export interface BrandImageFacts {
  readonly id: string;
  readonly slot: BrandImageSlot;
  readonly width: number;
  readonly height: number;
}

/**
 * The brand pictures (`catalog.brand_images`, `brand_image_renditions`; insert-only). Pictures are
 * shared by every Market, like brands, but every method runs in the caller's unit, which is opened
 * for one Market, so each takes the unit's `market`; no row is read or written by Market.
 */
export interface BrandImageStore {
  insert(market: MarketContext, image: NewBrandImage): Promise<void>;

  /** The facts of these pictures; an unknown id is absent. */
  facts(
    market: MarketContext,
    ids: readonly string[],
  ): Promise<ReadonlyMap<string, BrandImageFacts>>;

  /** One stored rendition of a picture, or null. */
  rendition(
    market: MarketContext,
    imageId: Id<'BrandImage'>,
    size: BrandImageSize,
    format: BrandImageFormat,
  ): Promise<StoredBrandRendition | null>;
}

export const BRAND_IMAGE_STORE = Symbol('BRAND_IMAGE_STORE');
