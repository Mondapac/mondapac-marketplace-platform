import { REFUSE_BELOW_PX } from '../../../../platform/images/quality-checks';
import { createHash } from 'node:crypto';
import { err, ok } from '@mondapac/shared-kernel';
import type { Clock, Id, IdGenerator, MarketContext, Result } from '@mondapac/shared-kernel';
import { IMAGE_BUSY_RETRY_SECONDS } from '../../../../platform/images/image-pipeline';
import type { ObjectStore } from '../../../../platform/storage/object-store';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { ImageProcessor, ImageRefusalCode } from '../ports/image-processor';
import {
  masterObjectKey,
  renditionObjectKey,
  type ProductImageRepository,
  type StoredRendition,
} from '../ports/product-image.repository';
import {
  STUDIO_ENGINE_VERSION,
  type PhotoStudioRepository,
  type StoredMaster,
  type StudioJobPriority,
} from '../ports/photo-studio.repository';
import { MAX_UPLOAD_BYTES } from './image-limits';
import type { ProductImageView } from './own-product-access';

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

/** The refusals of the upload text itself, before anything is decoded. */
export type UploadDataFailure =
  | { readonly code: 'file.too-large' }
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { readonly path: string; readonly code: string }[];
    };

/**
 * Checks the base64 text of an upload: present, at most {@link MAX_UPLOAD_BYTES} once decoded,
 * and standard base64. Nothing is decoded here. Null when the text is acceptable.
 */
export function checkUploadData(data: unknown): UploadDataFailure | null {
  const fail = (code: string): UploadDataFailure => ({
    code: 'validation.failed',
    fields: [{ path: 'data', code }],
  });
  if (typeof data !== 'string' || data.length === 0) return fail('required');
  if (data.length > Math.ceil((MAX_UPLOAD_BYTES * 4) / 3) + 4) return { code: 'file.too-large' };
  if (data.length % 4 !== 0 || !BASE64.test(data)) return fail('format');
  return null;
}

export type StoreProductImageFailure =
  | { readonly code: Exclude<ImageRefusalCode, 'file.busy'> }
  | { readonly code: 'access.unavailable'; readonly retryAfterSeconds?: number };

export interface StoreProductImageDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly images: ProductImageRepository;
  readonly imageProcessor: ImageProcessor;
  readonly objectStore: ObjectStore;
  readonly clock: Clock;
  readonly ids: IdGenerator;
  /**
   * The photo studio's rows (phase 1a). When present and the Market's studio is on, the photo also
   * gets a private master and a queued studio job; nothing changes for the buyer yet.
   */
  readonly photoStudio?: PhotoStudioRepository;
  /** The queue priority of the studio job: 0 for a seller's own photo (default), 1 for an import. */
  readonly studioPriority?: StudioJobPriority;
}

/**
 * The shared photo pipeline of the seller and admin uploads (catalog design 10): the bytes are
 * decoded and written again as three sizes, each as a metadata-free JPEG, WebP and AVIF, the raw upload is never
 * stored, the files go to the object store under keys built by the server, and one `clean` row
 * records them. When the row cannot be written, the files already stored are removed. The caller
 * has checked access, the text and the photo cap.
 *
 * Photo studio (phase 1a): while the Market's studio is on, the upload is also written once more as
 * the private master (`<product>/<image>/master`, re-encoded, metadata-free, never served) and a
 * studio job is queued in the same unit as the photo row. A studio fault never fails the upload:
 * the photo is then stored as before, with no master and no job. Phase 1c: while the studio is on, a
 * photo under 500 px on its longest side is refused (`file.too-small`); the studio job also records
 * the photo's quality control (size warning, blur, dark, burnt-out, cut-off, duplicate).
 */
export async function storeProductImage(
  deps: StoreProductImageDependencies,
  input: {
    readonly market: MarketContext;
    readonly productId: Id<'Product'>;
    readonly uploaderAccountId: Id<'Account'>;
    readonly bytes: Buffer;
    /**
     * False stores the photo and its master but queues no studio job (a seller that drafts before
     * approval, ADR-0071); the photo then shows no studio state. Absent: queued as usual.
     */
    readonly queueStudio?: boolean;
  },
): Promise<Result<ProductImageView, StoreProductImageFailure>> {
  const { market, productId, bytes } = input;
  const queueStudio = input.queueStudio ?? true;
  const processed = await deps.imageProcessor.process(bytes);
  if (!processed.ok) {
    // Too many pictures are in flight: the same 503 as a store fault, with a short wait.
    return processed.error.code === 'file.busy'
      ? err({ code: 'access.unavailable', retryAfterSeconds: IMAGE_BUSY_RETRY_SECONDS })
      : err({ code: processed.error.code });
  }

  const imageId = deps.ids.next<'ProductImage'>();
  const renditions: StoredRendition[] = [];
  const stored: string[] = [];
  const studio = await studioPlan(deps, market);
  // Q4: while the studio is on, a photo under 500 px on its longest side is refused. The large
  // size is never enlarged, so its longest side is the upload's (up to 1600 px), whether or not
  // a master can be made.
  if (studio !== null) {
    const longest = Math.max(
      ...processed.value.flatMap((rendition) => [rendition.width, rendition.height]),
    );
    if (longest < REFUSE_BELOW_PX) return err({ code: 'file.too-small' });
  }
  let master: StoredMaster | null = null;
  try {
    if (studio !== null) {
      master = await writeMaster(deps, bytes, masterObjectKey(productId, imageId), stored);
    }
    for (const rendition of processed.value) {
      const objectKey = renditionObjectKey(productId, imageId, rendition.size, rendition.format);
      await deps.objectStore.put(objectKey, rendition.bytes);
      stored.push(objectKey);
      renditions.push({
        size: rendition.size,
        format: rendition.format,
        objectKey,
        sha256: createHash('sha256').update(rendition.bytes).digest(),
        byteSize: rendition.bytes.length,
        width: rendition.width,
        height: rendition.height,
      });
    }
  } catch {
    await removeAll(deps.objectStore, stored);
    return err({ code: 'access.unavailable' });
  }
  const largest = renditions.filter((r) => r.format === 'jpeg').at(-1)!;
  const createdAt = deps.clock.now();
  const written = await deps.unitOfWork
    .run(market, async () => {
      await deps.images.add(market, {
        id: imageId,
        productId,
        uploaderAccountId: input.uploaderAccountId,
        state: 'clean',
        width: largest.width,
        height: largest.height,
        uploadedBytes: bytes.length,
        createdAt,
        renditions,
      });
      if (studio !== null && master !== null) {
        await studio.repository.addMaster(market, imageId, productId, master, createdAt);
        if (queueStudio) {
          await studio.repository.enqueue(market, {
            id: deps.ids.next<'PhotoStudioJob'>(),
            imageId,
            productId,
            settingsVersion: studio.settingsVersion,
            engineVersion: STUDIO_ENGINE_VERSION,
            priority: deps.studioPriority ?? 0,
            createdAt,
          });
        }
      }
      return ok(true);
    })
    .catch(() => ({ ok: false as const }));
  if (!written.ok) {
    await removeAll(deps.objectStore, stored);
    return err({ code: 'access.unavailable' });
  }
  return ok({
    imageId,
    width: largest.width,
    height: largest.height,
    createdAt: createdAt.toString(),
    // Queued with the upload when the studio is on; nothing to show when it is off.
    studio: {
      state: studio === null || !queueStudio ? 'none' : 'processing',
      choice: 'studio',
      flags: [],
      background: 'kept',
    },
  });
}

/**
 * The studio's part of an upload: the repository and the settings version to run with, or null when
 * the Market's studio is off, not set up, or cannot be read (the upload then goes on as before).
 */
async function studioPlan(
  deps: StoreProductImageDependencies,
  market: MarketContext,
): Promise<{
  readonly repository: PhotoStudioRepository;
  readonly settingsVersion: number;
} | null> {
  const { photoStudio, imageProcessor } = deps;
  if (photoStudio === undefined || imageProcessor.makeMaster === undefined) return null;
  try {
    const settings = await deps.unitOfWork
      .run(market, async () => ok(await photoStudio.currentSettings(market)), { readOnly: true })
      .catch(() => null);
    if (settings === null || !settings.ok || settings.value === null || !settings.value.enabled) {
      return null;
    }
    return { repository: photoStudio, settingsVersion: settings.value.version };
  } catch {
    return null;
  }
}

/**
 * Writes the private master under its key. A master that cannot be made is skipped (null): the
 * photo is stored without it; a file that cannot be written is the store's fault, as for a
 * rendition. The key goes on `stored` first, so a failure later removes it.
 */
async function writeMaster(
  deps: StoreProductImageDependencies,
  bytes: Buffer,
  objectKey: string,
  stored: string[],
): Promise<StoredMaster | null> {
  const made = await deps.imageProcessor.makeMaster?.(bytes);
  if (made === undefined || !made.ok) return null;
  await deps.objectStore.put(objectKey, made.value.bytes);
  stored.push(objectKey);
  return {
    objectKey,
    sha256: createHash('sha256').update(made.value.bytes).digest(),
    byteSize: made.value.bytes.length,
    width: made.value.width,
    height: made.value.height,
  };
}

async function removeAll(store: ObjectStore, keys: readonly string[]): Promise<void> {
  await Promise.all(keys.map((key) => store.delete(key).catch(() => undefined)));
}
