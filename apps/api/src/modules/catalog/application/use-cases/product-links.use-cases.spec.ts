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
import { TransactionConflictError } from '../../../../platform/unit-of-work/errors';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { CATALOG_PLATFORM_PRODUCT_EDIT } from '../../contracts/permissions';
import type { ProductScope, ProductStatus } from '../../domain/product';
import type { PickedLinkFacts, ProductLinksStore } from '../ports/product-links.store';
import type { ProductLinksDependencies } from '../products/product-links';
import { PickedProductsSystemQuery } from './picked-products-system.use-case';
import { PickedProductsQuery } from './picked-products.use-case';
import { ProductLinksRead } from './product-links-read.use-case';
import { ProductLinksSet } from './product-links-set.use-case';

// The picked related products use cases in memory (related products phase 5), on both Market
// fixtures: keys, populations and the acting-as refusal; the closed input and the list rules
// (cap, duplicate, self, only published new links); a kept link that is no longer published; one
// audit row per real change; the buyer read (live links only, empty for anything unknown); and the
// Market boundary. The SQL (grants, CHECKs, foreign keys) is in
// test/db/catalog-product-links.db-spec.ts.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-12-22T15:00:00Z');
const ADMIN = '01990000-0000-7000-8000-0000000000a1';
const prod = (n: number): Id<'Product'> =>
  `01990000-0000-7000-8000-0000000001${n.toString().padStart(2, '0')}` as Id<'Product'>;

describe.each(['AU', 'ZZ'] as const)('product links use cases in market %s', (code) => {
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

  let products: Map<Id<'Product'>, PickedLinkFacts>;
  let lists: Map<Id<'Product'>, Id<'Product'>[]>;
  let audits: AuditEntry[];
  let allowed: readonly string[];

  const fact = (
    id: Id<'Product'>,
    status: ProductStatus = 'published',
    scope: ProductScope = 'PLATFORM',
    paused = false,
  ): PickedLinkFacts => ({
    productId: id,
    productCode: `P${id.slice(-3)}`,
    scope,
    status,
    paused,
    name: `Product ${id.slice(-3)}`,
  });
  const live = (id: Id<'Product'>) => {
    const f = products.get(id);
    return f !== undefined && f.status === 'published' && !f.paused;
  };
  const store: ProductLinksStore = {
    factsOf: (m, ids) =>
      Promise.resolve(
        m.marketId !== market.marketId
          ? []
          : ids.flatMap((id) => {
              const f = products.get(id);
              return f === undefined ? [] : [f];
            }),
      ),
    linkedIdsOf: (_m, id) => Promise.resolve([...(lists.get(id) ?? [])]),
    liveLinkedIdsOf: (m, id) =>
      Promise.resolve(
        m.marketId !== market.marketId || !live(id) ? [] : (lists.get(id) ?? []).filter(live),
      ),
    replace: (_m, id, linked) => {
      const before = [...(lists.get(id) ?? [])];
      lists.set(id, [...linked]);
      return Promise.resolve(before);
    },
  };
  const check: AuthorisationCheck = {
    check: (_c, declaration) =>
      Promise.resolve(
        declaration.rule.kind !== 'permissions' ||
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
    const deps: ProductLinksDependencies = {
      unitOfWork,
      links: store,
      policy: { locales: () => ({ default: 'en', supported: ['en'] }) },
      audit,
      clock: new FixedClock(T0),
    };
    return {
      set: new ProductLinksSet(gate, deps),
      read: new ProductLinksRead(gate, deps),
      picked: new PickedProductsQuery(gate, { unitOfWork, links: store }),
      pickedSystem: new PickedProductsSystemQuery(gate, { unitOfWork, links: store }),
    };
  };

  beforeEach(() => {
    products = new Map();
    for (let n = 1; n <= 15; n++) products.set(prod(n), fact(prod(n)));
    products.set(prod(20), fact(prod(20), 'draft'));
    products.set(prod(21), fact(prod(21), 'published', 'SELLER'));
    products.set(prod(22), fact(prod(22), 'retired'));
    lists = new Map();
    audits = [];
    allowed = [CATALOG_PLATFORM_PRODUCT_EDIT.key];
  });

  it('declares the keys and the buyer pair', () => {
    for (const type of [ProductLinksSet, ProductLinksRead]) {
      expect(type.access.rule).toEqual({
        kind: 'permissions',
        allOf: [CATALOG_PLATFORM_PRODUCT_EDIT.key],
      });
    }
    expect(PickedProductsQuery.access.rule).toEqual({ kind: 'anonymous' });
    expect(PickedProductsSystemQuery.access.rule).toEqual({ kind: 'system' });
  });

  it('refuses without the key, for a seller and in an acting-as session', async () => {
    const { set, read } = build();
    const input = { productId: prod(1), linkedProductIds: [prod(2)] };
    allowed = [];
    expect(await set.execute(context(), input)).toMatchObject({ ok: false });
    allowed = [CATALOG_PLATFORM_PRODUCT_EDIT.key];
    expect(await set.execute(context('seller'), input)).toEqual({
      ok: false,
      error: { code: 'access.denied' },
    });
    expect(await set.execute(actingAs(), input)).toEqual({
      ok: false,
      error: { code: 'access.denied' },
    });
    expect(await read.execute(context('seller'), { productId: prod(1) })).toEqual({
      ok: false,
      error: { code: 'access.denied' },
    });
    expect(lists.size).toBe(0);
    expect(audits).toHaveLength(0);
  });

  it('sets a list in order, answers the card and audits only a real change', async () => {
    const { set, read } = build();
    const first = await set.execute(context(), {
      productId: prod(1),
      linkedProductIds: [prod(3), prod(2), prod(21)],
    });
    expect(first).toMatchObject({ ok: true });
    if (!first.ok) throw new Error('unreachable');
    expect(first.value.max).toBe(12);
    expect(first.value.links.map((l) => l.productId)).toEqual([prod(3), prod(2), prod(21)]);
    expect(first.value.links[0]).toEqual({
      productId: prod(3),
      productCode: 'P103',
      name: 'Product 103',
      scope: 'PLATFORM',
      status: 'published',
      paused: false,
      shown: true,
    });
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      action: 'catalog.product.links-changed',
      targetId: prod(1),
      before: { linkCount: 0 },
      after: { linkCount: 3, added: 3, removed: 0 },
    });
    // The same list again writes nothing; a new order is a change.
    await set.execute(context(), {
      productId: prod(1),
      linkedProductIds: [prod(3), prod(2), prod(21)],
    });
    expect(audits).toHaveLength(1);
    await set.execute(context(), { productId: prod(1), linkedProductIds: [prod(2), prod(3)] });
    expect(audits).toHaveLength(2);
    expect(audits[1]).toMatchObject({ after: { linkCount: 2, added: 0, removed: 1 } });
    const card = await read.execute(context(), { productId: prod(1) });
    expect(card).toMatchObject({ ok: true });
    if (!card.ok) throw new Error('unreachable');
    expect(card.value.links.map((l) => l.productId)).toEqual([prod(2), prod(3)]);
    // An empty list clears it.
    await set.execute(context(), { productId: prod(1), linkedProductIds: [] });
    expect(lists.get(prod(1))).toEqual([]);
    expect(audits).toHaveLength(3);
  });

  it('refuses a bad list: not an array, more than 12, twice, itself, malformed, unknown key', async () => {
    const { set } = build();
    const fields = async (linkedProductIds: unknown) => {
      const result = await set.execute(context(), { productId: prod(1), linkedProductIds });
      return result.ok ? null : result.error;
    };
    expect(await fields('x')).toEqual({
      code: 'validation.failed',
      fields: [{ path: 'linkedProductIds', code: 'type' }],
    });
    const thirteen = Array.from({ length: 13 }, (_, i) => prod(i + 2));
    expect(await fields(thirteen)).toMatchObject({ fields: [{ code: 'too-many' }] });
    expect(await fields([prod(2), prod(2)])).toMatchObject({
      fields: [{ path: 'linkedProductIds.1', code: 'duplicate' }],
    });
    expect(await fields([prod(1)])).toMatchObject({ fields: [{ code: 'self' }] });
    expect(await fields(['nope'])).toMatchObject({ fields: [{ code: 'format' }] });
    expect(
      await set.execute(context(), { productId: prod(1), linkedProductIds: [], extra: 1 }),
    ).toMatchObject({ ok: false, error: { code: 'validation.failed' } });
    expect(audits).toHaveLength(0);
  });

  it('takes a new link only to a published product, and keeps one that stopped being published', async () => {
    const { set } = build();
    expect(
      await set.execute(context(), { productId: prod(1), linkedProductIds: [prod(2), prod(20)] }),
    ).toEqual({
      ok: false,
      error: {
        code: 'validation.failed',
        fields: [{ path: 'linkedProductIds.1', code: 'not-linkable' }],
      },
    });
    expect(
      await set.execute(context(), { productId: prod(1), linkedProductIds: [prod(99)] }),
    ).toMatchObject({ ok: false, error: { fields: [{ code: 'not-linkable' }] } });
    await set.execute(context(), { productId: prod(1), linkedProductIds: [prod(2), prod(3)] });
    products.set(prod(3), fact(prod(3), 'withdrawn'));
    const kept = await set.execute(context(), {
      productId: prod(1),
      linkedProductIds: [prod(3), prod(2)],
    });
    expect(kept).toMatchObject({ ok: true });
    if (!kept.ok) throw new Error('unreachable');
    expect(kept.value.links[0]).toMatchObject({ productId: prod(3), shown: false });
  });

  it('is not found for a SELLER product, an unknown id or another Market; not editable when retired', async () => {
    const { set, read } = build();
    for (const productId of [prod(21), prod(99), 'nope']) {
      expect(await set.execute(context(), { productId, linkedProductIds: [] })).toEqual({
        ok: false,
        error: { code: 'product.not-found' },
      });
      expect(await read.execute(context(), { productId })).toEqual({
        ok: false,
        error: { code: 'product.not-found' },
      });
    }
    expect(await set.execute(context(), { productId: prod(22), linkedProductIds: [] })).toEqual({
      ok: false,
      error: { code: 'product.not-editable' },
    });
    const other = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');
    const there = testCallContext(
      other,
      testAuthenticatedActor(other, {
        population: 'admin',
        accountId: ADMIN as never,
        sessionId: '01990000-0000-7000-8000-0000000000a2' as never,
        sellerId: null,
      }),
    );
    expect(await read.execute(there, { productId: prod(1) })).toEqual({
      ok: false,
      error: { code: 'product.not-found' },
    });
  });

  it('answers conflict.retry when a concurrent save keeps winning', async () => {
    const { set } = build();
    const replace = store.replace.bind(store);
    store.replace = () => Promise.reject(new TransactionConflictError('40001'));
    try {
      expect(
        await set.execute(context(), { productId: prod(1), linkedProductIds: [prod(2)] }),
      ).toEqual({ ok: false, error: { code: 'conflict.retry' } });
    } finally {
      store.replace = replace;
    }
    expect(audits).toHaveLength(0);
  });

  it('gives a buyer only live links, in order, and nothing for anything unknown', async () => {
    const { set, picked, pickedSystem } = build();
    await set.execute(context(), {
      productId: prod(1),
      linkedProductIds: [prod(4), prod(2), prod(3)],
    });
    products.set(prod(2), fact(prod(2), 'published', 'PLATFORM', true));
    const anonymous = testCallContext(market, 'anonymous');
    expect(await picked.execute(anonymous, { productId: prod(1) })).toEqual({
      ok: true,
      value: [prod(4), prod(3)],
    });
    expect(
      await pickedSystem.execute(testCallContext(market, 'system'), { productId: prod(1) }),
    ).toEqual({ ok: true, value: [prod(4), prod(3)] });
    for (const productId of ['nope', prod(99), 42]) {
      expect(await picked.execute(anonymous, { productId })).toEqual({ ok: true, value: [] });
    }
    // The product itself paused: no row.
    products.set(prod(1), fact(prod(1), 'published', 'PLATFORM', true));
    expect(await picked.execute(anonymous, { productId: prod(1) })).toEqual({
      ok: true,
      value: [],
    });
  });
});
