import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext, Money } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { OfferHit } from '../domain/offer-document';
import { ConfigSearchPolicy } from '../infrastructure/config-search-policy';
import { FacadeSpecialPrices, PRICE_PART } from '../infrastructure/facade-special-prices';
import type { ProductSpecialsDependencies } from './product-specials-dependencies';
import type { PricedNow, UnitSpecial } from './ports/special-prices';
import { DescribeProductSpecials } from './use-cases/describe-product-specials.use-case';

// Slider PR 1.5: the lowest special a buyer can get on a product now, for a slide that follows it.
// Only Offers catalog and sellers show and their published variants count; "From" when more than
// one unit is priced; the was price is the same unit's regular price and only by the rule.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const ENDS = Temporal.Instant.from('2026-12-31T13:59:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const DATES = id<'Product'>(0x900);
const RICE = id<'Product'>(0x901);
const offer = (n: number): Id<'Offer'> => id<'Offer'>(0x1000 + n);
const variant = (n: number): Id<'Variant'> => id<'Variant'>(0x2000 + n);
const hit = (n: number, productId: Id<'Product'>): OfferHit => ({
  offerId: offer(n),
  productId,
  sellerId: id<'Seller'>(0x5000 + n),
  name: productId === DATES ? 'Medjool dates 1 kg' : 'Basmati rice',
  shortText: null,
  categoryIds: [],
  rank: 0,
});
const key = (o: number, v: number) => `${offer(o)}/${variant(v)}`;

describe.each([
  ['AU', 'AUD'],
  ['ZZ', 'JPY'],
] as const)('products on special in market %s', (code, currency) => {
  const market = testMarketContext(code, 'default');
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const anonymous = testCallContext(market, 'anonymous', 'specials-anon-abcdef');
  const money = (amount: bigint, inCurrency: string = currency): Money => ({
    amount,
    currency: inCurrency,
  });

  let documents: OfferHit[];
  let hidden: Set<Id<'Offer'>>;
  let units: Map<Id<'Offer'>, Id<'Variant'>[]>;
  let specials: Map<string, UnitSpecial> | null;
  let priced: Map<string, PricedNow>;
  let wasAllowed: boolean | 'throw';
  let wasAsked: string[];
  const pricedAt = (keys: readonly string[]) =>
    new Map(
      keys.map((one): [string, PricedNow] => [one, { price: money(1000n), taxInclusive: true }]),
    );
  let deps: ProductSpecialsDependencies;

  beforeEach(() => {
    documents = [hit(1, DATES), hit(2, DATES), hit(3, RICE)];
    hidden = new Set();
    units = new Map([
      [offer(1), [variant(1), variant(2)]],
      [offer(2), [variant(3)]],
      [offer(3), [variant(4)]],
    ]);
    specials = new Map();
    priced = pricedAt([key(1, 1), key(1, 2), key(2, 3), key(3, 4)]);
    wasAllowed = true;
    wasAsked = [];
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      shelves: {
        byProductIds: (_m: MarketContext, ids: readonly Id<'Product'>[]) =>
          Promise.resolve(documents.filter((one) => ids.includes(one.productId))),
      } as never,
      visibility: {
        visible: (_c: CallContext, offers: readonly { offerId: Id<'Offer'> }[]) =>
          Promise.resolve(
            new Set(offers.filter((one) => !hidden.has(one.offerId)).map((one) => one.offerId)),
          ),
      },
      variants: {
        published: (_c: CallContext, ids: readonly Id<'Offer'>[]) =>
          Promise.resolve(new Map(ids.map((one) => [one, new Set(units.get(one) ?? [])]))),
      },
      prices: {
        specials: () => Promise.resolve(specials === null ? null : { specials, priced }),
      },
      wasPrice: {
        eligible: (_c, asks) => {
          wasAsked.push(...asks.map((unit) => `${unit.offerId}/${unit.variantId}`));
          const allowed = wasAllowed;
          return allowed === 'throw'
            ? Promise.reject(new Error('down'))
            : Promise.resolve(asks.map(() => allowed));
        },
      },
      policy: new ConfigSearchPolicy(markets),
    };
  });

  const run = (productIds: unknown) =>
    new DescribeProductSpecials(gate, deps).execute(anonymous, { productIds });
  const special = (amount: bigint, regular: bigint | null = null): UnitSpecial => ({
    price: money(amount),
    taxInclusive: true,
    endsAt: ENDS,
    regularPrice: regular === null ? null : money(regular),
  });

  it('answers the lowest special, "From" with several priced units, and the same unit\'s was price', async () => {
    specials!.set(key(1, 2), special(1400n, 1800n));
    specials!.set(key(2, 3), special(1200n, 1500n));
    const answer = await run([DATES, RICE]);
    if (!answer.ok) throw new Error(answer.error.code);
    expect(answer.value.products.get(DATES)).toEqual({
      name: 'Medjool dates 1 kg',
      special: {
        price: money(1200n),
        was: money(1500n),
        from: true,
        taxInclusive: true,
        endsAt: ENDS,
      },
    });
    expect(wasAsked).toEqual([key(2, 3)]);
    // No special on the rice: the slide waits.
    expect(answer.value.products.get(RICE)).toEqual({ name: 'Basmati rice', special: null });
  });

  it('asks catalog and sellers in parts of 200, and hides all when one part fails', async () => {
    // 201 Offers of one product: catalog refuses more than 200 ids in one call.
    documents = Array.from({ length: 201 }, (_, n) => hit(10 + n, DATES));
    units = new Map(documents.map((one, n) => [one.offerId, [variant(10 + n)]]));
    const sizes: number[] = [];
    const visible = deps.visibility.visible.bind(deps.visibility);
    const published = deps.variants.published.bind(deps.variants);
    let failAt: number | null = null;
    deps = {
      ...deps,
      visibility: {
        visible: (c, offers) => {
          sizes.push(offers.length);
          return offers.length > 200 ? Promise.resolve(null) : visible(c, offers);
        },
      },
      variants: {
        published: (c, ids) => {
          sizes.push(ids.length);
          if (ids.length > 200 || failAt === sizes.length) return Promise.resolve(null);
          return published(c, ids);
        },
      },
    };
    specials!.set(key(210, 210), special(900n));
    const answer = await run([DATES]);
    if (!answer.ok) throw new Error(answer.error.code);
    expect(answer.value.products.get(DATES)?.special?.price).toEqual(money(900n));
    expect(sizes).toEqual([200, 1, 200, 1]);
    sizes.length = 0;
    failAt = 4;
    expect(await run([DATES])).toEqual({ ok: false, error: { code: 'search.unavailable' } });
  });

  it('writes no was price unless the rule says yes, and never one at or below the special', async () => {
    units.set(offer(1), [variant(1)]);
    documents = [hit(1, DATES)];
    priced = pricedAt([key(1, 1)]);
    specials!.set(key(1, 1), special(1200n, 1500n));
    wasAllowed = false;
    let answer = await run([DATES]);
    expect(answer.ok && answer.value.products.get(DATES)?.special).toMatchObject({
      was: null,
      from: false,
    });
    wasAllowed = 'throw';
    answer = await run([DATES]);
    expect(answer.ok && answer.value.products.get(DATES)?.special?.was).toBeNull();
    specials!.set(key(1, 1), special(1200n, 1200n));
    wasAsked = [];
    answer = await run([DATES]);
    expect(answer.ok && answer.value.products.get(DATES)?.special?.was).toBeNull();
    expect(wasAsked).toEqual([]);
  });

  it('counts only Offers buyers see, their published units and the Market currency', async () => {
    specials!.set(key(2, 3), special(900n));
    specials!.set(key(1, 1), special(1000n, null));
    specials!.set(key(1, 2), special(1n, null));
    hidden.add(offer(2));
    units.set(offer(1), [variant(1)]);
    let answer = await run([DATES]);
    expect(answer.ok && answer.value.products.get(DATES)?.special?.price).toEqual(money(1000n));
    specials!.set(key(1, 1), {
      ...special(10n),
      price: money(10n, currency === 'AUD' ? 'JPY' : 'AUD'),
    });
    answer = await run([DATES]);
    expect(answer.ok && answer.value.products.get(DATES)?.special).toBeNull();
  });

  it('fails closed when a source does not answer, and checks its input', async () => {
    specials = null;
    expect(await run([DATES])).toEqual({ ok: false, error: { code: 'search.unavailable' } });
    expect(await run(['x'])).toMatchObject({ ok: false, error: { code: 'validation.failed' } });
    expect(await run('x')).toMatchObject({ ok: false, error: { code: 'validation.failed' } });
    expect(await run(Array.from({ length: 181 }, () => DATES))).toMatchObject({
      ok: false,
      error: { code: 'validation.failed' },
    });
  });
});

describe('special prices read in parts (Mohammad, PR 1.5 must 7)', () => {
  const context = testCallContext(testMarketContext('AU', 'default'), 'anonymous');
  const keys = Array.from({ length: PRICE_PART * 2 + 1 }, (_, n) => ({
    offerId: id<'Offer'>(0x1000 + n),
    variantId: id<'Variant'>(0x2000 + n),
  }));

  it('asks pricing at most 200 keys at a time, and any part that fails makes all fail', async () => {
    const sizes: number[] = [];
    let failOn = -1;
    const pricing = {
      effectivePrices: (_c: CallContext, part: readonly unknown[]) => {
        sizes.push(part.length);
        return Promise.resolve(
          sizes.length - 1 === failOn
            ? { ok: false as const, error: { code: 'batch.too-large' as const } }
            : { ok: true as const, value: new Map() },
        );
      },
    };
    const prices = new FacadeSpecialPrices(pricing as never);
    expect(await prices.specials(context, keys)).toEqual({
      specials: new Map(),
      priced: new Map(),
    });
    expect(sizes).toEqual([200, 200, 1]);
    sizes.length = 0;
    failOn = 1;
    expect(await prices.specials(context, keys)).toBeNull();
  });
});
