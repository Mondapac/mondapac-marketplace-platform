import { err, ok } from '@mondapac/shared-kernel';
import type { Result } from '@mondapac/shared-kernel';
import { processImage } from '../../../platform/images/image-pipeline';
import {
  LIST_PHOTO_LONGEST_SIDE,
  LIST_PHOTO_MAX_BYTES,
  LIST_PHOTO_MIN_SIDE,
} from '../domain/list-photo';
import type { ListPhotoPreparer, ListPhotoRefusal } from '../application/ports/list-photo';

/**
 * {@link ListPhotoPreparer} on the shared pipeline of `platform/images` (its guarantees are
 * documented there: type by content, bounded decode, no animation, orientation applied, no
 * metadata written), with one JPEG rendition that fits a 1568 px box without enlarging.
 */
export class SharpListPhotoPreparer implements ListPhotoPreparer {
  async prepare(bytes: Buffer): Promise<Result<Buffer, ListPhotoRefusal>> {
    const processed = await processImage(bytes, {
      maxUploadBytes: LIST_PHOTO_MAX_BYTES,
      minLongestSide: LIST_PHOTO_MIN_SIDE,
      renditions: [
        {
          name: 'list',
          width: LIST_PHOTO_LONGEST_SIDE,
          height: LIST_PHOTO_LONGEST_SIDE,
          fit: 'inside',
        },
      ],
      jpegQuality: 85,
    });
    if (!processed.ok) return err(processed.error.code);
    const photo = processed.value[0];
    return photo === undefined ? err('file.unreadable') : ok(photo.bytes);
  }
}
