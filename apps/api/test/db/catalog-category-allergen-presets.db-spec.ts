import { ok, Temporal, uuidV7 } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { Client } from 'pg';
import { PrismaCategoryAllergenPresetStore } from '../../src/modules/catalog/infrastructure/prisma-category-allergen-preset.store';
import { PrismaCategoryEditStore } from '../../src/modules/catalog/infrastructure/prisma-category-edit.store';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { ownerTestDatabaseUrl, testDatabaseUrl } from './test-database';

// The category allergen preset store on PostgreSQL, for both Market fixtures (diet and allergen
// DA3 part 5b, migration 20261222040000_catalog_category_allergen_presets): a preset per category
// is replaced as a whole and cleared; the chains of ancestors are read; rows are held under the
// category's own Market; the CHECKs refuse "none" and a malformed code; the app role may change
// only the mark, who and when.

const T0 = Temporal.Instant.from('2026-12-22T10:00:00Z');
const T1 = Temporal.Instant.from('2026-12-22T11:00:00Z');
let sequence = 0;
const uuid7 = (): string =>
  uuidV7(Date.now() + sequence++, crypto.getRandomValues(new Uint8Array(10)));
const ADMIN = uuid7() as Id<'Account'>;

describe.each(TEST_MARKETS)('catalog allergen preset store in market %s (database)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  let db: Persistence;
  let owner: Client;
  let app: Client;
  let edits: PrismaCategoryEditStore;
  let store: PrismaCategoryAllergenPresetStore;

  beforeAll(async () => {
    db = createPersistence();
    owner = new Client({ connectionString: ownerTestDatabaseUrl() });
    await owner.connect();
    app = new Client({ connectionString: testDatabaseUrl() });
    await app.connect();
    edits = new PrismaCategoryEditStore(db.service);
    store = new PrismaCategoryAllergenPresetStore(db.service);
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
        slug: `allergen-${uuid7().slice(-12)}`,
        texts: [
          { locale: 'en', name: `Preset ${id.slice(-6)}`, shortDescription: null, keywords: [] },
        ],
        seo: { title: null, description: null, noindex: false },
        showInMenu: true,
        authorAccountId: ADMIN,
        now: T0,
      }),
    );
    return id;
  }

  it('replaces a preset as a whole, answers what it held, and clears it', async () => {
    const id = await addCategory(market);
    const first = { contains: ['milk', 'soy'], mayContain: ['peanut'] };
    expect(await write(market, () => store.replace(market, id, first, ADMIN, T0))).toEqual({
      contains: [],
      mayContain: [],
    });
    const second = { contains: ['milk'], mayContain: ['soy'] };
    const held = await write(market, () => store.replace(market, id, second, ADMIN, T1));
    expect([...held.contains].sort()).toEqual(['milk', 'soy']);
    expect(held.mayContain).toEqual(['peanut']);
    const rows = await read(market, () => store.rowsOf(market, [id]));
    expect([...rows].sort((a, b) => a.allergenCode.localeCompare(b.allergenCode))).toEqual([
      { categoryId: id, allergenCode: 'milk', mark: 'contains' },
      { categoryId: id, allergenCode: 'soy', mark: 'may-contain' },
    ]);
    await write(market, () =>
      store.replace(market, id, { contains: [], mayContain: [] }, ADMIN, T1),
    );
    expect(await read(market, () => store.rowsOf(market, [id]))).toEqual([]);
    expect(await read(market, () => store.rowsOf(market, []))).toEqual([]);
  });

  it('keeps two overlapping serializable sets from merging into a preset neither chose', async () => {
    const id = await addCategory(market);
    const one = { contains: ['milk'], mayContain: ['soy'] };
    const two = { contains: ['peanut'], mayContain: ['egg'] };
    const set = (preset: typeof one) =>
      db.unitOfWork.run(
        market,
        async () => ok(await store.replace(market, id, preset, ADMIN, T1)),
        { isolation: 'serializable' },
      );
    await Promise.allSettled([set(one), set(two)]);
    const rows = await read(market, () => store.rowsOf(market, [id]));
    const held = {
      contains: rows.filter((row) => row.mark === 'contains').map((row) => row.allergenCode),
      mayContain: rows.filter((row) => row.mark === 'may-contain').map((row) => row.allergenCode),
    };
    expect([one, two]).toContainEqual(held);
  });

  it('reads the chains of ancestors, self first, and nothing across Markets', async () => {
    const root = await addCategory(market);
    const child = await addCategory(market, root);
    const leaf = await addCategory(market, child);
    const found = await read(market, () => store.chainOf(market, leaf));
    expect(found).toMatchObject({ id: leaf, status: 'hidden', chain: [leaf, child, root] });
    const many = await read(market, () =>
      store.chainsOf(market, [leaf, root, uuid7() as Id<'Category'>]),
    );
    expect(many.map((entry) => entry.id)).toEqual([leaf, root]);
    expect(await read(market, () => store.chainOf(market, uuid7() as Id<'Category'>))).toBeNull();
    expect(await read(other, () => store.chainOf(other, leaf))).toBeNull();
  });

  it('holds a preset under the Market of its category only', async () => {
    const id = await addCategory(market);
    await write(market, () =>
      store.replace(market, id, { contains: ['egg'], mayContain: [] }, ADMIN, T0),
    );
    expect(await read(other, () => store.rowsOf(other, [id]))).toEqual([]);
    await write(other, () => store.replace(other, id, { contains: [], mayContain: [] }, ADMIN, T0));
    expect(await read(market, () => store.rowsOf(market, [id]))).toHaveLength(1);
    await expect(
      write(other, () =>
        store.replace(other, id, { contains: ['egg'], mayContain: [] }, ADMIN, T0),
      ),
    ).rejects.toThrow();
  });

  it('refuses "none" and a malformed code in the database', async () => {
    const id = await addCategory(market);
    const insert = (allergen: string, mark: string) =>
      owner.query(
        `INSERT INTO catalog.category_allergen_presets
           (market_id, tenant_id, category_id, allergen_code, mark, created_by, created_at, updated_by, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, now(), $6, now())`,
        [market.marketId, market.tenantId, id, allergen, mark, ADMIN],
      );
    await expect(insert('milk', 'none')).rejects.toThrow(/mark_check/);
    await expect(insert('Milk', 'contains')).rejects.toThrow(/allergen_code_check/);
    await expect(insert('', 'contains')).rejects.toThrow(/allergen_code_check/);
    await insert('milk', 'contains');
    await expect(insert('milk', 'may-contain')).rejects.toThrow(/pkey/);
  });

  it('lets the app role change only the mark and who and when', async () => {
    const id = await addCategory(market);
    await write(market, () =>
      store.replace(market, id, { contains: ['milk'], mayContain: [] }, ADMIN, T0),
    );
    await expect(
      app.query(
        `UPDATE catalog.category_allergen_presets SET allergen_code = 'egg' WHERE category_id = $1`,
        [id],
      ),
    ).rejects.toThrow(/permission denied/);
    await expect(
      app.query(
        `UPDATE catalog.category_allergen_presets SET created_by = updated_by WHERE category_id = $1`,
        [id],
      ),
    ).rejects.toThrow(/permission denied/);
  });
});
