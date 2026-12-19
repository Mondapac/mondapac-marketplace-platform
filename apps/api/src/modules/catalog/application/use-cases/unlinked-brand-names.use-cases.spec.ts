import { Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, Id, MarketContext, Result } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import {
  brandState,
  MemoryBrands,
  MemoryUnlinkedBrandNames,
} from '../../../../../test/support/catalog-brand-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../../test/support/test-config';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import type { AuthorisationCheck } from '../../../../platform/authz';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { CATALOG_BRAND_EDIT, CATALOG_BRAND_READ } from '../../contracts/permissions';
import { UnlinkedBrandNameLink } from './unlinked-brand-name-link.use-case';
import { UnlinkedBrandNamesIgnore } from './unlinked-brand-names-ignore.use-case';
import { UnlinkedBrandNamesList } from './unlinked-brand-names-list.use-case';

// Brands v2 phase 3 (the Unlinked names page): the grouped list with its view, search, switch,
// sort and closest brand; Link to (aliases added, products linked); Ignore and Stop ignoring.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-12-19T10:00:00Z');
const id = (n: number) =>
  `01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}` as Id<'Brand'>;

describe.each(['AU', 'ZZ'] as const)('unlinked brand names in market %s', (code) => {
  const market: MarketContext = testMarketContext(code, 'default');
  const admin = (): CallContext =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'admin',
        accountId: '01990000-0000-7000-8000-0000000000a1' as never,
        sessionId: '01990000-0000-7000-8000-0000000000a2' as never,
        sellerId: null,
      }),
    );

  let brands: MemoryBrands;
  let store: MemoryUnlinkedBrandNames;
  let audits: AuditEntry[];
  let granted: string[];
  const check: AuthorisationCheck = {
    check: (_context, declaration) =>
      Promise.resolve(
        declaration.rule.kind === 'permissions' &&
          declaration.rule.allOf.every((key) => granted.includes(key))
          ? { allowed: true }
          : { allowed: false, denial: { code: 'access.denied' } },
      ),
  };
  const unitOfWork = {
    run: <T, E>(_m: MarketContext, work: () => Promise<Result<T, E>>) => work(),
  } as unknown as UnitOfWork;
  const audit: AuditWriter = {
    record: (_c, entry) => {
      audits.push(entry);
      return Promise.resolve();
    },
  };
  const clock = new FixedClock(T0);

  const build = () => {
    const gate = createUseCaseGate(markets, check);
    return {
      list: new UnlinkedBrandNamesList(gate, {
        unitOfWork,
        unlinkedNames: store,
        brandEditProbe: {
          execute: () =>
            Promise.resolve(
              granted.includes(CATALOG_BRAND_EDIT.key)
                ? { ok: true as const, value: undefined }
                : { ok: false as const, error: { code: 'access.denied' as const } },
            ),
        },
      }),
      link: new UnlinkedBrandNameLink(gate, {
        unitOfWork,
        brands,
        unlinkedNames: store,
        clock,
        audit,
      }),
      ignore: new UnlinkedBrandNamesIgnore(gate, {
        unitOfWork,
        unlinkedNames: store,
        ids: new SequenceIdGenerator(clock),
        clock,
        audit,
      }),
    };
  };

  beforeEach(() => {
    brands = new MemoryBrands();
    store = new MemoryUnlinkedBrandNames();
    audits = [];
    granted = [CATALOG_BRAND_READ.key, CATALOG_BRAND_EDIT.key];
    store.products = [
      { text: 'nestle co', seller: 's1', brandId: null },
      { text: 'Nestle Co', seller: 's2', brandId: null },
      { text: 'Nestle Co', seller: 's2', brandId: null },
      { text: 'NESTLE CO.', seller: 's3', brandId: null },
      { text: 'Zaytoon Farm', seller: 's1', brandId: null },
      { text: 'Zaytoon Farm', seller: 's1', brandId: null },
      { text: 'No brand', seller: null, brandId: null },
    ];
  });

  it('lists one row per name key, most products first, with spellings and the closest brand', async () => {
    const nestle = brandState(id(1), 'Nestlé');
    store.closest.set('nestleco', nestle);
    const result = await build().list.execute(admin(), {});
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.items.map((row) => [row.name, row.productCount, row.sellerCount])).toEqual([
      ['Nestle Co', 4, 3],
      ['Zaytoon Farm', 2, 1],
      ['No brand', 1, 0],
    ]);
    expect(result.value.items[0]!.spellings.map((one) => one.text)).toEqual([
      'Nestle Co',
      'NESTLE CO.',
      'nestle co',
    ]);
    expect(result.value.items[0]!.closestBrand?.name).toBe('Nestlé');
    expect(result.value.items[1]!.closestBrand).toBeNull();
    expect(result.value.items[0]!.actions).toEqual(['link', 'ignore']);
    expect(result.value).toMatchObject({ total: 3, openCount: 3, capped: false });
  });

  it('filters by search text and by several sellers, and sorts by name', async () => {
    const { list } = build();
    const search = await list.execute(admin(), { q: 'zayt' });
    expect(search.ok && search.value.items.map((row) => row.nameKey)).toEqual(['zaytoonfarm']);
    const several = await list.execute(admin(), { onlyFromSeveralSellers: 'true' });
    expect(several.ok && several.value.items.map((row) => row.nameKey)).toEqual(['nestleco']);
    const byName = await list.execute(admin(), { sort: 'name' });
    expect(byName.ok && byName.value.items.map((row) => row.name)).toEqual([
      'Nestle Co',
      'No brand',
      'Zaytoon Farm',
    ]);
    const bad = await list.execute(admin(), { view: 'archived' });
    expect(bad.ok).toBe(false);
  });

  it('reads without edit actions for a reader, and refuses a caller without the read key', async () => {
    granted = [CATALOG_BRAND_READ.key];
    const read = await build().list.execute(admin(), {});
    expect(read.ok && read.value.items[0]!.actions).toEqual([]);
    granted = [];
    const denied = await build().list.execute(admin(), {});
    expect(denied.ok).toBe(false);
  });

  it('links a name: the other spellings become aliases and the products move to the brand', async () => {
    const nestle = brandState(id(1), 'Nestle Co');
    brands.seed(nestle);
    const result = await build().link.execute(admin(), {
      nameKey: 'nestleco',
      brandId: nestle.id,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // "Nestle Co" and "nestle co" are the brand's own name; only "NESTLE CO." is new.
    expect(result.value.aliasesAdded).toEqual(['NESTLE CO.']);
    expect(result.value.productsLinked).toBe(4);
    expect(await brands.aliasesOf(market, nestle.id)).toEqual(['NESTLE CO.']);
    expect(result.value.brand.version).toBe(2);
    expect(audits.map((entry) => [entry.action, entry.after])).toEqual([
      ['catalog.brand.aliases-changed', { added: 1, removed: 0, productsLinked: 4 }],
    ]);
    const again = await build().link.execute(admin(), {
      nameKey: 'nestleco',
      brandId: nestle.id,
    });
    expect(!again.ok && again.error.code).toBe('brand-name.not-found');
  });

  it('refuses a brand that is not active, a spelling another brand holds and the alias limit', async () => {
    const draft = brandState(id(2), 'Zaytoon', { status: 'draft' });
    brands.seed(draft);
    const notActive = await build().link.execute(admin(), {
      nameKey: 'zaytoonfarm',
      brandId: draft.id,
    });
    expect(!notActive.ok && notActive.error.code).toBe('brand.not-active');

    const target = brandState(id(3), 'Zaytoon Farms');
    const holder = brandState(id(4), 'Zaytoon Farm', { status: 'draft' });
    brands.seed(target);
    brands.seed(holder);
    const taken = await build().link.execute(admin(), {
      nameKey: 'zaytoonfarm',
      brandId: target.id,
    });
    expect(!taken.ok && taken.error).toMatchObject({
      code: 'brand.alias-taken',
      alias: 'Zaytoon Farm',
    });

    const full = brandState(id(5), 'Full');
    brands.seed(full);
    for (let n = 0; n < 20; n += 1) brands.seedAlias(full.id, `Full ${n}`);
    const limit = await build().link.execute(admin(), { nameKey: 'nobrand', brandId: full.id });
    expect(!limit.ok && limit.error).toEqual({ code: 'brand.alias-limit', max: 20 });
    expect(store.products.every((one) => one.brandId === null)).toBe(true);

    const badKey = await build().link.execute(admin(), { nameKey: 'No Brand', brandId: full.id });
    expect(!badKey.ok && badKey.error.code).toBe('validation.failed');
  });

  it('ignores names, moves them to the Ignored view, and brings them back', async () => {
    const { ignore, list } = build();
    const done = await ignore.execute(admin(), { ignored: true, nameKeys: ['nobrand', 'nobrand'] });
    expect(done.ok && done.value).toEqual({ changed: 1, skipped: 0 });
    const open = await list.execute(admin(), {});
    expect(open.ok && open.value.items.map((row) => row.nameKey)).toEqual([
      'nestleco',
      'zaytoonfarm',
    ]);
    expect(open.ok && open.value.openCount).toBe(2);
    const set = await list.execute(admin(), { view: 'ignored' });
    expect(set.ok && set.value.items.map((row) => [row.nameKey, row.actions])).toEqual([
      ['nobrand', ['link', 'unignore']],
    ]);
    expect(audits.map((entry) => [entry.action, entry.after])).toEqual([
      ['catalog.brand-name.ignored', { productCount: 1 }],
    ]);

    const twice = await ignore.execute(admin(), { ignored: true, nameKeys: ['nobrand'] });
    expect(twice.ok && twice.value).toEqual({ changed: 0, skipped: 1 });

    const back = await ignore.execute(admin(), { ignored: false, selector: { q: 'brand' } });
    expect(back.ok && back.value).toEqual({ changed: 1, skipped: 0 });
    expect(store.ignoredRows.size).toBe(0);
  });

  it('ignores every row the selector matches, and refuses a body that names both or neither', async () => {
    const { ignore } = build();
    const all = await ignore.execute(admin(), {
      ignored: true,
      selector: { onlyFromSeveralSellers: true },
    });
    expect(all.ok && all.value).toEqual({ changed: 1, skipped: 0 });
    expect([...store.ignoredRows.keys()]).toEqual(['nestleco']);
    const both = await ignore.execute(admin(), { ignored: true, nameKeys: ['x'], selector: {} });
    expect(both.ok).toBe(false);
    const neither = await ignore.execute(admin(), { ignored: true });
    expect(neither.ok).toBe(false);
    const wrongView = await ignore.execute(admin(), {
      ignored: true,
      selector: { view: 'ignored' },
    });
    expect(wrongView.ok).toBe(false);
  });
});
