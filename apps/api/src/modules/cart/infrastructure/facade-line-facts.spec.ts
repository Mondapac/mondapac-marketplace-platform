import { err, money, ok, parseId } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import {
  sellUnitKey,
  type CatalogFacade,
  type OfferSellUnits,
  type SellUnitKey,
} from '../../catalog';
import type { InventoryFacade, SellUnitAvailability } from '../../inventory';
import type { EffectivePrice, PricingFacade } from '../../pricing';
import type { SellersFacade } from '../../sellers';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import { verdictKey } from '../application/ports/line-facts';
import { FacadeLineFacts } from './facade-line-facts';

// How the four facades' answers become a verdict per sell unit (cart design 3.2, 6.2): the order
// of the checks, the reason of each refusal, and fail-closed when a facade fails or throws.

const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const OFFER = id<'Offer'>(1);
const VARIANT = id<'Variant'>(2);
const SELLER = id<'Seller'>(3);
const ref = { offerId: OFFER, variantId: VARIANT };
const key = verdictKey(ref);

describe.each([
  ['AU', 'AUD', 'en-AU'],
  ['ZZ', 'JPY', 'ja-JP'],
] as const)('cart line facts in market %s', (code, currency, locale) => {
  const markets = {
    get: (marketId: string) => {
      if (marketId !== code) throw new Error('another Market');
      return { defaultLocale: locale };
    },
  } as unknown as MarketRegistry;
  const context = testCallContext(
    testMarketContext(code, 'default'),
    'anonymous',
    'facts-0001-abcd',
  );
  const published: OfferSellUnits = {
    sellerId: SELLER,
    productId: id<'Product'>(4),
    status: 'published',
    listed: true,
    sellUnits: [{ variantId: VARIANT, state: 'published', selling: true, variantSku: null }],
  };
  const price: EffectivePrice = {
    price: money(1999n, currency),
    taxInclusive: true,
    recordId: id<'RegularPriceRecord'>(5),
    basis: 'regular',
    specialEndsAt: null,
    regularPrice: null,
  };
  const stock: SellUnitAvailability = { sellable: 4, status: 'low', onlyLeft: 4 };

  function build(
    over: {
      offer?: OfferSellUnits | null;
      eligible?: boolean | 'fail' | 'throw';
      price?: EffectivePrice | null | 'fail';
      stock?: SellUnitAvailability | null | 'fail';
      catalog?: 'fail';
    } = {},
  ) {
    const offer = over.offer === undefined ? published : over.offer;
    const calls: string[] = [];
    const catalog = {
      offerSellUnits: () => {
        calls.push('catalog');
        return Promise.resolve(
          over.catalog === 'fail'
            ? err({ code: 'access.denied' } as never)
            : ok(new Map(offer === null ? [] : [[OFFER, offer]])),
        );
      },
    } as unknown as CatalogFacade;
    const sellers = {
      sellingEligibility: () => {
        calls.push('sellers');
        if (over.eligible === 'throw') return Promise.reject(new Error('down'));
        if (over.eligible === 'fail')
          return Promise.resolve(err({ code: 'access.denied' } as never));
        return Promise.resolve(
          ok(new Map([[SELLER, { eligible: over.eligible ?? true, approved: true }]])),
        );
      },
    } as unknown as SellersFacade;
    const pricing = {
      effectivePrices: () => {
        calls.push('pricing');
        if (over.price === 'fail') return Promise.resolve(err({ code: 'access.denied' } as never));
        const value = over.price === undefined ? price : over.price;
        return Promise.resolve(ok(new Map(value === null ? [] : [[key, value]])));
      },
    } as unknown as PricingFacade;
    const inventory = {
      availability: () => {
        calls.push('inventory');
        if (over.stock === 'fail') return Promise.resolve(err({ code: 'access.denied' } as never));
        const value = over.stock === undefined ? stock : over.stock;
        return Promise.resolve(ok(new Map(value === null ? [] : [[key, value]])));
      },
    } as unknown as InventoryFacade;
    return {
      facts: new FacadeLineFacts(catalog, sellers, pricing, inventory, markets),
      calls,
    };
  }
  const verdict = async (over?: Parameters<typeof build>[0]) =>
    (await build(over).facts.evaluate(context, [ref])).get(key);

  it('is buyable with the price, the tax flag, the seller and the stock state', async () => {
    expect(await verdict()).toEqual({
      state: 'buyable',
      reason: null,
      sellerId: SELLER,
      unitPrice: price.price,
      taxInclusive: true,
      availability: { status: 'low', onlyLeft: 4 },
    });
  });

  it('asks the price and the stock only after the Offer and the seller pass', async () => {
    const { facts, calls } = build({ eligible: false });

    const out = await facts.evaluate(context, [ref]);

    expect(out.get(key)).toMatchObject({ state: 'unavailable', reason: 'seller-not-eligible' });
    expect(calls).toEqual(['catalog', 'sellers']);
  });

  it.each([
    ['an unknown Offer', { offer: null }],
    ['a deleted Offer', { offer: { ...published, status: 'deleted' as const, sellUnits: [] } }],
    ['an unlisted Offer', { offer: { ...published, listed: false } }],
    ['a draft Offer', { offer: { ...published, status: 'draft' as const } }],
    [
      'an Offer taken down after publication (changes needed, no longer listed)',
      { offer: { ...published, status: 'changes-needed' as const, listed: false } },
    ],
    [
      'a proposed sell unit',
      {
        offer: {
          ...published,
          sellUnits: [
            { variantId: VARIANT, state: 'proposed' as const, selling: true, variantSku: null },
          ],
        },
      },
    ],
    [
      'a sell unit the seller turned off',
      {
        offer: {
          ...published,
          sellUnits: [
            { variantId: VARIANT, state: 'published' as const, selling: false, variantSku: null },
          ],
        },
      },
    ],
    [
      'another variant',
      {
        offer: {
          ...published,
          sellUnits: [
            {
              variantId: id<'Variant'>(9),
              state: 'published' as const,
              selling: true,
              variantSku: null,
            },
          ],
        },
      },
    ],
  ])('refuses %s as offer-unavailable', async (_name, over) => {
    expect(await verdict(over)).toMatchObject({
      state: 'unavailable',
      reason: 'offer-unavailable',
    });
  });

  it('refuses a sell unit with no price, and one that is out of stock', async () => {
    expect(await verdict({ price: null })).toMatchObject({
      state: 'unavailable',
      reason: 'no-valid-price',
    });
    expect(await verdict({ stock: null })).toMatchObject({
      state: 'unavailable',
      reason: 'out-of-stock',
    });
    expect(await verdict({ stock: { sellable: 0, status: 'out', onlyLeft: null } })).toMatchObject({
      state: 'unavailable',
      reason: 'out-of-stock',
    });
  });

  it.each([
    ['catalog fails', { catalog: 'fail' as const }],
    ['sellers fails', { eligible: 'fail' as const }],
    ['sellers throws', { eligible: 'throw' as const }],
    ['pricing fails', { price: 'fail' as const }],
    ['inventory fails', { stock: 'fail' as const }],
  ])('fails closed when %s', async (_name, over) => {
    expect(await verdict(over)).toMatchObject({ state: 'check-unavailable' });
  });

  it('answers nothing for no sell units and asks nobody', async () => {
    const { facts, calls } = build();

    expect((await facts.evaluate(context, [])).size).toBe(0);
    expect(calls).toEqual([]);
  });
  describe('sellerMinimums (cart design 6.4)', () => {
    const OTHER = id<'Seller'>(6);
    const THIRD = id<'Seller'>(7);
    const withSummaries = (answer: () => Promise<unknown>) =>
      new FacadeLineFacts(
        {} as CatalogFacade,
        { sellerSummaries: answer } as unknown as SellersFacade,
        {} as PricingFacade,
        {} as InventoryFacade,
        markets,
      );

    it('maps an explicit none, a Money, and an absent key to none, minimum and unknown', async () => {
      const facts = withSummaries(() =>
        Promise.resolve(
          ok([
            { sellerId: SELLER, exists: true, minimumOrder: null },
            { sellerId: OTHER, exists: true, minimumOrder: money(2500n, currency) },
            { sellerId: THIRD, exists: true },
          ]),
        ),
      );

      const minimums = await facts.sellerMinimums(context, [SELLER, OTHER, THIRD]);

      expect(minimums.get(SELLER)).toEqual({ kind: 'none' });
      expect(minimums.get(OTHER)).toEqual({ kind: 'minimum', minimum: money(2500n, currency) });
      expect(minimums.get(THIRD)).toEqual({ kind: 'unknown' });
    });

    it.each([
      ['a refused call', () => Promise.resolve(err({ code: 'access.denied' } as never))],
      ['a thrown call', () => Promise.reject(new Error('down'))],
      ['an answer that omits the seller', () => Promise.resolve(ok([]))],
      ['an unknown seller', () => Promise.resolve(ok([{ sellerId: SELLER, exists: false }]))],
    ])('fails closed to unknown on %s', async (_name, answer) => {
      const minimums = await withSummaries(answer).sellerMinimums(context, [SELLER]);

      expect(minimums.get(SELLER)).toEqual({ kind: 'unknown' });
    });

    it('asks once per 100 distinct sellers', async () => {
      const calls: number[] = [];
      const facts = withSummaries(((_context: unknown, ids: unknown[]) => {
        calls.push(ids.length);
        return Promise.resolve(ok([]));
      }) as () => Promise<unknown>);
      const many = Array.from({ length: 150 }, (_, n) => id<'Seller'>(1000 + n));

      await facts.sellerMinimums(context, [...many, ...many]);

      expect(calls.sort()).toEqual([100, 50]);
    });
  });

  describe('lineDisplays (cart design 6.2)', () => {
    const OTHER_VARIANT = id<'Variant'>(8);
    const PRODUCT = id<'Product'>(4);
    const IMAGE = id(10);
    const listing = {
      sellerId: SELLER,
      productId: PRODUCT,
      publishedRevisionId: id<'ProductRevision'>(11),
      listed: true,
      variantBelongs: true,
      productName: 'Lamb mince',
      variantLabel: '500 g',
      primaryImageId: IMAGE,
      tags: [],
    };
    const withListings = (
      answer: (context: unknown, keys: SellUnitKey[], locale: string) => Promise<unknown>,
    ) =>
      new FacadeLineFacts(
        { offerListings: answer } as unknown as CatalogFacade,
        {} as SellersFacade,
        {} as PricingFacade,
        {} as InventoryFacade,
        markets,
      );

    it("answers each listed unit's name, label and image, in the Market's default locale", async () => {
      const asked: string[] = [];
      const facts = withListings((_context, keys, askedLocale) => {
        asked.push(askedLocale);
        return Promise.resolve(ok(new Map([[sellUnitKey(keys[0]!), listing]])));
      });

      const displays = await facts.lineDisplays(context, [
        ref,
        { offerId: OFFER, variantId: OTHER_VARIANT },
      ]);

      expect(asked).toEqual([locale]);
      expect([...displays]).toEqual([
        [
          key,
          { productId: PRODUCT, productName: 'Lamb mince', variantLabel: '500 g', imageId: IMAGE },
        ],
      ]);
    });

    it.each([
      ['a refused call', () => Promise.resolve(err({ code: 'access.denied' } as never))],
      ['a thrown call', () => Promise.reject(new Error('down'))],
    ])('answers no display on %s', async (_name, answer) => {
      expect((await withListings(answer).lineDisplays(context, [ref])).size).toBe(0);
    });

    it('asks nobody for no units, and once per 200 distinct units', async () => {
      const calls: number[] = [];
      const facts = withListings((_context, keys) => {
        calls.push(keys.length);
        return Promise.resolve(ok(new Map()));
      });
      const many = Array.from({ length: 250 }, (_, n) => ({
        offerId: id<'Offer'>(2000 + n),
        variantId: VARIANT,
      }));

      await facts.lineDisplays(context, []);
      await facts.lineDisplays(context, [...many, ...many]);

      expect(calls.sort()).toEqual([200, 50]);
    });
  });

  describe('offerSellUnits (assistant cart cards)', () => {
    const OFF = id<'Variant'>(8);
    const PROPOSED = id<'Variant'>(9);
    const units = async (over: Parameters<typeof build>[0]) =>
      build(over).facts.offerSellUnits(context, OFFER);

    it("answers the published, selling units in catalog's order with the seller and product", async () => {
      const offer: OfferSellUnits = {
        ...published,
        sellUnits: [
          { variantId: OFF, state: 'published', selling: false, variantSku: null },
          { variantId: VARIANT, state: 'published', selling: true, variantSku: null },
          { variantId: PROPOSED, state: 'proposed', selling: true, variantSku: null },
        ],
      };
      expect(await units({ offer })).toEqual({
        sellerId: SELLER,
        productId: id<'Product'>(4),
        variantIds: [VARIANT],
      });
    });

    it.each([
      ['unknown or of another Market', null],
      ['not published', { ...published, status: 'deleted' as const }],
      ['not listed', { ...published, listed: false }],
    ])('is absent for an Offer %s', async (_name, offer) => {
      expect(await units({ offer })).toBe('absent');
    });

    it('is null when catalog refuses or throws (fail closed)', async () => {
      expect(await units({ catalog: 'fail' })).toBeNull();
      const throwing = new FacadeLineFacts(
        { offerSellUnits: () => Promise.reject(new Error('down')) } as unknown as CatalogFacade,
        {} as SellersFacade,
        {} as PricingFacade,
        {} as InventoryFacade,
        markets,
      );
      expect(await throwing.offerSellUnits(context, OFFER)).toBeNull();
    });
  });

  describe('sellerNames', () => {
    const OTHER = id<'Seller'>(6);
    const THIRD = id<'Seller'>(7);
    const withSummaries = (answer: () => Promise<unknown>) =>
      new FacadeLineFacts(
        {} as CatalogFacade,
        { sellerSummaries: answer } as unknown as SellersFacade,
        {} as PricingFacade,
        {} as InventoryFacade,
        markets,
      );

    it('answers the approved store names and leaves the rest out', async () => {
      const names = await withSummaries(() =>
        Promise.resolve(
          ok([
            { sellerId: SELLER, exists: true, storeName: 'Halal Corner' },
            { sellerId: OTHER, exists: true, storeName: null },
            { sellerId: THIRD, exists: false, storeName: null },
          ]),
        ),
      ).sellerNames(context, [SELLER, OTHER, THIRD]);

      expect([...names]).toEqual([[SELLER, 'Halal Corner']]);
    });

    it.each([
      ['a refused call', () => Promise.resolve(err({ code: 'access.denied' } as never))],
      ['a thrown call', () => Promise.reject(new Error('down'))],
    ])('answers no name on %s', async (_name, answer) => {
      expect((await withSummaries(answer).sellerNames(context, [SELLER])).size).toBe(0);
    });
  });

  describe('publicStores', () => {
    const OTHER = id<'Seller'>(6);
    const logo = { id: 'logo-1', width: 512, height: 512 };
    const down = () => Promise.reject(new Error('down'));
    const refused = () => Promise.resolve(err({ code: 'sellers.unavailable' } as never));
    const withStores = (cards: () => Promise<unknown>, slugs: () => Promise<unknown> = down) =>
      new FacadeLineFacts(
        {} as CatalogFacade,
        { publishedStoreCards: cards, publishedStoreSlugs: slugs } as unknown as SellersFacade,
        {} as PricingFacade,
        {} as InventoryFacade,
        markets,
      );

    it('answers the address and the logo ref only, null for a store without a logo', async () => {
      const stores = await withStores(() =>
        Promise.resolve(
          ok(
            new Map([
              [SELLER, { slug: 'halal-corner', name: 'Halal Corner', logo: { ...logo, key: 'x' } }],
              [OTHER, { slug: 'corner-two', name: 'Corner Two', logo: null }],
            ]),
          ),
        ),
      ).publicStores(context, [SELLER, OTHER, SELLER]);

      expect([...stores]).toEqual([
        [SELLER, { slug: 'halal-corner', logo }],
        [OTHER, { slug: 'corner-two', logo: null }],
      ]);
    });

    it.each([
      ['refused', refused],
      ['thrown', down],
    ])('loses only the logo when the logo read is %s', async (_name, cards) => {
      const stores = await withStores(cards, () =>
        Promise.resolve(ok(new Map([[SELLER, 'halal-corner']]))),
      ).publicStores(context, [SELLER]);

      expect([...stores]).toEqual([[SELLER, { slug: 'halal-corner', logo: null }]]);
    });

    it('answers no store when both reads fail', async () => {
      expect((await withStores(down, refused).publicStores(context, [SELLER])).size).toBe(0);
    });
  });
});
