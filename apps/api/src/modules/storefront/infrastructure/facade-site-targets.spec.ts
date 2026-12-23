import { err, ok } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import type { CatalogFacade, CatalogIndexFacade } from '../../catalog';
import type { SellersFacade } from '../../sellers';
import { FacadeSiteTargets } from './facade-site-targets';

const uuid = (n: number) => `01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
const context = testCallContext(testMarketContext('AU', 'default'), 'anonymous');
const targets = (
  catalog: object,
  tree: object = {},
  sellers: object = {},
  publishedLanguages: () => Promise<readonly string[]> = () => Promise.resolve(['fa']),
) =>
  new FacadeSiteTargets(
    catalog as CatalogFacade,
    tree as CatalogIndexFacade,
    sellers as SellersFacade,
    { publishedLanguages },
  );

describe('site targets over catalog and sellers', () => {
  it('asks for products in batches of 200, in the language', async () => {
    const calls: [number, string | undefined][] = [];
    const card = { name: 'Lamb', categoryId: null, imageId: null };
    const port = targets({
      publishedProductCards: (_c: unknown, ids: readonly string[], locale?: string) => {
        calls.push([ids.length, locale]);
        return Promise.resolve(ok(new Map([[ids[0], card]])));
      },
    });
    const ids = Array.from({ length: 250 }, (_, n) => uuid(n + 1));
    expect(await port.products(context, [...ids, uuid(1), 'not-an-id'], 'fa')).toEqual(
      new Map([
        [uuid(1), card],
        [uuid(201), card],
      ]),
    );
    expect(calls).toEqual([
      [200, 'fa'],
      [50, 'fa'],
    ]);
  });

  it('answers a category with its picture, and the owner of a slug', async () => {
    const row = { id: uuid(1), parentId: null, slug: 'meat', name: 'Meat', inMenu: true };
    const tree = {
      showcaseCategories: () =>
        Promise.resolve(ok([{ ...row, depth: 1, position: 0, imageUrl: '/x' }])),
    };
    expect(await targets({}, tree).categories(context, null)).toEqual([{ ...row, imageUrl: '/x' }]);
    const sellers = { publishedStoreSellerId: () => Promise.resolve(ok(null)) };
    expect(await targets({}, {}, sellers).sellerOfSlug(context, 'closed')).toEqual({ id: null });
    const catalog = {
      showcaseBrands: () => Promise.resolve(ok({ kind: 'by-slug', brandId: uuid(2) })),
    };
    expect(await targets(catalog).brandOfSlug(context, 'zaytoun')).toEqual({ id: uuid(2) });
  });

  it.each([
    ['refuses', () => Promise.resolve(err({ code: 'access.denied' }))],
    ['fails', () => Promise.reject(new Error('down'))],
  ])('is null when an owner %s', async (_how, answer) => {
    const port = targets(
      { publishedProductCards: answer, showcaseBrands: answer },
      { showcaseCategories: answer },
      { publishedStoreSellerId: answer },
    );
    expect(await port.categories(context, null)).toBeNull();
    const down = targets({}, {}, {}, () => Promise.reject(new Error('down')));
    expect(await down.languages(context)).toBeNull();
    expect(await targets({}).languages(context)).toEqual(['fa']);
    expect(await port.products(context, [uuid(1)], null)).toBeNull();
    expect(await port.sellerOfSlug(context, 'a')).toBeNull();
    expect(await port.brandOfSlug(context, 'a')).toBeNull();
  });
});
