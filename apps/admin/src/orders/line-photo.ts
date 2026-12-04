// The relay address of a line's product photo (admin catalogue images), shared by the order page's
// lines and the Orders list's Items column.

import type { OrderLine } from './types.ts';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The relay address of a line's photo; only well-formed ids ever go into a path. */
export function linePhotoSrc(line: OrderLine, size: 'thumb' | 'large'): string | null {
  const { productId, primaryImageId } = line;
  if (!productId || !primaryImageId || !UUID.test(productId) || !UUID.test(primaryImageId)) {
    return null;
  }
  return `/api/catalog/admin/products/${productId}/images/${primaryImageId}/${size}`;
}
