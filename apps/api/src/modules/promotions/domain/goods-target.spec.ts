import {
  coveredProductIds,
  coversProduct,
  goodsKindsOf,
  namesGoodsGroup,
  type GoodsFacts,
  type GoodsTargets,
  type ProductGroups,
} from './goods-target';

// What a promotion takes money off: any product, a list, or a group of goods whose products are
// read from their owner; a product nothing is known about is in no group (fail closed).

const goods = (over: Record<string, readonly string[]> = {}): GoodsTargets =>
  ({
    productIds: [],
    categoryIds: [],
    brandIds: [],
    collectionIds: [],
    ...over,
  }) as unknown as GoodsTargets;
const groups = (over: Record<string, readonly string[]> = {}): ProductGroups => ({
  categoryIds: new Set(over.categoryIds),
  brandIds: new Set(over.brandIds),
  collectionIds: new Set(over.collectionIds),
});

describe('the goods a promotion is for', () => {
  const facts: GoodsFacts = new Map([
    ['saffron', groups({ categoryIds: ['spices', 'food'], brandIds: ['zar'] })],
    ['rice', groups({ categoryIds: ['rice', 'food'], collectionIds: ['ramadan'] })],
    ['soap', groups({ categoryIds: ['home'] })],
  ]);

  it.each([
    ['any product', goods(), null],
    ['a list of products, as it is', goods({ productIds: ['rice', 'gone'] }), ['rice', 'gone']],
    ['a category', goods({ categoryIds: ['spices'] }), ['saffron']],
    ['a category above', goods({ categoryIds: ['food'] }), ['saffron', 'rice']],
    ['two categories', goods({ categoryIds: ['spices', 'home'] }), ['saffron', 'soap']],
    ['a brand', goods({ brandIds: ['zar'] }), ['saffron']],
    ['a collection', goods({ collectionIds: ['ramadan'] }), ['rice']],
    ['a group nothing is in', goods({ brandIds: ['none'] }), []],
  ])('covers %s', (_name, targets, covered) => {
    expect(coveredProductIds(targets, facts)).toEqual(covered);
    for (const productId of facts.keys()) {
      expect(coversProduct(targets, productId, facts)).toBe(
        covered === null || covered.includes(productId),
      );
    }
  });

  it('covers nothing when the groups are not known', () => {
    for (const field of ['categoryIds', 'brandIds', 'collectionIds']) {
      const targets = goods({ [field]: ['x'] });
      expect(coveredProductIds(targets, new Map())).toEqual([]);
      expect(coversProduct(targets, 'saffron', new Map())).toBe(false);
    }
    expect(coversProduct(goods(), 'saffron', new Map())).toBe(true);
  });

  it('reads a stored row with two kinds as the narrower of the two', () => {
    const both = goods({ productIds: ['rice', 'saffron'], categoryIds: ['spices'] });
    expect(goodsKindsOf(both)).toEqual(['PRODUCT', 'CATEGORY']);
    expect(coveredProductIds(both, facts)).toEqual(['saffron']);
  });

  it('knows which promotions need facts from another module', () => {
    expect(namesGoodsGroup(goods())).toBe(false);
    expect(namesGoodsGroup(goods({ productIds: ['rice'] }))).toBe(false);
    expect(namesGoodsGroup(goods({ collectionIds: ['ramadan'] }))).toBe(true);
  });
});
