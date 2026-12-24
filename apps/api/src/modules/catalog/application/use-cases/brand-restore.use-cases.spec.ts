import type { AuditEntry, CallContext, Id, MarketContext, Result } from '@mondapac/shared-kernel';
import { Temporal } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import {
  brandState,
  MemoryBrandMerges,
  MemoryBrands,
} from '../../../../../test/support/catalog-brand-fakes';
import { RecordingOutbox } from '../../../../../test/support/catalog-tag-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../../test/support/test-config';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import type { AuthorisationCheck } from '../../../../platform/authz';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { CATALOG_BRAND_EDIT, CATALOG_BRAND_READ } from '../../contracts/permissions';
import { BrandArchiveImpact } from './brand-archive-impact.use-case';
import { BrandArchive } from './brand-archive.use-case';
import { BrandRestore } from './brand-restore.use-case';
import { ReleaseArchivedBrandProducts } from './release-archived-brand-products.use-case';

// Brands upgrade PR 2.3 (design admin/brands-upgrade v3 section 6): an archive asks what happens to
// the brand's products and frees its spellings; a Restore brings the brand back with them while
// they are still free; the release job clears the products an archive could not reach. The SQL is
// proved in test/db/catalog-brand-archive.db-spec.ts.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-12-24T10:00:00Z');
const ADMIN = '01990000-0000-7000-8000-0000000000a1' as Id<'Account'>;
const SELLER = '01990000-0000-7000-8000-0000000000a3' as Id<'Seller'>;
const id = (n: number) =>
  `01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}` as Id<'Brand'>;
const [A, B, P] = [id(1), id(2), id(3)];

describe.each(['AU', 'ZZ'] as const)('brand archive and restore in market %s', (code) => {
  const market: MarketContext = testMarketContext(code, 'default');
  const other: MarketContext = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');
  const context = (): CallContext =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'admin',
        accountId: ADMIN,
        sessionId: '01990000-0000-7000-8000-0000000000a2' as never,
        sellerId: null,
      }),
    );
  let brands: MemoryBrands;
  let audits: AuditEntry[];
  let outbox: RecordingOutbox;
  let granted: string[];
  const check: AuthorisationCheck = {
    check: (_c, declaration) =>
      Promise.resolve(
        declaration.rule.kind === 'system' ||
          (declaration.rule.kind === 'permissions' &&
            declaration.rule.allOf.every((key) => granted.includes(key)))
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

  const build = () => {
    const gate = createUseCaseGate(markets, check);
    const merges = new MemoryBrandMerges(brands);
    const deps = { unitOfWork, brands, clock: new FixedClock(T0), audit, outbox };
    return {
      archive: new BrandArchive(gate, { ...deps, merges }),
      restore: new BrandRestore(gate, deps),
      impact: new BrandArchiveImpact(gate, { unitOfWork, merges }),
      release: new ReleaseArchivedBrandProducts(gate, { unitOfWork, brands }),
    };
  };
  const stateOf = (brandId: string) => brands.brands.get(brandId)!;

  beforeEach(() => {
    brands = new MemoryBrands();
    audits = [];
    outbox = new RecordingOutbox();
    granted = [CATALOG_BRAND_EDIT.key, CATALOG_BRAND_READ.key];
    brands.seed(brandState(A, 'Cedar Kitchen', { approvedBy: ADMIN }));
    brands.seed(brandState(B, 'Cedar House'));
    brands.seedAlias(A, 'Cedar Kitchens');
    brands.productCounts.set(`${code}:${A}`, 14);
    brands.sellerCounts.set(`${code}:${A}`, 3);
  });

  const archived = async () => {
    const answer = await build().archive.execute(context(), {
      brandId: A,
      version: 1,
      reason: 'Closed',
      products: 'unlink',
    });
    if (!answer.ok) throw new Error(answer.error.code);
    return answer.value;
  };

  it('refuses to archive a brand with products until the admin says what happens to them', async () => {
    const answer = await build().archive.execute(context(), { brandId: A, version: 1 });
    expect(answer).toEqual({
      ok: false,
      error: { code: 'brand.products-choice-required', products: 14, sellers: 3 },
    });
    for (const [products, problem] of [
      ['move', 'unknown'],
      [true, 'type'],
    ]) {
      const bad = await build().archive.execute(context(), { brandId: A, version: 1, products });
      expect(!bad.ok && bad.error).toEqual({
        code: 'validation.failed',
        fields: [{ path: 'products', code: problem }],
      });
    }
    expect(stateOf(A).status).toBe('active');
    expect(audits).toHaveLength(0);
  });

  it('counts the products of the request Market only', async () => {
    brands.productCounts.clear();
    brands.productCounts.set(`${other.marketId}:${A}`, 5);
    const answer = await build().archive.execute(context(), { brandId: A, version: 1 });
    expect(answer.ok && answer.value.productsUnlinked).toBe(0);
    expect(brands.productCounts.get(`${other.marketId}:${A}`)).toBe(5);
  });

  it('leaves the products without a brand and frees the spellings', async () => {
    expect(await archived()).toMatchObject({
      brand: { status: 'archived', version: 2 },
      productsUnlinked: 14,
      spellingsFreed: 1,
    });
    expect(await brands.aliasesOf(market, A)).toEqual([]);
    expect(await brands.asideAliasesOf(market, A)).toEqual(['Cedar Kitchens']);
    expect(audits[0]).toMatchObject({
      action: 'catalog.brand.archived',
      after: { reasonGiven: true, productsUnlinked: 14, spellingsFreed: 1 },
    });
  });

  it('restores the brand with its spellings and says what waits under Unlinked names', async () => {
    await archived();
    const answer = await build().restore.execute(context(), { brandId: A, version: 2 });
    expect(answer.ok && answer.value).toMatchObject({
      brand: { status: 'active', version: 3 },
      spellingsBack: 1,
      unlinked: { products: 14, names: 1 },
    });
    expect(stateOf(A).archiveReason).toBeNull();
    expect(await brands.aliasesOf(market, A)).toEqual(['Cedar Kitchens']);
    // The products stay without a brand.
    expect(brands.productCounts.get(`${code}:${A}`)).toBeUndefined();
    expect(audits[1]).toMatchObject({
      action: 'catalog.brand.restored',
      targetId: A,
      before: { status: 'archived' },
      after: { status: 'active', spellingsBack: 1 },
    });
    expect(outbox.appended).toHaveLength(0);
  });

  it('refuses while another brand has the name or a spelling, and names that brand', async () => {
    await archived();
    brands.seedAlias(B, 'cedar kitchen');
    const name = await build().restore.execute(context(), { brandId: A, version: 2 });
    expect(!name.ok && name.error).toMatchObject({
      code: 'brand.alias-taken',
      alias: 'Cedar Kitchen',
      brands: [{ id: B, name: 'Cedar House' }],
    });
    await brands.removeAliases(market, B, ['cedar kitchen']);
    brands.seedAlias(B, 'CEDAR KITCHENS');
    const spelling = await build().restore.execute(context(), { brandId: A, version: 2 });
    expect(!spelling.ok && spelling.error).toMatchObject({
      code: 'brand.alias-taken',
      alias: 'Cedar Kitchens',
    });
    expect(stateOf(A).status).toBe('archived');
  });

  it('puts a turned-down proposal back under review and tells its seller, within the limit', async () => {
    brands.seed(
      brandState(P, 'Kiri Tea', { status: 'archived', proposedBySellerId: SELLER, version: 2 }),
    );
    for (let n = 10; n < 15; n += 1) {
      brands.seed(
        brandState(id(n), `Waiting ${n}`, { status: 'draft', proposedBySellerId: SELLER }),
      );
    }
    const full = await build().restore.execute(context(), { brandId: P, version: 2 });
    expect(full).toEqual({ ok: false, error: { code: 'brand.proposal-limit', max: 5 } });
    expect(outbox.appended).toHaveLength(0);

    brands.brands.delete(id(14));
    const answer = await build().restore.execute(context(), { brandId: P, version: 2 });
    expect(answer.ok && answer.value.brand.status).toBe('draft');
    expect(
      outbox.appended.map((event) => [event.type, event.payload, event.aggregateVersion]),
    ).toEqual([['catalog.brand-proposal-reopened.v1', { brandId: P, sellerId: SELLER }, 3]]);
  });

  it('refuses a live brand, a merged brand, a stale version and an unknown id', async () => {
    const restore = async (brandId: string, version: number) => {
      const answer = await build().restore.execute(context(), { brandId, version });
      return answer.ok ? 'ok' : answer.error.code;
    };
    expect(await restore(A, 1)).toBe('brand.not-archived');
    brands.seed(brandState(P, 'Merged', { status: 'archived', mergedIntoId: A }));
    expect(await restore(P, 1)).toBe('brand.restore-merged');
    expect(await restore(P, 7)).toBe('conflict.stale');
    expect(await restore('nope', 1)).toBe('brand.not-found');
    expect(await restore(id(99), 1)).toBe('brand.not-found');
    granted = [CATALOG_BRAND_READ.key];
    expect(await restore(P, 1)).toBe('access.denied');
  });

  it('counts products and sellers for the archive question', async () => {
    const answer = await build().impact.execute(context(), { brandIds: `${A},${B}` });
    expect(answer).toEqual({
      ok: true,
      value: {
        brands: [
          { id: A, products: 14, sellers: 3 },
          { id: B, products: 0, sellers: 0 },
        ],
        totals: { products: 14, sellers: 3 },
      },
    });
    for (const [brandIds, problem] of [
      ['', { path: 'brandIds', code: 'required' }],
      [`${A},x`, { path: 'brandIds.1', code: 'format' }],
      [`${A},${A}`, { path: 'brandIds.1', code: 'duplicate' }],
      [Array.from({ length: 51 }, () => A).join(','), { path: 'brandIds', code: 'too-many' }],
    ] as const) {
      const bad = await build().impact.execute(context(), { brandIds });
      expect(!bad.ok && bad.error).toEqual({ code: 'validation.failed', fields: [problem] });
    }
  });

  it('releases the products of archived brands, not those of a merged one, as the system only', async () => {
    brands.seed(brandState(A, 'Cedar Kitchen', { status: 'archived' }));
    brands.seed(brandState(P, 'Merged', { status: 'archived', mergedIntoId: B }));
    brands.productCounts.set(`${code}:${P}`, 2);
    brands.productCounts.set(`${code}:${B}`, 1);
    const system = testCallContext(market, 'system');
    expect(await build().release.execute(system, {})).toEqual({
      ok: true,
      value: { released: 14 },
    });
    expect(await build().release.execute(system, {})).toEqual({ ok: true, value: { released: 0 } });
    expect(brands.productCounts.get(`${code}:${P}`)).toBe(2);
    expect(brands.productCounts.get(`${code}:${B}`)).toBe(1);
    const admin = await build().release.execute(context(), {});
    expect(!admin.ok && admin.error.code).toBe('access.denied');
  });
});
