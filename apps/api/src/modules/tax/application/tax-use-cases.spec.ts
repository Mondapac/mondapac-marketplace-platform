import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { SellerRegistration, TaxSupplier } from '../contracts/tax.facade';
import { TAX_AUDIT_ACTIONS } from '../domain/audit';
import { ConfigTaxPolicy } from '../infrastructure/config-tax-policy';
import type { StrategyRecord, StrategyRepository } from './ports/strategy.repository';
import type { SellerRegistrations } from './ports/seller-registrations';
import type { TaxDependencies } from './tax-dependencies';
import { ActivateTaxStrategy } from './use-cases/activate-tax-strategy.use-case';
import { CalculateTax } from './use-cases/calculate-tax.use-case';
import { CategoryRates } from './use-cases/category-rates.use-case';
import { CreateTaxStrategy } from './use-cases/create-tax-strategy.use-case';
import { DeleteTaxStrategy } from './use-cases/delete-tax-strategy.use-case';
import { IncludedTaxPreview } from './use-cases/included-tax-preview.use-case';
import { ListTaxStrategies } from './use-cases/list-tax-strategies.use-case';
import { UpdateTaxStrategy } from './use-cases/update-tax-strategy.use-case';

// Tax strategies in memory on both Market fixtures (AU: prices with GST; ZZ: prices
// without tax, three categories): the built-in strategy, an admin's own strategies, the one in force,
// every change audited, and the tax of order lines under whichever strategy applies.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-10-16T10:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const ADMIN = id<'Account'>(0xad);
const GHOST = id<'TaxStrategy'>(0xfff);

const ACTIONS = new Set<string>(TAX_AUDIT_ACTIONS.map((a) => a.action));

class RecordingAudit implements AuditWriter {
  readonly entries: AuditEntry[] = [];
  record(_context: CallContext, entry: AuditEntry): Promise<void> {
    if (!ACTIONS.has(entry.action)) throw new Error(`audit: unknown action ${entry.action}`);
    this.entries.push(entry);
    return Promise.resolve();
  }
}

/** Like the table: at most one active row (the partial unique index). */
class MemoryStrategies implements StrategyRepository {
  readonly rows = new Map<string, StrategyRecord>();
  readonly locked: Id<'TaxStrategy'>[] = [];
  list() {
    return Promise.resolve([...this.rows.values()].reverse());
  }
  find(_m: MarketContext, strategyId: Id<'TaxStrategy'>) {
    return Promise.resolve(this.rows.get(strategyId) ?? null);
  }
  findActive() {
    return Promise.resolve([...this.rows.values()].find((row) => row.active) ?? null);
  }
  findForUpdate(m: MarketContext, strategyId: Id<'TaxStrategy'>) {
    this.locked.push(strategyId);
    return this.find(m, strategyId);
  }
  insert(_m: MarketContext, record: Parameters<StrategyRepository['insert']>[1]) {
    this.rows.set(record.id, { ...record, active: false, updatedAt: record.createdAt });
    return Promise.resolve();
  }
  update(_m: MarketContext, record: Parameters<StrategyRepository['update']>[1]) {
    const row = this.rows.get(record.id)!;
    this.rows.set(record.id, {
      ...row,
      name: record.name,
      params: record.params,
      updatedAt: record.updatedAt,
    });
    return Promise.resolve();
  }
  deactivateAll() {
    let changed = false;
    for (const [key, row] of this.rows) {
      if (row.active) {
        this.rows.set(key, { ...row, active: false });
        changed = true;
      }
    }
    return Promise.resolve(changed);
  }
  activate(_m: MarketContext, strategyId: Id<'TaxStrategy'>) {
    if ([...this.rows.values()].some((row) => row.active)) throw new Error('two active');
    this.rows.set(strategyId, { ...this.rows.get(strategyId)!, active: true });
    return Promise.resolve();
  }
  remove(_m: MarketContext, strategyId: Id<'TaxStrategy'>) {
    return Promise.resolve(this.rows.delete(strategyId));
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

describe.each([['AU'], ['ZZ']] as const)('tax strategies in market %s', (code) => {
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

  let strategies: MemoryStrategies;
  let audit: RecordingAudit;
  let deps: TaxDependencies;
  let registrations: MemoryRegistrations;

  beforeEach(() => {
    strategies = new MemoryStrategies();
    audit = new RecordingAudit();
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
    deps = {
      unitOfWork,
      registrations,
      strategies,
      policy: new ConfigTaxPolicy(markets),
      audit,
      ids: new SequenceIdGenerator(clock),
      clock,
    };
  });

  const create = (body: unknown, context: CallContext = admin) =>
    new CreateTaxStrategy(gate, deps).execute(context, body);
  const list = (context: CallContext = admin) =>
    new ListTaxStrategies(gate, deps).execute(context, {});
  const activate = (strategyId: unknown, context: CallContext = admin) =>
    new ActivateTaxStrategy(gate, deps).execute(context, { strategyId });
  const line = (
    amount: bigint,
    categoryCode: string | null = null,
    supplier: TaxSupplier = { kind: 'seller', sellerId: SELLER },
  ) => ({ amount, taxInclusive: inclusive, categoryCode, supplier });
  const calculate = (lines: unknown, context: CallContext = customer) =>
    new CalculateTax(gate, deps).execute(context, { lines });

  const byCategory = {
    name: 'By category',
    kind: 'by-category',
    defaultRateBps: builtIn,
    categoryRatesBps: { [free]: 0 },
  };
  /** One rate for every category, the tax-free one too: only an admin can put this in force. */
  const flat = { name: 'Flat', kind: 'flat-rate', rateBps: builtIn };

  it('uses the built-in rate of each category while no strategy is active', async () => {
    expect(await list()).toEqual(
      ok({
        builtInRateBps: builtIn,
        builtInCategoryRatesBps: builtInRates,
        activeStrategyId: null,
        categoryCodes: categories,
        categories: config.catalog!.taxCategories.map(({ code, labelKey }) => ({ code, labelKey })),
        strategies: [],
      }),
    );
    // Every category at its own rate, and a line in none (a delivery) at the default one.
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

  it('takes no tax from a tax-free product while no strategy is active', async () => {
    const answer = await calculate([line(2400n, free)]);
    expect(answer.ok && answer.value.lines).toEqual([
      { rateBps: 0, tax: 0n, net: 2400n, gross: 2400n },
    ]);
  });

  it('names the categories of the Market with their label keys', async () => {
    const literal = {
      AU: { code: 'gst_free', labelKey: 'catalog.tax.gst-free' },
      ZZ: { code: 'zz_reduced', labelKey: 'catalog.tax.zz-reduced' },
    }[code];
    const answer = await list();
    expect(answer.ok && answer.value.categories).toContainEqual(literal);
  });

  it('lists no category for a Market without a catalog section, and still has its tax settings', () => {
    const noCatalog = {
      get: () => ({ tax: { defaultRateBps: builtIn, categoryRatesBps: {} } }),
    } as unknown as MarketRegistry;
    expect(new ConfigTaxPolicy(noCatalog).settings(market)).toEqual({
      builtIn: { kind: 'by-category', defaultRateBps: builtIn, categoryRatesBps: {} },
      categoryCodes: [],
      categories: [],
    });
  });

  it('defines a strategy inactive, audits it without its name, and does not use it yet', async () => {
    const made = await create(byCategory);
    expect(made.ok && made.value).toMatchObject({ name: 'By category', active: false });
    expect(audit.entries).toEqual([
      expect.objectContaining({
        action: 'tax.strategy.create',
        after: { kind: 'by-category', rateBps: builtIn, categoryCount: 1 },
      }),
    ]);
    const unused = await create({ ...flat, rateBps: 700 });
    expect(unused.ok && unused.value.active).toBe(false);
    const answer = await calculate([line(1000n, standard), line(1000n, free)]);
    expect(answer.ok && answer.value.lines.map((l) => l.rateBps)).toEqual([builtIn, 0]);
  });

  it('applies the activated strategy to new calculations and back to the built-in one', async () => {
    const made = await create(flat);
    if (!made.ok) throw new Error('create failed');
    const switched = await activate(made.value.id);
    expect(switched.ok && switched.value.activeStrategyId).toBe(made.value.id);

    const answer = await calculate([line(1000n, free), line(1000n, standard)]);
    expect(answer.ok && answer.value.strategyId).toBe(made.value.id);
    // The admin's flat strategy wins over the built-in one, on the tax-free category too.
    expect(answer.ok && answer.value.lines.map((l) => l.rateBps)).toEqual([builtIn, builtIn]);

    const back = await activate(null);
    expect(back.ok && back.value.activeStrategyId).toBeNull();
    // Switching it off does not leave its rate on tax-free products.
    const again = await calculate([line(1000n, free), line(1000n, standard)]);
    expect(again.ok && again.value.lines.map((l) => l.rateBps)).toEqual([0, builtIn]);
    expect(audit.entries.map((e) => e.action)).toEqual([
      'tax.strategy.create',
      'tax.strategy.activate',
      'tax.strategy.deactivate',
    ]);
  });

  it('keeps one active strategy: activating another switches the first off', async () => {
    const a = await create({ name: 'A', kind: 'flat-rate', rateBps: 500 });
    const b = await create({ name: 'B', kind: 'flat-rate', rateBps: 700 });
    if (!a.ok || !b.ok) throw new Error('create failed');
    await activate(a.value.id);
    const switched = await activate(b.value.id);
    expect(switched.ok && switched.value.activeStrategyId).toBe(b.value.id);
    expect([...strategies.rows.values()].filter((row) => row.active)).toHaveLength(1);
    expect(audit.entries.slice(-2)).toMatchObject([
      { action: 'tax.strategy.deactivate', targetId: a.value.id },
      { action: 'tax.strategy.activate', targetId: b.value.id, before: { replacedActive: true } },
    ]);
  });

  it('changes a strategy under its row lock and audits the old and new values', async () => {
    const made = await create({ name: 'A', kind: 'flat-rate', rateBps: 500 });
    if (!made.ok) throw new Error('create failed');
    const changed = await new UpdateTaxStrategy(gate, deps).execute(admin, {
      strategyId: made.value.id,
      body: { name: 'A2', kind: 'flat-rate', rateBps: 800 },
    });
    expect(changed.ok && changed.value).toMatchObject({ name: 'A2', updatedAt: T0 });
    expect(strategies.locked).toEqual([made.value.id]);
    expect(audit.entries.at(-1)).toMatchObject({
      action: 'tax.strategy.update',
      before: { kind: 'flat-rate', rateBps: 500, categoryCount: 0 },
      after: { kind: 'flat-rate', rateBps: 800, categoryCount: 0 },
    });
  });

  it('refuses to delete the active strategy, and deletes an inactive one', async () => {
    const made = await create({ name: 'A', kind: 'flat-rate', rateBps: 500 });
    if (!made.ok) throw new Error('create failed');
    await activate(made.value.id);
    const remove = (strategyId: unknown) =>
      new DeleteTaxStrategy(gate, deps).execute(admin, { strategyId });
    expect(await remove(made.value.id)).toEqual(err({ code: 'tax.strategy-active' }));
    await activate(null);
    expect(await remove(made.value.id)).toEqual(ok({ deleted: true }));
    expect(await remove(made.value.id)).toEqual(err({ code: 'tax.strategy-not-found' }));
    expect(audit.entries.at(-1)).toMatchObject({ action: 'tax.strategy.delete' });
  });

  it('answers not-found and format errors for a strategy id', async () => {
    expect(await activate(GHOST)).toEqual(err({ code: 'tax.strategy-not-found' }));
    expect(await activate('nope')).toEqual(
      err({ code: 'validation.failed', fields: [{ path: 'strategyId', code: 'format' }] }),
    );
    const update = await new UpdateTaxStrategy(gate, deps).execute(admin, {
      strategyId: GHOST,
      body: { name: 'A', kind: 'flat-rate', rateBps: 1 },
    });
    expect(update).toEqual(err({ code: 'tax.strategy-not-found' }));
  });

  it('refuses a category the Market does not have, listing the field', async () => {
    expect(await create({ ...byCategory, categoryRatesBps: { alcohol: 0 } })).toEqual(
      err({
        code: 'validation.failed',
        fields: [{ path: 'categoryRatesBps.alcohol', code: 'unknown-category' }],
      }),
    );
    expect(audit.entries).toEqual([]);
  });

  it('rounds each line half up under the active strategy', async () => {
    await create({ name: 'Flat', kind: 'flat-rate', rateBps: 1000 });
    const made = [...strategies.rows.values()][0]!;
    await activate(made.id);
    const answer = await calculate([line(1005n), line(1010n)]);
    const tax = answer.ok ? answer.value.lines.map((l) => l.tax) : [];
    // Inclusive prices (AU): 91 and 92 cents inside; exclusive prices (ZZ): 101 (100.5) and 101.
    expect(tax).toEqual(inclusive ? [91n, 92n] : [101n, 101n]);
  });

  it('fails closed with tax.unavailable when the stored strategy is damaged', async () => {
    strategies.findActive = () => Promise.reject(new Error('tax.stored-strategy-invalid'));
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

    it('wins over a strategy an admin activated', async () => {
      const made = await create(flat);
      if (!made.ok) throw new Error('create failed');
      await activate(made.value.id);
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

  describe('category rates', () => {
    const rates = (codes: unknown, context: CallContext = seller) =>
      new CategoryRates(gate, deps).execute(context, { codes });

    it("answers each category's built-in rate while no strategy is active", async () => {
      expect(await rates([...categories, null])).toEqual(
        ok({ ratesBps: [...Object.values(builtInRates), builtIn] }),
      );
    });

    it("answers each category's own rate under the active strategy, the default for none", async () => {
      const made = await create({
        ...byCategory,
        defaultRateBps: 700,
        categoryRatesBps: { [free]: 0, [standard]: 900 },
      });
      if (!made.ok) throw new Error('create failed');
      await activate(made.value.id);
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

    it('refuses a customer, an admin, an anonymous caller and an acting-as session, and writes no audit', async () => {
      expect(await rates([null], admin)).toEqual(err({ code: 'access.denied' }));
      expect(await rates([null], customer)).toEqual(err({ code: 'access.denied' }));
      const anonymous = testCallContext(market, 'anonymous', 'tax-anon-abcd');
      expect((await rates([null], anonymous)).ok).toBe(false);
      const acting = {
        ...seller,
        actor: { ...seller.actor, actingAs: { adminAccountId: ADMIN } },
      } as unknown as CallContext;
      expect(await rates([null], acting)).toEqual(err({ code: 'access.denied' }));
      expect(audit.entries).toEqual([]);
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
      strategies.findActive = () => Promise.reject(new Error('tax.stored-strategy-invalid'));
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
    const useFlat = async () => {
      const made = await create(flat);
      if (!made.ok) throw new Error('create failed');
      await activate(made.value.id);
    };

    it('gives a guest and a customer the sum checkout would give, and only the sum', async () => {
      const lines = [inLine(1005n), inLine(1010n), inLine(333n, free)];
      const builtInSum = await atCheckout(lines);
      expect(builtInSum).toBeGreaterThan(0n);
      expect(await included(lines)).toEqual(ok({ tax: builtInSum }));
      expect(await included(lines, customer)).toEqual(ok({ tax: builtInSum }));
      await useFlat();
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

    it('is zero for a cart of tax-free products with no strategy active', async () => {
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

    it('fails closed when the stored strategy is damaged, and writes no audit', async () => {
      strategies.findActive = () => Promise.reject(new Error('tax.stored-strategy-invalid'));
      expect(await included([inLine(1n)])).toEqual(err({ code: 'tax.unavailable' }));
      expect(audit.entries).toEqual([]);
    });

    it('opens nothing else of tax to a guest', async () => {
      expect((await calculate([line(1n)], guest)).ok).toBe(false);
    });
  });

  it('refuses callers without the right actor and bad lines', async () => {
    expect(await calculate([line(1n)], admin)).toEqual(err({ code: 'access.denied' }));
    expect(await calculate([line(1n)], seller)).toEqual(err({ code: 'access.denied' }));
    expect(await list(customer)).toMatchObject({ ok: false });
    expect(await create(byCategory, customer)).toMatchObject({ ok: false });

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
