import { err, ok } from '@mondapac/shared-kernel';
import type { Result } from '@mondapac/shared-kernel';
import { processImage, type RenditionSpec } from '../../../platform/images/image-pipeline';
import type {
  ProcessedLogoRendition,
  SiteLogoProcessor,
  SiteLogoRefusalCode,
} from '../application/ports/site-logo-processor';
import {
  MAX_LOGO_ASPECT,
  MAX_LOGO_UPLOAD_BYTES,
  MIN_LOGO_SIDE,
  type LogoSize,
  type LogoSlot,
} from '../domain/site-logo';

// A wide logo is fitted inside a box of the given height and any width (never enlarged, so a
// 120 px tall upload still gives both heights); the mark is cropped square from the centre.
const WIDE: readonly RenditionSpec[] = [
  { name: 'h80', width: 2000, height: 80, fit: 'inside' },
  { name: 'h40', width: 1000, height: 40, fit: 'inside' },
];
const SQUARE: readonly RenditionSpec[] = [
  { name: 'm64', width: 64, height: 64, fit: 'cover' },
  { name: 'm32', width: 32, height: 32, fit: 'cover' },
];

/** The site logo processor: the shared pipeline of `platform/images` with the logo shapes. */
export class SharpSiteLogoProcessor implements SiteLogoProcessor {
  async process(
    slot: LogoSlot,
    bytes: Buffer,
  ): Promise<Result<readonly ProcessedLogoRendition[], { readonly code: SiteLogoRefusalCode }>> {
    const mark = slot === 'mark';
    const processed = await processImage(bytes, {
      maxUploadBytes: MAX_LOGO_UPLOAD_BYTES,
      minWidth: mark ? MIN_LOGO_SIDE : undefined,
      minHeight: MIN_LOGO_SIDE,
      renditions: mark ? SQUARE : WIDE,
      alternateFormats: ['webp', 'avif'],
      transparent: true,
    });
    if (!processed.ok) return processed;
    // A wide logo keeps its shape (fitted, never enlarged), so the widest rendition tells it.
    const widest = processed.value[0];
    if (!mark && widest !== undefined && widest.width / widest.height > MAX_LOGO_ASPECT) {
      return err({ code: 'file.bad-shape' });
    }
    return ok(
      processed.value.map(({ name, format, bytes: data, width, height }) => ({
        size: name as LogoSize,
        format,
        bytes: data,
        width,
        height,
      })),
    );
  }
}
