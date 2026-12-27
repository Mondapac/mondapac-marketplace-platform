import { policyOf } from '../../../../test/support/promotions-fakes';
import { money, parseId, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, Id } from '@mondapac/shared-kernel';
import {
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import {
  everyTaxTopicOpen,
  FakeBatchCodeCrypto,
  FakeFlashSales,
  FakePriceHistory,
  FakeWasPriceRules,
  FakeSellerActivity,
  FakeSellerCatalogue,
  FakeProductNames,
  FakeSellerCommission,
  FakeStepUp,
  MemoryBatchCodes,
  MemoryFirstOrder,
  MemoryFreeShipping,
  MemoryOptIns,
  MemoryPromotions,
  MemoryPromotionsSetting,
  MemoryReviewQueue,
  MemoryThresholds,
  phase3Fakes,
} from '../../../../test/support/promotions-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { QuoteRequest } from '../contracts/promotions.facade';
import { summaryOf } from '../domain/redemption';
import { ConfigPromotionsPolicy } from '../infrastructure/config-promotions-policy';
import type { PromotionsDependencies } from './promotions-dependencies';
import { CreateOwnPromotion } from './use-cases/create-own-promotion.use-case';
import { CreatePromotion } from './use-cases/create-promotion.use-case';
import { DescribeOffer } from './use-cases/describe-offer.use-case';
import { DescribeSiteOffers } from './use-cases/describe-site-offers.use-case';
import { EditOwnPromotion } from './use-cases/edit-own-promotion.use-case';
import { EditPromotion } from './use-cases/edit-promotion.use-case';
import { ListPublicOffers } from './use-cases/list-public-offers.use-case';
import { ListSellerCampaigns } from './use-cases/list-seller-campaigns.use-case';
import { ListStoreOffers } from './use-cases/list-store-offers.use-case';
import { PreviewOwnPromotion } from './use-cases/preview-own-promotion.use-case';
import { QuoteDiscounts } from './use-cases/quote-discounts.use-case';
import { RedeemDiscounts } from './use-cases/redeem-discounts.use-case';
import { SetCoFundingOptIn } from './use-cases/set-co-funding-opt-in.use-case';
import { ViewStoreFollowGift } from './use-cases/view-store-follow-gift.use-case';
import { FakeTaxTopics, taxAnsweredIn } from '../../../../test/support/fake-tax-topics';

// Marketing plan PR 2.2: a promotion that runs in given hours and weekdays, from the write to the
// redemption, on both Market fixtures. A seller's is on the seller's own clock and the platform's on
// the Market's (R21); a caller never chooses whose.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const SELLER = id<'Seller'>(0x5e1);
const BUYER = id<'Account'>(0xb1);
const BREAD = id<'Product'>(0x1001);
const EVENING = { weekdays: [1, 2, 3, 4, 5, 6, 7], from: '18:00', until: '21:00' };

describe.each([['AU'], ['ZZ']] as const)('promotions with hours in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const taxAnswered = taxAnsweredIn(market.marketId);
  const policy = new ConfigPromotionsPolicy(markets, new FakeTaxTopics());
  const settings = policy.settings(market)!;
  const { currency, timeZone: marketZone } = settings;
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });

  let now: Temporal.Instant;
  let deps: PromotionsDependencies;
  let activity: FakeSellerActivity;
  let promotions: MemoryPromotions;
  let phase3: ReturnType<typeof phase3Fakes>;
  let audits: AuditEntry[];

  const as = (population: 'admin' | 'seller', accountId: Id<'Account'>) =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId,
        sessionId: id<'Session'>(0x62),
        sellerId: population === 'seller' ? SELLER : null,
      }),
      `hours-${population}-abcdef`,
    );
  const admin = as('admin', id<'Account'>(0xad));
  const seller = as('seller', id<'Account'>(0xa1));
  const system = testCallContext(market, 'system', 'hours-system-abcdef');
  const visitor = testCallContext(market, 'anonymous', 'hours-anonymous-abcdef');
  const make = <U>(type: new (g: typeof gate, d: PromotionsDependencies) => U): U =>
    new type(gate, deps);

  /** Sets the clock to a wall-clock time of a zone. */
  const at = (local: string, zone: string) => {
    now = Temporal.PlainDateTime.from(local).toZonedDateTime(zone).toInstant();
  };

  beforeEach(() => {
    now = Temporal.Instant.from('2026-09-01T00:00:00Z');
    const clock = { now: () => now };
    phase3 = phase3Fakes();
    audits = [];
    promotions = new MemoryPromotions();
    const setting = new MemoryPromotionsSetting();
    setting.row = { status: 'active' } as MemoryPromotionsSetting['row'];
    activity = new FakeSellerActivity();
    activity.since.set(SELLER, now.subtract({ hours: 24 * 400 }));
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      promotions,
      optIns: new MemoryOptIns(),
      reviews: new MemoryReviewQueue(),
      settings: setting,
      firstOrder: new MemoryFirstOrder(),
      thresholds: new MemoryThresholds(),
      freeShipping: new MemoryFreeShipping(),
      policy,
      batchCodes: new MemoryBatchCodes(),
      codeCrypto: new FakeBatchCodeCrypto(),
      flashSales: new FakeFlashSales(),
      sellerActivity: activity,
      priceHistory: new FakePriceHistory(),
      wasPriceRules: new FakeWasPriceRules(),
      sellerCommission: new FakeSellerCommission(),
      generalCommission: { rateBps: () => Promise.resolve(1500) },
      sellerCatalogue: new FakeSellerCatalogue(),
      productNames: new FakeProductNames(),
      ...phase3,
      stepUp: new FakeStepUp(() => now),
      audit: {
        record: (_context: CallContext, entry: AuditEntry) => {
          audits.push(entry);
          return Promise.resolve();
        },
      },
      ids: new SequenceIdGenerator(clock),
      clock,
    };
  });

  const START = '2026-08-01T00:00:00Z';
  const sale = (extra: Record<string, unknown> = {}) => ({
    type: 'SELLER_SALE',
    name: 'Bread in the evening',
    funding: 'SELLER',
    startsAt: START,
    reward: { kind: 'PERCENT', bps: 1000 },
    productIds: [BREAD],
    hours: EVENING,
    ...extra,
  });
  const platform = (extra: Record<string, unknown> = {}) => ({
    type: 'CART_DISCOUNT',
    name: 'Happy hour',
    funding: 'PLATFORM',
    startsAt: START,
    budgetMinor: '100000',
    testMode: !taxAnswered,
    reward: { kind: 'PERCENT', bps: 1000 },
    hours: EVENING,
    ...extra,
  });
  const createOwn = async (input: object) => {
    const made = await make(CreateOwnPromotion).execute(seller, input);
    if (!made.ok) throw new Error(JSON.stringify(made.error));
    return made.value;
  };
  const create = async (input: object) => {
    const made = await make(CreatePromotion).execute(admin, input);
    if (!made.ok) throw new Error(JSON.stringify(made.error));
    return made.value;
  };
  const cart = (extra: Partial<QuoteRequest> = {}): QuoteRequest => ({
    lines: [
      {
        id: 'line',
        sellerId: SELLER,
        productId: BREAD,
        unitPrice: money(1000n, currency),
        quantity: 1,
      },
    ],
    shipping: [],
    code: null,
    isFirstOrder: false,
    customerAccountId: BUYER,
    testMode: true,
    orderCommission: money(1_000_000n, currency),
    ...extra,
  });
  const quoted = async (request = cart()) => {
    const result = await make(QuoteDiscounts).execute(system, request);
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    return result.value;
  };
  const off = async () => (await quoted()).totals.goodsDiscount;

  it("runs a seller's discount on the seller's own clock, not the Market's", async () => {
    activity.zone = 'Australia/Perth';
    expect((await createOwn(sale())).hours).toEqual({
      weekdays: EVENING.weekdays,
      fromMinute: 1080,
      untilMinute: 1260,
      timeZone: 'Australia/Perth',
    });
    at('2026-09-02T18:00', marketZone); // Brisbane and Tokyo are both ahead of Perth.
    expect(await off()).toBe(0n);
    at('2026-09-02T17:59:59', 'Australia/Perth');
    expect(await off()).toBe(0n);
    at('2026-09-02T18:00', 'Australia/Perth');
    expect(await off()).toBe(100n);
    at('2026-09-02T21:00', 'Australia/Perth');
    expect(await off()).toBe(0n);
  });

  it("runs the platform's discount on the Market's clock", async () => {
    activity.zone = 'Australia/Perth';
    expect((await create(platform())).hours?.timeZone).toBe(marketZone);
    at('2026-09-02T17:59:59', marketZone);
    expect(await off()).toBe(0n);
    at('2026-09-02T18:00', marketZone);
    expect(await off()).toBe(100n);
  });

  it('runs on its weekdays only', async () => {
    await createOwn(sale({ hours: { weekdays: [2] } }));
    at('2026-09-07T23:59', marketZone); // Monday
    expect(await off()).toBe(0n);
    at('2026-09-08T00:00', marketZone);
    expect(await off()).toBe(100n);
    at('2026-09-09T00:00', marketZone);
    expect(await off()).toBe(0n);
  });

  it.each([
    ['daylight saving starts', '2026-10-03', '2026-10-04', '2026-10-05'],
    ['daylight saving ends', '2027-04-03', '2027-04-04', '2027-04-05'],
  ])('stays on 18:00 of the seller when %s', async (_change, ...days) => {
    activity.zone = 'Australia/Sydney';
    await createOwn(sale());
    const starts: number[] = [];
    for (const day of days) {
      at(`${day}T17:59:59`, 'Australia/Sydney');
      expect(await off()).toBe(0n);
      at(`${day}T18:00`, 'Australia/Sydney');
      expect(await off()).toBe(100n);
      starts.push(now.epochMilliseconds);
      at(`${day}T21:00`, 'Australia/Sydney');
      expect(await off()).toBe(0n);
    }
    // The clock really changed between the first two evenings.
    expect(starts[1]! - starts[0]!).not.toBe(86_400_000);
    expect(starts[2]! - starts[1]!).toBe(86_400_000);
  });

  it('ends with its end date also inside its hours', async () => {
    const end = Temporal.PlainDateTime.from('2026-09-02T19:00').toZonedDateTime(marketZone);
    await createOwn(sale({ endsAt: end.toInstant().toString() }));
    at('2026-09-02T18:59', marketZone);
    expect(await off()).toBe(100n);
    at('2026-09-02T19:00', marketZone);
    expect(await off()).toBe(0n);
  });

  it('refuses an order that was priced in the hours and is placed after them', async () => {
    await createOwn(sale());
    at('2026-09-02T20:59:59', marketZone);
    const request = cart();
    const expected = summaryOf(await quoted(request));
    const redeem = () =>
      make(RedeemDiscounts).execute(system, {
        orderId: id<'Order'>(0x0de1),
        customerAccountId: BUYER,
        request,
        expected,
      });
    at('2026-09-02T21:00', marketZone);
    expect(await redeem()).toMatchObject({
      ok: false,
      error: { code: 'promotions.quote-changed' },
    });
    expect(phase3.redemptions.discounts).toEqual([]);
    at('2026-09-02T20:59:59', marketZone);
    expect(await redeem()).toEqual({ ok: true, value: { outcome: 'redeemed' } });
  });

  it('says no more about a code outside its hours than about one that does not exist', async () => {
    await createOwn(sale({ type: 'CART_CODE', code: 'EVENING10', productIds: [] }));
    const refusal = async (typed: string) =>
      (await quoted(cart({ code: typed, testMode: false }))).codeRefusal;
    at('2026-09-02T12:00', marketZone);
    expect(await refusal('EVENING10')).toEqual(await refusal('NOSUCHCODE'));
    at('2026-09-02T18:00', marketZone);
    expect((await quoted(cart({ code: 'EVENING10', testMode: false }))).code).toBe('APPLIED');
  });

  it('tells pages about it only while it runs', async () => {
    // Real platform money needs the tax ruling, which neither fixture may have: a seller's own here.
    await createOwn(sale());
    await createOwn(sale({ type: 'STORE_FOLLOWER', name: 'Followers', productIds: [] }));
    const stores = async () => {
      const answer = await make(ListStoreOffers).execute(visitor, {});
      return answer.ok ? answer.value.length : answer.error;
    };
    const gifts = async () => {
      const answer = await make(ViewStoreFollowGift).execute(visitor, { sellerId: SELLER });
      return answer.ok ? answer.value.gifts.length : answer.error;
    };
    at('2026-09-02T12:00', marketZone);
    expect([await stores(), await gifts()]).toEqual([0, 0]);
    at('2026-09-02T18:00', marketZone);
    expect([await stores(), await gifts()]).toEqual([1, 1]);
  });

  it('holds a page that follows a platform offer until its hours, and says why', async () => {
    deps = { ...deps, policy: policyOf(() => settings, everyTaxTopicOpen) };
    const { id: promotionId } = await create(platform({ testMode: false }));
    const ref = { kind: 'promotion', id: promotionId } as const;
    const seen = async () => {
      const one = await make(DescribeOffer).execute(visitor, ref);
      const many = await make(DescribeSiteOffers).execute(visitor, { refs: [ref] });
      const listed = await make(ListPublicOffers).execute(visitor, {});
      if (!one.ok || !many.ok || !listed.ok) throw new Error('unreadable');
      const standing = many.value.get(promotionId);
      return [one.value?.live, standing?.standing, standing?.heldBy, listed.value.length];
    };
    at('2026-09-02T12:00', marketZone);
    expect(await seen()).toEqual([false, 'held', 'outside-hours', 0]);
    at('2026-09-02T18:00', marketZone);
    expect(await seen()).toEqual([true, 'open', null, 1]);
  });

  it('prices the sample sale of the form at any time of the day', async () => {
    at('2026-09-02T12:00', marketZone);
    const result = await make(PreviewOwnPromotion).execute(seller, {
      promotion: sale(),
      lines: [{ unitPriceMinor: '1000', quantity: 1 }],
    });
    expect(result.ok && result.value.discount).toBe(100n);
  });

  describe('the write', () => {
    const issues = async (hours: unknown, extra: Record<string, unknown> = {}) => {
      const made = await make(CreateOwnPromotion).execute(seller, sale({ hours, ...extra }));
      if (made.ok) return [];
      return made.error.code === 'validation.failed' ? made.error.fields : made.error.code;
    };

    it.each([
      ['no weekday', { weekdays: [] }, 'hours.weekdays', 'required'],
      ['no weekdays at all', { from: '18:00', until: '21:00' }, 'hours.weekdays', 'required'],
      ['an unknown weekday', { weekdays: [0] }, 'hours.weekdays', 'value'],
      ['a weekday twice', { weekdays: [1, 1] }, 'hours.weekdays', 'value'],
      ['only a start', { weekdays: [1], from: '18:00' }, 'hours.until', 'required'],
      ['only an end', { weekdays: [1], until: '18:00' }, 'hours.from', 'required'],
      ['a wrong time', { weekdays: [1], from: '18', until: '21:00' }, 'hours.from', 'value'],
      [
        'the same time',
        { weekdays: [1], from: '09:00', until: '09:00' },
        'hours.until',
        'same-time',
      ],
      ['every day, all day', { weekdays: EVENING.weekdays }, 'hours', 'always'],
      ['a zone', { ...EVENING, timeZone: 'Asia/Tokyo' }, 'hours.timeZone', 'not-allowed'],
      ['no object', 'evening', 'hours', 'type'],
    ])('refuses %s', async (_name, hours, path, issue) => {
      expect(await issues(hours)).toEqual([{ path, code: issue }]);
    });

    it('reads midnight as the end of the day', async () => {
      const { hours } = await createOwn(
        sale({ hours: { weekdays: [5, 1], from: '18:00', until: '00:00' } }),
      );
      expect(hours).toMatchObject({ weekdays: [1, 5], fromMinute: 1080, untilMinute: 1440 });
    });

    it('refuses hours on a flash sale, which counts down to its end', async () => {
      const fields = await issues(EVENING, {
        type: 'FLASH_SALE',
        endsAt: '2026-12-01T00:00:00Z',
        flash: { unitLimit: 5, timeZone: marketZone },
      });
      expect(fields).toEqual([{ path: 'hours', code: 'not-allowed' }]);
    });

    it('saves nothing on a guess when the zone of the seller cannot be read', async () => {
      activity.zoneUnreadable = true;
      expect(await issues(EVENING)).toBe('promotions.unavailable');
      expect(promotions.records.size).toBe(0);
      // Without hours nobody's clock matters.
      expect(await issues(undefined)).toEqual([]);
    });

    it('takes the zone of the day of the edit, audits the hours, and removes them', async () => {
      activity.zone = 'Australia/Perth';
      const made = await createOwn(sale());
      const edit = (hours: unknown) =>
        make(EditOwnPromotion).execute(seller, { ...sale({ hours }), promotionId: made.id });
      activity.zone = 'Australia/Sydney';
      await edit(EVENING);
      expect(promotions.records.get(made.id)?.hours?.timeZone).toBe('Australia/Sydney');
      expect((await edit(undefined)).ok).toBe(true);
      expect(promotions.records.get(made.id)?.hours).toBeNull();
      expect(audits.at(-1)).toMatchObject({
        before: { hoursWeekdays: EVENING.weekdays, hoursFromMinute: 1080, hoursUntilMinute: 1260 },
        after: { hoursWeekdays: [], hoursFromMinute: null, hoursUntilMinute: null },
      });
    });

    it('shows a seller the hours of a campaign, and asks it to join again when they change', async () => {
      const campaign = platform({
        type: 'CO_FUNDED_CAMPAIGN',
        funding: 'CO_FUNDED',
        platformSplitBps: 5000,
      });
      const made = await create(campaign);
      const joined = async () => {
        const answer = await make(ListSellerCampaigns).execute(seller, {});
        if (!answer.ok) throw new Error(JSON.stringify(answer.error));
        return answer.value.map((one) => [one.optedIn, one.hours?.timeZone]);
      };
      await make(SetCoFundingOptIn).execute(seller, {
        promotionId: made.id,
        optIn: true,
        expectedUpdatedAt: made.updatedAt.toString(),
      });
      expect(await joined()).toEqual([[true, marketZone]]);
      const edited = await make(EditPromotion).execute(admin, {
        ...campaign,
        hours: { ...EVENING, until: '20:00' },
        promotionId: made.id,
      });
      expect(edited.ok).toBe(true);
      expect(await joined()).toEqual([[false, marketZone]]);
    });
  });
});
