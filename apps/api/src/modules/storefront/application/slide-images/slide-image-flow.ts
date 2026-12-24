import { createHash } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import { IMAGE_BUSY_RETRY_SECONDS } from '../../../../platform/images/image-pipeline';
import {
  IMAGE_CONTENT_TYPE,
  splitImageVariant,
  type ImageContentType,
} from '../../../../platform/images/image-variant';
import { StorefrontSlideImageUploaded } from '../../domain/audit';
import { problem, type Problems } from '../../domain/fields';
import { adminOf } from '../page-flow';
import type { StoredSlideRendition } from '../ports/slide-image.store';
import type { SlideImageRefusalCode } from '../ports/slide-image-processor';
import type { StorefrontDependencies } from '../storefront-dependencies';
import {
  MAX_SLIDE_UPLOAD_BYTES,
  isSlideImageSize,
  removeObjects,
  slideImageObjectKey,
} from './slide-image';

// The slide image library (file storage pilot F9): an editor uploads a wide desktop picture and,
// if wanted, a separate tall mobile one; a slide names the result by `content.image.ref`. Anyone
// may read a rendition by its unguessable id (marketing pictures, cached a few minutes).

const logger = new Logger('StorefrontSlideImage');
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

export type SlideImageFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable'; readonly retryAfterSeconds?: number }
  | { readonly code: 'validation.failed'; readonly fields: Problems }
  | { readonly code: Exclude<SlideImageRefusalCode, 'file.busy'> }
  | { readonly code: 'storefront.slide-image-not-found' };

export interface SlideImageView {
  readonly imageId: Id<'SlideImage'>;
  readonly hasMobile: boolean;
  readonly width: number;
  readonly height: number;
}

export interface SlideImageBytes {
  readonly bytes: Buffer;
  /** JPEG, WebP or AVIF: every rendition is written by the server. */
  readonly contentType: ImageContentType;
}

/** Checks one base64 field; null when the field is fine. */
function badBase64(fields: Problems, name: string, value: unknown): Buffer | null {
  if (typeof value !== 'string' || value.length === 0) {
    problem(fields, name, value === undefined ? 'required' : 'type');
    return null;
  }
  if (value.length > Math.ceil((MAX_SLIDE_UPLOAD_BYTES * 4) / 3) + 4) {
    problem(fields, name, 'too-large');
    return null;
  }
  if (value.length % 4 !== 0 || !BASE64.test(value)) {
    problem(fields, name, 'format');
    return null;
  }
  return Buffer.from(value, 'base64');
}

/** An editor uploads a slide image: `{ desktop, mobile? }`, each a base64 picture. */
export async function uploadSlideImage(
  deps: StorefrontDependencies,
  context: CallContext,
  input: unknown,
): Promise<Result<SlideImageView, SlideImageFailure>> {
  const admin = adminOf(context);
  if (admin === null) return err({ code: 'access.denied' });
  const fields: Problems = [];
  const body =
    typeof input === 'object' && input !== null && !Array.isArray(input)
      ? (input as Record<string, unknown>)
      : null;
  if (body === null)
    return err({ code: 'validation.failed', fields: [{ path: '', code: 'type' }] });
  for (const key of Object.keys(body)) {
    if (key !== 'desktop' && key !== 'mobile') problem(fields, key, 'unknown');
  }
  const desktopBytes = badBase64(fields, 'desktop', body['desktop']);
  const mobileGiven = body['mobile'] !== undefined && body['mobile'] !== null;
  const mobileBytes = mobileGiven ? badBase64(fields, 'mobile', body['mobile']) : null;
  if (fields.length > 0 || desktopBytes === null || (mobileGiven && mobileBytes === null)) {
    return err({ code: 'validation.failed', fields });
  }

  const { market } = context;
  const desktop = await deps.imageProcessor.process('desktop', desktopBytes);
  if (!desktop.ok) return refusal(desktop.error.code);
  let mobile = null;
  if (mobileBytes !== null) {
    const processed = await deps.imageProcessor.process('mobile', mobileBytes);
    if (!processed.ok) return refusal(processed.error.code);
    mobile = processed.value;
  }

  const imageId = deps.ids.next<'SlideImage'>();
  const renditions: StoredSlideRendition[] = [];
  const stored: string[] = [];
  try {
    for (const rendition of [...desktop.value, ...(mobile ?? [])]) {
      const objectKey = slideImageObjectKey(imageId, rendition.size, rendition.format);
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
    await removeObjects(deps.objectStore, stored);
    return err({ code: 'access.unavailable' });
  }
  const largest = renditions.find(
    (rendition) => rendition.size === 'desktop' && rendition.format === 'jpeg',
  );
  if (largest === undefined) {
    await removeObjects(deps.objectStore, stored);
    return err({ code: 'file.unreadable' });
  }
  const hasMobile = mobile !== null;
  try {
    await deps.unitOfWork.run<true, never>(market, async () => {
      await deps.slideImages.insert(market, {
        id: imageId,
        uploaderAccountId: admin.accountId,
        hasMobile,
        width: largest.width,
        height: largest.height,
        uploadedBytes: desktopBytes.length + (mobileBytes?.length ?? 0),
        createdAt: deps.clock.now(),
        renditions,
      });
      await deps.audit.record(
        context,
        StorefrontSlideImageUploaded.entry(imageId, { after: { hasMobile } }),
      );
      return ok(true);
    });
  } catch (error) {
    await removeObjects(deps.objectStore, stored);
    logger.error({
      msg: 'storefront.slide-image-upload.failed',
      error: error instanceof Error ? error.name : 'unknown',
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
    return err({ code: 'access.unavailable' });
  }
  logger.log({
    msg: 'storefront.slide-image-upload',
    hasMobile,
    marketId: market.marketId,
    correlationId: context.correlationId,
  });
  return ok({ imageId, hasMobile, width: largest.width, height: largest.height });
}

/** Pictures in one answer of the library list: the panel shows them as a grid with "Show more". */
export const SLIDE_IMAGES_PER_PAGE = 24;

export interface SlideImageListView {
  readonly items: readonly (SlideImageView & { readonly createdAt: Temporal.Instant })[];
  /** The `before` of the next, older answer; null: there are no older pictures. */
  readonly nextBefore: Id<'SlideImage'> | null;
}

/** The pictures of this Market's library, newest first, a page at a time; for staff. */
export async function listSlideImages(
  deps: Pick<StorefrontDependencies, 'unitOfWork' | 'slideImages'>,
  context: CallContext,
  input: { readonly query?: unknown },
): Promise<Result<SlideImageListView, SlideImageFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const fields: Problems = [];
  const query = (input?.query ?? {}) as Record<string, unknown>;
  for (const key of Object.keys(query)) {
    if (key !== 'before') problem(fields, key, 'unknown');
  }
  let before: Id<'SlideImage'> | null = null;
  if (query['before'] !== undefined) {
    const parsed =
      typeof query['before'] === 'string' ? parseId<'SlideImage'>(query['before']) : null;
    if (parsed === null || !parsed.ok) problem(fields, 'before', 'format');
    else before = parsed.value;
  }
  if (fields.length > 0) return err({ code: 'validation.failed', fields });
  const { market } = context;
  return deps.unitOfWork.run<SlideImageListView, SlideImageFailure>(
    market,
    async () => {
      // One more than a page tells whether there are older ones.
      const rows = await deps.slideImages.list(market, {
        before,
        limit: SLIDE_IMAGES_PER_PAGE + 1,
      });
      const items = rows.slice(0, SLIDE_IMAGES_PER_PAGE);
      return ok({
        items: items.map(({ id, hasMobile, width, height, createdAt }) => ({
          imageId: id,
          hasMobile,
          width,
          height,
          createdAt,
        })),
        nextBefore: rows.length > items.length ? (items.at(-1)?.id ?? null) : null,
      });
    },
    { readOnly: true },
  );
}

function refusal(code: SlideImageRefusalCode): Result<never, SlideImageFailure> {
  // Too many pictures are in flight: the same 503 as a store fault, with a short wait.
  return code === 'file.busy'
    ? err({ code: 'access.unavailable', retryAfterSeconds: IMAGE_BUSY_RETRY_SECONDS })
    : err({ code });
}

/** The bytes of one rendition of a slide image of this Market; anonymous. */
export async function readSlideImage(
  deps: StorefrontDependencies,
  context: CallContext,
  input: { readonly imageId: unknown; readonly size: unknown },
): Promise<Result<SlideImageBytes, SlideImageFailure>> {
  const image = typeof input.imageId === 'string' ? parseId<'SlideImage'>(input.imageId) : null;
  if (image === null || !image.ok) return err({ code: 'storefront.slide-image-not-found' });
  const variant = typeof input.size === 'string' ? splitImageVariant(input.size) : null;
  if (variant === null || !isSlideImageSize(variant.name)) {
    return err({ code: 'storefront.slide-image-not-found' });
  }
  const size = variant.name;
  const { market } = context;
  let rendition;
  try {
    const read = await deps.unitOfWork.run(
      market,
      async () => ok(await deps.slideImages.rendition(market, image.value, size, variant.format)),
      { readOnly: true },
    );
    if (!read.ok) return err({ code: 'access.unavailable' });
    rendition = read.value;
  } catch {
    return err({ code: 'access.unavailable' });
  }
  if (rendition === null) return err({ code: 'storefront.slide-image-not-found' });
  try {
    const bytes = await deps.objectStore.get(rendition.objectKey);
    if (bytes === null) return err({ code: 'storefront.slide-image-not-found' });
    if (!createHash('sha256').update(bytes).digest().equals(rendition.sha256)) {
      logger.error({
        msg: 'storefront.slide-image-read.hash-mismatch',
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
      return err({ code: 'access.unavailable' });
    }
    return ok({ bytes, contentType: IMAGE_CONTENT_TYPE[rendition.format] });
  } catch {
    return err({ code: 'access.unavailable' });
  }
}
