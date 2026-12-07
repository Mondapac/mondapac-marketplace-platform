/** `/orders?sellerId=`: the Orders list for one seller. */
export const sellerOrdersHref = (sellerId: string): string => `/orders?sellerId=${sellerId}`;

/** The storefront page of a shop, or null when the panel has no storefront origin or the seller no slug. */
export function storeUrlOf(origin: string | null, slug: string | null): string | null {
  return origin === null || slug === null || slug === '' ? null : `${origin}/s/${slug}`;
}
