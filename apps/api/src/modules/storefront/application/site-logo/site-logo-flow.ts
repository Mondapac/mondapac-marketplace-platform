import { createHash } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { IMAGE_BUSY_RETRY_SECONDS } from '../../../../platform/images/image-pipeline';
import { splitImageVariant } from '../../../../platform/images/image-variant';
import { StorefrontSiteLogoChanged, StorefrontSiteLogoUploaded } from '../../domain/audit';
import { problem, type Problems } from '../../domain/fields';
import {
  DEFAULT_SITE_LOGO,
  LOGO_CONTENT_TYPE,
  LOGO_FORMATS,
  MAX_LOGO_UPLOAD_BYTES,
  changedSlots,
  isLogoSize,
  isLogoSlot,
  normaliseAlt,
  type LogoFormat,
  type LogoSize,
  type LogoSlot,
  type SiteLogoSettings,
} from '../../domain/site-logo';
import { adminOf } from '../page-flow';
import type { SiteLogoRefusalCode } from '../ports/site-logo-processor';
import type { LogoImageFacts, StoredLogoRendition } from '../ports/site-logo.store';
import type { SiteLogoDependencies } from '../storefront-dependencies';
import { logoImagePath, logoObjectKey, removeObjects } from './site-logo';

// The site logo (storefront settings, Logo tab): an admin uploads a picture for a slot, then saves
// which picture each slot shows. The pictures are rebuilt by the server (PNG, WebP, AVIF; never
// JPEG, so transparency stays) and anyone may read one by its unguessable id; saving publishes at
// once. Settings are insert-only versions, so two admins cannot overwrite each other.

const logger = new Logger('StorefrontSiteLogo');
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

export type SiteLogoFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable'; readonly retryAfterSeconds?: number }
  | { readonly code: 'validation.failed'; readonly fields: Problems }
  | { readonly code: Exclude<SiteLogoRefusalCode, 'file.busy'> }
  | { readonly code: 'storefront.conflict' }
  | { readonly code: 'storefront.site-logo-image-not-found' };

/** The paths of one picture: both sizes in PNG, WebP and AVIF. */
export interface LogoPictureView {
  readonly imageId: string;
  readonly width: number;
  readonly height: number;
  readonly sizes: Readonly<
    Record<string, { readonly png: string; readonly webp: string; readonly avif: string }>
  >;
}

export interface SiteLogoView {
  readonly version: number;
  readonly main: LogoPictureView | null;
  readonly mark: LogoPictureView | null;
  readonly footer: LogoPictureView | null;
  readonly footerEnabled: boolean;
  readonly altText: string | null;
}

export interface LogoImageView {
  readonly imageId: Id<'SiteLogoImage'>;
  readonly slot: LogoSlot;
  readonly width: number;
  readonly height: number;
}

export interface LogoImageBytes {
  readonly bytes: Buffer;
  readonly contentType: (typeof LOGO_CONTENT_TYPE)[LogoFormat];
}

const SIZES_OF: Readonly<Record<LogoSlot, readonly LogoSize[]>> = {
  main: ['h40', 'h80'],
  footer: ['h40', 'h80'],
  mark: ['m32', 'm64'],
};

function pictureOf(
  marketId: string,
  imageId: string | null,
  slot: LogoSlot,
  facts: ReadonlyMap<string, LogoImageFacts>,
): LogoPictureView | null {
  if (imageId === null) return null;
  const image = facts.get(imageId);
  if (image === undefined) return null;
  return {
    imageId,
    width: image.width,
    height: image.height,
    sizes: Object.fromEntries(
      SIZES_OF[slot].map((size) => [
        size,
        {
          png: logoImagePath(marketId, imageId, size, 'png'),
          webp: logoImagePath(marketId, imageId, size, 'webp'),
          avif: logoImagePath(marketId, imageId, size, 'avif'),
        },
      ]),
    ),
  };
}

async function viewOf(
  deps: SiteLogoDependencies,
  context: CallContext,
  version: number,
  settings: SiteLogoSettings,
  forPublic: boolean,
): Promise<SiteLogoView> {
  const ids = [settings.mainImageId, settings.markImageId, settings.footerImageId].filter(
    (id): id is string => id !== null,
  );
  const facts = await deps.siteLogos.images(context.market, ids);
  const marketId = context.market.marketId;
  const footerShown = !forPublic || settings.footerEnabled;
  return {
    version,
    main: pictureOf(marketId, settings.mainImageId, 'main', facts),
    mark: pictureOf(marketId, settings.markImageId, 'mark', facts),
    footer: footerShown ? pictureOf(marketId, settings.footerImageId, 'footer', facts) : null,
    footerEnabled: settings.footerEnabled,
    altText: settings.altText,
  };
}

async function current(deps: SiteLogoDependencies, context: CallContext) {
  const record = await deps.siteLogos.latest(context.market);
  return record === null
    ? { version: 0, settings: DEFAULT_SITE_LOGO }
    : { version: record.version, settings: record.settings };
}

/** The settings in force and the pictures they name, for the admin tab. */
export async function viewAdminSiteLogo(
  deps: SiteLogoDependencies,
  context: CallContext,
): Promise<Result<SiteLogoView, SiteLogoFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  try {
    return await deps.unitOfWork.run<SiteLogoView, SiteLogoFailure>(
      context.market,
      async () => {
        const { version, settings } = await current(deps, context);
        return ok(await viewOf(deps, context, version, settings, false));
      },
      { readOnly: true },
    );
  } catch {
    return err({ code: 'access.unavailable' });
  }
}

/** What the buyer site shows, with no session: a footer picture only when the footer has its own. */
export async function viewPublicSiteLogo(
  deps: SiteLogoDependencies,
  context: CallContext,
): Promise<Result<SiteLogoView, SiteLogoFailure>> {
  try {
    return await deps.unitOfWork.run<SiteLogoView, SiteLogoFailure>(
      context.market,
      async () => {
        const { version, settings } = await current(deps, context);
        return ok(await viewOf(deps, context, version, settings, true));
      },
      { readOnly: true },
    );
  } catch {
    return err({ code: 'access.unavailable' });
  }
}

/** Checks one base64 field; null when the field is fine. */
function badBase64(fields: Problems, name: string, value: unknown): Buffer | null {
  if (typeof value !== 'string' || value.length === 0) {
    problem(fields, name, value === undefined ? 'required' : 'type');
    return null;
  }
  if (value.length > Math.ceil((MAX_LOGO_UPLOAD_BYTES * 4) / 3) + 4) {
    problem(fields, name, 'too-large');
    return null;
  }
  if (value.length % 4 !== 0 || !BASE64.test(value)) {
    problem(fields, name, 'format');
    return null;
  }
  return Buffer.from(value, 'base64');
}

/** An admin uploads one logo picture: `{ slot, image }`, the picture as base64. */
export async function uploadLogoImage(
  deps: SiteLogoDependencies,
  context: CallContext,
  input: unknown,
): Promise<Result<LogoImageView, SiteLogoFailure>> {
  const admin = adminOf(context);
  if (admin === null) return err({ code: 'access.denied' });
  const body =
    typeof input === 'object' && input !== null && !Array.isArray(input)
      ? (input as Record<string, unknown>)
      : null;
  if (body === null) {
    return err({ code: 'validation.failed', fields: [{ path: '', code: 'type' }] });
  }
  const fields: Problems = [];
  for (const key of Object.keys(body)) {
    if (key !== 'slot' && key !== 'image') problem(fields, key, 'unknown');
  }
  const slot = body['slot'];
  if (!isLogoSlot(slot)) problem(fields, 'slot', slot === undefined ? 'required' : 'value');
  const bytes = badBase64(fields, 'image', body['image']);
  if (fields.length > 0 || bytes === null || !isLogoSlot(slot)) {
    return err({ code: 'validation.failed', fields });
  }

  const { market } = context;
  const processed = await deps.logoProcessor.process(slot, bytes);
  if (!processed.ok) {
    return processed.error.code === 'file.busy'
      ? err({ code: 'access.unavailable', retryAfterSeconds: IMAGE_BUSY_RETRY_SECONDS })
      : err({ code: processed.error.code });
  }
  const imageId = deps.ids.next<'SiteLogoImage'>();
  const renditions: StoredLogoRendition[] = [];
  const stored: string[] = [];
  try {
    for (const rendition of processed.value) {
      const objectKey = logoObjectKey(imageId, rendition.size, rendition.format);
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
    (rendition) =>
      rendition.format === 'png' && rendition.size === (slot === 'mark' ? 'm64' : 'h80'),
  );
  if (largest === undefined) {
    await removeObjects(deps.objectStore, stored);
    return err({ code: 'file.unreadable' });
  }
  try {
    await deps.unitOfWork.run<true, never>(market, async () => {
      await deps.siteLogos.insertImage(market, {
        id: imageId,
        slot,
        uploaderAccountId: admin.accountId,
        width: largest.width,
        height: largest.height,
        uploadedBytes: bytes.length,
        createdAt: deps.clock.now(),
        renditions,
      });
      await deps.audit.record(
        context,
        StorefrontSiteLogoUploaded.entry(imageId, { after: { slot } }),
      );
      return ok(true);
    });
  } catch (error) {
    await removeObjects(deps.objectStore, stored);
    logger.error({
      msg: 'storefront.site-logo-upload.failed',
      error: error instanceof Error ? error.name : 'unknown',
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
    return err({ code: 'access.unavailable' });
  }
  logger.log({
    msg: 'storefront.site-logo-upload',
    slot,
    marketId: market.marketId,
    correlationId: context.correlationId,
  });
  return ok({ imageId, slot, width: largest.width, height: largest.height });
}

const SAVE_KEYS = [
  'expectedVersion',
  'mainImageId',
  'markImageId',
  'footerImageId',
  'footerEnabled',
  'altText',
] as const;

/** An optional picture id of the save body: null clears the slot. */
function pictureField(fields: Problems, body: Record<string, unknown>, name: string) {
  const value = body[name];
  if (value === null) return null;
  if (typeof value !== 'string') {
    problem(fields, name, value === undefined ? 'required' : 'type');
    return undefined;
  }
  const parsed = parseId<'SiteLogoImage'>(value);
  if (!parsed.ok) {
    problem(fields, name, 'format');
    return undefined;
  }
  return parsed.value;
}

/**
 * An admin saves the whole logo state: which picture each slot shows, the footer switch and the
 * alt text. `expectedVersion` is the version the screen was loaded from.
 */
export async function saveSiteLogo(
  deps: SiteLogoDependencies,
  context: CallContext,
  input: unknown,
): Promise<Result<SiteLogoView, SiteLogoFailure>> {
  const admin = adminOf(context);
  if (admin === null) return err({ code: 'access.denied' });
  const body =
    typeof input === 'object' && input !== null && !Array.isArray(input)
      ? (input as Record<string, unknown>)
      : null;
  if (body === null) {
    return err({ code: 'validation.failed', fields: [{ path: '', code: 'type' }] });
  }
  const fields: Problems = [];
  for (const key of Object.keys(body)) {
    if (!(SAVE_KEYS as readonly string[]).includes(key)) problem(fields, key, 'unknown');
  }
  const expected = body['expectedVersion'];
  if (typeof expected !== 'number' || !Number.isInteger(expected) || expected < 0) {
    problem(fields, 'expectedVersion', expected === undefined ? 'required' : 'type');
  }
  const mainImageId = pictureField(fields, body, 'mainImageId');
  const markImageId = pictureField(fields, body, 'markImageId');
  const footerImageId = pictureField(fields, body, 'footerImageId');
  const footerEnabled = body['footerEnabled'];
  if (typeof footerEnabled !== 'boolean') {
    problem(fields, 'footerEnabled', footerEnabled === undefined ? 'required' : 'type');
  }
  let altText: string | null = null;
  const rawAlt = body['altText'];
  if (rawAlt !== null && rawAlt !== undefined) {
    if (typeof rawAlt !== 'string') problem(fields, 'altText', 'type');
    else {
      const normalised = normaliseAlt(rawAlt);
      if (normalised === false) problem(fields, 'altText', 'length');
      else altText = normalised;
    }
  }
  if (footerEnabled === true && footerImageId === null)
    problem(fields, 'footerImageId', 'required');
  if (
    fields.length > 0 ||
    typeof expected !== 'number' ||
    typeof footerEnabled !== 'boolean' ||
    mainImageId === undefined ||
    markImageId === undefined ||
    footerImageId === undefined
  ) {
    return err({ code: 'validation.failed', fields });
  }
  const next: SiteLogoSettings = {
    mainImageId,
    markImageId,
    footerImageId,
    footerEnabled,
    altText,
  };
  const now = deps.clock.now();
  try {
    return await deps.unitOfWork.run<SiteLogoView, SiteLogoFailure>(context.market, async () => {
      const { version: currentVersion, settings: before } = await current(deps, context);
      // The screen was loaded from an older version: another admin saved meanwhile.
      if (expected !== currentVersion) return err({ code: 'storefront.conflict' } as const);
      const slots: readonly [LogoSlot, string | null][] = [
        ['main', mainImageId],
        ['mark', markImageId],
        ['footer', footerImageId],
      ];
      const named = slots.filter((entry): entry is [LogoSlot, string] => entry[1] !== null);
      const facts = await deps.siteLogos.images(
        context.market,
        named.map(([, id]) => id),
      );
      const wrong: Problems = [];
      const wrongNames = { main: 'mainImageId', mark: 'markImageId', footer: 'footerImageId' };
      for (const [slot, id] of named) {
        // An unknown picture, one of another Market and one made for another slot are alike.
        if (facts.get(id)?.slot !== slot) problem(wrong, wrongNames[slot], 'not-found');
      }
      if (wrong.length > 0) return err({ code: 'validation.failed', fields: wrong } as const);

      const slotsChanged = changedSlots(before, next);
      const altChanged = before.altText !== next.altText;
      if (slotsChanged.length === 0 && !altChanged) {
        return ok(await viewOf(deps, context, currentVersion, before, false));
      }
      const version = currentVersion + 1;
      const written = await deps.siteLogos.append(context.market, {
        version,
        settings: next,
        changedAt: now,
        changedBy: admin.accountId,
      });
      if (!written) return err({ code: 'storefront.conflict' } as const);
      await deps.audit.record(
        context,
        StorefrontSiteLogoChanged.entry('site-logo', {
          before: { version: currentVersion },
          after: { version, changed: slotsChanged, altChanged },
        }),
      );
      return ok(await viewOf(deps, context, version, next, false));
    });
  } catch (error) {
    logger.error({
      msg: 'storefront.site-logo-save.failed',
      error: error instanceof Error ? error.name : 'unknown',
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return err({ code: 'access.unavailable' });
  }
}

/** The bytes of one rendition of a site logo picture of this Market; anonymous. */
export async function readLogoImage(
  deps: SiteLogoDependencies,
  context: CallContext,
  input: { readonly imageId: unknown; readonly size: unknown },
): Promise<Result<LogoImageBytes, SiteLogoFailure>> {
  const notFound = err({ code: 'storefront.site-logo-image-not-found' } as const);
  const image = typeof input.imageId === 'string' ? parseId<'SiteLogoImage'>(input.imageId) : null;
  if (image === null || !image.ok) return notFound;
  const variant = typeof input.size === 'string' ? splitImageVariant(input.size) : null;
  if (variant === null || !isLogoSize(variant.name)) return notFound;
  // No ending is the PNG (the pipeline's JPEG slot is the default of a route without a format).
  const format: LogoFormat = variant.format === 'jpeg' ? 'png' : variant.format;
  if (!LOGO_FORMATS.includes(format)) return notFound;
  const size = variant.name;
  const { market } = context;
  let rendition;
  try {
    const read = await deps.unitOfWork.run(
      market,
      async () => ok(await deps.siteLogos.rendition(market, image.value, size, format)),
      { readOnly: true },
    );
    if (!read.ok) return err({ code: 'access.unavailable' });
    rendition = read.value;
  } catch {
    return err({ code: 'access.unavailable' });
  }
  if (rendition === null) return notFound;
  try {
    const bytes = await deps.objectStore.get(rendition.objectKey);
    if (bytes === null) return notFound;
    if (!createHash('sha256').update(bytes).digest().equals(rendition.sha256)) {
      logger.error({
        msg: 'storefront.site-logo-read.hash-mismatch',
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
      return err({ code: 'access.unavailable' });
    }
    return ok({ bytes, contentType: LOGO_CONTENT_TYPE[rendition.format] });
  } catch {
    return err({ code: 'access.unavailable' });
  }
}
