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
import {
  ChangeActorsRefused,
  type ChangeActorSource,
} from '../../../../platform/audit/change-trail';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { Product, ProductState } from '../../domain/product';
import type {
  ProductRevisionHistoryReader,
  ProductRevisionHistoryRecord,
} from '../ports/product-revision-history.reader';
import { OwnProductRevisionHistory } from './own-product-revision-history.use-case';
import { ProductRevisionHistoryAdmin } from './product-revision-history.use-case';

// The revision history of one seller product (revision history phase 4) in memory, on both Market
// fixtures: the access rule, who may be named on each side (admins never named to a seller, the
// acting admin flagged only for admins), keyset paging with a total, and the not-found rules.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const ID = (n: number) => `01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
const PRODUCT = ID(0x100) as Id<'Product'>;
const SELLER = ID(0xa3) as Id<'Seller'>;
const ADMIN = ID(0xad);
const MEMBER = ID(0xbe);
const OTHER_ADMIN = ID(0xae);
const revisionId = (no: number) => ID(0x1000 + no) as Id<'ProductRevision'>;

function record(no: number, extra: Partial<ProductRevisionHistoryRecord> = {}) {
  return {
    revisionId: revisionId(no),
    revisionNo: no,
    kind: 'submission',
    authorKind: 'seller',
    authorAccountId: MEMBER,
    actingAdminAccountId: null,
    submittedAt: Temporal.Instant.from('2026-11-01T10:00:00Z').add({ hours: no }),
    sensitiveReasons: [],
    taxCorrection: null,
    decision: null,
    ...extra,
  } satisfies ProductRevisionHistoryRecord;
}

const CORRECTION = { fromTaxCode: 'zz_zero', toTaxCode: 'zz_standard', reason: 'Checked.' };

describe.each(['AU', 'ZZ'] as const)('product revision history in market %s', (code) => {
  const market: MarketContext = testMarketContext(code, 'default');
  const context = (population: 'admin' | 'seller', sellerId: string = SELLER): CallContext =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId: ID(0xa1) as never,
        sessionId: ID(0xa2) as never,
        sellerId: population === 'seller' ? (sellerId as never) : null,
      }),
    );

  let records: ProductRevisionHistoryRecord[];
  let state: Partial<ProductState> | null;
  let namingFails: boolean;
  let refusal: string | null;
  let asked: string[][];
  let pages: { below: number | null; limit: number }[];

  const reader: ProductRevisionHistoryReader = {
    page: (m, productId, below, limit) => {
      expect(m).toBe(market);
      expect(productId).toBe(PRODUCT);
      pages.push({ below, limit });
      const sorted = [...records]
        .sort((a, b) => b.revisionNo - a.revisionNo)
        .filter((row) => below === null || row.revisionNo < below);
      return Promise.resolve({ records: sorted.slice(0, limit), total: records.length });
    },
  };
  // Identity's rule in small: an admin asking names admins only; a seller asking names its own
  // member and sees an admin as platform.
  const actors: ChangeActorSource = {
    labelsOf: (asking, ids) => {
      asked.push([...ids]);
      if (namingFails) return Promise.reject(new Error('identity down'));
      if (refusal !== null) return Promise.reject(new ChangeActorsRefused(refusal));
      const admin = asking.actor.kind === 'authenticated' && asking.actor.population === 'admin';
      const labels = new Map<string, { kind: 'member' | 'platform'; displayName: string | null }>();
      for (const id of ids) {
        if (id === ADMIN) {
          labels.set(
            id,
            admin
              ? { kind: 'member', displayName: 'Sara K.' }
              : { kind: 'platform', displayName: null },
          );
        }
        if (id === MEMBER && !admin) labels.set(id, { kind: 'member', displayName: 'Ali R.' });
      }
      return Promise.resolve(labels);
    },
  };
  const check: AuthorisationCheck = { check: () => Promise.resolve({ allowed: true }) };
  const unitOfWork = {
    run: <T, E>(_m: MarketContext, work: () => Promise<Result<T, E>>) => work(),
  } as unknown as UnitOfWork;
  const products = {
    findById: (_m: MarketContext, id: Id<'Product'>) =>
      Promise.resolve(
        state === null || id !== PRODUCT
          ? null
          : ({ state: { id, ...state } } as unknown as Product),
      ),
  };
  const deps = () => ({ unitOfWork, products, revisionHistory: reader, actors });
  const admin = () => new ProductRevisionHistoryAdmin(createUseCaseGate(markets, check), deps());
  const own = () => new OwnProductRevisionHistory(createUseCaseGate(markets, check), deps());

  beforeEach(() => {
    namingFails = false;
    refusal = null;
    asked = [];
    pages = [];
    state = {
      scope: 'SELLER',
      ownerSellerId: SELLER,
      status: 'published',
      publishedRevisionId: revisionId(2),
      pendingRevisionId: revisionId(3),
    };
    records = [
      record(1, {
        decision: {
          outcome: 'changes-requested',
          publishKind: null,
          supersededCause: null,
          reasonCode: 'photos',
          decidedByKind: 'admin',
          decidedByAccountId: ADMIN,
          decidedAt: Temporal.Instant.from('2026-12-01T12:00:00Z'),
        },
      }),
      record(2, {
        authorKind: 'seller',
        actingAdminAccountId: OTHER_ADMIN,
        sensitiveReasons: ['name', 'primary-image'],
        decision: {
          outcome: 'published',
          publishKind: 'reviewed',
          supersededCause: null,
          reasonCode: null,
          decidedByKind: 'admin',
          decidedByAccountId: ADMIN,
          decidedAt: Temporal.Instant.from('2026-12-02T12:00:00Z'),
        },
      }),
      record(3, {
        kind: 'tax-override',
        authorKind: 'admin',
        authorAccountId: ADMIN,
        taxCorrection: CORRECTION,
      }),
    ];
  });

  it('lists newest first for an admin, naming admins and showing the shop as seller', async () => {
    const result = await admin().execute(context('admin'), { productId: PRODUCT });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const { items, next, total } = result.value;
    expect(items.map((item) => item.no)).toEqual([3, 2, 1]);
    expect(next).toBeNull();
    expect(total).toBe(3);
    expect(items[0]).toMatchObject({
      kind: 'tax-override',
      by: { kind: 'member', displayName: 'Sara K.' },
      actingAs: false,
      current: 'pending',
      decision: null,
      taxCorrection: CORRECTION,
    });
    // An admin acting as the seller is flagged; this one is no longer named (a former admin).
    expect(items[1]).toMatchObject({
      by: { kind: 'member', displayName: null },
      actingAs: true,
      reasons: ['name', 'primary-image'],
      current: 'published',
      decision: { outcome: 'published', by: { kind: 'member', displayName: 'Sara K.' } },
    });
    expect(items[2]).toMatchObject({
      by: { kind: 'seller', displayName: null },
      current: null,
      decision: { outcome: 'changes-requested', reasonCode: 'photos', at: '2026-12-01T12:00:00Z' },
    });
    // Seller accounts are never asked for on the admin side; account ids are never returned.
    expect(asked.flat()).not.toContain(MEMBER);
    expect(JSON.stringify(result.value)).not.toContain(ADMIN);
    expect(JSON.stringify(result.value)).not.toContain(OTHER_ADMIN);
  });

  it('never names an admin to the seller, and names its own member', async () => {
    const result = await own().execute(context('seller'), { productId: PRODUCT });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const [third, second, first] = result.value.items;
    expect(third?.by).toEqual({ kind: 'platform', displayName: null });
    // The seller reads what the correction changed and why.
    expect(third?.taxCorrection).toEqual(CORRECTION);
    expect(second?.taxCorrection).toBeNull();
    expect(second?.by).toEqual({ kind: 'platform', displayName: null });
    expect(second?.actingAs).toBe(false);
    expect(second?.decision?.by).toEqual({ kind: 'platform', displayName: null });
    expect(first?.by).toEqual({ kind: 'member', displayName: 'Ali R.' });
    // No admin id is even sent to identity from the seller side.
    expect(asked.flat()).toEqual([MEMBER]);
    expect(JSON.stringify(result.value)).not.toContain('Sara');
  });

  it('shows the team unnamed to a seller not approved yet, but still answers', async () => {
    refusal = 'access.seller-not-approved';
    const result = await own().execute(context('seller'), { productId: PRODUCT });
    expect(result.ok && result.value.items[2]?.by).toEqual({ kind: 'team', displayName: null });
    expect(result.ok && result.value.items[0]?.by).toEqual({ kind: 'platform', displayName: null });
  });

  it.each([
    ['identity is down', () => (namingFails = true)],
    ['identity refuses otherwise', () => (refusal = 'access.denied')],
  ])('answers access.unavailable to a seller when %s, never a guess', async (_why, fail) => {
    fail();
    const result = await own().execute(context('seller'), { productId: PRODUCT });
    expect(result).toEqual({ ok: false, error: { code: 'access.unavailable' } });
  });

  it('shows an admin id stored as a seller-side author or decider as platform to the seller', async () => {
    records = [
      record(1, {
        authorKind: 'seller',
        authorAccountId: ADMIN,
        decision: {
          outcome: 'superseded',
          publishKind: null,
          supersededCause: 'withdrawn',
          reasonCode: null,
          decidedByKind: 'seller',
          decidedByAccountId: ADMIN,
          decidedAt: Temporal.Instant.from('2026-12-03T12:00:00Z'),
        },
      }),
    ];
    const result = await own().execute(context('seller'), { productId: PRODUCT });
    expect(result.ok && result.value.items[0]?.by).toEqual({ kind: 'platform', displayName: null });
    expect(result.ok && result.value.items[0]?.decision).toMatchObject({
      supersededCause: 'withdrawn',
      by: { kind: 'platform', displayName: null },
    });
  });

  it('returns no account id and no free text on either side', async () => {
    for (const result of [
      await admin().execute(context('admin'), { productId: PRODUCT }),
      await own().execute(context('seller'), { productId: PRODUCT }),
    ]) {
      expect(result.ok).toBe(true);
      const body = JSON.stringify(result);
      for (const id of [ADMIN, OTHER_ADMIN, MEMBER, SELLER]) expect(body).not.toContain(id);
      expect(body).not.toContain('reasonText');
    }
  });

  it('answers access.unavailable to an admin when names cannot be read', async () => {
    namingFails = true;
    const result = await admin().execute(context('admin'), { productId: PRODUCT });
    expect(result).toEqual({ ok: false, error: { code: 'access.unavailable' } });
  });

  it('pages by revision number with no silent cap', async () => {
    records = Array.from({ length: 45 }, (_, index) => record(index + 1));
    const first = await admin().execute(context('admin'), { productId: PRODUCT, limit: '20' });
    expect(first.ok && first.value.items.length).toBe(20);
    expect(first.ok && first.value.next).toBe(26);
    expect(first.ok && first.value.total).toBe(45);
    expect(pages[0]).toEqual({ below: null, limit: 21 });
    const second = await admin().execute(context('admin'), { productId: PRODUCT, before: '26' });
    expect(second.ok && second.value.items.map((item) => item.no)[0]).toBe(25);
    expect(second.ok && second.value.items.length).toBe(20);
    const last = await admin().execute(context('admin'), { productId: PRODUCT, before: '6' });
    expect(last.ok && last.value.items.map((item) => item.no)).toEqual([5, 4, 3, 2, 1]);
    expect(last.ok && last.value.next).toBeNull();
  });

  it('ends cleanly on an exact page: 40 rows read 20 and then 20 with no next', async () => {
    records = Array.from({ length: 40 }, (_, index) => record(index + 1));
    const first = await admin().execute(context('admin'), { productId: PRODUCT });
    expect(first.ok && first.value.next).toBe(21);
    const second = await admin().execute(context('admin'), { productId: PRODUCT, before: '21' });
    expect(second.ok && second.value.items.length).toBe(20);
    expect(second.ok && second.value.next).toBeNull();
  });

  it('accepts the edges: limit 50 and before 2', async () => {
    records = Array.from({ length: 60 }, (_, index) => record(index + 1));
    const widest = await admin().execute(context('admin'), { productId: PRODUCT, limit: '50' });
    expect(widest.ok && widest.value.items.length).toBe(50);
    const oldest = await admin().execute(context('admin'), { productId: PRODUCT, before: '2' });
    expect(oldest.ok && oldest.value.items.map((item) => item.no)).toEqual([1]);
    expect(oldest.ok && oldest.value.next).toBeNull();
  });

  it.each([
    [{ limit: '0' }, 'limit'],
    [{ limit: '51' }, 'limit'],
    [{ before: '1' }, 'before'],
    [{ before: 'x' }, 'before'],
    [{ after: '3' }, 'query'],
  ])('refuses a malformed request %j', async (query, path) => {
    const result = await admin().execute(context('admin'), { productId: PRODUCT, ...query });
    expect(!result.ok && result.error).toMatchObject({
      code: 'validation.failed',
      fields: [{ path }],
    });
  });

  it('answers product.not-found alike for a missing, PLATFORM, or bad id', async () => {
    const notFound = { ok: false, error: { code: 'product.not-found' } };
    expect(await admin().execute(context('admin'), { productId: 'nope' })).toEqual(notFound);
    expect(await admin().execute(context('admin'), { productId: ID(0x999) })).toEqual(notFound);
    state = { ...state, scope: 'PLATFORM', ownerSellerId: null };
    expect(await admin().execute(context('admin'), { productId: PRODUCT })).toEqual(notFound);
  });

  it("answers product.not-found to a seller for another seller's or a discarded product", async () => {
    const notFound = { ok: false, error: { code: 'product.not-found' } };
    expect(await own().execute(context('seller', ID(0xc0)), { productId: PRODUCT })).toEqual(
      notFound,
    );
    state = { ...state, status: 'discarded' };
    expect(await own().execute(context('seller'), { productId: PRODUCT })).toEqual(notFound);
    state = { ...state, status: 'withdrawn' };
    expect(await own().execute(context('seller'), { productId: PRODUCT })).toEqual(notFound);
    expect(pages).toEqual([]);
  });

  it('refuses the wrong population', async () => {
    const denied = { ok: false, error: { code: 'access.denied' } };
    expect(await admin().execute(context('seller'), { productId: PRODUCT })).toEqual(denied);
    expect(await own().execute(context('admin'), { productId: PRODUCT })).toEqual(denied);
  });
});
