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
  MemoryBrandMerges,
  MemoryBrands,
} from '../../../../../test/support/catalog-brand-fakes';
import { RecordingOutbox } from '../../../../../test/support/catalog-tag-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../../test/support/test-config';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import type { ChangeActorSource } from '../../../../platform/audit/change-trail';
import type { AuthorisationCheck } from '../../../../platform/authz';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { CATALOG_BRAND_EDIT, CATALOG_BRAND_READ } from '../../contracts/permissions';
import type { BrandContentUse, BrandContentUses } from '../../contracts/brand-content-uses';
import { PurgeBrandMergeMoves } from './purge-brand-merge-moves.use-case';
import { SendBrandMergeNotices } from './send-brand-merge-notices.use-case';
import { BrandArchive } from './brand-archive.use-case';
import { BrandMergeImpact } from './brand-merge-impact.use-case';
import { BrandMergeUndo } from './brand-merge-undo.use-case';
import { BrandMerge } from './brand-merge.use-case';
import { BrandMerges } from './brand-merges.use-case';

// Brands upgrade PR 2.1 (design admin/brands-upgrade v3 section 6): a merge leaves a record per
// source and a run per Market; Undo within 30 days puts back what is still as the merge left it,
// refuses a chain out of order, brings the source back only with the last Market, and cancels the
// seller notice held for 15 minutes. The product rule (same brand text key) is proved against the
// database in prisma-brand-merge.store.db-spec.ts.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-12-23T10:00:00Z');
const ADMIN = '01990000-0000-7000-8000-0000000000a1';
const SELLER = '01990000-0000-7000-8000-0000000000a3' as Id<'Seller'>;
const id = (n: number) =>
  `01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}` as Id<'Brand'>;
const [A, B, C, P] = [id(1), id(2), id(3), id(4)];

describe.each(['AU', 'ZZ'] as const)('brand merge records and Undo in market %s', (code) => {
  const other = code === 'AU' ? 'ZZ' : 'AU';
  const market: MarketContext = testMarketContext(code, 'default');
  const otherMarket: MarketContext = testMarketContext(other, 'default');
  const contextOf = (m: MarketContext): CallContext =>
    testCallContext(
      m,
      testAuthenticatedActor(m, {
        population: 'admin',
        accountId: ADMIN as never,
        sessionId: '01990000-0000-7000-8000-0000000000a2' as never,
        sellerId: null,
      }),
    );
  const context = (): CallContext => contextOf(market);

  let brands: MemoryBrands;
  let merges: MemoryBrandMerges;
  let audits: AuditEntry[];
  let outbox: RecordingOutbox;
  /** What the site's content answers; null: it cannot be read. */
  let content: ReadonlyMap<string, BrandContentUse> | null;
  let asked: { targetId: string; brandIds: readonly string[] }[];
  let granted: string[];
  let clock: FixedClock;
  let ids: SequenceIdGenerator;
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
  const actors: ChangeActorSource = {
    labelsOf: (_c, ids) =>
      Promise.resolve(
        new Map(
          ids.map((accountId) => [accountId, { kind: 'member' as const, displayName: 'Sara A.' }]),
        ),
      ),
  };

  const contentUses: BrandContentUses = {
    usesOf: (_c, input) => {
      asked.push(input);
      return Promise.resolve(content);
    },
  };
  const eventsOf = (...types: string[]) =>
    outbox.appended.filter((event) => types.includes(event.type));
  const notices = () => eventsOf('catalog.brand-proposal-decided.v1');
  const mergeEvents = () => eventsOf('catalog.brand-merged.v1', 'catalog.brand-merge-undone.v1');

  const build = () => {
    const gate = createUseCaseGate(markets, check);
    const deps = { unitOfWork, brands, merges, clock, audit, outbox };
    return {
      merge: new BrandMerge(gate, { ...deps, ids }),
      undo: new BrandMergeUndo(gate, deps),
      impact: new BrandMergeImpact(gate, { unitOfWork, brands, merges, contentUses }),
      list: new BrandMerges(gate, { unitOfWork, brands, merges, clock, actors }),
      notices: new SendBrandMergeNotices(gate, { unitOfWork, brands, merges, clock, outbox }),
      purge: new PurgeBrandMergeMoves(gate, { unitOfWork, merges, clock }),
    };
  };

  const products = (m: MarketContext, brandId: string) =>
    brands.productCounts.get(`${m.marketId}:${brandId}`) ?? 0;

  beforeEach(() => {
    brands = new MemoryBrands();
    merges = new MemoryBrandMerges(brands);
    audits = [];
    outbox = new RecordingOutbox();
    content = new Map();
    asked = [];
    granted = [CATALOG_BRAND_EDIT.key, CATALOG_BRAND_READ.key];
    clock = new FixedClock(T0);
    ids = new SequenceIdGenerator(clock);
    brands.seed(brandState(A, 'Al-Noor Foods'));
    brands.seed(brandState(B, 'Al Noor Foods', { slug: 'al-noor-foods-co' }));
    brands.seed(brandState(C, 'Noor Group'));
    brands.seedAlias(A, 'AL NOOR');
    brands.productCounts.set(`${code}:${A}`, 11);
    brands.productCounts.set(`${code}:${B}`, 4);
    brands.sellerCounts.set(`${code}:${A}`, 2);
    brands.candidates.push(
      { groupKey: 'alnoorfoods', brandId: A, status: 'open' },
      { groupKey: 'alnoorfoods', brandId: B, status: 'open' },
    );
  });

  async function mergeAIntoB(m: MarketContext = market): Promise<string> {
    const answer = await build().merge.execute(contextOf(m), { brandId: B, sourceBrandIds: [A] });
    if (!answer.ok) throw new Error(answer.error.code);
    return answer.value.merged[0]!.mergeId!;
  }

  it('records the merge: prior status, spellings, the Duplicates rows and the moved products', async () => {
    const answer = await build().merge.execute(context(), { brandId: B, sourceBrandIds: [A] });
    expect(answer.ok).toBe(true);
    if (!answer.ok) return;
    const [row] = answer.value.merged;
    expect(row).toMatchObject({ brandId: A, productsMoved: 11, productsLinked: 0 });
    const record = merges.merges.get(row!.mergeId!)!;
    expect(record).toMatchObject({
      sourceBrandId: A,
      targetBrandId: B,
      sourcePriorStatus: 'active',
      proposal: false,
      sourceAliases: ['AL NOOR'],
      nameAlias: 'Al-Noor Foods',
      openRuns: 1,
      undoneAt: null,
    });
    expect([...record.resolvedCandidates].sort()).toEqual([A, B]);
    const run = merges.runs.get(`${code}:${row!.mergeId}`)!;
    expect(run).toMatchObject({ productsMoved: 11, noticeState: 'none', noticeDueAt: null });
    expect(run.undoUntil.toString()).toBe('2027-01-22T10:00:00Z');
    expect(audits.map((entry) => [entry.action, entry.targetId])).toEqual([
      ['catalog.brand.merged-into', A],
      ['catalog.brand.merged', B],
    ]);
  });

  it('undoes it: products, status, spellings and Duplicates rows come back; both brands audited', async () => {
    const mergeId = await mergeAIntoB();
    audits = [];
    const undone = await build().undo.execute(context(), { mergeId });
    expect(undone.ok ? 'ok' : undone.error).toBe('ok');
    if (!undone.ok) return;
    expect(undone.value).toMatchObject({ productsBack: 11, productsKept: 0, brandBack: true });
    expect(undone.value.source).toMatchObject({ id: A, status: 'active' });
    expect(brands.brands.get(A)).toMatchObject({ status: 'active', mergedIntoId: null });
    expect(products(market, A)).toBe(11);
    expect(products(market, B)).toBe(4);
    expect(brands.aliases.get('al noor')).toBe(A);
    expect(brands.aliases.has('al-noor foods')).toBe(false);
    expect(brands.candidates.every((row) => row.status === 'open')).toBe(true);
    expect(merges.merges.get(mergeId)).toMatchObject({ openRuns: 0, undoneBy: ADMIN });
    expect(audits.map((entry) => [entry.action, entry.targetId, entry.after])).toEqual([
      [
        'catalog.brand.merge-undone',
        B,
        { side: 'target', productsBack: 11, productsKept: 0, brandBack: true },
      ],
      [
        'catalog.brand.merge-undone',
        A,
        { side: 'source', productsBack: 11, productsKept: 0, brandBack: true },
      ],
    ]);
    const again = await build().undo.execute(context(), { mergeId });
    expect(!again.ok && again.error.code).toBe('brand-merge.already-undone');
  });

  it('leaves the products published again since on the target and counts them', async () => {
    const mergeId = await mergeAIntoB();
    merges.keepOnTarget.set(merges.runs.get(`${code}:${mergeId}`)!.id, 2);
    const listed = await build().list.execute(context(), { brandId: A });
    expect(listed.ok && listed.value.items[0]).toMatchObject({
      mergeId,
      role: 'source',
      canUndo: true,
      undoBlockedBy: null,
      mergedBy: { kind: 'member', displayName: 'Sara A.' },
      here: { productsMoved: 11, returnable: { back: 9, total: 11 } },
    });
    const undone = await build().undo.execute(context(), { mergeId });
    expect(undone.ok && undone.value).toMatchObject({ productsBack: 9, productsKept: 2 });
    expect(products(market, B)).toBe(6);
  });

  it('refuses the Undo of the first merge of a chain until the later one is undone', async () => {
    const first = await mergeAIntoB();
    const later = await build().merge.execute(context(), { brandId: C, sourceBrandIds: [B] });
    if (!later.ok) throw new Error(later.error.code);
    const laterId = later.value.merged[0]!.mergeId!;

    const refused = await build().undo.execute(context(), { mergeId: first });
    expect(!refused.ok && refused.error).toEqual({
      code: 'brand-merge.later-merge-first',
      later: { mergeId: laterId, brandId: C },
    });
    const listed = await build().list.execute(context(), { brandId: A });
    expect(listed.ok && listed.value.items[0]).toMatchObject({
      canUndo: false,
      undoBlockedBy: { mergeId: laterId, brandId: C },
    });

    expect((await build().undo.execute(context(), { mergeId: laterId })).ok).toBe(true);
    expect((await build().undo.execute(context(), { mergeId: first })).ok).toBe(true);
    expect(brands.brands.get(A)?.status).toBe('active');
    expect(brands.brands.get(B)?.status).toBe('active');
  });

  it('refuses an Undo after 30 days, and an unknown merge', async () => {
    const mergeId = await mergeAIntoB();
    clock.advance(Temporal.Duration.from({ hours: 30 * 24, seconds: 1 }));
    const late = await build().undo.execute(context(), { mergeId });
    expect(!late.ok && late.error.code).toBe('brand-merge.undo-expired');
    for (const unknown of [id(99), 'nope', undefined]) {
      const missing = await build().undo.execute(context(), { mergeId: unknown });
      expect(!missing.ok && missing.error.code).toBe('brand-merge.not-found');
    }
    clock.advance(Temporal.Duration.from({ hours: 1 }));
    expect(await build().purge.execute(testCallContext(market, 'system'), {})).toEqual({
      ok: true,
      value: { runs: 1 },
    });
  });

  it('keeps each Market apart: the source comes back only when the last Market undoes', async () => {
    brands.productCounts.set(`${other}:${A}`, 5);
    const mergeId = await mergeAIntoB();
    // The same merge run again by an admin of the other Market moves that Market's products.
    expect(await mergeAIntoB(otherMarket)).toBe(mergeId);
    expect(products(otherMarket, B)).toBe(5);
    expect(merges.merges.get(mergeId)?.openRuns).toBe(2);

    const here = await build().undo.execute(context(), { mergeId });
    expect(here.ok && here.value).toMatchObject({ productsBack: 11, brandBack: false });
    expect(brands.brands.get(A)).toMatchObject({ status: 'archived', mergedIntoId: B });
    expect(products(otherMarket, B)).toBe(5);

    const there = await build().undo.execute(contextOf(otherMarket), { mergeId });
    expect(there.ok && there.value).toMatchObject({ productsBack: 5, brandBack: true });
    expect(brands.brands.get(A)).toMatchObject({ status: 'active', mergedIntoId: null });
  });

  it('links the proposal products, holds the seller notice 15 minutes and lets Undo cancel it', async () => {
    brands.seed(brandState(P, 'Noor Fresh', { status: 'draft', proposedBySellerId: SELLER }));
    brands.unbranded.set(`${code}:noor fresh`, 3);
    const use = build();
    const merged = await use.merge.execute(context(), { brandId: B, sourceBrandIds: [P] });
    if (!merged.ok) throw new Error(merged.error.code);
    expect(merged.value.merged[0]).toMatchObject({ productsLinked: 3 });
    expect(notices()).toHaveLength(0);

    const system = testCallContext(market, 'system');
    clock.advance(Temporal.Duration.from({ minutes: 14 }));
    expect(await use.notices.execute(system, {})).toEqual({
      ok: true,
      value: { sent: 0, skipped: 0 },
    });

    // Undone before the 15 minutes: no notice ever, and the linked products lose the brand again.
    const undone = await use.undo.execute(context(), { mergeId: merged.value.merged[0]!.mergeId });
    expect(undone.ok && undone.value).toMatchObject({ productsBack: 3, brandBack: true });
    expect(brands.brands.get(P)).toMatchObject({ status: 'draft', mergedIntoId: null });
    clock.advance(Temporal.Duration.from({ minutes: 2 }));
    expect(await use.notices.execute(system, {})).toEqual({
      ok: true,
      value: { sent: 0, skipped: 0 },
    });
    expect(notices()).toHaveLength(0);

    // Merged again and left alone: the notice goes out once its time comes.
    const again = await use.merge.execute(context(), { brandId: B, sourceBrandIds: [P] });
    if (!again.ok) throw new Error(again.error.code);
    clock.advance(Temporal.Duration.from({ minutes: 15 }));
    expect(await use.notices.execute(system, {})).toEqual({
      ok: true,
      value: { sent: 1, skipped: 0 },
    });
    expect(notices().map((event) => [event.type, event.payload])).toEqual([
      ['catalog.brand-proposal-decided.v1', { brandId: P, sellerId: SELLER, outcome: 'merged' }],
    ]);
    expect(await use.notices.execute(system, {})).toEqual({
      ok: true,
      value: { sent: 0, skipped: 0 },
    });
  });

  it('tells the seller the proposal waits again when the merge notice was already sent', async () => {
    brands.seed(brandState(P, 'Noor Fresh', { status: 'draft', proposedBySellerId: SELLER }));
    const use = build();
    const merged = await use.merge.execute(context(), { brandId: B, sourceBrandIds: [P] });
    if (!merged.ok) throw new Error(merged.error.code);
    clock.advance(Temporal.Duration.from({ minutes: 15 }));
    await use.notices.execute(testCallContext(market, 'system'), {});
    const undone = await use.undo.execute(context(), { mergeId: merged.value.merged[0]!.mergeId });
    expect(undone.ok).toBe(true);
    const { mergeId } = merged.value.merged[0]!;
    const told = { mergeId, sourceBrandId: P, targetBrandId: B };
    expect(outbox.appended.map((event) => [event.type, event.payload])).toEqual([
      ['catalog.brand-merged.v1', told],
      ['catalog.brand-proposal-decided.v1', { brandId: P, sellerId: SELLER, outcome: 'merged' }],
      ['catalog.brand-merge-undone.v1', told],
      ['catalog.brand-proposal-reopened.v1', { brandId: P, sellerId: SELLER }],
    ]);
  });

  it('refuses while a third brand has the name of the source', async () => {
    const mergeId = await mergeAIntoB();
    // An admin took the name off the target, and another brand has it now.
    await brands.removeAliases(market, B, ['Al-Noor Foods']);
    brands.seed(brandState(P, 'Al-Noor Foods', { slug: 'al-noor-foods-new' }));
    const undone = await build().undo.execute(context(), { mergeId });
    expect(!undone.ok && undone.error).toMatchObject({
      code: 'brand.alias-taken',
      alias: 'Al-Noor Foods',
      brands: [{ id: P }],
    });
    expect(brands.brands.get(A)?.status).toBe('archived');
  });

  describe('when the target was archived since', () => {
    const archiveTarget = async () => {
      const archive = new BrandArchive(createUseCaseGate(markets, check), {
        unitOfWork,
        brands,
        merges,
        clock,
        audit,
        outbox,
      });
      const answer = await archive.execute(context(), {
        brandId: B,
        version: brands.brands.get(B)!.version,
        products: 'unlink',
      });
      if (!answer.ok) throw new Error(answer.error.code);
    };

    it('gives the source its spellings back from those the archive set aside', async () => {
      brands.seedAlias(B, 'Noor Co');
      const mergeId = await mergeAIntoB();
      await archiveTarget();
      const run = merges.runs.get(`${code}:${mergeId}`)!;
      merges.keepOnTarget.set(run.id, 11);

      const undone = await build().undo.execute(context(), { mergeId });
      expect(undone.ok && undone.value).toMatchObject({ productsBack: 0, productsKept: 11 });
      expect(brands.brands.get(A)).toMatchObject({ status: 'active', mergedIntoId: null });
      expect(await brands.aliasesOf(market, A)).toEqual(['AL NOOR']);
      // The target keeps its own spelling aside; the one made of the source's name is gone.
      expect(await brands.asideAliasesOf(market, B)).toEqual(['Noor Co']);
    });

    it('refuses while another brand has the name or a spelling the source would take', async () => {
      const mergeId = await mergeAIntoB();
      await archiveTarget();
      brands.seedAlias(C, 'al noor');
      const undone = await build().undo.execute(context(), { mergeId });
      expect(!undone.ok && undone.error).toMatchObject({
        code: 'brand.alias-taken',
        alias: 'AL NOOR',
        brands: [{ id: C, name: 'Noor Group' }],
      });
      expect(brands.brands.get(A)).toMatchObject({ status: 'archived', mergedIntoId: B });
    });
  });

  describe('an archived brand whose Restore is refused', () => {
    // P was archived with a note; since then B took its spelling, and C its other one.
    beforeEach(() => {
      brands.seed(
        brandState(P, 'Noor Fresh', { status: 'archived', archiveReason: 'No longer sold' }),
      );
      brands.aside.set(P, ['NF', 'Noor Frsh', 'NoorF']);
      brands.seedAlias(B, 'Noor Frsh');
      brands.seedAlias(C, 'NF');
      brands.unbranded.set(`${code}:noor fresh`, 3);
      brands.unbranded.set(`${code}:nf`, 2);
      brands.unbranded.set(`${other}:noor fresh`, 6);
    });
    const mergePIntoB = async () => {
      const answer = await build().merge.execute(context(), { brandId: B, sourceBrandIds: [P] });
      if (!answer.ok) throw new Error(answer.error.code);
      return answer.value.merged[0]!;
    };

    it('previews what the merge into the brand that took a spelling brings', async () => {
      const answer = await build().impact.execute(context(), { brandId: B, sourceBrandIds: P });
      if (!answer.ok) throw new Error(answer.error.code);
      expect(answer.value.sources).toMatchObject([
        {
          id: P,
          products: 0,
          // `NF` is C's and `Noor Frsh` is B's already.
          productsLinked: 3,
          spellings: ['Noor Fresh', 'NoorF'],
          redirect: { from: 'noor-fresh', to: 'al-noor-foods-co' },
          refusal: null,
          repeat: false,
        },
      ]);
      expect(answer.value.totals).toMatchObject({ products: 0, productsLinked: 3, spellings: 2 });
      expect(brands.brands.get(P)?.mergedIntoId).toBeNull();
    });

    it('merges it, links its products, and tells no seller', async () => {
      const row = await mergePIntoB();
      expect(row).toMatchObject({ brandId: P, productsMoved: 0, productsLinked: 3 });
      expect(brands.brands.get(P)).toMatchObject({ status: 'archived', mergedIntoId: B });
      expect(await brands.aliasesOf(market, B)).toEqual(['Noor Fresh', 'Noor Frsh', 'NoorF']);
      expect(await brands.aliasesOf(market, C)).toEqual(['NF']);
      expect(merges.merges.get(row.mergeId!)).toMatchObject({
        sourcePriorStatus: 'archived',
        proposal: false,
        sourceAliases: ['NoorF'],
        nameAlias: 'Noor Fresh',
      });
      expect(merges.runs.get(`${code}:${row.mergeId}`)).toMatchObject({ noticeState: 'none' });
      const listed = await build().list.execute(context(), { brandId: P });
      expect(listed.ok && listed.value.items[0]).toMatchObject({ sourcePriorStatus: 'archived' });
    });

    it('goes back to archived on Undo, with its note and its own spellings kept aside', async () => {
      const { mergeId } = await mergePIntoB();
      const undone = await build().undo.execute(context(), { mergeId });
      expect(undone.ok ? undone.value : undone.error).toMatchObject({
        productsBack: 3,
        source: { status: 'archived' },
      });
      expect(brands.brands.get(P)).toMatchObject({
        status: 'archived',
        mergedIntoId: null,
        archiveReason: 'No longer sold',
      });
      expect(await brands.asideAliasesOf(market, P)).toEqual(['NF', 'Noor Frsh', 'NoorF']);
      expect(await brands.aliasesOf(market, B)).toEqual(['Noor Frsh']);
    });

    it('refuses to merge it into a brand that took nothing of it', async () => {
      const merged = await build().merge.execute(context(), { brandId: A, sourceBrandIds: [P] });
      expect(!merged.ok && merged.error.code).toBe('brand.merge-source-archived');
      const seen = await build().impact.execute(context(), { brandId: A, sourceBrandIds: P });
      expect(seen.ok && seen.value.sources[0]).toMatchObject({
        refusal: 'brand.merge-source-archived',
        productsLinked: 0,
        spellings: [],
      });
    });
  });

  it('counts the products a proposal merge would link', async () => {
    brands.seed(brandState(P, 'Noor Fresh', { status: 'draft', proposedBySellerId: SELLER }));
    brands.unbranded.set(`${code}:noor fresh`, 3);
    const answer = await build().impact.execute(context(), {
      brandId: B,
      sourceBrandIds: `${A},${P}`,
    });
    if (!answer.ok) throw new Error(answer.error.code);
    expect(answer.value.sources.map((source) => source.productsLinked)).toEqual([0, 3]);
    expect(answer.value.totals).toMatchObject({ products: 11, productsLinked: 3 });
  });

  it('previews the impact without changing anything', async () => {
    brands.seed(brandState(P, 'Old Brand', { status: 'archived' }));
    const answer = await build().impact.execute(context(), {
      brandId: B,
      sourceBrandIds: `${A},${P}`,
    });
    expect(answer.ok).toBe(true);
    if (!answer.ok) return;
    expect(answer.value.sources).toMatchObject([
      {
        id: A,
        products: 11,
        sellers: 2,
        spellings: ['Al-Noor Foods', 'AL NOOR'],
        duplicatesClosed: 1,
        redirect: { from: brands.brands.get(A)!.slug, to: brands.brands.get(B)!.slug },
        refusal: null,
        repeat: false,
      },
      {
        id: P,
        refusal: 'brand.merge-source-archived',
        spellings: [],
        redirect: null,
        content: {
          sliderCount: 0,
          sliders: [],
          showcaseCount: 0,
          showcases: [],
          menuPage: false,
        },
      },
    ]);
    expect(answer.value.totals).toEqual({
      products: 11,
      sellers: 2,
      productsLinked: 0,
      spellings: 2,
      duplicatesClosed: 2,
      redirects: 1,
      content: { sliders: 0, showcases: 0, menuPages: 0 },
    });
    expect(answer.value.undoDays).toBe(30);
    expect(brands.brands.get(A)?.status).toBe('active');

    const bad = await build().impact.execute(context(), { brandId: B, sourceBrandIds: '' });
    expect(!bad.ok && bad.error.code).toBe('validation.failed');
    // As many sources as one bulk merge takes (50), and no more.
    const list = (count: number) =>
      Array.from(
        { length: count },
        (_, i) => `0190a000-0000-7000-8000-${String(i).padStart(12, '0')}`,
      );
    const many = await build().impact.execute(context(), { brandId: B, sourceBrandIds: list(51) });
    expect(!many.ok && many.error).toMatchObject({
      code: 'validation.failed',
      fields: [{ path: 'sourceBrandIds', code: 'too-many' }],
    });
    const bulk = await build().impact.execute(context(), { brandId: B, sourceBrandIds: list(50) });
    expect(!bulk.ok && bulk.error.code).toBe('brand.not-found');
    const notActive = await build().impact.execute(context(), { brandId: P, sourceBrandIds: A });
    expect(!notActive.ok && notActive.error.code).toBe('brand.merge-target-not-active');
  });

  it('tells the content once per run, and again when it is undone (PR 2.2)', async () => {
    brands.productCounts.set(`${other}:${A}`, 5);
    const mergeId = await mergeAIntoB();
    // A repeat in this Market moves only products; the other Market's first run is its own.
    await mergeAIntoB();
    await mergeAIntoB(otherMarket);
    await build().undo.execute(context(), { mergeId });
    const run = merges.runs.get(`${code}:${mergeId}`)!;
    const otherRun = merges.runs.get(`${other}:${mergeId}`)!;
    const payload = { mergeId, sourceBrandId: A, targetBrandId: B };
    expect(
      mergeEvents().map((e) => [e.type, e.aggregateId, e.aggregateVersion, e.payload]),
    ).toEqual([
      ['catalog.brand-merged.v1', run.id, 1, payload],
      ['catalog.brand-merged.v1', otherRun.id, 1, payload],
      ['catalog.brand-merge-undone.v1', run.id, run.version, payload],
    ]);
    expect(run.version).toBeGreaterThan(1);
  });

  it('shows the content that would follow, each item once in the totals (PR 2.2)', async () => {
    const home = { id: 's1', name: 'Home top' };
    const brandsRow = { id: 'v1', name: 'Brands' };
    content = new Map([
      [A, { sliders: [home], showcases: [brandsRow], menuPage: true }],
      [C, { sliders: [home], showcases: [], menuPage: true }],
    ]);
    const input = { brandId: B, sourceBrandIds: `${A},${C}` };
    const answer = await build().impact.execute(context(), input);
    if (!answer.ok) throw new Error(answer.error.code);
    expect(asked).toEqual([{ targetId: B, brandIds: [A, C] }]);
    expect(answer.value.sources.map((source) => source.content)).toEqual([
      { sliderCount: 1, sliders: [home], showcaseCount: 1, showcases: [brandsRow], menuPage: true },
      { sliderCount: 1, sliders: [home], showcaseCount: 0, showcases: [], menuPage: true },
    ]);
    expect(answer.value.totals.content).toEqual({ sliders: 1, showcases: 1, menuPages: 1 });

    // Without the key for sliders their names do not come: only the counts, still each item once.
    const hidden = { ...home, name: null };
    content = new Map([
      [A, { sliders: [hidden], showcases: [brandsRow], menuPage: true }],
      [C, { sliders: [hidden], showcases: [], menuPage: true }],
    ]);
    const counted = await build().impact.execute(context(), input);
    if (!counted.ok) throw new Error(counted.error.code);
    expect(counted.value.sources.map((source) => source.content)).toEqual([
      { sliderCount: 1, sliders: [], showcaseCount: 1, showcases: [brandsRow], menuPage: true },
      { sliderCount: 1, sliders: [], showcaseCount: 0, showcases: [], menuPage: true },
    ]);
    expect(counted.value.totals.content).toEqual({ sliders: 1, showcases: 1, menuPages: 1 });
    asked = [];

    content = null;
    const unknown = await build().impact.execute(context(), input);
    if (!unknown.ok) throw new Error(unknown.error.code);
    expect(unknown.value.sources.map((source) => source.content)).toEqual([null, null]);
    expect(unknown.value.totals).toMatchObject({ products: 11, content: null });

    // Merged here already: its content has moved, so only a Market with no run yet would ask.
    await mergeAIntoB();
    asked = [];
    await build().impact.execute(context(), { brandId: B, sourceBrandIds: A });
    expect(asked).toEqual([]);
    await build().impact.execute(contextOf(otherMarket), { brandId: B, sourceBrandIds: A });
    expect(asked).toEqual([{ targetId: B, brandIds: [A] }]);
  });

  it('needs catalog.brand.edit to undo and catalog.brand.read to preview', async () => {
    const mergeId = await mergeAIntoB();
    granted = [CATALOG_BRAND_READ.key];
    const undo = await build().undo.execute(context(), { mergeId });
    expect(!undo.ok && undo.error.code).toBe('access.denied');
    granted = [];
    const impact = await build().impact.execute(context(), { brandId: B, sourceBrandIds: A });
    expect(!impact.ok && impact.error.code).toBe('access.denied');
    const list = await build().list.execute(context(), { brandId: A });
    expect(!list.ok && list.error.code).toBe('access.denied');
  });
});
