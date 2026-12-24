import { randomUUID } from 'node:crypto';
import { Temporal, uuidV7 } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { Client } from 'pg';
import type {
  BrandMergeRecord,
  BrandMergeRun,
} from '../../src/modules/catalog/application/ports/brand-merge.store';
import { Brand } from '../../src/modules/catalog/domain/brand';
import { PrismaBrandAssigner } from '../../src/modules/catalog/infrastructure/prisma-brand.assigner';
import { PrismaBrandMergeStore } from '../../src/modules/catalog/infrastructure/prisma-brand-merge.store';
import { PrismaBrandReader } from '../../src/modules/catalog/infrastructure/prisma-brand.reader';
import { PrismaBrandRepository } from '../../src/modules/catalog/infrastructure/prisma-brand.repository';
import { StaleAggregateError } from '../../src/platform/unit-of-work/errors';
import { TEST_MARKETS } from '../support/test-config';
import {
  createPersistence,
  marketOf,
  otherMarketOf,
  type Persistence,
} from './persistence-support';
import { sqlState } from './sql-state';
import { ownerTestDatabaseUrl } from './test-database';

// Brands upgrade PR 2.1 on PostgreSQL, for both Market fixtures: a merge run records each product
// it moves with its brand text key; Undo moves back only the products that still point at the
// target with that key (a product published again since stays and is counted as kept) and clears
// the brand of the products a proposal merge linked; one open merge per source; the version checks;
// the held notices that are due; the purge of moves once Undo ended; the other Market untouched.
// Other files write products and brands too, so each case uses its own words and rows.

const T0 = Temporal.Instant.from('2026-12-24T00:00:00Z');
let sequence = 0;
const uuid7 = (): string =>
  uuidV7(Date.now() + sequence++, crypto.getRandomValues(new Uint8Array(10)));
const tag = (): string =>
  randomUUID()
    .replaceAll('-', '')
    .slice(0, 10)
    .replace(/[0-9]/g, (digit) => 'abcdefghij'[Number(digit)]!);

describe.each(TEST_MARKETS)('brand merge records in market %s (database integration)', (code) => {
  const market = marketOf(code);
  const other = marketOf(otherMarketOf(code));
  let persistence: Persistence;
  let repository: PrismaBrandRepository;
  let merges: PrismaBrandMergeStore;
  let assigner: PrismaBrandAssigner;
  let owner: Client;

  beforeAll(async () => {
    persistence = createPersistence();
    repository = new PrismaBrandRepository(persistence.service, {
      next: <K extends string>() => uuid7() as Id<K>,
    });
    merges = new PrismaBrandMergeStore(persistence.service);
    assigner = new PrismaBrandAssigner(persistence.service);
    owner = new Client({ connectionString: ownerTestDatabaseUrl() });
    await owner.connect();
  });
  afterAll(async () => {
    await owner.end();
    await persistence.close();
  });

  const inUnitOf =
    (target: typeof market) =>
    <T>(work: () => Promise<T>): Promise<T> =>
      persistence.unitOfWork
        .run(target, async () => ({ ok: true as const, value: await work() }))
        .then((result) => {
          if (!result.ok) throw new Error('unit failed');
          return result.value;
        });
  const inUnit = inUnitOf(market);

  async function addBrand(name: string, status: 'active' | 'draft' = 'active'): Promise<Brand> {
    const created = Brand.create({
      id: uuid7() as Id<'Brand'>,
      content: {
        name,
        summary: null,
        originCountry: null,
        logoImageId: null,
        logoAlt: null,
        headerImageId: null,
      },
      slug: `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${status}`,
      origin:
        status === 'active'
          ? { kind: 'admin', accountId: uuid7() as Id<'Account'> }
          : { kind: 'seller', sellerId: uuid7() as Id<'Seller'> },
      summaryLocale: 'en',
      now: T0,
    });
    if (!created.ok) throw new Error(created.error.code);
    expect(await inUnit(() => repository.add(market, created.value))).toBeNull();
    return created.value;
  }

  const row = async (table: string, values: Record<string, unknown>): Promise<void> => {
    const columns = Object.keys(values);
    await owner.query(
      `INSERT INTO catalog.${table} (${columns.join(', ')}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(', ')})`,
      Object.values(values),
    );
  };

  /**
   * A product of `target` published with this `brand` text, its text stored by the publish's
   * brand assigner (as a real publish does), owned by `seller` (null: a platform product).
   */
  async function publishedProduct(
    target: typeof market,
    brandText: string,
    seller: string | null = null,
    status: 'published' | 'withdrawn' = 'published',
  ): Promise<string> {
    const productId = uuid7();
    const scope = { market_id: target.marketId, tenant_id: target.tenantId };
    await row('products', {
      id: productId,
      ...scope,
      scope: seller === null ? 'PLATFORM' : 'SELLER',
      owner_seller_id: seller,
      created_by_seller_id: seller,
      type_code: 'configurable',
      variant_model: 'options',
      family_code: 'default',
      product_code: `X${randomUUID().replaceAll('-', '').slice(0, 12).toUpperCase()}`,
      status: 'draft',
      own_brand: false,
      last_changed_at: T0.toString(),
      version: 1,
      created_at: T0.toString(),
    });
    const familyId = uuid7();
    const familyRevisionId = uuid7();
    const revisionId = uuid7();
    await row('attribute_families', {
      id: familyId,
      ...scope,
      code: `f-${familyId.slice(-10)}`,
      status: 'active',
      created_by_kind: 'seed',
      version: 1,
      created_at: T0.toString(),
    });
    await row('attribute_family_revisions', {
      id: familyRevisionId,
      ...scope,
      family_id: familyId,
      revision_no: 1,
      groups: '[]',
      author_kind: 'seed',
      created_at: T0.toString(),
    });
    await row('product_revisions', {
      id: revisionId,
      ...scope,
      product_id: productId,
      revision_no: 1,
      revision_kind: 'submission',
      type_code: 'simple',
      base_revision_id: null,
      reverted_from_revision_id: null,
      family_revision_id: familyRevisionId,
      definition_revision_ids: [],
      tax_category_code: 'standard',
      attribute_values: JSON.stringify({ brand: brandText }),
      field_provenance: null,
      sensitive: false,
      sensitive_reasons: [],
      content_schema_version: 1,
      content_hash: `sha256:${'1'.repeat(64)}`,
      author_kind: 'admin',
      author_account_id: uuid7(),
      acting_admin_account_id: null,
      submitted_at: T0.toString(),
    });
    await owner.query(
      `UPDATE catalog.products SET status = 'published', published_revision_id = $3
         WHERE market_id = $1 AND id = $2`,
      [target.marketId, productId, revisionId],
    );
    await inUnitOf(target)(() =>
      assigner.assignFromPublished(target, productId as Id<'Product'>, brandText),
    );
    if (status === 'withdrawn') {
      await owner.query(
        `UPDATE catalog.products SET status = 'withdrawn', withdrawn_at = now()
           WHERE market_id = $1 AND id = $2`,
        [target.marketId, productId],
      );
    }
    return productId;
  }

  const productRow = async (target: typeof market, id: string) =>
    (
      await owner.query<{
        brand_id: string | null;
        brand_text: string | null;
        brand_text_key: string | null;
      }>(
        'SELECT brand_id, brand_text, brand_text_key FROM catalog.products WHERE market_id = $1 AND id = $2',
        [target.marketId, id],
      )
    ).rows[0]!;

  const ACCOUNT = uuid7() as Id<'Account'>;

  function mergeRecord(
    source: Brand,
    target: Brand,
    over: Partial<BrandMergeRecord> = {},
  ): BrandMergeRecord {
    return {
      id: uuid7() as Id<'BrandMerge'>,
      sourceBrandId: source.state.id,
      targetBrandId: target.state.id,
      sourcePriorStatus: 'active',
      proposal: false,
      sourceAliases: [],
      nameAlias: null,
      resolvedCandidates: [],
      mergedBy: ACCOUNT,
      mergedAt: T0,
      openRuns: 1,
      undoneAt: null,
      undoneBy: null,
      version: 1,
      ...over,
    };
  }

  function runRecord(mergeId: Id<'BrandMerge'>, over: Partial<BrandMergeRun> = {}): BrandMergeRun {
    return {
      id: uuid7() as Id<'BrandMergeRun'>,
      mergeId,
      mergedBy: ACCOUNT,
      mergedAt: T0,
      undoUntil: T0.add({ hours: 720 }),
      productsMoved: 0,
      productsLinked: 0,
      noticeState: 'none',
      noticeDueAt: null,
      undoneAt: null,
      undoneBy: null,
      productsBack: null,
      productsKept: null,
      version: 1,
      ...over,
    };
  }

  async function started(over: Partial<BrandMergeRun> = {}) {
    const word = tag();
    const source = await addBrand(`Src ${word}`);
    const target = await addBrand(`Dst ${word}`);
    const merge = mergeRecord(source, target);
    const run = runRecord(merge.id, over);
    await inUnit(async () => {
      await merges.addMerge(market, merge);
      await merges.addRun(market, run);
    });
    return { word, source, target, merge, run };
  }

  it('moves products with their keys and brings back only those still as the merge left them', async () => {
    const { word, source, target, merge, run } = await started();
    const kept = await publishedProduct(market, `Src ${word}`);
    const back = await publishedProduct(market, `Src ${word}`);
    const elsewhere = await publishedProduct(other, `Src ${word}`);
    // A linked product: it had no brand, a proposal merge linked it.
    const linked = await publishedProduct(market, `Loose ${word}`);
    expect((await productRow(market, back)).brand_id).toBe(source.state.id);

    const moved = await inUnit(() =>
      merges.moveProducts(market, { runId: run.id, from: source.state.id, to: target.state.id }),
    );
    expect(moved).toBe(2);
    await owner.query(
      'UPDATE catalog.products SET brand_id = $3 WHERE market_id = $1 AND id = $2',
      [market.marketId, linked, target.state.id],
    );
    await inUnit(() => merges.recordLinked(market, run.id, [linked]));
    expect((await productRow(market, back)).brand_id).toBe(target.state.id);
    expect((await productRow(other, elsewhere)).brand_id).toBe(source.state.id);

    // Published again since with the target's own name: a new key, so it stays.
    await inUnit(() => assigner.assignFromPublished(market, kept as Id<'Product'>, `Dst ${word}`));
    expect(
      await inUnit(() => merges.returnable(market, { runId: run.id, target: target.state.id })),
    ).toEqual({ back: 2, total: 3 });

    const result = await inUnit(() =>
      merges.returnProducts(market, {
        runId: run.id,
        source: merge.sourceBrandId,
        target: merge.targetBrandId,
      }),
    );
    expect(result).toEqual({ back: 2, kept: 1 });
    expect((await productRow(market, back)).brand_id).toBe(source.state.id);
    expect((await productRow(market, kept)).brand_id).toBe(target.state.id);
    expect((await productRow(market, linked)).brand_id).toBeNull();
    expect((await productRow(other, elsewhere)).brand_id).toBe(source.state.id);
    const left = await owner.query(
      'SELECT count(*)::int AS n FROM catalog.brand_merge_moves WHERE market_id = $1 AND run_id = $2',
      [market.marketId, run.id],
    );
    expect(left.rows[0]).toEqual({ n: 0 });
  });

  it('allows one open merge per source and checks versions', async () => {
    const { source, target, merge, run } = await started();
    expect(
      await sqlState(
        owner,
        `INSERT INTO catalog.brand_merges (id, source_brand_id, target_brand_id, source_prior_status,
           proposal, source_aliases, resolved_candidates, merged_by, merged_at, open_runs, version)
         VALUES ($1, $2, $3, 'active', false, '{}', '{}', $4, now(), 1, 1)`,
        [uuid7(), source.state.id, target.state.id, ACCOUNT],
      ),
    ).toBe('23505');
    await expect(
      inUnit(() => merges.saveMerge(market, { ...merge, openRuns: 0, version: 2 }, 7)),
    ).rejects.toBeInstanceOf(StaleAggregateError);
    await expect(
      inUnit(() => merges.saveRun(market, { ...run, version: 2 }, 7)),
    ).rejects.toBeInstanceOf(StaleAggregateError);
    // Undone with no open run left: a new merge of the same source may start.
    await inUnit(() =>
      merges.saveMerge(
        market,
        { ...merge, openRuns: 0, undoneAt: T0.add({ minutes: 1 }), undoneBy: ACCOUNT, version: 2 },
        1,
      ),
    );
    expect(await inUnit(() => merges.openMergeOf(market, source.state.id))).toBeNull();
    const next = mergeRecord(source, target);
    await inUnit(() => merges.addMerge(market, next));
    expect((await inUnit(() => merges.openMergeOf(market, source.state.id)))?.id).toBe(next.id);
    const listed = await inUnit(() => merges.ofBrand(market, target.state.id, 5));
    expect(listed.map((m) => m.id)).toEqual(expect.arrayContaining([next.id, merge.id]));
  });

  it('refuses a bad record (CHECK): itself, a prior status, a notice without its time', async () => {
    const { source, merge } = await started();
    expect(
      await sqlState(
        owner,
        `INSERT INTO catalog.brand_merges (id, source_brand_id, target_brand_id, source_prior_status,
           proposal, source_aliases, resolved_candidates, merged_by, merged_at, open_runs, version)
         VALUES ($1, $2, $2, 'active', false, '{}', '{}', $3, now(), 1, 1)`,
        [uuid7(), source.state.id, ACCOUNT],
      ),
    ).toBe('23514');
    expect(
      await sqlState(
        owner,
        `INSERT INTO catalog.brand_merge_runs (id, market_id, tenant_id, merge_id, merged_by, merged_at,
           undo_until, products_moved, products_linked, notice_state, version)
         VALUES ($1, $2, $3, $4, $5, now(), now() + interval '30 days', 0, 0, 'pending', 1)`,
        [uuid7(), other.marketId, other.tenantId, merge.id, ACCOUNT],
      ),
    ).toBe('23514');
  });

  it('records the merge of a brand that was archived before it', async () => {
    const word = tag();
    const merge = mergeRecord(await addBrand(`Src ${word}`), await addBrand(`Dst ${word}`), {
      sourcePriorStatus: 'archived',
    });
    await inUnit(() => merges.addMerge(market, merge));
    expect(await inUnit(() => merges.openMergeOf(market, merge.sourceBrandId))).toMatchObject({
      id: merge.id,
      sourcePriorStatus: 'archived',
    });
    expect(
      await sqlState(
        owner,
        `UPDATE catalog.brand_merges SET source_prior_status = 'closed' WHERE id = $1`,
        [merge.id],
      ),
    ).toBe('23514');
  });

  it('counts the texts of published products: linked, without a brand, and unlinked names', async () => {
    const word = tag();
    const loose = `Loose ${word}`;
    const brand = await addBrand(`Src ${word}`);
    await publishedProduct(market, `Src ${word}`);
    await publishedProduct(market, `SRC ${word}`);
    await publishedProduct(market, `Src ${word}`, null, 'withdrawn');
    await publishedProduct(other, `Src ${word}`);
    await publishedProduct(market, loose);
    await publishedProduct(market, `Loose-${word}`);
    await publishedProduct(other, loose);
    await publishedProduct(market, loose, null, 'withdrawn');
    const reader = new PrismaBrandReader(persistence.service);
    const byText = <T extends { text: string }>(rows: readonly T[]) =>
      [...rows].sort((a, b) => (a.text < b.text ? -1 : 1));

    expect(byText(await inUnit(() => reader.linkedTexts(market, brand.state.id)))).toEqual([
      { text: `SRC ${word}`, count: 1 },
      { text: `Src ${word}`, count: 1 },
    ]);
    // Withdrawn products count here: an approval or a merge links them too.
    expect(byText(await inUnit(() => repository.unbrandedTexts(market, [loose])))).toEqual([
      { text: loose, count: 2 },
      { text: `Loose-${word}`, count: 1 },
    ]);
    const nameKey = `loose${word}`;
    expect(byText(await inUnit(() => reader.openUnlinkedTexts(market, [nameKey])))).toEqual([
      { nameKey, text: loose, count: 1 },
      { nameKey, text: `Loose-${word}`, count: 1 },
    ]);
    expect(await inUnit(() => reader.openUnlinkedTexts(market, []))).toEqual([]);
    expect(await inUnit(() => repository.unbrandedTexts(market, []))).toEqual([]);
  });

  it('hands out due notices once, and purges moves after the Undo ended', async () => {
    const { word, source, target, run } = await started({
      noticeState: 'pending',
      noticeDueAt: T0.add({ minutes: 15 }),
    });
    await publishedProduct(market, `Src ${word}`);
    await inUnit(() =>
      merges.moveProducts(market, { runId: run.id, from: source.state.id, to: target.state.id }),
    );
    const early = await inUnit(() => merges.dueNotices(market, T0.add({ minutes: 14 }), 100));
    expect(early.some((notice) => notice.runId === run.id)).toBe(false);
    const due = await inUnit(() => merges.dueNotices(market, T0.add({ minutes: 15 }), 100));
    expect(due.find((notice) => notice.runId === run.id)).toEqual({
      runId: run.id,
      runVersion: 1,
      sourceBrandId: source.state.id,
    });
    expect(await inUnit(() => merges.markNoticeSent(market, run.id, 1))).toBe(true);
    expect(await inUnit(() => merges.markNoticeSent(market, run.id, 1))).toBe(false);
    // The other Market never sees this Market's run.
    expect(
      (await inUnitOf(other)(() => merges.dueNotices(other, T0.add({ hours: 24 }), 100))).some(
        (notice) => notice.runId === run.id,
      ),
    ).toBe(false);

    const movesOf = async () =>
      (
        await owner.query<{ n: number }>(
          'SELECT count(*)::int AS n FROM catalog.brand_merge_moves WHERE market_id = $1 AND run_id = $2',
          [market.marketId, run.id],
        )
      ).rows[0];
    expect(await movesOf()).toEqual({ n: 1 });
    await inUnit(() => merges.purgeMoves(market, T0.add({ hours: 719 }), 1000));
    expect(await movesOf()).toEqual({ n: 1 });
    await inUnit(() => merges.purgeMoves(market, T0.add({ hours: 721 }), 1000));
    expect(await movesOf()).toEqual({ n: 0 });
  });

  it('hands spellings back and reopens the Duplicates rows the merge resolved', async () => {
    const { word, source, target } = await started();
    const spelling = `Sp ${word}`;
    await inUnit(() =>
      repository.addAliases(market, target.state.id, [spelling, `Keep ${word}`], T0),
    );
    expect(
      await inUnit(() =>
        merges.returnAliases(market, {
          from: target.state.id,
          to: source.state.id,
          aliases: [spelling, `Gone ${word}`],
        }),
      ),
    ).toBe(1);
    expect(await inUnit(() => repository.aliasesOf(market, source.state.id))).toEqual([spelling]);
    await row('brand_merge_candidates', {
      id: uuid7(),
      group_key: `g${word}`,
      brand_id: source.state.id,
      status: 'resolved',
      resolution: 'merged',
      detected_at: T0.toString(),
      resolved_at: T0.toString(),
      resolved_by: ACCOUNT,
    });
    expect(await inUnit(() => merges.reopenCandidates(market, [source.state.id]))).toBe(1);
    expect(await inUnit(() => merges.openCandidates(market, [source.state.id]))).toEqual([
      source.state.id,
    ]);
    expect(await inUnit(() => merges.openGroupOf(market, source.state.id))).toEqual([
      source.state.id,
    ]);
    const stats = await inUnit(() => merges.productStats(market, [source.state.id]));
    expect(stats.byBrand.get(source.state.id)).toEqual({ products: 0, sellers: 0 });
  });
});
