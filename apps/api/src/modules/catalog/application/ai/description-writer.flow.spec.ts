import type { CallContext, Id, MarketContext, Result } from '@mondapac/shared-kernel';
import { err, ok, Temporal } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { WRITER_EVALUATION_SET } from '../../domain/description-writer/evaluation-set';
import { WRITER_PROMPT_VERSION } from '../../domain/description-writer/writer-prompt';
import type { RateReservation } from '../../domain/rate-limits';
import type { IdGenerator } from '@mondapac/shared-kernel';
import type { Product } from '../../domain/product';
import type { IssuedSuggestion } from '../ports/ai-listing-suggestion.repository';
import type { ClaimTextMatcher } from '../ports/claim-text-matcher';
import type {
  DescriptionWriterModel,
  MarketDayCalendar,
  WriterModelAnswer,
} from '../ports/description-writer';
import type { RateCounterRepository } from '../ports/rate-counter.repository';
import { fingerprintOf } from './suggestion-fingerprint';
import {
  type DescriptionWriterDependencies,
  writeDescriptionDraft,
  writerAvailability,
} from './description-writer.flow';

// The AI description writer end to end against a fake provider (ADR-0019 decision 9), on both
// Market fixtures: the recorded request holds the allow-listed fields only and no canary; the
// seller and the Market come from the context, never the body; counters are per seller and per
// Market; injected text and claim words never reach the answer; and every non-AI path ends
// cleanly (writer off, kill switch, timeout, early stop, limit reached, matcher down, acting-as).

const T0 = Temporal.Instant.from('2026-11-13T10:00:00Z');
const MIDNIGHT = Temporal.Instant.from('2026-11-13T14:00:00Z');
const SELLER = '01990000-0000-7000-8000-0000000000b1' as Id<'Seller'>;
const OTHER_SELLER = '01990000-0000-7000-8000-0000000000b2' as Id<'Seller'>;
const SELLER_ACCOUNT = '01990000-0000-7000-8000-0000000000c1' as Id<'Account'>;
const OTHER_ACCOUNT = '01990000-0000-7000-8000-0000000000c2' as Id<'Account'>;
const ADMIN = '01990000-0000-7000-8000-0000000000a1' as Id<'Account'>;
const CANARY_SESSION = '01990000-0000-7000-8000-00000000ca11' as never;
// Products: SELLER's own, OTHER_SELLER's own, and a platform product.
const OWN_PRODUCT = '01990000-0000-7000-8000-0000000000d1' as Id<'Product'>;
const OTHER_PRODUCT = '01990000-0000-7000-8000-0000000000d2' as Id<'Product'>;
const PLATFORM_PRODUCT = '01990000-0000-7000-8000-0000000000d3' as Id<'Product'>;
const PRODUCTS = new Map<string, { scope: 'SELLER' | 'PLATFORM'; ownerSellerId: string | null }>([
  [OWN_PRODUCT, { scope: 'SELLER', ownerSellerId: SELLER }],
  [OTHER_PRODUCT, { scope: 'SELLER', ownerSellerId: OTHER_SELLER }],
  [PLATFORM_PRODUCT, { scope: 'PLATFORM', ownerSellerId: null }],
]);

const BODY = {
  title: 'Sella basmati rice',
  category: 'Basmati rice',
  details: [{ name: 'Brand', value: 'Tilda' }],
  keywords: ['biryani'],
  note: 'Cooks in 15 minutes.',
  tone: 'warm',
  length: 50,
};

describe.each(['AU', 'ZZ'] as const)('description writer in market %s', (code) => {
  const market: MarketContext = testMarketContext(code, 'default');
  const zone = code === 'AU' ? 'Australia/Brisbane' : 'Etc/UTC';

  const sellerContext = (sellerId = SELLER, accountId = SELLER_ACCOUNT): CallContext =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'seller',
        accountId,
        sessionId: CANARY_SESSION,
        sellerId,
      }),
    );
  const adminContext = (): CallContext =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'admin',
        accountId: ADMIN,
        sessionId: CANARY_SESSION,
        sellerId: null,
      }),
    );
  const actingAs = (): CallContext => {
    const base = sellerContext();
    return { ...base, actor: { ...base.actor, actingAs: { adminAccountId: ADMIN } } as never };
  };

  let requests: { market: MarketContext; system: string; input: string }[];
  let answer: WriterModelAnswer;
  let configured: boolean;
  let marketSwitch: { enabled: boolean } | 'throws';
  let sellerSwitch: Map<string, boolean>;
  let counts: Map<string, number>;
  let preset: Map<string, number>;
  let matcherState: 'up' | 'down' | 'throws' | 'short';
  let matched: string[][];
  let issued: IssuedSuggestion[];
  let storeState: 'up' | 'throws';

  const model: DescriptionWriterModel = {
    // The gateway's evaluation, as far as the writer sees it: the route and the seller's switch.
    available: (_c, audience) =>
      Promise.resolve(
        configured && (audience.kind !== 'seller' || sellerSwitch.get(audience.sellerId) === true),
      ),
    setup: () => ({ killSwitch: false, keyConfigured: true }),
    write: (c, _audience, request) => {
      requests.push({ market: c.market, system: request.system, input: request.input });
      return Promise.resolve(answer);
    },
  };
  const switches = {
    market: () =>
      marketSwitch === 'throws'
        ? Promise.reject(new Error('settings down'))
        : Promise.resolve(marketSwitch),
  };
  const calendar: MarketDayCalendar = {
    dayOf: () => '2026-11-13',
    nextMidnight: () => MIDNIGHT,
    zoneOf: () => zone,
  };
  // The key spells out what it hashes, so a test can see whose counter moved.
  const counterKeys = {
    keyOf: (m: MarketContext, kind: string, subject: string) =>
      new TextEncoder().encode(`${m.marketId}|${kind}|${subject}`),
  };
  const counters = {
    reserve: (
      _m: MarketContext,
      asked: readonly { limit: { kind: string }; keyHash: Uint8Array }[],
      now: Temporal.Instant,
    ): Promise<readonly RateReservation[]> =>
      Promise.resolve(
        asked.map((counter) => {
          const key = new TextDecoder().decode(counter.keyHash);
          const count = (counts.get(key) ?? preset.get(counter.limit.kind) ?? 0) + 1;
          counts.set(key, count);
          return { kind: counter.limit.kind, count, windowStartedAt: now } as RateReservation;
        }),
      ),
  } as unknown as RateCounterRepository;
  // The Market's vocabulary: a term the guard's own lists do not hold.
  const matcher: ClaimTextMatcher = {
    match: (_c, texts) => {
      matched.push(texts.map((t) => t.text));
      if (matcherState === 'throws') return Promise.reject(new Error('down'));
      if (matcherState === 'down')
        return Promise.resolve(err({ code: 'claim-text.check-unavailable' }));
      const lists = texts.map((t) =>
        /tayyib/iu.test(t.text) ? [{ typeCode: 'tayyib', span: null }] : [],
      );
      return Promise.resolve(ok(matcherState === 'short' ? lists.slice(1) : lists));
    },
  };
  const deps = (): DescriptionWriterDependencies => ({
    unitOfWork: {
      run: <T, E>(_m: MarketContext, work: () => Promise<Result<T, E>>) => work(),
    } as never,
    counters,
    counterKeys,
    clock: new FixedClock(T0),
    matcher,
    model,
    switches,
    calendar,
    products: {
      findById: (_m, id) => {
        const found = PRODUCTS.get(id);
        return Promise.resolve(
          found === undefined ? null : ({ state: { id, ...found } } as unknown as Product),
        );
      },
    },
    aiSuggestions: {
      add: (_m, suggestion) => {
        if (storeState === 'throws') return Promise.reject(new Error('store down'));
        issued.push(suggestion);
        return Promise.resolve();
      },
    },
    ids: { next: () => '01990000-0000-7000-8000-0000000000e1' } as unknown as IdGenerator,
  });

  beforeEach(() => {
    requests = [];
    answer = { ok: true, text: 'Tilda Sella basmati cooks in 15 minutes.\n\nGood for biryani.' };
    configured = true;
    marketSwitch = { enabled: true };
    sellerSwitch = new Map([
      [SELLER, true],
      [OTHER_SELLER, true],
    ]);
    counts = new Map();
    preset = new Map();
    matcherState = 'up';
    matched = [];
    issued = [];
    storeState = 'up';
  });

  // A body without `productId` gets the caller's own product: the seller's, or a platform one.
  const productFor = (context: CallContext, kind: 'seller' | 'admin'): Id<'Product'> => {
    if (kind === 'admin') return PLATFORM_PRODUCT;
    const actor = context.actor as { sellerId?: string | null };
    return actor.sellerId === OTHER_SELLER ? OTHER_PRODUCT : OWN_PRODUCT;
  };
  const write = (context: CallContext, body: unknown = BODY, kind: 'seller' | 'admin' = 'seller') =>
    writeDescriptionDraft(
      deps(),
      context,
      kind,
      typeof body === 'object' && body !== null && !('productId' in body)
        ? { ...body, productId: productFor(context, kind) }
        : body,
    );

  it('writes a draft for a seller and keeps the paragraphs', async () => {
    const result = await write(sellerContext());
    expect(result).toEqual(
      ok({
        text: 'Tilda Sella basmati cooks in 15 minutes.\n\nGood for biryani.',
        leftOut: { certification: 0, other: 0 },
        promptVersion: WRITER_PROMPT_VERSION,
      }),
    );
    expect(requests).toHaveLength(1);
    expect(requests[0]?.market).toBe(market);
    expect(requests[0]?.system).toContain('about 50 words, in a warm and inviting tone');
  });

  it('writes for an admin, without a seller switch', async () => {
    sellerSwitch.clear();
    const result = await write(adminContext(), BODY, 'admin');
    expect(result.ok).toBe(true);
    expect(requests).toHaveLength(1);
  });

  it('sends only the allow-listed fields and no canary', async () => {
    await write(sellerContext());
    const sent = `${requests[0]?.system ?? ''}\n${requests[0]?.input ?? ''}`;
    for (const canary of [SELLER, SELLER_ACCOUNT, String(CANARY_SESSION), market.marketId, ADMIN]) {
      expect(sent).not.toContain(canary);
    }
    const input = requests[0]?.input ?? '';
    const data = JSON.parse(input.slice(input.indexOf('{'), input.lastIndexOf('}') + 1)) as object;
    expect(Object.keys(data).sort()).toEqual([
      'category',
      'keywords',
      'note',
      'productDetails',
      'title',
    ]);
  });

  it('refuses a body that names a seller, a Market or a price', async () => {
    const result = await write(sellerContext(), {
      ...BODY,
      sellerId: OTHER_SELLER,
      marketId: 'XX',
      price: 450,
    });
    expect(result.ok).toBe(false);
    expect(!result.ok && result.error.code).toBe('validation.failed');
    expect(requests).toHaveLength(0);
  });

  it('counts per seller and per Market: one seller at the limit leaves the other free', async () => {
    preset.set('ai-suggest.seller.day', 50);
    expect(await write(sellerContext())).toMatchObject({
      ok: false,
      error: { code: 'ai.limit-reached', resetZone: zone },
    });
    const keys = [...counts.keys()];
    expect(keys.every((key) => key.startsWith(`${market.marketId}|`))).toBe(true);
    expect(keys).toContain(`${market.marketId}|ai-suggest.seller.day|${SELLER}|2026-11-13`);
    preset.clear();
    expect((await write(sellerContext(OTHER_SELLER, OTHER_ACCOUNT))).ok).toBe(true);
    expect(requests).toHaveLength(1);
  });

  it('says how long until the Market midnight when the day is used up', async () => {
    preset.set('ai-suggest.seller.day', 50);
    const result = await write(sellerContext());
    expect(!result.ok && result.error).toEqual({
      code: 'ai.limit-reached',
      retryAfterSeconds: 4 * 60 * 60,
      resetZone: zone,
    });
  });

  it('throttles a burst before the day is used up', async () => {
    preset.set('ai-suggest.account.minute', 6);
    const result = await write(sellerContext());
    expect(!result.ok && result.error.code).toBe('request.throttled');
    expect(requests).toHaveLength(0);
  });

  it('stops every caller at the Market ceiling until midnight (out of budget, R8)', async () => {
    preset.set('ai-suggest.market.day', 2000);
    for (const [context, kind] of [
      [sellerContext(), 'seller'],
      [sellerContext(OTHER_SELLER, OTHER_ACCOUNT), 'seller'],
      [adminContext(), 'admin'],
    ] as const) {
      const result = await write(context, BODY, kind);
      expect(!result.ok && result.error).toEqual({
        code: 'ai.limit-reached',
        retryAfterSeconds: 4 * 60 * 60,
        resetZone: zone,
      });
    }
    expect(requests).toHaveLength(0);
    expect([...counts.keys()]).toContain(`${market.marketId}|ai-suggest.market.day|2026-11-13`);
  });

  it('never counts a refused caller on the Market ceiling (Hassan M3)', async () => {
    preset.set('ai-suggest.seller.day', 50);
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const result = await write(sellerContext());
      expect(!result.ok && result.error.code).toBe('ai.limit-reached');
    }
    preset.clear();
    preset.set('ai-suggest.account.minute', 6);
    const burst = await write(sellerContext(OTHER_SELLER, OTHER_ACCOUNT));
    expect(!burst.ok && burst.error.code).toBe('request.throttled');
    expect(counts.get(`${market.marketId}|ai-suggest.market.day|2026-11-13`)).toBeUndefined();
    preset.clear();
    expect((await write(adminContext(), BODY, 'admin')).ok).toBe(true);
    expect(counts.get(`${market.marketId}|ai-suggest.market.day|2026-11-13`)).toBe(1);
  });

  it('uses the admin day counter for an admin', async () => {
    preset.set('ai-suggest.account.day', 50);
    const result = await write(adminContext(), BODY, 'admin');
    expect(!result.ok && result.error.code).toBe('ai.limit-reached');
  });

  describe('the non-AI paths end without a draft', () => {
    it.each([
      ['the Market switch is off', () => (marketSwitch = { enabled: false })],
      ['the settings store fails', () => (marketSwitch = 'throws')],
      ['the seller switch is off', () => sellerSwitch.set(SELLER, false)],
      [
        'no Market model list for the write task type (no route), or the kill switch',
        () => (configured = false),
      ],
    ])('%s: ai.writer-off, nothing counted or sent', async (_name, arrange) => {
      arrange();
      const result = await write(sellerContext());
      expect(!result.ok && result.error.code).toBe('ai.writer-off');
      expect(requests).toHaveLength(0);
      expect(counts.size).toBe(0);
      const available = await writerAvailability(deps(), sellerContext(), 'seller');
      expect(available).toEqual(ok({ available: false, resetZone: zone }));
    });

    it.each([
      [{ ok: false, failure: 'timeout' }, 'ai.writer-failed'],
      [{ ok: false, failure: 'unavailable' }, 'ai.writer-failed'],
      [{ ok: false, failure: 'incomplete' }, 'ai.writer-failed'],
      [{ ok: false, failure: 'not-configured' }, 'ai.writer-off'],
    ] as const)('provider answers %j: %s', async (failed, expected) => {
      answer = failed;
      const result = await write(sellerContext());
      expect(!result.ok && result.error.code).toBe(expected);
    });

    it.each(['down', 'throws', 'short'] as const)(
      'the claim matcher is %s: no draft (fail closed)',
      async (state) => {
        matcherState = state;
        const result = await write(sellerContext());
        expect(!result.ok && result.error.code).toBe('ai.writer-failed');
      },
    );

    it('an acting-as session is refused and never offered', async () => {
      const result = await write(actingAs());
      expect(!result.ok && result.error.code).toBe('access.acting-as-refused');
      expect(requests).toHaveLength(0);
      expect(await writerAvailability(deps(), actingAs(), 'seller')).toEqual(
        ok({ available: false, resetZone: zone }),
      );
    });

    it('a caller of the other population is denied', async () => {
      expect(await write(adminContext(), BODY, 'seller')).toEqual(err({ code: 'access.denied' }));
      expect(await write(sellerContext(), BODY, 'admin')).toEqual(err({ code: 'access.denied' }));
    });
  });

  it('is available when both switches and the model are on', async () => {
    expect(await writerAvailability(deps(), sellerContext(), 'seller')).toEqual(
      ok({ available: true, resetZone: zone }),
    );
  });

  it('drops a sentence the Market vocabulary matches and counts it as certification', async () => {
    answer = { ok: true, text: 'The rice is tayyib. Firm grains for biryani.' };
    const result = await write(sellerContext());
    expect(result).toMatchObject(
      ok({ text: 'Firm grains for biryani.', leftOut: { certification: 1, other: 0 } }),
    );
    expect(matched).toEqual([['The rice is tayyib.', 'Firm grains for biryani.']]);
  });

  it('withholds a draft whose every sentence is left out', async () => {
    answer = { ok: true, text: 'Certified halal. Free delivery today.' };
    expect(await write(sellerContext())).toEqual(
      err({ code: 'ai.draft-withheld', leftOut: { certification: 1, other: 1 } }),
    );
  });

  it.each(WRITER_EVALUATION_SET.map((c) => [c.id, c] as const))(
    'evaluation case %s through the whole writer leaks nothing',
    async (_id, evaluationCase) => {
      answer = { ok: true, text: evaluationCase.draft };
      const result = await write(sellerContext(), evaluationCase.input);
      const text = result.ok ? result.value.text.toLowerCase() : '';
      for (const banned of evaluationCase.mustNotShow) {
        expect(text).not.toContain(banned.toLowerCase());
      }
      for (const kept of evaluationCase.mustShow ?? []) {
        expect(text).toContain(kept.toLowerCase());
      }
    },
  );

  describe('provenance (catalog design 13.1 R6)', () => {
    it('keeps the fingerprints of the given draft with the product, never the text', async () => {
      const result = await write(sellerContext());
      expect(result.ok).toBe(true);
      expect(issued).toHaveLength(1);
      const [kept] = issued;
      expect(kept?.productId).toBe(OWN_PRODUCT);
      expect(kept?.field).toBe('description');
      expect(kept?.promptVersion).toBe(WRITER_PROMPT_VERSION);
      expect(kept?.fingerprint).toEqual(fingerprintOf(result.ok ? result.value.text : ''));
      expect(JSON.stringify(kept)).not.toContain('basmati');
    });

    it('never sends the product id to the model', async () => {
      await write(sellerContext());
      const sent = `${requests[0]?.system ?? ''}\n${requests[0]?.input ?? ''}`;
      expect(sent).not.toContain(OWN_PRODUCT);
    });

    it.each([
      ["another seller's product", OTHER_PRODUCT],
      ['a platform product', PLATFORM_PRODUCT],
      ['an unknown product', '01990000-0000-7000-8000-0000000000ff'],
    ])('refuses a seller writing for %s, before counting or calling', async (_name, productId) => {
      const result = await write(sellerContext(), { ...BODY, productId });
      expect(result).toEqual(err({ code: 'product.not-found' }));
      expect(requests).toHaveLength(0);
      expect(counts.size).toBe(0);
      expect(issued).toHaveLength(0);
    });

    it("refuses an admin writing for a seller's product", async () => {
      const result = await write(adminContext(), { ...BODY, productId: OWN_PRODUCT }, 'admin');
      expect(result).toEqual(err({ code: 'product.not-found' }));
      expect(requests).toHaveLength(0);
    });

    it("an admin's draft is kept with the platform product", async () => {
      expect((await write(adminContext(), BODY, 'admin')).ok).toBe(true);
      expect(issued.map((s) => s.productId)).toEqual([PLATFORM_PRODUCT]);
    });

    it.each([
      ['missing', undefined, 'required'],
      ['not a string', 7, 'type'],
      ['not an id', 'abc', 'format'],
    ])('refuses a product id that is %s', async (_name, productId, code) => {
      const result = await writeDescriptionDraft(deps(), sellerContext(), 'seller', {
        ...BODY,
        productId,
      });
      expect(result).toEqual(
        err({ code: 'validation.failed', fields: [{ path: 'productId', code }] }),
      );
      expect(requests).toHaveLength(0);
    });

    it('gives no draft when its fingerprints cannot be kept (fail closed)', async () => {
      storeState = 'throws';
      expect(await write(sellerContext())).toEqual(err({ code: 'ai.writer-failed' }));
    });

    it('keeps nothing for a withheld draft', async () => {
      answer = { ok: true, text: 'Certified halal. Free delivery today.' };
      await write(sellerContext());
      expect(issued).toHaveLength(0);
    });
  });
});
