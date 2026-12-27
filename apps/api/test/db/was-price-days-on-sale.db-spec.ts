import { randomUUID } from 'node:crypto';
import { ok, Temporal, uuidV7 } from '@mondapac/shared-kernel';
import type { Id, TimeSpan } from '@mondapac/shared-kernel';
import { Client } from 'pg';
import { FixedClock, testCallContext } from '@mondapac/shared-kernel/testing';
import { sellUnitKey } from '../../src/modules/catalog';
import { OnSaleSpansSystemQuery } from '../../src/modules/catalog/application/use-cases/on-sale-spans-system.use-case';
import { OnSaleSpansQuery } from '../../src/modules/catalog/application/use-cases/on-sale-spans.use-case';
import {
  MAX_SALE_CHANGES,
  PrismaOnSaleSpansReader,
} from '../../src/modules/catalog/infrastructure/prisma-on-sale-spans.reader';
import { CatalogFacadeImplementation } from '../../src/modules/catalog/presentation/catalog.facade';
import { sellUnitKeyOf } from '../../src/modules/inventory';
import { InStockSpansSystemQuery } from '../../src/modules/inventory/application/use-cases/in-stock-spans-system.use-case';
import { InStockSpansQuery } from '../../src/modules/inventory/application/use-cases/in-stock-spans.use-case';
import {
  MAX_STOCK_CHANGES,
  PrismaStockSpansReader,
} from '../../src/modules/inventory/infrastructure/prisma-stock-spans.reader';
import { InventoryFacadeImplementation } from '../../src/modules/inventory/presentation/inventory.facade';
import { runSerializable } from '../../src/modules/pricing/application/serializable-unit';
import { DaysAtPriceSystemQuery } from '../../src/modules/pricing/application/use-cases/days-at-price-system.use-case';
import { DaysAtPriceQuery } from '../../src/modules/pricing/application/use-cases/days-at-price.use-case';
import { PriceSeries } from '../../src/modules/pricing/domain/price-series';
import { PrismaPriceSeriesRepository } from '../../src/modules/pricing/infrastructure/prisma-price-series.repository';
import { PricingFacadeImplementation } from '../../src/modules/pricing/presentation/pricing.facade';
import { FacadePriceHistory } from '../../src/modules/promotions/infrastructure/facade-seller-price-reads';
import { createUseCaseGate } from '../../src/platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../src/platform/market-config/market-config';
import { MarketRegistry } from '../../src/platform/market-config/market-registry';
import { amountOf, PRICING_FIXTURES } from '../support/pricing-fixtures';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS, TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { sqlState } from './sql-state';
import { ownerTestDatabaseUrl, testDatabaseUrl } from './test-database';

// When a sell unit could be bought, on PostgreSQL for both Market fixtures (migration
// 20261225189700_was_price_days_on_sale): the triggers that write the switch and stock histories as
// the application role, the two readers behind `onSaleSpans` and `inStockSpans`, and promotions'
// `PriceHistory` over the real facades of the unit.

const T0 = Temporal.Instant.from('2026-10-01T00:00:00Z');
const after = (days: number) => T0.add({ hours: days * 24 });
const at = (days: number) => after(days).toString();
/** Spans as days after T0. */
const inDays = (spans: readonly TimeSpan[] | undefined) =>
  spans?.map(({ from, to }) =>
    [from, to].map((edge) => edge && (edge.epochMilliseconds - T0.epochMilliseconds) / 86_400_000),
  );
let sequence = 0;
const uuid7 = (): string =>
  uuidV7(Date.now() + sequence++, crypto.getRandomValues(new Uint8Array(10)));

describe.each(TEST_MARKETS)('the days a sell unit was on sale in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  const base = { market_id: market.marketId, tenant_id: market.tenantId };
  let persistence: Persistence;
  let sql: Client;
  let owner: Client;

  beforeAll(async () => {
    persistence = createPersistence();
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
    owner = new Client({ connectionString: ownerTestDatabaseUrl() });
    await owner.connect();
  });
  afterAll(async () => {
    await sql.end();
    await owner.end();
    await persistence.close();
  });

  async function insert(table: string, row: Record<string, unknown>): Promise<void> {
    const columns = Object.keys(row);
    await sql.query(
      `INSERT INTO ${table} (${columns.join(', ')})
       VALUES (${columns.map((_, i) => `$${i + 1}`).join(', ')})`,
      Object.values(row),
    );
  }
  const read = async <T>(target: typeof market, work: () => Promise<T>): Promise<T> => {
    const result = await persistence.unitOfWork.run(
      target,
      async () => ({ ok: true as const, value: await work() }),
      { readOnly: true },
    );
    if (!result.ok) throw new Error('unit failed');
    return result.value;
  };

  async function product(): Promise<string> {
    const id = uuid7();
    await insert('catalog.products', {
      id,
      ...base,
      scope: 'PLATFORM',
      type_code: 'configurable',
      variant_model: 'options',
      family_code: 'default',
      product_code: `X${randomUUID().replaceAll('-', '').slice(0, 12).toUpperCase()}`,
      status: 'draft',
      own_brand: false,
      last_changed_at: at(0),
      version: 1,
      created_at: at(0),
    });
    return id;
  }
  async function variant(productId: string, no: number, publishedOn: number | null) {
    const id = uuid7() as Id<'Variant'>;
    await insert('catalog.product_variants', {
      id,
      ...base,
      product_id: productId,
      variant_model: 'options',
      variant_no: no,
      state: publishedOn === null ? 'proposed' : 'published',
      created_at: at(0),
      published_at: publishedOn === null ? null : at(publishedOn),
    });
    return id;
  }
  /** An Offer with one history row per [day, listed], the last of them its present state. */
  async function offer(
    productId: string,
    history: readonly (readonly [number, boolean, string?])[],
    now: Record<string, unknown> = {},
  ) {
    const id = uuid7() as Id<'Offer'>;
    const sellerId = uuid7();
    const state = (listed: boolean) => ({
      ...base,
      product_id: productId,
      seller_sku: `SKU-${id.slice(-12)}`,
      condition_code: 'new',
      description: '{}',
      handling: 'SEALED_ORIGINAL',
      status: 'published',
      listed,
    });
    const listed = history.at(-1)![1];
    await insert('catalog.offers', {
      ...state(listed),
      id,
      seller_id: sellerId,
      off_sale_type_not_allowed: false,
      off_sale_product_retired: false,
      off_sale_product_not_listed: false,
      off_sale_tag_suspended: false,
      off_sale_product_paused: !listed,
      off_sale_description_claim_text: false,
      submitted_at: at(0),
      first_published_at: at(0),
      version: history.length,
      created_at: at(0),
      ...now,
    });
    for (const [index, [day, on, historyProduct]] of history.entries()) {
      await insert('catalog.offer_history', {
        ...state(on),
        product_id: historyProduct ?? productId,
        id: uuid7(),
        offer_id: id,
        offer_version: index + 1,
        change_kind: index === 0 ? 'published' : 'causes-changed',
        changed_fields: [],
        attestation_recorded: false,
        off_sale_causes: on ? [] : ['product-paused'],
        actor_kind: 'system',
        occurred_at: at(day),
      });
    }
    return { id, sellerId, productId };
  }
  type Offered = Awaited<ReturnType<typeof offer>>;
  const unit = (o: Offered, variantId: string, selling: boolean, day: number) =>
    insert('catalog.offer_sell_units', {
      ...base,
      id: uuid7(),
      offer_id: o.id,
      seller_id: o.sellerId,
      product_id: o.productId,
      variant_id: variantId,
      selling,
      version: 1,
      created_at: at(day),
      updated_at: at(day),
    });
  const change = (o: Offered, variantId: string, set: string, version: number, day: number) =>
    sql.query(
      `UPDATE catalog.offer_sell_units SET ${set}, version = $3, updated_at = $4
          WHERE offer_id = $1 AND variant_id = $2`,
      [o.id, variantId, version, at(day)],
    );
  const spans = async (o: Offered, variantId: Id<'Variant'>, from = 0, target = market) => {
    const key = { offerId: o.id, variantId };
    const reader = new PrismaOnSaleSpansReader(persistence.service);
    const map = await read(target, () => reader.read(target, [key], after(from)));
    return inDays(map.get(sellUnitKey(key)));
  };

  async function signal(
    status: 'in-stock' | 'low' | 'out',
    day: number,
    key = { offerId: uuid7() as Id<'Offer'>, variantId: uuid7() as Id<'Variant'> },
  ) {
    await insert('inventory.availability_signals', {
      ...base,
      id: uuid7(),
      offer_id: key.offerId,
      variant_id: key.variantId,
      seller_id: uuid7(),
      status,
      only_left: status === 'low' ? 2 : null,
      changed_at: at(day),
      version: 1,
    });
    return key;
  }
  type Key = Awaited<ReturnType<typeof signal>>;
  const stock = (key: Key, status: string, version: number, day: number) =>
    sql.query(
      `UPDATE inventory.availability_signals
            SET status = $3::text, only_left = CASE WHEN $3::text = 'low' THEN 2 END,
                version = $4, changed_at = $5
          WHERE offer_id = $1 AND variant_id = $2`,
      [key.offerId, key.variantId, status, version, at(day)],
    );
  const stockSpans = async (key: Key, from = 0, target = market) => {
    const reader = new PrismaStockSpansReader(persistence.service);
    const map = await read(target, () => reader.read(target, [key], after(from)));
    return inDays(map.get(sellUnitKeyOf(key)));
  };

  describe('catalog: onSaleSpans', () => {
    it('takes out the days the Offer was not listed, however long before the window', async () => {
      const p = await product();
      const v = await variant(p, 1, 0);
      const o = await offer(p, [
        [2, true],
        [10, false],
        [15, true],
        [15, true],
        [40, false],
        [50, true],
      ]);
      expect(await spans(o, v)).toEqual([
        [2, 10],
        [15, 40],
        [50, null],
      ]);
      // The state at the start of the window comes from the last change before it.
      expect(await spans(o, v, 30)).toEqual([
        [30, 40],
        [50, null],
      ]);
      expect(await spans(o, v, 45)).toEqual([[50, null]]);
      expect(await spans(o, v, 60)).toEqual([[60, null]]);
      expect(await spans(o, v, 0, other)).toBeUndefined();
    });

    it("takes out the days the unit's own switch was off", async () => {
      const p = await product();
      const [v, w, plain] = [
        await variant(p, 1, 0),
        await variant(p, 2, 0),
        await variant(p, 3, 0),
      ];
      const o = await offer(p, [[1, true]]);
      await unit(o, v, true, 1);
      await change(o, v, `selling = false`, 2, 5);
      // A new SKU while it is off is not a change of the switch.
      await change(o, v, `variant_sku = 'S-${v.slice(-12)}'`, 3, 6);
      await change(o, v, `selling = false, variant_sku = NULL`, 4, 7);
      await change(o, v, `selling = true`, 5, 9);
      await unit(o, w, false, 3);
      expect(await spans(o, v)).toEqual([
        [1, 5],
        [9, null],
      ]);
      expect(await spans(o, v, 6)).toEqual([[9, null]]);
      expect(await spans(o, v, 20)).toEqual([[20, null]]);
      expect(await spans(o, w)).toEqual([[1, 3]]);
      expect(await spans(o, w, 4)).toEqual([]);
      expect(await spans(o, plain)).toEqual([[1, null]]);
      const { rows } = await sql.query(
        `SELECT unit_version, selling, changed_at FROM catalog.offer_sell_unit_switches
          WHERE offer_id = $1 AND variant_id = $2 ORDER BY unit_version`,
        [o.id, v],
      );
      expect(rows).toEqual([
        { unit_version: 2, selling: false, changed_at: new Date(at(5)) },
        { unit_version: 5, selling: true, changed_at: new Date(at(9)) },
      ]);
    });

    it('counts a variant from its publication, and only under the present product', async () => {
      const [p, q] = [await product(), await product()];
      const late = await variant(p, 1, 12);
      const waiting = await variant(p, 2, null);
      const elsewhere = await variant(q, 1, 0);
      const o = await offer(p, [[1, true]]);
      expect(await spans(o, late)).toEqual([[12, null]]);
      expect(await spans(o, waiting)).toBeUndefined();
      expect(await spans(o, elsewhere)).toBeUndefined();
      const moved = await offer(p, [
        [1, true, q],
        [20, true],
      ]);
      expect(await spans(moved, late)).toEqual([[20, null]]);
    });

    it('leaves out an Offer whose history does not end in its present state, and a deleted one', async () => {
      const p = await product();
      const v = await variant(p, 1, 0);
      const gap = await offer(p, [[1, true]], { listed: false, off_sale_product_paused: true });
      expect(await spans(gap, v)).toBeUndefined();
      const switched = await offer(p, [[1, true]]);
      await unit(switched, v, false, 3);
      expect(await spans(switched, v)).toEqual([[1, 3]]);
      await owner.query('DELETE FROM catalog.offer_sell_unit_switches WHERE offer_id = $1', [
        switched.id,
      ]);
      expect(await spans(switched, v)).toBeUndefined();
      const deleted = await offer(p, [[1, false]], { status: 'deleted', deleted_at: at(2) });
      expect(await spans(deleted, v)).toBeUndefined();
    });
  });

  it('leaves out an Offer or a unit with too many changes, and not their neighbours', async () => {
    const p = await product();
    const [v, w] = [await variant(p, 1, 0), await variant(p, 2, 0)];
    const flips = Array.from({ length: MAX_SALE_CHANGES + 1 }, (_, n) => [2, n % 2 === 0] as const);
    const [busy, calm] = [await offer(p, flips), await offer(p, [[1, true]])];
    await unit(calm, w, true, 1);
    await sql.query(
      `INSERT INTO catalog.offer_sell_unit_switches
         (market_id, tenant_id, offer_id, variant_id, unit_version, selling, changed_at)
       SELECT $1, $2, $3, $4, n, n % 2 = 1, $5 FROM generate_series(1, $6::int) n`,
      [...Object.values(base), calm.id, w, at(2), MAX_SALE_CHANGES + 1],
    );
    const keys = [
      { offerId: busy.id, variantId: v },
      { offerId: calm.id, variantId: v },
      { offerId: calm.id, variantId: w },
    ];
    const reader = new PrismaOnSaleSpansReader(persistence.service);
    const known = (from: number) =>
      read(market, async () => [...(await reader.read(market, keys, after(from))).keys()]);
    expect(await known(0)).toEqual([sellUnitKey(keys[1]!)]);
    expect(await known(3)).toEqual(keys.map(sellUnitKey));
  });

  describe('inventory: inStockSpans', () => {
    it('takes out the days with no stock, and only those', async () => {
      const key = await signal('in-stock', 2);
      await stock(key, 'low', 2, 4);
      await stock(key, 'out', 3, 6);
      await stock(key, 'out', 4, 7);
      await stock(key, 'low', 5, 10);
      await stock(key, 'in-stock', 6, 11);
      const { rows } = await sql.query(
        `SELECT signal_version, available FROM inventory.availability_changes
          WHERE offer_id = $1 ORDER BY signal_version`,
        [key.offerId],
      );
      expect(rows).toEqual([
        { signal_version: 1, available: true },
        { signal_version: 3, available: false },
        { signal_version: 5, available: true },
      ]);
      expect(await stockSpans(key)).toEqual([
        [2, 6],
        [10, null],
      ]);
      expect(await stockSpans(key, 5)).toEqual([
        [5, 6],
        [10, null],
      ]);
      expect(await stockSpans(key, 8)).toEqual([[10, null]]);
      expect(await stockSpans(key, 30)).toEqual([[30, null]]);
      expect(await stockSpans(key, 0, other)).toBeUndefined();
    });

    it('answers no span for a unit that never had stock, and nothing for an unknown one', async () => {
      expect(await stockSpans(await signal('out', 1))).toEqual([]);
      const unknown = { offerId: uuid7() as Id<'Offer'>, variantId: uuid7() as Id<'Variant'> };
      expect(await stockSpans(unknown)).toBeUndefined();
    });

    it('leaves out a unit whose history does not end in its present status', async () => {
      const [ran, back] = [await signal('in-stock', 1), await signal('in-stock', 1)];
      await stock(ran, 'out', 2, 5);
      await stock(back, 'out', 2, 5);
      await stock(back, 'in-stock', 3, 6);
      for (const [key, version] of [
        [ran, 2],
        [back, 3],
      ] as const) {
        expect(await stockSpans(key)).toBeDefined();
        await owner.query(
          'DELETE FROM inventory.availability_changes WHERE offer_id = $1 AND signal_version = $2',
          [key.offerId, version],
        );
        expect(await stockSpans(key)).toBeUndefined();
      }
    });

    it('leaves out a unit with too many changes in the window, and not its neighbour', async () => {
      const [busy, calm] = [await signal('in-stock', 1), await signal('in-stock', 1)];
      await sql.query(
        `INSERT INTO inventory.availability_changes
           (market_id, tenant_id, offer_id, variant_id, signal_version, available, changed_at)
         SELECT $1, $2, $3, $4, n, n % 2 = 1, $5::timestamptz + n * interval '1 minute'
           FROM generate_series(2, $6::int) n`,
        [...Object.values(base), busy.offerId, busy.variantId, at(2), MAX_STOCK_CHANGES + 1],
      );
      const reader = new PrismaStockSpansReader(persistence.service);
      const keysAt = (from: number) =>
        read(market, async () => [
          ...(await reader.read(market, [busy, calm], after(from))).keys(),
        ]);
      expect(await keysAt(0)).toEqual([sellUnitKeyOf(calm)]);
      expect((await keysAt(1.5)).sort()).toEqual([busy, calm].map(sellUnitKeyOf).sort());
    });
  });

  it.each(['anonymous', 'system'] as const)(
    'answers the days at a price through the real facades for %s',
    async (kind) => {
      const { service, unitOfWork } = persistence;
      const markets = new MarketRegistry(
        loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS),
      );
      const gate = createUseCaseGate(markets, null);
      const clock = new FixedClock(after(0));
      const fixture = PRICING_FIXTURES.find((entry) => entry.code === code)!;

      const p = await product();
      const v = await variant(p, 1, 0);
      const o = await offer(p, [
        [0, true],
        [10, false],
        [20, true],
      ]);
      const key = await signal('in-stock', 0, { offerId: o.id, variantId: v });
      await stock(key, 'out', 2, 30);
      await stock(key, 'in-stock', 3, 45);
      const repository = new PrismaPriceSeriesRepository(service);
      const created = PriceSeries.create({
        id: uuid7() as Id<'PriceSeries'>,
        marketId: market.marketId,
        ...key,
        productId: p as Id<'Product'>,
        sellerId: o.sellerId as Id<'Seller'>,
        currency: fixture.policy.currency,
        now: clock.now(),
      });
      const set = created.setRegularPrice({
        recordId: uuid7() as Id<'RegularPriceRecord'>,
        amount: amountOf(fixture, fixture.base),
        submittedBy: uuid7() as Id<'Account'>,
        taxInclusive: fixture.taxInclusive,
        now: clock.now(),
        policy: fixture.policy,
      });
      expect(set.ok).toBe(true);
      await runSerializable(unitOfWork, market, async () =>
        ok(await repository.add(market, created)),
      );

      clock.set(after(60));
      const onSale = { unitOfWork, onSaleSpansReader: new PrismaOnSaleSpansReader(service) };
      const inStock = { unitOfWork, stockSpans: new PrismaStockSpansReader(service) };
      const prices = { unitOfWork, series: repository, clock };
      const history = new FacadePriceHistory(
        new PricingFacadeImplementation({
          daysAtPrice: new DaysAtPriceQuery(gate, prices),
          daysAtPriceSystem: new DaysAtPriceSystemQuery(gate, prices),
        } as never),
        new CatalogFacadeImplementation({
          onSaleSpans: new OnSaleSpansQuery(gate, onSale),
          onSaleSpansSystem: new OnSaleSpansSystemQuery(gate, onSale),
        } as never),
        new InventoryFacadeImplementation({
          inStockSpans: new InStockSpansQuery(gate, inStock),
          inStockSpansSystem: new InStockSpansSystemQuery(gate, inStock),
        } as never),
        // The seller's own part is test/db/seller-store-hours.db-spec.ts: here its shop was shut 2 days.
        {
          sellingSpansOf: (_context, sellers) => {
            expect(sellers).toEqual([o.sellerId]);
            const open = [
              { from: after(0), to: after(22) },
              { from: after(24), to: null },
            ];
            return Promise.resolve(ok(new Map([[sellers[0]!, open]])));
          },
        },
      );
      const price = amountOf(fixture, fixture.base);
      const [answer] = await history.daysSoldAtPrice(
        testCallContext(market, kind),
        [{ unit: { ...key, sellerId: o.sellerId as Id<'Seller'> }, price }],
        60,
        after(0),
      );
      // 0 to 10 and 20 to 30 before it ran out, 45 to 60 after it came back, less 22 to 24.
      expect(answer?.days).toBe(33);
      expect(inDays(answer?.during)).toEqual([
        [0, 10],
        [20, 22],
        [24, 30],
        [45, null],
      ]);
    },
  );

  it.each(['catalog.offer_sell_unit_switches', 'inventory.availability_changes'])(
    'keeps %s append-only for the application',
    async (table) => {
      expect(await sqlState(sql, `UPDATE ${table} SET changed_at = now()`)).toBe('42501');
      expect(await sqlState(sql, `DELETE FROM ${table}`)).toBe('42501');
    },
  );
});
