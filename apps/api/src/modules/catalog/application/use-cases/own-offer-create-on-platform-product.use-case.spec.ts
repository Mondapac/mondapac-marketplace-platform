import { ContentFilter } from '../../../../platform/content-filter/content-filter';
import { LiveBlockedWords } from '../../../../platform/content-filter/live-blocked-words';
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
import type { OutboxWriter } from '../../../../platform/events/outbox-writer';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import type { Offer } from '../../domain/offer';
import { Product, type ProductState } from '../../domain/product';
import { ConfigCatalogMarketPolicy } from '../../infrastructure/config-catalog-market-policy';
import type { CheckClaimText, ClaimTextVerdict } from '../claim-text/check-claim-text.service';
import type { AllowedProductTypes } from '../ports/allowed-product-types.reader';
import type { CatalogMarketPolicy } from '../ports/catalog-market-policy';
import type { OfferAddRefusal } from '../ports/offer.repository';
import { OwnOfferCreateOnPlatformProduct } from './own-offer-create-on-platform-product.use-case';

// `own-offer.create-on-platform-product` in memory (catalog design 4.4 first row; slice 7a-2), on
// both Market fixtures with the Market's real configuration. The gate admits every authenticated
// actor; the access declaration is checked by the CI list. The database behaviour is in test/db.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const realPolicy = new ConfigCatalogMarketPolicy(markets);
// The live list of both Markets holds one word (unified blocked words phase 4).
const liveWords = new LiveBlockedWords(markets);
for (const id of TEST_MARKET_IDS) {
  liveWords.publish(testMarketContext(id, 'default'), {
    version: 'v1',
    seeded: true,
    words: [
      { word: 'scumbag', actions: { catalogue: 'refuse', reviews: 'hold', assistant: 'refuse' } },
    ],
  });
}
const contentFilter = new ContentFilter(markets, liveWords);
const admitAll: AuthorisationCheck = { check: () => Promise.resolve({ allowed: true }) };
const gate = createUseCaseGate(markets, admitAll);
const T0 = Temporal.Instant.from('2026-10-09T00:00:00Z');
const CAT_IN = '0193a000-0000-7000-8000-000000000001';
const CAT_OUT = '0193a000-0000-7000-8000-000000000002';

describe.each(['AU', 'ZZ'] as const)(
  'own-offer.create-on-platform-product in market %s',
  (code) => {
    const market: MarketContext = testMarketContext(code, 'default');
    const clock = new FixedClock(T0);
    const ids = new SequenceIdGenerator(clock);
    const locale = realPolicy.locales(market).default;
    const condition = realPolicy.conditions(market)[0]!;
    const sellerId = ids.next<'Seller'>();

    const contextOf = (population: 'admin' | 'seller' | 'customer'): CallContext =>
      testCallContext(
        market,
        testAuthenticatedActor(market, {
          population,
          accountId: ids.next<'Account'>(),
          sessionId: ids.next<'Session'>(),
          sellerId: population === 'seller' ? sellerId : null,
        }),
      );

    function productState(overrides: Partial<ProductState> = {}): ProductState {
      return {
        id: ids.next<'Product'>(),
        marketId: code as MarketId,
        scope: 'PLATFORM',
        ownerSellerId: null,
        createdBySellerId: null,
        typeCode: 'simple',
        variantModel: 'single',
        familyCode: 'default',
        productCode: 'P00000001',
        status: 'published',
        discardedAt: null,
        withdrawnAt: null,
        retiredAt: null,
        pausedAt: null,
        pausedByAccountId: null,
        ownBrand: false,
        lastChangedAt: T0,
        version: 3,
        createdAt: T0,
        publishedRevisionId: ids.next<'ProductRevision'>(),
        pendingRevisionId: null,
        pendingSubmittedAt: null,
        variants: [],
        ...overrides,
      };
    }

    function rig(
      options: {
        product?: ProductState | null;
        eligible?: boolean;
        allowed?: AllowedProductTypes | null;
        /** The product's published categories (default: one inside the scope). */
        categories?: readonly string[] | null;
        /** The categories the second read (in the write unit) answers, when they differ. */
        categoriesAtWrite?: readonly string[];
        /** The seller's activity scope; null = cannot be read (default: holds CAT_IN). */
        scope?: readonly string[] | null;
        /** Scope reads made, to prove the guard order. */
        sellFromCatalogue?: boolean | 'fault';
        verdicts?: (texts: readonly { locale: string; text: string }[]) => ClaimTextVerdict[];
        addRefusal?: OfferAddRefusal;
        reserve?:
          | { code: 'request.throttled'; retryAfterSeconds: number }
          | { code: 'access.unavailable' }
          | null;
      } = {},
    ) {
      const state = options.product === undefined ? productState() : options.product;
      const stored: Offer[] = [];
      const events: unknown[] = [];
      const checked: { locale: string; text: string }[][] = [];
      const unitOfWork = {
        run: async <T, E>(_m: MarketContext, work: () => Promise<Result<T, E>>) => work(),
      } as unknown as UnitOfWork;
      const policy: CatalogMarketPolicy = Object.create(realPolicy) as CatalogMarketPolicy;
      policy.sellFromCatalogue = () =>
        options.sellFromCatalogue === 'fault'
          ? Promise.reject(new Error('down'))
          : Promise.resolve(options.sellFromCatalogue ?? true);
      const check = {
        execute: (_c: CallContext, texts: readonly { locale: string; text: string }[]) => {
          checked.push([...texts]);
          const verdicts =
            options.verdicts?.(texts) ??
            texts.map((item) => ({
              code: 'clean' as const,
              field: 'offer.description' as const,
              ref: null,
              locale: item.locale,
            }));
          return Promise.resolve({ ok: true as const, value: verdicts });
        },
      } as unknown as CheckClaimText;
      const outbox: OutboxWriter = {
        append: (_c, list) => {
          events.push(...list);
          return Promise.resolve();
        },
      };
      const reserved: number[] = [];
      const scopeReads: number[] = [];
      const shapeReads: number[] = [];
      const categories = options.categories === undefined ? [CAT_IN] : options.categories;
      const scope = options.scope === undefined ? [CAT_IN] : options.scope;
      const useCase = new OwnOfferCreateOnPlatformProduct(gate, {
        contentFilter,
        unitOfWork,
        products: {
          findManyByIds: () => Promise.resolve([]),
          lockAtVersion: () => Promise.resolve(true),
          lockSellerProducts: () => Promise.resolve(),
          countOfSeller: () => Promise.resolve(0),
          nextProductCode: () => Promise.reject(new Error('unused')),
          add: () => Promise.reject(new Error('unused')),
          findById: () => Promise.resolve(state === null ? null : Product.restore(state)),
          save: () => Promise.reject(new Error('unused')),
        },
        revisions: {
          claimShapes: (_m, refs) => {
            shapeReads.push(1);
            const now =
              shapeReads.length > 1 && options.categoriesAtWrite !== undefined
                ? options.categoriesAtWrite
                : categories;
            return Promise.resolve(
              now === null ? [] : refs.map((ref) => ({ ...ref, categoryIds: now, variantIds: [] })),
            );
          },
        },
        sellerCategories: {
          allowedCategoryIdsForSeller: () => {
            scopeReads.push(1);
            return Promise.resolve(
              scope === null
                ? { ok: false as const, error: { code: 'access.unavailable' as const } }
                : { ok: true as const, value: new Set(scope as Id<'Category'>[]) },
            );
          },
        },
        offers: {
          add: (_m, offer) => {
            if (options.addRefusal !== undefined) return Promise.resolve(options.addRefusal);
            stored.push(offer);
            return Promise.resolve(null);
          },
          findById: () => Promise.resolve(null),
          listOnProduct: () => Promise.resolve([]),
          listPendingReview: () => Promise.resolve([]),
          findManyByIds: () => Promise.resolve([]),
          save: () => Promise.reject(new Error('unused')),
        },
        eligibility: { isEligible: () => Promise.resolve(options.eligible ?? true) },
        allowedTypes: {
          allowedFor: () =>
            Promise.resolve(options.allowed === undefined ? 'all' : options.allowed),
        },
        check,
        save: {
          reserveSaves: () => {
            reserved.push(1);
            return Promise.resolve(options.reserve ?? null);
          },
        },
        policy,
        outbox,
        clock,
        ids,
      });
      return { useCase, state, stored, events, checked, reserved, scopeReads };
    }

    const request = (productId: Id<'Product'>, extra: Record<string, unknown> = {}) => ({
      productId,
      sellerSku: 'SKU-1',
      conditionCode: condition,
      description: { [locale]: 'A tidy listing' },
      ...extra,
    });

    it('creates a draft Offer for the actor’s seller and records offer-created', async () => {
      const r = rig();
      const created = await r.useCase.execute(contextOf('seller'), request(r.state!.id));
      if (!created.ok) throw new Error(created.error.code);
      expect(r.stored).toHaveLength(1);
      expect(r.stored[0]!.state).toMatchObject({
        id: created.value.offerId,
        sellerId,
        productId: r.state!.id,
        status: 'draft',
        handling: null,
        attestationRecordedAt: null,
        listed: false,
        marketId: code,
      });
      expect(r.events).toHaveLength(1);
      expect(r.checked).toEqual([
        [{ field: 'offer.description', ref: null, locale, text: 'A tidy listing' }],
      ]);
    });

    it.each(['sellerId', 'handling', 'attestation', 'tags', 'status', 'scope'])(
      'refuses a request that names %s',
      async (key) => {
        const r = rig();
        const outcome = await r.useCase.execute(
          contextOf('seller'),
          request(r.state!.id, { [key]: 'x' }),
        );
        expect(outcome).toEqual({
          ok: false,
          error: { code: 'validation.failed', fields: [{ path: key, code: 'unknown' }] },
        });
        expect(r.stored).toHaveLength(0);
      },
    );

    it('refuses an admin and a customer', async () => {
      const r = rig();
      for (const population of ['admin', 'customer'] as const) {
        const outcome = await r.useCase.execute(contextOf(population), request(r.state!.id));
        expect(outcome).toEqual({ ok: false, error: { code: 'access.denied' } });
      }
      expect(r.stored).toHaveLength(0);
    });

    it('refuses a seller that may not sell', async () => {
      const r = rig({ eligible: false });
      const outcome = await r.useCase.execute(contextOf('seller'), request(r.state!.id));
      expect(outcome).toEqual({ ok: false, error: { code: 'seller.not-eligible' } });
    });

    it.each([
      [false, 'setting.sell-from-catalogue-off'],
      ['fault', 'access.unavailable'],
    ] as const)('answers %s of the sell-from-catalogue setting', async (value, expected) => {
      const r = rig({ sellFromCatalogue: value });
      const outcome = await r.useCase.execute(contextOf('seller'), request(r.state!.id));
      expect(outcome).toEqual({ ok: false, error: { code: expected } });
    });

    it('refuses a condition outside the Market list and a locale the Market does not support', async () => {
      const r = rig();
      const badCondition = await r.useCase.execute(
        contextOf('seller'),
        request(r.state!.id, { conditionCode: 'refurbished-x' }),
      );
      expect(badCondition).toEqual({
        ok: false,
        error: { code: 'validation.failed', fields: [{ path: 'conditionCode', code: 'unknown' }] },
      });
      const badLocale = await r.useCase.execute(
        contextOf('seller'),
        request(r.state!.id, { description: { 'xx-XX': 'text' } }),
      );
      expect(badLocale).toEqual({
        ok: false,
        error: { code: 'validation.failed', fields: [{ path: 'description', code: 'locale' }] },
      });
    });

    it('refuses a description over the bound', async () => {
      const r = rig();
      const outcome = await r.useCase.execute(
        contextOf('seller'),
        request(r.state!.id, { description: { [locale]: 'x'.repeat(5001) } }),
      );
      expect(outcome).toMatchObject({ ok: false, error: { code: 'validation.failed' } });
      expect(r.stored).toHaveLength(0);
    });

    it('refuses a description with a blocked word, naming the locale, before the claim check', async () => {
      const r = rig();
      const outcome = await r.useCase.execute(
        contextOf('seller'),
        request(r.state!.id, { description: { [locale]: 'Fresh, no SCUMBAG prices' } }),
      );
      expect(outcome).toEqual({
        ok: false,
        error: {
          code: 'validation.failed',
          fields: [{ path: `description.${locale}`, code: 'blocked-term' }],
        },
      });
      expect(r.stored).toHaveLength(0);
      expect(r.checked).toEqual([]);
      expect(r.reserved).toEqual([]);
    });

    it('refuses the whole create when a text carries a claim, and stores nothing', async () => {
      const r = rig({
        verdicts: (texts) =>
          texts.map((item) => ({
            code: 'claim-text.found' as const,
            field: 'offer.description' as const,
            ref: null,
            locale: item.locale,
            hits: [],
          })),
      });
      const outcome = await r.useCase.execute(contextOf('seller'), request(r.state!.id));
      expect(outcome).toMatchObject({ ok: false, error: { code: 'claim-text.refused' } });
      expect(r.stored).toHaveLength(0);
      expect(r.events).toHaveLength(0);
    });

    it('skips the claim check for an empty description', async () => {
      const r = rig();
      const outcome = await r.useCase.execute(
        contextOf('seller'),
        request(r.state!.id, { description: {} }),
      );
      expect(outcome.ok).toBe(true);
      expect(r.checked).toHaveLength(0);
    });

    it.each([
      ['an unknown product', null],
      ['a SELLER product', 'seller'],
      ['an unpublished product', 'draft'],
      ['a retired product', 'retired'],
      ['a paused product', 'paused'],
    ] as const)('answers a byte-identical product.not-found for %s', async (_label, kind) => {
      const product =
        kind === null
          ? null
          : kind === 'seller'
            ? productState({
                scope: 'SELLER',
                ownerSellerId: sellerId,
                createdBySellerId: sellerId,
              })
            : kind === 'draft'
              ? productState({ status: 'draft', publishedRevisionId: null })
              : kind === 'paused'
                ? productState({
                    pausedAt: T0,
                    pausedByAccountId: ids.next<'Account'>(),
                  })
                : productState({ status: 'retired' });
      const r = rig({ product });
      const outcome = await r.useCase.execute(
        contextOf('seller'),
        request(product?.id ?? ids.next<'Product'>()),
      );
      expect(outcome).toEqual({ ok: false, error: { code: 'product.not-found' } });
      expect(r.stored).toHaveLength(0);
    });

    it('applies SEL-12: a type outside the allowed set, and an error, both refuse', async () => {
      const notAllowed = rig({ allowed: new Set(['configurable']) });
      expect(
        await notAllowed.useCase.execute(contextOf('seller'), request(notAllowed.state!.id)),
      ).toEqual({
        ok: false,
        error: { code: 'type.not-allowed' },
      });
      const errored = rig({ allowed: null });
      expect(
        await errored.useCase.execute(contextOf('seller'), request(errored.state!.id)),
      ).toEqual({
        ok: false,
        error: { code: 'access.unavailable' },
      });
      const allowedExplicit = rig({ allowed: new Set(['simple']) });
      expect(
        (
          await allowedExplicit.useCase.execute(
            contextOf('seller'),
            request(allowedExplicit.state!.id),
          )
        ).ok,
      ).toBe(true);
    });

    it('accepts a description at the bound and refuses one character over, before the claim check', async () => {
      const edge = rig();
      const okEdge = await edge.useCase.execute(
        contextOf('seller'),
        request(edge.state!.id, { description: { [locale]: 'x'.repeat(5000) } }),
      );
      expect(okEdge.ok).toBe(true);
      const over = rig();
      const refused = await over.useCase.execute(
        contextOf('seller'),
        request(over.state!.id, { description: { [locale]: 'x'.repeat(5001) } }),
      );
      expect(refused).toEqual({
        ok: false,
        error: { code: 'validation.failed', fields: [{ path: 'description', code: 'format' }] },
      });
      expect(over.checked).toHaveLength(0);
    });

    it('refuses more than 20 description locales before the claim check', async () => {
      const r = rig();
      const many = Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`l${i}`, 'x']));
      const outcome = await r.useCase.execute(
        contextOf('seller'),
        request(r.state!.id, { description: many }),
      );
      expect(outcome).toMatchObject({ ok: false, error: { code: 'validation.failed' } });
      expect(r.checked).toHaveLength(0);
    });

    it.each([
      ['a null body', null],
      ['an array body', []],
      ['a text body', 'x'],
    ])('refuses %s', async (_name, body) => {
      const r = rig();
      const outcome = await r.useCase.execute(
        contextOf('seller'),
        body as unknown as ReturnType<typeof request>,
      );
      expect(outcome).toEqual({
        ok: false,
        error: { code: 'validation.failed', fields: [{ path: 'body', code: 'type' }] },
      });
    });

    it.each([
      ['a non-UUID productId', { productId: 'nope' }, 'productId', 'format'],
      ['a numeric sellerSku', { sellerSku: 5 }, 'sellerSku', 'type'],
      ['a numeric conditionCode', { conditionCode: 5 }, 'conditionCode', 'type'],
      ['a non-object description', { description: 'text' }, 'description', 'type'],
      ['an array description', { description: [] }, 'description', 'type'],
      ['a non-string text', { description: { en: 5 } }, 'description', 'type'],
    ])('refuses %s', async (_name, extra, path, failure) => {
      const r = rig();
      const outcome = await r.useCase.execute(contextOf('seller'), request(r.state!.id, extra));
      expect(outcome).toMatchObject({
        ok: false,
        error: { code: 'validation.failed', fields: [{ path }] },
      });
      expect(failure).toBeTruthy();
      expect(r.stored).toHaveLength(0);
    });

    it('checks eligibility and the setting before the input is read', async () => {
      const notEligible = rig({ eligible: false, sellFromCatalogue: false });
      expect(
        await notEligible.useCase.execute(contextOf('seller'), { bad: true } as never),
      ).toEqual({ ok: false, error: { code: 'seller.not-eligible' } });
      const off = rig({ sellFromCatalogue: false });
      expect(await off.useCase.execute(contextOf('seller'), { bad: true } as never)).toEqual({
        ok: false,
        error: { code: 'setting.sell-from-catalogue-off' },
      });
    });

    it('refuses an empty allowed set, and answers product.not-found before SEL-12', async () => {
      const empty = rig({ allowed: new Set() });
      expect(await empty.useCase.execute(contextOf('seller'), request(empty.state!.id))).toEqual({
        ok: false,
        error: { code: 'type.not-allowed' },
      });
      const missing = rig({ product: null, allowed: null });
      expect(
        await missing.useCase.execute(contextOf('seller'), request(ids.next<'Product'>())),
      ).toEqual({ ok: false, error: { code: 'product.not-found' } });
    });

    describe('business-activity scope (ADR-0040 obligation 1)', () => {
      it('refuses a product with no category inside the activities, before the claim check', async () => {
        const r = rig({ categories: [CAT_OUT] });
        expect(await r.useCase.execute(contextOf('seller'), request(r.state!.id))).toEqual({
          ok: false,
          error: { code: 'category.not-in-activity' },
        });
        expect(r.stored).toHaveLength(0);
        expect(r.events).toHaveLength(0);
        expect(r.checked).toHaveLength(0);
      });

      it('creates when one of several categories is inside the activities', async () => {
        const r = rig({ categories: [CAT_OUT, CAT_IN] });
        const created = await r.useCase.execute(contextOf('seller'), request(r.state!.id));
        expect(created.ok).toBe(true);
        expect(r.stored).toHaveLength(1);
      });

      it('refuses every product for a seller with no active activity (empty scope)', async () => {
        const r = rig({ scope: [] });
        expect(await r.useCase.execute(contextOf('seller'), request(r.state!.id))).toEqual({
          ok: false,
          error: { code: 'category.not-in-activity' },
        });
        expect(r.stored).toHaveLength(0);
      });

      it('fails closed when the scope cannot be read', async () => {
        const r = rig({ scope: null });
        expect(await r.useCase.execute(contextOf('seller'), request(r.state!.id))).toEqual({
          ok: false,
          error: { code: 'access.unavailable' },
        });
        expect(r.stored).toHaveLength(0);
      });

      it('answers product.not-found when the published revision cannot be found', async () => {
        const r = rig({ categories: null });
        expect(await r.useCase.execute(contextOf('seller'), request(r.state!.id))).toEqual({
          ok: false,
          error: { code: 'product.not-found' },
        });
        expect(r.scopeReads).toHaveLength(0);
      });

      it('re-checks the categories in the write unit: a change published since the guard refuses', async () => {
        const r = rig({ categories: [CAT_IN], categoriesAtWrite: [CAT_OUT] });
        expect(await r.useCase.execute(contextOf('seller'), request(r.state!.id))).toEqual({
          ok: false,
          error: { code: 'category.not-in-activity' },
        });
        // The claim check ran (between the two reads); nothing was stored or announced.
        expect(r.checked).toHaveLength(1);
        expect(r.stored).toHaveLength(0);
        expect(r.events).toHaveLength(0);
      });

      it('checks the product type before the scope (type.not-allowed wins)', async () => {
        const r = rig({ allowed: new Set(['configurable']), categories: [CAT_OUT] });
        expect(await r.useCase.execute(contextOf('seller'), request(r.state!.id))).toEqual({
          ok: false,
          error: { code: 'type.not-allowed' },
        });
        expect(r.scopeReads).toHaveLength(0);
      });
    });

    it('lists only the refused locale of a mixed batch', async () => {
      const r = rig({
        verdicts: (texts) =>
          texts.map((item) =>
            item.text === 'bad'
              ? {
                  code: 'claim-text.found' as const,
                  field: 'offer.description' as const,
                  ref: null,
                  locale: item.locale,
                  hits: [],
                }
              : {
                  code: 'clean' as const,
                  field: 'offer.description' as const,
                  ref: null,
                  locale: item.locale,
                },
          ),
      });
      const supported = realPolicy.locales(market).supported;
      if (supported.length < 2) return;
      const outcome = await r.useCase.execute(
        contextOf('seller'),
        request(r.state!.id, { description: { [supported[0]!]: 'fine', [supported[1]!]: 'bad' } }),
      );
      expect(outcome).toMatchObject({ ok: false, error: { code: 'claim-text.refused' } });
      if (!outcome.ok && outcome.error.code === 'claim-text.refused') {
        expect(outcome.error.fields).toHaveLength(1);
      }
      expect(r.stored).toHaveLength(0);
    });

    it('records one offer-created event for the stored Offer', () => {
      const r = rig();
      return r.useCase.execute(contextOf('seller'), request(r.state!.id)).then((created) => {
        if (!created.ok) throw new Error(created.error.code);
        expect(r.events).toEqual([expect.objectContaining({ type: 'catalog.offer-created.v1' })]);
      });
    });

    it.each([
      [{ code: 'request.throttled' as const, retryAfterSeconds: 7 }],
      [{ code: 'access.unavailable' as const }],
    ])(
      'stops at the save budget (%j) before the product read and the claim check',
      async (reserve) => {
        const r = rig({ reserve });
        const outcome = await r.useCase.execute(contextOf('seller'), request(r.state!.id));
        expect(outcome).toEqual({ ok: false, error: reserve });
        expect(r.checked).toHaveLength(0);
        expect(r.stored).toHaveLength(0);
      },
    );

    it('spends one save per attempt, also for an unknown product', async () => {
      const r = rig({ product: null });
      await r.useCase.execute(contextOf('seller'), request(ids.next<'Product'>()));
      expect(r.reserved).toHaveLength(1);
      expect(r.checked).toHaveLength(0);
    });

    it('runs the product and SEL-12 guards before the claim check', async () => {
      const claim = { description: { [locale]: 'Certified halal' } };
      const missing = rig({ product: null });
      expect(
        await missing.useCase.execute(contextOf('seller'), request(ids.next<'Product'>(), claim)),
      ).toEqual({ ok: false, error: { code: 'product.not-found' } });
      expect(missing.checked).toHaveLength(0);
      const notAllowed = rig({ allowed: new Set(['configurable']) });
      expect(
        await notAllowed.useCase.execute(contextOf('seller'), request(notAllowed.state!.id, claim)),
      ).toEqual({ ok: false, error: { code: 'type.not-allowed' } });
      expect(notAllowed.checked).toHaveLength(0);
    });

    it('spends no save on a malformed request', async () => {
      const r = rig();
      for (const extra of [{ sellerId: 'x' }, { conditionCode: 'nope' }, { sellerSku: 5 }]) {
        await r.useCase.execute(contextOf('seller'), request(r.state!.id, extra));
      }
      expect(r.reserved).toHaveLength(0);
    });

    it.each(['offer.exists-for-product', 'offer.sku-taken'] as const)(
      'maps the %s refusal of the store to an error and appends no event',
      async (refusal) => {
        const r = rig({ addRefusal: refusal });
        const outcome = await r.useCase.execute(contextOf('seller'), request(r.state!.id));
        expect(outcome).toEqual({ ok: false, error: { code: refusal } });
        expect(r.events).toHaveLength(0);
      },
    );
  },
);
