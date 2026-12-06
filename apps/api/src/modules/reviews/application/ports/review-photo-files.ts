import type { Result } from '@mondapac/shared-kernel';
import type { ReviewPhotoSize } from '../../domain/review-photos';

export const REVIEW_PHOTO_FILES = Symbol('REVIEW_PHOTO_FILES');

/** Why an upload was refused; codes only, never a file name or content. */
export type ReviewPhotoRefusalCode =
  | 'file.unsupported-type'
  | 'file.too-large'
  | 'file.too-many-pixels'
  | 'file.too-small'
  | 'file.unreadable'
  /** The scanner found malware in the upload. */
  | 'file.infected'
  /** A scanner is configured and gave no clean verdict: the upload is refused (fail closed). */
  | 'file.scan-unavailable'
  /** Too many pictures are being decoded already: nothing was decoded, try again shortly. */
  | 'file.busy';

/** One rendition the server wrote: JPEG, no metadata. */
export interface PreparedReviewPhotoRendition {
  readonly size: ReviewPhotoSize;
  readonly bytes: Buffer;
  readonly width: number;
  readonly height: number;
}

/**
 * The files of review photos: the upload is scanned, decoded and written again as renditions (the
 * upload itself is never stored), then the renditions go to the object store under keys built by
 * code. Reads and deletes take those keys only.
 */
export interface ReviewPhotoFiles {
  prepare(
    bytes: Buffer,
  ): Promise<
    Result<readonly PreparedReviewPhotoRendition[], { readonly code: ReviewPhotoRefusalCode }>
  >;
  /** Writes a rendition; rejects when the store fails (the caller removes what it wrote). */
  put(key: string, bytes: Buffer): Promise<void>;
  /** The bytes, or null when the key holds nothing. Rejects when the store fails. */
  read(key: string): Promise<Buffer | null>;
  /** Removes a file; a missing key is not an error. Rejects when the store fails. */
  remove(key: string): Promise<void>;
}
