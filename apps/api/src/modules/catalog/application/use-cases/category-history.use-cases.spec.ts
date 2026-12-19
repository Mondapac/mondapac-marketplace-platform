import type { CallContext, Id, MarketContext, Result } from '@mondapac/shared-kernel';
import { Temporal } from '@mondapac/shared-kernel';
import {
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import type { AuthorisationCheck } from '../../../../platform/authz';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../../test/support/test-config';
import type { ChangeActorSource } from '../../../../platform/audit/change-trail';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { CATALOG_CATEGORY_TREE_VIEW } from '../../contracts/permissions';
import { ConfigCatalogMarketPolicy } from '../../infrastructure/config-catalog-market-policy';
import type { CatalogMarketPolicy } from '../ports/catalog-market-policy';
import type {
  CategoryHistoryFacts,
  CategoryHistoryReader,
  CategoryHistoryRevisionRecord,
  CategoryLabelRecord,
} from '../ports/category-history.reader';
import { CategoryChangeExport } from './category-change-export.use-case';
import { CategoryChangeList } from './category-change-list.use-case';
import { CategoryRevisionList } from './category-revision-list.use-case';

// The revision history reads of one category in memory, on both Market fixtures: the access rule,
// what changed derived from the revision before (parent, names, keywords, visibility, slug,
// reason), the summary and the "Bulk change" label, keyset paging with no cap, the Changes view
// filters, the export and the Market boundary.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const ID = (n: number) => `01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
const ADMIN_ACCOUNT = ID(0xad) as Id<'Account'>;
const CATEGORY = ID(1) as Id<'Category'>;
const FRESH = ID(2) as Id<'Category'>;
const PANTRY = ID(3) as Id<'Category'>;

class MemoryCategoryHistoryReader implements CategoryHistoryReader {
  readonly facts_ = new Map<string, CategoryHistoryFacts>();
  readonly revisions_ = new Map<string, CategoryHistoryRevisionRecord[]>();
  readonly labels_ = new Map<string, CategoryLabelRecord>();
  reads = 0;
  key = (market: MarketContext, id: string) => `${market.marketId}:${id}`;

  facts(market: MarketContext, id: Id<'Category'>): Promise<CategoryHistoryFacts | null> {
    return Promise.resolve(this.facts_.get(this.key(market, id)) ?? null);
  }
  revisionsBelow(
    market: MarketContext,
    id: Id<'Category'>,
    below: number | null,
    limit: number,
  ): Promise<readonly CategoryHistoryRevisionRecord[]> {
    this.reads += 1;
    const all = this.revisions_.get(this.key(market, id)) ?? [];
    return Promise.resolve(
      [...all]
        .sort((a, b) => b.revisionNo - a.revisionNo)
        .filter((revision) => below === null || revision.revisionNo < below)
        .slice(0, limit),
    );
  }
  labelsOf(
    market: MarketContext,
    ids: readonly Id<'Category'>[],
  ): Promise<ReadonlyMap<string, CategoryLabelRecord>> {
    const found = new Map<string, CategoryLabelRecord>();
    for (const id of ids) {
      const label = this.labels_.get(this.key(market, id));
      if (label !== undefined) found.set(id, label);
    }
    return Promise.resolve(found);
  }
}

const at = (day: number) =>
  Temporal.Instant.from(`2026-11-${String(day).padStart(2, '0')}T08:00:00Z`);

function revision(
  no: number,
  kind: string,
  over: Partial<CategoryHistoryRevisionRecord> = {},
): CategoryHistoryRevisionRecord {
  return {
    revisionNo: no,
    changeKind: kind,
    authorKind: no === 1 ? 'seed' : 'admin',
    authorAccountId: no === 1 ? null : ADMIN_ACCOUNT,
    parentId: FRESH,
    reason: null,
    texts: [{ locale: 'en', name: 'Dairy', shortDescription: null, keywords: [] }],
    createdAt: at(no),
    ...over,
  };
}

describe.each(['AU', 'ZZ'] as const)('category revision history in market %s', (code) => {
  const market: MarketContext = testMarketContext(code, 'default');
  const other: MarketContext = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');
  const context = (population: 'admin' | 'seller' = 'admin'): CallContext =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId: ID(0xa1) as never,
        sessionId: ID(0xa2) as never,
        sellerId: population === 'seller' ? (ID(0xa3) as never) : null,
      }),
    );

  let reader: MemoryCategoryHistoryReader;
  let namingFails: boolean;
  const actors: ChangeActorSource = {
    labelsOf: (_context, ids) => {
      if (namingFails) return Promise.reject(new Error('identity down'));
      return Promise.resolve(
        new Map(ids.map((id) => [id, { kind: 'member' as const, displayName: 'Sara K.' }])),
      );
    },
  };
  const policy: CatalogMarketPolicy = new ConfigCatalogMarketPolicy(markets);
  const check: AuthorisationCheck = { check: () => Promise.resolve({ allowed: true }) };
  const unitOfWork = {
    run: <T, E>(_m: MarketContext, work: () => Promise<Result<T, E>>) => work(),
  } as unknown as UnitOfWork;
  const gate = () => createUseCaseGate(markets, check);
  const deps = () => ({ unitOfWork, categoryHistoryReader: reader, actors, policy });
  const revisions = () => new CategoryRevisionList(gate(), deps());
  const changes = () => new CategoryChangeList(gate(), deps());
  const exporter = () =>
    new CategoryChangeExport(gate(), {
      ...deps(),
      sheetWriter: {
        xlsx: async function* () {
          await Promise.resolve();
          yield new Uint8Array([1]);
        },
      },
      clock: { now: () => Temporal.Instant.from('2026-12-19T01:00:00Z') },
    });

  beforeEach(() => {
    reader = new MemoryCategoryHistoryReader();
    namingFails = false;
    const key = (id: string) => reader.key(market, id);
    const defaultLocale = markets.get(market.marketId).defaultLocale;
    reader.labels_.set(key(FRESH), {
      slug: 'fresh-food',
      names: [{ locale: defaultLocale, name: 'Fresh food' }],
    });
    reader.labels_.set(key(PANTRY), {
      slug: 'pantry',
      names: [{ locale: defaultLocale, name: 'Pantry' }],
    });
    reader.facts_.set(key(CATEGORY), {
      slug: 'dairy-and-eggs',
      status: 'active',
      mergedIntoId: null,
      retiredSlugs: [{ slug: 'dairy', retiredAt: at(5) }],
    });
    // 1 created under Fresh food, 2 shown, 3 renamed with keywords, 4 moved to Pantry with a
    // reason, 5 slug changed, 6 SEO only, 7 hidden, 8 25 keywords added (bulk).
    const renamed = {
      texts: [
        { locale: 'en', name: 'Dairy and eggs', shortDescription: 'Milk', keywords: ['milk'] },
      ],
    };
    reader.revisions_.set(key(CATEGORY), [
      revision(1, 'created'),
      revision(2, 'shown'),
      revision(3, 'details-changed', renamed),
      revision(4, 'moved', { ...renamed, parentId: PANTRY, reason: 'Long-life products move' }),
      revision(5, 'slug-changed', { ...renamed, parentId: PANTRY }),
      revision(6, 'details-changed', { ...renamed, parentId: PANTRY }),
      revision(7, 'hidden', { ...renamed, parentId: PANTRY }),
      revision(8, 'details-changed', {
        parentId: PANTRY,
        texts: [
          {
            locale: 'en',
            name: 'Dairy and eggs',
            shortDescription: 'Milk',
            keywords: ['milk', ...Array.from({ length: 25 }, (_, i) => `k${i}`)],
          },
        ],
      }),
    ]);
    reader.facts_.set(reader.key(other, ID(90)), {
      slug: 'canary',
      status: 'active',
      mergedIntoId: null,
      retiredSlugs: [],
    });
    reader.revisions_.set(reader.key(other, ID(90)), [revision(1, 'created')]);
  });

  it('declares the tree view key on the three reads and names them', () => {
    for (const [type, name] of [
      [CategoryRevisionList, 'catalog.category-revision-list'],
      [CategoryChangeList, 'catalog.category-change-list'],
      [CategoryChangeExport, 'catalog.category-change-export'],
    ] as const) {
      expect(type.access.name).toBe(name);
      expect(type.access.rule).toEqual({
        kind: 'permissions',
        allOf: [CATALOG_CATEGORY_TREE_VIEW.key],
      });
    }
  });

  it('refuses a seller session and an unknown or other-Market category', async () => {
    expect(await revisions().execute(context('seller'), { categoryId: CATEGORY })).toEqual({
      ok: false,
      error: { code: 'access.denied' },
    });
    expect(await revisions().execute(context(), { categoryId: 'nope' })).toEqual({
      ok: false,
      error: { code: 'category.not-found' },
    });
    expect(await changes().execute(context(), { categoryId: ID(90) })).toEqual({
      ok: false,
      error: { code: 'category.not-found' },
    });
  });

  it('lists the revisions newest first with a summary, the author name and the bulk label', async () => {
    const answer = await revisions().execute(context(), { categoryId: CATEGORY });
    if (!answer.ok) throw new Error(JSON.stringify(answer.error));
    expect(answer.value.next).toBeNull();
    expect(answer.value.items.map((item) => item.no)).toEqual([8, 7, 6, 5, 4, 3, 2, 1]);
    const [eight, seven, , , four, three, , one] = answer.value.items;
    expect(eight).toMatchObject({ bulk: true, summary: [{ group: 'added', count: 25 }] });
    expect(seven).toMatchObject({
      bulk: false,
      by: { kind: 'member', displayName: 'Sara K.' },
      summary: [{ group: 'settings', count: 1 }],
    });
    expect(four?.summary).toEqual([{ group: 'settings', count: 2 }]);
    expect(three?.summary).toEqual([
      { group: 'added', count: 1 },
      { group: 'translations', count: 2 },
    ]);
    expect(one).toMatchObject({
      created: true,
      source: 'seed',
      by: { kind: 'system', displayName: null },
    });
  });

  it('pages by revision number with no cap and keeps only bulk changes when asked', async () => {
    const first = await revisions().execute(context(), { categoryId: CATEGORY, limit: '3' });
    if (!first.ok) throw new Error('first');
    expect(first.value.items.map((item) => item.no)).toEqual([8, 7, 6]);
    expect(first.value.next).toBe(6);
    const second = await revisions().execute(context(), {
      categoryId: CATEGORY,
      limit: '3',
      after: '6',
    });
    expect(second.ok && second.value.items.map((item) => item.no)).toEqual([5, 4, 3]);
    const bulk = await revisions().execute(context(), { categoryId: CATEGORY, bulkOnly: 'true' });
    expect(bulk.ok && bulk.value.items.map((item) => item.no)).toEqual([8]);
    expect(await revisions().execute(context(), { categoryId: CATEGORY, limit: '51' })).toEqual({
      ok: false,
      error: { code: 'validation.failed', fields: [{ path: 'limit', code: 'range' }] },
    });
  });

  it('derives what changed from the revision before, in words', async () => {
    const rows = async (revisionNo: number) => {
      const answer = await changes().execute(context(), {
        categoryId: CATEGORY,
        revision: String(revisionNo),
      });
      if (!answer.ok) throw new Error(JSON.stringify(answer.error));
      return answer.value.items.map(({ group, label, item, locale, before, after }) => ({
        group,
        label,
        item,
        locale,
        before,
        after,
      }));
    };
    expect(await rows(1)).toEqual([
      {
        group: 'settings',
        label: 'Parent',
        item: null,
        locale: null,
        before: '—',
        after: 'Fresh food',
      },
      {
        group: 'translations',
        label: 'Name',
        item: null,
        locale: 'en',
        before: '—',
        after: 'Dairy',
      },
    ]);
    expect(await rows(2)).toEqual([
      {
        group: 'settings',
        label: 'Visible on storefront',
        item: null,
        locale: null,
        before: 'Hidden',
        after: 'Shown',
      },
    ]);
    expect(await rows(3)).toEqual([
      {
        group: 'added',
        label: 'Keyword added',
        item: 'milk',
        locale: 'en',
        before: '—',
        after: 'milk',
      },
      {
        group: 'translations',
        label: 'Name',
        item: null,
        locale: 'en',
        before: 'Dairy',
        after: 'Dairy and eggs',
      },
      {
        group: 'translations',
        label: 'Short description',
        item: null,
        locale: 'en',
        before: '—',
        after: 'Milk',
      },
    ]);
    expect(await rows(4)).toEqual([
      {
        group: 'settings',
        label: 'Parent',
        item: null,
        locale: null,
        before: 'Fresh food',
        after: 'Pantry',
      },
      {
        group: 'settings',
        label: 'Reason',
        item: null,
        locale: null,
        before: '—',
        after: 'Long-life products move',
      },
    ]);
    expect(await rows(5)).toEqual([
      {
        group: 'settings',
        label: 'Slug',
        item: null,
        locale: null,
        before: 'dairy',
        after: 'dairy-and-eggs',
      },
    ]);
    expect(await rows(6)).toEqual([
      {
        group: 'settings',
        label: 'SEO or menu settings',
        item: null,
        locale: null,
        before: '—',
        after: 'Changed',
      },
    ]);
    expect(await rows(7)).toEqual([
      {
        group: 'settings',
        label: 'Visible on storefront',
        item: null,
        locale: null,
        before: 'Shown',
        after: 'Hidden',
      },
    ]);
  });

  it('says only that a slug changed when no retired slug matches the revision', async () => {
    const key = (id: string) => reader.key(market, id);
    reader.facts_.set(key(CATEGORY), {
      slug: 'dairy',
      status: 'active',
      mergedIntoId: null,
      retiredSlugs: [],
    });
    reader.revisions_.set(key(CATEGORY), [
      revision(1, 'created', { parentId: null }),
      revision(2, 'slug-changed', { parentId: null }),
    ]);
    const answer = await changes().execute(context(), { categoryId: CATEGORY, revision: 2 });
    if (!answer.ok) throw new Error('changes');
    expect(answer.value.items.map((row) => [row.label, row.before, row.after])).toEqual([
      ['Slug', '—', 'Changed'],
    ]);
  });

  it('names a merge target, a removed parent and the top level', async () => {
    const key = (id: string) => reader.key(market, id);
    reader.facts_.set(key(CATEGORY), {
      slug: 'dairy',
      status: 'merged',
      mergedIntoId: PANTRY,
      retiredSlugs: [],
    });
    reader.revisions_.set(key(CATEGORY), [
      revision(1, 'created', { parentId: ID(77) as Id<'Category'> }),
      revision(2, 'moved', { parentId: null }),
      revision(3, 'merged', { parentId: null, reason: 'Same shelf' }),
    ]);
    const answer = await changes().execute(context(), { categoryId: CATEGORY, group: 'settings' });
    if (!answer.ok) throw new Error('changes');
    expect(
      answer.value.items.map((row) => [row.revisionNo, row.label, row.before, row.after]),
    ).toEqual([
      [3, 'Status', 'In use', 'Merged into Pantry'],
      [3, 'Reason', '—', 'Same shelf'],
      [2, 'Parent', 'A removed category', 'Top level'],
      [1, 'Parent', '—', 'A removed category'],
    ]);
  });

  it('filters the Changes view by type, search, revision and day and pages with a total', async () => {
    const added = await changes().execute(context(), {
      categoryId: CATEGORY,
      group: 'added',
      pageSize: 10,
    });
    if (!added.ok) throw new Error('added');
    expect(added.value.total).toBe(26);
    expect(added.value.items).toHaveLength(10);
    expect(added.value.hasNext).toBe(true);
    expect(added.value.items[0]).toMatchObject({
      revisionNo: 8,
      by: { displayName: 'Sara K.' },
      source: 'admin',
    });
    const search = await changes().execute(context(), { categoryId: CATEGORY, q: 'PANTRY' });
    expect(search.ok && search.value.items.map((row) => row.revisionNo)).toEqual([4]);
    const day = await changes().execute(context(), {
      categoryId: CATEGORY,
      from: '2026-11-02',
      to: '2026-11-02',
    });
    expect(day.ok && day.value.items.map((row) => row.label)).toEqual(['Visible on storefront']);
    const oldest = await changes().execute(context(), {
      categoryId: CATEGORY,
      direction: 'asc',
      pageSize: 1,
    });
    expect(oldest.ok && oldest.value.items[0]).toMatchObject({ revisionNo: 1, label: 'Name' });
    expect(await changes().execute(context(), { categoryId: CATEGORY, revision: '99' })).toEqual({
      ok: false,
      error: { code: 'revision.not-found' },
    });
    expect(await changes().execute(context(), { categoryId: CATEGORY, group: 'nope' })).toEqual({
      ok: false,
      error: { code: 'validation.failed', fields: [{ path: 'group', code: 'unknown' }] },
    });
  });

  it('answers access.unavailable when identity cannot name the authors', async () => {
    namingFails = true;
    expect(await revisions().execute(context(), { categoryId: CATEGORY })).toEqual({
      ok: false,
      error: { code: 'access.unavailable' },
    });
  });

  it('exports the same rows as CSV with a formula guard, or as XLSX', async () => {
    reader.revisions_.set(reader.key(market, CATEGORY), [
      revision(1, 'created'),
      revision(2, 'moved', { parentId: PANTRY, reason: '=HYPERLINK("x")' }),
    ]);
    const csv = await exporter().execute(context(), { categoryId: CATEGORY });
    if (!csv.ok) throw new Error(JSON.stringify(csv.error));
    expect(csv.value.filename).toBe('category-changes-2026-12-19.csv');
    let text = '';
    for await (const chunk of csv.value.chunks) text += String(chunk);
    const lines = text
      .replace(/^\uFEFF/, '')
      .trim()
      .split(/\r?\n/);
    expect(lines[0]).toBe('revision,at,by,source,group,change,item,locale,before,after');
    expect(lines).toHaveLength(5);
    expect(text).toContain('Sara K.');
    expect(text).toContain(`'=HYPERLINK`);
    const xlsx = await exporter().execute(context(), { categoryId: CATEGORY, format: 'xlsx' });
    expect(xlsx.ok && xlsx.value.filename).toBe('category-changes-2026-12-19.xlsx');
    expect(await exporter().execute(context(), { categoryId: CATEGORY, format: 'pdf' })).toEqual({
      ok: false,
      error: { code: 'validation.failed', fields: [{ path: 'format', code: 'value' }] },
    });
  });
});
