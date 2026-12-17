import { createHash } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { IMAGE_BUSY_RETRY_SECONDS } from '../../../../platform/images/image-pipeline';
import { StorefrontSeoImageUploaded, StorefrontSiteIconChanged } from '../../domain/audit';
import { problem, type Problems } from '../../domain/fields';
import { adminOf } from '../page-flow';
import type { ProcessedSeoFile, SeoImageRefusalCode } from '../ports/seo-image-processor';
import type { StoredSeoRendition } from '../ports/seo-image.store';
import type { SeoImageDependencies } from '../storefront-dependencies';
import {
  MAX_ICON_UPLOAD_BYTES,
  MAX_SHARE_UPLOAD_BYTES,
  SITE_ICON_FILES,
  isSeoImageId,
  isSeoImageSize,
  removeSeoObjects,
  seoImageContentType,
  seoImageObjectKey,
  shareImagePath,
  siteIconPath,
  type SeoImageKind,
  type SeoImageSize,
} from './seo-image';

// The pictures of the SEO tab (SEO tab, phase 1): the default share image and the site icon. An
// editor uploads a picture, the server writes new files from its pixels and answers an id. The
// share image is named by `defaultShareImage.ref` of the SEO settings; the site icon is chosen
// when the tab is saved (a new choice row) and is shown by the buyer site from versioned public paths.

const logger = new Logger('StorefrontSeoImage');
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

export type SeoImageFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable'; readonly retryAfterSeconds?: number }
  | { readonly code: 'validation.failed'; readonly fields: Problems }
  | { readonly code: Exclude<SeoImageRefusalCode, 'file.busy'> }
  | { readonly code: 'storefront.seo-image-not-found' };

export interface SeoImageUploadView {
  readonly imageId: Id<'SeoImage'>;
  readonly width: number;
  readonly height: number;
}

/** What the SEO tab shows of the site icon. `version` is null while the leaf icon is in use. */
export interface SiteIconView {
  readonly version: Id<'SeoImage'> | null;
  readonly files: Readonly<Record<string, string>>;
}

export interface SeoImageBytes {
  readonly bytes: Buffer;
  readonly contentType: 'image/jpeg' | 'image/x-icon' | 'image/png';
}

/** The public media block added to the public SEO read: the share picture URL and the site icon. */
export interface PublicSeoMedia {
  readonly shareImageUrl: string | null;
  readonly siteIcon: { readonly version: string; readonly hasIcon: true } | null;
}

function oneBase64(fields: Problems, input: unknown, maxBytes: number): Buffer | null {
  const body =
    typeof input === 'object' && input !== null && !Array.isArray(input)
      ? (input as Record<string, unknown>)
      : null;
  if (body === null) {
    problem(fields, '', 'type');
    return null;
  }
  for (const key of Object.keys(body)) if (key !== 'image') problem(fields, key, 'unknown');
  const value = body['image'];
  if (typeof value !== 'string' || value.length === 0) {
    problem(fields, 'image', value === undefined ? 'required' : 'type');
    return null;
  }
  if (value.length > Math.ceil((maxBytes * 4) / 3) + 4) {
    problem(fields, 'image', 'too-large');
    return null;
  }
  if (value.length % 4 !== 0 || !BASE64.test(value)) {
    problem(fields, 'image', 'format');
    return null;
  }
  return fields.length > 0 ? null : Buffer.from(value, 'base64');
}

function refusal(code: SeoImageRefusalCode): Result<never, SeoImageFailure> {
  // Too many pictures are in flight: the same 503 as a store fault, with a short wait.
  return code === 'file.busy'
    ? err({ code: 'access.unavailable', retryAfterSeconds: IMAGE_BUSY_RETRY_SECONDS })
    : err({ code });
}

/** Writes the files and the rows of one upload; the files are removed again when the rows fail. */
async function store(
  deps: SeoImageDependencies,
  context: CallContext,
  kind: SeoImageKind,
  files: readonly ProcessedSeoFile[],
  uploadedBytes: number,
  admin: { readonly accountId: Id<'Account'> },
): Promise<Result<SeoImageUploadView, SeoImageFailure>> {
  const { market } = context;
  const imageId = deps.ids.next<'SeoImage'>();
  const renditions: StoredSeoRendition[] = [];
  const stored: string[] = [];
  try {
    for (const file of files) {
      const objectKey = seoImageObjectKey(imageId, file.size);
      await deps.objectStore.put(objectKey, file.bytes);
      stored.push(objectKey);
      renditions.push({
        size: file.size,
        objectKey,
        sha256: createHash('sha256').update(file.bytes).digest(),
        byteSize: file.bytes.length,
        width: file.width,
        height: file.height,
      });
    }
  } catch {
    await removeSeoObjects(deps.objectStore, stored);
    return err({ code: 'access.unavailable' });
  }
  const main = renditions.find((r) => r.size === 'share' || r.size === 'icon-512');
  if (main === undefined) {
    await removeSeoObjects(deps.objectStore, stored);
    return err({ code: 'file.unreadable' });
  }
  try {
    await deps.unitOfWork.run<true, never>(market, async () => {
      await deps.seoImages.insert(market, {
        id: imageId,
        kind,
        uploaderAccountId: admin.accountId,
        width: main.width,
        height: main.height,
        uploadedBytes,
        createdAt: deps.clock.now(),
        renditions,
      });
      await deps.audit.record(
        context,
        StorefrontSeoImageUploaded.entry(imageId, { after: { kind } }),
      );
      return ok(true);
    });
  } catch (error) {
    await removeSeoObjects(deps.objectStore, stored);
    logger.error({
      msg: 'storefront.seo-image-upload.failed',
      error: error instanceof Error ? error.name : 'unknown',
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
    return err({ code: 'access.unavailable' });
  }
  logger.log({
    msg: 'storefront.seo-image-upload',
    kind,
    marketId: market.marketId,
    correlationId: context.correlationId,
  });
  return ok({ imageId, width: main.width, height: main.height });
}

/** An editor uploads the default share picture: `{ image }`, a base64 JPEG, PNG or WebP of 1200 x 630 or more. */
export async function uploadShareImage(
  deps: SeoImageDependencies,
  context: CallContext,
  input: unknown,
): Promise<Result<SeoImageUploadView, SeoImageFailure>> {
  const admin = adminOf(context);
  if (admin === null) return err({ code: 'access.denied' });
  const fields: Problems = [];
  const bytes = oneBase64(fields, input, MAX_SHARE_UPLOAD_BYTES);
  if (bytes === null) return err({ code: 'validation.failed', fields });
  const processed = await deps.seoImageProcessor.share(bytes);
  if (!processed.ok) return refusal(processed.error.code);
  return store(deps, context, 'share', processed.value, bytes.length, admin);
}

/** An editor uploads a site icon: `{ image }`, a square base64 picture of 512 pixels or more. It is only stored; saving the SEO tab chooses it ({@link chooseSiteIcon}). */
export async function uploadSiteIcon(
  deps: SeoImageDependencies,
  context: CallContext,
  input: unknown,
): Promise<Result<SeoImageUploadView, SeoImageFailure>> {
  const admin = adminOf(context);
  if (admin === null) return err({ code: 'access.denied' });
  const fields: Problems = [];
  const bytes = oneBase64(fields, input, MAX_ICON_UPLOAD_BYTES);
  if (bytes === null) return err({ code: 'validation.failed', fields });
  const processed = await deps.seoImageProcessor.icon(bytes);
  if (!processed.ok) return refusal(processed.error.code);
  return store(deps, context, 'icon', processed.value, bytes.length, admin);
}

function siteIconFiles(marketId: string, version: string): Readonly<Record<string, string>> {
  return Object.fromEntries(
    Object.keys(SITE_ICON_FILES).map((file) => [file, siteIconPath(marketId, version, file)]),
  );
}

/** What the SEO tab shows: the icon in force (an editor or viewer reads it). */
export async function viewSiteIcon(
  deps: SeoImageDependencies,
  context: CallContext,
): Promise<Result<SiteIconView, SeoImageFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const { market } = context;
  try {
    return await deps.unitOfWork.run<SiteIconView, SeoImageFailure>(
      market,
      async () => {
        const version = await deps.seoImages.currentSiteIcon(market);
        return ok({
          version,
          files: version === null ? {} : siteIconFiles(market.marketId, version),
        });
      },
      { readOnly: true },
    );
  } catch {
    return err({ code: 'access.unavailable' });
  }
}

/**
 * An editor chooses which uploaded icon is the site icon (`{ imageId }`), or none (`{ imageId: null }`:
 * the leaf icon is shown again). The same choice again changes nothing (no row, no audit entry). An
 * id that is not an icon of this Market is `validation.failed`.
 */
export async function chooseSiteIcon(
  deps: SeoImageDependencies,
  context: CallContext,
  input: unknown,
): Promise<Result<SiteIconView, SeoImageFailure>> {
  const admin = adminOf(context);
  if (admin === null) return err({ code: 'access.denied' });
  const body =
    typeof input === 'object' && input !== null && !Array.isArray(input)
      ? (input as Record<string, unknown>)
      : null;
  const fields: Problems = [];
  if (body === null) problem(fields, '', 'type');
  else {
    for (const key of Object.keys(body)) if (key !== 'imageId') problem(fields, key, 'unknown');
    const value = body['imageId'];
    if (value === undefined) problem(fields, 'imageId', 'required');
    else if (value !== null && (typeof value !== 'string' || !isSeoImageId(value))) {
      problem(fields, 'imageId', 'format');
    }
  }
  if (fields.length > 0 || body === null) return err({ code: 'validation.failed', fields });
  const wanted = body['imageId'] as Id<'SeoImage'> | null;
  const { market } = context;
  try {
    return await deps.unitOfWork.run<SiteIconView, SeoImageFailure>(market, async () => {
      if (wanted !== null && (await deps.seoImages.kindOf(market, wanted)) !== 'icon') {
        return err({
          code: 'validation.failed',
          fields: [{ path: 'imageId', code: 'format' }],
        } as const);
      }
      if ((await deps.seoImages.currentSiteIcon(market)) !== wanted) {
        const choiceId = deps.ids.next<'SiteIconChoice'>();
        await deps.seoImages.chooseSiteIcon(market, {
          id: choiceId,
          imageId: wanted,
          chosenByAccountId: admin.accountId,
          chosenAt: deps.clock.now(),
        });
        await deps.audit.record(
          context,
          StorefrontSiteIconChanged.entry(choiceId, {
            after: { removed: wanted === null, imageId: wanted },
          }),
        );
      }
      return ok({
        version: wanted,
        files: wanted === null ? {} : siteIconFiles(market.marketId, wanted),
      });
    });
  } catch {
    return err({ code: 'access.unavailable' });
  }
}

/** The files an admin preview may read, by name: the share picture and three icon sizes. */
const PREVIEW_SIZES: readonly SeoImageSize[] = ['share', 'icon-96', 'icon-192', 'icon-512'];

/**
 * One stored file of an uploaded SEO image, for the admin panel's preview before the picture is
 * saved or chosen (the public routes only serve what is in use). Needs `storefront.seo.view`;
 * an id of another Market or a size that was not made is not found.
 */
export async function readPreviewImage(
  deps: SeoImageDependencies,
  context: CallContext,
  input: { readonly imageId: unknown; readonly size: unknown },
): Promise<Result<SeoImageBytes, SeoImageFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const id = typeof input.imageId === 'string' ? parseId<'SeoImage'>(input.imageId) : null;
  const size = PREVIEW_SIZES.find((candidate) => candidate === input.size);
  if (id === null || !id.ok || size === undefined) {
    return err({ code: 'storefront.seo-image-not-found' });
  }
  return readFile(deps, context, id.value, size, size === 'share' ? 'share' : 'icon');
}

async function readFile(
  deps: SeoImageDependencies,
  context: CallContext,
  imageId: Id<'SeoImage'>,
  size: SeoImageSize,
  kind: SeoImageKind,
): Promise<Result<SeoImageBytes, SeoImageFailure>> {
  const { market } = context;
  let rendition;
  try {
    const read = await deps.unitOfWork.run(
      market,
      async () => {
        if ((await deps.seoImages.kindOf(market, imageId)) !== kind) return ok(null);
        return ok(await deps.seoImages.rendition(market, imageId, size));
      },
      { readOnly: true },
    );
    if (!read.ok) return err({ code: 'access.unavailable' });
    rendition = read.value;
  } catch {
    return err({ code: 'access.unavailable' });
  }
  if (rendition === null) return err({ code: 'storefront.seo-image-not-found' });
  try {
    const bytes = await deps.objectStore.get(rendition.objectKey);
    if (bytes === null) return err({ code: 'storefront.seo-image-not-found' });
    if (!createHash('sha256').update(bytes).digest().equals(rendition.sha256)) {
      logger.error({
        msg: 'storefront.seo-image-read.hash-mismatch',
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
      return err({ code: 'access.unavailable' });
    }
    return ok({ bytes, contentType: seoImageContentType(size) });
  } catch {
    return err({ code: 'access.unavailable' });
  }
}

/** The share picture of this Market; anonymous. An unknown id, another Market's and an icon id all answer not-found. */
export function readShareImage(
  deps: SeoImageDependencies,
  context: CallContext,
  input: { readonly imageId: unknown },
): Promise<Result<SeoImageBytes, SeoImageFailure>> {
  const id = typeof input.imageId === 'string' ? parseId<'SeoImage'>(input.imageId) : null;
  if (id === null || !id.ok)
    return Promise.resolve(err({ code: 'storefront.seo-image-not-found' }));
  return readFile(deps, context, id.value, 'share', 'share');
}

/** One file of a site icon of this Market, by version and file name; anonymous. */
export function readSiteIconFile(
  deps: SeoImageDependencies,
  context: CallContext,
  input: { readonly version: unknown; readonly file: unknown },
): Promise<Result<SeoImageBytes, SeoImageFailure>> {
  const id = typeof input.version === 'string' ? parseId<'SeoImage'>(input.version) : null;
  const size =
    typeof input.file === 'string' && Object.hasOwn(SITE_ICON_FILES, input.file)
      ? SITE_ICON_FILES[input.file]
      : undefined;
  if (id === null || !id.ok || size === undefined || !isSeoImageSize(size)) {
    return Promise.resolve(err({ code: 'storefront.seo-image-not-found' }));
  }
  return readFile(deps, context, id.value, size, 'icon');
}

/**
 * The media block of the public SEO read: the URL of the share picture (only when the setting's
 * ref is an uploaded share image of this Market) and the site icon in force, or null for the leaf.
 */
export async function viewPublicSeoMedia(
  deps: SeoImageDependencies,
  context: CallContext,
  input: { readonly shareRef: string | null },
): Promise<Result<PublicSeoMedia, never>> {
  const { market } = context;
  try {
    const read = await deps.unitOfWork.run<PublicSeoMedia, never>(
      market,
      async () => {
        const ref = input.shareRef;
        const shareImageUrl =
          ref !== null &&
          isSeoImageId(ref) &&
          (await deps.seoImages.kindOf(market, ref)) === 'share'
            ? shareImagePath(market.marketId, ref)
            : null;
        const version = await deps.seoImages.currentSiteIcon(market);
        return ok({
          shareImageUrl,
          siteIcon: version === null ? null : { version, hasIcon: true as const },
        });
      },
      { readOnly: true },
    );
    return read.ok ? read : ok({ shareImageUrl: null, siteIcon: null });
  } catch {
    // The media are optional: a fault here must not take the SEO read down with it.
    return ok({ shareImageUrl: null, siteIcon: null });
  }
}
