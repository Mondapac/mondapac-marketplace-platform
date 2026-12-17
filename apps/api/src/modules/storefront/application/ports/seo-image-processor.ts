import type { Result } from '@mondapac/shared-kernel';
import type { IconRefusalCode, ImageRefusalCode } from '../../../../platform/images/image-pipeline';
import type { SeoImageSize } from '../seo-images/seo-image';

export type SeoImageRefusalCode = IconRefusalCode | ImageRefusalCode;

export interface ProcessedSeoFile {
  readonly size: SeoImageSize;
  readonly bytes: Buffer;
  readonly width: number;
  readonly height: number;
}

/**
 * Decodes an upload and writes new files from the pixels (the shared pipeline: type by content,
 * bounded decode, no animation, orientation applied, every metadata block dropped).
 */
export interface SeoImageProcessor {
  /** The default share picture: one 1200 x 630 JPEG. */
  share(
    bytes: Buffer,
  ): Promise<Result<readonly ProcessedSeoFile[], { readonly code: SeoImageRefusalCode }>>;
  /** The site icon set from one square picture. */
  icon(
    bytes: Buffer,
  ): Promise<Result<readonly ProcessedSeoFile[], { readonly code: SeoImageRefusalCode }>>;
}

export const SEO_IMAGE_PROCESSOR = Symbol('STOREFRONT_SEO_IMAGE_PROCESSOR');
