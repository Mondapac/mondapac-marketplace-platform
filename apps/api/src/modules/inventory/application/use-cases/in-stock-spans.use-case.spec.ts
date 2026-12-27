import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../../test/support/pricing-fakes';
import {
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
  TEST_MARKETS,
} from '../../../../../test/support/test-config';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import {
  MAX_AVAILABILITY_BATCH,
  sellUnitKeyOf,
  type SellUnitKey,
} from '../../contracts/inventory.facade';
import { InStockSpansSystemQuery } from './in-stock-spans-system.use-case';
import { InStockSpansQuery } from './in-stock-spans.use-case';

// `inStockSpans` on both Market fixtures: the request is checked whole before any read, duplicates
// collapse, and the read runs in one read-only unit of the context's Market. What the reader answers
// is in test/db/was-price-days-on-sale.db-spec.ts.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const FROM = Temporal.Instant.from('2026-10-01T00:00:00Z');
const key = (n: number): SellUnitKey => ({
  offerId: `01990000-0000-7000-8000-${String(n).padStart(12, '0')}` as Id<'Offer'>,
  variantId: `01990000-0000-7000-8001-${String(n).padStart(12, '0')}` as Id<'Variant'>,
});

describe.each(TEST_MARKETS)('inStockSpans in market %s', (code) => {
  const market: MarketContext = testMarketContext(code, 'default');

  function setUp() {
    const gate = createUseCaseGate(markets, null);
    const unitOfWork = new FakeUnitOfWork();
    const reads: unknown[][] = [];
    const reader = {
      read: (target: MarketContext, keys: readonly SellUnitKey[], from: Temporal.Instant) => {
        reads.push([target.marketId, keys, from]);
        return Promise.resolve(new Map([[sellUnitKeyOf(keys[0]!), [{ from, to: null }]]]));
      },
    };
    const deps = { unitOfWork, stockSpans: reader };
    return {
      unitOfWork,
      reads,
      anonymous: new InStockSpansQuery(gate, deps),
      system: new InStockSpansSystemQuery(gate, deps),
    };
  }

  it.each(['anonymous', 'system'] as const)('reads the distinct keys once for %s', async (kind) => {
    const t = setUp();
    const result = await t[kind].execute(testCallContext(market, kind), {
      keys: [key(1), key(2), key(1)],
      from: FROM,
    });
    expect(result).toEqual(ok(new Map([[sellUnitKeyOf(key(1)), [{ from: FROM, to: null }]]])));
    expect(t.reads).toEqual([[code, [key(1), key(2)], FROM]]);
    expect(t.unitOfWork.units.map((unit) => unit.options.readOnly)).toEqual([true]);
  });

  it.each([
    ['no keys', { keys: undefined }, 'keys'],
    ['a malformed key', { keys: [key(1), { offerId: 'x', variantId: 'y' }] }, 'keys'],
    ['a null key', { keys: [null] }, 'keys'],
    ['a text start', { from: '2026-10-01T00:00:00Z' }, 'from'],
  ])('refuses %s before any read', async (_name, patch, path) => {
    const t = setUp();
    const input = { keys: [key(1)], from: FROM, ...patch } as never;
    const result = await t.anonymous.execute(testCallContext(market, 'anonymous'), input);
    expect(!result.ok && 'fields' in result.error && result.error.fields[0]?.path).toBe(path);
    expect(t.unitOfWork.units).toEqual([]);
  });

  it('refuses more keys than one call takes, and opens no unit for none', async () => {
    const t = setUp();
    const context = testCallContext(market, 'anonymous');
    const many = Array.from({ length: MAX_AVAILABILITY_BATCH + 1 }, (_, n) => key(n));
    expect(await t.anonymous.execute(context, { keys: many, from: FROM })).toEqual(
      err({ code: 'batch.too-large' }),
    );
    expect(await t.anonymous.execute(context, { keys: [], from: FROM })).toEqual(ok(new Map()));
    expect(t.unitOfWork.units).toEqual([]);
  });
});
