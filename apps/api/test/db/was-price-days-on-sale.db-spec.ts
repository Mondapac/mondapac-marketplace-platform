import { randomUUID } from 'node:crypto';
import { Temporal, uuidV7 } from '@mondapac/shared-kernel';
import type { Id, TimeSpan } from '@mondapac/shared-kernel';
import { Client } from 'pg';
import { sellUnitKey } from '../../src/modules/catalog';
import { PrismaOnSaleSpansReader } from '../../src/modules/catalog/infrastructure/prisma-on-sale-spans.reader';
import { sellUnitKeyOf } from '../../src/modules/inventory';
import { PrismaStockSpansReader } from '../../src/modules/inventory/infrastructure/prisma-stock-spans.reader';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { sqlState } from './sql-state';
import { testDatabaseUrl } from './test-database';

// When a sell unit could be bought, on PostgreSQL for both Market fixtures (migration
// 20261225189700_was_price_days_on_sale): the triggers that write the switch and stock histories as
// the application role, and the two readers behind `onSaleSpans` and `inStockSpans`.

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

  beforeAll(async () => {
    persistence = createPersistence();
    sql = new Client({ connectionString: testDatabaseUrl() });
    await sql.connect();
  });
  afterAll(async () => {
    await sql.end();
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

  describe('catalog: onSaleSpans', () => {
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
      const deleted = await offer(p, [[1, false]], { status: 'deleted', deleted_at: at(2) });
      expect(await spans(deleted, v)).toBeUndefined();
    });
  });

  describe('inventory: inStockSpans', () => {
    async function signal(status: 'in-stock' | 'low' | 'out', day: number) {
      const key = { offerId: uuid7() as Id<'Offer'>, variantId: uuid7() as Id<'Variant'> };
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
    const change = (key: Key, status: string, version: number, day: number) =>
      sql.query(
        `UPDATE inventory.availability_signals
            SET status = $3::text, only_left = CASE WHEN $3::text = 'low' THEN 2 END,
                version = $4, changed_at = $5
          WHERE offer_id = $1 AND variant_id = $2`,
        [key.offerId, key.variantId, status, version, at(day)],
      );
    const spans = async (key: Key, from = 0, target = market) => {
      const reader = new PrismaStockSpansReader(persistence.service);
      const map = await read(target, () => reader.read(target, [key], after(from)));
      return inDays(map.get(sellUnitKeyOf(key)));
    };

    it('takes out the days with no stock, and only those', async () => {
      const key = await signal('in-stock', 2);
      await change(key, 'low', 2, 4);
      await change(key, 'out', 3, 6);
      await change(key, 'out', 4, 7);
      await change(key, 'low', 5, 10);
      await change(key, 'in-stock', 6, 11);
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
      expect(await spans(key)).toEqual([
        [2, 6],
        [10, null],
      ]);
      expect(await spans(key, 5)).toEqual([
        [5, 6],
        [10, null],
      ]);
      expect(await spans(key, 8)).toEqual([[10, null]]);
      expect(await spans(key, 30)).toEqual([[30, null]]);
      expect(await spans(key, 0, other)).toBeUndefined();
    });

    it('answers no span for a unit that never had stock, and nothing for an unknown one', async () => {
      expect(await spans(await signal('out', 1))).toEqual([]);
      const unknown = { offerId: uuid7() as Id<'Offer'>, variantId: uuid7() as Id<'Variant'> };
      expect(await spans(unknown)).toBeUndefined();
    });
  });

  it.each(['catalog.offer_sell_unit_switches', 'inventory.availability_changes'])(
    'keeps %s append-only for the application',
    async (table) => {
      expect(await sqlState(sql, `UPDATE ${table} SET changed_at = now()`)).toBe('42501');
      expect(await sqlState(sql, `DELETE FROM ${table}`)).toBe('42501');
    },
  );
});
