import { ok } from '@mondapac/shared-kernel';
import type { Result } from '@mondapac/shared-kernel';
import { processImage, processSiteIcon } from '../../../platform/images/image-pipeline';
import type {
  ProcessedSeoFile,
  SeoImageProcessor,
  SeoImageRefusalCode,
} from '../application/ports/seo-image-processor';
import {
  MAX_ICON_UPLOAD_BYTES,
  MAX_SHARE_UPLOAD_BYTES,
  MIN_ICON_SIDE,
  SHARE_IMAGE,
} from '../application/seo-images/seo-image';

type Processed = Result<readonly ProcessedSeoFile[], { readonly code: SeoImageRefusalCode }>;

/** The SEO image processor: the shared pipeline of `platform/images` with the share and icon shapes. */
export class SharpSeoImageProcessor implements SeoImageProcessor {
  async share(bytes: Buffer): Promise<Processed> {
    const processed = await processImage(bytes, {
      maxUploadBytes: MAX_SHARE_UPLOAD_BYTES,
      minWidth: SHARE_IMAGE.width,
      minHeight: SHARE_IMAGE.height,
      renditions: [
        { name: 'share', width: SHARE_IMAGE.width, height: SHARE_IMAGE.height, fit: 'cover' },
      ],
    });
    if (!processed.ok) return processed;
    return ok(
      processed.value.map(({ bytes: data, width, height }) => ({
        size: 'share' as const,
        bytes: data,
        width,
        height,
      })),
    );
  }

  async icon(bytes: Buffer): Promise<Processed> {
    const processed = await processSiteIcon(bytes, {
      maxUploadBytes: MAX_ICON_UPLOAD_BYTES,
      minSide: MIN_ICON_SIDE,
    });
    if (!processed.ok) return processed;
    return ok(
      processed.value.map(({ name, bytes: data, width, height }) => ({
        size: name,
        bytes: data,
        width,
        height,
      })),
    );
  }
}
