import type { CallContext, Id } from '@mondapac/shared-kernel';
import { NO_GOODS_FACTS, type GoodsFacts, type GoodsTargets } from '../domain/goods-target';
import type { FieldIssue } from '../domain/promotion';
import type { CatalogGroups } from './ports/goods-groups';
import type { PromotionsDependencies } from './promotions-dependencies';

type GoodsDependencies = Pick<PromotionsDependencies, 'goodsGroups'>;

/**
 * Which categories, brands and collections the products of a cart are in, for the promotions among
 * `records` that name one: read only when a live promotion needs it, from the modules that own the
 * facts (outside any unit). What cannot be read is left out, so the promotions that need it do not
 * apply (fail closed).
 */
export async function readGoodsFacts(
  deps: GoodsDependencies,
  context: CallContext,
  productIds: readonly Id<'Product'>[],
  records: readonly GoodsTargets[],
): Promise<GoodsFacts> {
  const needsCatalog = records.some((r) => r.categoryIds.length > 0 || r.brandIds.length > 0);
  const collectionIds = [...new Set(records.flatMap((r) => r.collectionIds))].sort();
  if (!needsCatalog && collectionIds.length === 0) return NO_GOODS_FACTS;
  const products = [...new Set(productIds)].sort();
  const [catalog, collections] = await Promise.all([
    needsCatalog
      ? orUnknown(() => deps.goodsGroups.catalogGroups(context, products))
      : new Map<string, CatalogGroups>(),
    collectionIds.length > 0
      ? orUnknown(() => deps.goodsGroups.collections(context, collectionIds))
      : new Map<string, readonly string[]>(),
  ]);
  const inCollections = new Map<string, Set<string>>();
  for (const [collectionId, listed] of collections) {
    for (const productId of listed) {
      const held = inCollections.get(productId) ?? new Set<string>();
      inCollections.set(productId, held.add(collectionId));
    }
  }
  return new Map(
    products.map((productId) => [
      productId,
      {
        categoryIds: new Set(catalog.get(productId)?.categoryIds),
        brandIds: new Set(catalog.get(productId)?.brandIds),
        collectionIds: inCollections.get(productId) ?? new Set<string>(),
      },
    ]),
  );
}

/**
 * The products of the collections these promotions name; one that is gone is absent. Not `known`: the
 * read failed, and none is told.
 */
export async function readCollections(
  deps: GoodsDependencies,
  context: CallContext,
  records: readonly GoodsTargets[],
): Promise<{
  readonly known: boolean;
  readonly products: ReadonlyMap<string, readonly Id<'Product'>[]>;
}> {
  let known = true;
  const ids = [...new Set(records.flatMap((r) => r.collectionIds))].sort();
  if (ids.length === 0) return { known, products: new Map() };
  const products = await orUnknown(async () => {
    known = false;
    const answer = await deps.goodsGroups.collections(context, ids);
    known = answer.known;
    return answer;
  });
  return { known, products: products as ReadonlyMap<string, readonly Id<'Product'>[]> };
}

async function orUnknown<V>(
  read: () => Promise<{ known: true; value: ReadonlyMap<string, V> } | { known: false }>,
): Promise<ReadonlyMap<string, V>> {
  try {
    const answer = await read();
    return answer.known ? answer.value : new Map();
  } catch {
    return new Map();
  }
}

/**
 * The facts under which each of `productIds` is in every group the promotion names: a stand-in for
 * "goods this promotion is for", where no real product is asked about (the seller's payout preview
 * and the admin's "Try a cart").
 */
export const factsInside = (targets: GoodsTargets, productIds: readonly string[]): GoodsFacts =>
  new Map(
    productIds.map((productId) => [
      productId,
      {
        categoryIds: new Set<string>(targets.categoryIds),
        brandIds: new Set<string>(targets.brandIds),
        collectionIds: new Set<string>(targets.collectionIds),
      },
    ]),
  );

/**
 * The collections of a draft that are not a published showcase with hand-picked products: a
 * discount on one would match nothing. `null`: storefront did not answer.
 */
export async function collectionIssues(
  deps: GoodsDependencies,
  context: CallContext,
  draft: Pick<GoodsTargets, 'collectionIds'>,
): Promise<readonly FieldIssue[] | null> {
  if (draft.collectionIds.length === 0) return [];
  const known = await deps.goodsGroups.collections(context, draft.collectionIds);
  if (!known.known) return null;
  return draft.collectionIds.flatMap((id, index) =>
    known.value.has(id) ? [] : [{ path: `collectionIds.${index}`, code: 'not-hand-picked' }],
  );
}
