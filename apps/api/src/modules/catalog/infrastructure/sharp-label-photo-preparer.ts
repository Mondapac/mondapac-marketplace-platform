import { err, ok } from '@mondapac/shared-kernel';
import type { Result } from '@mondapac/shared-kernel';
import { processImage } from '../../../platform/images/image-pipeline';
import { LABEL_PHOTO_MAX_BYTES } from '../domain/food-label-read';
import {
  LABEL_PHOTO_LONGEST_SIDE,
  type LabelPhotoPreparer,
  type LabelPhotoRefusal,
} from '../application/ports/label-read';

/** Small print needs pixels: a label photo under this longest side is refused as too small. */
const MIN_SIDE = 400;

/**
 * {@link LabelPhotoPreparer} on the shared pipeline of `platform/images` (its guarantees are
 * documented there), with one JPEG rendition that fits a {@link LABEL_PHOTO_LONGEST_SIDE} px box
 * without enlarging.
 */
export class SharpLabelPhotoPreparer implements LabelPhotoPreparer {
  async prepare(bytes: Buffer): Promise<Result<Buffer, LabelPhotoRefusal>> {
    const processed = await processImage(bytes, {
      maxUploadBytes: LABEL_PHOTO_MAX_BYTES,
      minLongestSide: MIN_SIDE,
      renditions: [
        {
          name: 'label',
          width: LABEL_PHOTO_LONGEST_SIDE,
          height: LABEL_PHOTO_LONGEST_SIDE,
          fit: 'inside',
        },
      ],
      jpegQuality: 88,
    });
    if (!processed.ok) return err(processed.error.code);
    const photo = processed.value[0];
    return photo === undefined ? err('file.unreadable') : ok(photo.bytes);
  }
}
