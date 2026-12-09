import type { Result } from '@mondapac/shared-kernel';
import type { RenditionFormat, RenditionSize } from './product-image.repository';

/** Why an upload was refused; codes only, never a file name or content. */
export type ImageRefusalCode =
  | 'file.unsupported-type'
  | 'file.too-large'
  | 'file.too-many-pixels'
  | 'file.too-small'
  | 'file.unreadable'
  /** Too many pictures are being processed at once; nothing was decoded. */
  | 'file.busy';

export interface ProcessedRendition {
  readonly size: RenditionSize;
  readonly format: RenditionFormat;
  readonly bytes: Buffer;
  readonly width: number;
  readonly height: number;
}

/**
 * Decodes an upload and writes new files from the pixels: JPEG, PNG and WebP only (by content,
 * never by name), a bounded pixel count, no animation, orientation applied, and every metadata
 * block (EXIF, GPS, ICC, thumbnails) dropped. Nothing of the upload survives except its pixels.
 */
export interface ImageProcessor {
  /**
   * Smallest size first, each size as JPEG then WebP then AVIF. `jpegOnly` leaves out the WebP and
   * AVIF (a caller that stores JPEG only, such as a category image, and need not pay for them).
   */
  process(
    bytes: Buffer,
    options?: { readonly jpegOnly?: boolean },
  ): Promise<Result<readonly ProcessedRendition[], { readonly code: ImageRefusalCode }>>;
  /**
   * The private master of a photo (photo studio): the upload decoded and written again, at most
   * {@link MASTER_LONGEST_SIDE} px on its longest side, as one metadata-free JPEG of high quality.
   * The same guarantees as {@link process}.
   */
  makeMaster?(bytes: Buffer): Promise<Result<ProcessedMaster, { readonly code: ImageRefusalCode }>>;
}

/** The longest side of a master, in pixels. */
export const MASTER_LONGEST_SIDE = 4096;

export interface ProcessedMaster {
  readonly bytes: Buffer;
  readonly width: number;
  readonly height: number;
}

export const IMAGE_PROCESSOR = Symbol('IMAGE_PROCESSOR');
