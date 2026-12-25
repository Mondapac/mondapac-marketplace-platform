import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import {
  FakeOfferSellUnits,
  FakeUnitOfWork,
  InMemoryFirstPriceReference,
  InMemoryPriceSeries,
  InMemoryRefusalThrottles,
  InMemoryWriteRateCounters,
  RecordingAuditWriter,
  RecordingOutbox,
} from '../../../../../test/support/pricing-fakes';
import { draftingAnswers } from '../../../../../test/support/seller-drafting-fake';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../../test/support/test-config';
import type { AuthorisationCheck } from '../../../../platform/authz';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import { ConfigPricingPolicyProvider } from '../../infrastructure/config-pricing-policy-provider';
import {
  PreviewRegularPrices,
  type RegularPricePreviewLine,
} from './preview-regular-prices.use-case';
import { SetRegularPrice } from './set-regular-price.use-case';

// `pricing.preview-regular-prices` in memory (seller assistant phase 1, PR 4a), on both Market
// fixtures: AU (AUD, T = 1/2 both ways) and the synthetic ZZ (JPY, exponent 0, T = 1/4 upward
// only). Proved: a preview and a real save of the same input on the same state give the same
// outcome (one domain path); a preview stores nothing, audits nothing and emits nothing; other
// sellers' Offers answer the save's one refusal; every line is counted against the preview
// allowance; R4's reference band for a first price. The database side is in
// test/db/pricing-regular-price-preview.db-spec.ts.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const admitAll: AuthorisationCheck = { check: () => Promise.resolve({ allowed: true }) };
const gate = createUseCaseGate(markets, admitAll);
const policies = new ConfigPricingPolicyProvider(markets);

const FIXTURES = {
  AU: { currency: 'AUD', base: 10_000n, max: 500_000n, held: 15_001n, dropped: 4_999n },
  ZZ: { currency: 'JPY', base: 1_000n, max: 2_000_000n, held: 1_251n, dropped: 1n },
} as const;

const STATUS_OF = { accepted: 'accepted', 'pending-review': 'held', unchanged: 'unchanged' };

describe.each(['AU', 'ZZ'] as const)('pricing.preview-regular-prices in market %s', (code) => {
  const fixture = FIXTURES[code];
  const market: MarketContext = testMarketContext(code, 'default');
  const T0 = Temporal.Instant.from('2026-12-08T10:00:00Z');
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());

  function setup() {
    const clock = new FixedClock(T0);
    const ids = new SequenceIdGenerator(clock);
    const unitOfWork = new FakeUnitOfWork();
    const series = new InMemoryPriceSeries();
    const counters = new InMemoryWriteRateCounters();
    const offers = new FakeOfferSellUnits();
    const audit = new RecordingAuditWriter();
    const outbox = new RecordingOutbox();
    const reference = new InMemoryFirstPriceReference(series);
    const common = { unitOfWork, series, counters, offers, policies, clock, ids };
    const preview = new PreviewRegularPrices(gate, { ...common, reference: reference.ports });
    const save = new SetRegularPrice(gate, {
      drafting: draftingAnswers(),
      ...common,
      throttles: new InMemoryRefusalThrottles(),
      audit,
      outbox,
      reference: reference.ports,
    });
    const productId = ids.next<'Product'>();

    /** A seller with one Offer on `variantId` (a new Variant unless given). */
    const seller = (variantId: Id<'Variant'> = ids.next<'Variant'>()) => {
      const sellerId = ids.next<'Seller'>();
      const accountId = ids.next<'Account'>();
      const offerId = ids.next<'Offer'>();
      offers.put(market, offerId, {
        sellerId,
        productId,
        deleted: false,
        priceableVariantIds: [variantId],
        liveVariantIds: [variantId],
      });
      reference.eligible.add(sellerId);
      const context: CallContext = testCallContext(
        market,
        testAuthenticatedActor(market, {
          population: 'seller',
          accountId,
          sessionId: ids.next<'Session'>(),
          sellerId,
        }),
      );
      const line = (amount: bigint) => ({ offerId, variantId, amount: amount.toString() });
      const saved = async (amount: bigint) => {
        const version = series.stored(market, { offerId, variantId })?.version ?? null;
        return save.execute(context, {
          offerId,
          variantId,
          price: { amount: amount.toString(), currency: fixture.currency },
          expectedVersion: version,
        });
      };
      return { sellerId, accountId, offerId, variantId, context, line, saved };
    };
    return {
      clock,
      unitOfWork,
      series,
      counters,
      offers,
      audit,
      outbox,
      reference,
      preview,
      seller,
    };
  }

  const linesOf = async (
    t: ReturnType<typeof setup>,
    context: CallContext,
    lines: unknown,
  ): Promise<readonly RegularPricePreviewLine[]> => {
    const result = await t.preview.execute(context, { lines });
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    return result.value.lines;
  };

  /** The preview of `amount`, then the save of it on the same state: both answers. */
  async function previewThenSave(
    t: ReturnType<typeof setup>,
    s: ReturnType<typeof t.seller>,
    amount: bigint,
  ) {
    const [line] = await linesOf(t, s.context, [s.line(amount)]);
    const saved = await s.saved(amount);
    return {
      preview: line!.outcome === 'refused' ? line!.code : line!.outcome,
      save: saved.ok ? STATUS_OF[saved.value.status] : saved.error.code,
      line: line!,
    };
  }

  it('gives the outcome the save gives, for every kind of answer, on one domain path', async () => {
    const t = setup();
    const s = t.seller();
    // First price (no reference: fewer than three businesses), then a jump within, one beyond
    // (held), the price in force again (cancels the held one), a fall and an amount past the
    // Market's maximum.
    const steps = [
      fixture.base,
      fixture.base + 1n,
      fixture.held * 2n,
      fixture.base + 1n,
      fixture.dropped,
      fixture.max + 1n,
    ];
    const pairs = [];
    for (const amount of steps) {
      t.clock.set(t.clock.now().add({ minutes: 1 }));
      pairs.push(await previewThenSave(t, s, amount));
    }
    for (const pair of pairs) expect(pair.preview).toBe(pair.save);
    expect(pairs.map((p) => p.preview)).toEqual([
      'accepted',
      'accepted',
      'held',
      'unchanged',
      code === 'AU' ? 'held' : 'accepted',
      'pricing.amount-out-of-range',
    ]);
  });

  it('answers the stored version the save must send, and null for a Variant with no series', async () => {
    const t = setup();
    const s = t.seller();
    const [first] = await linesOf(t, s.context, [s.line(fixture.base)]);
    expect(first).toEqual({
      offerId: s.offerId,
      variantId: s.variantId,
      outcome: 'accepted',
      code: null,
      seriesVersion: null,
    });
    const saved = await s.saved(fixture.base);
    const [next] = await linesOf(t, s.context, [s.line(fixture.base + 1n)]);
    expect(saved.ok && next!.seriesVersion).toBe(saved.ok ? saved.value.seriesVersion : -1);
  });

  it('stores no price, writes no audit row and appends no event; reads in a read-only unit', async () => {
    const t = setup();
    const s = t.seller();
    await s.saved(fixture.base);
    // The stored states are frozen and replaced on a save: the same objects mean nothing was stored.
    const before = [...t.series.rows.entries()];
    const audits = t.audit.rows.length;
    const events = t.outbox.events.length;
    t.unitOfWork.units.length = 0;
    const other = t.seller();

    const lines = await linesOf(t, s.context, [
      s.line(fixture.held * 3n),
      { offerId: other.offerId, variantId: other.variantId, amount: fixture.base.toString() },
    ]);

    expect(lines.map((l) => l.outcome)).toEqual(['held', 'refused']);
    expect([...t.series.rows.entries()]).toEqual(before);
    expect(t.audit.rows).toHaveLength(audits);
    expect(t.outbox.events).toHaveLength(events);
    expect(t.reference.checks).toHaveLength(1);
    // Two counter units (account, seller), then one read-only unit for the series.
    expect(t.unitOfWork.units.map((u) => u.options)).toEqual([{}, {}, { readOnly: true }]);
  });

  it("answers another seller's, an unknown and a deleted Offer and an unsold Variant alike", async () => {
    const t = setup();
    const s = t.seller();
    const other = t.seller();
    await other.saved(fixture.base);
    const gone = t.seller();
    t.offers.put(market, gone.offerId, {
      sellerId: s.sellerId,
      productId: 'x' as unknown as Id<'Product'>,
      deleted: true,
      priceableVariantIds: [gone.variantId],
    });
    const unknownOffer = '01990000-0000-7000-8000-00000000dead';

    const lines = await linesOf(t, s.context, [
      { offerId: other.offerId, variantId: other.variantId, amount: '100' },
      { offerId: unknownOffer, variantId: s.variantId, amount: '100' },
      { offerId: gone.offerId, variantId: gone.variantId, amount: '100' },
      { offerId: s.offerId, variantId: other.variantId, amount: '100' },
    ]);

    for (const line of lines) {
      expect(line).toMatchObject({
        outcome: 'refused',
        code: 'pricing.offer-not-found',
        seriesVersion: null,
      });
    }
  });

  it('measures a first price against the Variant reference (R4) as the save does', async () => {
    const t = setup();
    const first = t.seller();
    const variantId = first.variantId;
    for (const [s, price] of [
      [first, fixture.base],
      [t.seller(variantId), fixture.base],
      [t.seller(variantId), fixture.base],
    ] as const) {
      await s.saved(price);
    }
    const newcomer = t.seller(variantId);

    const within = await linesOf(t, newcomer.context, [newcomer.line(fixture.base + 1n)]);
    const outside = await previewThenSave(t, newcomer, fixture.base * 3n);

    expect(within[0]!.outcome).toBe('accepted');
    expect(outside.preview).toBe('held');
    expect(outside.save).toBe('held');
  });

  it('counts every line against the preview allowance, apart from the write allowance', async () => {
    const t = setup();
    const s = t.seller();
    const page = Array.from({ length: 50 }, (_, n) => ({
      offerId: s.offerId,
      variantId: `01990000-0000-7000-8000-${(0xa000 + n).toString(16).padStart(12, '0')}`,
      amount: '100',
    }));
    for (let n = 0; n < 4; n += 1) await linesOf(t, s.context, page);

    const fifth = await t.preview.execute(s.context, { lines: page });

    expect(fifth).toEqual({
      ok: false,
      error: { code: 'request.throttled', retryAfterSeconds: 60 },
    });
    const counts = [...t.counters.rows.entries()].map(([key, row]) => [
      key.split('|')[1],
      row.count,
    ]);
    expect(counts).toEqual(
      expect.arrayContaining([
        ['preview.account.minute', 250],
        ['preview.account.day', 250],
        ['preview.seller.day', 200],
      ]),
    );
    // The save still has its whole allowance.
    expect(counts.some(([kind]) => String(kind).startsWith('write.'))).toBe(false);
    expect((await s.saved(fixture.base)).ok).toBe(true);
  });

  it('counts first-price lines (measured against the reference) in their own tighter kinds', async () => {
    const t = setup();
    const s = t.seller();
    const priced = t.seller();
    await priced.saved(fixture.base);
    // A line on a priced series is not measured: it never touches the reference allowance.
    for (let n = 0; n < 60; n += 1) await linesOf(t, priced.context, [priced.line(fixture.held)]);
    for (let n = 0; n < 50; n += 1) await linesOf(t, s.context, [s.line(fixture.base)]);

    const refused = await t.preview.execute(s.context, { lines: [s.line(fixture.base)] });

    expect(refused).toEqual({
      ok: false,
      error: { code: 'request.throttled', retryAfterSeconds: 60 },
    });
    const kinds = (key: string) =>
      [...t.counters.rows.entries()]
        .filter(([k]) => k.endsWith(`|${key}`))
        .map(([k, row]) => [k.split('|')[1], row.count]);
    expect(kinds(priced.accountId)).toEqual(
      expect.not.arrayContaining([expect.arrayContaining(['preview-reference.account.day'])]),
    );
    expect(kinds(s.accountId)).toEqual(
      expect.arrayContaining([
        ['preview-reference.account.minute', 51],
        ['preview-reference.account.day', 51],
      ]),
    );
    expect(kinds(s.sellerId)).toEqual(
      expect.arrayContaining([['preview-reference.seller.day', 50]]),
    );
  });

  it.each([
    ['not an array', { offerId: 'x' }, [{ path: 'lines', code: 'format' }]],
    ['empty', [], [{ path: 'lines', code: 'size' }]],
    [
      'an unknown key and a bad amount',
      [{ offerId: 'a', variantId: 'b', amount: '01', extra: 1 }],
      [
        { path: 'lines.0.extra', code: 'unknown-field' },
        { path: 'lines.0.offerId', code: 'format' },
        { path: 'lines.0.variantId', code: 'format' },
        { path: 'lines.0.amount', code: 'format' },
      ],
    ],
  ])('refuses a body that is %s, counting nothing', async (_name, lines, fields) => {
    const t = setup();
    const s = t.seller();
    expect(await t.preview.execute(s.context, { lines })).toEqual({
      ok: false,
      error: { code: 'validation.failed', fields },
    });
    expect(t.counters.rows.size).toBe(0);
  });

  it('refuses more than 50 lines and the same Variant twice', async () => {
    const t = setup();
    const s = t.seller();
    const many = Array.from({ length: 51 }, () => s.line(100n));
    expect(await t.preview.execute(s.context, { lines: many })).toMatchObject({
      ok: false,
      error: { fields: [{ path: 'lines', code: 'size' }] },
    });
    expect(
      await t.preview.execute(s.context, { lines: [s.line(100n), s.line(200n)] }),
    ).toMatchObject({ ok: false, error: { fields: [{ path: 'lines.1', code: 'duplicate' }] } });
  });

  it('refuses an acting-as (Login as Seller) session, at the gate or in the use case', async () => {
    const t = setup();
    const s = t.seller();
    const actingAs = {
      ...s.context,
      actor: { ...s.context.actor, actingAs: { accountId: 'staff' } },
    } as unknown as CallContext;
    const answer = await t.preview.execute(actingAs, { lines: [s.line(100n)] });
    expect(answer.ok).toBe(false);
    expect(!answer.ok && answer.error.code).toMatch(
      /^(access\.denied|pricing\.acting-as-refused)$/,
    );
    expect(t.counters.rows.size).toBe(0);
  });
});
