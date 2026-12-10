import type { SellerRings } from '../reviews/reviews-model.ts';
import type { ProductDetail, ProductOffer, ProductVariant } from './types.ts';

/**
 * Puts each seller's ratings on the product's offers, for the seller card: one read per distinct
 * seller, each failing to nothing (reviews off, a seller under the Market minimum, any fault, a
 * read that times out). It never fails the product page.
 */
export async function withSellerRings(
  detail: ProductDetail,
  load: (sellerId: string) => Promise<SellerRings | null>,
): Promise<ProductDetail> {
  const all = [...detail.offers, ...(detail.variants ?? []).flatMap((v) => v.offers)];
  const ids = [...new Set(all.map((o) => o.seller.id))];
  const rings = new Map(
    await Promise.all(ids.map(async (id) => [id, await load(id).catch(() => null)] as const)),
  );
  if ([...rings.values()].every((r) => r === null)) return detail;
  const rate = (o: ProductOffer): ProductOffer => {
    const r = rings.get(o.seller.id);
    return r ? { ...o, seller: { ...o.seller, ratings: r } } : o;
  };
  const [first, ...rest] = detail.offers;
  const rateVariant = (v: ProductVariant): ProductVariant => {
    const [head, ...others] = v.offers;
    return { ...v, offers: [rate(head), ...others.map(rate)] };
  };
  const [v1, v2, ...more] = detail.variants ?? [];
  return {
    ...detail,
    offers: [rate(first), ...rest.map(rate)],
    ...(v1 === undefined || v2 === undefined
      ? {}
      : { variants: [rateVariant(v1), rateVariant(v2), ...more.map(rateVariant)] }),
  };
}
