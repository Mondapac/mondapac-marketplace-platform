import { ContentFilter } from '../../../../platform/content-filter/content-filter';
import type { AuditEntry, CallContext, Id, MarketContext, Result } from '@mondapac/shared-kernel';
import { Temporal } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import {
  brandState,
  MemoryBrandImages,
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
import { CATALOG_BRAND_EDIT } from '../../contracts/permissions';
import { BrandApprove } from './brand-approve.use-case';
import { BrandArchive } from './brand-archive.use-case';
import { BrandBulk } from './brand-bulk.use-case';
import { BrandEdit } from './brand-edit.use-case';
import { BrandMerge } from './brand-merge.use-case';

// The Brands list's bulk action: each row goes through the single use case, so a row in the wrong
// state or changed since the list is skipped and the rest still run; the rows are explicit items
// or a selector of at most 50 brands.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-12-19T10:00:00Z');
const SELLER = '01990000-0000-7000-8000-0000000000a3' as Id<'Seller'>;
const id = (n: number) =>
  `01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}` as Id<'Brand'>;

describe.each(['AU', 'ZZ'] as const)('brand bulk in market %s', (code) => {
  const market: MarketContext = testMarketContext(code, 'default');
  const context = (population: 'admin' | 'seller' = 'admin'): CallContext =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId: '01990000-0000-7000-8000-0000000000a1' as never,
        sessionId: '01990000-0000-7000-8000-0000000000a2' as never,
        sellerId: population === 'seller' ? SELLER : null,
      }),
    );

  let brands: MemoryBrands;
  let audits: AuditEntry[];
  const check: AuthorisationCheck = {
    check: (_context, declaration) =>
      Promise.resolve(
        declaration.rule.kind === 'permissions' &&
          declaration.rule.allOf.includes(CATALOG_BRAND_EDIT.key)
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
  let outbox = new RecordingOutbox();

  const build = () => {
    const gate = createUseCaseGate(markets, check);
    const base = {
      unitOfWork,
      brands,
      brandImages: new MemoryBrandImages(),
      clock,
      audit,
      outbox,
      contentFilter: new ContentFilter(markets),
    };
    return new BrandBulk(gate, {
      unitOfWork,
      brandReader: brands,
      brandApprove: new BrandApprove(gate, base),
      brandArchive: new BrandArchive(gate, { ...base, merges: new MemoryBrandMerges(brands) }),
      brandEdit: new BrandEdit(gate, base),
      brandMerge: new BrandMerge(gate, {
        ...base,
        merges: new MemoryBrandMerges(brands),
        ids: new SequenceIdGenerator(clock),
      }),
    });
  };

  beforeEach(() => {
    brands = new MemoryBrands();
    outbox = new RecordingOutbox();
    audits = [];
    brands.seed(brandState(id(1), 'Alpha Tea'));
    brands.seed(brandState(id(2), 'Beta Tea', { status: 'draft', proposedBySellerId: SELLER }));
    brands.seed(brandState(id(3), 'Gamma Tea', { status: 'draft', proposedBySellerId: SELLER }));
    brands.seed(brandState(id(4), 'Delta Tea', { status: 'archived' }));
  });

  const outcomes = (result: Awaited<ReturnType<BrandBulk['execute']>>) => {
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    return Object.fromEntries(result.value.results.map((row) => [row.id, row.outcome]));
  };
  const items = (...numbers: number[]) => numbers.map((n) => ({ id: id(n), version: 1 }));

  it('approves the proposals and skips a row that is not a draft', async () => {
    const result = await build().execute(context(), {
      action: 'approve',
      items: items(2, 3, 1),
    });
    expect(outcomes(result)).toEqual({ [id(2)]: 'done', [id(3)]: 'done', [id(1)]: 'skipped' });
    expect(result.ok && result.value.counts).toEqual({ done: 2, skipped: 1, failed: 0 });
    expect(brands.brands.get(id(2))!.status).toBe('active');
    expect(audits.map((entry) => entry.action)).toEqual([
      'catalog.brand.approved',
      'catalog.brand.approved',
    ]);
  });

  it('turns down proposals with one reason, and never an active brand', async () => {
    const result = await build().execute(context(), {
      action: 'turn-down',
      items: items(2, 1),
      reason: 'Looks like an existing brand',
    });
    expect(outcomes(result)).toEqual({ [id(2)]: 'done', [id(1)]: 'skipped' });
    expect(brands.brands.get(id(2))).toMatchObject({
      status: 'archived',
      archiveReason: 'Looks like an existing brand',
    });
    expect(brands.brands.get(id(1))!.status).toBe('active');
  });

  it('skips an archive of a brand with products until the request says to unlink them', async () => {
    brands.productCounts.set(`${code}:${id(1)}`, 4);
    const asked = await build().execute(context(), { action: 'archive', items: items(1, 2) });
    expect(outcomes(asked)).toEqual({ [id(1)]: 'skipped', [id(2)]: 'done' });
    expect(asked.ok && asked.value.results[0]).toMatchObject({
      reason: 'brand.products-choice-required',
    });
    expect(brands.brands.get(id(1))!.status).toBe('active');

    const told = await build().execute(context(), {
      action: 'archive',
      items: items(1),
      products: 'unlink',
    });
    expect(outcomes(told)).toEqual({ [id(1)]: 'done' });
    expect(brands.productCounts.get(`${code}:${id(1)}`)).toBeUndefined();

    for (const [action, products] of [
      ['archive', 'move'],
      ['approve', 'unlink'],
    ]) {
      const refused = await build().execute(context(), { action, items: items(3), products });
      expect(!refused.ok && refused.error).toMatchObject({
        code: 'validation.failed',
        fields: [{ path: 'products', code: 'unknown' }],
      });
    }
  });

  it('archives any brand that is not archived yet', async () => {
    const result = await build().execute(context(), { action: 'archive', items: items(1, 4) });
    expect(outcomes(result)).toEqual({ [id(1)]: 'done', [id(4)]: 'skipped' });
  });

  it('skips a row that changed since the list was read', async () => {
    const result = await build().execute(context(), {
      action: 'approve',
      items: [{ id: id(2), version: 5 }],
    });
    expect(outcomes(result)).toEqual({ [id(2)]: 'skipped' });
    expect(brands.brands.get(id(2))!.status).toBe('draft');
  });

  it('merges every row into the target and skips the target itself and a stale row', async () => {
    brands.productCounts.set(`${code}:${id(2)}`, 3);
    const result = await build().execute(context(), {
      action: 'merge',
      targetBrandId: id(1),
      items: [...items(2, 1), { id: id(3), version: 9 }],
    });
    expect(outcomes(result)).toEqual({
      [id(2)]: 'done',
      [id(1)]: 'skipped',
      [id(3)]: 'skipped',
    });
    expect(brands.brands.get(id(2))).toMatchObject({ status: 'archived', mergedIntoId: id(1) });
    expect(brands.productCounts.get(`${code}:${id(1)}`)).toBe(3);
  });

  it('refuses a merge into a target that is missing or not active', async () => {
    const bulk = build();
    expect(
      await bulk.execute(context(), { action: 'merge', targetBrandId: id(2), items: items(1) }),
    ).toEqual({
      ok: false,
      error: { code: 'validation.failed', fields: [{ path: 'targetBrandId', code: 'not-active' }] },
    });
    expect(
      await bulk.execute(context(), { action: 'merge', targetBrandId: id(99), items: items(1) }),
    ).toEqual({
      ok: false,
      error: { code: 'validation.failed', fields: [{ path: 'targetBrandId', code: 'not-found' }] },
    });
    expect(brands.brands.get(id(1))!.status).toBe('active');
  });

  it('sets the origin country, or clears it, keeping the rest of the content', async () => {
    brands.seed(brandState(id(5), 'Epsilon Tea', { summary: 'Loose leaf', originCountry: 'AU' }));
    const set = await build().execute(context(), {
      action: 'set-origin',
      originCountry: 'JP',
      items: items(1, 5),
    });
    expect(outcomes(set)).toEqual({ [id(1)]: 'done', [id(5)]: 'done' });
    expect(brands.brands.get(id(5))).toMatchObject({ originCountry: 'JP', summary: 'Loose leaf' });
    const cleared = await build().execute(context(), {
      action: 'set-origin',
      originCountry: null,
      items: [{ id: id(1), version: 2 }],
    });
    expect(outcomes(cleared)).toEqual({ [id(1)]: 'done' });
    expect(brands.brands.get(id(1))!.originCountry).toBeNull();
  });

  it('takes a selector of at most 50 brands, and refuses a wider one', async () => {
    const result = await build().execute(context(), {
      action: 'approve',
      selector: { status: 'draft', onlyProposedBySellers: true },
    });
    expect(outcomes(result)).toEqual({ [id(2)]: 'done', [id(3)]: 'done' });
    for (let n = 10; n < 70; n += 1) brands.seed(brandState(id(n), `Bulk ${n}`));
    expect(
      await build().execute(context(), { action: 'archive', selector: { status: 'active' } }),
    ).toEqual({ ok: false, error: { code: 'batch.too-large', max: 50 } });
  });

  it.each([
    [{ action: 'explode', items: [] }, 'action', 'value'],
    [{ action: 'approve' }, 'items', 'conflict'],
    [
      { action: 'approve', items: [{ id: id(1), version: 1 }], selector: {} },
      'selector',
      'conflict',
    ],
    [{ action: 'approve', items: [] }, 'items', 'required'],
    [{ action: 'approve', items: [{ id: id(1), version: 1 }], reason: 'x' }, 'reason', 'unknown'],
    [{ action: 'merge', items: [{ id: id(1), version: 1 }] }, 'targetBrandId', 'format'],
    [
      { action: 'set-origin', originCountry: 'jp', items: [{ id: id(1), version: 1 }] },
      'originCountry',
      'format',
    ],
    [{ action: 'set-origin', items: [{ id: id(1), version: 1 }] }, 'originCountry', 'required'],
    [{ action: 'approve', items: [{ id: id(1), version: 1 }], extra: 1 }, 'extra', 'unknown'],
    [{ action: 'approve', selector: { colour: 'red' } }, 'colour', 'unknown'],
    [{ action: 'archive', selector: {} }, 'selector', 'required'],
    [{ action: 'archive', selector: { q: '  ' } }, 'selector', 'required'],
  ])('refuses %j before any write', async (input, path, reason) => {
    expect(await build().execute(context(), input)).toEqual({
      ok: false,
      error: { code: 'validation.failed', fields: [{ path, code: reason }] },
    });
    expect(audits).toEqual([]);
  });

  it('refuses more than 50 explicit rows and a seller', async () => {
    const many = Array.from({ length: 51 }, (_, n) => ({ id: id(100 + n), version: 1 }));
    expect(await build().execute(context(), { action: 'approve', items: many })).toEqual({
      ok: false,
      error: { code: 'batch.too-large', max: 50 },
    });
    expect(
      await build().execute(context('seller'), { action: 'approve', items: items(2) }),
    ).toMatchObject({
      ok: false,
    });
  });
});
