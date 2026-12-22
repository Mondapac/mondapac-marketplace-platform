import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { Id, Result } from '@mondapac/shared-kernel';
import type { ProductStatus } from './product';

/**
 * Picked related products (related products phase 5, showcase source `picked`): the products an
 * admin hand-picks for a PLATFORM product's page, in the order the row shows them. The list is
 * replaced as a whole. Kept apart from the computed pairs of ordering (`product_pairs`).
 */

/** The most links one product holds; the migration's position CHECK holds the same cap. */
export const MAX_PRODUCT_LINKS = 12;

/**
 * The statuses a product may have to be picked: only a published one, so a new link is never to
 * something a buyer cannot open. A link kept after its product stops being published is skipped
 * when the row is read, never deleted.
 */
export const LINKABLE_PRODUCT_STATUSES: readonly ProductStatus[] = ['published'];

/** The statuses of a product whose own list may be changed: not one that has left the catalogue. */
const LINK_HOLDER_CLOSED: readonly ProductStatus[] = ['discarded', 'matched', 'retired'];

/** Whether the list of a product in this status may be changed. */
export function holdsLinks(status: ProductStatus): boolean {
  return !LINK_HOLDER_CLOSED.includes(status);
}

export interface ProductLinksInvalid {
  readonly code: 'validation.failed';
  readonly fields: readonly { readonly path: string; readonly code: string }[];
}

const invalid = (path: string, code: string): Result<never, ProductLinksInvalid> =>
  err({ code: 'validation.failed', fields: [{ path, code }] });

/**
 * The ordered list a request sends: an array of at most {@link MAX_PRODUCT_LINKS} product ids,
 * none twice and none the product itself. An empty array clears the list.
 */
export function productLinkListOf(
  productId: Id<'Product'>,
  raw: unknown,
): Result<readonly Id<'Product'>[], ProductLinksInvalid> {
  if (!Array.isArray(raw)) return invalid('linkedProductIds', 'type');
  if (raw.length > MAX_PRODUCT_LINKS) return invalid('linkedProductIds', 'too-many');
  const out: Id<'Product'>[] = [];
  for (const [index, value] of raw.entries()) {
    const path = `linkedProductIds.${index}`;
    if (typeof value !== 'string') return invalid(path, 'type');
    const parsed = parseId<'Product'>(value);
    if (parsed === null || !parsed.ok) return invalid(path, 'format');
    if (parsed.value === productId) return invalid(path, 'self');
    if (out.includes(parsed.value)) return invalid(path, 'duplicate');
    out.push(parsed.value);
  }
  return ok(out);
}

/** Whether two lists hold the same products in the same order. */
export function sameLinkList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, index) => b[index] === id);
}
