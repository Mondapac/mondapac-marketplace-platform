import type { AuditEntry, CallContext, Id, MarketContext, Result } from '@mondapac/shared-kernel';
import { Temporal } from '@mondapac/shared-kernel';
import {
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { fixedTaxRules } from '../../../../../test/support/category-tax';
import { MemoryTaxAcceptances } from '../../../../../test/support/product-tax-acceptances';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../../test/support/test-config';
import type { AuthorisationCheck } from '../../../../platform/authz';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import {
  StaleAggregateError,
  TransactionConflictError,
} from '../../../../platform/unit-of-work/errors';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { CATALOG_PRODUCT_APPROVE, CATALOG_PRODUCT_VIEW } from '../../contracts/permissions';
import { ConfigCatalogMarketPolicy } from '../../infrastructure/config-catalog-market-policy';
import type { AdminProductsFilter } from '../ports/admin-products.reader';
import type { CategoryTreeReader } from '../ports/category-tree.reader';
import type { ProductTaxFacts } from '../ports/product-tax-acceptance.store';
import { ProductTaxDifferenceAccept } from './product-tax-difference-accept.use-case';
import { ProductTaxDifferenceReopen } from './product-tax-difference-reopen.use-case';
import { ProductTaxReadiness } from './product-tax-readiness.use-case';

// Accepting that products differ from their category's tax, taking that back, and the count of the
// readiness list, in memory (tax section PR 1.5; ADR-0073 decision 8), on both Market fixtures. The
// SQL is in test/db/catalog-admin-products.db-spec.ts.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const policy = new ConfigCatalogMarketPolicy(markets);
const T0 = Temporal.Instant.from('2026-12-26T00:05:00Z');
const REASON = 'Sold as a treat, checked with the guide.';
const CATEGORY = '01990000-0000-7000-8000-000000000e01' as Id<'Category'>;
const FREE = '01990000-0000-7000-8000-000000000e02' as Id<'Category'>;

describe.each(['AU', 'ZZ'] as const)('product tax differences in market %s', (code) => {
  const market: MarketContext = testMarketContext(code, 'default');
  const codes = policy.taxCategoryCodes(market);
  const own = codes[0]!;
  const given = codes.at(-1)!;
  const clock = { now: () => T0 };
  const ids = new SequenceIdGenerator(clock);
  const context = (population: 'admin' | 'seller' = 'admin'): CallContext =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId: ids.next<'Account'>(),
        sessionId: ids.next<'Session'>(),
        sellerId: population === 'seller' ? ids.next<'Seller'>() : null,
      }),
    );
  const actingAs = (): CallContext => {
    const base = context();
    return {
      ...base,
      actor: { ...base.actor, actingAs: { adminAccountId: ids.next<'Account'>() } } as never,
    };
  };

  const product = (published: Partial<NonNullable<ProductTaxFacts['published']>> | null = {}) =>
    ({
      productId: ids.next<'Product'>(),
      published:
        published === null
          ? null
          : {
              revisionId: ids.next<'ProductRevision'>(),
              taxCategoryCode: own,
              categoryId: CATEGORY,
              ...published,
            },
      accepted: null,
    }) satisfies ProductTaxFacts;
  const group = (...products: readonly ProductTaxFacts[]) => ({
    taxCategoryCode: own,
    categoryTaxCode: given,
    productIds: products.map((entry) => entry.productId),
  });

  function setup(
    products: readonly ProductTaxFacts[] = [],
    options: { readonly held?: readonly string[]; readonly throws?: Error } = {},
  ) {
    const held = options.held ?? [CATALOG_PRODUCT_APPROVE.key, CATALOG_PRODUCT_VIEW.key];
    const check: AuthorisationCheck = {
      check: (_c, { rule }) =>
        Promise.resolve(
          rule.kind === 'permissions' && rule.allOf.every((key) => held.includes(key))
            ? { allowed: true }
            : { allowed: false, denial: { code: 'access.denied' } },
        ),
    };
    const gate = createUseCaseGate(markets, check);
    const unitOfWork = {
      run: <T, E>(_m: MarketContext, work: () => Promise<Result<T, E>>) =>
        options.throws === undefined ? work() : Promise.reject(options.throws),
    } as unknown as UnitOfWork;
    const audits: AuditEntry[] = [];
    const audit = {
      record: (_c: CallContext, entry: AuditEntry) => {
        audits.push(entry);
        return Promise.resolve();
      },
    };
    const store = new MemoryTaxAcceptances(products);
    const counted: AdminProductsFilter[] = [];
    const node = (id: Id<'Category'>) => ({
      id,
      parentId: null,
      status: 'active',
      mergedIntoId: null,
    });
    return {
      store,
      audits,
      counted,
      accept: new ProductTaxDifferenceAccept(gate, {
        unitOfWork,
        taxAcceptances: store,
        treeReader: {
          nodes: () => Promise.resolve([node(CATEGORY), node(FREE)]),
        } as unknown as CategoryTreeReader,
        taxRules: fixedTaxRules({ [CATEGORY]: given, [FREE]: null }),
        policy,
        audit,
        clock,
        ids,
      }),
      reopen: new ProductTaxDifferenceReopen(gate, {
        unitOfWork,
        taxAcceptances: store,
        audit,
        clock,
      }),
      readiness: new ProductTaxReadiness(gate, {
        unitOfWork,
        policy,
        adminProductsReader: {
          counts: (_m, filters) => {
            counted.push(...filters);
            return Promise.resolve([9]);
          },
        },
      }),
    };
  }

  it('accepts the ticked products with one reason, and audits each without its text', async () => {
    const [a, b] = [product(), product()];
    const { accept, store, audits } = setup([a, b]);
    const result = await accept.execute(context(), {
      differences: [group(a, b)],
      reason: `  ${REASON}\n`,
    });
    expect(result).toEqual({
      ok: true,
      value: {
        counts: { done: 2, skipped: 0 },
        results: [
          { productId: a.productId, outcome: 'done' },
          { productId: b.productId, outcome: 'done' },
        ],
      },
    });
    expect(store.stored).toHaveLength(2);
    for (const [index, { productId, published }] of [a, b].entries()) {
      expect(store.stored[index]).toMatchObject({
        productId,
        revisionId: published!.revisionId,
        taxCategoryCode: own,
        categoryTaxCode: given,
        reason: REASON,
        source: 'list',
        replaces: null,
      });
    }
    expect(audits.map((entry) => [entry.action, entry.targetId])).toEqual([
      ['catalog.product.tax-difference-accepted', a.productId],
      ['catalog.product.tax-difference-accepted', b.productId],
    ]);
    expect(JSON.stringify(audits)).not.toContain(REASON);
  });

  it('skips what is not the difference the admin saw, and accepts the rest', async () => {
    const good = product();
    const elsewhere = product({ categoryId: FREE });
    const corrected = product({ taxCategoryCode: given });
    const gone = product(null);
    const done = product();
    const { accept, store } = setup([good, elsewhere, corrected, gone, done]);
    await accept.execute(context(), { differences: [group(done)], reason: REASON });
    const result = await accept.execute(context(), {
      differences: [group(good, elsewhere, corrected, gone, done)],
      reason: REASON,
    });
    expect(result.ok && result.value.counts).toEqual({ done: 1, skipped: 4 });
    expect(result.ok && result.value.results.map((item) => item.reason)).toEqual([
      undefined,
      'tax.changed',
      'tax.changed',
      'product.not-published',
      'tax.already-accepted',
    ]);
    expect(store.stored.map((row) => row.productId)).toEqual([done.productId, good.productId]);
  });

  it('never accepts a tax category the Market no longer offers, nor a pair that is no difference', async () => {
    // Accepted while the Market still offered it: that does not count any more either.
    const delisted: ProductTaxFacts = {
      ...product({ taxCategoryCode: 'delisted' }),
      accepted: {
        id: ids.next<'ProductTaxAcceptance'>(),
        taxCategoryCode: 'delisted',
        categoryTaxCode: given,
      },
    };
    const same = product({ taxCategoryCode: given });
    const { accept, store } = setup([delisted, same]);
    const result = await accept.execute(context(), {
      differences: [
        { ...group(delisted), taxCategoryCode: 'delisted' },
        { ...group(same), taxCategoryCode: given },
      ],
      reason: REASON,
    });
    expect(result.ok && result.value.results.map((item) => item.reason)).toEqual([
      'tax.not-offered',
      'tax.changed',
    ]);
    expect(store.stored).toEqual([]);
  });

  it('refuses the whole request for an unknown product, storing nothing', async () => {
    const known = product();
    const { accept, reopen, store, audits } = setup([known]);
    const unknown = product();
    expect(
      await accept.execute(context(), { differences: [group(known, unknown)], reason: REASON }),
    ).toEqual({ ok: false, error: { code: 'product.not-found' } });
    expect(
      await reopen.execute(context(), { productIds: [known.productId, unknown.productId] }),
    ).toEqual({ ok: false, error: { code: 'product.not-found' } });
    expect(store.stored).toEqual([]);
    expect(audits).toEqual([]);
  });

  it('refuses a request that is not in the closed form', async () => {
    const one = product();
    const { accept, reopen, store } = setup([one]);
    const fields = async (input: Record<string, unknown>) => {
      const result = await accept.execute(context(), input);
      if (result.ok || result.error.code !== 'validation.failed') throw new Error('not refused');
      return result.error.fields.map((field) => `${field.path}:${field.code}`);
    };
    const differences = [group(one)];
    expect(await fields({ differences, reason: REASON, all: true })).toEqual(['all:unknown']);
    expect(await fields({ differences })).toEqual(['reason:required']);
    expect(await fields({ differences, reason: '  ' })).toEqual(['reason:required']);
    expect(await fields({ differences, reason: 'short' })).toEqual(['reason:invalid']);
    expect(await fields({ differences: [], reason: REASON })).toEqual(['differences:length']);
    expect(await fields({ differences: [{ ...group(one), extra: 1 }], reason: REASON })).toEqual([
      'differences.0:type',
    ]);
    expect(await fields({ differences: [group()], reason: REASON })).toEqual([
      'differences.0.productIds:length',
    ]);
    expect(
      await fields({
        differences: [{ ...group(one), taxCategoryCode: 'GST free' }],
        reason: REASON,
      }),
    ).toEqual(['differences.0.taxCategoryCode:format']);
    expect(
      await fields({ differences: [{ ...group(one), categoryTaxCode: null }], reason: REASON }),
    ).toEqual(['differences.0.categoryTaxCode:format']);
    // A product stands in one group only.
    expect(await fields({ differences: [group(one), group(one)], reason: REASON })).toEqual([
      'differences:duplicate',
    ]);
    const many = Array.from({ length: 101 }, () => product());
    expect(
      await accept.execute(context(), {
        differences: [group(...many.slice(0, 100)), group(...many)],
        reason: REASON,
      }),
    ).toEqual({ ok: false, error: { code: 'batch.too-large', max: 200 } });
    expect(
      await reopen.execute(context(), {
        productIds: Array.from({ length: 201 }, () => one.productId),
      }),
    ).toEqual({ ok: false, error: { code: 'batch.too-large', max: 200 } });
    for (const productIds of [undefined, [], ['nope'], [one.productId, one.productId]]) {
      expect(await reopen.execute(context(), { productIds })).toMatchObject({
        error: { code: 'validation.failed' },
      });
    }
    expect(store.stored).toEqual([]);
  });

  it('takes an accepted difference back, once', async () => {
    const [a, b] = [product(), product()];
    const { accept, reopen, store, audits } = setup([a, b]);
    await accept.execute(context(), { differences: [group(a)], reason: REASON });
    const productIds = [a.productId, b.productId];
    const result = await reopen.execute(context(), { productIds });
    expect(result.ok && result.value).toEqual({
      counts: { done: 1, skipped: 1 },
      results: [
        { productId: a.productId, outcome: 'done' },
        { productId: b.productId, outcome: 'skipped', reason: 'tax.not-accepted' },
      ],
    });
    expect(audits.at(-1)).toMatchObject({
      action: 'catalog.product.tax-difference-reopened',
      targetId: a.productId,
      before: { acceptanceId: store.stored[0]!.id },
    });
    const again = await reopen.execute(context(), { productIds });
    expect(again.ok && again.value.counts).toEqual({ done: 0, skipped: 2 });
    // It can be accepted again.
    const back = await accept.execute(context(), { differences: [group(a)], reason: REASON });
    expect(back.ok && back.value.counts.done).toBe(1);
  });

  it('needs the approval key, an admin and no acting-as session', async () => {
    const one = product();
    const input = { differences: [group(one)], reason: REASON };
    const denied = { ok: false, error: { code: 'access.denied' } };
    const viewer = setup([one], { held: [CATALOG_PRODUCT_VIEW.key] });
    expect(await viewer.accept.execute(context(), input)).toEqual(denied);
    expect(await viewer.reopen.execute(context(), { productIds: [one.productId] })).toEqual(denied);
    const holder = setup([one]);
    for (const caller of [context('seller'), actingAs()]) {
      expect(await holder.accept.execute(caller, input)).toEqual(denied);
      expect(await holder.reopen.execute(caller, { productIds: [one.productId] })).toEqual(denied);
    }
    expect(holder.store.stored).toEqual([]);
  });

  it('answers a lost race as a retry and any other fault as unavailable', async () => {
    const one = product();
    const input = { differences: [group(one)], reason: REASON };
    for (const [thrown, expected] of [
      [new StaleAggregateError('product-tax-acceptance', one.productId), 'conflict.retry'],
      [new TransactionConflictError('40001'), 'conflict.retry'],
      [new Error('down'), 'access.unavailable'],
    ] as const) {
      const { accept } = setup([one], { throws: thrown });
      expect(await accept.execute(context(), input)).toEqual({
        ok: false,
        error: { code: expected },
      });
    }
  });

  it('counts the products to check over every state the list shows', async () => {
    const { readiness, counted } = setup();
    expect(await readiness.execute(context(), {})).toEqual({
      ok: true,
      value: { productsToCheck: 9 },
    });
    expect(counted).toEqual([expect.objectContaining({ tax: 'differs', categoryId: null })]);
    expect(counted[0]!.matches).toContainEqual({ status: 'published', paused: true });
    expect(await readiness.execute(context('seller'), {})).toMatchObject({ ok: false });
    const noKey = setup([], { held: [CATALOG_PRODUCT_APPROVE.key] });
    expect(await noKey.readiness.execute(context(), {})).toMatchObject({
      error: { code: 'access.denied' },
    });
  });
});
