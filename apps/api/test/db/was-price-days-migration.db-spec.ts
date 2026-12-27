import { randomUUID } from 'node:crypto';
import { uuidV7 } from '@mondapac/shared-kernel';
import { Client } from 'pg';
import { applyMigrationsBefore, migrationSql } from './migration-support';
import { migrationDatabaseUrl } from './test-database';

// Migration 20261225189700_was_price_days_on_sale on rows that exist already: a unit keeps
// the days it had stock, from its first stock on and until it ran out, a unit switched off is off since
// its last change, and the way down leaves the present states alone. The spec applies to a
// database of its own every earlier migration, then this one.

const MIGRATION = '20261225189700_was_price_days_on_sale';
let sequence = 0;
const uuid7 = (): string =>
  uuidV7(Date.now() + sequence++, crypto.getRandomValues(new Uint8Array(10)));
const day = (n: number) => `2026-10-${String(n).padStart(2, '0')}T00:00:00Z`;

describe('was-price days migration (database integration)', () => {
  const name = `wasprice_${randomUUID().replaceAll('-', '').slice(0, 12)}`;
  let admin: Client;
  let owner: Client;
  const seller = randomUUID();
  const offer = randomUUID();
  const [off, on] = [uuid7(), uuid7()];
  const [inStock, low, filledLater] = [randomUUID(), randomUUID(), randomUUID()];
  const [ranOut, neverStocked, noItem] = [randomUUID(), randomUUID(), randomUUID()];

  beforeAll(async () => {
    admin = new Client({ connectionString: migrationDatabaseUrl() });
    await admin.connect();
    await admin.query(`CREATE DATABASE "${name}"`);
    await admin.query(`REVOKE ALL ON DATABASE "${name}" FROM PUBLIC`);
    const ownerUrl = new URL(migrationDatabaseUrl());
    ownerUrl.pathname = `/${name}`;
    owner = new Client({ connectionString: ownerUrl.toString() });
    await owner.connect();
    await applyMigrationsBefore(owner, MIGRATION);

    const product = randomUUID();
    await owner.query(
      `INSERT INTO catalog.products (id, market_id, tenant_id, scope, type_code, variant_model,
         family_code, product_code, status, own_brand, last_changed_at, version, created_at)
       VALUES ($1, 'AU', 'default', 'PLATFORM', 'configurable', 'options', 'default', 'WASPRICE1',
         'draft', false, $2, 1, $2)`,
      [product, day(1)],
    );
    await owner.query(
      `INSERT INTO catalog.offers (id, market_id, tenant_id, seller_id, product_id, seller_sku,
         condition_code, description, status, off_sale_type_not_allowed, off_sale_product_retired,
         off_sale_product_not_listed, off_sale_tag_suspended, off_sale_product_paused,
         off_sale_description_claim_text, listed, version, created_at)
       VALUES ($1, 'AU', 'default', $2, $3, 'SKU-1', 'new', '{}', 'draft', false, false, false,
         false, false, false, false, 1, $4)`,
      [offer, seller, product, day(1)],
    );
    for (const [index, [variant, selling]] of [
      [off, false] as const,
      [on, true] as const,
    ].entries()) {
      await owner.query(
        `INSERT INTO catalog.product_variants (id, market_id, tenant_id, product_id, variant_model,
           variant_no, state, created_at)
         VALUES ($1, 'AU', 'default', $2, 'options', $3, 'proposed', $4)`,
        [variant, product, index + 1, day(1)],
      );
      await owner.query(
        `INSERT INTO catalog.offer_sell_units (id, market_id, tenant_id, offer_id, seller_id,
           product_id, variant_id, selling, version, created_at, updated_at)
         VALUES ($1, 'AU', 'default', $2, $3, $4, $5, $6, 3, $7, $8)`,
        [randomUUID(), offer, seller, product, variant, selling, day(1), day(9)],
      );
    }

    await owner.query(
      `INSERT INTO inventory.seller_inventories (id, market_id, tenant_id, seller_id, version, created_at)
       VALUES ($1, 'AU', 'default', $2, 1, $3)`,
      [randomUUID(), seller, day(1)],
    );
    const source = randomUUID();
    await owner.query(
      `INSERT INTO inventory.sources (id, market_id, tenant_id, seller_id, name, is_default, priority, created_at)
       VALUES ($1, 'AU', 'default', $2, 'Main', true, 1, $3)`,
      [source, seller, day(1)],
    );
    // [variant, signal, its version, the stock row's day, the day of the first stock]
    for (const [variant, status, version, created, stocked] of [
      [inStock, 'in-stock', 7, 2, 2],
      [low, 'low', 7, 3, 3],
      [filledLater, 'in-stock', 7, 2, 12],
      [ranOut, 'out', 7, 4, 4],
      [neverStocked, 'out', 1, 5, null],
      [noItem, 'in-stock', 7, null, null],
    ] as const) {
      if (created !== null) {
        const item = randomUUID();
        await owner.query(
          `INSERT INTO inventory.stock_items (id, market_id, tenant_id, offer_id, variant_id,
             source_id, seller_id, on_hand, version, created_at)
           VALUES ($1, 'AU', 'default', $2, $3, $4, $5, $6, 1, $7)`,
          [item, offer, variant, source, seller, status === 'out' ? 0 : 2, day(created)],
        );
        const movement = (delta: number, onHand: number, on: number) =>
          owner.query(
            `INSERT INTO inventory.stock_movements (id, market_id, tenant_id, stock_item_id,
               offer_id, variant_id, delta, resulting_on_hand, reason, actor_kind,
               actor_account_id, correlation_id, occurred_at)
             VALUES ($1, 'AU', 'default', $2, $3, $4, $5, $6, 'seller-set', 'account', $7,
               'corr-0000001', $8)`,
            [randomUUID(), item, offer, variant, delta, onHand, randomUUID(), day(on)],
          );
        if (stocked !== null) await movement(2, 2, stocked);
        if (stocked !== null && status === 'out') await movement(-2, 0, 20);
      }
      await owner.query(
        `INSERT INTO inventory.availability_signals (id, market_id, tenant_id, offer_id, variant_id,
           seller_id, status, only_left, changed_at, version)
         VALUES ($1, 'AU', 'default', $2, $3, $4, $5, $6, $7, $8)`,
        [
          randomUUID(),
          offer,
          variant,
          seller,
          status,
          status === 'low' ? 2 : null,
          day(20),
          version,
        ],
      );
    }
    await owner.query(migrationSql(MIGRATION));
  }, 180_000);
  afterAll(async () => {
    await owner.end();
    await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await admin.end();
  });

  it('starts the switch history of the units that are off now', async () => {
    const { rows } = await owner.query(
      'SELECT variant_id, unit_version, selling, changed_at FROM catalog.offer_sell_unit_switches',
    );
    expect(rows).toEqual([
      { variant_id: off, unit_version: 3, selling: false, changed_at: new Date(day(9)) },
    ]);
  });

  it('counts a unit from its first stock, until it ran out', async () => {
    const { rows } = await owner.query<{ variant_id: string; signal_version: number }>(
      `SELECT variant_id, signal_version, available, changed_at FROM inventory.availability_changes`,
    );
    const row = (variant_id: string, signal_version: number, available: boolean, from: number) => ({
      variant_id,
      signal_version,
      available,
      changed_at: new Date(day(from)),
    });
    const sorted = (list: { variant_id: string; signal_version: number }[]) =>
      list.sort(
        (a, b) => a.variant_id.localeCompare(b.variant_id) || a.signal_version - b.signal_version,
      );
    expect(sorted(rows)).toEqual(
      sorted([
        row(inStock, 7, true, 2),
        row(low, 7, true, 3),
        row(filledLater, 7, true, 12),
        row(ranOut, 6, true, 4),
        row(ranOut, 7, false, 20),
        row(neverStocked, 1, false, 20),
        row(noItem, 7, true, 20),
      ]),
    );
  });

  it('goes down with no trace on the states, which can change again', async () => {
    await owner.query(migrationSql(MIGRATION, 'down.sql'));
    await owner.query(`UPDATE catalog.offer_sell_units SET selling = NOT selling, version = 4`);
    await owner.query(
      `UPDATE inventory.availability_signals SET status = 'out', only_left = NULL, version = 8`,
    );
    const { rows } = await owner.query(
      `SELECT to_regclass('catalog.offer_sell_unit_switches') AS a,
              to_regclass('inventory.availability_changes') AS b`,
    );
    expect(rows).toEqual([{ a: null, b: null }]);
  });
});
