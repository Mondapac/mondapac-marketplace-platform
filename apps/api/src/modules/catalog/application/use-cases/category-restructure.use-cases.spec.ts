import type {
  AuditEntry,
  CallContext,
  Id,
  MarketContext,
  PendingEvent,
  Result,
} from '@mondapac/shared-kernel';
import { err, ok, Temporal } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import {
  MemoryCategoryEditStore,
  MemoryCategoryRestructureStore,
  MemoryTreeVersion,
} from '../../../../../test/support/catalog-category-editor-fakes';
import {
  MemoryCategoryTaxRuleStore,
  MemoryStepUp,
  PROOF_SESSION,
} from '../../../../../test/support/catalog-category-tax-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../../test/support/test-config';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import type { AuthorisationCheck } from '../../../../platform/authz';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import type { EventDelivery } from '../../../../platform/events/event-delivery';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import {
  CATALOG_CATEGORY_TAX_MANAGE,
  CATALOG_CATEGORY_TREE_RESTRUCTURE,
} from '../../contracts/permissions';
import type { EditableCategory } from '../../domain/category-edit';
import { ConfigCatalogMarketPolicy } from '../../infrastructure/config-catalog-market-policy';
import { RESTRUCTURE_MAX_PRODUCTS } from '../categories/category-restructure';
import {
  applied,
  RecordingProposer,
  RecordingReview,
} from '../../../../../test/support/system-request-fakes';
import { CategoryActionApplier, type CatalogueStructureDependencies } from '../catalogue-appliers';
import { CategoryMoveReverter } from '../catalogue-structure-reverters';
import type {
  CategoryRetirementCheck,
  CategoryRetirementRefusal,
} from '../ports/category-retirement-check';
import type { OfferRepository } from '../ports/offer.repository';
import type { PlatformCategoryRepository } from '../ports/platform-category.repository';
import type { TagReevaluationRequestRepository } from '../ports/tag-reevaluation-requests';
import { CategoryArchive } from './category-archive.use-case';
import { CategoryMerge } from './category-merge.use-case';
import { CategoryMove, type CategoryMoveDependencies } from './category-move.use-case';
import { CategoryMoveTaxDraft } from './category-move-tax-draft.use-case';
import { CategoryTaxManageProbe } from './category-tax-manage-probe.use-case';
import { FakeTaxControls } from '../../../../../test/support/tax-controls-fakes';
import { ReportRetiredCategories } from './report-retired-categories.use-case';

// Move, merge and archive in memory (categories package C4a), on both Market fixtures: the key,
// the admin population and the acting-as refusal; the reason note at its bounds; the
// certification check outside any unit, fail closed, and a plan that grows past what it cleared;
// the tag cap from Market configuration; the revisions, the audit row, the events and the
// re-asked badges (M1). The SQL is in test/db/catalog-category-restructure.db-spec.ts.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const policy = new ConfigCatalogMarketPolicy(markets);
const T0 = Temporal.Instant.from('2026-11-05T10:00:00Z');
const ADMIN = '01990000-0000-7000-8000-0000000000b1';
const REASON = 'Pantry aisle reorganised';

const cat = (n: number): Id<'Category'> =>
  `01990000-0000-7000-8000-${(0xc00 + n).toString(16).padStart(12, '0')}` as Id<'Category'>;
const product = (n: number) =>
  `01990000-0000-7000-8000-${(0xa00 + n).toString(16).padStart(12, '0')}`;
const revision = (n: number) =>
  `01990000-0000-7000-8000-${(0xb00 + n).toString(16).padStart(12, '0')}`;

describe.each(['AU', 'ZZ'] as const)('category restructure use cases in market %s', (code) => {
  const market: MarketContext = testMarketContext(code, 'default');
  const english = policy.locales(market).default;
  const maxTags = policy.maxCategoryChangeTags(market);

  const context = (population: 'admin' | 'seller' = 'admin'): CallContext =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId: ADMIN as never,
        sessionId: '01990000-0000-7000-8000-0000000000b2' as never,
        sellerId:
          population === 'seller' ? ('01990000-0000-7000-8000-0000000000b3' as never) : null,
      }),
    );
  const otherAdmin = (): CallContext =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'admin',
        accountId: '01990000-0000-7000-8000-0000000000c1' as never,
        sessionId: '01990000-0000-7000-8000-0000000000c2' as never,
        sellerId: null,
      }),
    );
  const otherMarket = (): CallContext => {
    const elsewhere = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');
    return testCallContext(
      elsewhere,
      testAuthenticatedActor(elsewhere, {
        population: 'admin',
        accountId: ADMIN as never,
        sessionId: '01990000-0000-7000-8000-0000000000b2' as never,
        sellerId: null,
      }),
    );
  };
  const actingAs = (): CallContext => {
    const base = context();
    return { ...base, actor: { ...base.actor, actingAs: { adminAccountId: ADMIN } } as never };
  };

  let store: MemoryCategoryEditStore;
  let restructure: MemoryCategoryRestructureStore;
  let tree: MemoryTreeVersion;
  let audits: AuditEntry[];
  let events: PendingEvent[];
  let allow: boolean;
  let unitOpen: boolean;
  let checkInsideUnit: boolean;
  let asked: string[][];
  let answer: () => Promise<Result<void, CategoryRetirementRefusal>>;
  let offersSaved: string[];
  let requests: { productId: string; productRevisionId: string }[];
  let taxRules: MemoryCategoryTaxRuleStore;
  let stepUp: MemoryStepUp;
  let allowTax: boolean;
  let review: RecordingReview;
  let proposer: RecordingProposer;

  const check: AuthorisationCheck = {
    check: (_context, declaration) =>
      Promise.resolve(
        allow &&
          declaration.rule.kind === 'permissions' &&
          declaration.rule.allOf.every(
            (key) =>
              key === CATALOG_CATEGORY_TREE_RESTRUCTURE.key ||
              (allowTax && key === CATALOG_CATEGORY_TAX_MANAGE.key),
          )
          ? { allowed: true }
          : { allowed: false, denial: { code: 'access.denied' } },
      ),
  };
  // `err` and an exception commit nothing (P 3.1): the memory stores go back to the unit's start.
  const unitOfWork = {
    run: async <T, E>(_m: MarketContext, work: () => Promise<Result<T, E>>) => {
      const saved = {
        rows: new Map(store.rows),
        revisions: store.revisions.length,
        version: tree.version,
        audits: audits.length,
        events: events.length,
        offers: offersSaved.length,
        requests: requests.length,
        relinked: restructure.relinked.length,
      };
      const undoTax = taxRules.snapshot();
      const rollback = (): void => {
        undoTax();
        store.rows = saved.rows;
        store.revisions.length = saved.revisions;
        tree.version = saved.version;
        audits.length = saved.audits;
        events.length = saved.events;
        offersSaved.length = saved.offers;
        requests.length = saved.requests;
        restructure.relinked.length = saved.relinked;
      };
      unitOpen = true;
      try {
        const result = await work();
        if (!result.ok) rollback();
        return result;
      } catch (error) {
        rollback();
        throw error;
      } finally {
        unitOpen = false;
      }
    },
  } as unknown as UnitOfWork;
  const retirement: CategoryRetirementCheck = {
    assertRetirable: (_c, ids) => {
      if (unitOpen) checkInsideUnit = true;
      asked.push([...ids]);
      return answer();
    },
    retired: () => Promise.resolve(ok(undefined)),
  };
  /** Two Offers per product, each with one `active` tag. */
  const offers = {
    listOnProduct: (_m: MarketContext, productId: string, page: { afterId: string | null }) =>
      Promise.resolve(
        page.afterId !== null
          ? []
          : [1, 2].map((n) => ({
              state: { id: `${productId}-${n}` },
              markRechecking: () => 1,
            })),
      ),
    save: (_m: MarketContext, offer: { state: { id: string } }) => {
      offersSaved.push(offer.state.id);
      return Promise.resolve();
    },
  } as unknown as OfferRepository;
  const requestRepository = {
    requestForCategoryChange: (
      _m: MarketContext,
      request: { productId: string; productRevisionId: string },
    ) => {
      requests.push({ productId: request.productId, productRevisionId: request.productRevisionId });
      return Promise.resolve();
    },
  } as unknown as TagReevaluationRequestRepository;
  const audit: AuditWriter = {
    record: (_c, entry) => {
      audits.push(entry);
      return Promise.resolve();
    },
  };
  // Refuses a second event at one aggregate version, as the outbox's unique key on PostgreSQL does.
  const outbox = {
    append: (_c: CallContext, batch: readonly PendingEvent[]) => {
      for (const event of batch) {
        const clash = events.some(
          (seen) =>
            seen.aggregateId === event.aggregateId &&
            seen.aggregateVersion === event.aggregateVersion,
        );
        if (clash) {
          return Promise.reject(
            new Error(`outbox: ${event.aggregateId} v${event.aggregateVersion} written twice`),
          );
        }
        events.push(event);
      }
      return Promise.resolve();
    },
  };
  const clock = new FixedClock(T0);
  let taxControls: FakeTaxControls;
  let ids: SequenceIdGenerator;

  const build = () => {
    const gate = createUseCaseGate(markets, check);
    const deps: CategoryMoveDependencies = {
      secondAdmin: taxControls,
      unitOfWork,
      store,
      restructure,
      categories: tree as unknown as PlatformCategoryRepository,
      policy,
      retirement,
      taxRules,
      stepUp,
      taxProbe: new CategoryTaxManageProbe(gate),
      offers,
      requests: requestRepository,
      audit,
      outbox,
      clock,
      ids,
      review,
      proposer,
    };
    return {
      move: new CategoryMove(gate, deps),
      draftMove: new CategoryMoveTaxDraft(gate, deps),
      merge: new CategoryMerge(gate, deps),
      archive: new CategoryArchive(gate, deps),
      // The appliers and reverters read only what these use cases do, plus the authorisation.
      structure: { ...deps, authorisation: check } as unknown as CatalogueStructureDependencies,
    };
  };

  const stored = (
    n: number,
    parent: number | null,
    patch: Partial<EditableCategory> = {},
  ): EditableCategory => ({
    id: cat(n),
    parentId: parent === null ? null : cat(parent),
    slug: `c${n}`,
    status: 'active',
    hiddenById: null,
    position: n,
    version: 1,
    revisionNo: 1,
    createdByKind: 'admin',
    showInMenu: true,
    imageId: null,
    seo: { title: null, description: null, noindex: false },
    texts: [{ locale: english, name: `Category ${n}`, shortDescription: null, keywords: [] }],
    ...patch,
  });

  /**
   * 1 ─┬─ 2 ── 3
   *    └─ 6
   * 7 ─── 8
   * Three levels, so the same tree is valid in both Markets.
   */
  const seed = () => {
    for (const [n, parent] of [
      [1, null],
      [2, 1],
      [3, 2],
      [6, 1],
      [7, null],
      [8, 7],
    ] as const) {
      store.put(stored(n, parent));
    }
  };
  const productUnder = (category: number, n: number, tags = 2) => {
    const list = restructure.products.get(cat(category)) ?? [];
    list.push({ productId: product(n), revisionId: revision(n) });
    restructure.products.set(cat(category), list);
    restructure.activeTags.set(product(n), tags);
  };
  const types = () => events.map((event) => event.type);

  beforeEach(() => {
    store = new MemoryCategoryEditStore();
    restructure = new MemoryCategoryRestructureStore();
    taxRules = new MemoryCategoryTaxRuleStore(market.marketId);
    stepUp = new MemoryStepUp();
    taxControls = new FakeTaxControls();
    allowTax = true;
    tree = new MemoryTreeVersion();
    ids = new SequenceIdGenerator(clock);
    audits = [];
    events = [];
    allow = true;
    unitOpen = false;
    checkInsideUnit = false;
    asked = [];
    answer = () => Promise.resolve(ok(undefined));
    offersSaved = [];
    requests = [];
    review = new RecordingReview();
    proposer = new RecordingProposer(review);
    seed();
  });

  const moveBody = (extra: Record<string, unknown> = {}) => ({
    categoryId: cat(3),
    treeVersion: 1,
    parentId: cat(8),
    reason: REASON,
    ...extra,
  });

  describe('access', () => {
    it('refuses a caller without the key, a seller session and an acting-as session', async () => {
      const { move } = build();
      expect(await move.execute(actingAs(), moveBody())).toEqual(err({ code: 'access.denied' }));
      expect(await move.execute(context('seller'), moveBody())).toEqual(
        err({ code: 'access.denied' }),
      );
      allow = false;
      expect(await move.execute(context(), moveBody())).toEqual(err({ code: 'access.denied' }));
      expect(asked).toEqual([]);
      expect(store.revisions).toEqual([]);
    });

    it('declares the protected restructure key on all three use cases', () => {
      const expected = { kind: 'permissions', allOf: [CATALOG_CATEGORY_TREE_RESTRUCTURE.key] };
      for (const [useCase, name] of [
        [CategoryMove, 'catalog.category-move'],
        [CategoryMerge, 'catalog.category-merge'],
        [CategoryArchive, 'catalog.category-archive'],
      ] as const) {
        expect(useCase.access).toEqual({ name, rule: expected });
      }
    });

    it('refuses an unknown key in the input', async () => {
      expect(await build().move.execute(context(), moveBody({ status: 'active' }))).toEqual(
        err({ code: 'validation.failed', fields: [{ path: 'status', code: 'unknown' }] }),
      );
    });
  });

  describe('the reason note', () => {
    it.each([
      ['missing', undefined, 'required'],
      ['not text', 42, 'type'],
      ['9 characters', 'x'.repeat(9), 'length'],
      ['501 characters', 'x'.repeat(501), 'length'],
      ['padded', ` ${REASON}`, 'format'],
      ['with a control character', `${REASON}\u0007`, 'format'],
      ['with a bidi mark', `${REASON}‮`, 'format'],
    ])('refuses a reason %s', async (_label, reason, problem) => {
      const body: Record<string, unknown> = moveBody();
      if (reason === undefined) delete body['reason'];
      else body['reason'] = reason;
      expect(await build().move.execute(context(), body)).toEqual(
        err({ code: 'validation.failed', fields: [{ path: 'reason', code: problem }] }),
      );
      expect(asked).toEqual([]);
    });

    it.each([
      ['10 characters', 'x'.repeat(10)],
      ['500 characters', 'x'.repeat(500)],
      ['500 characters outside the basic plane', '𝔵'.repeat(500)],
    ])(
      'accepts a reason of %s and keeps it on the moved category’s revision',
      async (_l, reason) => {
        const answer = await build().move.execute(context(), moveBody({ reason }));
        expect(answer.ok).toBe(true);
        expect([...store.reasons.values()]).toEqual([reason]);
        expect(store.reasons.get(`${cat(3)}#2`)).toBe(reason);
      },
    );
  });

  describe('inherited tax (ADR-0073 decision 10.1)', () => {
    const [FIRST, SECOND] = policy.taxCategoryCodes(market) as [string, string];
    const target = { categoryId: cat(3), treeVersion: 1, parentId: cat(8) };
    const changed = err({ code: 'category.tax-changes', total: 1 });

    beforeEach(() => {
      taxRules.put(cat(1), FIRST);
      taxRules.put(cat(7), SECOND);
    });
    const drafted = async (uc: ReturnType<typeof build>, body = target) => {
      const draft = await uc.draftMove.execute(context(), body);
      if (!draft.ok) throw new Error(draft.error.code);
      return draft.value;
    };

    it('moves nothing without a draft, and needs none when the tax stays', async () => {
      const uc = build();
      expect(await uc.move.execute(context(), moveBody())).toEqual(changed);
      expect(store.rows.get(cat(3))!.parentId).toBe(cat(2));
      expect(tree.version).toBe(1);
      expect(audits).toEqual([]);
      taxRules.put(cat(7), FIRST);
      expect(await uc.move.execute(context(), moveBody())).toMatchObject({ ok: true });
      expect(stepUp.asked).toEqual([]);
    });

    it('moves with the draft and its code, and audits both', async () => {
      const uc = build();
      const draft = await drafted(uc);
      const body = moveBody({ taxDraftId: draft.draftId });
      expect(await uc.move.execute(context(), body)).toEqual(
        err({ code: 'second-factor.required', actionKey: 'catalog.category-tax.change' }),
      );
      expect(store.rows.get(cat(3))!.parentId).toBe(cat(2));
      stepUp.proofs.add(draft.subject);
      expect(await uc.move.execute(context(), body)).toMatchObject({ ok: true });
      expect(store.rows.get(cat(3))!.parentId).toBe(cat(8));
      expect(taxRules.drafts.size).toBe(0);
      expect(audits.at(-1)).toMatchObject({
        after: {
          taxCategoriesChanged: 1,
          taxDraftId: draft.draftId,
          stepUpSessionId: PROOF_SESSION,
        },
      });
    });

    it('refuses the draft while a second admin is required; a move that keeps the tax goes', async () => {
      const uc = build();
      const draft = await drafted(uc);
      stepUp.proofs.add(draft.subject);
      taxControls.require();
      expect(await uc.move.execute(context(), moveBody({ taxDraftId: draft.draftId }))).toEqual(
        err({ code: 'tax.second-admin-no-step' }),
      );
      expect(store.rows.get(cat(3))!.parentId).toBe(cat(2));
      taxRules.put(cat(7), FIRST);
      expect(await uc.move.execute(context(), moveBody())).toMatchObject({ ok: true });
    });

    it('refuses a draft of another parent or category, and a caller without the tax key', async () => {
      const uc = build();
      const top = await drafted(uc, { ...target, parentId: cat(7) });
      stepUp.proofs.add(top.subject);
      const body = moveBody({ taxDraftId: top.draftId });
      expect(await uc.move.execute(context(), body)).toEqual(err({ code: 'conflict.stale' }));
      expect(await uc.move.execute(context(), { ...body, categoryId: cat(2) })).toMatchObject({
        ok: false,
      });
      allowTax = false;
      expect(await uc.move.execute(context(), body)).toEqual(err({ code: 'access.denied' }));
      expect(store.rows.get(cat(3))!.parentId).toBe(cat(2));
      expect(stepUp.proofs.size).toBe(1);
    });

    it('refuses a merge that changes the tax a subcategory or the category itself starts with', async () => {
      const uc = build();
      const merge = { categoryId: cat(2), treeVersion: 1, targetId: cat(8), reason: REASON };
      const both = err({ code: 'category.tax-changes', total: 2 });
      expect(await uc.merge.execute(context(), merge)).toEqual(both);
      // The subcategory with its own rule keeps it wherever it goes; the merged one does not.
      taxRules.put(cat(3), FIRST);
      expect(await uc.merge.execute(context(), merge)).toEqual(changed);
      expect(asked).toEqual([]);
      taxRules.put(cat(2), SECOND);
      expect(await uc.merge.execute(context(), merge)).toMatchObject({ ok: true });
    });

    describe('undoing a move (Admin Inbox > System requests)', () => {
      const undoOf = () => {
        const opened = review.opened[0]!;
        return {
          requestId: '01990000-0000-7000-8000-0000000000d1' as Id<'SystemRequest'>,
          subjectKind: opened.subjectKind,
          subjectRef: opened.subjectRef,
          before: opened.before,
          after: opened.after,
        };
      };

      beforeEach(() => review.review('catalogue'));

      it('refuses to change the tax back, also for an admin with the tax key', async () => {
        const uc = build();
        const draft = await drafted(uc);
        stepUp.proofs.add(draft.subject);
        await uc.move.execute(context(), moveBody({ taxDraftId: draft.draftId, note: 'Aisles' }));
        const reverter = new CategoryMoveReverter(uc.structure);
        expect(await reverter.check(context(), undoOf())).toBe('not-permitted');
        expect(await reverter.revert(context(), undoOf())).toBe('not-permitted');
        expect(store.rows.get(cat(3))!.parentId).toBe(cat(8));
      });

      it('refuses when a rule changed after a move that changed no tax', async () => {
        const uc = build();
        taxRules.put(cat(7), FIRST);
        await uc.move.execute(context(), moveBody({ note: 'Aisles' }));
        const reverter = new CategoryMoveReverter(uc.structure);
        expect(await reverter.check(context(), undoOf())).toBe('ok');
        taxRules.put(cat(1), SECOND);
        expect(await reverter.check(context(), undoOf())).toBe('not-permitted');
      });

      it('refuses in the unit when a rule changed between the check and the undo', async () => {
        const uc = build();
        taxRules.put(cat(7), FIRST);
        await uc.move.execute(context(), moveBody({ note: 'Aisles' }));
        const reverter = new CategoryMoveReverter(uc.structure);
        expect(await reverter.check(context(), undoOf())).toBe('ok');
        taxRules.put(cat(1), SECOND);
        const written = audits.length;
        expect(await reverter.revert(context(), undoOf())).toBe('not-permitted');
        expect(store.rows.get(cat(3))!.parentId).toBe(cat(8));
        expect(audits).toHaveLength(written);
      });

      it('undoes a move that changes no tax', async () => {
        const uc = build();
        taxRules.put(cat(7), FIRST);
        await uc.move.execute(context(), moveBody({ note: 'Aisles' }));
        const reverter = new CategoryMoveReverter(uc.structure);
        expect(await reverter.check(context(), undoOf())).toBe('ok');
        expect(await reverter.revert(context(), undoOf())).toBe('reverted');
        expect(store.rows.get(cat(3))!.parentId).toBe(cat(2));
      });
    });
  });

  describe('move', () => {
    it('moves the subtree, marks the badges and writes one audit row and the events', async () => {
      productUnder(3, 1);
      const answer = await build().move.execute(context(), moveBody());
      expect(answer).toEqual(
        ok({
          category: {
            id: cat(3),
            slug: 'c3',
            status: 'active',
            // Two events for the category in the unit, so two version steps (Q-K3); one revision.
            version: 3,
            revisionNo: 2,
            treeVersion: 2,
          },
          request: null,
        }),
      );
      expect(store.rows.get(cat(3))).toMatchObject({ parentId: cat(8), position: 0 });
      expect(store.revisions).toEqual([
        { categoryId: cat(3), kind: 'moved', revisionNo: 2, author: ADMIN },
      ]);
      // The moved category and the old ancestors that are not ancestors after the move.
      expect(asked).toEqual([[cat(3), cat(2), cat(1)]]);
      expect(checkInsideUnit).toBe(false);
      expect(offersSaved).toEqual([`${product(1)}-1`, `${product(1)}-2`]);
      expect(requests).toEqual([{ productId: product(1), productRevisionId: revision(1) }]);
      expect(audits).toEqual([
        expect.objectContaining({
          action: 'catalog.platform-category.moved',
          targetId: cat(3),
          before: { parentId: cat(2), level: 3 },
          after: {
            parentId: cat(8),
            level: 3,
            subtreeSize: 1,
            tagsMarked: 2,
            reasonGiven: true,
            requestId: null,
            taxCategoriesChanged: 0,
            taxDraftId: null,
            stepUpSessionId: null,
            stepUpVerifiedAt: null,
          },
        }),
      ]);
      expect(types()).toEqual([
        'catalog.platform-category-changed.v1',
        'catalog.platform-category-moved.v1',
      ]);
      expect(events[1]!.payload).toEqual({
        categoryId: cat(3),
        checkedIds: [cat(3), cat(2), cat(1)],
      });
      expect(events.map((event) => event.aggregateVersion)).toEqual([2, 3]);
      expect(store.rows.get(cat(3))!.version).toBe(3);
      expect(tree.version).toBe(2);
    });

    it('refuses a stale tree version before asking certification', async () => {
      expect(await build().move.execute(context(), moveBody({ treeVersion: 7 }))).toEqual(
        err({ code: 'conflict.stale' }),
      );
      expect(store.revisions).toEqual([]);
    });

    it('answers a refusal of the plan before asking certification', async () => {
      expect(await build().move.execute(context(), moveBody({ parentId: cat(2) }))).toEqual(
        err({ code: 'category.move-unchanged' }),
      );
      expect(await build().move.execute(context(), moveBody({ categoryId: cat(99) }))).toEqual(
        err({ code: 'category.not-found' }),
      );
      expect(asked).toEqual([]);
    });

    it('refuses with the type codes when certification names a category, writing nothing', async () => {
      answer = () =>
        Promise.resolve(err({ code: 'category.referenced-by-policy', typeCodes: ['halal'] }));
      expect(await build().move.execute(context(), moveBody())).toEqual(
        err({ code: 'category.referenced-by-policy', typeCodes: ['halal'] }),
      );
      expect(store.rows.get(cat(3))!.parentId).toBe(cat(2));
      expect(tree.version).toBe(1);
      expect(audits).toEqual([]);
    });

    it('refuses when certification cannot answer (fail closed)', async () => {
      answer = () => Promise.resolve(err({ code: 'category.check-unavailable' }));
      expect(await build().move.execute(context(), moveBody())).toEqual(
        err({ code: 'category.check-unavailable' }),
      );
      expect(store.revisions).toEqual([]);
      expect(tree.version).toBe(1);
      expect(audits).toEqual([]);
      expect(events).toEqual([]);
      expect(requests).toEqual([]);
    });

    it("refuses a subtree deeper than the Market's maxCategoryDepth", async () => {
      // Group 2 (with 3 below) under group 8: 2 lands on level 3 and 3 on level 4.
      const body = moveBody({ categoryId: cat(2), parentId: cat(8) });
      const max = policy.maxCategoryDepth(market);
      const answer = await build().move.execute(context(), body);
      if (max >= 4) {
        expect(answer.ok).toBe(true);
      } else {
        expect(answer).toEqual(err({ code: 'category.depth-exceeded', max }));
        expect(asked).toEqual([]);
        expect(tree.version).toBe(1);
      }
    });

    it('marks and checks the products of a row merged into the moved category (H1)', async () => {
      store.put(stored(9, 2, { status: 'merged', position: 9 }));
      store.mergedInto.set(cat(9), cat(3));
      productUnder(9, 5, 1);
      expect((await build().move.execute(context(), moveBody())).ok).toBe(true);
      expect(asked).toEqual([[cat(3), cat(9), cat(2), cat(1)]]);
      expect(requests).toEqual([{ productId: product(5), productRevisionId: revision(5) }]);
      expect(events[1]!.payload).toMatchObject({ checkedIds: [cat(3), cat(9), cat(2), cat(1)] });
    });

    it('is stale when the locked tree names an id the check did not clear', async () => {
      // While certification answers, another admin moves group 2 under a new department 9.
      answer = () => {
        store.put(stored(9, null));
        store.put({ ...store.rows.get(cat(2))!, parentId: cat(9) });
        return Promise.resolve(ok(undefined));
      };
      expect(await build().move.execute(context(), moveBody())).toEqual(
        err({ code: 'conflict.stale' }),
      );
      expect(store.revisions).toEqual([]);
    });

    it("refuses more active tags than the Market's cap, naming the cap", async () => {
      productUnder(3, 1, maxTags);
      productUnder(3, 2, 1);
      expect(await build().move.execute(context(), moveBody())).toEqual(
        err({ code: 'category.impact-too-large', max: maxTags }),
      );
      expect(store.revisions).toEqual([]);
      expect(offersSaved).toEqual([]);
      expect(tree.version).toBe(1);
    });

    it("allows exactly the Market's cap", async () => {
      productUnder(3, 1, maxTags);
      expect((await build().move.execute(context(), moveBody())).ok).toBe(true);
    });

    it('takes a null parent: the category becomes a department', async () => {
      const answer = await build().move.execute(
        context(),
        moveBody({ categoryId: cat(6), parentId: null }),
      );
      expect(answer.ok).toBe(true);
      expect(store.rows.get(cat(6))).toMatchObject({ parentId: null, position: 8 });
    });

    it('requires the parent key', async () => {
      const body: Record<string, unknown> = moveBody();
      delete body['parentId'];
      expect(await build().move.execute(context(), body)).toEqual(
        err({ code: 'validation.failed', fields: [{ path: 'parentId', code: 'required' }] }),
      );
    });
  });

  describe('merge', () => {
    const body = (extra: Record<string, unknown> = {}) => ({
      categoryId: cat(2),
      treeVersion: 1,
      targetId: cat(6),
      reason: REASON,
      ...extra,
    });

    it('moves the children under the target, marks the source merged and relinks activities', async () => {
      productUnder(3, 2);
      const answer = await build().merge.execute(context(), body());
      expect(answer.ok && applied(answer.value).category).toMatchObject({
        id: cat(2),
        status: 'merged',
        treeVersion: 2,
      });
      expect(store.rows.get(cat(2))).toMatchObject({ status: 'merged' });
      expect(store.mergedInto.get(cat(2))).toBe(cat(6));
      expect(store.rows.get(cat(3))).toMatchObject({ parentId: cat(6), position: 0 });
      expect(store.revisions.map((r) => [r.categoryId, r.kind])).toEqual([
        [cat(2), 'merged'],
        [cat(3), 'moved'],
      ]);
      expect(store.reasons.get(`${cat(2)}#2`)).toBe(REASON);
      expect(store.reasons.size).toBe(1);
      expect(restructure.relinked).toEqual([{ from: cat(2), to: cat(6) }]);
      expect(asked).toEqual([[cat(2)]]);
      expect(requests.map((r) => r.productId)).toEqual([product(2)]);
      expect(audits.map((a) => a.action)).toEqual(['catalog.platform-category.merged']);
      expect(types()).toContain('catalog.platform-category-merged.v1');
      const merged = events.find((e) => e.type === 'catalog.platform-category-merged.v1')!;
      expect(merged.payload).toEqual({
        categoryId: cat(2),
        mergedIntoId: cat(6),
        checkedIds: [cat(2)],
      });
    });

    it('refuses a merge into its own descendant before asking certification', async () => {
      expect(await build().merge.execute(context(), body({ targetId: cat(3) }))).toEqual(
        err({ code: 'category.cycle' }),
      );
      expect(asked).toEqual([]);
    });

    it('refuses a merge that would leave the source’s products on level 2', async () => {
      productUnder(2, 1);
      expect(await build().merge.execute(context(), body())).toEqual(
        err({ code: 'category.products-on-upper-level', total: 1 }),
      );
    });

    it('refuses a missing target', async () => {
      expect(await build().merge.execute(context(), body({ targetId: cat(99) }))).toEqual(
        err({ code: 'category.target-not-found' }),
      );
    });
  });

  describe('archive', () => {
    const body = (extra: Record<string, unknown> = {}) => ({
      categoryId: cat(3),
      treeVersion: 1,
      reason: REASON,
      ...extra,
    });

    it('archives a leaf, unlinks its activities and checks only that category', async () => {
      const answer = await build().archive.execute(context(), body());
      expect(answer.ok && applied(answer.value).category).toMatchObject({ status: 'archived' });
      expect(store.rows.get(cat(3))).toMatchObject({ status: 'archived' });
      expect(restructure.relinked).toEqual([{ from: cat(3), to: null }]);
      expect(asked).toEqual([[cat(3)]]);
      expect(audits.map((a) => a.action)).toEqual(['catalog.platform-category.archived']);
      const archived = events.find((e) => e.type === 'catalog.platform-category-archived.v1')!;
      expect(archived.payload).toEqual({ categoryId: cat(3), checkedIds: [cat(3)] });
    });

    it('refuses a category with live subcategories', async () => {
      expect(await build().archive.execute(context(), body({ categoryId: cat(2) }))).toEqual(
        err({ code: 'category.has-subcategories' }),
      );
    });

    it('checks the ancestors a product leaves (M1)', async () => {
      // A product on 3 and 6: 6 is under 1, so only 2 leaves its path.
      restructure.archiveOthers.set(cat(3), [[cat(6)]]);
      expect((await build().archive.execute(context(), body())).ok).toBe(true);
      expect(asked).toEqual([[cat(3), cat(2)]]);
    });

    it('refuses more products than it marks in one unit, before asking certification', async () => {
      restructure.archiveOthers.set(
        cat(3),
        Array.from({ length: RESTRUCTURE_MAX_PRODUCTS + 1 }, () => [cat(6)]),
      );
      expect(await build().archive.execute(context(), body())).toEqual(
        err({ code: 'category.impact-too-large', max: maxTags }),
      );
      expect(asked).toEqual([]);
      expect(tree.version).toBe(1);
    });

    it('refuses while a published product has no other live platform category (AC 4)', async () => {
      restructure.archiveOthers.set(cat(3), [[], [], [], []]);
      expect(await build().archive.execute(context(), body())).toEqual(
        err({ code: 'category.only-platform-category', total: 4 }),
      );
      expect(asked).toEqual([]);
    });
  });

  describe('report-retired-categories', () => {
    const delivery = { eventId: 'e1', subscriber: 'catalog.report-moved-category' } as never;

    const reporter = (retired: CategoryRetirementCheck['retired'], runs: string[]) =>
      new ReportRetiredCategories(createUseCaseGate(markets, check), {
        retirement: { ...retirement, retired },
        unitOfWork: {
          runOnce: async <T, E>(
            _m: MarketContext,
            d: EventDelivery,
            work: () => Promise<Result<T, E>>,
          ) => {
            if (unitOpen) throw new Error('nested');
            runs.push((d as unknown as { eventId: string }).eventId);
            const done = await work();
            return done.ok ? ok({ handled: true as const, value: done.value }) : done;
          },
        } as unknown as UnitOfWork,
      });

    it('reports the checked ids outside any unit, then marks the delivery handled', async () => {
      const reported: string[][] = [];
      const runs: string[] = [];
      const answer = await reporter((_c, list) => {
        reported.push([...list]);
        return Promise.resolve(ok(undefined));
      }, runs).execute(testCallContext(market, 'system'), {
        delivery,
        categoryIds: [cat(3), cat(2)],
      });
      expect(answer).toEqual(ok({ handled: true }));
      expect(reported).toEqual([[cat(3), cat(2)]]);
      expect(runs).toEqual(['e1']);
    });

    it('answers check-unavailable and leaves the delivery unhandled when certification fails', async () => {
      const runs: string[] = [];
      const answer = await reporter(
        () => Promise.resolve(err({ code: 'category.check-unavailable' })),
        runs,
      ).execute(testCallContext(market, 'system'), { delivery, categoryIds: [cat(3)] });
      expect(answer).toEqual(err({ code: 'category.check-unavailable' }));
      expect(runs).toEqual([]);
    });
  });
  describe('system requests (area catalogue, owner decision of 18 Nov 2026)', () => {
    const note = 'Pantry aisle reorganised, see the plan.';
    const NO_REQUEST = '01990000-0000-7000-8000-000000005eff' as never;
    const requestOf = (change: { subjectRef: string; before: unknown; after: unknown }) => ({
      requestId: NO_REQUEST,
      subjectRef: change.subjectRef,
      before: change.before as never,
      after: change.after as never,
    });

    describe('move: applied now, reviewed after', () => {
      it('opens a review with the parent before and after; a reject moves it back', async () => {
        review.review('catalogue');
        const uc = build();
        const answer = await uc.move.execute(context(), moveBody({ note }));
        if (!answer.ok) throw new Error(answer.error.code);
        expect(applied(answer.value).request).toMatchObject({ number: 1 });
        expect(store.rows.get(cat(3))).toMatchObject({ parentId: cat(8) });
        const opened = review.opened[0]!;
        expect(opened).toMatchObject({
          area: 'catalogue',
          subjectKind: 'catalog.category-move',
          subjectRef: cat(3),
          before: { parentId: cat(2) },
          after: { parentId: cat(8) },
          note,
        });
        const reverter = new CategoryMoveReverter(uc.structure);
        const request = requestOf(opened);
        asked = [];
        expect(await reverter.check(context(), request)).toBe('ok');
        expect(checkInsideUnit).toBe(false);
        expect(await reverter.revert(context(), request)).toBe('reverted');
        expect(store.rows.get(cat(3))).toMatchObject({ parentId: cat(2) });
        expect(audits.at(-1)).toMatchObject({
          action: 'catalog.platform-category.moved',
          after: { requestId: NO_REQUEST },
        });
        // Back under its old parent: a second reject finds it changed.
        expect(await reverter.revert(context(), request)).toBe('changed-since');
      });

      it('a revert does not reuse a check cleared before a refused one, or for another admin (Hassan L1)', async () => {
        review.review('catalogue');
        const uc = build();
        await uc.move.execute(context(), moveBody({ note }));
        const reverter = new CategoryMoveReverter(uc.structure);
        const request = requestOf(review.opened[0]!);
        expect(await reverter.check(context(), request)).toBe('ok');
        answer = () => Promise.resolve(err({ code: 'category.check-unavailable' }));
        expect(await reverter.check(context(), request)).toBe('not-permitted');
        answer = () => Promise.resolve(ok(undefined));
        expect(await reverter.revert(context(), request)).toBe('not-permitted');
        expect(await reverter.check(context(), request)).toBe('ok');
        expect(await reverter.revert(otherAdmin(), request)).toBe('not-permitted');
        expect(store.rows.get(cat(3))).toMatchObject({ parentId: cat(8) });
      });

      it('uses the reason as the note when none is given', async () => {
        review.review('catalogue');
        const answer = await build().move.execute(context(), moveBody());
        expect(answer.ok).toBe(true);
        expect(review.opened[0]).toMatchObject({ note: REASON });
      });

      it('a reject fails closed when certification refuses the move back', async () => {
        review.review('catalogue');
        const uc = build();
        await uc.move.execute(context(), moveBody({ note }));
        const reverter = new CategoryMoveReverter(uc.structure);
        const request = requestOf(review.opened[0]!);
        answer = () => Promise.resolve(err({ code: 'category.check-unavailable' }));
        expect(await reverter.check(context(), request)).toBe('not-permitted');
        expect(await reverter.revert(context(), request)).toBe('not-permitted');
        expect(store.rows.get(cat(3))).toMatchObject({ parentId: cat(8) });
      });
    });

    describe('merge and archive: wait for approval', () => {
      const mergeBody = { categoryId: cat(2), treeVersion: 1, targetId: cat(6), reason: REASON };
      const archiveBody = { categoryId: cat(3), treeVersion: 1, reason: REASON };

      it('a merge files a proposal and changes nothing, then the approval merges it', async () => {
        review.review('catalogue');
        const uc = build();
        const answer = await uc.merge.execute(context(), { ...mergeBody, note });
        if (!answer.ok) throw new Error(answer.error.code);
        expect(answer.value).toEqual({
          request: <unknown>expect.objectContaining({ number: 901 }),
        });
        expect(store.rows.get(cat(2))).toMatchObject({ status: 'active' });
        expect(audits).toEqual([]);
        expect(events).toEqual([]);
        expect(tree.version).toBe(1);
        const proposal = proposer.proposed[0]!;
        expect(proposal).toMatchObject({
          subjectKind: 'catalog.category-restructure',
          subjectRef: cat(2),
          before: { status: 'active', version: 1, parentId: cat(1) },
          after: { action: 'merge', targetId: cat(6), reason: REASON },
          note,
        });

        const applier = new CategoryActionApplier(uc.structure, ['merge', 'archive']);
        const request = requestOf(proposal);
        asked = [];
        expect(await applier.check(context(), request)).toBe('ok');
        expect(checkInsideUnit).toBe(false);
        expect(asked).toHaveLength(1);
        expect(await applier.apply(context(), request)).toBe('applied');
        expect(store.rows.get(cat(2))).toMatchObject({ status: 'merged' });
        expect(store.mergedInto.get(cat(2))).toBe(cat(6));
        expect(audits.map((a) => a.action)).toEqual(['catalog.platform-category.merged']);
        expect(audits[0]).toMatchObject({ after: { requestId: NO_REQUEST } });
      });

      it('the approval of a merge refuses a tax change set after the proposal, before or in the unit', async () => {
        const [first] = policy.taxCategoryCodes(market) as [string];
        review.review('catalogue');
        const uc = build();
        await uc.merge.execute(context(), { ...mergeBody, note });
        const applier = new CategoryActionApplier(uc.structure, ['merge', 'archive']);
        const request = requestOf(proposer.proposed[0]!);
        expect(await applier.check(context(), request)).toBe('ok');
        taxRules.put(cat(2), first);
        expect(await applier.apply(context(), request)).toBe('not-permitted');
        expect(await applier.check(context(), request)).toBe('not-permitted');
        expect(store.rows.get(cat(2))).toMatchObject({ status: 'active' });
        expect(audits).toEqual([]);
      });

      it('an archive files a proposal, then the approval archives it', async () => {
        review.review('catalogue');
        const uc = build();
        const answer = await uc.archive.execute(context(), { ...archiveBody, note });
        expect(answer.ok && answer.value).toEqual({
          request: <unknown>expect.objectContaining({}),
        });
        expect(store.rows.get(cat(3))).toMatchObject({ status: 'active' });
        const applier = new CategoryActionApplier(uc.structure, ['merge', 'archive']);
        const request = requestOf(proposer.proposed[0]!);
        expect(await applier.check(context(), request)).toBe('ok');
        expect(await applier.apply(context(), request)).toBe('applied');
        expect(store.rows.get(cat(3))).toMatchObject({ status: 'archived' });
      });

      it('answers changed-since when the category changed after the proposal, writing nothing', async () => {
        review.review('catalogue');
        const uc = build();
        await uc.archive.execute(context(), { ...archiveBody, note });
        const applier = new CategoryActionApplier(uc.structure, ['merge', 'archive']);
        const request = requestOf(proposer.proposed[0]!);
        store.put(stored(3, 2, { version: 2 }));
        expect(await applier.check(context(), request)).toBe('ok');
        expect(await applier.apply(context(), request)).toBe('changed-since');
        expect(store.rows.get(cat(3))).toMatchObject({ status: 'active' });
        expect(audits).toEqual([]);
      });

      it('the approval fails closed when certification refuses, or the check did not run', async () => {
        review.review('catalogue');
        const uc = build();
        await uc.archive.execute(context(), { ...archiveBody, note });
        const applier = new CategoryActionApplier(uc.structure, ['merge', 'archive']);
        const request = requestOf(proposer.proposed[0]!);
        expect(await applier.apply(context(), request)).toBe('not-permitted');
        answer = () => Promise.resolve(err({ code: 'category.check-unavailable' }));
        expect(await applier.check(context(), request)).toBe('not-permitted');
        allow = false;
        answer = () => Promise.resolve(ok(undefined));
        expect(await applier.check(context(), request)).toBe('not-permitted');
        expect(store.rows.get(cat(3))).toMatchObject({ status: 'active' });
      });

      it('a cleared check is not reused by a later decision, another admin or another Market (Hassan L1)', async () => {
        review.review('catalogue');
        const uc = build();
        await uc.archive.execute(context(), { ...archiveBody, note });
        const applier = new CategoryActionApplier(uc.structure, ['merge', 'archive']);
        const request = requestOf(proposer.proposed[0]!);
        // A check clears, the decision fails before its apply, and a later check is refused:
        // the later apply does not find the first check's result.
        expect(await applier.check(context(), request)).toBe('ok');
        answer = () => Promise.resolve(err({ code: 'category.check-unavailable' }));
        expect(await applier.check(context(), request)).toBe('not-permitted');
        answer = () => Promise.resolve(ok(undefined));
        expect(await applier.apply(context(), request)).toBe('not-permitted');
        // Cleared for one admin: another admin's apply is refused, and the entry is gone.
        expect(await applier.check(context(), request)).toBe('ok');
        expect(await applier.apply(otherAdmin(), request)).toBe('not-permitted');
        expect(await applier.apply(context(), request)).toBe('not-permitted');
        // Cleared in one Market: an apply in another Market is refused.
        expect(await applier.check(context(), request)).toBe('ok');
        expect(await applier.apply(otherMarket(), request)).toBe('not-permitted');
        expect(store.rows.get(cat(3))).toMatchObject({ status: 'active' });
        expect(audits).toEqual([]);
      });

      it('a reject changes nothing, and a second proposal waits for the first', async () => {
        review.review('catalogue');
        const uc = build();
        await uc.archive.execute(context(), { ...archiveBody, note });
        expect(
          await uc.merge.execute(context(), { ...mergeBody, categoryId: cat(3), note }),
        ).toEqual(err({ code: 'system-requests.already-pending', pendingNumber: 901 }));
        proposer.settle('catalog.category-restructure', cat(3));
        expect(store.rows.get(cat(3))).toMatchObject({ status: 'active', version: 1 });
        expect(audits).toEqual([]);
      });

      it('applies at once where the area is off', async () => {
        const answer = await build().archive.execute(context(), archiveBody);
        expect(answer.ok && applied(answer.value).category).toMatchObject({ status: 'archived' });
        expect(proposer.proposed).toEqual([]);
      });
    });
  });
});
