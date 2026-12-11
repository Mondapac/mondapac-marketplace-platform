// Check a photo (photo studio 3g; apps/api catalog): a picture someone found elsewhere is sent as
// it is (never shrunk: a resized copy loses the mark) and the API answers whether it carries the
// studio's invisible mark and which photo, product and seller it belongs to.

export const PHOTO_MARK_CHECK_PATH = 'catalog/admin/photo-studio/check-photo';
/** The API's cap (4 MiB once decoded); a larger file is refused before it is read. */
export const CHECK_PHOTO_MAX_BYTES = 4 * 1024 * 1024;
/** What the picker offers; the server reads the type from the content and decides. */
export const CHECK_PHOTO_ACCEPT = 'image/jpeg,image/png,image/webp,image/avif';

export interface PhotoMarkOwner {
  readonly imageId: string;
  readonly productId: string;
  readonly productCode: string | null;
  readonly productScope: 'PLATFORM' | 'SELLER' | null;
  readonly sellerId: string | null;
  readonly photoState: 'clean' | 'taken-down' | 'deleted';
  /** ISO instant the number was drawn. */
  readonly markedAt: string;
}

export type PhotoMarkCheck =
  | { readonly result: 'found'; readonly mark: number; readonly owner: PhotoMarkOwner }
  | { readonly result: 'unknown'; readonly mark: number }
  | { readonly result: 'none' };

const isText = (value: unknown): value is string => typeof value === 'string';

/** The API answer, or null when it is not one. */
export function photoMarkCheckOf(body: unknown): PhotoMarkCheck | null {
  if (typeof body !== 'object' || body === null) return null;
  const b = body as Record<string, unknown>;
  if (b.result === 'none') return { result: 'none' };
  if (typeof b.mark !== 'number') return null;
  if (b.result === 'unknown') return { result: 'unknown', mark: b.mark };
  if (b.result !== 'found' || typeof b.owner !== 'object' || b.owner === null) return null;
  const o = b.owner as Record<string, unknown>;
  if (
    !isText(o.imageId) ||
    !isText(o.productId) ||
    !(o.productCode === null || isText(o.productCode)) ||
    !(o.productScope === null || o.productScope === 'PLATFORM' || o.productScope === 'SELLER') ||
    !(o.sellerId === null || isText(o.sellerId)) ||
    (o.photoState !== 'clean' && o.photoState !== 'taken-down' && o.photoState !== 'deleted') ||
    !isText(o.markedAt)
  ) {
    return null;
  }
  return {
    result: 'found',
    mark: b.mark,
    owner: {
      imageId: o.imageId,
      productId: o.productId,
      productCode: o.productCode,
      productScope: o.productScope,
      sellerId: o.sellerId,
      photoState: o.photoState,
      markedAt: o.markedAt,
    },
  };
}

/** A file's bytes as standard base64 text, read in pieces (a 4 MB file never builds one huge string). */
export async function base64Of(file: Blob): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = '';
  const piece = 0x8000;
  for (let at = 0; at < bytes.length; at += piece) {
    binary += String.fromCharCode(...bytes.subarray(at, at + piece));
  }
  return btoa(binary);
}
