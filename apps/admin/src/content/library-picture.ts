import { callApi } from '../api/client.ts';
import { prepareImage, type ImageCrop } from '../categories/image-prepare.ts';

// One upload to the slide image library (storefront), the library every CMS picture lives in: the
// page editor's module pictures and the mega menus use it. It needs `storefront.slide.edit`.

export const PICTURE_TYPES = 'image/jpeg,image/png,image/webp';

/** The upload's refusals by the API's file code; the rest read as a plain failure. */
const REASONS: Readonly<Record<string, string>> = {
  'file.unsupported-type': 'type',
  'file.too-large': 'too-large',
  'file.too-small': 'too-small',
  'file.too-many-pixels': 'too-many-pixels',
  'file.unreadable': 'unreadable',
  'validation.failed': 'unreadable',
  'access.denied': 'denied',
};

export type LibraryPicture =
  | {
      readonly kind: 'ready';
      readonly imageId: string;
      /** The picture as sent. The panel's policy lets one come from itself or from data, not blob. */
      readonly preview: string;
    }
  | { readonly kind: 'signed-out' }
  /** `reason` is a key of `content.pages.editor.upload.error`. */
  | { readonly kind: 'refused'; readonly reason: string; readonly width: number | null };

/** The width of a picture file in pixels, or null when this browser cannot tell. */
async function widthOf(file: File): Promise<number | null> {
  try {
    const bitmap = await createImageBitmap(file);
    const { width } = bitmap;
    bitmap.close();
    return width;
  } catch {
    return null;
  }
}

/** The width of the part of `file` that was sent. */
async function sentWidth(file: File, crop: ImageCrop | undefined): Promise<number | null> {
  const width = await widthOf(file);
  return width === null ? null : Math.round(width * (crop?.width ?? 1));
}

/**
 * Shrinks a picture and sends it to the library. `phone`: a tall picture for phones beside it, or
 * `same` when the picture itself is tall and serves both. `crop`: only that part of `file` is sent.
 */
export async function uploadLibraryPicture(
  file: File,
  phone: File | 'same' | null,
  csrfToken: string,
  crop?: ImageCrop,
): Promise<LibraryPicture> {
  const wide = await prepareImage(file, crop);
  if (wide.kind === 'refused') return { kind: 'refused', reason: wide.reason, width: null };
  const tall = phone === null ? null : phone === 'same' ? wide : await prepareImage(phone);
  if (tall?.kind === 'refused') return { kind: 'refused', reason: tall.reason, width: null };
  return sendPicture(
    tall === null ? { desktop: wide.data } : { desktop: wide.data, mobile: tall.data },
    wide.data,
    csrfToken,
    // Only the main picture's width is told: a refusal of a phone picture has another minimum.
    () => (phone instanceof File ? Promise.resolve(null) : sentWidth(file, crop)),
  );
}

/**
 * Sends one picture of a picture-only popup by itself: `popup`, the whole popup, or `mobile`, its
 * tall one for phones.
 */
export async function uploadPopupPicture(
  file: File,
  as: 'popup' | 'mobile',
  csrfToken: string,
  crop: ImageCrop,
): Promise<LibraryPicture> {
  const made = await prepareImage(file, crop);
  if (made.kind === 'refused') return { kind: 'refused', reason: made.reason, width: null };
  return sendPicture({ [as]: made.data }, made.data, csrfToken, () => sentWidth(file, crop));
}

async function sendPicture(
  body: Readonly<Record<string, string>>,
  shown: string,
  csrfToken: string,
  /** The width to tell when it was too small; null: it is not told. */
  smallWidth: () => Promise<number | null>,
): Promise<LibraryPicture> {
  const answer = await callApi<{ readonly imageId: string }>(
    'POST',
    'storefront/admin/slide-images',
    body,
    csrfToken,
  );
  if (answer.ok) {
    return {
      kind: 'ready',
      imageId: answer.body.imageId,
      preview: `data:image/jpeg;base64,${shown}`,
    };
  }
  const { status, code } = answer.failure;
  if (status === 401) return { kind: 'signed-out' };
  return {
    kind: 'refused',
    reason: status === 403 ? 'denied' : (REASONS[code] ?? 'other'),
    width: code === 'file.too-small' ? await smallWidth() : null,
  };
}
