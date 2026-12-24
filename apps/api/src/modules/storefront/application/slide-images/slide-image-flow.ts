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
import type { SlideImageShape, StoredSlideRendition } from '../ports/slide-image.store';
import type {
  ProcessedSlideRendition,
  SlideImageForm,
  SlideImageRefusalCode,
} from '../ports/slide-image-processor';
import type { StorefrontDependencies } from '../storefront-dependencies';
import {
  MAX_SLIDE_UPLOAD_BYTES,
  isPopupShape,
  isSlideImageSize,
  removeObjects,
  slideImageObjectKey,
  type SlideImageSize,
} from './slide-image';

// The slide image library (file storage pilot F9): an editor uploads a wide desktop picture and,
// if wanted, a separate tall mobile one; a slide names the result by `content.image.ref`. A
// picture-only popup (popup upgrade PR 3.7) sends one picture that has no wide form, `popup` or
// `mobile` alone: the wide one, which every image of the library has, is cut from it. Anyone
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
  /** It may be the picture of a picture-only popup. */
  readonly hasPopup: boolean;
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

const UPLOADS = ['desktop', 'mobile', 'popup'] as const;

/**
 * An editor uploads an image, each part a base64 picture: `{ desktop, mobile? }` for a slide, or
 * one picture alone for a picture-only popup, `{ popup }` or `{ mobile }`.
 */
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
    if (!(UPLOADS as readonly string[]).includes(key)) problem(fields, key, 'unknown');
  }
  const given = (key: string) => body[key] !== undefined && body[key] !== null;
  // Each picture sent, by the forms to make of it; the first is the one the image is known by.
  const parts: { readonly bytes: Buffer; readonly forms: readonly SlideImageForm[] }[] = [];
  const take = (key: (typeof UPLOADS)[number], forms: readonly SlideImageForm[]) => {
    const bytes = badBase64(fields, key, body[key]);
    if (bytes !== null) parts.push({ bytes, forms });
  };
  if (given('popup')) {
    for (const key of ['desktop', 'mobile']) if (given(key)) problem(fields, key, 'not-allowed');
    take('popup', ['popup', 'cover']);
  } else if (given('mobile') && body['desktop'] === undefined) {
    take('mobile', ['phone', 'cover']);
  } else {
    take('desktop', ['desktop']);
    if (given('mobile')) take('mobile', ['mobile']);
  }
  if (fields.length > 0) return err({ code: 'validation.failed', fields });

  const { market } = context;
  const made: ProcessedSlideRendition[] = [];
  for (const { bytes, forms } of parts) {
    for (const form of forms) {
      const processed = await deps.imageProcessor.process(form, bytes);
      if (!processed.ok) return refusal(processed.error.code);
      made.push(...processed.value);
    }
  }
  const jpegOf = (size: SlideImageSize) =>
    made.find((rendition) => rendition.size === size && rendition.format === 'jpeg');
  const largest = jpegOf('desktop');
  if (largest === undefined) return err({ code: 'file.unreadable' });
  const whole = jpegOf('popup');
  if (whole !== undefined && !isPopupShape(whole.width, whole.height)) {
    return err({ code: 'validation.failed', fields: [{ path: 'popup', code: 'shape' }] });
  }
  const popup = whole === undefined ? null : { width: whole.width, height: whole.height };
  const hasMobile = jpegOf('mobile') !== undefined;

  const imageId = deps.ids.next<'SlideImage'>();
  const renditions: StoredSlideRendition[] = [];
  const stored: string[] = [];
  try {
    for (const rendition of made) {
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
  try {
    await deps.unitOfWork.run<true, never>(market, async () => {
      await deps.slideImages.insert(market, {
        id: imageId,
        uploaderAccountId: admin.accountId,
        hasMobile,
        popup,
        width: largest.width,
        height: largest.height,
        uploadedBytes: parts.reduce((sum, { bytes }) => sum + bytes.length, 0),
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
  return ok({
    imageId,
    hasMobile,
    hasPopup: popup !== null,
    width: largest.width,
    height: largest.height,
  });
}

/** Pictures in one answer of the library list: the panel shows them as a grid with "Show more". */
export const SLIDE_IMAGES_PER_PAGE = 24;

export interface SlideImageListView {
  readonly items: readonly (SlideImageView & { readonly createdAt: Temporal.Instant })[];
  /** The `before` of the next, older answer; null: there are no older pictures. */
  readonly nextBefore: Id<'SlideImage'> | null;
}

/** The pictures of this Market's library (all, or those of one `shape`), newest first, a page at a time; for staff. */
export async function listSlideImages(
  deps: Pick<StorefrontDependencies, 'unitOfWork' | 'slideImages'>,
  context: CallContext,
  input: { readonly query?: unknown },
): Promise<Result<SlideImageListView, SlideImageFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const fields: Problems = [];
  const query = (input?.query ?? {}) as Record<string, unknown>;
  for (const key of Object.keys(query)) {
    if (key !== 'before' && key !== 'shape') problem(fields, key, 'unknown');
  }
  const asked = query['shape'];
  const shape: SlideImageShape | null = asked === 'popup' || asked === 'mobile' ? asked : null;
  if (asked !== undefined && shape === null) problem(fields, 'shape', 'enum');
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
        shape,
        limit: SLIDE_IMAGES_PER_PAGE + 1,
      });
      const items = rows.slice(0, SLIDE_IMAGES_PER_PAGE);
      return ok({
        items: items.map(({ id, hasMobile, hasPopup, width, height, createdAt }) => ({
          imageId: id,
          hasMobile,
          hasPopup,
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
