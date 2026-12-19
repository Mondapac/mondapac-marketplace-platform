import { Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext, Result } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../../test/support/test-config';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import type { AuthorisationCheck } from '../../../../platform/authz';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { StoredCategoryNode } from '../../domain/category-tree';
import {
  isLive,
  parseExceptionAdd,
  SELLER_EXCEPTIONS_MAX,
  type SellerCategoryExceptionRecord,
} from '../business-activities/seller-category-exceptions';
import type { CatalogMarketPolicy } from '../ports/catalog-market-policy';
import type { CategoryTreeReader } from '../ports/category-tree.reader';
import type { SellerCategoryExceptionRepository } from '../ports/seller-category-exception.repository';
import { SellerCategoryExceptionAdd } from './seller-category-exception-add.use-case';
import { SellerCategoryExceptionList } from './seller-category-exception-list.use-case';
import { SellerCategoryExceptionRemove } from './seller-category-exception-remove.use-case';

// Per-seller category exceptions (business activities v2 phase 4) in memory, on both Market
// fixtures: the input rules, the level 1-2 rule on the live tree, the cap, an ended one replaced,
// a concurrent add, the audit rows and the list's names. The SQL is in test/db.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const admitAll: AuthorisationCheck = { check: () => Promise.resolve({ allowed: true }) };
const gate = createUseCaseGate(markets, admitAll);
const T0 = Temporal.Instant.from('2026-12-19T00:00:00Z');

const cat = (n: number): Id<'Category'> =>
  `01990000-0000-7000-8000-${(0xc00 + n).toString(16).padStart(12, '0')}` as Id<'Category'>;
const SELLER = '01990000-0000-7000-8000-0000000000b3' as Id<'Seller'>;
const ADMIN = '01990000-0000-7000-8000-0000000000a1' as Id<'Account'>;

describe('parseExceptionAdd (pure)', () => {
  const parse = (body: Record<string, unknown>) =>
    parseExceptionAdd({ categoryIds: [cat(1)], reason: 'Bakery partner', ...body }, T0);
  const fieldOf = (result: ReturnType<typeof parse>) => (result.ok ? null : result.error.fields[0]);

  it('accepts ids, a trimmed reason and an optional end', () => {
    const parsed = parse({ reason: '  Bakery partner ', endsAt: '2026-12-20T00:00:00+10:00' });
    expect(parsed.ok && parsed.value.reason).toBe('Bakery partner');
    expect(parsed.ok && parsed.value.endsAt?.toString()).toBe('2026-12-19T14:00:00Z');
    expect(parse({ endsAt: null }).ok && true).toBe(true);
  });

  it('refuses a missing, malformed, repeated or too long list of ids', () => {
    expect(fieldOf(parse({ categoryIds: [] }))).toEqual({ path: 'categoryIds', code: 'required' });
    expect(fieldOf(parse({ categoryIds: ['x'] }))).toEqual({
      path: 'categoryIds.0',
      code: 'format',
    });
    expect(fieldOf(parse({ categoryIds: [cat(1), cat(1)] }))).toEqual({
      path: 'categoryIds.1',
      code: 'duplicate',
    });
    expect(
      fieldOf(parse({ categoryIds: Array.from({ length: 11 }, (_, i) => cat(i + 1)) })),
    ).toEqual({ path: 'categoryIds', code: 'too-many' });
  });

  it('refuses an empty, too long or multi-line reason', () => {
    expect(fieldOf(parse({ reason: '   ' }))?.code).toBe('required');
    expect(fieldOf(parse({ reason: 'x'.repeat(301) }))?.code).toBe('too-long');
    expect(fieldOf(parse({ reason: 'two\nlines' }))?.code).toBe('format');
    // A ZWNJ is text, not a control character.
    expect(parse({ reason: 'می‌فروشد' }).ok).toBe(true);
  });

  it('refuses an end in the past, now, too far ahead or without an offset', () => {
    expect(fieldOf(parse({ endsAt: T0.toString() }))?.code).toBe('past');
    expect(fieldOf(parse({ endsAt: '2028-12-20T00:00:00Z' }))?.code).toBe('too-far');
    expect(fieldOf(parse({ endsAt: '2027-01-01T00:00:00' }))?.code).toBe('format');
    expect(fieldOf(parse({ endsAt: 5 }))?.code).toBe('format');
  });

  it('treats an end as exclusive', () => {
    expect(isLive({ endsAt: null }, T0)).toBe(true);
    expect(isLive({ endsAt: T0 }, T0)).toBe(false);
    expect(isLive({ endsAt: T0.add({ seconds: 1 }) }, T0)).toBe(true);
  });
});

describe.each(['AU', 'ZZ'] as const)('seller category exceptions in market %s', (code) => {
  const market: MarketContext = testMarketContext(code, 'default');
  const locale = code === 'AU' ? 'en' : 'zz';
  const actor = (population: 'admin' | 'seller'): CallContext =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId: ADMIN,
        sessionId: '01990000-0000-7000-8000-0000000000a2' as Id<'Session'>,
        sellerId: population === 'seller' ? SELLER : null,
      }),
    );
  const admin = actor('admin');
  const seller = actor('seller');

  // 1 and 2 are departments; 3 sits under 1 (level 2); 4 under 3 (level 3); 5 archived under 2.
  const node = (
    n: number,
    parent: number | null,
    status: StoredCategoryNode['status'] = 'active',
  ): StoredCategoryNode => ({
    id: cat(n),
    parentId: parent === null ? null : cat(parent),
    status,
    mergedIntoId: null,
    position: n,
    slug: `c${n}`,
    names: status === 'active' ? [{ locale, name: `Category ${n}` }] : [],
  });
  const nodes = [node(1, null), node(2, null), node(3, 1), node(4, 3), node(5, 2, 'archived')];
  const treeReader = { nodes: () => Promise.resolve(nodes) } as unknown as CategoryTreeReader;
  const policy = {
    locales: () => ({ default: locale, supported: [locale] }),
  } as unknown as CatalogMarketPolicy;
  /** A unit that keeps nothing of an `err` answer, as the real one. */
  const unitOfWork = {
    run: async <T, E>(_m: MarketContext, work: () => Promise<Result<T, E>>) => {
      const snapshot = [...rows];
      const result = await work();
      if (!result.ok) rows = snapshot;
      return result;
    },
  } as unknown as UnitOfWork;

  let rows: SellerCategoryExceptionRecord[] = [];
  let skipOnAdd = false;
  const repository: SellerCategoryExceptionRepository = {
    listForSeller: (_m, sellerId) =>
      Promise.resolve(rows.filter((row) => row.sellerId === sellerId)),
    liveCategoryIds: (_m, sellerId, now) =>
      Promise.resolve(
        rows
          .filter((row) => row.sellerId === sellerId && isLive(row, now))
          .map((r) => r.categoryId),
      ),
    add: (_m, records) => {
      if (skipOnAdd) {
        rows.push(...records.slice(1));
        return Promise.resolve(records.length - 1);
      }
      rows.push(...records);
      return Promise.resolve(records.length);
    },
    removeEnded: (_m, sellerId, categoryIds, now) => {
      const before = rows.length;
      rows = rows.filter(
        (row) =>
          !(row.sellerId === sellerId && categoryIds.includes(row.categoryId) && !isLive(row, now)),
      );
      return Promise.resolve(before - rows.length);
    },
    remove: (_m, sellerId, id) => {
      const found = rows.find((row) => row.sellerId === sellerId && row.id === id) ?? null;
      rows = rows.filter((row) => row !== found);
      return Promise.resolve(found);
    },
  };
  let audits: { action: string; targetId: string }[] = [];
  const audit = {
    record: (_c: CallContext, entry: { action: string; targetId: string }) => {
      audits.push({ action: entry.action, targetId: entry.targetId });
      return Promise.resolve();
    },
  } as unknown as AuditWriter;
  let knownSellers = new Set<string>([SELLER]);
  const sellerNames = {
    storeNames: (_c: CallContext, ids: readonly Id<'Seller'>[]) =>
      Promise.resolve(
        new Map(ids.filter((id) => knownSellers.has(id)).map((id) => [id, 'Store'] as const)),
      ),
  };
  const clock = new FixedClock(T0);
  const ids = new SequenceIdGenerator(clock);

  const add = new SellerCategoryExceptionAdd(gate, {
    unitOfWork,
    categoryExceptions: repository,
    treeReader,
    policy,
    sellerNames,
    audit,
    clock,
    ids,
  });
  const list = new SellerCategoryExceptionList(gate, {
    unitOfWork,
    categoryExceptions: repository,
    treeReader,
    policy,
    actors: {
      labelsOf: (_c, accountIds) =>
        Promise.resolve(
          new Map(accountIds.map((id) => [id, { kind: 'platform' as const, displayName: 'Sam' }])),
        ),
    },
    clock,
  });
  const remove = new SellerCategoryExceptionRemove(gate, {
    unitOfWork,
    categoryExceptions: repository,
    audit,
  });

  beforeEach(() => {
    rows = [];
    audits = [];
    skipOnAdd = false;
    knownSellers = new Set([SELLER]);
  });

  const body = (extra: Record<string, unknown> = {}) => ({
    sellerId: SELLER,
    categoryIds: [cat(2), cat(3)],
    reason: 'Sells bread from a partner bakery',
    ...extra,
  });

  it('opens level 1 and 2 categories with one audit row each, and lists them by name', async () => {
    const added = await add.execute(admin, body({ endsAt: '2027-01-01T00:00:00Z' }));
    expect(added.ok && added.value.ids).toHaveLength(2);
    expect(audits.map((entry) => entry.action)).toEqual([
      'catalog.seller-category-exception.added',
      'catalog.seller-category-exception.added',
    ]);

    const listed = await list.execute(admin, { sellerId: SELLER });
    expect(listed.ok).toBe(true);
    if (!listed.ok) return;
    expect(listed.value.max).toBe(SELLER_EXCEPTIONS_MAX);
    expect(
      listed.value.items.map(({ categoryName, parentName, depth, live, endsAt, addedBy }) => ({
        categoryName,
        parentName,
        depth,
        live,
        endsAt,
        addedBy,
      })),
    ).toEqual([
      {
        categoryName: 'Category 2',
        parentName: null,
        depth: 0,
        live: true,
        endsAt: '2027-01-01T00:00:00Z',
        addedBy: { kind: 'platform', displayName: 'Sam' },
      },
      {
        categoryName: 'Category 3',
        parentName: 'Category 1',
        depth: 1,
        live: true,
        endsAt: '2027-01-01T00:00:00Z',
        addedBy: { kind: 'platform', displayName: 'Sam' },
      },
    ]);
  });

  it('refuses a level 3, unknown or archived category on its index', async () => {
    const answer = await add.execute(admin, body({ categoryIds: [cat(4), cat(9), cat(5)] }));
    expect(!answer.ok && answer.error).toEqual({
      code: 'validation.failed',
      fields: [
        { path: 'categoryIds.0', code: 'too-deep' },
        { path: 'categoryIds.1', code: 'unknown' },
        { path: 'categoryIds.2', code: 'unknown' },
      ],
    });
    expect(rows).toEqual([]);
  });

  it('refuses a category already open, and replaces one that has ended', async () => {
    await add.execute(admin, body({ categoryIds: [cat(3)] }));
    const again = await add.execute(admin, body({ categoryIds: [cat(2), cat(3)] }));
    expect(!again.ok && again.error).toEqual({
      code: 'validation.failed',
      fields: [{ path: 'categoryIds.1', code: 'already-open' }],
    });
    rows = rows.map((row) => ({ ...row, endsAt: T0 }));
    const replaced = await add.execute(admin, body({ categoryIds: [cat(3)] }));
    expect(replaced.ok).toBe(true);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.endsAt).toBeNull();
  });

  it('stops at the cap, counting ended ones until removed', async () => {
    rows = Array.from({ length: SELLER_EXCEPTIONS_MAX - 1 }, (_, i) => ({
      id: ids.next<'SellerCategoryException'>(),
      sellerId: SELLER,
      categoryId: cat(100 + i),
      reason: 'old',
      endsAt: T0,
      createdByAccountId: ADMIN,
      createdAt: T0,
    }));
    const answer = await add.execute(admin, body());
    expect(!answer.ok && answer.error).toEqual({
      code: 'category-exception.limit',
      max: SELLER_EXCEPTIONS_MAX,
    });
  });

  it('writes nothing when another admin added one of them meanwhile', async () => {
    skipOnAdd = true;
    const answer = await add.execute(admin, body());
    expect(!answer.ok && answer.error.code).toBe('category-exception.exists');
    expect(rows).toEqual([]);
    expect(audits).toEqual([]);
  });

  it('refuses an unknown seller, a seller actor and a malformed seller id', async () => {
    knownSellers = new Set();
    expect(await add.execute(admin, body())).toEqual({
      ok: false,
      error: { code: 'seller.not-found' },
    });
    expect(await add.execute(seller, body())).toEqual({
      ok: false,
      error: { code: 'access.denied' },
    });
    expect(await list.execute(seller, { sellerId: SELLER })).toEqual({
      ok: false,
      error: { code: 'access.denied' },
    });
    expect(await list.execute(admin, { sellerId: 'nope' })).toEqual({
      ok: false,
      error: { code: 'seller.not-found' },
    });
    expect((await add.execute(admin, body({ extra: 1 }))).ok).toBe(false);
  });

  it('shows an ended exception as not live and a category no longer live without a name', async () => {
    rows = [
      {
        id: ids.next<'SellerCategoryException'>(),
        sellerId: SELLER,
        categoryId: cat(5),
        reason: 'Archived since',
        endsAt: T0,
        createdByAccountId: ADMIN,
        createdAt: T0.subtract({ hours: 1 }),
      },
    ];
    const listed = await list.execute(admin, { sellerId: SELLER });
    expect(listed.ok && listed.value.items[0]).toMatchObject({
      categoryName: null,
      parentName: null,
      depth: null,
      live: false,
    });
  });

  it("removes the seller's own exception with an audit row, and nothing else", async () => {
    const added = await add.execute(admin, body({ categoryIds: [cat(2)] }));
    const id = added.ok ? added.value.ids[0]! : '';
    audits = [];
    const other = '01990000-0000-7000-8000-0000000000b9';
    expect(await remove.execute(admin, { sellerId: other, exceptionId: id })).toEqual({
      ok: false,
      error: { code: 'category-exception.not-found' },
    });
    expect(await remove.execute(admin, { sellerId: SELLER, exceptionId: id })).toEqual({
      ok: true,
      value: { removed: true },
    });
    expect(audits).toEqual([{ action: 'catalog.seller-category-exception.removed', targetId: id }]);
    expect(rows).toEqual([]);
    expect(await remove.execute(seller, { sellerId: SELLER, exceptionId: id })).toEqual({
      ok: false,
      error: { code: 'access.denied' },
    });
  });
});
