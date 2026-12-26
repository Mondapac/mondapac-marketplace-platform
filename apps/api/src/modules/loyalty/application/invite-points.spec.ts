import { parseId, Temporal } from '@mondapac/shared-kernel';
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
import { closeAccount } from '../domain/ledger';
import type { Reward } from '../domain/rewards';
import { ConfigLoyaltyPolicy } from '../infrastructure/config-loyalty-policy';
import type { InviteGift } from './invite-points-flow';
import { InMemoryPoints } from './testing/in-memory-points';
import { InMemoryPrograms } from './testing/in-memory-programs';
import { GiveInvitePoints } from './use-cases/give-invite-points.use-case';
import { ReadInvitePoints } from './use-cases/read-invite-points.use-case';
import { ViewInvitePoints } from './use-cases/view-invite-points.use-case';

// Points for an invite (marketing PR 6.7): what promotions is told of them, and the ledger.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
const T0 = Temporal.Instant.from('2027-03-01T09:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const ALICE = id<'Account'>(1);
const reward = (n: number, points: number, amountMinor: bigint, on = true): Reward => ({
  id: id(n),
  on,
  points,
  perMonth: null,
  perYear: null,
  benefit: { kind: 'STORE_CREDIT', amountMinor },
});

describe.each(['AU', 'ZZ'])('points for an invite in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const { defaultCurrency: currency } = markets.get(market.marketId);
  const system = testCallContext(market, 'system');
  let clock: FixedClock;
  let points: InMemoryPoints;
  let programs: InMemoryPrograms;
  let enabled: boolean;
  let taxConfirmed: () => Promise<boolean>;
  let read: ReadInvitePoints;
  let view: ViewInvitePoints;
  let give: GiveInvitePoints;

  beforeEach(() => {
    clock = new FixedClock(T0);
    points = new InMemoryPoints();
    programs = new InMemoryPrograms();
    enabled = true;
    taxConfirmed = () => Promise.resolve(true);
    const own = new ConfigLoyaltyPolicy(markets, new FakeTaxTopics());
    const policy = {
      program: () => ({ ...own.program(market)!, enabled }),
      taxConfirmed: () => taxConfirmed(),
    };
    const unitOfWork = new FakeUnitOfWork();
    const deps = { unitOfWork, programs, policy, clock };
    read = new ReadInvitePoints(gate, deps);
    view = new ViewInvitePoints(gate, deps);
    give = new GiveInvitePoints(gate, { unitOfWork, points, clock });
  });

  const publish = (rewards: readonly Reward[]) =>
    programs.versions.push({
      version: 1,
      currency,
      effectiveFrom: T0,
      rows: [],
      rewards,
      activities: null,
      expiryMonths: 12,
      worse: false,
      publishedAt: T0,
      publishedBy: id(0xad),
      cancelledAt: null,
    });
  const named = () =>
    programs.names.push({ version: 1, name: 'Mondapoint', setAt: T0, setBy: id(0xad) });
  const gift = (extra: Partial<InviteGift> = {}): InviteGift => ({
    referralId: id<'Referral'>(0x4ef),
    side: 'referrer',
    accountId: ALICE,
    points: 500,
    ...extra,
  });

  it('is open with a version and a name, at the price of the best money reward that is on', async () => {
    expect(await read.execute(system, {})).toEqual({
      ok: true,
      value: { open: false, name: null, price: null },
    });
    publish([reward(1, 600, 500n), reward(2, 500, 500n), reward(3, 1, 500n, false)]);
    expect(await read.execute(system, {})).toMatchObject({ value: { open: false } });
    named();
    const answer = {
      ok: true,
      value: { open: true, name: 'Mondapoint', price: { points: 500, amountMinor: 500n } },
    };
    expect(await read.execute(system, {})).toEqual(answer);
    enabled = false;
    expect(await read.execute(system, {})).toMatchObject({ value: { open: false } });
  });

  it('is closed without the tax answer, and says nothing while that cannot be read', async () => {
    publish([reward(1, 600, 500n)]);
    named();
    taxConfirmed = () => Promise.resolve(false);
    expect(await read.execute(system, {})).toMatchObject({ value: { open: false } });
    taxConfirmed = () => Promise.reject(new Error('tax.unavailable'));
    await expect(read.execute(system, {})).rejects.toThrow('tax.unavailable');
  });

  it('answers buyers and visitors by one rule, and the system by the other', async () => {
    const buyer = testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'customer',
        accountId: ALICE,
        sessionId: id<'Session'>(0x64),
        sellerId: null,
      }),
    );
    expect((await view.execute(buyer, {})).ok).toBe(true);
    expect((await view.execute(testCallContext(market, 'anonymous'), {})).ok).toBe(true);
    expect((await view.execute(system, {})).ok).toBe(false);
    expect((await read.execute(buyer, {})).ok).toBe(false);
    expect((await give.execute(buyer, gift())).ok).toBe(false);
  });

  it('gives each side its points once, usable at once, also while the program is off', async () => {
    enabled = false;
    expect(await give.execute(system, gift())).toEqual({ ok: true, value: 'given' });
    expect(await give.execute(system, gift())).toEqual({ ok: true, value: 'given-before' });
    expect(points.accounts.get(ALICE)).toMatchObject({ pending: 0n, available: 500n, lastSeq: 2n });
    expect(points.entries.map(({ kind, sourceStep }) => [kind, sourceStep])).toEqual([
      ['PENDING', 0n],
      ['FINAL', 0n],
    ]);
    // One account can be the friend of one referral and invite in another.
    expect(await give.execute(system, gift({ side: 'friend', points: 70 }))).toMatchObject({
      value: 'given',
    });
    expect(points.accounts.get(ALICE)).toMatchObject({ available: 570n });
    expect(points.entries.at(-1)).toMatchObject({ kind: 'FINAL', sourceStep: 1n });
  });

  it('counts as life in the account: the months start again and a near end goes', async () => {
    await give.execute(system, gift());
    const before = points.accounts.get(ALICE)!;
    points.accounts.set(ALICE, { ...before, endsAt: T0.add({ hours: 24 * 20 }) });
    clock.advance(Temporal.Duration.from({ hours: 24 }));
    await give.execute(system, gift({ referralId: id<'Referral'>(0x4f0) }));
    expect(points.accounts.get(ALICE)).toMatchObject({ activeAt: clock.now(), endsAt: null });
  });

  it('gives nothing to a buyer who was erased, and refuses what is no gift', async () => {
    await give.execute(system, gift());
    const closed = closeAccount(points.accounts.get(ALICE)!, T0).account;
    points.accounts.set(ALICE, closed);
    const next = gift({ referralId: id<'Referral'>(0x4f0) });
    expect(await give.execute(system, next)).toEqual({ ok: true, value: 'account-closed' });
    expect(points.accounts.get(ALICE)).toEqual(closed);
    for (const wrong of [{ points: 0 }, { points: 1.5 }, { side: 'x' }, { accountId: 'x' }]) {
      expect(await give.execute(system, gift(wrong as Partial<InviteGift>))).toEqual({
        ok: false,
        error: { code: 'validation.failed' },
      });
    }
  });
});
