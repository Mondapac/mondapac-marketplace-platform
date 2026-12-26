import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { ImageFormat } from '../../../../platform/images/image-pipeline';
import type { SlideImageSize } from '../slide-images/slide-image';

/** One stored size of a slide image. */
export interface StoredSlideRendition {
  readonly size: SlideImageSize;
  readonly format: ImageFormat;
  readonly objectKey: string;
  readonly sha256: Buffer;
  readonly byteSize: number;
  readonly width: number;
  readonly height: number;
}

export interface PictureSize {
  readonly width: number;
  readonly height: number;
}

/** What a library image can be used for, beside its wide picture. */
export interface SlideImageFacts {
  readonly hasMobile: boolean;
  /** The size of its largest popup rendition; absent or null: it has none. */
  readonly popup?: PictureSize | null;
}

/**
 * The part of the library a list shows: pictures with a popup size, with a tall one, or `wide`:
 * those uploaded as a wide picture alone. A tall or a popup upload has a wide cut too, which nobody
 * chose, so it is not one of them.
 */
export const SLIDE_IMAGE_SHAPES = ['popup', 'mobile', 'wide'] as const;
export type SlideImageShape = (typeof SLIDE_IMAGE_SHAPES)[number];

/** Whether a picture with these facts belongs to that part. */
export function hasShape(
  { hasMobile, popup = null }: SlideImageFacts,
  shape: SlideImageShape,
): boolean {
  if (shape === 'mobile') return hasMobile;
  return shape === 'popup' ? popup !== null : !hasMobile && popup === null;
}

/** A new slide image, its files already written. */
export interface NewSlideImage {
  readonly id: Id<'SlideImage'>;
  readonly uploaderAccountId: Id<'Account'>;
  readonly hasMobile: boolean;
  /** The size of the largest popup rendition; absent or null: none. */
  readonly popup?: PictureSize | null;
  /** The size of the largest desktop rendition. */
  readonly width: number;
  readonly height: number;
  /** The size of the uploads together in bytes (abuse review); the uploads are not kept. */
  readonly uploadedBytes: number;
  readonly createdAt: Temporal.Instant;
  readonly renditions: readonly StoredSlideRendition[];
}

/** A picture as the library lists it. */
export interface ListedSlideImage {
  readonly id: Id<'SlideImage'>;
  readonly hasMobile: boolean;
  readonly hasPopup: boolean;
  /** The size of the largest desktop rendition. */
  readonly width: number;
  readonly height: number;
  readonly createdAt: Temporal.Instant;
}

/**
 * The slide image library (file storage pilot F9), behind the open unit of the caller and the
 * Market-scoped client. Images are inserted once and never changed.
 */
export interface SlideImageStore {
  insert(market: MarketContext, image: NewSlideImage): Promise<void>;

  /** Which of these ids are images of this Market, and the shapes each has. */
  existing(
    market: MarketContext,
    ids: readonly string[],
  ): Promise<ReadonlyMap<string, SlideImageFacts>>;

  /**
   * At most `limit` images of this Market, newest first; `before`: only those older than that id;
   * `shape`: only those that have it.
   */
  list(
    market: MarketContext,
    page: {
      readonly before: Id<'SlideImage'> | null;
      readonly limit: number;
      readonly shape: SlideImageShape | null;
    },
  ): Promise<readonly ListedSlideImage[]>;

  /**
   * One stored rendition of an image of this Market, or null. A format the image has no file for
   * (a picture uploaded before WebP and AVIF existed) answers the JPEG of that size instead.
   */
  rendition(
    market: MarketContext,
    imageId: Id<'SlideImage'>,
    size: SlideImageSize,
    format?: ImageFormat,
  ): Promise<StoredSlideRendition | null>;
}

export const SLIDE_IMAGE_STORE = Symbol('STOREFRONT_SLIDE_IMAGE_STORE');
