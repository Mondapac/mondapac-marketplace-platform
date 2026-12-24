import { ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext, Result } from '@mondapac/shared-kernel';
import {
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { brandState, MemoryBrands } from '../../../../../test/support/catalog-brand-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../../test/support/test-config';
import type {
  AuditTrailReader,
  AuditTrailRow,
  AuditTrailScope,
} from '../../../../platform/audit/audit-trail-reader';
import type { ChangeActorSource } from '../../../../platform/audit/change-trail';
import type { AuthorisationCheck } from '../../../../platform/authz';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { CATALOG_BRAND_READ } from '../../contracts/permissions';
import { MAX_AUDIT_TRAIL_ACTIONS } from '../../../../platform/audit/audit-trail-reader';
import { CATALOG_AUDIT_ACTIONS, CATALOG_BRAND_TARGET } from '../../domain/audit';
import { BRAND_HISTORY_ACTIONS, BrandHistory, brandHistoryFacts } from './brand-history.use-case';

// Brands v2 phase 5: the brand page's History card, read from the brand's own audit rows.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const BRAND = '01990000-0000-7000-8000-0000000000c1' as Id<'Brand'>;
const OTHER = '01990000-0000-7000-8000-0000000000c9' as Id<'Brand'>;
const ADMIN = '01990000-0000-7000-8000-0000000000a1';
const FORMER = '01990000-0000-7000-8000-0000000000a9';
const SELLER_ACCOUNT = '01990000-0000-7000-8000-0000000000b1';
const rowId = (n: number) => `01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;

const row = (
  n: number,
  action: string,
  after: unknown,
  extra: Partial<AuditTrailRow> = {},
): AuditTrailRow => ({
  id: rowId(n),
  occurredAt: Temporal.Instant.from(`2026-12-${String(10 + n).padStart(2, '0')}T01:00:00Z`),
  actorType: 'USER',
  actorId: ADMIN,
  before: null,
  after,
  action,
  targetId: BRAND,
  ...extra,
});

/** Newest first, as the reader answers. */
const ROWS: readonly AuditTrailRow[] = [
  row(6, 'catalog.brand.merged', { sourceCount: 2, productsMoved: 14, aliasesAdded: 2 }),
  row(
    5,
    'catalog.brand.edited',
    {
      status: 'active',
      nameChanged: true,
      slugChanged: false,
      summaryChanged: true,
      originCountryChanged: false,
      imagesChanged: true,
    },
    { before: { status: 'active' }, actorId: FORMER },
  ),
  row(4, 'catalog.brand.aliases-changed', { added: 2, removed: 1, productsLinked: 7 }),
  row(
    3,
    'catalog.brand.approved',
    { status: 'active', proposedBySeller: true },
    {
      before: { status: 'draft' },
    },
  ),
  row(
    2,
    'catalog.brand.proposed',
    { status: 'draft', origin: 'seller' },
    {
      actorId: SELLER_ACCOUNT,
    },
  ),
  row(
    1,
    'catalog.brand.created',
    { status: 'active', origin: 'admin' },
    {
      actorType: 'SYSTEM',
      actorId: null,
    },
  ),
];

class FakeTrail implements AuditTrailReader {
  readonly scopes: AuditTrailScope[] = [];
  history(): never {
    throw new Error('not used');
  }
  historyOf(
    _market: MarketContext,
    scope: AuditTrailScope,
  ): Promise<Result<readonly AuditTrailRow[], { readonly code: 'cursor.unknown' }>> {
    this.scopes.push(scope);
    const mine = ROWS.filter((r) => r.targetId === scope.targetId);
    let start = 0;
    if (scope.after !== null) {
      start = mine.findIndex((r) => r.id === scope.after) + 1;
      if (start === 0) return Promise.resolve({ ok: false, error: { code: 'cursor.unknown' } });
    }
    return Promise.resolve(ok(mine.slice(start, start + scope.limit)));
  }
}

describe.each(['AU', 'ZZ'] as const)('brand history in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const context = (population: 'admin' | 'seller' = 'admin'): CallContext =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId: ADMIN as never,
        sessionId: '01990000-0000-7000-8000-0000000000a2' as never,
        sellerId:
          population === 'seller' ? ('01990000-0000-7000-8000-0000000000b3' as never) : null,
      }),
    );
  let granted: string[];
  let trail: FakeTrail;
  let asked: string[][];
  let actorsFail: boolean;
  const check: AuthorisationCheck = {
    check: (_c, declaration) =>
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
  const actors: ChangeActorSource = {
    labelsOf: (_c, ids) => {
      asked.push([...ids]);
      if (actorsFail) return Promise.reject(new Error('identity down'));
      return Promise.resolve(
        new Map(
          ids.flatMap((accountId) =>
            accountId === ADMIN
              ? [[accountId, { kind: 'member' as const, displayName: 'Sara K.' }]]
              : [],
          ),
        ),
      );
    },
  };

  const make = () => {
    const brands = new MemoryBrands();
    brands.seed(brandState(BRAND, 'Nestlé'));
    return new BrandHistory(createUseCaseGate(markets, check), {
      unitOfWork,
      brandReader: brands,
      auditTrail: trail,
      actors,
    });
  };

  beforeEach(() => {
    granted = [CATALOG_BRAND_READ.key];
    trail = new FakeTrail();
    asked = [];
    actorsFail = false;
  });

  it('words every row with codes, flags and counts, newest first, and names admins', async () => {
    const result = await make().execute(context(), { brandId: BRAND });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(trail.scopes[0]?.actions).toHaveLength(11);
    expect(trail.scopes[0]).toMatchObject({ targetId: BRAND, after: null, limit: 21 });
    expect(result.value.next).toBeNull();
    const [merged, edited, aliases, approved, proposed, created] = result.value.items;
    expect(merged).toMatchObject({
      action: 'merged',
      by: { kind: 'member', displayName: 'Sara K.' },
      counts: { sourceCount: 2, productsMoved: 14, aliasesAdded: 2 },
      status: null,
      changed: [],
    });
    expect(edited).toMatchObject({
      action: 'edited',
      by: { kind: 'member', displayName: null },
      changed: ['name', 'summary', 'pictures'],
      status: { before: 'active', after: 'active' },
    });
    expect(aliases?.counts).toEqual({ added: 2, removed: 1, productsLinked: 7 });
    expect(approved).toMatchObject({
      proposedBySeller: true,
      status: { before: 'draft', after: 'active' },
    });
    expect(proposed?.by).toEqual({ kind: 'seller', displayName: null });
    expect(created?.by).toEqual({ kind: 'system', displayName: null });
    expect(created?.at).toBe('2026-12-11T01:00:00Z');
    // The seller's account is never sent to identity for a name.
    expect(asked.flat()).not.toContain(SELLER_ACCOUNT);
  });

  it('pages by the last row id', async () => {
    const first = await make().execute(context(), { brandId: BRAND, limit: 2 });
    expect(first.ok && first.value.items.map((i) => i.action)).toEqual(['merged', 'edited']);
    const next = first.ok ? first.value.next : null;
    expect(next).toBe(rowId(5));
    const second = await make().execute(context(), { brandId: BRAND, limit: 2, after: next });
    expect(second.ok && second.value.items.map((i) => i.action)).toEqual([
      'aliases-changed',
      'approved',
    ]);
  });

  it('refuses a bad limit, a bad or unknown cursor and an unknown brand', async () => {
    const use = make();
    for (const limit of [0, 51, 1.5, '20']) {
      const result = await use.execute(context(), { brandId: BRAND, limit });
      expect(!result.ok && result.error.code).toBe('validation.failed');
    }
    const bad = await use.execute(context(), { brandId: BRAND, after: 'x' });
    expect(!bad.ok && bad.error).toEqual({
      code: 'validation.failed',
      fields: [{ path: 'after', code: 'format' }],
    });
    const unknown = await use.execute(context(), { brandId: BRAND, after: rowId(99) });
    expect(!unknown.ok && unknown.error).toEqual({
      code: 'validation.failed',
      fields: [{ path: 'after', code: 'unknown' }],
    });
    for (const brandId of [OTHER, 'nope']) {
      const missing = await use.execute(context(), { brandId });
      expect(!missing.ok && missing.error.code).toBe('brand.not-found');
    }
  });

  it('needs catalog.brand.read and an admin, and fails closed when names cannot be read', async () => {
    granted = [];
    const denied = await make().execute(context(), { brandId: BRAND });
    expect(!denied.ok && denied.error.code).toBe('access.denied');
    granted = [CATALOG_BRAND_READ.key];
    const seller = await make().execute(context('seller'), { brandId: BRAND });
    expect(!seller.ok && seller.error.code).toBe('access.denied');
    actorsFail = true;
    const down = await make().execute(context(), { brandId: BRAND });
    expect(!down.ok && down.error.code).toBe('access.unavailable');
  });
});

describe('the brand history scope', () => {
  it("names catalog's own brand actions only, within the audit reader's limit", () => {
    const actions = Object.keys(BRAND_HISTORY_ACTIONS);
    expect(actions.length).toBeLessThanOrEqual(MAX_AUDIT_TRAIL_ACTIONS);
    for (const action of actions) {
      const definition = CATALOG_AUDIT_ACTIONS.find((entry) => entry.action === action);
      expect(definition?.targetType).toBe(CATALOG_BRAND_TARGET);
    }
  });
});

describe('brandHistoryFacts', () => {
  it('reads only the declared keys and drops what is malformed', () => {
    expect(
      brandHistoryFacts({
        action: 'catalog.brand.archived',
        before: { status: 'draft' },
        after: { status: 'archived', reasonGiven: true, name: 'Secret' },
      }),
    ).toEqual({
      action: 'archived',
      status: { before: 'draft', after: 'archived' },
      changed: [],
      counts: {},
      reasonGiven: true,
      proposedBySeller: null,
      undo: null,
    });
    // Brands upgrade PR 2.3: an archive counts what it set free, and a Restore.
    expect(
      brandHistoryFacts({
        action: 'catalog.brand.archived',
        before: { status: 'active' },
        after: { status: 'archived', reasonGiven: false, productsUnlinked: 14, spellingsFreed: 2 },
      })?.counts,
    ).toEqual({ productsUnlinked: 14, spellingsFreed: 2 });
    expect(
      brandHistoryFacts({
        action: 'catalog.brand.restored',
        before: { status: 'archived' },
        after: { status: 'draft', spellingsBack: 1 },
      }),
    ).toMatchObject({
      action: 'restored',
      status: { before: 'archived', after: 'draft' },
      counts: { spellingsBack: 1 },
      reasonGiven: null,
    });
    // Brands upgrade PR 2.1: the source's own merge row and an Undo on either brand.
    expect(
      brandHistoryFacts({
        action: 'catalog.brand.merged-into',
        before: { status: 'draft' },
        after: { status: 'archived', productsMoved: 4 },
      }),
    ).toMatchObject({
      action: 'merged-into',
      status: { before: 'draft', after: 'archived' },
      counts: { productsMoved: 4 },
      undo: null,
    });
    expect(
      brandHistoryFacts({
        action: 'catalog.brand.merge-undone',
        before: null,
        after: { side: 'source', productsBack: 9, productsKept: 2, brandBack: true },
      }),
    ).toMatchObject({
      action: 'merge-undone',
      status: null,
      counts: { productsBack: 9, productsKept: 2 },
      undo: { side: 'source', brandBack: true },
    });
    expect(
      brandHistoryFacts({
        action: 'catalog.brand.merged',
        before: null,
        after: { sourceCount: -1, productsMoved: 'x', aliasesAdded: 3 },
      })?.counts,
    ).toEqual({ aliasesAdded: 3 });
    // Brands upgrade PR 3.1: the page save names its further parts the same way.
    expect(
      brandHistoryFacts({
        action: 'catalog.brand.edited',
        before: { status: 'active' },
        after: { status: 'active', seoChanged: true, focusChanged: true, textsChanged: true },
      })?.changed,
    ).toEqual(['seo', 'headerFocus', 'translations']);
    expect(
      brandHistoryFacts({ action: 'catalog.brand-name.ignored', before: null, after: {} }),
    ).toBe(null);
  });
});
