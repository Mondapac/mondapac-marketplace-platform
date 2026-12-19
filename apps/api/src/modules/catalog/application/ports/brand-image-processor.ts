import type { Result } from '@mondapac/shared-kernel';
import type { ImageRefusalCode } from '../../../../platform/images/image-pipeline';
import type { BrandImageFormat, BrandImageSize, BrandImageSlot } from '../../domain/brand-image';

/** Why an upload was refused; `file.bad-shape` is a logo wider or taller than 4 to 1. */
export type BrandImageRefusalCode = ImageRefusalCode | 'file.bad-shape';

export interface ProcessedBrandRendition {
  readonly size: BrandImageSize;
  readonly format: BrandImageFormat;
  readonly bytes: Buffer;
  readonly width: number;
  readonly height: number;
}

/**
 * Decodes an upload and writes new files from the pixels (the shared pipeline of `platform/images`:
 * type by content, JPEG, PNG or WebP only, bounded decode, no animation, orientation applied, every
 * metadata block dropped). A logo keeps its transparency (PNG, WebP, AVIF); a header is a photo
 * (JPEG, WebP, AVIF).
 */
export interface BrandImageProcessor {
  process(
    slot: BrandImageSlot,
    bytes: Buffer,
  ): Promise<Result<readonly ProcessedBrandRendition[], { readonly code: BrandImageRefusalCode }>>;
}

export const BRAND_IMAGE_PROCESSOR = Symbol('BRAND_IMAGE_PROCESSOR');
