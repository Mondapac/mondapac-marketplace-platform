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
} from '../../contracts/permissions';
import type { AgeRuleMinimum, CategoryAgeRule } from '../../domain/category-age-rule';
import type { CategoryStatus } from '../../domain/platform-category';
import { ConfigAgeRuleRegions } from '../../infrastructure/config-age-rule-regions';
import type { CategoryAgeRuleDependencies } from '../categories/category-age-rules';
import type { CategoryAgeRuleStore } from '../ports/category-age-rule.store';
import { CategoryAgeRuleRemove } from './category-age-rule-remove.use-case';
import { CategoryAgeRuleSet } from './category-age-rule-set.use-case';
import { CategoryAgeRulesRead } from './category-age-rules-read.use-case';

// The category age rule use cases in memory (core group phase 4), on both Market fixtures: the
// keys, the admin population and the acting-as refusal; the closed input; the region list of the
// Market; the ages; inheritance from ancestors; one audit row per real change; and the Market
// boundary. The SQL (grants, CHECKs, foreign key) is in test/db/catalog-category-age-rules.db-spec.ts.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-12-10T10:00:00Z');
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

describe.each(['AU', 'ZZ'] as const)('category age rule use cases in market %s', (code) => {
  const market: MarketContext = testMarketContext(code, 'default');
  const regions = new ConfigAgeRuleRegions(markets).regionsOf(market);
  const region = regions[0] ?? 'NOPE';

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

  let rows: Map<string, AgeRuleMinimum>;
  let audits: AuditEntry[];
  let allowed: readonly string[];

  const key = (categoryId: string, regionCode: string | null) =>
    `${categoryId}|${regionCode ?? ''}`;
  const store: CategoryAgeRuleStore = {
    chainOf: (m, id) => {
      if (m.marketId !== market.marketId || STATUS[id] === undefined) return Promise.resolve(null);
      const chain: Id<'Category'>[] = [];
      for (let at: Id<'Category'> | null = id; at !== null; at = PARENT[at] ?? null) chain.push(at);
      return Promise.resolve({ id, status: STATUS[id], chain });
    },
    rulesOf: (_m, ids) =>
      Promise.resolve(
        [...rows].flatMap(([k, minimumAge]): CategoryAgeRule[] => {
          const [categoryId, regionCode] = k.split('|') as [Id<'Category'>, string];
          return ids.includes(categoryId)
            ? [{ categoryId, regionCode: regionCode === '' ? null : regionCode, minimumAge }]
            : [];
        }),
      ),
    set: (_m, rule) => {
      const k = key(rule.categoryId, rule.regionCode);
      const before = rows.get(k) ?? null;
      rows.set(k, rule.minimumAge);
      return Promise.resolve(before);
    },
    remove: (_m, categoryId, regionCode) => {
      const k = key(categoryId, regionCode);
      const before = rows.get(k) ?? null;
      rows.delete(k);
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
    const deps: CategoryAgeRuleDependencies = {
      unitOfWork,
      ageRules: store,
      ageRuleRegions: new ConfigAgeRuleRegions(markets),
      audit,
      clock: new FixedClock(T0),
    };
    return {
      set: new CategoryAgeRuleSet(gate, deps),
      remove: new CategoryAgeRuleRemove(gate, deps),
      read: new CategoryAgeRulesRead(gate, deps),
    };
  };

  beforeEach(() => {
    rows = new Map();
    audits = [];
    allowed = [CATALOG_CATEGORY_TREE_EDIT.key, CATALOG_CATEGORY_TREE_VIEW.key];
  });

  it('declares the keys', () => {
    expect(CategoryAgeRuleSet.access.rule).toEqual({
      kind: 'permissions',
      allOf: [CATALOG_CATEGORY_TREE_EDIT.key],
    });
    expect(CategoryAgeRuleRemove.access.rule).toEqual({
      kind: 'permissions',
      allOf: [CATALOG_CATEGORY_TREE_EDIT.key],
    });
    expect(CategoryAgeRulesRead.access.rule).toEqual({
      kind: 'permissions',
      allOf: [CATALOG_CATEGORY_TREE_VIEW.key],
    });
  });

  it('refuses without the key, for a seller and in an acting-as session', async () => {
    const { set, read } = build();
    const input = { categoryId: cat(1), minimumAge: 18 };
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
    expect(rows.size).toBe(0);
    expect(audits).toHaveLength(0);
  });

  it('sets a whole-Market rule, replaces it, and audits only a real change', async () => {
    const { set } = build();
    const first = await set.execute(context(), { categoryId: cat(1), minimumAge: 18 });
    expect(first).toMatchObject({ ok: true });
    if (!first.ok) throw new Error('unreachable');
    expect(first.value.own).toEqual([
      { regionCode: null, minimumAge: 18, categoryId: cat(1), inherited: false },
    ]);
    expect(audits).toHaveLength(1);
    // The same age again writes no second audit row.
    await set.execute(context(), { categoryId: cat(1), regionCode: null, minimumAge: 18 });
    expect(audits).toHaveLength(1);
    await set.execute(context(), { categoryId: cat(1), minimumAge: 21 });
    expect(audits).toHaveLength(2);
    expect(rows.get(key(cat(1), null))).toBe(21);
  });

  it('accepts only the Market regions and the listed ages; the input is closed', async () => {
    const { set } = build();
    const base = { categoryId: cat(1), minimumAge: 18 };
    const unknown = await set.execute(context(), { ...base, regionCode: 'XXX' });
    expect(unknown).toEqual({ ok: false, error: { code: 'age-rule.region-unknown' } });
    expect(await set.execute(context(), { ...base, minimumAge: 17 })).toMatchObject({
      ok: false,
      error: { code: 'validation.failed' },
    });
    expect(await set.execute(context(), { ...base, extra: 1 })).toMatchObject({
      ok: false,
      error: { code: 'validation.failed' },
    });
    if (regions.length > 0) {
      expect(await set.execute(context(), { ...base, regionCode: region })).toMatchObject({
        ok: true,
      });
    } else {
      // A Market with no regions takes the whole-Market rule only.
      expect(await set.execute(context(), { ...base, regionCode: 'QLD' })).toEqual({
        ok: false,
        error: { code: 'age-rule.region-unknown' },
      });
    }
    expect(rows.size).toBe(regions.length > 0 ? 1 : 0);
  });

  it('refuses an unknown, malformed, hidden-ok and archived category', async () => {
    const { set } = build();
    expect(await set.execute(context(), { categoryId: cat(40), minimumAge: 18 })).toEqual({
      ok: false,
      error: { code: 'category.not-found' },
    });
    expect(await set.execute(context(), { categoryId: 'nope', minimumAge: 18 })).toEqual({
      ok: false,
      error: { code: 'category.not-found' },
    });
    expect(await set.execute(context(), { categoryId: cat(4), minimumAge: 18 })).toMatchObject({
      ok: true,
    });
    expect(await set.execute(context(), { categoryId: cat(5), minimumAge: 18 })).toEqual({
      ok: false,
      error: { code: 'category.not-editable' },
    });
  });

  it('a product inherits the rules of its ancestors, the highest age per region', async () => {
    const { set, read } = build();
    await set.execute(context(), { categoryId: cat(1), minimumAge: 18 });
    await set.execute(context(), { categoryId: cat(3), minimumAge: 21 });
    const answer = await read.execute(context(), { categoryId: cat(3) });
    if (!answer.ok) throw new Error('read failed');
    expect(answer.value.regions).toEqual(regions);
    expect(answer.value.own).toEqual([
      { regionCode: null, minimumAge: 21, categoryId: cat(3), inherited: false },
    ]);
    expect(answer.value.effective).toEqual([
      { regionCode: null, minimumAge: 21, categoryId: cat(3), inherited: false },
    ]);
    const middle = await read.execute(context(), { categoryId: cat(2) });
    if (!middle.ok) throw new Error('read failed');
    expect(middle.value.own).toEqual([]);
    expect(middle.value.effective).toEqual([
      { regionCode: null, minimumAge: 18, categoryId: cat(1), inherited: true },
    ]);
  });

  it('removes only the category own rule and says nothing when there is none', async () => {
    const { set, remove } = build();
    await set.execute(context(), { categoryId: cat(1), minimumAge: 18 });
    await set.execute(context(), { categoryId: cat(2), minimumAge: 21 });
    const auditsBefore = audits.length;
    const none = await remove.execute(context(), { categoryId: cat(3) });
    expect(none).toMatchObject({ ok: true });
    expect(audits).toHaveLength(auditsBefore);
    const removed = await remove.execute(context(), { categoryId: cat(2), regionCode: null });
    if (!removed.ok) throw new Error('remove failed');
    expect(audits).toHaveLength(auditsBefore + 1);
    expect(removed.value.own).toEqual([]);
    expect(removed.value.effective).toEqual([
      { regionCode: null, minimumAge: 18, categoryId: cat(1), inherited: true },
    ]);
  });

  it('keeps a Market boundary', async () => {
    const { read } = build();
    const foreign = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');
    const result = await read.execute(
      testCallContext(
        foreign,
        testAuthenticatedActor(foreign, {
          population: 'admin',
          accountId: ADMIN as never,
          sessionId: '01990000-0000-7000-8000-0000000000a2' as never,
          sellerId: null,
        }),
      ),
      { categoryId: cat(1) },
    );
    expect(result).toEqual({ ok: false, error: { code: 'category.not-found' } });
  });
});
