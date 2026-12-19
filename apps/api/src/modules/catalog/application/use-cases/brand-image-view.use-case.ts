import { createHash } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { splitImageVariant } from '../../../../platform/images/image-variant';
import type { ObjectStore } from '../../../../platform/storage/object-store';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import {
  BRAND_IMAGE_CONTENT_TYPE,
  BRAND_SLOT_FALLBACK,
  BRAND_SLOT_FORMATS,
  isBrandImageSize,
  slotOfSize,
  type BrandImageFormat,
} from '../../domain/brand-image';
import type { BrandImageStore, StoredBrandRendition } from '../ports/brand-image.store';

export interface BrandImageViewInput {
  readonly imageId: unknown;
  /** `l256`, `l256.webp`, `h1600.avif`, ...: the size, then the format after a dot. */
  readonly size: unknown;
}

export interface BrandImageViewOutput {
  readonly bytes: Buffer;
  readonly contentType: (typeof BRAND_IMAGE_CONTENT_TYPE)[BrandImageFormat];
}

export type BrandImageViewFailure =
  { readonly code: 'brand-image.not-found' } | { readonly code: 'access.unavailable' };

export interface BrandImageViewDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly brandImages: BrandImageStore;
  readonly objectStore: ObjectStore;
}

/**
 * `brand-image.view` (brands v2 phase 2): the bytes of one rendition of a brand picture, with no
 * session (the buyer site's `<img>` and the admin preview). Rule `anonymous`: a brand logo is not
 * secret, and an uploaded but never saved picture is reachable only by whoever holds its
 * unguessable id. The key is read from the stored rendition row, never built from the request, and
 * the bytes are checked against the stored hash. Anything unknown is one `brand-image.not-found`.
 */
export class BrandImageView extends UseCase<
  BrandImageViewInput,
  BrandImageViewOutput,
  BrandImageViewFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'catalog.brand-image-view',
    rule: { kind: 'anonymous' },
  };

  readonly #logger = new Logger('BrandImageView');

  constructor(
    gate: UseCaseGate,
    private readonly deps: BrandImageViewDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: BrandImageViewInput,
  ): Promise<Result<BrandImageViewOutput, BrandImageViewFailure>> {
    const notFound = err({ code: 'brand-image.not-found' } as const);
    const image = typeof input?.imageId === 'string' ? parseId<'BrandImage'>(input.imageId) : null;
    if (image === null || !image.ok) return notFound;
    const variant = typeof input.size === 'string' ? splitImageVariant(input.size) : null;
    if (variant === null || !isBrandImageSize(variant.name)) return notFound;
    const size = variant.name;
    const slot = slotOfSize(size);
    // No ending is the slot's fallback (PNG for a logo, JPEG for a header).
    const format: BrandImageFormat =
      variant.format === 'jpeg' ? BRAND_SLOT_FALLBACK[slot] : variant.format;
    if (!BRAND_SLOT_FORMATS[slot].includes(format)) return notFound;
    const { market } = context;
    const { deps } = this;
    let rendition: StoredBrandRendition | null;
    try {
      const read = await deps.unitOfWork.run(
        market,
        async () => ok(await deps.brandImages.rendition(market, image.value, size, format)),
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
        this.#logger.error({
          msg: 'catalog.brand-image-view.hash-mismatch',
          marketId: market.marketId,
          correlationId: context.correlationId,
        });
        return err({ code: 'access.unavailable' });
      }
      return ok({ bytes, contentType: BRAND_IMAGE_CONTENT_TYPE[rendition.format] });
    } catch {
      return err({ code: 'access.unavailable' });
    }
  }
}
