import { ok, Temporal, uuidV7 } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { Client } from 'pg';
import { PrismaCategoryAgeRuleStore } from '../../src/modules/catalog/infrastructure/prisma-category-age-rule.store';
import { PrismaCategoryEditStore } from '../../src/modules/catalog/infrastructure/prisma-category-edit.store';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { ownerTestDatabaseUrl, testDatabaseUrl } from './test-database';

// The category age rule store on PostgreSQL, for both Market fixtures (core group phase 4,
// migration 20261210120000_catalog_category_age_rules): a rule per category and place (whole
// Market or region) is created, replaced and removed; the chain of ancestors is read; a rule is
// held under the category's own Market; the CHECKs refuse an unlisted age and a malformed region;
// the app role may change only the age, who and when.

const T0 = Temporal.Instant.from('2026-12-10T10:00:00Z');
const T1 = Temporal.Instant.from('2026-12-10T11:00:00Z');
let sequence = 0;
const uuid7 = (): string =>
  uuidV7(Date.now() + sequence++, crypto.getRandomValues(new Uint8Array(10)));
const ADMIN = uuid7() as Id<'Account'>;

describe.each(TEST_MARKETS)('catalog category age rule store in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  let db: Persistence;
  let owner: Client;
  let app: Client;
  let edits: PrismaCategoryEditStore;
  let store: PrismaCategoryAgeRuleStore;

  beforeAll(async () => {
    db = createPersistence();
    owner = new Client({ connectionString: ownerTestDatabaseUrl() });
    await owner.connect();
    app = new Client({ connectionString: testDatabaseUrl() });
    await app.connect();
    edits = new PrismaCategoryEditStore(db.service);
    store = new PrismaCategoryAgeRuleStore(db.service);
  });
  afterAll(async () => {
    await app.end();
    await owner.end();
    await db.close();
  });

  const write = async <T>(target: typeof market, work: () => Promise<T>) => {
    const result = await db.unitOfWork.run(target, async () => ok(await work()));
    if (!result.ok) throw new Error('unit failed');
    return result.value;
  };
  const read = async <T>(target: typeof market, work: () => Promise<T>) => {
    const result = await db.unitOfWork.run(target, async () => ok(await work()), {
      readOnly: true,
    });
    if (!result.ok) throw new Error('unit failed');
    return result.value;
  };

  async function addCategory(
    target: typeof market,
    parentId: Id<'Category'> | null = null,
  ): Promise<Id<'Category'>> {
    const id = uuid7() as Id<'Category'>;
    await write(target, () =>
      edits.insert(target, {
        id,
        revisionId: uuid7() as Id<'CategoryRevision'>,
        parentId,
        slug: `age-${uuid7().slice(-12)}`,
        texts: [
          { locale: 'en', name: `Age ${id.slice(-6)}`, shortDescription: null, keywords: [] },
        ],
        seo: { title: null, description: null, noindex: false },
        showInMenu: true,
        authorAccountId: ADMIN,
        now: T0,
      }),
    );
    return id;
  }

  it('creates, replaces and removes a rule per place', async () => {
    const id = await addCategory(market);
    const rule = { categoryId: id, regionCode: null, minimumAge: 18 as const };
    expect(await write(market, () => store.set(market, rule, ADMIN, T0))).toBeNull();
    expect(
      await write(market, () => store.set(market, { ...rule, regionCode: 'QLD' }, ADMIN, T0)),
    ).toBeNull();
    // Replacing returns the age it held.
    expect(
      await write(market, () => store.set(market, { ...rule, minimumAge: 21 }, ADMIN, T1)),
    ).toBe(18);
    const rules = await read(market, () => store.rulesOf(market, [id]));
    expect(
      [...rules].sort((a, b) => (a.regionCode ?? '').localeCompare(b.regionCode ?? '')),
    ).toEqual([
      { categoryId: id, regionCode: null, minimumAge: 21 },
      { categoryId: id, regionCode: 'QLD', minimumAge: 18 },
    ]);
    expect(await write(market, () => store.remove(market, id, 'QLD'))).toBe(18);
    expect(await write(market, () => store.remove(market, id, 'QLD'))).toBeNull();
    expect(await read(market, () => store.rulesOf(market, [id]))).toHaveLength(1);
    expect(await read(market, () => store.rulesOf(market, []))).toEqual([]);
  });

  it('reads the chain of ancestors, self first, and nothing across Markets', async () => {
    const root = await addCategory(market);
    const child = await addCategory(market, root);
    const leaf = await addCategory(market, child);
    const found = await read(market, () => store.chainOf(market, leaf));
    expect(found).toMatchObject({ id: leaf, status: 'hidden', chain: [leaf, child, root] });
    expect(await read(market, () => store.chainOf(market, uuid7() as Id<'Category'>))).toBeNull();
    expect(await read(other, () => store.chainOf(other, leaf))).toBeNull();
  });

  it('holds a rule under the Market of its category only', async () => {
    const id = await addCategory(market);
    await write(market, () =>
      store.set(market, { categoryId: id, regionCode: null, minimumAge: 16 }, ADMIN, T0),
    );
    expect(await read(other, () => store.rulesOf(other, [id]))).toEqual([]);
    expect(await write(other, () => store.remove(other, id, null))).toBeNull();
    expect(await read(market, () => store.rulesOf(market, [id]))).toHaveLength(1);
    await expect(
      write(other, () =>
        store.set(other, { categoryId: id, regionCode: null, minimumAge: 16 }, ADMIN, T0),
      ),
    ).rejects.toThrow();
  });

  it('refuses an unlisted age and a malformed region in the database', async () => {
    const id = await addCategory(market);
    const insert = (region: string, age: number) =>
      owner.query(
        `INSERT INTO catalog.category_age_rules
           (market_id, tenant_id, category_id, region_code, minimum_age, created_by, created_at, updated_by, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, now(), $6, now())`,
        [market.marketId, market.tenantId, id, region, age, ADMIN],
      );
    await expect(insert('', 17)).rejects.toThrow(/minimum_age_check/);
    await expect(insert('qld', 18)).rejects.toThrow(/region_code_check/);
    await expect(insert('QLDX', 18)).rejects.toThrow(/region_code_check/);
    await insert('QLD', 18);
    await expect(insert('QLD', 21)).rejects.toThrow(/pkey/);
  });

  it('lets the app role change only the age and who and when', async () => {
    const id = await addCategory(market);
    await write(market, () =>
      store.set(market, { categoryId: id, regionCode: 'NSW', minimumAge: 18 }, ADMIN, T0),
    );
    await expect(
      app.query(
        `UPDATE catalog.category_age_rules SET region_code = 'VIC' WHERE category_id = $1`,
        [id],
      ),
    ).rejects.toThrow(/permission denied/);
    await expect(
      app.query(
        `UPDATE catalog.category_age_rules SET created_by = updated_by WHERE category_id = $1`,
        [id],
      ),
    ).rejects.toThrow(/permission denied/);
  });
});
