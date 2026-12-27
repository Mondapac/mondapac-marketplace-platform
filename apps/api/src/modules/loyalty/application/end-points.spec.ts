import { Logger } from '@nestjs/common';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { FakeTaxTopics } from '../../../../test/support/fake-tax-topics';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { PointsAccount } from '../domain/ledger';
import { lastDayOf } from '../domain/points-life';
import type { Reward } from '../domain/rewards';
import { ConfigLoyaltyPolicy } from '../infrastructure/config-loyalty-policy';
import { END_POINTS_PAGE, type EndPointsDependencies } from './end-points-flow';
import { InMemoryPoints } from './testing/in-memory-points';
import { InMemoryPrograms } from './testing/in-memory-programs';
import { InMemoryRedemptions } from './testing/in-memory-redemptions';
import { EndUnusedPoints } from './use-cases/end-unused-points.use-case';
import { ListEndingPoints } from './use-cases/list-ending-points.use-case';
import { ReadEndingPoints } from './use-cases/read-ending-points.use-case';

// The end of unused points from the first reminder's day to the entry, in both Market fixtures
// (marketing PR 6.7).

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
const T0 = Temporal.Instant.from('2027-03-01T09:00:00Z');
type Account = Id<'Account'>;
const buyer = (n: number): Account => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Account;
};
const [ALICE, BOB] = [buyer(1), buyer(2)];

describe.each(['AU', 'ZZ'])('unused points in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const { defaultCurrency: currency, timezone: timeZone } = markets.get(market.marketId);
  const system = testCallContext(market, 'system');
  let clock: FixedClock;
  let points: InMemoryPoints;
  let programs: InMemoryPrograms;
  let redemptions: InMemoryRedemptions;
  let settings: { enabled?: boolean; lossNoticeOn?: boolean };
  let taxConfirmed: boolean | 'fault';
  let deps: EndPointsDependencies;

  const reward: Reward = {
    id: buyer(98) as string as Reward['id'],
    on: true,
    points: 600,
    perMonth: null,
    perYear: null,
    benefit: { kind: 'STORE_CREDIT', amountMinor: 500n },
  };
  const publish = (expiryMonths: number, effectiveFrom = clock.now(), rewards = [reward]) =>
    programs.versions.push({
      version: programs.versions.length + 1,
      currency,
      effectiveFrom,
      rows: [],
      rewards,
      expiryMonths,
      activities: null,
      worse: false,
      publishedAt: clock.now(),
      publishedBy: buyer(99),
      cancelledAt: null,
    });
  const give = (accountId: Account, over: Partial<PointsAccount> = {}) =>
    points.accounts.set(accountId, {
      accountId,
      pending: 0n,
      available: 500n,
      lastSeq: 1n,
      closedAt: null,
      activeAt: T0,
      endsAt: null,
      ended: null,
      ...over,
    });
  const run = async () => {
    const done = await new EndUnusedPoints(gate, deps).execute(system, {});
    if (!done.ok) throw new Error(done.error.code);
    return done.value;
  };
  const soon = (after: Account | null = null, limit = 500) =>
    new ListEndingPoints(gate, deps).execute(system, { after, limit });
  const of = (accountId: Account) => points.accounts.get(accountId)!;
  /** Noon of a day in the Market. */
  const noon = (day: string) =>
    clock.set(
      Temporal.PlainDate.from(day).toZonedDateTime({ timeZone, plainTime: '12:00' }).toInstant(),
    );
  const bought = T0.toZonedDateTimeISO(timeZone).toPlainDate();
  const last = bought.add({ months: 12 });

  beforeEach(() => {
    for (const level of ['log', 'warn'] as const) {
      jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined);
    }
    clock = new FixedClock(T0);
    points = new InMemoryPoints();
    programs = new InMemoryPrograms();
    redemptions = new InMemoryRedemptions();
    settings = { enabled: true };
    taxConfirmed = true;
    programs.names.push({ version: 1, name: 'Mondapoint', setAt: T0, setBy: buyer(99) });
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      points,
      programs,
      redemptions,
      policy: {
        program: (at) => ({
          ...new ConfigLoyaltyPolicy(markets, new FakeTaxTopics()).program(at)!,
          ...settings,
        }),
        taxConfirmed: () =>
          taxConfirmed === 'fault'
            ? Promise.reject(new Error('tax.unavailable'))
            : Promise.resolve(taxConfirmed),
      },
      clock,
    };
    publish(12);
    give(ALICE);
  });
  afterEach(() => jest.restoreAllMocks());

  it('writes the end 30 days ahead, tells it to the reminders, and takes the points after that day', async () => {
    noon(last.subtract({ days: 31 }).toString());
    expect(await run()).toEqual({ done: 0, failed: 0, finished: true });
    noon(last.subtract({ days: 30 }).toString());
    expect(await run()).toMatchObject({ done: 1 });
    expect(lastDayOf(of(ALICE).endsAt!, timeZone)).toBe(last.toString());
    expect(await run()).toMatchObject({ done: 0 });
    const ending = { accountId: ALICE, points: 500n, endsAt: of(ALICE).endsAt, months: 12 };
    expect(await soon()).toEqual(
      ok({ pointsName: 'Mondapoint', timeZone, buyers: [ending], next: null }),
    );
    expect(await new ReadEndingPoints(gate, deps).execute(system, { accountId: ALICE })).toEqual(
      ok(ending),
    );

    noon(last.toString());
    await run();
    expect(of(ALICE).available).toBe(500n);
    noon(last.add({ days: 1 }).toString());
    // Over, but not taken yet, for an order of the last day that comes late: nobody is reminded of it.
    expect(await soon()).toMatchObject({ value: { buyers: [] } });
    expect(await run()).toMatchObject({ done: 0 });
    expect(of(ALICE).available).toBe(500n);
    noon(last.add({ days: 3 }).toString());
    expect(await run()).toMatchObject({ done: 1 });
    expect(of(ALICE)).toMatchObject({ available: 0n, endsAt: null, closedAt: null });
    expect(points.entries).toEqual([
      expect.objectContaining({ kind: 'EXPIRY', availableDelta: -500n }),
    ]);
    expect(await run()).toMatchObject({ done: 0 });
  });

  it('keeps the points of a buyer who bought, and forgets the end once the points are used', async () => {
    give(BOB);
    noon(last.subtract({ days: 20 }).toString());
    await run();
    points.accounts.set(ALICE, { ...of(ALICE), activeAt: clock.now(), endsAt: null });
    points.accounts.set(BOB, { ...of(BOB), available: 0n });
    expect(await soon()).toMatchObject({ value: { buyers: [] } });
    await run();
    expect([of(ALICE).endsAt, of(BOB).endsAt]).toEqual([null, null]);
    noon(last.add({ days: 40 }).toString());
    await run();
    expect(points.entries).toEqual([]);
  });

  it.each([
    ['the program is off', () => (settings = { ...settings, enabled: false })],
    ['the tax answer is missing', () => (taxConfirmed = false)],
    ['buyers are not told of a loss', () => (settings = { ...settings, lossNoticeOn: false })],
    ['no reward is on', () => publish(12, clock.now(), [{ ...reward, on: false }])],
    ['an admin stopped the rewards', () => redemptions.switches.push({ version: 1, on: false })],
  ])('ends nothing while %s, and gives 30 new days afterwards', async (_name, stop) => {
    noon(last.subtract({ days: 10 }).toString());
    await run();
    const kept = settings;
    stop();
    expect(await soon()).toEqual(ok(null));
    noon(last.add({ days: 5 }).toString());
    expect(await run()).toMatchObject({ done: 1 });
    expect(of(ALICE)).toMatchObject({ available: 500n, endsAt: null });
    settings = kept;
    taxConfirmed = true;
    redemptions.switches.push({ version: 2, on: true });
    publish(12);
    await run();
    expect(lastDayOf(of(ALICE).endsAt!, timeZone)).toBe(last.add({ days: 35 }).toString());
  });

  it('leaves every end as it is while the tax answer cannot be read', async () => {
    noon(last.subtract({ days: 10 }).toString());
    await run();
    const before = of(ALICE);
    taxConfirmed = 'fault';
    noon(last.add({ days: 5 }).toString());
    await expect(run()).rejects.toThrow('tax.unavailable');
    await expect(soon()).rejects.toThrow('tax.unavailable');
    expect(of(ALICE)).toEqual(before);
    expect(points.entries).toEqual([]);
  });

  it('moves an end when the program gives a longer life', async () => {
    noon(last.subtract({ days: 10 }).toString());
    await run();
    publish(24);
    expect(await soon()).toMatchObject({ value: { buyers: [] } });
    await run();
    expect(of(ALICE).endsAt).toBeNull();
  });

  it('walks past the first page, for the job and for the reminders', async () => {
    const many = END_POINTS_PAGE + 3;
    for (let n = 1; n <= many; n += 1) give(buyer(n));
    noon(last.subtract({ days: 10 }).toString());
    expect(await run()).toMatchObject({ done: many });
    const first = await soon(null, 200);
    if (!first.ok || first.value === null) throw new Error('nothing ends');
    expect(first.value.buyers).toHaveLength(200);
    expect(await soon(first.value.next, 200)).toMatchObject({
      value: { buyers: { length: 3 }, next: null },
    });
  });

  it('goes on after an account that fails', async () => {
    give(BOB);
    const save = points.saveMovement.bind(points);
    points.saveMovement = (of, account, entries) =>
      account.accountId === ALICE
        ? Promise.reject(new Error('the database is down'))
        : save(of, account, entries);
    noon(last.subtract({ days: 10 }).toString());
    expect(await run()).toMatchObject({ done: 1, failed: 1 });
    expect(of(BOB).endsAt).not.toBeNull();
  });

  it('is for the system only', async () => {
    const customer = testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'customer',
        accountId: ALICE,
        sessionId: buyer(0xb1) as string as Id<'Session'>,
        sellerId: null,
      }),
    );
    const denied = err({ code: 'access.denied' });
    expect(await new EndUnusedPoints(gate, deps).execute(customer, {})).toEqual(denied);
    expect(
      await new ListEndingPoints(gate, deps).execute(customer, { after: null, limit: 1 }),
    ).toEqual(denied);
    expect(await new ReadEndingPoints(gate, deps).execute(customer, { accountId: ALICE })).toEqual(
      denied,
    );
  });
});
