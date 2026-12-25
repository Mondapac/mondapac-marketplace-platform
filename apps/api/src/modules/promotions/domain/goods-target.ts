import type { Id } from '@mondapac/shared-kernel';

// What a promotion takes money off (marketing plan PR 2.1): any product, a list of products, or a
// group of goods that is named once and followed: categories, brands or collections. A collection
// is a storefront showcase whose products an admin picked by hand. Pure: which groups a product is
// in comes in as {@link GoodsFacts}, read from the modules that own them.

export const GOODS_TARGETS = ['PRODUCT', 'CATEGORY', 'BRAND', 'COLLECTION'] as const;
export type GoodsTargetKind = (typeof GOODS_TARGETS)[number];
/** The kinds that name a group of goods: only their owner modules know which products are in it. */
export type GoodsGroupKind = Exclude<GoodsTargetKind, 'PRODUCT'>;

/** The goods a promotion names. At most one of the lists has values; none is any product. */
export interface GoodsTargets {
  readonly productIds: readonly Id<'Product'>[];
  /** A category stands for every category below it too. */
  readonly categoryIds: readonly Id<'Category'>[];
  readonly brandIds: readonly Id<'Brand'>[];
  /** Showcases with hand-picked products (their published list). */
  readonly collectionIds: readonly Id<'StorefrontShowcase'>[];
}

/** The groups one product is in. */
export interface ProductGroups {
  /** Its categories and every category above them, with the ones merged into any of those. */
  readonly categoryIds: ReadonlySet<string>;
  /** Its brand, with the ones merged into it. */
  readonly brandIds: ReadonlySet<string>;
  readonly collectionIds: ReadonlySet<string>;
}

/** The groups of each product; a product that is missing is in none that is known (fail closed). */
export type GoodsFacts = ReadonlyMap<string, ProductGroups>;

export const NO_GOODS_FACTS: GoodsFacts = new Map();

/** The field of each kind, as a request and a view name it. */
export const GOODS_FIELDS = {
  PRODUCT: 'productIds',
  CATEGORY: 'categoryIds',
  BRAND: 'brandIds',
  COLLECTION: 'collectionIds',
} as const satisfies Record<GoodsTargetKind, keyof GoodsTargets>;

/** The kinds a promotion names; more than one is refused when it is written. */
export const goodsKindsOf = (targets: GoodsTargets): readonly GoodsTargetKind[] =>
  GOODS_TARGETS.filter((kind) => targets[GOODS_FIELDS[kind]].length > 0);

/** Whether the promotion is for some goods only. */
export const hasGoodsTarget = (targets: GoodsTargets): boolean => goodsKindsOf(targets).length > 0;

/** Whether the promotion names a group of goods, so that {@link GoodsFacts} are needed. */
export const namesGoodsGroup = (targets: GoodsTargets): boolean =>
  goodsKindsOf(targets).some((kind) => kind !== 'PRODUCT');

/**
 * Whether the promotion is for this product. Every kind it names must hold the product: a stored
 * row with two kinds cannot come from a use case, and reads as the narrower of the two.
 */
export function coversProduct(
  targets: GoodsTargets,
  productId: string,
  facts: GoodsFacts,
): boolean {
  const groups = facts.get(productId);
  return goodsKindsOf(targets).every((kind) => {
    switch (kind) {
      case 'PRODUCT':
        return (targets.productIds as readonly string[]).includes(productId);
      case 'CATEGORY':
        return targets.categoryIds.some((id) => groups?.categoryIds.has(id) ?? false);
      case 'BRAND':
        return targets.brandIds.some((id) => groups?.brandIds.has(id) ?? false);
      case 'COLLECTION':
        return targets.collectionIds.some((id) => groups?.collectionIds.has(id) ?? false);
    }
  });
}

/**
 * The products the calculation gives the discount to: null for any product, the listed products as
 * they are, or, for a group of goods, the products of the cart that are in it (possibly none).
 */
export function coveredProductIds(
  targets: GoodsTargets,
  facts: GoodsFacts,
): readonly string[] | null {
  if (!hasGoodsTarget(targets)) return null;
  if (!namesGoodsGroup(targets)) return targets.productIds;
  return [...facts.keys()].filter((productId) => coversProduct(targets, productId, facts));
}
