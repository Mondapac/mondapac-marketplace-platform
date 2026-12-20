import { memoryProbation } from '../../../../../test/support/catalog-seller-review-fakes';
import { Logger } from '@nestjs/common';
import { ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext, MarketId, Result } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import {
  FakeClaimEvaluator,
  FixedFactsClaimQueryBuilder,
  RecordingOutbox,
  activeTagState,
  allowedDecision,
  refusedDecision,
} from '../../../../../test/support/catalog-tag-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../../test/support/test-config';
import type { AuthorisationCheck } from '../../../../platform/authz';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { OfferListingsMap } from '../../contracts/catalog.facade';
import { Offer, type OfferState } from '../../domain/offer';
import type { ClaimFacts, OfferTagState, TagClaimQuery, TagDecision } from '../../domain/offer-tag';
import type { CheckClaimText } from '../claim-text/check-claim-text.service';
import type { CatalogMarketPolicy } from '../ports/catalog-market-policy';
import type { OfferListingsReader } from '../ports/offer-listings.reader';
import type { OfferRepository } from '../ports/offer.repository';
import type { ProductRepository } from '../ports/product.repository';
import {
  NO_COUNTS,
  type PendingPublishReevaluation,
  type PendingCertificationReevaluation,
  type PendingReevaluation,
  type ReevaluationCounts,
  type TagReevaluationRequestRepository,
} from '../ports/tag-reevaluation-requests';
import { OfferApprove } from './offer-approve.use-case';
import type { BusinessActivityReader } from '../ports/business-activity.reader';
import { OfferListingsQuery } from './offer-listings.use-case';
import { OfferListingsSystemQuery } from './offer-listings-system.use-case';
import { ReevaluateTags } from './reevaluate-tags.use-case';
import type { TagSelectionReader } from '../ports/tag-selection.reader';

/** No certification request is pending in these publish tests: nothing is selected. */
const NO_SELECTION: TagSelectionReader = {
  selectedOffers: () => Promise.resolve([]),
  staleTags: () => Promise.resolve([]),
  ownersOfCertificate: () => Promise.resolve([]),
};

// Slice 11 (catalog design 5.1a point 3, 5.4, 9.1; Hassan's slice 8 conditions, M1, L3, L7): the
// re-ask of kept tags at `offer.approve` before the Offer is published, the fan-out job that
// settles the `rechecking` tags of a PLATFORM publish, and the `offerListings` pair. In memory on
// both Market fixtures with each Market's own type code; the database half (the product lock
// against a racing publish, the fan-out queue) is in test/db.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const admitAll: AuthorisationCheck = { check: () => Promise.resolve({ allowed: true }) };
const gate = createUseCaseGate(markets, admitAll);
const T0 = Temporal.Instant.from('2026-10-17T00:00:00Z');

describe.each([
  ['AU', 'halal'],
  ['ZZ', 'zz-cert'],
] as const)('publication re-ask in market %s', (code, typeCode) => {
  const market: MarketContext = testMarketContext(code, 'default');
  const clock = new FixedClock(T0);
  const ids = new SequenceIdGenerator(clock);
  const sellerId = ids.next<'Seller'>();
  const productId = ids.next<'Product'>();
  const variantIds = [ids.next<'Variant'>(), ids.next<'Variant'>()];
  const certificate = {
    certificateId: ids.next(),
    versionId: ids.next(),
    typeRevisionId: ids.next(),
  };
  const facts: ClaimFacts = {
    productId,
    productRevisionId: ids.next<'ProductRevision'>(),
    revisionPublished: true,
    variantIds,
    platformCategoryPaths: [[ids.next<'Category'>()]],
  };
  const allow = (query: TagClaimQuery): TagDecision => allowedDecision(query, certificate);

  const admin = (): CallContext =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'admin',
        accountId: ids.next<'Account'>(),
        sessionId: ids.next<'Session'>(),
        sellerId: null,
      }),
    );

  const offerState = (overrides: Partial<OfferState> = {}): OfferState => ({
    id: ids.next<'Offer'>(),
    marketId: code as MarketId,
    sellerId,
    productId,
    sellerSku: 'SKU-1',
    conditionCode: 'new',
    description: {},
    handling: 'SEALED_ORIGINAL',
    attestationRecordedAt: null,
    attestationAccountId: null,
    status: 'published',
    offSaleCauses: [],
    listed: true,
    submittedAt: T0,
    firstPublishedAt: T0,
    deletedAt: null,
    version: 3,
    createdAt: T0,
    ...overrides,
  });

  /** A unit of work that refuses nesting, and an evaluator that refuses an open unit. */
  function units() {
    let open = 0;
    const unitOfWork = {
      run: async <T, E>(_m: MarketContext, work: () => Promise<Result<T, E>>) => {
        if (open > 0) throw new Error('units do not nest');
        open += 1;
        try {
          return await work();
        } finally {
          open -= 1;
        }
      },
    } as unknown as UnitOfWork;
    const evaluator = new FakeClaimEvaluator(allow, [typeCode]);
    const evaluate = evaluator.evaluate.bind(evaluator);
    evaluator.evaluate = (context, queries) => {
      if (open > 0) throw new Error('the evaluator was called inside an open unit');
      return evaluate(context, queries);
    };
    return { unitOfWork, evaluator, inUnit: () => open > 0 };
  }

  /** An in-memory Offer store over the given Offers (with their open tags). */
  function store(initial: readonly { state: OfferState; tags: readonly OfferTagState[] }[]) {
    const rows = new Map(initial.map((row) => [row.state.id, row]));
    const saved: Offer[] = [];
    const offers: OfferRepository = {
      add: () => Promise.reject(new Error('unused')),
      listPendingReview: () => Promise.resolve([]),
      listOnProduct: (_m, product, page) =>
        Promise.resolve(
          [...rows.values()]
            .filter((row) => row.state.productId === product && row.state.status !== 'deleted')
            .sort((a, b) => (a.state.id < b.state.id ? -1 : 1))
            .filter((row) => page.afterId === null || row.state.id > page.afterId)
            .slice(0, page.limit)
            .map((row) => Offer.restore(row.state, row.tags)),
        ),
      findById: (_m, id) => {
        const row = rows.get(id);
        return Promise.resolve(row === undefined ? null : Offer.restore(row.state, row.tags));
      },
      findManyByIds: (_m, ids) =>
        Promise.resolve(
          [...ids].sort().flatMap((id) => {
            const row = rows.get(id);
            return row === undefined ? [] : [Offer.restore(row.state, row.tags)];
          }),
        ),
      save: (_m, offer) => {
        saved.push(offer);
        rows.set(offer.state.id, {
          state: offer.state,
          tags: offer.tags.filter((tag) => tag.status !== 'removed'),
        });
        return Promise.resolve(null);
      },
    };
    return { offers, saved, rows };
  }

  describe('offer.approve re-asks every kept tag before publishing (5.1a point 3)', () => {
    function rig(
      tags: () => OfferTagState[],
      productStates: readonly { status: string; pausedAt: unknown }[] = [
        { status: 'published', pausedAt: null },
      ],
    ) {
      let reads = 0;
      const state = offerState({
        status: 'pending-first-publish',
        listed: false,
        firstPublishedAt: null,
      });
      const { unitOfWork, evaluator } = units();
      const { offers, saved, rows } = store([{ state, tags: tags() }]);
      const claims = new FixedFactsClaimQueryBuilder(facts);
      const outbox = new RecordingOutbox();
      const approve = new OfferApprove(gate, {
        unitOfWork,
        offers,
        products: {
          findById: () => {
            const shown = productStates[Math.min(reads, productStates.length - 1)]!;
            reads += 1;
            return Promise.resolve({ state: { ...shown, typeCode: 'simple' } });
          },
        } as unknown as ProductRepository,
        eligibility: { isEligible: () => Promise.resolve(true) },
        allowedTypes: { allowedFor: () => Promise.resolve('all' as const) },
        check: {} as CheckClaimText,
        outbox,
        clock,
        claims,
        evaluator,
        probation: memoryProbation().probation,
        // Not the seller's first Offer: no review checklist (business activities v2, phase 5).
        offerChecklist: {
          sellerHasPublishedOffer: () => Promise.resolve(true),
          recordTicks: () => Promise.resolve(),
          ticksOf: () => Promise.resolve([]),
        },
        reviewActivities: { reviewActivityIdsOf: () => Promise.resolve(ok([])) },
        activityReader: {} as BusinessActivityReader,
      });
      const run = () => approve.execute(admin(), { offerId: state.id, version: state.version });
      return { run, evaluator, claims, saved, rows, outbox, state };
    }
    const tagged = () => [
      activeTagState(ids.next<'OfferTag'>(), typeCode, certificate, T0, {
        copyRevisionId: facts.productRevisionId,
      }),
    ];

    it('publishes with the tag kept active on a fresh allowed answer, asked outside the unit', async () => {
      const { run, evaluator, claims, saved, outbox } = rig(() => tagged());
      expect(await run()).toEqual({ ok: true, value: {} });
      expect(evaluator.calls).toHaveLength(1);
      expect(evaluator.calls[0]!.map((q) => q.variantId)).toEqual(variantIds);
      expect(claims.locks).toBe(1);
      expect(saved).toHaveLength(1);
      expect(saved[0]!.state).toMatchObject({ status: 'published', listed: true });
      expect(saved[0]!.tags[0]).toMatchObject({ status: 'active' });
      expect(outbox.types).toEqual(['catalog.offer-published.v1']);
    });

    it('publishes off sale with the tag suspended when the answer is now a refusal', async () => {
      const { run, evaluator, saved, outbox } = rig(() => tagged());
      evaluator.decide = (q) => refusedDecision(q, 'no-valid-seller-certificate');
      expect(await run()).toEqual({ ok: true, value: {} });
      expect(saved[0]!.state).toMatchObject({
        status: 'published',
        listed: false,
        offSaleCauses: ['tag-suspended'],
      });
      expect(saved[0]!.tags[0]).toMatchObject({
        status: 'suspended',
        badge: null,
        lastChangeCause: 'offer-approve',
      });
      expect(outbox.types).toEqual([
        'catalog.offer-tag-suspended.v1',
        'catalog.offer-published.v1',
      ]);
    });

    it('refuses with claim.check-unavailable and publishes nothing when the ask is unanswered', async () => {
      const { run, evaluator, saved } = rig(() => tagged());
      evaluator.unavailable = true;
      expect(await run()).toEqual({ ok: false, error: { code: 'claim.check-unavailable' } });
      expect(saved).toEqual([]);
    });

    it('asks again when a revision was published since the ask, then refuses conflict.retry', async () => {
      const { run, evaluator, claims, saved } = rig(() => tagged());
      claims.lockFails = true;
      expect(await run()).toEqual({ ok: false, error: { code: 'conflict.retry' } });
      expect(evaluator.calls).toHaveLength(3);
      expect(saved).toEqual([]);
    });

    it('refuses a paused product with offer.product-not-published and publishes nothing (I-583-6)', async () => {
      const paused = { status: 'published', pausedAt: new Date(0) };
      const { run, evaluator, saved, outbox } = rig(() => tagged(), [paused]);
      expect(await run()).toEqual({ ok: false, error: { code: 'offer.product-not-published' } });
      expect(evaluator.calls).toEqual([]);
      expect(saved).toEqual([]);
      expect(outbox.types).toEqual([]);
    });

    it('refuses when the product is paused between the first read and the unit (I-583-6)', async () => {
      const { run, saved, outbox } = rig(
        () => tagged(),
        [
          { status: 'published', pausedAt: null },
          { status: 'published', pausedAt: new Date(0) },
        ],
      );
      expect(await run()).toEqual({ ok: false, error: { code: 'offer.product-not-published' } });
      expect(saved).toEqual([]);
      expect(outbox.types).toEqual([]);
    });

    it('asks nothing and takes no lock for an Offer without tags', async () => {
      const { run, evaluator, claims, saved } = rig(() => []);
      expect(await run()).toEqual({ ok: true, value: {} });
      expect(evaluator.calls).toEqual([]);
      expect(claims.locks).toBe(0);
      expect(saved[0]!.state.status).toBe('published');
    });
  });

  describe('catalog.reevaluate-tags (the fan-out of a PLATFORM publish, design 5.4)', () => {
    class MemoryRequests implements TagReevaluationRequestRepository {
      readonly rows: ({
        -readonly [K in keyof PendingPublishReevaluation]: PendingPublishReevaluation[K];
      } & {
        state: 'pending' | 'settled' | 'superseded';
      })[] = [];
      progressed = 0;

      pendingUnstarted(): Promise<boolean> {
        return Promise.resolve(false);
      }

      requestForPublish(
        _m: MarketContext,
        request: { productId: Id<'Product'>; productRevisionId: Id<'ProductRevision'> },
      ): Promise<void> {
        for (const row of this.rows) {
          if (row.productId === request.productId && row.state === 'pending') {
            row.state = 'superseded';
          }
        }
        this.rows.push({
          kind: 'revision-published',
          id: ids.next<'TagReevaluationRequest'>(),
          productId: request.productId,
          productRevisionId: request.productRevisionId,
          cursorOfferId: null,
          counts: NO_COUNTS,
          createdAt: clock.now(),
          state: 'pending',
        });
        return Promise.resolve();
      }

      /** Like the repository: the revision's request pending again, with a later `createdAt`. */
      requestForCategoryChange(
        _m: MarketContext,
        request: { productId: Id<'Product'>; productRevisionId: Id<'ProductRevision'> },
      ): Promise<void> {
        const row = this.rows.find((r) => r.productRevisionId === request.productRevisionId);
        if (row === undefined) return this.requestForPublish(_m, request);
        const now = clock.now();
        Object.assign(row, {
          state: 'pending',
          cursorOfferId: null,
          counts: NO_COUNTS,
          createdAt:
            Temporal.Instant.compare(now, row.createdAt) > 0
              ? now
              : row.createdAt.add({ milliseconds: 1 }),
        });
        return Promise.resolve();
      }

      requestForEvent(): Promise<void> {
        return Promise.resolve();
      }

      listPendingEnding(): Promise<readonly PendingCertificationReevaluation[]> {
        return Promise.resolve([]);
      }

      listPending(_m: MarketContext, limit: number): Promise<readonly PendingReevaluation[]> {
        return Promise.resolve(
          this.rows
            .filter((row) => row.state === 'pending')
            .slice(0, limit)
            .map((r) => ({ ...r })),
        );
      }

      progress(
        _m: MarketContext,
        id: Id<'TagReevaluationRequest'>,
        update: {
          cursorOfferId: Id<'Offer'> | null;
          counts: ReevaluationCounts;
          requestedAt: Temporal.Instant;
        },
      ): Promise<boolean> {
        // Like the repository: never back; an equal cursor (or none over none) stores counts only.
        const row = this.rows.find((r) => r.id === id);
        if (row?.state !== 'pending' || !row.createdAt.equals(update.requestedAt)) {
          return Promise.resolve(false);
        }
        const cursor = update.cursorOfferId;
        const back =
          cursor === null
            ? row.cursorOfferId !== null
            : row.cursorOfferId !== null && cursor < row.cursorOfferId;
        if (back) return Promise.resolve(false);
        this.progressed += 1;
        row.counts = update.counts;
        if (cursor !== null) row.cursorOfferId = cursor;
        return Promise.resolve(true);
      }

      close(
        _m: MarketContext,
        id: Id<'TagReevaluationRequest'>,
        end: {
          state: 'settled' | 'superseded';
          counts: ReevaluationCounts;
          requestedAt: Temporal.Instant;
          now: Temporal.Instant;
        },
      ): Promise<boolean> {
        const row = this.rows.find((r) => r.id === id);
        if (row?.state !== 'pending' || !row.createdAt.equals(end.requestedAt)) {
          return Promise.resolve(false);
        }
        Object.assign(row, { state: end.state, counts: end.counts });
        return Promise.resolve(true);
      }
    }

    /** Offers on the product whose tags a PLATFORM publish marked `rechecking` (M1). */
    function rig(count: number) {
      const rows = Array.from({ length: count }, () => {
        const state = offerState();
        const marked = Offer.restore(state, [
          activeTagState(ids.next<'OfferTag'>(), typeCode, certificate, T0, {
            copyRevisionId: facts.productRevisionId,
          }),
        ]);
        marked.markRechecking({
          entryPath: 'revision-publish',
          actor: { kind: 'admin', accountId: ids.next<'Account'>() },
          now: T0,
        });
        return { state: { ...marked.state, version: state.version + 1 }, tags: marked.tags };
      });
      const { unitOfWork, evaluator } = units();
      const { offers, saved, rows: stored } = store(rows);
      const claims = new FixedFactsClaimQueryBuilder(facts);
      const outbox = new RecordingOutbox();
      const requests = new MemoryRequests();
      void requests.requestForPublish(market, {
        productId,
        productRevisionId: facts.productRevisionId,
      });
      const job = new ReevaluateTags(gate, {
        unitOfWork,
        requests,
        offers,
        claims,
        evaluator,
        outbox,
        clock,
        tagSelection: NO_SELECTION,
      });
      const run = () => job.execute(testCallContext(market, 'system'), {});
      return { run, evaluator, claims, saved, stored, outbox, requests };
    }

    it('restores every rechecking tag on an allowed answer and settles the request', async () => {
      const { run, evaluator, stored, requests, outbox } = rig(3);
      expect(await run()).toEqual({ ok: true, value: { closed: 1, open: 0 } });
      // One batched ask for the page: 3 Offers x 2 variants.
      expect(evaluator.calls.map((call) => call.length)).toEqual([6]);
      for (const row of stored.values()) {
        expect(row.tags[0]).toMatchObject({
          status: 'active',
          lastChangeCause: 'revision-publish',
        });
        expect(row.tags[0]!.badge).not.toBeNull();
      }
      expect(requests.rows[0]).toMatchObject({
        state: 'settled',
        counts: { asked: 6, kept: 3, suspended: 0, unavailable: 0 },
      });
      expect(outbox.appended).toEqual([]);
    });

    it('suspends a tag refused against the new revision, taking its Offer off sale', async () => {
      const { run, evaluator, stored, outbox } = rig(1);
      evaluator.decide = (q) => refusedDecision(q, 'policy-not-applicable');
      expect(await run()).toMatchObject({ ok: true });
      const [row] = [...stored.values()];
      expect(row!.tags[0]).toMatchObject({ status: 'suspended', badge: null });
      expect(row!.state).toMatchObject({ listed: false, offSaleCauses: ['tag-suspended'] });
      expect(outbox.types).toEqual([
        'catalog.offer-tag-suspended.v1',
        'catalog.offer-listing-changed.v1',
      ]);
    });

    it('is idempotent: a second run takes no settled request and changes nothing', async () => {
      const { run, evaluator, saved } = rig(2);
      await run();
      const writes = saved.length;
      expect(await run()).toEqual({ ok: true, value: { closed: 0, open: 0 } });
      expect(saved).toHaveLength(writes);
      expect(evaluator.calls).toHaveLength(1);
    });

    it('fails closed when the ask is unanswered: tags stay rechecking, the request stays pending', async () => {
      const { run, evaluator, stored, requests } = rig(2);
      evaluator.unavailable = true;
      expect(await run()).toEqual({ ok: true, value: { closed: 0, open: 1 } });
      for (const row of stored.values()) {
        expect(row.tags[0]).toMatchObject({ status: 'rechecking', badge: null });
      }
      // The unanswered queries are counted even before any cursor exists (Mojtaba F4).
      expect(requests.rows[0]).toMatchObject({
        state: 'pending',
        cursorOfferId: null,
        counts: { unavailable: 4, asked: 0 },
      });
      evaluator.unavailable = false;
      expect(await run()).toEqual({ ok: true, value: { closed: 1, open: 0 } });
      for (const row of stored.values()) expect(row.tags[0]!.status).toBe('active');
    });

    it('logs Offers left rechecking and a request pending long after its publish, ids only (L-2)', async () => {
      const warnings = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
      try {
        const { run, claims, requests } = rig(1);
        claims.lockFails = true;
        requests.rows[0]!.createdAt = clock.now().subtract({ minutes: 11 });
        await run();
        const logged = warnings.mock.calls.map(([entry]) => entry as Record<string, unknown>);
        expect(logged).toEqual([
          expect.objectContaining({
            msg: 'catalog.reevaluate-tags.offer-skipped',
            code: 'retry',
            requestId: requests.rows[0]!.id,
            productId,
          }),
          expect.objectContaining({
            msg: 'catalog.reevaluate-tags.request-stuck',
            requestId: requests.rows[0]!.id,
            productRevisionId: facts.productRevisionId,
          }),
        ]);
        expect(JSON.stringify(logged)).not.toContain('badge');
      } finally {
        warnings.mockRestore();
      }
    });

    it('moves the cursor forward only, and stores counts alone at an equal cursor (F4)', async () => {
      const { requests } = rig(1);
      const id = requests.rows[0]!.id;
      const requestedAt = requests.rows[0]!.createdAt;
      const offer = ids.next<'Offer'>();
      const counts = (unavailable: number) => ({ ...NO_COUNTS, unavailable });
      const progress = (cursorOfferId: Id<'Offer'> | null, unavailable: number) =>
        requests.progress(market, id, { cursorOfferId, counts: counts(unavailable), requestedAt });
      expect(await progress(offer, 1)).toBe(true);
      expect(await progress(offer, 3)).toBe(true);
      expect(requests.rows[0]).toMatchObject({ cursorOfferId: offer, counts: { unavailable: 3 } });
      expect(await progress(null, 9)).toBe(false);
    });

    it('a category change reopens a settled request; the job asks every Offer again (C4a)', async () => {
      const { run, requests, evaluator } = rig(2);
      expect(await run()).toEqual({ ok: true, value: { closed: 1, open: 0 } });
      const asked = evaluator.calls.length;
      const before = requests.rows[0]!.createdAt;
      await requests.requestForCategoryChange(market, {
        productId,
        productRevisionId: facts.productRevisionId,
      });
      expect(requests.rows).toHaveLength(1);
      expect(requests.rows[0]).toMatchObject({ state: 'pending', cursorOfferId: null });
      expect(Temporal.Instant.compare(requests.rows[0]!.createdAt, before)).toBe(1);
      expect(await run()).toEqual({ ok: true, value: { closed: 1, open: 0 } });
      expect(evaluator.calls.length).toBeGreaterThan(asked);
    });

    it('a run that read the request before a category change neither moves its cursor nor closes it (C4a)', async () => {
      const { requests } = rig(1);
      const id = requests.rows[0]!.id;
      const readAt = requests.rows[0]!.createdAt;
      const offer = ids.next<'Offer'>();
      await requests.requestForCategoryChange(market, {
        productId,
        productRevisionId: facts.productRevisionId,
      });
      expect(
        await requests.progress(market, id, {
          cursorOfferId: offer,
          counts: NO_COUNTS,
          requestedAt: readAt,
        }),
      ).toBe(false);
      expect(
        await requests.close(market, id, {
          requestedAt: readAt,
          state: 'settled',
          counts: NO_COUNTS,
          now: clock.now(),
        }),
      ).toBe(false);
      expect(requests.rows[0]).toMatchObject({ state: 'pending', cursorOfferId: null });
    });

    it('leaves the request pending when the product moved since the ask (the lock fails)', async () => {
      const { run, claims, saved, requests } = rig(1);
      claims.lockFails = true;
      expect(await run()).toEqual({ ok: true, value: { closed: 0, open: 1 } });
      expect(saved).toEqual([]);
      expect(requests.rows[0]!.state).toBe('pending');
    });

    it('supersedes a request whose revision is no longer the published one', async () => {
      const { run, claims, evaluator, saved, requests } = rig(1);
      claims.published = { ...facts, productRevisionId: ids.next<'ProductRevision'>() };
      expect(await run()).toEqual({ ok: true, value: { closed: 1, open: 0 } });
      expect(requests.rows[0]!.state).toBe('superseded');
      expect(evaluator.calls).toEqual([]);
      expect(saved).toEqual([]);
    });

    it('runs only as the system actor', async () => {
      const { requests } = rig(1);
      const { unitOfWork, evaluator } = units();
      const job = new ReevaluateTags(gate, {
        unitOfWork,
        requests,
        offers: store([]).offers,
        claims: new FixedFactsClaimQueryBuilder(facts),
        evaluator,
        outbox: new RecordingOutbox(),
        clock,
        tagSelection: NO_SELECTION,
      });
      expect(await job.execute(admin(), {})).toMatchObject({ ok: false });
    });
  });

  describe('offerListings (design 9.1; Hassan L3, L7, certification revoke review)', () => {
    function rig() {
      const reads: string[] = [];
      const reader: OfferListingsReader = {
        read: (_m, _keys, locales, tags) => {
          reads.push(tags);
          expect(locales.fallback).toBe('fallback-locale');
          return Promise.resolve(new Map() as OfferListingsMap);
        },
      };
      const deps = {
        unitOfWork: units().unitOfWork,
        listingsReader: reader,
        policy: {
          locales: () => ({ default: 'fallback-locale' }),
        } as unknown as CatalogMarketPolicy,
        clock,
      };
      return {
        reads,
        anonymous: new OfferListingsQuery(gate, deps),
        system: new OfferListingsSystemQuery(gate, deps),
      };
    }
    const key = () => ({ offerId: ids.next<'Offer'>(), variantId: ids.next<'Variant'>() });

    it('reads no tag for an anonymous caller, live tags for the system (slice 12 gate)', async () => {
      const { reads, anonymous, system } = rig();
      const input = { keys: [key()], locale: 'en' };
      expect(await anonymous.execute(testCallContext(market, 'anonymous'), input)).toMatchObject({
        ok: true,
      });
      expect(await system.execute(testCallContext(market, 'system'), input)).toMatchObject({
        ok: true,
      });
      expect(reads).toEqual(['none', 'live']);
    });

    it('refuses more than 200 keys whole and malformed ids, reading nothing', async () => {
      const { reads, anonymous } = rig();
      const context = testCallContext(market, 'anonymous');
      const many = Array.from({ length: 201 }, key);
      expect(await anonymous.execute(context, { keys: many, locale: 'en' })).toEqual({
        ok: false,
        error: { code: 'batch.too-large' },
      });
      expect(
        await anonymous.execute(context, {
          keys: [{ offerId: 'x', variantId: 'y' }],
          locale: 'en',
        }),
      ).toMatchObject({ ok: false, error: { code: 'validation.failed' } });
      expect(
        await anonymous.execute(context, { keys: [key()], locale: 'not a locale' }),
      ).toMatchObject({ ok: false, error: { code: 'validation.failed' } });
      expect(reads).toEqual([]);
    });
  });
});
