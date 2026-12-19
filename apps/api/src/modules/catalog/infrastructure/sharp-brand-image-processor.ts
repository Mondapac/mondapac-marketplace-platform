import { err, ok } from '@mondapac/shared-kernel';
import type { Result } from '@mondapac/shared-kernel';
import { processImage, type RenditionSpec } from '../../../platform/images/image-pipeline';
import type {
  BrandImageProcessor,
  BrandImageRefusalCode,
  ProcessedBrandRendition,
} from '../application/ports/brand-image-processor';
import {
  MAX_BRAND_IMAGE_UPLOAD_BYTES,
  MIN_BRAND_HEADER,
  MIN_BRAND_LOGO_SIDE,
  type BrandImageSize,
  type BrandImageSlot,
} from '../domain/brand-image';

// A logo is fitted inside a square box (never enlarged, so a 64 px upload still gives both
// sizes); a header is cropped from the centre to 4 to 1.
const LOGO: readonly RenditionSpec[] = [
  { name: 'l256', width: 256, height: 256, fit: 'inside' },
  { name: 'l128', width: 128, height: 128, fit: 'inside' },
];
const HEADER: readonly RenditionSpec[] = [
  { name: 'h1600', width: 1600, height: 400, fit: 'cover' },
  { name: 'h800', width: 800, height: 200, fit: 'cover' },
];
/** The widest (or tallest) accepted logo, longer side divided by shorter. */
export const MAX_LOGO_ASPECT = 4;

type Processed = Result<
  readonly ProcessedBrandRendition[],
  { readonly code: BrandImageRefusalCode }
>;

/** The brand picture processor: the shared pipeline of `platform/images` with the brand shapes. */
export class SharpBrandImageProcessor implements BrandImageProcessor {
  async process(slot: BrandImageSlot, bytes: Buffer): Promise<Processed> {
    if (slot === 'logo') {
      const processed = await processImage(bytes, {
        maxUploadBytes: MAX_BRAND_IMAGE_UPLOAD_BYTES.logo,
        minWidth: MIN_BRAND_LOGO_SIDE,
        minHeight: MIN_BRAND_LOGO_SIDE,
        renditions: LOGO,
        alternateFormats: ['webp', 'avif'],
        transparent: true,
      });
      if (!processed.ok) return processed;
      // A logo keeps its shape (fitted, never enlarged), so the largest rendition tells it.
      const largest = processed.value[0];
      if (
        largest !== undefined &&
        Math.max(largest.width, largest.height) / Math.min(largest.width, largest.height) >
          MAX_LOGO_ASPECT
      ) {
        return err({ code: 'file.bad-shape' });
      }
      return ok(
        processed.value.map(({ name, format, bytes: data, width, height }) => ({
          size: name as BrandImageSize,
          format,
          bytes: data,
          width,
          height,
        })),
      );
    }
    const processed = await processImage(bytes, {
      maxUploadBytes: MAX_BRAND_IMAGE_UPLOAD_BYTES.header,
      minWidth: MIN_BRAND_HEADER.width,
      minHeight: MIN_BRAND_HEADER.height,
      renditions: HEADER,
      alternateFormats: ['webp', 'avif'],
    });
    if (!processed.ok) return processed;
    return ok(
      processed.value.map(({ name, format, bytes: data, width, height }) => ({
        size: name as BrandImageSize,
        format,
        bytes: data,
        width,
        height,
      })),
    );
  }
}
