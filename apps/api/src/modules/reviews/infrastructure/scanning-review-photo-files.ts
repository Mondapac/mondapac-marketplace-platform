import { err, ok } from '@mondapac/shared-kernel';
import type { Result } from '@mondapac/shared-kernel';
import { processImage } from '../../../platform/images/image-pipeline';
import type { MalwareScanner } from '../../../platform/malware/malware-scanner';
import { assertObjectKey, type ObjectStore } from '../../../platform/storage/object-store';
import {
  REVIEW_PHOTO_MAX_UPLOAD_BYTES,
  REVIEW_PHOTO_MIN_LONGEST_SIDE,
  REVIEW_PHOTO_RENDITIONS,
  type ReviewPhotoSize,
} from '../domain/review-photos';
import type {
  PreparedReviewPhotoRendition,
  ReviewPhotoFiles,
  ReviewPhotoRefusalCode,
} from '../application/ports/review-photo-files';

/**
 * {@link ReviewPhotoFiles} on the shared image pipeline and the object store (reviews v2 phase 6).
 *
 * - With a scanner configured (start-up requires one in production) the upload is scanned first,
 *   before any decoder sees it, and only an exact clean verdict goes on: infected is
 *   `file.infected`, anything else `file.scan-unavailable` (fail closed, ADR-0029 decision 6).
 * - The pipeline then checks the type by content (JPEG, PNG or WebP), bounds the decode, refuses
 *   animation, applies the orientation and writes fresh JPEG renditions with no metadata: EXIF,
 *   GPS location, ICC profiles and embedded thumbnails of the upload are gone.
 * - The upload itself is never stored; only the renditions are, under keys built by code.
 */
export class ScanningReviewPhotoFiles implements ReviewPhotoFiles {
  constructor(
    private readonly store: ObjectStore,
    private readonly scanner: MalwareScanner,
  ) {}

  async prepare(
    bytes: Buffer,
  ): Promise<
    Result<readonly PreparedReviewPhotoRendition[], { readonly code: ReviewPhotoRefusalCode }>
  > {
    if (bytes.length === 0) return err({ code: 'file.unreadable' });
    if (bytes.length > REVIEW_PHOTO_MAX_UPLOAD_BYTES) return err({ code: 'file.too-large' });
    if (this.scanner.configured) {
      const verdict = await this.scanner.scan(bytes);
      if (verdict.status === 'infected') return err({ code: 'file.infected' });
      if (verdict.status !== 'clean') return err({ code: 'file.scan-unavailable' });
    }
    const processed = await processImage(bytes, {
      maxUploadBytes: REVIEW_PHOTO_MAX_UPLOAD_BYTES,
      minLongestSide: REVIEW_PHOTO_MIN_LONGEST_SIDE,
      renditions: REVIEW_PHOTO_RENDITIONS.map(({ size, width, height, fit }) => ({
        name: size,
        width,
        height,
        fit,
      })),
    });
    if (!processed.ok) return processed;
    return ok(
      processed.value.map(({ name, bytes: data, width, height }) => ({
        size: name as ReviewPhotoSize,
        bytes: data,
        width,
        height,
      })),
    );
  }

  put(key: string, bytes: Buffer): Promise<void> {
    assertObjectKey(key);
    return this.store.put(key, bytes);
  }

  read(key: string): Promise<Buffer | null> {
    assertObjectKey(key);
    return this.store.get(key);
  }

  remove(key: string): Promise<void> {
    assertObjectKey(key);
    return this.store.delete(key);
  }
}
