import type { AuditEntry, CallContext, Id, MarketContext, Result } from '@mondapac/shared-kernel';
import { Temporal } from '@mondapac/shared-kernel';
import {
  FixedClock,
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
import {
  CATALOG_CATEGORY_TREE_EDIT,
  CATALOG_CATEGORY_TREE_VIEW,
  CATALOG_OWN_PRODUCT_EDIT,
} from '../../contracts/permissions';
import {
  presetOfRows,
  type AllergenPreset,
  type AllergenPresetRow,
} from '../../domain/category-allergen-preset';
import type { CategoryStatus } from '../../domain/platform-category';
import type { CategoryAllergenPresetDependencies } from '../categories/category-allergen-presets';
import type { CategoryAllergenPresetStore } from '../ports/category-allergen-preset.store';
import { CategoryAllergenPresetRead } from './category-allergen-preset-read.use-case';
import { CategoryAllergenPresetSet } from './category-allergen-preset-set.use-case';
import { OwnCategoryAllergenPresets } from './own-category-allergen-presets.use-case';

// The category allergen preset use cases in memory (diet and allergen DA3 part 5b), on both Market
// fixtures: keys, populations and the acting-as refusal; the closed input; the Market's allergen
// list; "own, else nearest ancestor"; one audit row per real change; clearing; and the Market
// boundary. The SQL (grants, CHECKs, foreign key) is in test/db/catalog-category-allergen-presets.db-spec.ts.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-12-22T10:00:00Z');
const ADMIN = '01990000-0000-7000-8000-0000000000a1';
const cat = (n: number): Id<'Category'> =>
  `01990000-0000-7000-8000-000000000e${n.toString().padStart(2, '0')}` as Id<'Category'>;
// 1 is a department, 2 its child, 3 a grandchild, 4 a hidden one, 5 an archived one.
const PARENT: Readonly<Record<string, Id<'Category'> | null>> = {
  [cat(1)]: null,
  [cat(2)]: cat(1),
  [cat(3)]: cat(2),
  [cat(4)]: null,
  [cat(5)]: null,
};
const STATUS: Readonly<Record<string, CategoryStatus>> = {
  [cat(1)]: 'active',
  [cat(2)]: 'active',
  [cat(3)]: 'active',
  [cat(4)]: 'hidden',
  [cat(5)]: 'archived',
};
const OFFERED = ['peanut', 'milk', 'egg', 'soy'];

describe.each(['AU', 'ZZ'] as const)('category allergen preset use cases in market %s', (code) => {
  const market: MarketContext = testMarketContext(code, 'default');
  const context = (population: 'admin' | 'seller' = 'admin'): CallContext =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId: ADMIN as never,
        sessionId: '01990000-0000-7000-8000-0000000000a2' as never,
        sellerId:
          population === 'seller' ? ('01990000-0000-7000-8000-0000000000a3' as never) : null,
      }),
    );
  const actingAs = (): CallContext => {
    const base = context();
    return { ...base, actor: { ...base.actor, actingAs: { adminAccountId: ADMIN } } as never };
  };

  let rows: AllergenPresetRow[];
  let audits: AuditEntry[];
  let allowed: readonly string[];
  let offered: readonly string[];

  const chainOfId = (id: Id<'Category'>) => {
    const chain: Id<'Category'>[] = [];
    for (let at: Id<'Category'> | null = id; at !== null; at = PARENT[at] ?? null) chain.push(at);
    return { id, status: STATUS[id] as CategoryStatus, chain };
  };
  const store: CategoryAllergenPresetStore = {
    chainOf: (m, id) =>
      Promise.resolve(
        m.marketId !== market.marketId || STATUS[id] === undefined ? null : chainOfId(id),
      ),
    chainsOf: (m, ids) =>
      Promise.resolve(
        m.marketId !== market.marketId
          ? []
          : ids.filter((id) => STATUS[id] !== undefined).map(chainOfId),
      ),
    rowsOf: (_m, ids) => Promise.resolve(rows.filter((row) => ids.includes(row.categoryId))),
    replace: (_m, categoryId, preset: AllergenPreset) => {
      const before = presetOfRows(rows.filter((row) => row.categoryId === categoryId));
      rows = rows.filter((row) => row.categoryId !== categoryId);
      for (const allergenCode of preset.contains) {
        rows.push({ categoryId, allergenCode, mark: 'contains' });
      }
      for (const allergenCode of preset.mayContain) {
        rows.push({ categoryId, allergenCode, mark: 'may-contain' });
      }
      return Promise.resolve(before);
    },
  };
  const check: AuthorisationCheck = {
    check: (_c, declaration) =>
      Promise.resolve(
        declaration.rule.kind === 'permissions' &&
          declaration.rule.allOf.every((k) => allowed.includes(k))
          ? { allowed: true }
          : { allowed: false, denial: { code: 'access.denied' } },
      ),
  };
  const unitOfWork = {
    run: async <T, E>(_m: MarketContext, work: () => Promise<Result<T, E>>) => work(),
  } as unknown as UnitOfWork;
  const audit: AuditWriter = {
    record: (_c, entry) => {
      audits.push(entry);
      return Promise.resolve();
    },
  };
  const build = () => {
    const gate = createUseCaseGate(markets, check);
    const deps: CategoryAllergenPresetDependencies = {
      unitOfWork,
      presets: store,
      dietFactsReader: { offeredAllergens: () => Promise.resolve(offered) },
      audit,
      clock: new FixedClock(T0),
    };
    return {
      set: new CategoryAllergenPresetSet(gate, deps),
      read: new CategoryAllergenPresetRead(gate, deps),
      own: new OwnCategoryAllergenPresets(gate, deps),
    };
  };

  beforeEach(() => {
    rows = [];
    audits = [];
    offered = OFFERED;
    allowed = [
      CATALOG_CATEGORY_TREE_EDIT.key,
      CATALOG_CATEGORY_TREE_VIEW.key,
      CATALOG_OWN_PRODUCT_EDIT.key,
    ];
  });

  it('declares the keys', () => {
    expect(CategoryAllergenPresetSet.access.rule).toEqual({
      kind: 'permissions',
      allOf: [CATALOG_CATEGORY_TREE_EDIT.key],
    });
    expect(CategoryAllergenPresetRead.access.rule).toEqual({
      kind: 'permissions',
      allOf: [CATALOG_CATEGORY_TREE_VIEW.key],
    });
    expect(OwnCategoryAllergenPresets.access.rule).toEqual({
      kind: 'permissions',
      allOf: [CATALOG_OWN_PRODUCT_EDIT.key],
    });
  });

  it('refuses without the key, for a seller and in an acting-as session', async () => {
    const { set, read } = build();
    const input = { categoryId: cat(1), contains: ['milk'], mayContain: [] };
    allowed = [CATALOG_CATEGORY_TREE_VIEW.key];
    expect(await set.execute(context(), input)).toMatchObject({ ok: false });
    allowed = [CATALOG_CATEGORY_TREE_EDIT.key, CATALOG_CATEGORY_TREE_VIEW.key];
    expect(await set.execute(context('seller'), input)).toEqual({
      ok: false,
      error: { code: 'access.denied' },
    });
    expect(await set.execute(actingAs(), input)).toEqual({
      ok: false,
      error: { code: 'access.denied' },
    });
    expect(await read.execute(context('seller'), { categoryId: cat(1) })).toEqual({
      ok: false,
      error: { code: 'access.denied' },
    });
    expect(rows).toHaveLength(0);
    expect(audits).toHaveLength(0);
  });

  it('sets a preset in the Market order, replaces it and audits only a real change', async () => {
    const { set } = build();
    const first = await set.execute(context(), {
      categoryId: cat(1),
      contains: ['soy', 'milk'],
      mayContain: ['peanut'],
    });
    expect(first).toMatchObject({ ok: true });
    if (!first.ok) throw new Error('unreachable');
    expect(first.value.own).toEqual({ contains: ['milk', 'soy'], mayContain: ['peanut'] });
    expect(first.value.offered).toEqual(OFFERED);
    expect(audits).toHaveLength(1);
    // The same preset again writes no second audit row.
    await set.execute(context(), {
      categoryId: cat(1),
      contains: ['milk', 'soy'],
      mayContain: ['peanut'],
    });
    expect(audits).toHaveLength(1);
    const changed = await set.execute(context(), {
      categoryId: cat(1),
      contains: ['milk'],
      mayContain: [],
    });
    expect(changed).toMatchObject({ ok: true, value: { own: { contains: ['milk'] } } });
    expect(audits).toHaveLength(2);
    expect(rows).toHaveLength(1);
  });

  it('gives the Tree nuts members the Market offers, in its order, and nothing it does not offer', async () => {
    const { read } = build();
    offered = ['peanut', 'walnut', 'milk', 'almond'];
    const some = await read.execute(context(), { categoryId: cat(1) });
    expect(some).toMatchObject({ ok: true });
    if (!some.ok) throw new Error('unreachable');
    expect(some.value.groups).toEqual({ 'tree-nuts': ['walnut', 'almond'] });
    // `tree-nuts` is a shortcut only: it is never one of the codes a preset may name.
    expect(some.value.offered).not.toContain('tree-nuts');
    offered = ['peanut', 'milk'];
    const none = await read.execute(context(), { categoryId: cat(1) });
    if (!none.ok) throw new Error('unreachable');
    expect(none.value.groups).toEqual({});
  });

  it('clears a preset with two empty lists', async () => {
    const { set } = build();
    await set.execute(context(), { categoryId: cat(1), contains: ['milk'], mayContain: [] });
    const cleared = await set.execute(context(), {
      categoryId: cat(1),
      contains: [],
      mayContain: [],
    });
    expect(cleared).toMatchObject({ ok: true, value: { effective: null } });
    expect(rows).toHaveLength(0);
    expect(audits).toHaveLength(2);
  });

  it('refuses an allergen the Market does not list, a code in both lists and unknown keys', async () => {
    const { set } = build();
    const base = { categoryId: cat(1), contains: [] as string[], mayContain: [] as string[] };
    expect(await set.execute(context(), { ...base, contains: ['lupin'] })).toMatchObject({
      ok: false,
      error: { code: 'validation.failed' },
    });
    expect(
      await set.execute(context(), { ...base, contains: ['milk'], mayContain: ['milk'] }),
    ).toMatchObject({ ok: false, error: { code: 'validation.failed' } });
    expect(await set.execute(context(), { ...base, extra: 1 })).toMatchObject({
      ok: false,
      error: { code: 'validation.failed' },
    });
    expect(await set.execute(context(), { categoryId: cat(1), contains: ['milk'] })).toMatchObject({
      ok: false,
      error: { code: 'validation.failed' },
    });
    offered = [];
    expect(await set.execute(context(), { ...base, contains: ['milk'] })).toMatchObject({
      ok: false,
    });
    expect(rows).toHaveLength(0);
  });

  it('refuses an archived category and takes a hidden one', async () => {
    const { set } = build();
    const input = { contains: ['milk'], mayContain: [] };
    expect(await set.execute(context(), { categoryId: cat(5), ...input })).toEqual({
      ok: false,
      error: { code: 'category.not-editable' },
    });
    expect(await set.execute(context(), { categoryId: cat(4), ...input })).toMatchObject({
      ok: true,
    });
    expect(
      await set.execute(context(), {
        categoryId: '01990000-0000-7000-8000-000000000eff',
        ...input,
      }),
    ).toEqual({ ok: false, error: { code: 'category.not-found' } });
  });

  it('reads own and inherited: the nearest category with a preset gives it whole', async () => {
    const { set, read } = build();
    await set.execute(context(), { categoryId: cat(1), contains: ['milk'], mayContain: [] });
    const inherited = await read.execute(context(), { categoryId: cat(3) });
    expect(inherited).toMatchObject({
      ok: true,
      value: {
        own: { contains: [], mayContain: [] },
        effective: { categoryId: cat(1), contains: ['milk'], inherited: true },
      },
    });
    await set.execute(context(), { categoryId: cat(2), contains: [], mayContain: ['egg'] });
    const nearer = await read.execute(context(), { categoryId: cat(3) });
    expect(nearer).toMatchObject({
      ok: true,
      value: { effective: { categoryId: cat(2), contains: [], mayContain: ['egg'] } },
    });
  });

  it('gives a seller the presets of the asked categories only, codes the Market offers', async () => {
    const { set, own } = build();
    await set.execute(context(), { categoryId: cat(1), contains: ['milk'], mayContain: ['soy'] });
    offered = ['milk', 'egg'];
    const result = await own.execute(context('seller'), { categoryIds: [cat(3), cat(4)] });
    expect(result).toEqual({
      ok: true,
      value: {
        presets: [
          { categoryId: cat(3), sourceCategoryId: cat(1), contains: ['milk'], mayContain: [] },
        ],
      },
    });
  });

  it('refuses a seller read that is empty, too long, malformed or without the key', async () => {
    const { own } = build();
    const seller = context('seller');
    for (const categoryIds of [[], ['nope'], Array.from({ length: 11 }, (_, n) => cat(n + 1))]) {
      expect(await own.execute(seller, { categoryIds })).toMatchObject({
        ok: false,
        error: { code: 'validation.failed' },
      });
    }
    allowed = [];
    expect(await own.execute(seller, { categoryIds: [cat(1)] })).toMatchObject({ ok: false });
  });

  it('does not see a category of another Market', async () => {
    const other = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');
    const { read } = build();
    const foreign = testCallContext(
      other,
      testAuthenticatedActor(other, {
        population: 'admin',
        accountId: ADMIN as never,
        sessionId: '01990000-0000-7000-8000-0000000000a2' as never,
        sellerId: null,
      }),
    );
    expect(await read.execute(foreign, { categoryId: cat(1) })).toEqual({
      ok: false,
      error: { code: 'category.not-found' },
    });
  });
});
