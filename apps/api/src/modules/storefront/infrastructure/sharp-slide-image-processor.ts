import { ok } from '@mondapac/shared-kernel';
import type { Result } from '@mondapac/shared-kernel';
import { processImage, type RenditionSpec } from '../../../platform/images/image-pipeline';
import type {
  ProcessedSlideRendition,
  SlideImageForm,
  SlideImageProcessor,
  SlideImageRefusalCode,
} from '../application/ports/slide-image-processor';
import {
  MAX_SLIDE_UPLOAD_BYTES,
  type SlideImageSize,
} from '../application/slide-images/slide-image';

const WIDE: readonly RenditionSpec[] = [
  { name: 'desktop', width: 1920, height: 720, fit: 'cover' },
  { name: 'desktop-small', width: 960, height: 360, fit: 'cover' },
];
const TALL: readonly RenditionSpec[] = [
  { name: 'mobile', width: 800, height: 1000, fit: 'cover' },
  { name: 'mobile-small', width: 400, height: 500, fit: 'cover' },
];

// The shapes of a slide picture: wide for desktop (about 8:3) and tall for mobile (4:5). Both are
// cropped from the centre and never enlarged: a smaller upload gives smaller renditions in the
// same shape, down to the least size. A popup picture is never cropped: its words are part of it.
const SPECS: Record<
  SlideImageForm,
  {
    readonly minWidth: number;
    readonly minHeight: number;
    readonly renditions: readonly RenditionSpec[];
  }
> = {
  desktop: {
    minWidth: 960,
    minHeight: 360,
    renditions: WIDE,
  },
  mobile: {
    minWidth: 400,
    minHeight: 500,
    renditions: TALL,
  },
  popup: {
    minWidth: 800,
    minHeight: 600,
    renditions: [
      { name: 'popup', width: 1200, height: 1200, fit: 'inside' },
      { name: 'popup-small', width: 600, height: 600, fit: 'inside' },
    ],
  },
  phone: { minWidth: 640, minHeight: 800, renditions: TALL },
  // The upload already passed the least size of its own form.
  cover: { minWidth: 1, minHeight: 1, renditions: WIDE },
};

/**
 * The slide image processor: the shared pipeline of `platform/images` with the slide shapes. What
 * the pipeline guarantees (type by content, bounded decode, no animation, orientation applied,
 * every metadata block dropped, transparency flattened onto white) is documented there.
 */
export class SharpSlideImageProcessor implements SlideImageProcessor {
  async process(
    form: SlideImageForm,
    bytes: Buffer,
  ): Promise<Result<readonly ProcessedSlideRendition[], { readonly code: SlideImageRefusalCode }>> {
    const spec = SPECS[form];
    const processed = await processImage(bytes, {
      maxUploadBytes: MAX_SLIDE_UPLOAD_BYTES,
      minWidth: spec.minWidth,
      minHeight: spec.minHeight,
      renditions: spec.renditions,
      alternateFormats: ['webp', 'avif'],
    });
    if (!processed.ok) return processed;
    return ok(
      processed.value.map(({ name, format, bytes: data, width, height }) => ({
        size: name as SlideImageSize,
        format,
        bytes: data,
        width,
        height,
      })),
    );
  }
}
