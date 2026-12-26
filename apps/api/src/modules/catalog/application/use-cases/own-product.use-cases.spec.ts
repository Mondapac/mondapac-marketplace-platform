import { Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext, MarketId, Result } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../../test/support/test-config';
import type { AuthorisationCheck } from '../../../../platform/authz';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import type { OutboxWriter } from '../../../../platform/events/outbox-writer';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { simpleProductType } from '../../domain/product-types/simple';
import type { StoredRevision } from '../../domain/stored-revision';
import { FreezeRevision } from '../revisions/freeze-revision.service';
import { SubmitProduct } from '../revisions/submit-product.service';
import type { ProductImageRepository } from '../ports/product-image.repository';
import type { ProductRevisionRepository } from '../ports/product-revision.repository';
import type { AttributeRepository } from '../ports/attribute.repository';
import { Product } from '../../domain/product';
import type { WorkingCopy } from '../../domain/working-copy';
import { HmacRateCounterKeys } from '../../infrastructure/hmac-rate-counter-keys';
import { CheckClaimText } from '../claim-text/check-claim-text.service';
import type { CatalogMarketPolicy } from '../ports/catalog-market-policy';
import type { ClaimTextMatcher, ClaimTextToMatch } from '../ports/claim-text-matcher';
import { Offer, type OfferState } from '../../domain/offer';
import type { OfferTagState } from '../../domain/offer-tag';
import {
  FakeClaimEvaluator,
  FixedFactsClaimQueryBuilder,
  activeTagState,
  allowedDecision,
  refusedDecision,
  NO_OFFERS_ON_PRODUCT,
  RecordingReevaluationRequests,
} from '../../../../../test/support/catalog-tag-fakes';
import type { OfferAddRefusal, OfferRepository } from '../ports/offer.repository';
import {
  DEFAULT_STUDIO_SETTINGS,
  type StudioJobRequest,
  type UncheckedPhotoQueue,
} from '../ports/photo-studio.repository';
import type { ProductRepository } from '../ports/product.repository';
import type { TopicBrief } from '../ports/topic.reader';
import type { RateCounterRepository } from '../ports/rate-counter.repository';
import type { WorkingCopyRepository } from '../ports/working-copy.repository';
import { OwnProductCreate } from './own-product-create.use-case';
import { OwnProductSubmit, type OwnProductSubmitInput } from './own-product-submit.use-case';
import type { AllowedProductTypes } from '../ports/allowed-product-types.reader';
import { ALL_CATEGORIES_IN_SCOPE } from '../../../../../test/support/seller-scope-allow-all';
import { draftingAnswers } from '../../../../../test/support/seller-drafting-fake';
import { fixedFamilyResolver } from '../../../../../test/support/family-resolver';
import { fixedTaxRules } from '../../../../../test/support/category-tax';

// `own-product.create` and `own-product.submit` in memory (catalog design 4.2 row 1, 6; slice 6), on both Market
// fixtures: the freeze, the claim-text check over every text of the frozen content, the admin
// outcome (published at once), the stored revision, and the refusals that store nothing. The
// gate admits every authenticated actor; the declaration is checked by the CI list. The database
// behaviour is in test/db.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const admitAll: AuthorisationCheck = { check: () => Promise.resolve({ allowed: true }) };
const gate = createUseCaseGate(markets, admitAll);

const FIXTURES = [
  { code: 'AU', locales: { default: 'en', supported: ['en', 'ar'] }, tax: 'GST' },
  { code: 'ZZ', locales: { default: 'zz', supported: ['zz', 'en'] }, tax: 'STD' },
] as const;
const T0 = Temporal.Instant.from('2026-10-08T00:00:00Z');
const UNCHECKED_PHOTO = '01990000-0000-7000-8000-00000000d0d0' as Id<'ProductImage'>;
const HIT = { typeCode: 'type-a', span: { fromToken: 0, toToken: 0 } };

describe.each(FIXTURES)(
  'own-product.create and own-product.submit in market $code',
  ({ code, locales, tax }) => {
    const market: MarketContext = testMarketContext(code, 'default');
    const clock = new FixedClock(T0);
    const ids = new SequenceIdGenerator(clock);
    const locale = locales.default;

    const SELLER = ids.next<'Seller'>();
    const contextOf = (
      population: 'admin' | 'seller' | 'customer',
      sellerId: Id<'Seller'> = SELLER,
    ): CallContext =>
      testCallContext(
        market,
        testAuthenticatedActor(market, {
          population,
          accountId: ids.next<'Account'>(),
          sessionId: ids.next<'Session'>(),
          sellerId: population === 'seller' ? sellerId : null,
        }),
      );

    function newProduct(
      scope: 'SELLER' | 'PLATFORM' = 'SELLER',
      owner: Id<'Seller'> = SELLER,
    ): Product {
      const created = Product.create({
        id: ids.next<'Product'>(),
        marketId: code as MarketId,
        scope,
        sellerId: scope === 'SELLER' ? owner : null,
        handler: simpleProductType,
        familyCode: 'default',
        productCode: 'P00000001',
        variantId: ids.next<'Variant'>(),
        now: T0,
      });
      if (!created.ok) throw new Error(created.error.code);
      return Product.restore({ ...created.value.state, version: 1 });
    }

    const draft = (extra: Record<string, unknown> = {}): WorkingCopy['content'] => ({
      texts: { [locale]: { name: 'Dates', description: 'Sweet and soft' } },
      categoryIds: ['c1'],
      taxCategoryCode: tax,
      storageTemperature: 'chilled',
      ...extra,
    });

    const typeCode = code === 'AU' ? 'halal' : 'zz-cert';
    const certificateIds = {
      certificateId: ids.next(),
      versionId: ids.next(),
      typeRevisionId: ids.next(),
    };
    const offerOn =
      (overrides: Partial<OfferState> = {}) =>
      (productId: Id<'Product'>): OfferState => ({
        id: ids.next<'Offer'>(),
        marketId: code as MarketId,
        sellerId: SELLER,
        productId,
        sellerSku: 'SKU-1',
        conditionCode: 'new',
        description: {},
        handling: 'SEALED_ORIGINAL',
        attestationRecordedAt: null,
        attestationAccountId: null,
        status: 'draft',
        offSaleCauses: [],
        listed: false,
        submittedAt: null,
        firstPublishedAt: null,
        deletedAt: null,
        version: 1,
        createdAt: T0,
        ...overrides,
      });

    function rig(
      matcherOverride?: ClaimTextMatcher,
      options: {
        /** The topics of this Market the freeze can see (product tags T2). */
        topics?: readonly TopicBrief[];
        approvalThrows?: boolean;
        approvalRequired?: boolean;
        noSchema?: boolean;
        eligible?: boolean;
        /** The drafting contract's answer (ADR-0071); `closed` unless a test opens it. */
        drafting?: 'approved' | 'drafting' | 'closed';
        /** How many products the seller holds that are not deleted. */
        held?: number;
        maxBeforeApproval?: number;
        allowed?: AllowedProductTypes | null;
        creationOn?: boolean | 'fault';
        reserve?: { code: 'request.throttled'; retryAfterSeconds: number } | null;
        gateOverride?: AuthorisationCheck;
        offerRefusal?: OfferAddRefusal;
        /** The seller's Offer on the product (by product id at seed time). */
        offer?: (productId: Id<'Product'>) => OfferState;
        /** The photo studio with one photo that never had a job: on or off. */
        studio?: 'on' | 'off';
        offerTags?: OfferTagState[];
        refuse?: string;
        unavailable?: boolean;
        /** Called before each read of the seller's Offer; may change it (another write). */
        onOfferRead?: (read: number, state: OfferState) => OfferState;
        /**
         * The seller's activity scope (allowedCategoryIdsForSeller); absent: every category is in
         * scope; 'unwired': the submit service is built without the dependency.
         */
        activityScope?: 'down' | 'unwired' | readonly string[];
      } = {},
    ) {
      const evaluator = new FakeClaimEvaluator(
        (query) =>
          options.refuse !== undefined
            ? refusedDecision(query, options.refuse)
            : allowedDecision(query, certificateIds),
        [typeCode],
      );
      evaluator.unavailable = options.unavailable ?? false;
      let ownOffer: { state: OfferState; tags: readonly OfferTagState[] } | null = null;
      const savedOffers: Offer[] = [];
      let offerReads = 0;
      const offerFinder = {
        findOwnOnProduct: (_m: MarketContext, sellerId: Id<'Seller'>, productId: Id<'Product'>) => {
          offerReads += 1;
          if (ownOffer !== null && options.onOfferRead !== undefined) {
            ownOffer = { ...ownOffer, state: options.onOfferRead(offerReads, ownOffer.state) };
          }
          return Promise.resolve(
            ownOffer !== null &&
              ownOffer.state.sellerId === sellerId &&
              ownOffer.state.productId === productId
              ? Offer.restore(ownOffer.state, ownOffer.tags)
              : null,
          );
        },
      };
      const claims = new FixedFactsClaimQueryBuilder(null, {
        variantIds: [],
        platformCategoryPaths: [],
      });
      const stored = new Map<string, Product>();
      const copies = new Map<string, WorkingCopy>();
      const revisions = new Map<string, StoredRevision>();
      const matched: ClaimTextToMatch[][] = [];
      const events: unknown[] = [];
      // Units do not nest and the real matcher opens its own: a call inside an open unit is a bug.
      let openUnits = 0;
      const matcher: ClaimTextMatcher = matcherOverride ?? {
        match: (_c, texts) => {
          if (openUnits > 0) throw new Error('the matcher was called inside an open unit');
          matched.push([...texts]);
          return Promise.resolve({
            ok: true as const,
            value: texts.map((item) => (item.text.includes('halal') ? [HIT] : [])),
          });
        },
      };
      const unitOfWork = {
        run: async <T, E>(_m: MarketContext, work: () => Promise<Result<T, E>>) => {
          if (openUnits > 0) throw new Error('units do not nest');
          openUnits += 1;
          try {
            return await work();
          } finally {
            openUnits -= 1;
          }
        },
      } as unknown as UnitOfWork;
      const products: ProductRepository = {
        findManyByIds: () => Promise.resolve([]),
        lockAtVersion: () => Promise.resolve(true),
        lockSellerProducts: () => Promise.resolve(),
        countOfSeller: () => Promise.resolve(0),
        nextProductCode: () => Promise.resolve('P00000001'),
        add: () => Promise.resolve(),
        findById: (_m, id) => {
          const found = stored.get(id);
          return Promise.resolve(found === undefined ? null : Product.restore({ ...found.state }));
        },
        save: (_m, product) => {
          stored.set(product.state.id, Product.restore({ ...product.state }));
          return Promise.resolve();
        },
      };
      const workingCopies: WorkingCopyRepository = {
        find: (_m, id) => Promise.resolve(copies.get(id) ?? null),
        save: (_m, copy) => {
          copies.set(copy.productId, copy);
          return Promise.resolve();
        },
      };
      const revisionRepo: ProductRevisionRepository = {
        claimShapes: () => Promise.resolve([]),
        nextRevisionNo: (_m, productId) =>
          Promise.resolve(
            [...revisions.values()].filter((revision) => revision.productId === productId).length +
              1,
          ),
        add: (_m, revision) => {
          revisions.set(revision.id, revision);
          return Promise.resolve();
        },
        recordDecision: () => Promise.resolve(),
        latestChangeRequest: () => Promise.resolve(null),
        history: () => Promise.resolve([]),
        find: (_m, productId, id) => {
          const found = revisions.get(id);
          return Promise.resolve(found?.productId === productId ? found : null);
        },
      };
      const policy: CatalogMarketPolicy = {
        taxCategoryCodes: () => [tax],
        taxCategories: () => [tax].map((code) => ({ code, labelKey: `catalog.tax.${code}` })),
        locales: () => ({ default: locales.default, supported: [...locales.supported] }),
        sensitiveChanges: () => ({
          platformCategories: true,
          taxCategory: true,
          name: true,
          primaryImage: true,
          anyImage: false,
          variantRemoved: true,
          gtinChanged: true,
          axisAdded: true,
        }),
        maxVariantsPerProduct: () => 100,
        maxProductsBeforeApproval: () => options.maxBeforeApproval ?? 0,
        maxVariantAttributes: () => 2,
        units: () => [],
        maxCategoryDepth: () => 4,
        maxCategoryChangeTags: () => 50_000,
        maxCategoryImportRows: () => 2000,
        maxCategoryImportBytes: () => 5 * 1024 * 1024,
        productTypes: () => ['simple', 'configurable'],
        defaultFamily: () => 'default',
        conditions: () => ['new'],
        sellFromCatalogue: () => Promise.resolve(true),
        sellerCanCreateProduct: () =>
          options.creationOn === 'fault'
            ? Promise.reject(new Error('config'))
            : Promise.resolve(options.creationOn ?? true),
        approvalRequired: () =>
          options.approvalThrows === true
            ? Promise.reject(new Error('config'))
            : Promise.resolve(options.approvalRequired ?? true),
      };
      const outbox: OutboxWriter = {
        append: (_c, list) => {
          events.push(...list);
          return Promise.resolve();
        },
      };
      const counterRepo: RateCounterRepository = {
        reserve: () => Promise.reject(new Error('submit spends no counter')),
        purgeStartedBefore: () => Promise.resolve(0),
      };
      const check = new CheckClaimText({
        unitOfWork,
        matcher,
        counters: counterRepo,
        counterKeys: new HmacRateCounterKeys(new Uint8Array(32).fill(7)),
        policy,
        clock,
      });
      const attributes = {
        loadSchema: () =>
          Promise.resolve(
            options.noSchema === true
              ? null
              : {
                  schemaRef: {
                    familyCode: 'default',
                    familyRevisionId: 'fam-rev-1',
                    definitionRevisionIds: [],
                  },
                  fields: [
                    {
                      code: 'note',
                      dataType: 'text',
                      localizable: true,
                      required: false,
                      isVariantOption: false,
                      material: false,
                      claimChecked: true,
                      bounds: { maxLength: 50 },
                    },
                  ],
                },
          ),
      } as unknown as AttributeRepository;
      const freeze = new FreezeRevision({
        taxRules: fixedTaxRules(),
        familyResolver: fixedFamilyResolver(),
        attributes,
        policy,
        handlerFor: (typeCode) => (typeCode === 'simple' ? simpleProductType : undefined),
        revisions: revisionRepo,
        images: {
          cleanIdsOf: (_m: MarketContext, _p: Id<'Product'>, imageIds: readonly string[]) =>
            Promise.resolve(new Set(imageIds)),
        } as unknown as ProductImageRepository,
        topics: {
          briefsOf: (_m, topicIds) =>
            Promise.resolve((options.topics ?? []).filter((brief) => topicIds.includes(brief.id))),
        },
      });
      const fanOut = new RecordingReevaluationRequests();
      const studioJobs: StudioJobRequest[] = [];
      const submit = new SubmitProduct({
        unitOfWork,
        products,
        workingCopies,
        revisions: revisionRepo,
        freeze,
        check,
        policy,
        outbox,
        clock,
        ids,
        offers: NO_OFFERS_ON_PRODUCT,
        requests: fanOut,
        ...(options.studio === undefined
          ? {}
          : {
              photoStudio: {
                photosWithoutJob: (_m, _p, imageIds) =>
                  Promise.resolve([UNCHECKED_PHOTO].filter((id) => imageIds.includes(id))),
                currentSettings: () =>
                  Promise.resolve({
                    ...DEFAULT_STUDIO_SETTINGS,
                    version: 7,
                    enabled: options.studio === 'on',
                  }),
                enqueue: (_m, job) => {
                  if (openUnits === 0) throw new Error('queued outside the submit unit');
                  studioJobs.push(job);
                  return Promise.resolve(true);
                },
              } satisfies UncheckedPhotoQueue,
            }),
        ...(options.activityScope === 'unwired'
          ? {}
          : {
              sellerCategories:
                options.activityScope === undefined
                  ? ALL_CATEGORIES_IN_SCOPE
                  : {
                      allowedCategoryIdsForSeller: () =>
                        Promise.resolve(
                          options.activityScope === 'down'
                            ? { ok: false as const, error: { code: 'access.unavailable' as const } }
                            : {
                                ok: true as const,
                                value: new Set(options.activityScope as readonly Id<'Category'>[]),
                              },
                        ),
                    },
            }),
      });
      const eligibility = { isEligible: () => Promise.resolve(options.eligible ?? true) };
      const allowedTypes = {
        allowedFor: () => Promise.resolve(options.allowed === undefined ? 'all' : options.allowed),
      };
      const useCase = new OwnProductSubmit(
        options.gateOverride === undefined
          ? gate
          : createUseCaseGate(markets, options.gateOverride),
        {
          unitOfWork,
          products,
          submit,
          eligibility,
          allowedTypes,
          offerFinder,
          outbox,
          offers: {
            add: () => Promise.reject(new Error('unused')),
            findById: () => Promise.reject(new Error('unused')),
            listOnProduct: () => Promise.resolve([]),
            listPendingReview: () => Promise.resolve([]),
            findManyByIds: () => Promise.resolve([]),
            save: (_m, offer) => {
              if (openUnits === 0) throw new Error('the Offer is saved outside the submit unit');
              savedOffers.push(offer);
              ownOffer = {
                state: { ...offer.state },
                tags: offer.tags.filter((tag) => tag.status !== 'removed'),
              };
              return Promise.resolve(null);
            },
          },
          claims,
          evaluator,
          clock,
          ids,
        },
      );
      const added: Product[] = [];
      const locks: string[] = [];
      const createProducts: ProductRepository = {
        ...products,
        lockAtVersion: () => Promise.resolve(true),
        lockSellerProducts: (_m, sellerId) => {
          locks.push(sellerId);
          return Promise.resolve();
        },
        countOfSeller: () => Promise.resolve(options.held ?? 0),
        nextProductCode: () => Promise.resolve('P00000007'),
        add: (_m, product) => {
          added.push(product);
          return Promise.resolve();
        },
      };
      const addedOffers: Offer[] = [];
      const offers: OfferRepository = {
        add: (_m, offer) => {
          if (options.offerRefusal !== undefined) return Promise.resolve(options.offerRefusal);
          addedOffers.push(offer);
          return Promise.resolve(null);
        },
        findById: () => Promise.resolve(null),
        listOnProduct: () => Promise.resolve([]),
        listPendingReview: () => Promise.resolve([]),
        findManyByIds: () => Promise.resolve([]),
        save: () => Promise.reject(new Error('unused')),
      };
      const create = new OwnProductCreate(gate, {
        contentFilter: { isBlocked: () => false },
        unitOfWork,
        products: createProducts,
        offers,
        check,
        attributes,
        eligibility,
        drafting: draftingAnswers(options.drafting ?? 'closed'),
        allowedTypes,
        save: { reserveSaves: () => Promise.resolve(options.reserve ?? null) },
        policy,
        productTypes: (typeCode) => (typeCode === 'simple' ? simpleProductType : undefined),
        outbox,
        clock,
        ids,
      });
      const seed = (product: Product, content: WorkingCopy['content'] | null = draft()) => {
        stored.set(product.state.id, product);
        if (options.offer !== undefined) {
          ownOffer = { state: options.offer(product.state.id), tags: options.offerTags ?? [] };
          claims.submitted = {
            variantIds: product.state.variants.map((variant) => variant.id),
            platformCategoryPaths: [],
          };
        }
        if (content !== null) {
          copies.set(product.state.id, {
            productId: product.state.id,
            content,
            contentSchemaVersion: 1,
            baseRevisionId: null,
            lastSavedAt: T0,
            lastSavedByAccountId: ids.next<'Account'>(),
          });
        }
      };
      return {
        useCase,
        create,
        added,
        locks,
        addedOffers,
        stored,
        copies,
        revisions,
        matched,
        events,
        seed,
        studioJobs,
        evaluator,
        savedOffers,
        ownOffer: () => ownOffer,
      };
    }

    const request = (productId: string, replacePending = false): OwnProductSubmitInput => ({
      productId,
      replacePending,
    });

    it('publishes an own revision at once when the Market needs no approval', async () => {
      const r = rig(undefined, { approvalRequired: false });
      const product = newProduct();
      r.seed(product);
      const submitted = await r.useCase.execute(contextOf('seller'), request(product.state.id));
      expect(submitted.ok && submitted.value).toMatchObject({ revisionNo: 1, published: true });
      const revision = [...r.revisions.values()][0]!;
      expect(revision).toMatchObject({ authorKind: 'seller', kind: 'submission' });
      expect(r.stored.get(product.state.id)?.state.publishedRevisionId).toBe(revision.id);
    });

    it('keeps an own revision pending for review when the Market needs approval', async () => {
      const r = rig();
      const product = newProduct();
      r.seed(product);
      const submitted = await r.useCase.execute(contextOf('seller'), request(product.state.id));
      expect(submitted.ok && submitted.value).toMatchObject({ revisionNo: 1, published: false });
      const state = r.stored.get(product.state.id)!.state;
      expect(state.publishedRevisionId).toBeNull();
      expect(state.pendingRevisionId).toBe(submitted.ok ? submitted.value.revisionId : null);
      expect(state.status).toBe('unpublished');
    });

    it('asks for replacePending when a revision is already pending, then supersedes it', async () => {
      const r = rig();
      const product = newProduct();
      r.seed(product);
      await r.useCase.execute(contextOf('seller'), request(product.state.id));
      const refused = await r.useCase.execute(contextOf('seller'), request(product.state.id));
      expect(refused).toEqual({ ok: false, error: { code: 'revision.pending-exists' } });
      const replaced = await r.useCase.execute(
        contextOf('seller'),
        request(product.state.id, true),
      );
      expect(replaced.ok && replaced.value.revisionNo).toBe(2);
      expect(r.revisions.size).toBe(2);
    });

    it("refuses a category outside the seller's business activities, failing closed", async () => {
      const outside = rig(undefined, { activityScope: ['c9'] });
      const product = newProduct();
      outside.seed(product);
      expect(await outside.useCase.execute(contextOf('seller'), request(product.state.id))).toEqual(
        {
          ok: false,
          error: {
            code: 'revision.not-ready',
            issues: [{ path: 'categoryIds.0', code: 'category.not-in-activity' }],
          },
        },
      );
      const down = rig(undefined, { activityScope: 'down' });
      down.seed(product);
      expect(await down.useCase.execute(contextOf('seller'), request(product.state.id))).toEqual({
        ok: false,
        error: { code: 'access.unavailable' },
      });
      const inside = rig(undefined, { activityScope: ['c1'] });
      inside.seed(product);
      const submitted = await inside.useCase.execute(
        contextOf('seller'),
        request(product.state.id),
      );
      expect(submitted.ok).toBe(true);
      expect(outside.revisions.size + down.revisions.size).toBe(0);
    });

    // ADR-0071 decision 2: a photo uploaded before the approval was never checked by the studio.
    it.each([
      ['on', 1],
      ['off', 0],
    ] as const)(
      'queues the unchecked photos of a submit while the studio is %s',
      async (studio, jobs) => {
        const r = rig(undefined, { studio });
        const product = newProduct();
        r.seed(product, draft({ imageIds: [UNCHECKED_PHOTO] }));
        expect(
          await r.useCase.execute(contextOf('seller'), request(product.state.id)),
        ).toMatchObject({ ok: true });
        expect(r.studioJobs).toHaveLength(jobs);
        for (const job of r.studioJobs) {
          expect(job).toMatchObject({
            imageId: UNCHECKED_PHOTO,
            productId: product.state.id,
            settingsVersion: 7,
            priority: 0,
          });
        }
      },
    );

    it('refuses a seller submit built without the activity scope, failing closed', async () => {
      const unwired = rig(undefined, { activityScope: 'unwired' });
      const product = newProduct();
      unwired.seed(product);
      expect(await unwired.useCase.execute(contextOf('seller'), request(product.state.id))).toEqual(
        { ok: false, error: { code: 'access.unavailable' } },
      );
      expect(unwired.revisions.size).toBe(0);
      expect(unwired.matched).toHaveLength(0);
    });

    it('refuses an out-of-scope category in the second freeze, inside the write unit', async () => {
      // The first freeze passes (c1 is in scope). The draft then moves to c9 while the claim check
      // runs outside any unit; the second freeze gets the same scope and refuses it.
      let moveDraft: () => void = () => undefined;
      const matcher: ClaimTextMatcher = {
        match: (_c, texts) => {
          moveDraft();
          return Promise.resolve({ ok: true as const, value: texts.map(() => []) });
        },
      };
      const r = rig(matcher, { activityScope: ['c1'] });
      const product = newProduct();
      r.seed(product);
      moveDraft = () => {
        const copy = r.copies.get(product.state.id)!;
        r.copies.set(product.state.id, {
          ...copy,
          content: { ...copy.content, categoryIds: ['c9'] },
        });
      };
      expect(await r.useCase.execute(contextOf('seller'), request(product.state.id))).toEqual({
        ok: false,
        error: {
          code: 'revision.not-ready',
          issues: [{ path: 'categoryIds.0', code: 'category.not-in-activity' }],
        },
      });
      expect(r.revisions.size).toBe(0);
    });

    it('answers another seller’s product, a PLATFORM product and an unknown id alike', async () => {
      const r = rig();
      const others = newProduct('SELLER', ids.next<'Seller'>());
      const platform = newProduct('PLATFORM');
      r.seed(others);
      r.seed(platform);
      const answers = [
        await r.useCase.execute(contextOf('seller'), request(others.state.id)),
        await r.useCase.execute(contextOf('seller'), request(platform.state.id)),
        await r.useCase.execute(contextOf('seller'), request(ids.next<'Product'>())),
      ];
      for (const answer of answers) {
        expect(answer).toEqual({ ok: false, error: { code: 'product.not-found' } });
      }
      expect(r.revisions.size).toBe(0);
    });

    it('refuses claim text in a stored draft and stores nothing', async () => {
      const r = rig();
      const product = newProduct();
      r.seed(
        product,
        draft({ texts: { [locale]: { name: 'Dates', description: 'halal dates' } } }),
      );
      const submitted = await r.useCase.execute(contextOf('seller'), request(product.state.id));
      expect(submitted.ok).toBe(false);
      expect(!submitted.ok && submitted.error.code).toBe('claim-text.refused');
      expect(r.revisions.size).toBe(0);
    });

    it('refuses a seller who may not sell, a type outside SEL-12 and an unreadable SEL-12', async () => {
      const product = newProduct();
      const notEligible = rig(undefined, { eligible: false });
      notEligible.seed(product);
      expect(
        await notEligible.useCase.execute(contextOf('seller'), request(product.state.id)),
      ).toEqual({
        ok: false,
        error: { code: 'seller.not-eligible' },
      });
      const restricted = rig(undefined, { allowed: new Set(['configurable']) });
      restricted.seed(product);
      expect(
        await restricted.useCase.execute(contextOf('seller'), request(product.state.id)),
      ).toEqual({
        ok: false,
        error: { code: 'type.not-allowed' },
      });
      const unreadable = rig(undefined, { allowed: null });
      unreadable.seed(product);
      expect(
        await unreadable.useCase.execute(contextOf('seller'), request(product.state.id)),
      ).toEqual({
        ok: false,
        error: { code: 'access.unavailable' },
      });
      for (const r of [notEligible, restricted, unreadable]) expect(r.revisions.size).toBe(0);
    });

    it('refuses an admin, a customer and a malformed request', async () => {
      const r = rig();
      const product = newProduct();
      r.seed(product);
      for (const population of ['admin', 'customer'] as const) {
        expect(await r.useCase.execute(contextOf(population), request(product.state.id))).toEqual({
          ok: false,
          error: { code: 'access.denied' },
        });
      }
      const bad = await r.useCase.execute(contextOf('seller'), {
        productId: 'x',
        replacePending: false,
      });
      expect(bad).toEqual({
        ok: false,
        error: { code: 'validation.failed', fields: [{ path: 'productId', code: 'format' }] },
      });
      expect(r.revisions.size).toBe(0);
    });

    describe('topics on the revision (product tags T2)', () => {
      const T = (n: number) => `0197a1b2-0000-7000-8000-${String(n).padStart(12, '0')}`;
      const topics: TopicBrief[] = [1, 2, 3].map((n) => ({
        id: T(n) as Id<'Topic'>,
        slug: `topic-${n}`,
        status: 'active',
        names: { [locale]: `Topic ${n}` },
      }));
      const reasonsOf = (r: { revisions: Map<string, StoredRevision> }, revisionNo: number) =>
        [...r.revisions.values()].find((revision) => revision.revisionNo === revisionNo)
          ?.sensitiveReasons;

      it('holds a first submit with topics for review even when the Market needs no approval', async () => {
        const r = rig(undefined, { approvalRequired: false, topics });
        const product = newProduct();
        r.seed(product, draft({ topicIds: [T(1)] }));
        const submitted = await r.useCase.execute(contextOf('seller'), request(product.state.id));
        expect(submitted.ok && submitted.value).toMatchObject({ revisionNo: 1, published: false });
        expect(reasonsOf(r, 1)).toEqual(['never-published', 'topics-changed']);
        const stored = [...r.revisions.values()][0]!;
        expect(stored.content.topicIds).toEqual([T(1)]);
      });

      it('publishes a first submit without topics at once, as before', async () => {
        const r = rig(undefined, { approvalRequired: false, topics });
        const product = newProduct();
        r.seed(product);
        const submitted = await r.useCase.execute(contextOf('seller'), request(product.state.id));
        expect(submitted.ok && submitted.value).toMatchObject({ published: true });
        expect([...r.revisions.values()][0]!.content.topicIds).toEqual([]);
      });

      it('sends a change of the topic set of a published product to review, approval off', async () => {
        const r = rig(undefined, { approvalRequired: false, topics });
        const product = newProduct();
        r.seed(product);
        await r.useCase.execute(contextOf('seller'), request(product.state.id));
        r.copies.set(product.state.id, {
          ...r.copies.get(product.state.id)!,
          content: draft({ topicIds: [T(1), T(2)] }),
        });
        const changed = await r.useCase.execute(contextOf('seller'), request(product.state.id));
        expect(changed.ok && changed.value).toMatchObject({ revisionNo: 2, published: false });
        expect(reasonsOf(r, 2)).toEqual(['topics-changed']);
        expect(r.stored.get(product.state.id)!.state.pendingRevisionId).not.toBeNull();
      });

      it('publishes a reorder of the same topics at once: the order is not a tag change', async () => {
        const r = rig(undefined, { approvalRequired: false, topics });
        const product = newProduct();
        // The published revision already carries the topics, as an approved one would.
        r.seed(product, draft({ topicIds: [T(1), T(2)] }));
        const first = await r.useCase.execute(contextOf('seller'), request(product.state.id));
        expect(first.ok && first.value.published).toBe(false);
        const approved = r.stored.get(product.state.id)!;
        const pendingId = approved.state.pendingRevisionId!;
        r.stored.set(
          product.state.id,
          Product.restore({
            ...approved.state,
            status: 'published',
            publishedRevisionId: pendingId,
            pendingRevisionId: null,
            version: approved.state.version + 1,
          }),
        );
        r.copies.set(product.state.id, {
          ...r.copies.get(product.state.id)!,
          content: draft({ topicIds: [T(2), T(1)] }),
        });
        const reordered = await r.useCase.execute(contextOf('seller'), request(product.state.id));
        expect(reordered.ok && reordered.value).toMatchObject({ revisionNo: 2, published: true });
        expect(reasonsOf(r, 2)).toEqual([]);
        expect([...r.revisions.values()][1]!.content.topicIds).toEqual([T(2), T(1)]);
      });

      it('refuses an unknown topic, one of another Market and an eleventh, storing nothing', async () => {
        const r = rig(undefined, { topics });
        const product = newProduct();
        const eleven = Array.from({ length: 11 }, (_, n) => T(n + 100));
        for (const topicIds of [[T(1), T(77)], eleven]) {
          r.seed(product, draft({ topicIds }));
          const refused = await r.useCase.execute(contextOf('seller'), request(product.state.id));
          expect(refused.ok).toBe(false);
          expect(!refused.ok && refused.error.code).toBe('revision.not-ready');
        }
        expect(r.revisions.size).toBe(0);
      });
    });

    describe('badge requests and the T4 check (design 5.1a)', () => {
      const withTags = (productId: string, tags: unknown, replacePending = false) => ({
        productId,
        replacePending,
        requestedTags: tags,
      });

      it('stores the requested tags as pending-publish, asked against the frozen revision', async () => {
        const r = rig(undefined, { offer: offerOn() });
        const product = newProduct();
        r.seed(product);
        const submitted = await r.useCase.execute(
          contextOf('seller'),
          withTags(product.state.id, [typeCode]),
        );
        expect(submitted.ok).toBe(true);
        const revisionId = submitted.ok ? submitted.value.revisionId : null;
        expect(r.revisions.has(revisionId!)).toBe(true);
        expect(r.evaluator.calls).toHaveLength(1);
        expect(r.evaluator.calls[0]!.map((q) => q.productRevisionId)).toEqual([revisionId]);
        const offer = r.ownOffer()!;
        expect(offer.tags).toEqual([
          expect.objectContaining({
            typeCode,
            status: 'pending-publish',
            badge: null,
            copyRevisionId: revisionId,
            copyRevisionPublished: false,
          }),
        ]);
        expect(offer.state.listed).toBe(false);
        expect(r.events.map((event) => (event as { type: string }).type)).not.toContain(
          'catalog.offer-tag-added.v1',
        );
      });

      it('refuses the whole submit when a requested type is not allowed, storing nothing', async () => {
        const r = rig(undefined, { offer: offerOn(), refuse: 'no-certificate' });
        const product = newProduct();
        r.seed(product);
        const submitted = await r.useCase.execute(
          contextOf('seller'),
          withTags(product.state.id, [typeCode]),
        );
        expect(submitted).toEqual({
          ok: false,
          error: {
            code: 'claim.requested-tag-not-allowed',
            tags: [{ typeCode, reason: 'no-certificate' }],
          },
        });
        expect(r.revisions.size).toBe(0);
        expect(r.savedOffers).toHaveLength(0);
      });

      it('refuses an unknown type before asking, and fails closed when the check is unavailable', async () => {
        const r = rig(undefined, { offer: offerOn() });
        const product = newProduct();
        r.seed(product);
        expect(
          await r.useCase.execute(contextOf('seller'), withTags(product.state.id, ['not-a-type'])),
        ).toEqual({ ok: false, error: { code: 'tag.type-unknown' } });
        expect(r.evaluator.calls).toHaveLength(0);
        const down = rig(undefined, { offer: offerOn(), unavailable: true });
        down.seed(product);
        expect(
          await down.useCase.execute(contextOf('seller'), withTags(product.state.id, [typeCode])),
        ).toEqual({ ok: false, error: { code: 'claim.check-unavailable' } });
        expect(down.revisions.size).toBe(0);
      });

      it('refuses requests without an Offer, without handling and in a malformed list', async () => {
        const product = newProduct();
        const none = rig();
        none.seed(product);
        expect(
          await none.useCase.execute(contextOf('seller'), withTags(product.state.id, [typeCode])),
        ).toEqual({
          ok: false,
          error: {
            code: 'validation.failed',
            fields: [{ path: 'requestedTags', code: 'no-offer' }],
          },
        });
        const noHandling = rig(undefined, { offer: offerOn({ handling: null }) });
        noHandling.seed(product);
        expect(
          await noHandling.useCase.execute(
            contextOf('seller'),
            withTags(product.state.id, [typeCode]),
          ),
        ).toEqual({ ok: false, error: { code: 'offer.handling-missing' } });
        for (const [tags, reason] of [
          ['halal', 'type'],
          [[typeCode, typeCode], 'duplicate'],
          [['Bad Code'], 'format'],
        ] as const) {
          expect(
            await none.useCase.execute(contextOf('seller'), withTags(product.state.id, tags)),
          ).toEqual({
            ok: false,
            error: { code: 'validation.failed', fields: [{ path: 'requestedTags', code: reason }] },
          });
        }
        expect(none.revisions.size + noHandling.revisions.size).toBe(0);
      });

      it('clears the pending set when a later first submit requests nothing', async () => {
        const r = rig(undefined, { offer: offerOn() });
        const product = newProduct();
        r.seed(product);
        expect(
          (await r.useCase.execute(contextOf('seller'), withTags(product.state.id, [typeCode]))).ok,
        ).toBe(true);
        const again = await r.useCase.execute(
          contextOf('seller'),
          withTags(product.state.id, undefined, true),
        );
        expect(again.ok).toBe(true);
        expect(r.ownOffer()!.tags).toEqual([]);
      });

      it('submits again when the Offer changed between the T4 ask and the submit unit (Hassan M1)', async () => {
        const r = rig(undefined, {
          approvalRequired: false,
          offer: offerOn({ status: 'published', listed: true, firstPublishedAt: T0 }),
          offerTags: [activeTagState(ids.next<'OfferTag'>(), typeCode, certificateIds, T0)],
          // Every read after the first publish sees a newer Offer version.
          onOfferRead: (read, state) =>
            read > 1 ? { ...state, version: state.version + 1 } : state,
        });
        const product = newProduct();
        r.seed(product);
        expect((await r.useCase.execute(contextOf('seller'), request(product.state.id))).ok).toBe(
          true,
        );
        // Each attempt's unit ends in an error, so the real unit of work stores none of it (this
        // in-memory unit does not roll back, so the stored revisions are not counted here).
        expect(await r.useCase.execute(contextOf('seller'), request(product.state.id))).toEqual({
          ok: false,
          error: { code: 'conflict.retry' },
        });
        expect(r.evaluator.calls.length).toBeGreaterThanOrEqual(3);
      });

      it('refuses requestedTags in an acting-as session (Hassan L1)', async () => {
        const r = rig(undefined, { offer: offerOn() });
        const product = newProduct();
        r.seed(product);
        const context = contextOf('seller');
        const actor = { ...context.actor, actingAs: { adminAccountId: ids.next() } };
        expect(
          await r.useCase.execute(
            { ...context, actor: actor },
            withTags(product.state.id, [typeCode]),
          ),
        ).toEqual({ ok: false, error: { code: 'access.denied' } });
        expect(r.revisions.size).toBe(0);
      });

      it('runs T4 on a published product: refuses a submit that would lose a tag, stores nothing on the Offer', async () => {
        const r = rig(undefined, {
          approvalRequired: false,
          offer: offerOn({ status: 'published', listed: true, firstPublishedAt: T0 }),
          offerTags: [activeTagState(ids.next<'OfferTag'>(), typeCode, certificateIds, T0)],
        });
        const product = newProduct();
        r.seed(product);
        expect((await r.useCase.execute(contextOf('seller'), request(product.state.id))).ok).toBe(
          true,
        );
        expect(r.evaluator.calls).toHaveLength(0);
        expect(
          await r.useCase.execute(contextOf('seller'), withTags(product.state.id, [typeCode])),
        ).toEqual({
          ok: false,
          error: {
            code: 'validation.failed',
            fields: [{ path: 'requestedTags', code: 'published' }],
          },
        });
        r.evaluator.decide = (query) => refusedDecision(query, 'category-not-covered');
        const revisionsBefore = r.revisions.size;
        expect(await r.useCase.execute(contextOf('seller'), request(product.state.id))).toEqual({
          ok: false,
          error: {
            code: 'claim.tags-would-be-lost',
            tags: [{ typeCode, reason: 'category-not-covered' }],
          },
        });
        expect(r.revisions.size).toBe(revisionsBefore);
        r.evaluator.decide = (query) => allowedDecision(query, certificateIds);
        const published = await r.useCase.execute(contextOf('seller'), request(product.state.id));
        expect(published.ok && published.value.published).toBe(true);
        // Published at once (approval off): the T4 ask is the publish re-ask (5.1a point 3), so
        // the tag's copy now names the revision just published.
        expect(r.savedOffers).toHaveLength(1);
        const tag = r.ownOffer()!.tags[0]!;
        expect(tag.status).toBe('active');
        expect(tag.copyRevisionId).toBe(published.ok ? published.value.revisionId : null);
      });
    });

    const FORM = {
      typeCode: 'simple',
      sellerSku: 'SKU-1',
      conditionCode: 'new',
      description: { [locale]: 'A plain description' },
    };

    describe('own-product.create', () => {
      it('creates a draft SELLER product owned by the actor’s seller', async () => {
        const r = rig();
        const created = await r.create.execute(contextOf('seller'), FORM);
        expect(created.ok && created.value.productCode).toBe('P00000007');
        expect(created.ok && created.value.variantIds).toHaveLength(1);
        expect(r.added).toHaveLength(1);
        expect(r.added[0]!.state).toMatchObject({
          scope: 'SELLER',
          ownerSellerId: SELLER,
          createdBySellerId: SELLER,
          status: 'draft',
          familyCode: 'default',
          marketId: code,
        });
        expect(r.added[0]!.pendingEvents.length).toBeGreaterThan(0);
        expect(created.ok && created.value.offerId).toBe(r.addedOffers[0]!.state.id);
        expect(r.addedOffers).toHaveLength(1);
        expect(r.addedOffers[0]!.state).toMatchObject({
          sellerId: SELLER,
          productId: r.added[0]!.state.id,
          sellerSku: 'SKU-1',
          status: 'draft',
        });
      });

      it('refuses a taken SKU and a bad Offer form, keeping neither product nor Offer', async () => {
        const taken = rig(undefined, { offerRefusal: 'offer.sku-taken' });
        expect(await taken.create.execute(contextOf('seller'), FORM)).toEqual({
          ok: false,
          error: { code: 'offer.sku-taken' },
        });
        const r = rig();
        const bad = await r.create.execute(contextOf('seller'), { ...FORM, conditionCode: 'nope' });
        expect(bad).toEqual({
          ok: false,
          error: {
            code: 'validation.failed',
            fields: [{ path: 'conditionCode', code: 'unknown' }],
          },
        });
        const extra = await r.create.execute(contextOf('seller'), {
          ...FORM,
          sellerId: 'x',
        } as typeof FORM);
        expect(extra.ok).toBe(false);
        expect(r.added).toHaveLength(0);
        expect(r.addedOffers).toHaveLength(0);
      });

      it('refuses in order: not eligible, setting off, unknown type, SEL-12, spent budget', async () => {
        const call = (options: Parameters<typeof rig>[1], typeCode = 'simple') => {
          const r = rig(undefined, options);
          return r.create
            .execute(contextOf('seller'), { ...FORM, typeCode })
            .then((result) => ({ result, r }));
        };
        expect((await call({ eligible: false, creationOn: false })).result).toEqual({
          ok: false,
          error: { code: 'seller.not-eligible' },
        });
        expect((await call({ creationOn: false })).result).toEqual({
          ok: false,
          error: { code: 'setting.product-creation-off' },
        });
        expect((await call({ creationOn: 'fault' })).result).toEqual({
          ok: false,
          error: { code: 'access.unavailable' },
        });
        expect((await call({}, 'hologram')).result).toEqual({
          ok: false,
          error: { code: 'product.type-not-offered' },
        });
        expect((await call({}, 'configurable')).result).toEqual({
          ok: false,
          error: { code: 'product.type-unknown' },
        });
        expect((await call({ allowed: new Set(['configurable']) })).result).toEqual({
          ok: false,
          error: { code: 'type.not-allowed' },
        });
        expect((await call({ allowed: null })).result).toEqual({
          ok: false,
          error: { code: 'access.unavailable' },
        });
        const throttled = await call({
          reserve: { code: 'request.throttled', retryAfterSeconds: 9 },
        });
        expect(throttled.result).toEqual({
          ok: false,
          error: { code: 'request.throttled', retryAfterSeconds: 9 },
        });
        expect(throttled.r.added).toHaveLength(0);
      });

      it('lets a seller that drafts before approval create up to the cap (ADR-0071)', async () => {
        const call = async (options: Parameters<typeof rig>[1]) => {
          const r = rig(undefined, { eligible: false, ...options });
          const result = await r.create.execute(contextOf('seller'), FORM);
          return { code: result.ok ? 'created' : result.error, locks: r.locks, added: r.added };
        };
        const last = await call({ drafting: 'drafting', maxBeforeApproval: 2, held: 1 });
        expect(last).toMatchObject({ code: 'created', locks: [SELLER] });
        const full = await call({ drafting: 'drafting', maxBeforeApproval: 2, held: 2 });
        expect(full.code).toEqual({ code: 'product.before-approval-limit', max: 2 });
        expect(full.added).toHaveLength(0);
        // A Market that sets no number allows none.
        expect((await call({ drafting: 'drafting' })).code).toEqual({
          code: 'product.before-approval-limit',
          max: 0,
        });
        for (const drafting of ['closed', 'approved'] as const) {
          const closed = await call({ drafting, maxBeforeApproval: 2 });
          expect(closed.code).toEqual({ code: 'seller.not-eligible' });
          expect(closed.added).toHaveLength(0);
        }
        // A seller who may sell is never counted.
        const approved = await call({ eligible: true, held: 500, maxBeforeApproval: 2 });
        expect(approved).toMatchObject({ code: 'created', locks: [] });
      });

      it('refuses an admin and a customer, and a body that is not an object with a type', async () => {
        const r = rig();
        for (const population of ['admin', 'customer'] as const) {
          expect(await r.create.execute(contextOf(population), FORM)).toEqual({
            ok: false,
            error: { code: 'access.denied' },
          });
        }
        expect(await r.create.execute(contextOf('seller'), {} as typeof FORM)).toEqual({
          ok: false,
          error: { code: 'validation.failed', fields: [{ path: 'typeCode', code: 'type' }] },
        });
        expect(r.added).toHaveLength(0);
      });
    });
  },
);
