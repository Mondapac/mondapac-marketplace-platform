import { err, money, ok, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext, TimeSpan } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork, InMemoryPriceSeries } from '../../../../../test/support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../../test/support/test-config';
import type { AuthorisationCheck } from '../../../../platform/authz';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import { priceAmount } from '../../domain/price-amount';
import type { RegularPriceRecord } from '../../domain/price-series';
import { ConfigPricingPolicyProvider } from '../../infrastructure/config-pricing-policy-provider';
import { PricingFacadeImplementation } from '../../presentation/pricing.facade';
import { DaysAtPriceSystemQuery } from './days-at-price-system.use-case';
import { MAX_PRICE_RECORDS } from '../prices/read-days-at-price';
import { DaysAtPriceQuery } from './days-at-price.use-case';

// `pricing.days-at-price` in memory, on both Market fixtures: the window ends at the clock's now,
// the request is checked before any unit opens, and an unknown key answers null. The counting
// itself is domain/price-history.spec.ts.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const admitAll: AuthorisationCheck = { check: () => Promise.resolve({ allowed: true }) };
const gate = createUseCaseGate(markets, admitAll);
const policies = new ConfigPricingPolicyProvider(markets);
const NOW = Temporal.Instant.from('2026-10-28T10:00:00Z');
/** From so many days ago to so many days ago. */
const span = (from: number, to: number): TimeSpan => ({
  from: NOW.subtract({ hours: from * 24 }),
  to: NOW.subtract({ hours: to * 24 }),
});

describe.each(['AU', 'ZZ'] as const)('pricing.days-at-price in market %s', (code) => {
  const market: MarketContext = testMarketContext(code, 'default');
  const currency = policies.forMarket(market).currency;
  const PRICE = 1_999n;

  function setup() {
    const clock = new FixedClock(NOW);
    const ids = new SequenceIdGenerator(clock);
    const series = new InMemoryPriceSeries();
    const unitOfWork = new FakeUnitOfWork();
    const deps = { unitOfWork, series, clock };
    const query = new DaysAtPriceQuery(gate, deps);
    const system = new DaysAtPriceSystemQuery(gate, deps);
    const buyer = testCallContext(market, 'anonymous', 'dp-0001-abcd');
    /** A series whose one regular price has been in force since `daysAgo` days before now. */
    const store = (where: MarketContext, daysAgo: number) => {
      const amount = priceAmount(money(PRICE, currency), policies.forMarket(market));
      if (!amount.ok) throw new Error('fixture amount');
      const since = NOW.subtract({ hours: daysAgo * 24 });
      const row: RegularPriceRecord = {
        id: ids.next<'RegularPriceRecord'>(),
        amount: amount.value,
        taxInclusive: true,
        status: 'ACCEPTED',
        submittedAt: since,
        submittedBy: ids.next<'Account'>(),
        effectiveFrom: since,
        effectiveTo: null,
        anchor: null,
        reference: null,
        heldDirection: null,
        supersededBy: null,
        supersededAt: null,
        supersedeCause: null,
        decision: null,
      };
      const key = { offerId: ids.next<'Offer'>(), variantId: ids.next<'Variant'>() };
      series.rows.set(`${where.marketId}|${key.offerId}|${key.variantId}`, {
        id: ids.next<'PriceSeries'>(),
        marketId: where.marketId,
        offerId: key.offerId,
        variantId: key.variantId,
        productId: ids.next<'Product'>(),
        sellerId: ids.next<'Seller'>(),
        currency,
        createdAt: since,
        retiredAt: null,
        retireCause: null,
        version: 1,
        regular: [row],
        specials: [],
      });
      return key;
    };
    return { ids, query, system, buyer, store, unitOfWork, series };
  }

  const price = () => ({ amount: PRICE, currency });
  type Key = { readonly offerId: Id<'Offer'>; readonly variantId: Id<'Variant'> };
  /** On sale since long before every window of these tests. */
  const SEEN = [{ from: NOW.subtract({ hours: 1_000 * 24 }), to: null }];
  const ask = (key: Key, windowDays = 90, amount = PRICE, during: readonly TimeSpan[] = SEEN) => ({
    asks: [{ key, price: { amount, currency }, during }],
    windowDays,
  });

  it('counts the days of the window ending now, in one read-only unit', async () => {
    const { query, buyer, store, unitOfWork } = setup();
    const key = store(market, 40);
    expect(await query.execute(buyer, ask(key))).toEqual(ok([40]));
    expect(await query.execute(buyer, ask(key, 28))).toEqual(ok([28]));
    expect(await query.execute(buyer, ask(key, 90, PRICE + 1n))).toEqual(ok([0]));
    expect(unitOfWork.units.every((unit) => unit.options.readOnly === true)).toBe(true);
  });

  it('counts no day before buyers could see the unit, and each ask by its own time', async () => {
    const { query, buyer, store } = setup();
    // The price was set 40 days ago, on a draft; buyers saw it 12 days ago.
    const key = store(market, 40);
    const seen = (hours: number) => NOW.subtract({ hours });
    const at = (from: Temporal.Instant) => ask(key, 90, PRICE, [{ from, to: null }]);
    expect(await query.execute(buyer, at(seen(12 * 24)))).toEqual(ok([12]));
    // A part day is no day; the price is younger than the publication; the publication is now or ahead.
    expect(await query.execute(buyer, at(seen(12 * 24 - 1)))).toEqual(ok([11]));
    expect(await query.execute(buyer, at(seen(60 * 24)))).toEqual(ok([40]));
    expect(await query.execute(buyer, at(NOW))).toEqual(ok([0]));
    expect(await query.execute(buyer, at(NOW.add({ hours: 24 })))).toEqual(ok([0]));
    const both = [...at(seen(12 * 24)).asks, ...ask(key).asks];
    expect(await query.execute(buyer, { asks: both, windowDays: 90 })).toEqual(ok([12, 40]));
  });

  it('counts only the time in the spans, inside the window', async () => {
    const { query, buyer, store } = setup();
    const key = store(market, 40);
    const during = [span(100, 85), span(50, 35), span(20, 10), span(3, 2)];
    expect(await query.execute(buyer, ask(key, 90, PRICE, during))).toEqual(ok([16]));
    expect(await query.execute(buyer, ask(key, 15, PRICE, during))).toEqual(ok([6]));
    expect(await query.execute(buyer, ask(key, 90, PRICE, []))).toEqual(ok([0]));
  });

  it("answers null for an unknown key and for another Market's key alike", async () => {
    const { ids, query, buyer, store } = setup();
    const other = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');
    const foreign = store(other, 40);
    const unknown = { offerId: ids.next<'Offer'>(), variantId: ids.next<'Variant'>() };
    const a = await query.execute(buyer, ask(unknown));
    const b = await query.execute(buyer, ask(foreign));
    expect(a).toEqual(ok([null]));
    expect(JSON.stringify(b)).toBe(JSON.stringify(a));
  });

  it('does not know a unit whose price changed too often in the window, and answers its neighbours', async () => {
    const { ids, query, buyer, store, series } = setup();
    const [calm, busy] = [store(market, 40), store(market, 40)];
    const row = `${market.marketId}|${busy.offerId}|${busy.variantId}`;
    const stored = series.rows.get(row)!;
    // One price an hour until now; those that ended before the window count for nothing.
    const hours = (count: number) =>
      Array.from({ length: count }, (_, n) => ({
        ...stored.regular[0]!,
        id: ids.next<'RegularPriceRecord'>(),
        effectiveFrom: NOW.subtract({ hours: count - n }),
        effectiveTo: n + 1 === count ? null : NOW.subtract({ hours: count - n - 1 }),
      }));
    const both = { asks: [...ask(busy).asks, ...ask(calm).asks], windowDays: 9 };
    series.rows.set(row, { ...stored, regular: hours(MAX_PRICE_RECORDS) });
    expect(await query.execute(buyer, both)).toEqual(ok([8, 9]));
    series.rows.set(row, { ...stored, regular: hours(MAX_PRICE_RECORDS + 1) });
    expect(await query.execute(buyer, both)).toEqual(ok([null, 9]));
    expect(await query.execute(buyer, { ...both, windowDays: 4 })).toEqual(ok([4, 4]));
  });

  it.each([
    ['a malformed key', { key: { offerId: 'x', variantId: 'y' } }, 'key'],
    ['no key', { key: null }, 'key'],
    ['a zero price', { price: { amount: 0n, currency: 'AUD' } }, 'price'],
    ['a number amount', { price: { amount: 1999, currency: 'AUD' } }, 'price'],
    ['a malformed currency', { price: { amount: 1n, currency: 'aud' } }, 'price'],
    ['no spans', { during: undefined }, 'during'],
    ['a span with a text time', { during: [{ from: '2026-10-01T00:00:00Z', to: null }] }, 'during'],
    ['a span that ends before it starts', { during: [span(5, 6)] }, 'during'],
    ['spans out of order', { during: [span(5, 4), span(9, 8)] }, 'during'],
    ['spans that overlap', { during: [span(9, 5), span(6, 4)] }, 'during'],
    ['a span after an open one', { during: [...SEEN, span(5, 4)] }, 'during'],
    ['too many spans', { during: Array.from({ length: 201 }, () => span(5, 5)) }, 'during'],
    ['a zero window', { windowDays: 0 }, 'windowDays'],
    ['a fractional window', { windowDays: 1.5 }, 'windowDays'],
    ['a window over the maximum', { windowDays: 367 }, 'windowDays'],
  ])('refuses %s before any unit opens', async (_name, patch, path) => {
    const { query, buyer, store, unitOfWork } = setup();
    const key = store(market, 40);
    const { windowDays, ...bad } = { windowDays: 90, ...patch };
    const good = { key, price: price(), during: SEEN };
    const input = { asks: [good, { ...good, ...bad }], windowDays } as never;
    const result = await query.execute(buyer, input);
    expect(result).toEqual(err(expect.objectContaining({ code: 'validation.failed' })));
    expect(!result.ok && 'fields' in result.error && result.error.fields[0]?.path).toBe(path);
    expect(unitOfWork.units).toEqual([]);
  });

  it('answers a whole list in order, in one unit and one query', async () => {
    const { ids, query, buyer, store, unitOfWork, series } = setup();
    const read = jest.spyOn(series, 'findInForceSince');
    const [a, b] = [store(market, 40), store(market, 10)];
    const unknown = { offerId: ids.next<'Offer'>(), variantId: ids.next<'Variant'>() };
    const asks = [b, unknown, a, a].map((key, n) => ({
      key,
      price: { amount: n === 3 ? PRICE + 1n : PRICE, currency },
      during: SEEN,
    }));
    expect(await query.execute(buyer, { asks, windowDays: 90 })).toEqual(ok([10, null, 40, 0]));
    expect(unitOfWork.units).toHaveLength(1);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('refuses a list over the limit or no list, and reads nothing for an empty one', async () => {
    const { query, buyer, store, unitOfWork } = setup();
    const one = { key: store(market, 40), price: price(), during: SEEN };
    const asks = Array.from({ length: 201 }, () => one);
    expect(await query.execute(buyer, { asks, windowDays: 90 })).toEqual(
      err({ code: 'batch.too-large' }),
    );
    expect((await query.execute(buyer, { windowDays: 90 } as never)).ok).toBe(false);
    expect(await query.execute(buyer, { asks: [], windowDays: 90 })).toEqual(ok([]));
    expect(unitOfWork.units).toEqual([]);
  });

  it('accepts the longest window', async () => {
    const { query, buyer, store } = setup();
    const key = store(market, 400);
    expect(await query.execute(buyer, ask(key, 366))).toEqual(ok([366]));
  });

  it('is reached through the facade, the pair chosen by the actor', async () => {
    const { query, system, buyer, store } = setup();
    const key = store(market, 40);
    const facade = new PricingFacadeImplementation({
      daysAtPrice: query,
      daysAtPriceSystem: system,
    } as unknown as ConstructorParameters<typeof PricingFacadeImplementation>[0]);
    const amount = money(PRICE, currency);
    const asks = [{ key, price: amount, during: SEEN }];
    expect(await facade.daysAtPrice(buyer, asks, 90)).toEqual(ok([40]));
    expect(await facade.daysAtPrice(testCallContext(market, 'system'), asks, 90)).toEqual(ok([40]));
  });

  it('keeps the pair apart: the system case refuses a request actor', async () => {
    const { system, buyer, store } = setup();
    const key: { offerId: Id<'Offer'>; variantId: Id<'Variant'> } = store(market, 40);
    const result = await system.execute(buyer, ask(key));
    expect(result.ok).toBe(false);
  });
});
