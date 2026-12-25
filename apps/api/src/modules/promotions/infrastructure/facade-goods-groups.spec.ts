import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import type { CatalogFacade } from '../../catalog';
import type { StorefrontFacade } from '../../storefront';
import { FacadeGoodsGroups } from './facade-goods-groups';

// The binding of promotions' goods-groups port to catalog and storefront: the caller's context
// passes unchanged, long lists are asked in the size the owner takes, and a refusal or a fault of
// any part is "unknown" (never a partial answer).

const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};

describe.each(['AU', 'ZZ'] as const)('promotions goods groups in market %s', (code) => {
  const context = testCallContext(testMarketContext(code, 'default'), 'system');
  const over = (
    productGroups: CatalogFacade['productGroups'],
    handPickedProducts: StorefrontFacade['handPickedProducts'],
  ) => new FacadeGoodsGroups({ productGroups }, { handPickedProducts });
  const unused = () => Promise.reject(new Error('not used'));

  it('asks for every product and every collection, in batches', async () => {
    const asked: [CallContext, number][] = [];
    const groups = over(
      (ctx, ids) => {
        asked.push([ctx, ids.length]);
        return Promise.resolve(
          ok(new Map(ids.map((product) => [product, { categoryIds: [], brandIds: [] }]))),
        );
      },
      (ctx, ids) => {
        asked.push([ctx, ids.length]);
        return Promise.resolve(ok(new Map(ids.map((list) => [id(Number(list.length)), []]))));
      },
    );
    const products = Array.from({ length: 201 }, (_, n) => id<'Product'>(n + 1));
    const read = await groups.catalogGroups(context, products);
    expect(read.known && read.value.size).toBe(201);
    await groups.collections(
      context,
      Array.from({ length: 51 }, (_, n) => id<'StorefrontShowcase'>(n + 1)),
    );
    expect(asked).toEqual([
      [context, 200],
      [context, 1],
      [context, 50],
      [context, 1],
    ]);
  });

  it('is unknown after a refusal or a fault', async () => {
    const products = [id<'Product'>(1)];
    const lists = [id<'StorefrontShowcase'>(1)];
    const refused = over(
      () => Promise.resolve(err({ code: 'catalog.unavailable' as const })),
      () => Promise.resolve(err({ code: 'access.denied' as const })),
    );
    expect(await refused.catalogGroups(context, products)).toEqual({ known: false });
    expect(await refused.collections(context, lists)).toEqual({ known: false });
    const down = over(unused, unused);
    expect(await down.catalogGroups(context, products)).toEqual({ known: false });
    expect(await down.collections(context, lists)).toEqual({ known: false });
  });
});
