import { err, ok } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import type { CatalogFacade, CatalogIndexFacade } from '../../catalog';
import type { SellersFacade } from '../../sellers';
import { FacadeMenuTargets } from './facade-menu-targets';

const uuid = (n: number) => `01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
const context = testCallContext(testMarketContext('AU', 'default'), 'anonymous');
const targets = (catalog: object, tree: object = {}, sellers: object = {}) =>
  new FacadeMenuTargets(
    catalog as CatalogFacade,
    tree as CatalogIndexFacade,
    sellers as SellersFacade,
  );

describe('mega menu targets over catalog and sellers', () => {
  it('asks for products in batches of 200 and keeps those catalog names (published)', async () => {
    const sizes: number[] = [];
    const port = targets({
      productsForLinking: (_c: unknown, ids: readonly string[]) => {
        sizes.push(ids.length);
        // Published with nothing on sale is still published.
        return Promise.resolve(ok(new Map([[ids[0], { onSale: false, soldBySeller: false }]])));
      },
    });
    const ids = Array.from({ length: 250 }, (_, n) => uuid(n + 1));
    const answer = await port.publishedProducts(context, [...ids, uuid(1), 'not-an-id']);
    expect(sizes).toEqual([200, 50]);
    expect(answer).toEqual(new Set([uuid(1), uuid(201)]));
  });

  it('is null when catalog refuses or fails', async () => {
    const refused = { productsForLinking: () => Promise.resolve(err({ code: 'access.denied' })) };
    expect(await targets(refused).publishedProducts(context, [uuid(1)])).toBeNull();
    const down = { showcaseCategories: () => Promise.reject(new Error('down')) };
    expect(await targets({}, down).categories(context)).toBeNull();
  });

  it('keeps only what a menu needs of a category', async () => {
    const row = {
      id: uuid(1),
      parentId: null,
      slug: 'meat',
      name: 'Meat',
      depth: 1,
      position: 0,
      imageUrl: null,
      hasLiveProducts: true,
      inMenu: false,
    };
    const tree = { showcaseCategories: () => Promise.resolve(ok([row])) };
    expect(await targets({}, tree).categories(context)).toEqual([
      { id: uuid(1), parentId: null, slug: 'meat', name: 'Meat', inMenu: false },
    ]);
  });

  it('names sellers, with a store address only for one that is open to buyers', async () => {
    const names = new Map([
      [uuid(1), 'Al Noor'],
      [uuid(2), 'Paused store'],
    ]);
    const sellers = {
      sellerSummaries: (_c: unknown, ids: readonly string[]) =>
        Promise.resolve(
          ok(ids.map((sellerId) => ({ sellerId, storeName: names.get(sellerId) ?? null }))),
        ),
      publishedStoreSlugs: () => Promise.resolve(ok(new Map([[uuid(1), 'al-noor']]))),
    };
    const answer = await targets({}, {}, sellers).sellers(context, [uuid(1), uuid(2), uuid(3)]);
    expect(answer).toEqual(
      new Map([
        [uuid(1), { name: 'Al Noor', slug: 'al-noor' }],
        [uuid(2), { name: 'Paused store', slug: null }],
      ]),
    );
    const down = { sellerSummaries: () => Promise.reject(new Error('down')) };
    expect(await targets({}, {}, down).sellers(context, [uuid(1)])).toBeNull();
  });

  it('names active brands, and is null when catalog refuses', async () => {
    const catalog = {
      showcaseBrands: (_c: unknown, input: { kind: string }) =>
        Promise.resolve(
          ok({ kind: input.kind, brands: [{ id: uuid(1), slug: 'zaytoun', name: 'Zaytoun' }] }),
        ),
    };
    expect(await targets(catalog).brands(context, [uuid(1), uuid(2)])).toEqual(
      new Map([[uuid(1), { name: 'Zaytoun', slug: 'zaytoun' }]]),
    );
    const refused = { showcaseBrands: () => Promise.resolve(err({ code: 'access.denied' })) };
    expect(await targets(refused).brands(context, [uuid(1)])).toBeNull();
  });
});
