import { createHash } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, IdGenerator, Result } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { IMAGE_BUSY_RETRY_SECONDS } from '../../../../platform/images/image-pipeline';
import type { ObjectStore } from '../../../../platform/storage/object-store';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { CATALOG_BRAND_EDIT } from '../../contracts/permissions';
import { BrandImageUploadedAudit } from '../../domain/audit';
import {
  BRAND_SLOT_FALLBACK,
  BRAND_SLOT_SIZES,
  MAX_BRAND_IMAGE_UPLOAD_BYTES,
  brandImageObjectKey,
  brandPictureOf,
  isBrandImageSlot,
  type BrandImageSlot,
  type BrandPictureView,
} from '../../domain/brand-image';
import { adminAccountOf, type ValidationFailure } from '../brands/brand-views';
import type { BrandImageProcessor, BrandImageRefusalCode } from '../ports/brand-image-processor';
import type { BrandImageStore, StoredBrandRendition } from '../ports/brand-image.store';

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
const KEYS = ['slot', 'image'] as const;

export interface BrandImageUploadInput {
  readonly slot?: unknown;
  /** The picture as base64. */
  readonly image?: unknown;
}

export interface BrandImageUploadOutput {
  readonly slot: BrandImageSlot;
  /** Use `picture.imageId` as `logoImageId` or `headerImageId` when saving a brand. */
  readonly picture: BrandPictureView;
}

export type BrandImageUploadFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'access.unavailable'; readonly retryAfterSeconds?: number }
  | { readonly code: Exclude<BrandImageRefusalCode, 'file.busy'> }
  | ValidationFailure;

export interface BrandImageUploadDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly brandImages: BrandImageStore;
  readonly brandImageProcessor: BrandImageProcessor;
  readonly objectStore: ObjectStore;
  readonly audit: AuditWriter;
  readonly clock: Clock;
  readonly ids: IdGenerator;
}

/** Deletes objects one by one; a failure leaves an unreachable object, never an error to the caller. */
async function removeObjects(store: ObjectStore, keys: readonly string[]): Promise<void> {
  await Promise.all(keys.map((key) => store.delete(key).catch(() => undefined)));
}

/**
 * `brand-image.upload` (brands v2 phase 2): an admin uploads a brand logo or header picture,
 * `{ slot, image }` with the picture as base64. The server decodes it and writes new files (a logo
 * in two square sizes as PNG, WebP and AVIF; a header cropped to 4 to 1 in two widths as JPEG, WebP
 * and AVIF); the upload is not kept. The picture belongs to no brand yet: the brand form names it
 * on save, which checks its slot. Rule: the key `catalog.brand.edit` and the admin population.
 */
export class BrandImageUpload extends UseCase<
  BrandImageUploadInput,
  BrandImageUploadOutput,
  BrandImageUploadFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.brand-image-upload',
    rule: { kind: 'permissions', allOf: [CATALOG_BRAND_EDIT.key] },
  };

  readonly #logger = new Logger('BrandImageUpload');

  constructor(
    gate: UseCaseGate,
    private readonly deps: BrandImageUploadDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: BrandImageUploadInput,
  ): Promise<Result<BrandImageUploadOutput, BrandImageUploadFailure>> {
    const result = await this.#upload(context, input);
    this.#logger.log({
      msg: 'catalog.brand-image-upload',
      code: result.ok ? 'uploaded' : result.error.code,
      ...(result.ok ? { slot: result.value.slot } : {}),
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return result;
  }

  async #upload(
    context: CallContext,
    input: BrandImageUploadInput,
  ): Promise<Result<BrandImageUploadOutput, BrandImageUploadFailure>> {
    const admin = adminAccountOf(context);
    if (admin === null) return err({ code: 'access.denied' });
    if (typeof input !== 'object' || input === null || Array.isArray(input)) {
      return err({ code: 'validation.failed', fields: [{ path: 'body', code: 'type' }] });
    }
    const fields: { path: string; code: string }[] = [];
    for (const key of Object.keys(input).sort()) {
      if (!(KEYS as readonly string[]).includes(key)) {
        fields.push({ path: key.slice(0, 64), code: 'unknown' });
      }
    }
    const slot = input.slot;
    if (!isBrandImageSlot(slot)) {
      fields.push({ path: 'slot', code: slot === undefined ? 'required' : 'value' });
    }
    const raw = input.image;
    const limit = MAX_BRAND_IMAGE_UPLOAD_BYTES[isBrandImageSlot(slot) ? slot : 'header'];
    let bytes: Buffer | null = null;
    if (typeof raw !== 'string' || raw.length === 0) {
      fields.push({ path: 'image', code: raw === undefined ? 'required' : 'type' });
    } else if (raw.length > Math.ceil((limit * 4) / 3) + 4) {
      fields.push({ path: 'image', code: 'too-large' });
    } else if (raw.length % 4 !== 0 || !BASE64.test(raw)) {
      fields.push({ path: 'image', code: 'format' });
    } else bytes = Buffer.from(raw, 'base64');
    if (fields.length > 0 || bytes === null || !isBrandImageSlot(slot)) {
      return err({ code: 'validation.failed', fields });
    }

    const { deps } = this;
    const { market } = context;
    const processed = await deps.brandImageProcessor.process(slot, bytes);
    if (!processed.ok) {
      return processed.error.code === 'file.busy'
        ? err({ code: 'access.unavailable', retryAfterSeconds: IMAGE_BUSY_RETRY_SECONDS })
        : err({ code: processed.error.code });
    }
    const imageId = deps.ids.next<'BrandImage'>();
    const renditions: StoredBrandRendition[] = [];
    const stored: string[] = [];
    try {
      for (const rendition of processed.value) {
        const objectKey = brandImageObjectKey(imageId, rendition.size, rendition.format);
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
        rendition.size === BRAND_SLOT_SIZES[slot][0] &&
        rendition.format === BRAND_SLOT_FALLBACK[slot],
    );
    if (largest === undefined) {
      await removeObjects(deps.objectStore, stored);
      return err({ code: 'file.unreadable' });
    }
    try {
      await deps.unitOfWork.run<true, never>(market, async () => {
        await deps.brandImages.insert(market, {
          id: imageId,
          slot,
          uploaderAccountId: admin,
          width: largest.width,
          height: largest.height,
          uploadedBytes: bytes.length,
          createdAt: deps.clock.now(),
          renditions,
        });
        await deps.audit.record(
          context,
          BrandImageUploadedAudit.entry(imageId, { after: { slot } }),
        );
        return ok(true);
      });
    } catch (error) {
      await removeObjects(deps.objectStore, stored);
      this.#logger.error({
        msg: 'catalog.brand-image-upload.failed',
        error: error instanceof Error ? error.name : 'unknown',
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
      return err({ code: 'access.unavailable' });
    }
    return ok({
      slot,
      picture: brandPictureOf(market.marketId, slot, {
        id: imageId,
        width: largest.width,
        height: largest.height,
      }),
    });
  }
}
