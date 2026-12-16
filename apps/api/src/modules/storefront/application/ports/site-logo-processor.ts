import type { Result } from '@mondapac/shared-kernel';
import type { ImageRefusalCode } from '../../../../platform/images/image-pipeline';
import type { LogoFormat, LogoSize, LogoSlot } from '../../domain/site-logo';

/** Why an upload was refused; `file.bad-shape` is a wide logo wider than 8 to 1. */
export type SiteLogoRefusalCode = ImageRefusalCode | 'file.bad-shape';

export interface ProcessedLogoRendition {
  readonly size: LogoSize;
  readonly format: LogoFormat;
  readonly bytes: Buffer;
  readonly width: number;
  readonly height: number;
}

/**
 * Decodes an upload and writes new files from the pixels (the shared pipeline: type by content,
 * bounded decode, no animation, orientation applied, every metadata block dropped). Transparency is
 * kept: PNG, WebP and AVIF, never JPEG.
 */
export interface SiteLogoProcessor {
  process(
    slot: LogoSlot,
    bytes: Buffer,
  ): Promise<Result<readonly ProcessedLogoRendition[], { readonly code: SiteLogoRefusalCode }>>;
}

export const SITE_LOGO_PROCESSOR = Symbol('STOREFRONT_SITE_LOGO_PROCESSOR');
