import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import {
  MemoryRateVersions,
  startedVersion,
} from '../../../../test/support/tax-rate-versions-fake';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { SellerRegistration, TaxSupplier } from '../contracts/tax.facade';
import type { CommissionTaxMethod } from '../domain/commission-tax';
import type { OwnPeriod } from '../domain/own-registration';
import { ConfigTaxPolicy } from '../infrastructure/config-tax-policy';
import type { SellerRegistrations } from './ports/seller-registrations';
import type { TaxDependencies } from './tax-dependencies';
import { CalculateTax } from './use-cases/calculate-tax.use-case';
import { CategoryRates } from './use-cases/category-rates.use-case';
import { IncludedTaxPreview } from './use-cases/included-tax-preview.use-case';
import { ReadCommissionTaxTerms } from './use-cases/read-commission-tax-terms.use-case';

// The tax of order lines, the rates per category and the tax a cart shows, on both Market fixtures
// (AU: prices with GST; ZZ: prices without tax, three categories): under the built-in rates and under
// the rate version in force. Preparing and scheduling versions has its own spec (rate-version-flow).

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-10-16T10:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const ADMIN = id<'Account'>(0xad);
const VERSION = id<'TaxStrategy'>(0xd1);

/** Mondapac's own period in force; null: unknown. */
class MemoryOwnRegistration {
  period: OwnPeriod | null = null;
  down = false;
  readonly asked: Temporal.Instant[] = [];
  inForceAt(_market: MarketContext, instant: Temporal.Instant): Promise<OwnPeriod | null> {
    this.asked.push(instant);
    return this.down ? Promise.reject(new Error('down')) : Promise.resolve(this.period);
  }
}

/** `sellers` as tax sees it: a seller without an entry has no period; null = the read failed. */
class MemoryRegistrations implements SellerRegistrations {
  readonly rows = new Map<Id<'Seller'>, SellerRegistration>();
  down = false;
  readonly calls: { ids: readonly Id<'Seller'>[]; instant: Temporal.Instant; inUnit: boolean }[] =
    [];
  constructor(private readonly inUnit: () => boolean) {}
  at(_c: CallContext, ids: readonly Id<'Seller'>[], instant: Temporal.Instant) {
    this.calls.push({ ids, instant, inUnit: this.inUnit() });
    if (this.down) return Promise.resolve(null);
    return Promise.resolve(
      new Map(ids.map((s) => [s, this.rows.get(s) ?? { registered: null, periodId: null }])),
    );
  }
}

const SELLER = id<'Seller'>(0x51);
const OTHER_SELLER = id<'Seller'>(0x52);
const YES: SellerRegistration = { registered: true, periodId: id<'TaxRegistrationPeriod'>(0xe1) };
const NO: SellerRegistration = { registered: false, periodId: id<'TaxRegistrationPeriod'>(0xe2) };

describe.each([['AU'], ['ZZ']] as const)('the tax of lines in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const config = markets.get(market.marketId);
  const builtIn = config.tax!.defaultRateBps;
  /** The rates the Market file must hold, written out: a change of a rate is a change here. */
  const builtInRates: Readonly<Record<string, number>> = {
    AU: { taxable: 1000, gst_free: 0 },
    ZZ: { zz_standard: 1500, zz_reduced: 500, zz_zero: 0 },
  }[code];
  const inclusive = config.pricesIncludeTax;
  const categories = config.catalog!.taxCategories.map((category) => category.code);
  const [standard, , free] = [categories[0]!, categories[1]!, categories[categories.length - 1]!];
  const clock = new FixedClock(T0);
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const actor = (population: 'admin' | 'seller' | 'customer') =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId: population === 'admin' ? ADMIN : id<'Account'>(0xa1),
        sessionId: id<'Session'>(0x61),
        sellerId: population === 'seller' ? id<'Seller'>(0x51) : null,
      }),
      `tax-${population}-abcd`,
    );
  const admin = actor('admin');
  const seller = actor('seller');
  const customer = actor('customer');

  let versions: MemoryRateVersions;
  let deps: TaxDependencies;
  let registrations: MemoryRegistrations;
  let own: MemoryOwnRegistration;
  /** The topics the tax adviser answered, and the rule of the tax on the commission. */
  let confirmed: Set<string>;
  let answersDown: boolean;
  let method: CommissionTaxMethod | 'down';

  beforeEach(() => {
    versions = new MemoryRateVersions();
    let inUnit = false;
    const unitOfWork = new FakeUnitOfWork();
    const run = unitOfWork.run.bind(unitOfWork);
    unitOfWork.run = async (market, work, options) => {
      inUnit = true;
      try {
        return await run(market, work, options);
      } finally {
        inUnit = false;
      }
    };
    registrations = new MemoryRegistrations(() => inUnit);
    own = new MemoryOwnRegistration();
    confirmed = new Set();
    answersDown = false;
    method = 'on-top';
    deps = {
      unitOfWork,
      registrations,
      ownRegistrations: own,
      versions,
      policy: new ConfigTaxPolicy(markets),
      clock,
      answers: {
        confirmed: (_market: MarketContext, topics: readonly string[]) =>
          answersDown
            ? Promise.reject(new Error('down'))
            : Promise.resolve(new Set(topics.filter((topic) => confirmed.has(topic)))),
      },
      commissionTaxRule: {
        inForce: () =>
          method === 'down' ? Promise.reject(new Error('down')) : Promise.resolve(method),
      },
      // Nothing here writes: a use case that tried would fail on the missing ports.
    } as unknown as TaxDependencies;
  });

  const line = (
    amount: bigint,
    categoryCode: string | null = null,
    supplier: TaxSupplier = { kind: 'seller', sellerId: SELLER },
  ) => ({ amount, taxInclusive: inclusive, categoryCode, supplier });
  const calculate = (lines: unknown, context: CallContext = customer) =>
    new CalculateTax(gate, deps).execute(context, { lines });

  /** Puts a version in force that started an hour ago: one rate for all, unless a category is named. */
  const inForce = (all: number, categoryRatesBps: Readonly<Record<string, number>> = {}) =>
    versions.put(
      startedVersion(VERSION, T0.subtract({ hours: 1 }), {
        categoryRatesBps: {
          ...Object.fromEntries(categories.map((category) => [category, all])),
          ...categoryRatesBps,
        },
        deliveryRateBps: all,
        commissionRateBps: all,
        defaultRateBps: all,
      }),
    );

  it('uses the built-in rate of each category until a version starts', async () => {
    // Every category at its own rate, and a line in none at the default one.
    const answer = await calculate([
      ...categories.map((category) => line(1100n, category)),
      line(1100n),
    ]);
    expect(answer.ok && answer.value.strategyId).toBeNull();
    expect(answer.ok && answer.value.lines.map((l) => l.rateBps)).toEqual([
      ...Object.values(builtInRates),
      builtIn,
    ]);
  });

  it('takes no tax from a tax-free product under the built-in rates', async () => {
    const answer = await calculate([line(2400n, free)]);
    expect(answer.ok && answer.value.lines).toEqual([
      { rateBps: 0, tax: 0n, net: 2400n, gross: 2400n },
    ]);
  });

  it('lists no category for a Market without a catalog section, and still has its tax settings', () => {
    const noCatalog = {
      get: () => ({
        tax: { defaultRateBps: builtIn, categoryRatesBps: {} },
        timezone: config.timezone,
        defaultCurrency: config.defaultCurrency,
        pricesIncludeTax: inclusive,
      }),
    } as unknown as MarketRegistry;
    expect(new ConfigTaxPolicy(noCatalog).settings(market)).toEqual({
      builtIn: {
        categoryRatesBps: {},
        deliveryRateBps: builtIn,
        commissionRateBps: builtIn,
        defaultRateBps: builtIn,
      },
      categoryCodes: [],
      categories: [],
      timeZone: config.timezone,
      currency: config.defaultCurrency,
      pricesIncludeTax: inclusive,
    });
  });

  it('takes each supply at its own rate of the version in force, and names the version', async () => {
    versions.put(
      startedVersion(VERSION, T0, {
        categoryRatesBps: Object.fromEntries(categories.map((category, i) => [category, 100 * i])),
        deliveryRateBps: 700,
        commissionRateBps: 800,
        defaultRateBps: 900,
      }),
    );
    // It started at this very instant: it is in force.
    const answer = await calculate([
      ...categories.map((category) => line(1100n, category)),
      line(1100n),
      line(1100n, null, { kind: 'platform' }),
    ]);
    expect(answer.ok && answer.value.strategyId).toBe(VERSION);
    expect(answer.ok && answer.value.lines.map((l) => l.rateBps)).toEqual([
      ...categories.map((_c, i) => 100 * i),
      900,
      700,
    ]);
  });

  it('keeps the rates of before until the instant a version starts', async () => {
    versions.put(
      startedVersion(VERSION, T0.add({ milliseconds: 1 }), {
        categoryRatesBps: Object.fromEntries(categories.map((category) => [category, 1])),
        deliveryRateBps: 1,
        commissionRateBps: 1,
        defaultRateBps: 1,
      }),
    );
    const answer = await calculate([line(1100n)]);
    expect(answer.ok && answer.value.strategyId).toBeNull();
    // One read of the clock for the rates and the registrations.
    expect(versions.asked).toEqual([T0]);
    expect(registrations.calls.map((call) => call.instant)).toEqual([T0]);
  });

  it('rounds each line half up under the version in force', async () => {
    inForce(1000);
    const answer = await calculate([line(1005n), line(1010n)]);
    const tax = answer.ok ? answer.value.lines.map((l) => l.tax) : [];
    // Inclusive prices (AU): 91 and 92 cents inside; exclusive prices (ZZ): 101 (100.5) and 101.
    expect(tax).toEqual(inclusive ? [91n, 92n] : [101n, 101n]);
  });

  it('fails closed with tax.unavailable when the stored rates are damaged', async () => {
    versions.damaged = true;
    expect(await calculate([line(1n)])).toEqual(err({ code: 'tax.unavailable' }));
  });

  describe("the seller's registration", () => {
    const of = (sellerId: Id<'Seller'>): TaxSupplier => ({ kind: 'seller', sellerId });

    it('taxes a registered seller, not an unregistered one, and says which period it used', async () => {
      registrations.rows.set(SELLER, NO);
      registrations.rows.set(OTHER_SELLER, YES);
      const answer = await calculate([
        line(1100n, standard, of(SELLER)),
        line(1100n, standard, of(OTHER_SELLER)),
        line(1100n, null, { kind: 'platform' }),
      ]);
      if (!answer.ok) throw new Error('calculate failed');
      // A delivery Mondapac books is taxed, whatever the seller is.
      expect(answer.value.lines.map((l) => l.rateBps)).toEqual([0, builtIn, builtIn]);
      expect(answer.value.lines[0]).toEqual({ rateBps: 0, tax: 0n, net: 1100n, gross: 1100n });
      expect(answer.value.lines[1]!.tax).toBeGreaterThan(0n);
      expect([...answer.value.registrations]).toEqual([
        [SELLER, NO],
        [OTHER_SELLER, YES],
      ]);
      // One read for the distinct sellers, at the clock's instant, outside tax's own unit.
      expect(registrations.calls).toEqual([
        { ids: [SELLER, OTHER_SELLER], instant: T0, inUnit: false },
      ]);
    });

    it('taxes a seller without a period as before and answers "unknown", never "no"', async () => {
      const answer = await calculate([line(1100n, standard)]);
      expect(answer.ok && answer.value.lines[0]!.rateBps).toBe(builtIn);
      expect(answer.ok && answer.value.registrations.get(SELLER)).toEqual({
        registered: null,
        periodId: null,
      });
    });

    it('wins over the version in force', async () => {
      inForce(builtIn);
      registrations.rows.set(SELLER, NO);
      const answer = await calculate([line(1100n, free), line(1100n, standard)]);
      expect(answer.ok && answer.value.lines.map((l) => l.tax)).toEqual([0n, 0n]);
    });

    it('refuses the whole calculation when the registration cannot be read', async () => {
      registrations.down = true;
      expect(await calculate([line(1n)])).toEqual(
        err({ code: 'tax.seller-registration-unavailable' }),
      );
    });
  });

  describe("Mondapac's own registration", () => {
    const PERIOD = id<'TaxOwnRegistration'>(0xe1);
    const delivery = line(1100n, null, { kind: 'platform' });

    it('answers unknown, yes or no with its period, and the rate of the delivery never moves', async () => {
      const seen: unknown[] = [];
      for (const registered of [null, true, false]) {
        own.period = registered === null ? null : { id: PERIOD, registered, startsAt: T0 };
        const answer = await calculate([delivery, line(1100n, standard)]);
        if (!answer.ok) throw new Error('calculate failed');
        seen.push(answer.value.own);
        expect(answer.value.lines.map((l) => l.rateBps)).toEqual([builtIn, builtIn]);
      }
      expect(seen).toEqual([
        { registered: null, periodId: null },
        { registered: true, periodId: PERIOD },
        { registered: false, periodId: PERIOD },
      ]);
      expect(own.asked).toEqual([T0, T0, T0]);
    });

    it('refuses the whole calculation when it cannot be read, and never answers "unknown"', async () => {
      own.down = true;
      expect(await calculate([delivery])).toEqual(err({ code: 'tax.unavailable' }));
    });
  });

  describe("the tax on Mondapac's commission", () => {
    const system = testCallContext(market, 'system', 'tax-commission-0001');
    const TOPICS = ['own-registration', 'commission'];
    const frozen = async () => {
      const answer = await calculate([line(1100n)]);
      return answer.ok ? answer.value.commission : answer.error.code;
    };
    const inForceNow = async (context: CallContext = seller) => {
      const answer = await new ReadCommissionTaxTerms(gate, deps).execute(context, {});
      return answer.ok ? answer.value : answer.error.code;
    };
    const both = async () => {
      const [order, preview] = [await frozen(), await inForceNow()];
      // A preview says what an order placed now would freeze.
      expect(preview).toEqual(order);
      return order;
    };
    const register = (registered: boolean) => {
      own.period = { id: id<'TaxOwnRegistration'>(0xe1), registered, startsAt: T0 };
    };

    it('applies only while Mondapac is registered and both answers of the adviser are recorded', async () => {
      confirmed = new Set(TOPICS);
      expect(await both()).toBeNull();
      register(false);
      expect(await both()).toBeNull();
      register(true);
      expect(await both()).toEqual({ rateBps: builtIn, method: 'on-top' });
      for (const topic of TOPICS) {
        confirmed = new Set(TOPICS.filter((other) => other !== topic));
        expect(await both()).toBeNull();
      }
    });

    it('takes the commission rate of the version in force and the method of the rule', async () => {
      confirmed = new Set(TOPICS);
      register(true);
      inForce(700);
      method = 'included';
      expect(await both()).toEqual({ rateBps: 700, method: 'included' });
    });

    it('refuses instead of answering "no tax" when a fact cannot be read', async () => {
      confirmed = new Set(TOPICS);
      register(true);
      method = 'down';
      expect(await both()).toBe('tax.unavailable');
      method = 'on-top';
      answersDown = true;
      expect(await both()).toBe('tax.unavailable');
      own.down = true;
      expect(await both()).toBe('tax.unavailable');
    });

    it('answers a signed-in seller, never a job of the platform', async () => {
      expect(await inForceNow(seller)).toBeNull();
      expect(await inForceNow(system)).toBe('access.denied');
      // Also before approval: the page of the lower commission for exclusive customers names it.
      expect(ReadCommissionTaxTerms.access.whenSellerNotApproved).toBe('allow');
    });
  });

  describe('category rates', () => {
    const rates = (codes: unknown, context: CallContext = seller) =>
      new CategoryRates(gate, deps).execute(context, { codes });

    it("answers each category's built-in rate before any version", async () => {
      expect(await rates([...categories, null])).toEqual(
        ok({ ratesBps: [...Object.values(builtInRates), builtIn] }),
      );
    });

    it("answers each category's own rate under the version in force, the default for none", async () => {
      inForce(700, { [free]: 0, [standard]: 900 });
      const answer = await rates([free, standard, null]);
      expect(answer).toEqual(ok({ ratesBps: [0, 900, 700] }));
      // One rate per code, in the order asked.
      expect(await rates([standard, null, free])).toEqual(ok({ ratesBps: [900, 700, 0] }));
      // The same rates checkout freezes on a line.
      const calc = await calculate([line(1000n, free), line(1000n, standard)]);
      expect(calc.ok && calc.value.lines.map((l) => l.rateBps)).toEqual([0, 900]);
    });

    it('answers 0 for every category to a seller who is not registered', async () => {
      registrations.rows.set(SELLER, NO);
      expect(await rates([...categories, null])).toEqual(
        ok({ ratesBps: [...categories.map(() => 0), 0] }),
      );
      // The seller of the session, whatever another seller is.
      expect(registrations.calls.map((call) => call.ids)).toEqual([[SELLER]]);
      registrations.rows.set(SELLER, YES);
      registrations.rows.set(OTHER_SELLER, NO);
      expect(await rates([standard])).toEqual(ok({ ratesBps: [builtIn] }));
      registrations.down = true;
      expect(await rates([standard])).toEqual(err({ code: 'tax.seller-registration-unavailable' }));
    });

    it('refuses a customer, an admin, an anonymous caller and an acting-as session', async () => {
      expect(await rates([null], admin)).toEqual(err({ code: 'access.denied' }));
      expect(await rates([null], customer)).toEqual(err({ code: 'access.denied' }));
      const anonymous = testCallContext(market, 'anonymous', 'tax-anon-abcd');
      expect((await rates([null], anonymous)).ok).toBe(false);
      const acting = {
        ...seller,
        actor: { ...seller.actor, actingAs: { adminAccountId: ADMIN } },
      } as unknown as CallContext;
      expect(await rates([null], acting)).toEqual(err({ code: 'access.denied' }));
    });

    it('refuses an unknown code, a list that is not one or too long, and fails closed', async () => {
      expect(await rates([null, 'alcohol', 7])).toEqual(
        err({
          code: 'validation.failed',
          fields: [
            { path: 'codes.1', code: 'unknown-category' },
            { path: 'codes.2', code: 'unknown-category' },
          ],
        }),
      );
      for (const bad of ['gst_free', Array.from({ length: 201 }, () => null)]) {
        expect(await rates(bad)).toEqual(
          err({ code: 'validation.failed', fields: [{ path: 'codes', code: 'range' }] }),
        );
      }
      versions.damaged = true;
      expect(await rates([null])).toEqual(err({ code: 'tax.unavailable' }));
    });
  });

  describe('the included tax of a cart, for display', () => {
    const guest = testCallContext(market, 'anonymous', 'tax-guest-abcd');
    const included = (lines: unknown, context: CallContext = guest) =>
      new IncludedTaxPreview(gate, deps).execute(context, { lines });
    const inLine = (amount: bigint, categoryCode: string = standard, sellerId = SELLER) => ({
      amount,
      categoryCode,
      sellerId,
    });
    /** What checkout works out for the same tax-inclusive lines, summed. */
    const atCheckout = async (lines: ReturnType<typeof inLine>[]) => {
      const answer = await calculate(
        lines.map(({ sellerId, ...l }) => ({
          ...l,
          taxInclusive: true,
          supplier: { kind: 'seller', sellerId },
        })),
      );
      if (!answer.ok) throw new Error('calculate failed');
      return answer.value.lines.reduce((sum, l) => sum + l.tax, 0n);
    };

    it('gives a guest and a customer the sum checkout would give, and only the sum', async () => {
      const lines = [inLine(1005n), inLine(1010n), inLine(333n, free)];
      const builtInSum = await atCheckout(lines);
      expect(builtInSum).toBeGreaterThan(0n);
      expect(await included(lines)).toEqual(ok({ tax: builtInSum }));
      expect(await included(lines, customer)).toEqual(ok({ tax: builtInSum }));
      inForce(builtIn);
      const all = await atCheckout(lines);
      expect(all).toBeGreaterThan(builtInSum);
      expect(await included(lines)).toEqual(ok({ tax: all }));
    });

    it("follows each line's own seller, as checkout does, and refuses a failed read", async () => {
      registrations.rows.set(SELLER, NO);
      registrations.rows.set(OTHER_SELLER, YES);
      const lines = [inLine(1100n), inLine(2200n, standard, OTHER_SELLER)];
      const only = await atCheckout([lines[1]!]);
      expect(only).toBeGreaterThan(0n);
      expect(await included(lines)).toEqual(ok({ tax: only }));
      expect(await atCheckout(lines)).toBe(only);
      expect(await included([lines[0]!])).toEqual(ok({ tax: 0n }));
      registrations.down = true;
      expect(await included(lines)).toEqual(err({ code: 'tax.seller-registration-unavailable' }));
      expect(await included([{ ...lines[0]!, sellerId: 'x' }])).toEqual(
        err({
          code: 'validation.failed',
          fields: [{ path: 'lines.0.sellerId', code: 'format' }],
        }),
      );
    });

    it('shows the cart one tax and checkout another when the registration ends in between', async () => {
      registrations.rows.set(SELLER, YES);
      const lines = [inLine(1100n)];
      const shown = await included(lines);
      expect(shown.ok && shown.value.tax).toBeGreaterThan(0n);
      registrations.rows.set(SELLER, NO);
      // Each reads the registration in force when it is asked: nothing is carried over.
      expect(await atCheckout(lines)).toBe(0n);
      expect(await included(lines)).toEqual(ok({ tax: 0n }));
    });

    it('is zero for a cart of tax-free products under the built-in rates', async () => {
      expect(await included([inLine(5000n, free), inLine(1n, free)])).toEqual(ok({ tax: 0n }));
    });

    it('takes 200 lines and refuses more as a whole, never a part of them', async () => {
      const many = (length: number) => Array.from({ length }, () => inLine(1100n));
      expect((await included(many(200))).ok).toBe(true);
      expect(await included(many(201))).toEqual(
        err({ code: 'validation.failed', fields: [{ path: 'lines', code: 'range' }] }),
      );
      expect(await included('x')).toMatchObject({ ok: false });
    });

    it('refuses an unknown or missing category and a bad amount', async () => {
      expect(
        await included([
          inLine(1n, 'alcohol'),
          { ...inLine(1n), categoryCode: null },
          inLine(-1n),
          { ...inLine(1n), amount: 1 },
        ]),
      ).toEqual(
        err({
          code: 'validation.failed',
          fields: [
            { path: 'lines.0.categoryCode', code: 'unknown-category' },
            { path: 'lines.1.categoryCode', code: 'unknown-category' },
            { path: 'lines.2.amount', code: 'range' },
            { path: 'lines.3.amount', code: 'range' },
          ],
        }),
      );
    });

    it('fails closed when the stored rates are damaged', async () => {
      versions.damaged = true;
      expect(await included([inLine(1n)])).toEqual(err({ code: 'tax.unavailable' }));
    });

    it('opens nothing else of tax to a guest', async () => {
      expect((await calculate([line(1n)], guest)).ok).toBe(false);
    });
  });

  it('refuses callers without the right actor and bad lines', async () => {
    expect(await calculate([line(1n)], admin)).toEqual(err({ code: 'access.denied' }));
    expect(await calculate([line(1n)], seller)).toEqual(err({ code: 'access.denied' }));

    const bad = await calculate([
      { ...line(5n), amount: -1n, taxInclusive: true },
      { ...line(5n), taxInclusive: 'yes' },
      line(5n, 'alcohol'),
      { amount: 5n, taxInclusive: true, supplier: { kind: 'platform' } },
      { ...line(5n), supplier: undefined },
      { ...line(5n), supplier: { kind: 'seller', sellerId: 'x' } },
    ]);
    expect(bad).toEqual(
      err({
        code: 'validation.failed',
        fields: [
          { path: 'lines.0.amount', code: 'range' },
          { path: 'lines.1.taxInclusive', code: 'type' },
          { path: 'lines.2.categoryCode', code: 'unknown-category' },
          { path: 'lines.3.categoryCode', code: 'unknown-category' },
          { path: 'lines.4.supplier', code: 'type' },
          { path: 'lines.5.supplier', code: 'type' },
        ],
      }),
    );
    expect(await calculate('x')).toEqual(
      err({ code: 'validation.failed', fields: [{ path: 'lines', code: 'range' }] }),
    );
  });
});
