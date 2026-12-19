import type { CallContext, MarketContext, Result } from '@mondapac/shared-kernel';
import { Temporal } from '@mondapac/shared-kernel';
import {
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import {
  MemoryAttributeAdminReader,
  definitionRecord,
  revisionRecord,
} from '../../../../../test/support/catalog-attribute-admin-fakes';
import type { AuthorisationCheck } from '../../../../platform/authz';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../../test/support/test-config';
import type { ChangeActorSource } from '../../../../platform/audit/change-trail';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { AttributeOption } from '../../domain/attribute-definition';
import { AttributeChangeExport } from './attribute-change-export.use-case';
import { AttributeChangeList } from './attribute-change-list.use-case';
import { AttributeRevisionChanges } from './attribute-revision-changes.use-case';
import { AttributeRevisionList } from './attribute-revision-list.use-case';

// The revision history reads of one attribute in memory, on both Market fixtures: the access rule,
// the summary and the "Bulk change" label, readable values, keyset paging (no silent cap), the
// per-revision changes, the Changes view filters, the export and the Market boundary.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const ID = (n: number) => `01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
const ADMIN_ACCOUNT = ID(0xad);

const options = (count: number): AttributeOption[] =>
  Array.from({ length: count }, (_, index) => ({
    code: `v${String(index).padStart(3, '0')}`,
    labels: { en: `Value ${index}` },
    active: true,
    position: index,
  }));

describe.each(['AU', 'ZZ'] as const)('attribute revision history in market %s', (code) => {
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

  let reader: MemoryAttributeAdminReader;
  let namingFails: boolean;
  let asked: string[][];
  const actors: ChangeActorSource = {
    labelsOf: (_context, ids) => {
      asked.push([...ids]);
      if (namingFails) return Promise.reject(new Error('identity down'));
      return Promise.resolve(
        new Map(ids.map((id) => [id, { kind: 'member' as const, displayName: 'Dana Admin' }])),
      );
    },
  };
  const check: AuthorisationCheck = { check: () => Promise.resolve({ allowed: true }) };
  const unitOfWork = {
    run: <T, E>(_m: MarketContext, work: () => Promise<Result<T, E>>) => work(),
  } as unknown as UnitOfWork;
  const gate = () => createUseCaseGate(markets, check);
  const deps = () => ({ unitOfWork, attributeAdminReader: reader, actors });
  const revisions = () => new AttributeRevisionList(gate(), deps());
  const revisionChanges = () => new AttributeRevisionChanges(gate(), deps());
  const changes = () => new AttributeChangeList(gate(), deps());
  const exporter = () =>
    new AttributeChangeExport(gate(), {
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
    reader = new MemoryAttributeAdminReader();
    namingFails = false;
    asked = [];
    // 1 seed (1 value), 2 admin (adds 30 values: bulk), 3 admin (Longest text 80 -> No limit,
    // a value label changed), 4 admin (a value deactivated).
    const base = options(1);
    const wide = options(31);
    const at = (day: number) =>
      Temporal.Instant.from(`2026-10-${String(day).padStart(2, '0')}T00:00:00Z`);
    reader.seedDefinition(
      market.marketId,
      definitionRecord(ID(1), 'country-of-origin', { dataType: 'select' }),
      [
        revisionRecord(ID(0x31), 1, { options: base, createdAt: at(1) }),
        revisionRecord(ID(0x32), 2, {
          options: wide,
          bounds: { maxLength: 80 },
          authorKind: 'admin',
          authorAccountId: ADMIN_ACCOUNT as never,
          createdAt: at(2),
        }),
        revisionRecord(ID(0x33), 3, {
          options: wide.map((option, index) =>
            index === 3 ? { ...option, labels: { en: 'Renamed' } } : option,
          ),
          bounds: {},
          authorKind: 'admin',
          authorAccountId: ADMIN_ACCOUNT as never,
          createdAt: at(3),
        }),
        revisionRecord(ID(0x34), 4, {
          options: wide.map((option, index) =>
            index === 3
              ? { ...option, labels: { en: 'Renamed' } }
              : index === 4
                ? { ...option, active: false }
                : option,
          ),
          bounds: {},
          authorKind: 'admin',
          authorAccountId: ADMIN_ACCOUNT as never,
          createdAt: at(4),
        }),
      ],
    );
    reader.seedDefinition(other.marketId, definitionRecord(ID(90), 'canary'));
  });

  it('declares the view key on all four reads and names them', () => {
    for (const type of [
      AttributeRevisionList,
      AttributeRevisionChanges,
      AttributeChangeList,
      AttributeChangeExport,
    ]) {
      expect(type.access.rule).toEqual({ kind: 'permissions', allOf: ['catalog.attribute.view'] });
    }
    expect(
      [
        AttributeRevisionList,
        AttributeRevisionChanges,
        AttributeChangeList,
        AttributeChangeExport,
      ].map((type) => type.access.name),
    ).toEqual([
      'catalog.attribute-revision-list',
      'catalog.attribute-revision-changes',
      'catalog.attribute-change-list',
      'catalog.attribute-change-export',
    ]);
  });

  it('refuses a seller before any read', async () => {
    const input = { attributeId: ID(1) };
    for (const run of [
      revisions().execute(context('seller'), input),
      revisionChanges().execute(context('seller'), { ...input, revisionNo: 2 }),
      changes().execute(context('seller'), input),
      exporter().execute(context('seller'), input),
    ]) {
      await expect(run).resolves.toEqual({ ok: false, error: { code: 'access.denied' } });
    }
    expect(asked).toEqual([]);
  });

  it('lists the revisions newest first with summary, bulk label and names', async () => {
    const result = await revisions().execute(context(), { attributeId: ID(1) });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.next).toBeNull();
    expect(result.value.items.map((item) => item.no)).toEqual([4, 3, 2, 1]);
    const [four, three, two, one] = result.value.items;
    expect(one).toMatchObject({
      created: true,
      bulk: false,
      summary: [],
      source: 'seed',
      by: { kind: 'system', displayName: null },
    });
    expect(two).toMatchObject({
      bulk: true,
      source: 'admin',
      by: { kind: 'member', displayName: 'Dana Admin' },
    });
    expect(two?.summary).toEqual([
      { group: 'settings', count: 1 },
      { group: 'added', count: 30 },
    ]);
    expect(three?.summary).toEqual([
      { group: 'settings', count: 1 },
      { group: 'translations', count: 1 },
    ]);
    expect(four).toMatchObject({ bulk: false, summary: [{ group: 'changed', count: 1 }] });
    // One lookup for all authors, the account named once.
    expect(asked).toEqual([[ADMIN_ACCOUNT]]);
  });

  it('pages by keyset without a silent cap and keeps only bulk changes on request', async () => {
    const first = await revisions().execute(context(), { attributeId: ID(1), limit: 2 });
    expect(first).toMatchObject({ ok: true, value: { next: 3 } });
    const second = await revisions().execute(context(), {
      attributeId: ID(1),
      limit: 2,
      after: first.ok ? first.value.next : null,
    });
    expect(second.ok && second.value.items.map((item) => item.no)).toEqual([2, 1]);
    expect(second.ok && second.value.next).toBeNull();
    const bulk = await revisions().execute(context(), { attributeId: ID(1), bulkOnly: 'true' });
    expect(bulk.ok && bulk.value.items.map((item) => item.no)).toEqual([2]);
  });

  it('words values readably', async () => {
    const result = await revisionChanges().execute(context(), {
      attributeId: ID(1),
      revisionNo: 3,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.items).toEqual([
      {
        group: 'settings',
        field: 'bounds.maxLength',
        label: 'Longest text',
        item: null,
        locale: null,
        before: '80',
        after: 'No limit',
      },
      {
        group: 'translations',
        field: 'option.v003.label.en',
        label: 'Value label',
        item: 'v003',
        locale: 'en',
        before: 'Value 3',
        after: 'Renamed',
      },
    ]);
  });

  it('pages and filters the changes of one revision', async () => {
    const page = await revisionChanges().execute(context(), {
      attributeId: ID(1),
      revisionNo: 2,
      group: 'added',
      limit: 10,
    });
    expect(page.ok && page.value.items).toHaveLength(10);
    expect(page.ok && page.value.total).toBe(30);
    expect(page.ok && page.value.next).toBe(10);
    const last = await revisionChanges().execute(context(), {
      attributeId: ID(1),
      revisionNo: 2,
      group: 'added',
      limit: 10,
      after: 20,
    });
    expect(last.ok && last.value.next).toBeNull();
    const search = await revisionChanges().execute(context(), {
      attributeId: ID(1),
      revisionNo: 2,
      q: 'v029',
    });
    expect(search.ok && search.value.items.map((item) => item.item)).toEqual(['v029']);
    await expect(
      revisionChanges().execute(context(), { attributeId: ID(1), revisionNo: 9 }),
    ).resolves.toEqual({ ok: false, error: { code: 'revision.not-found' } });
  });

  it('lists the changes of all revisions, filtered, sorted and page-numbered', async () => {
    const all = await changes().execute(context(), { attributeId: ID(1), pageSize: 200 });
    // 1 + 30 (rev 2: maxLength and 30 values) ... 31 + 2 + 1.
    expect(all.ok && all.value.total).toBe(34);
    expect(all.ok && all.value.items.length).toBe(34);
    expect(all.ok && all.value.items[0]).toMatchObject({ revisionNo: 4, label: 'Value active' });
    const oldest = await changes().execute(context(), {
      attributeId: ID(1),
      pageSize: 200,
      direction: 'asc',
    });
    expect(oldest.ok && oldest.value.items[0]?.revisionNo).toBe(2);
    await expect(
      changes().execute(context(), { attributeId: ID(1), pageSize: 1, page: 10_001 }),
    ).resolves.toMatchObject({ ok: false, error: { code: 'validation.failed' } });
    const seen = new Set<string>();
    for (let page = 1; page <= 7; page += 1) {
      const answer = await changes().execute(context(), {
        attributeId: ID(1),
        pageSize: 5,
        page,
        paging: 'pages',
      });
      if (!answer.ok) throw new Error('page failed');
      expect(answer.value).toMatchObject({ page, pageSize: 5, paging: 'pages', total: 34 });
      expect(answer.value.hasNext).toBe(page < 7);
      answer.value.items.forEach((row) => seen.add(`${row.revisionNo}${row.field}`));
    }
    expect(seen.size).toBe(34);
    const prevNext = await changes().execute(context(), {
      attributeId: ID(1),
      pageSize: 30,
      paging: 'prev-next',
    });
    expect(prevNext.ok && prevNext.value).toMatchObject({ total: null, hasNext: true });
    expect(prevNext.ok && prevNext.value.items).toHaveLength(30);
    const added = await changes().execute(context(), {
      attributeId: ID(1),
      group: 'added',
      from: '2026-10-02',
      to: '2026-10-02',
      pageSize: 200,
    });
    expect(added.ok && added.value.items).toHaveLength(30);
    const one = await changes().execute(context(), { attributeId: ID(1), revision: 4 });
    expect(one.ok && one.value.items.map((row) => row.revisionNo)).toEqual([4]);
  });

  it('refuses a bad query and an unknown or other-Market attribute', async () => {
    await expect(
      revisions().execute(context(), { attributeId: ID(1), limit: 500 }),
    ).resolves.toMatchObject({ ok: false, error: { code: 'validation.failed' } });
    await expect(
      changes().execute(context(), { attributeId: ID(1), group: 'nope' }),
    ).resolves.toMatchObject({ ok: false, error: { code: 'validation.failed' } });
    await expect(
      changes().execute(context(), { attributeId: ID(1), page: 0 }),
    ).resolves.toMatchObject({ ok: false, error: { code: 'validation.failed' } });
    await expect(
      revisions().execute(context(), { attributeId: ID(1), stray: 1 }),
    ).resolves.toMatchObject({ ok: false, error: { code: 'validation.failed' } });
    for (const attributeId of [ID(90), ID(77), 'not-an-id']) {
      await expect(revisions().execute(context(), { attributeId })).resolves.toEqual({
        ok: false,
        error: { code: 'attribute.not-found' },
      });
    }
  });

  it('refuses whole when the authors cannot be named, never guesses', async () => {
    namingFails = true;
    await expect(revisions().execute(context(), { attributeId: ID(1) })).resolves.toEqual({
      ok: false,
      error: { code: 'access.unavailable' },
    });
  });

  it('exports csv and xlsx with the rows of the filter', async () => {
    const csv = await exporter().execute(context(), { attributeId: ID(1), group: 'added' });
    expect(csv.ok).toBe(true);
    if (!csv.ok) return;
    expect(csv.value.filename).toBe('attribute-changes-2026-12-19.csv');
    let text = '';
    for await (const chunk of csv.value.chunks) text += String(chunk);
    const lines = text
      .replace(/^\uFEFF/, '')
      .trim()
      .split(/\r?\n/);
    expect(lines[0]).toBe('revision,at,by,source,group,change,item,locale,before,after');
    expect(lines).toHaveLength(31);
    expect(lines[1]).toContain('Dana Admin');
    const xlsx = await exporter().execute(context(), { attributeId: ID(1), format: 'xlsx' });
    expect(xlsx.ok && xlsx.value.filename).toBe('attribute-changes-2026-12-19.xlsx');
    await expect(
      exporter().execute(context(), { attributeId: ID(1), format: 'pdf' }),
    ).resolves.toMatchObject({ ok: false, error: { code: 'validation.failed' } });
  });

  // A long history: 450 revisions, one value label changed in each, so a page must resume.
  const seedLong = (label: (no: number) => string, author?: (no: number) => string | null) => {
    const stamp = (no: number) => Temporal.Instant.from('2026-01-01T00:00:00Z').add({ hours: no });
    reader.seedDefinition(
      market.marketId,
      definitionRecord(ID(2), 'long-history', { dataType: 'select' }),
      Array.from({ length: 450 }, (_, index) => {
        const no = index + 1;
        const by = author?.(no) ?? null;
        return revisionRecord(ID(0x1000 + no), no, {
          options: [{ code: 'v1', labels: { en: label(no) }, active: true, position: 0 }],
          authorKind: by === null ? 'seed' : 'admin',
          authorAccountId: by as never,
          createdAt: stamp(no),
        });
      }),
    );
  };

  it('reads a long history whole for the list and the export, never cutting it', async () => {
    seedLong((no) => (no === 3 ? 'needle' : `L${no}`));
    const page = await changes().execute(context(), { attributeId: ID(2), q: 'needle' });
    if (!page.ok) throw new Error('page failed');
    expect(page.value.items.map((row) => row.revisionNo)).toEqual([4, 3]);
    expect(page.value.total).toBe(2);
    const file = await exporter().execute(context(), { attributeId: ID(2), q: 'needle' });
    expect(file.ok).toBe(true);
    if (!file.ok) return;
    let text = '';
    for await (const chunk of file.value.chunks) text += String(chunk);
    expect(text.trim().split(/\r?\n/)).toHaveLength(3);
  });

  it('names more than 100 authors in batches', async () => {
    seedLong(
      (no) => `L${no}`,
      (no) => (no === 1 ? null : ID(0x5000 + no)),
    );
    const result = await revisions().execute(context(), { attributeId: ID(2), limit: 50 });
    expect(result.ok).toBe(true);
    const bigger = await changes().execute(context(), { attributeId: ID(2), pageSize: 200 });
    expect(bigger.ok).toBe(true);
    expect(asked.every((ids) => ids.length <= 100)).toBe(true);
    expect(asked.some((ids) => ids.length === 100)).toBe(true);
  });

  it('keeps the internal note text out of every answer and search', async () => {
    const display = (note: string) => ({
      showOnProductPage: true,
      searchable: true,
      canBeFilter: false,
      position: 0,
      helpText: {},
      internalNote: note,
    });
    reader.seedDefinition(
      market.marketId,
      definitionRecord(ID(3), 'noted', { dataType: 'select' }),
      [
        revisionRecord(ID(0x2001), 1, { display: display('') }),
        revisionRecord(ID(0x2002), 2, {
          display: display('SECRET-NOTE-TEXT'),
          authorKind: 'admin',
          authorAccountId: ADMIN_ACCOUNT as never,
        }),
      ],
    );
    const rows = await revisionChanges().execute(context(), { attributeId: ID(3), revisionNo: 2 });
    expect(rows.ok && rows.value.items).toEqual([
      expect.objectContaining({ label: 'Internal note', before: '—', after: 'Changed' }),
    ]);
    expect(JSON.stringify(rows)).not.toContain('SECRET-NOTE-TEXT');
    const search = await changes().execute(context(), { attributeId: ID(3), q: 'SECRET' });
    expect(search.ok && search.value.items).toEqual([]);
  });

  it('guards spreadsheet formulas in the CSV export', async () => {
    reader.seedDefinition(
      market.marketId,
      definitionRecord(ID(4), 'formula', { dataType: 'select' }),
      [
        revisionRecord(ID(0x3001), 1, {
          options: [{ code: 'a', labels: { en: 'ok' }, active: true, position: 0 }],
        }),
        revisionRecord(ID(0x3002), 2, {
          options: [
            { code: 'a', labels: { en: '=HYPERLINK("http://x")' }, active: true, position: 0 },
          ],
          authorKind: 'admin',
          authorAccountId: ADMIN_ACCOUNT as never,
        }),
      ],
    );
    const file = await exporter().execute(context(), { attributeId: ID(4) });
    if (!file.ok) throw new Error('export failed');
    let text = '';
    for await (const chunk of file.value.chunks) text += String(chunk);
    expect(text).toContain("'=HYPERLINK");
    expect(text).not.toMatch(/(^|,)"?=HYPERLINK/m);
  });

  it('refuses bad cursors, dates and an unknown revision filter', async () => {
    const bad = (input: Record<string, unknown>) =>
      changes().execute(context(), { attributeId: ID(1), ...input });
    for (const input of [
      { after: '5' },
      { from: '2026-13-45' },
      { from: '2026-10-05', to: '2026-10-01' },
      { q: 'x'.repeat(121) },
    ]) {
      await expect(bad(input)).resolves.toMatchObject({
        ok: false,
        error: { code: 'validation.failed' },
      });
    }
    await expect(bad({ revision: 99 })).resolves.toEqual({
      ok: false,
      error: { code: 'revision.not-found' },
    });
    await expect(
      revisionChanges().execute(context(), { attributeId: ID(1), revisionNo: 2, after: -3 }),
    ).resolves.toMatchObject({ ok: false, error: { code: 'validation.failed' } });
    const search = await changes().execute(context(), { attributeId: ID(1), q: 'renamed' });
    expect(search.ok && search.value.items.map((row) => row.revisionNo)).toEqual([3]);
  });

  it('refuses every read whole when the authors cannot be named', async () => {
    namingFails = true;
    for (const run of [
      revisionChanges().execute(context(), { attributeId: ID(1), revisionNo: 2 }),
      changes().execute(context(), { attributeId: ID(1) }),
      exporter().execute(context(), { attributeId: ID(1) }),
    ]) {
      await expect(run).resolves.toEqual({ ok: false, error: { code: 'access.unavailable' } });
    }
  });
});
