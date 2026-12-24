import { ContentFilter } from '../../../../platform/content-filter/content-filter';
import type { AuditEntry, CallContext, MarketContext, Result } from '@mondapac/shared-kernel';
import { Temporal } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import type { Id } from '@mondapac/shared-kernel';
import {
  brandLocales,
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
import { CATALOG_BRAND_EDIT, CATALOG_OWN_PRODUCT_EDIT } from '../../contracts/permissions';
import { BrandApprove } from './brand-approve.use-case';
import { BrandArchive } from './brand-archive.use-case';
import { BrandCreate } from './brand-create.use-case';
import { BrandEdit } from './brand-edit.use-case';
import { BrandMerge } from './brand-merge.use-case';
import { BrandMergeQueueDismiss } from './brand-merge-queue-dismiss.use-case';
import { OwnBrandPropose } from './own-brand-propose.use-case';

// One audit row per brand write (attributes A5, closing #552's open point): created, proposed,
// edited, approved, archived, merged and a merge-queue group kept apart. A refused write leaves no
// row, and no row carries a name, a summary or any other text of the brand. The routes are in
// test/catalog-brand.e2e.spec.ts; the key gate and the closed bodies are proved there.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-11-03T10:00:00Z');
const ADMIN = '01990000-0000-7000-8000-0000000000a1';
const SELLER = '01990000-0000-7000-8000-0000000000a3' as Id<'Seller'>;
const id = (n: number) =>
  `01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}` as Id<'Brand'>;

describe.each(['AU', 'ZZ'] as const)('brand audit in market %s', (code) => {
  const market: MarketContext = testMarketContext(code, 'default');
  const context = (population: 'admin' | 'seller' = 'admin'): CallContext =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId: ADMIN as never,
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
          (declaration.rule.allOf.includes(CATALOG_BRAND_EDIT.key) ||
            declaration.rule.allOf.includes(CATALOG_OWN_PRODUCT_EDIT.key))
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
  const ids = new SequenceIdGenerator(clock);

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
      policy: brandLocales(),
    };
    return {
      create: new BrandCreate(gate, { ...base, ids }),
      edit: new BrandEdit(gate, base),
      approve: new BrandApprove(gate, base),
      archive: new BrandArchive(gate, { ...base, merges: new MemoryBrandMerges(brands) }),
      merge: new BrandMerge(gate, { ...base, merges: new MemoryBrandMerges(brands), ids }),
      dismiss: new BrandMergeQueueDismiss(gate, base),
      propose: new OwnBrandPropose(gate, {
        ...base,
        ids,
        brandReader: brands,
        eligibility: { isEligible: () => Promise.resolve(true) },
      }),
    };
  };

  beforeEach(() => {
    brands = new MemoryBrands();
    outbox = new RecordingOutbox();
    audits = [];
  });

  const actions = () => audits.map((entry) => entry.action);

  it('records an admin-created brand as active, with its origin and no name', async () => {
    const answer = await build().create.execute(context(), { name: 'Fuji Foods' });
    if (!answer.ok) throw new Error(answer.error.code);

    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      action: 'catalog.brand.created',
      targetType: 'catalog.brand',
      targetId: answer.value.brand.id,
      after: { status: 'active', origin: 'admin' },
    });
    expect(JSON.stringify(audits)).not.toContain('Fuji');
  });

  it('records a seller proposal as a draft with the seller origin', async () => {
    brands.ownBrandSellers.add(`${code}:${SELLER}`);

    const answer = await build().propose.execute(context('seller'), { name: 'Kiri Tea' });
    if (!answer.ok) throw new Error(answer.error.code);

    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      action: 'catalog.brand.proposed',
      targetId: answer.value.brandId,
      after: { status: 'draft', origin: 'seller' },
    });
  });

  it('records which parts of the content an edit changed, never the text', async () => {
    brands.seed(brandState(id(1), 'Fuji Foods'));

    const answer = await build().edit.execute(context(), {
      brandId: id(1),
      version: 1,
      name: 'Fuji Foods',
      summary: 'Noodles',
    });
    if (!answer.ok) throw new Error(answer.error.code);

    expect(audits[0]).toMatchObject({
      action: 'catalog.brand.edited',
      before: { status: 'active' },
      after: {
        status: 'active',
        nameChanged: false,
        slugChanged: false,
        summaryChanged: true,
        originCountryChanged: false,
        imagesChanged: false,
      },
    });
    expect(JSON.stringify(audits)).not.toContain('Noodles');
  });

  it('records the approval of a seller draft and the archive of a brand', async () => {
    brands.seed(brandState(id(2), 'Kiri Tea', { status: 'draft', proposedBySellerId: SELLER }));
    brands.seed(brandState(id(3), 'Old Co'));

    const approved = await build().approve.execute(context(), { brandId: id(2), version: 1 });
    const archived = await build().archive.execute(context(), { brandId: id(3), version: 1 });
    expect(approved.ok && archived.ok).toBe(true);

    expect(audits).toHaveLength(2);
    expect(audits[0]).toMatchObject({
      action: 'catalog.brand.approved',
      targetId: id(2),
      before: { status: 'draft' },
      after: { status: 'active', proposedBySeller: true },
    });
    expect(audits[1]).toMatchObject({
      action: 'catalog.brand.archived',
      targetId: id(3),
      before: { status: 'active' },
      after: { status: 'archived', reasonGiven: false, productsUnlinked: 0, spellingsFreed: 0 },
    });
  });

  it('keeps an archive reason on the brand and only that one was given in the audit row', async () => {
    brands.seed(brandState(id(6), 'Kiri Tea', { status: 'draft', proposedBySellerId: SELLER }));

    const answer = await build().archive.execute(context(), {
      brandId: id(6),
      version: 1,
      reason: '  Spelled like an existing brand.  ',
    });
    if (!answer.ok) throw new Error(answer.error.code);

    const stored = await brands.findById(market, id(6));
    expect(stored!.state).toMatchObject({
      status: 'archived',
      archiveReason: 'Spelled like an existing brand.',
    });
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      action: 'catalog.brand.archived',
      before: { status: 'draft' },
      after: { status: 'archived', reasonGiven: true },
    });
    expect(JSON.stringify(audits)).not.toContain('Spelled');
  });

  it('treats an empty or blank archive reason as none', async () => {
    brands.seed(brandState(id(7), 'Old Co'));

    const answer = await build().archive.execute(context(), {
      brandId: id(7),
      version: 1,
      reason: '   ',
    });
    if (!answer.ok) throw new Error(answer.error.code);

    expect((await brands.findById(market, id(7)))!.state.archiveReason).toBeNull();
    expect(audits[0]).toMatchObject({ after: { reasonGiven: false } });
  });

  it.each([
    ['over 500 characters', 'x'.repeat(501), 'too-long'],
    ['a control character', 'Not\u0007 ok', 'chars'],
    ['a line break', 'Line one\nLine two', 'chars'],
    ['a number', 42, 'type'],
  ])('refuses an archive reason with %s and changes nothing', async (_label, reason, problem) => {
    brands.seed(brandState(id(8), 'Old Co'));

    const answer = await build().archive.execute(context(), { brandId: id(8), version: 1, reason });

    expect(answer).toEqual({
      ok: false,
      error: { code: 'validation.failed', fields: [{ path: 'reason', code: problem }] },
    });
    expect((await brands.findById(market, id(8)))!.state).toMatchObject({
      status: 'active',
      archiveReason: null,
    });
    expect(audits).toHaveLength(0);
  });

  it('records a merge on the target with counts only, and the source its own row', async () => {
    brands.seed(brandState(id(4), 'Fuji Foods'));
    brands.seed(brandState(id(5), 'Fuji Food Co'));
    brands.productCounts.set(`${code}:${id(5)}`, 3);

    const answer = await build().merge.execute(context(), {
      brandId: id(4),
      sourceBrandIds: [id(5)],
    });
    if (!answer.ok) throw new Error(answer.error.code);

    expect(audits).toHaveLength(2);
    expect(audits[0]).toMatchObject({
      action: 'catalog.brand.merged-into',
      targetId: id(5),
      before: { status: 'active' },
      after: { status: 'archived', productsMoved: 3 },
    });
    expect(audits[1]).toMatchObject({
      action: 'catalog.brand.merged',
      targetId: id(4),
      after: { sourceCount: 1, aliasesAdded: answer.value.aliasesAdded.length },
    });
  });

  it('publishes the decision of a seller proposal: approved or turned down at once, merged held', async () => {
    brands.seed(brandState(id(10), 'Kiri Tea', { status: 'draft', proposedBySellerId: SELLER }));
    brands.seed(brandState(id(11), 'Kiri Leaf', { status: 'draft', proposedBySellerId: SELLER }));
    brands.seed(brandState(id(12), 'Kiri Co', { status: 'draft', proposedBySellerId: SELLER }));
    brands.seed(brandState(id(13), 'Kiri'));
    const use = build();

    expect((await use.approve.execute(context(), { brandId: id(10), version: 1 })).ok).toBe(true);
    expect((await use.archive.execute(context(), { brandId: id(11), version: 1 })).ok).toBe(true);
    const merged = await use.merge.execute(context(), {
      brandId: id(13),
      sourceBrandIds: [id(12)],
    });
    expect(merged.ok).toBe(true);

    expect(outbox.appended.map((event) => [event.type, event.payload])).toEqual([
      [
        'catalog.brand-proposal-decided.v1',
        { brandId: id(10), sellerId: SELLER, outcome: 'approved' },
      ],
      [
        'catalog.brand-proposal-decided.v1',
        { brandId: id(11), sellerId: SELLER, outcome: 'turned-down' },
      ],
      // For the site's content (brands upgrade PR 2.2), not the proposal's notice.
      [
        'catalog.brand-merged.v1',
        { mergeId: expect.any(String) as string, sourceBrandId: id(12), targetBrandId: id(13) },
      ],
    ]);
    expect(outbox.appended.map((event) => event.aggregateVersion)).toEqual([2, 2, 1]);
    // The merged proposal's notice waits 15 minutes for a possible Undo (brands upgrade PR 2.1);
    // catalog.send-brand-merge-notices publishes it (brand-merge-undo.use-cases.spec.ts).
  });

  it('publishes no decision for a brand no seller proposed, or one already live', async () => {
    brands.seed(brandState(id(14), 'Admin Draft', { status: 'draft' }));
    brands.seed(brandState(id(15), 'Live Co', { proposedBySellerId: SELLER }));
    brands.seed(brandState(id(16), 'Target'));
    const use = build();

    expect((await use.approve.execute(context(), { brandId: id(14), version: 1 })).ok).toBe(true);
    expect((await use.archive.execute(context(), { brandId: id(15), version: 1 })).ok).toBe(true);
    brands.seed(brandState(id(17), 'Live Two', { proposedBySellerId: SELLER }));
    const merged = await use.merge.execute(context(), {
      brandId: id(16),
      sourceBrandIds: [id(17)],
    });
    expect(merged.ok).toBe(true);

    // No proposal decision; the merge itself is told to the site's content (PR 2.2).
    expect(outbox.appended.map((event) => event.type)).toEqual(['catalog.brand-merged.v1']);
  });

  it('links the unbranded published products that name an approved brand', async () => {
    brands.seed(brandState(id(18), 'Kiri Tea', { status: 'draft', proposedBySellerId: SELLER }));
    brands.unbranded.set(`${code}:kiri tea`, 2);

    const answer = await build().approve.execute(context(), { brandId: id(18), version: 1 });
    expect(answer.ok).toBe(true);

    expect(brands.unbranded.get(`${code}:kiri tea`) ?? 0).toBe(0);
  });

  it('records one row per brand of a group kept apart', async () => {
    brands.seed(brandState(id(6), 'Fuji Foods'));
    brands.seed(brandState(id(7), 'Fuji-Foods'));
    brands.candidates.push(
      { groupKey: 'fujifoods', brandId: id(6), status: 'open' },
      { groupKey: 'fujifoods', brandId: id(7), status: 'open' },
    );

    const answer = await build().dismiss.execute(context(), { groupKey: 'fujifoods' });

    expect(answer).toEqual({ ok: true, value: { resolved: 2 } });
    expect(actions()).toEqual(['catalog.brand.merge-dismissed', 'catalog.brand.merge-dismissed']);
    expect(audits.map((entry) => entry.targetId)).toEqual([id(6), id(7)]);
    expect(audits[0]).toMatchObject({ after: { groupSize: 2 } });
  });

  it('writes no row for a refused write', async () => {
    brands.seed(brandState(id(8), 'Fuji Foods'));

    const stale = await build().edit.execute(context(), {
      brandId: id(8),
      version: 9,
      name: 'Fuji Foods',
    });
    const unknown = await build().approve.execute(context(), { brandId: id(9), version: 1 });
    const none = await build().dismiss.execute(context(), { groupKey: 'nothing' });

    expect(stale).toMatchObject({ ok: false, error: { code: 'conflict.stale' } });
    expect(unknown).toMatchObject({ ok: false, error: { code: 'brand.not-found' } });
    expect(none).toMatchObject({
      ok: false,
      error: { code: 'brand-merge-queue.group-not-found' },
    });
    expect(audits).toEqual([]);
  });
});
