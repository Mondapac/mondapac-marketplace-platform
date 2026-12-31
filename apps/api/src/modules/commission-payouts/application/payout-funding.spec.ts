import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id, Result } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { RecordingDocumentTasks } from '../../../../test/support/commission-document-fakes';
import { payoutStores } from '../../../../test/support/commission-payouts-fakes';
import {
  FakeAdminNames,
  FakeOrderLabels,
  FakeSellerNames,
  RecordingSecurityEvents,
} from '../../../../test/support/commission-payouts-dispute-fakes';
import {
  FixedPayoutPolicy,
  MARKET_CURRENCIES,
  MemoryPayoutFunding,
  MemoryPayouts,
  NetLedger,
  ScriptedAccess,
  ScriptedPayments,
  ScriptedPrerequisites,
} from '../../../../test/support/commission-payouts-payout-fakes';
import { FakeTaxTopics } from '../../../../test/support/fake-tax-topics';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { approve, approveSplit, BALANCE_TOO_LOW, openPayout, type Payout } from '../domain/payout';
import { weekdaysToMask, type PayoutWeekday } from '../domain/payout-terms';
import type { PayoutSetting } from '../domain/payout-settings';
import { ConfigCommissionPolicy } from '../infrastructure/config-commission-policy';
import { ConfigPayoutTermsPolicy } from '../infrastructure/config-payout-terms-policy';
import type { PayoutDependencies } from './payout-dependencies';
import { ownView, viewNextPayout } from './payout-seller-flow';
import { ReconcileInstructions } from './use-cases/reconcile-instructions.use-case';
import { RunPayouts } from './use-cases/run-payouts.use-case';
import { ViewPayoutFunding } from './use-cases/view-payout-funding.use-case';

// The platform's Stripe balance and the payouts (accounting 1.1; design 4.15), on both Market
// fixtures. The balance is read once in a run; what it does not cover waits in the order of the
// slots, nothing is cut, and what cannot be read sends nothing.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-10-14T10:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const ADMIN = id<'Account'>(0xad);
const seller = (n: number) => id<'Seller'>(0x50 + n);
const LIMIT = 500_000n;
const EVERY_DAY = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'] as const;
const FIXTURES = {
  AU: { zone: 'Australia/Sydney', currency: 'AUD', runAt: '2026-10-20T00:00:00Z' },
  ZZ: { zone: 'Asia/Tokyo', currency: 'JPY', runAt: '2026-10-15T06:00:00Z' },
} as const;

const must = <T>(result: Result<T, unknown>): T => {
  if (!result.ok) throw new Error(`expected ok, got ${JSON.stringify(result.error)}`);
  return result.value;
};

describe.each([['AU'], ['ZZ']] as const)('the platform balance in market %s', (code) => {
  const fixture = FIXTURES[code];
  const market = testMarketContext(code, 'default');
  const clock = new FixedClock(T0);
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const system = testCallContext(market, 'system', 'cpf-system-abcd');

  let stores: ReturnType<typeof payoutStores>;
  let payouts: MemoryPayouts;
  let ledger: NetLedger;
  let access: ScriptedAccess;
  let payments: ScriptedPayments;
  let funding: MemoryPayoutFunding;
  let security: RecordingSecurityEvents;
  let deps: PayoutDependencies;
  let numbers: number;

  beforeEach(() => {
    clock.set(Temporal.Instant.from(fixture.runAt));
    numbers = 0x1000;
    stores = payoutStores(new ConfigPayoutTermsPolicy(markets));
    payouts = new MemoryPayouts();
    ledger = new NetLedger();
    access = new ScriptedAccess();
    payments = new ScriptedPayments(
      (m) => MARKET_CURRENCIES[m.marketId]!,
      () => clock.now(),
    );
    const instruct = payments.instruct.bind(payments);
    payments.instruct = async (context, request) => {
      const answer = await instruct(context, request);
      return answer !== 'unavailable' && answer.kind === 'accepted'
        ? { kind: 'accepted', transferExecutionId: id<'TransferExecution'>((numbers += 1)) }
        : answer;
    };
    funding = new MemoryPayoutFunding();
    security = new RecordingSecurityEvents();
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      payouts,
      cursors: stores.cursors,
      funding,
      ledger: ledger.asRepository(),
      documents: new RecordingDocumentTasks(),
      anchors: stores.anchors,
      holds: stores.holds,
      terms: stores.terms,
      policy: new ConfigCommissionPolicy(markets, new FakeTaxTopics()),
      payoutPolicy: new FixedPayoutPolicy(
        { AU: 'Australia/Sydney', ZZ: 'Asia/Tokyo' },
        MARKET_CURRENCIES,
        LIMIT,
      ),
      access,
      prerequisites: new ScriptedPrerequisites(),
      payments,
      sellerNames: new FakeSellerNames(),
      orderLabels: new FakeOrderLabels(),
      adminNames: new FakeAdminNames(),
      securityEvents: security,
      stepUp: stores.stepUp,
      audit: { record: () => Promise.resolve() },
      ids: new SequenceIdGenerator(clock),
      clock,
    };
  });

  // --- fixtures ---------------------------------------------------------------------------------

  const addOrder = async (sellerId: Id<'Seller'>, net: bigint) => {
    const sellerOrderId = id<'SellerOrder'>((numbers += 1));
    ledger.set(sellerId, sellerOrderId, net);
    await stores.anchors.insertIfAbsent(market, {
      sellerOrderId,
      orderId: id<'Order'>(0x101),
      sellerId,
      deliveredAt: T0,
      source: 'carrier',
      holdDaysApplied: 7,
      eligibleAt: T0,
      recordedAt: T0,
    });
    return sellerOrderId;
  };
  /** A seller paid before, whose payouts go by themselves (or wait for an admin), owed `net`. */
  const addSeller = async (n: number, net: bigint, approvalMode: 'AUTO' | 'MANUAL' = 'AUTO') => {
    const sellerId = seller(n);
    access.eligibleSellers.add(sellerId);
    access.zonesBySeller.set(sellerId, { zone: fixture.zone, provisional: false });
    payments.ready.add(sellerId);
    await stores.cursors.ensure(market, sellerId, T0);
    setTerms(sellerId, approvalMode);
    const prior = await addOrder(sellerId, 10_000n);
    const items = [{ sellerOrderId: prior, amount: 10_000n }];
    const paid = openPayout({
      id: id<'Payout'>((numbers += 1)),
      sellerId,
      currency: fixture.currency,
      items,
      netted: 0n,
      approvalMode: 'AUTO',
      firstPayout: false,
      minimum: 1n,
      slotAt: T0,
      now: T0,
    });
    const transferExecutionId = id<'TransferExecution'>((numbers += 1));
    await payouts.insert(market, { ...paid, state: 'paid', transferExecutionId }, items);
    await addOrder(sellerId, net);
    return sellerId;
  };
  const setTerms = (
    sellerId: Id<'Seller'>,
    approvalMode: 'AUTO' | 'MANUAL',
    weekdays: readonly PayoutWeekday[] | null = null,
  ) => {
    const { sellerSettings } = stores;
    sellerSettings.rows = sellerSettings.rows.filter((row) => row.sellerId !== sellerId);
    sellerSettings.put(market, sellerId, {
      'payout-approval': approvalMode === 'MANUAL' ? 1 : 0,
      ...(weekdays === null ? {} : { 'payout-days': weekdaysToMask(weekdays) }),
    });
  };
  /** The payout days or terms of a seller move, as when an admin's change starts now. */
  const termsMove = (sellerId: Id<'Seller'>) =>
    stores.cursors.lookAgainAt(market, sellerId, clock.now(), clock.now());
  const later = (duration: Temporal.DurationLike) =>
    clock.advance(Temporal.Duration.from(duration));
  const run = async () => must(await new RunPayouts(gate, deps).execute(system, {}));
  const nextRun = async () => {
    later({ minutes: 15 });
    return run();
  };
  const reconcile = async () =>
    must(await new ReconcileInstructions(gate, deps).execute(system, {}));
  const has = (availableMinor: bigint, pendingMinor = 0n) => {
    payments.balance = { availableMinor, pendingMinor };
  };
  /** The seller's payouts since the paid one, the oldest first. */
  const made = (n: number): Payout[] =>
    [...payouts.rows.values()]
      .filter((row) => row.sellerId === seller(n) && !row.createdAt.equals(T0))
      .sort((a, b) => (a.id < b.id ? -1 : 1));
  const states = (n: number) => made(n).map((row) => row.state);
  const sentTo = () => payments.instructed.map(({ sellerId }) => sellerId);
  const approveOnly = async (n: number) => {
    const payout = made(n).at(-1)!;
    const approved = must(approve(payout, payout.transfer, ADMIN, clock.now()));
    expect(await payouts.change(market, payout, approved)).toBe(true);
    return approved;
  };
  const check = () => funding.rows.get(`${market.marketId}:${fixture.currency}`)!;
  const fundingAlerts = () =>
    security.events
      .filter((event) => event.type === 'commission-payouts.payout.funding-alert')
      .map((event) => (event.payload as { reason: string }).reason);
  const cursor = async (n: number) => (await stores.cursors.find(market, seller(n)))!;

  // --- enough -----------------------------------------------------------------------------------

  it('reads the balance once, sends what it covers to the last unit, and alerts nobody', async () => {
    await addSeller(1, 30_000n);
    await addSeller(2, 20_000n);
    has(50_000n, 7_000n);
    expect(await run()).toMatchObject({ instructed: 2, waitingForBalance: 0, alerts: 0 });
    expect(payments.balanceReads).toBe(1);
    expect(check()).toMatchObject({
      outcome: 'enough',
      availableMinor: 50_000n,
      pendingMinor: 7_000n,
      neededMinor: 50_000n,
      waitingMinor: 0n,
      waitingCount: 0,
    });
    expect(fundingAlerts()).toEqual([]);
  });

  // --- short ------------------------------------------------------------------------------------

  it('leaves a payout the balance does not cover unmade, and pays it when the money is there', async () => {
    await addSeller(1, 30_000n);
    has(29_999n);
    const before = await cursor(1);
    expect(await run()).toMatchObject({ created: 0, waitingForBalance: 1, alerts: 1 });
    expect(payments.instructed).toEqual([]);
    expect(states(1)).toEqual([]);
    expect(check()).toMatchObject({
      outcome: 'short',
      availableMinor: 29_999n,
      neededMinor: 30_000n,
      waitingMinor: 30_000n,
      waitingCount: 1,
    });
    // The slot is not answered, so nothing is lost and the seller keeps its place.
    expect((await cursor(1)).lastSlotAt.equals(before.lastSlotAt)).toBe(true);
    expect((await cursor(1)).blockReason).toBeNull();

    has(30_000n);
    expect(await nextRun()).toMatchObject({ created: 1, instructed: 1, waitingForBalance: 0 });
    expect(states(1)).toEqual(['instructed']);
    expect(check().outcome).toBe('enough');
    await nextRun();
    expect(payments.instructed).toHaveLength(1);
  });

  it('is a queue: a smaller payout behind one that does not fit never overtakes it', async () => {
    await addSeller(1, 40_000n);
    await addSeller(2, 60_000n);
    await addSeller(3, 5_000n);
    has(70_000n);
    await run();
    expect(sentTo()).toEqual([seller(1)]);
    expect(check()).toMatchObject({
      neededMinor: 105_000n,
      waitingMinor: 65_000n,
      waitingCount: 2,
    });
    // The money that comes in goes to the one that waits, not to the one it would fit first.
    has(20_000n);
    await nextRun();
    expect(sentTo()).toEqual([seller(1)]);
    has(65_000n);
    await nextRun();
    expect(sentTo()).toEqual([seller(1), seller(2), seller(3)]);
  });

  it('keeps an approved payout approved, and puts it in the queue by its slot', async () => {
    await addSeller(1, 30_000n, 'MANUAL');
    await run();
    const approved = await approveOnly(1);
    has(0n);
    expect(await nextRun()).toMatchObject({ waitingForBalance: 1, instructed: 0 });
    expect(made(1)).toMatchObject([{ state: 'approved', version: approved.version }]);

    // A seller whose slot comes two days later waits behind it, also when only that one would fit.
    const since = clock.now();
    later({ hours: 48 });
    setTerms(await addSeller(2, 20_000n), 'AUTO', EVERY_DAY);
    await stores.cursors.save(
      market,
      seller(2),
      { ...(await cursor(2)), lastSlotAt: since, evaluatedAt: T0 },
      since,
    );
    has(25_000n);
    await run();
    expect(payments.instructed).toEqual([]);
    expect(check()).toMatchObject({ waitingCount: 2, waitingMinor: 50_000n });
    has(50_000n);
    await nextRun();
    expect(sentTo()).toEqual([seller(1), seller(2)]);
  });

  it('puts a seller who has waited since an earlier slot before a payout approved for a later one', async () => {
    await addSeller(1, 30_000n);
    has(0n);
    await run();
    later({ hours: 7 * 24 });
    await addSeller(2, 20_000n, 'MANUAL');
    await stores.cursors.save(
      market,
      seller(2),
      { ...(await cursor(2)), lastSlotAt: (await cursor(1)).nextSlotAt!, evaluatedAt: T0 },
      clock.now(),
    );
    await run();
    await approveOnly(2);
    has(30_000n);
    await nextRun();
    expect(sentTo()).toEqual([seller(1)]);
    expect(states(2)).toEqual(['approved']);
  });

  it('does not let a permitted transfer above the limit hold everyone else', async () => {
    await addSeller(1, 600_000n, 'MANUAL');
    // Made as the run makes it, then approved with a reason.
    await run();
    const part = made(1)[0]!;
    await payouts.change(market, part, {
      ...must(approve(part, part.transfer, ADMIN, clock.now())),
      aboveLimitReason: 'order-checked',
    });
    await addSeller(2, 20_000n);
    has(100_000n);
    await nextRun();
    expect(sentTo()).toEqual([seller(2)]);
    expect(states(1)).toEqual(['approved']);
    // The 80,000 that is left does not pay it: 520,000 must be added.
    expect(check()).toMatchObject({
      outcome: 'short',
      waitingMinor: 600_000n,
      waitingCount: 1,
      missingMinor: 520_000n,
      aboveLimit: { payoutId: part.id, amountMinor: 600_000n, count: 1 },
    });

    // A smaller one that waits too: the amount covers both.
    await addSeller(3, 90_000n);
    has(80_000n);
    await nextRun();
    expect(check()).toMatchObject({ waitingCount: 2, missingMinor: 610_000n });
    has(80_000n + 610_000n);
    await nextRun();
    expect(states(1)).toEqual(['instructed']);
    expect(states(3)).toEqual(['instructed']);
    expect(check()).toMatchObject({ outcome: 'enough', missingMinor: null, aboveLimit: null });
  });

  it('names the transfer above the limit, but no amount to add, while the balance is unread', async () => {
    await addSeller(1, 600_000n, 'MANUAL');
    await run();
    const part = made(1)[0]!;
    await payouts.change(market, part, {
      ...must(approve(part, part.transfer, ADMIN, clock.now())),
      aboveLimitReason: 'order-checked',
    });
    payments.balance = 'unavailable';
    await nextRun();
    expect(check()).toMatchObject({
      outcome: 'unreadable',
      missingMinor: null,
      aboveLimit: { payoutId: part.id, count: 1 },
    });
  });

  it('takes off what is being sent and has no answer yet', async () => {
    await addSeller(1, 30_000n);
    has(50_000n);
    payments.instructAnswer = 'unavailable';
    await run();
    expect(states(1)).toEqual(['instructing']);
    payments.instructAnswer = { kind: 'accepted', transferExecutionId: '' };
    await addSeller(2, 30_000n);
    expect(await nextRun()).toMatchObject({ instructed: 0, waitingForBalance: 1 });
    expect(states(2)).toEqual([]);
  });

  it('gives the money of a payout refused for the seller to the next one', async () => {
    await addSeller(1, 30_000n);
    await addSeller(2, 30_000n);
    has(30_000n);
    const instruct = payments.instruct.bind(payments);
    payments.instruct = (context, request) =>
      request.sellerId === seller(1)
        ? Promise.resolve({ kind: 'refused', code: 'payments.transfer.cooling-off' })
        : instruct(context, request);
    expect(await run()).toMatchObject({ notSent: 1, instructed: 1, waitingForBalance: 0 });
    // Refused for a reason of the seller's: the slot is answered as before.
    await nextRun();
    expect(made(1)).toHaveLength(1);
  });

  it('checks a waiting payout again before it goes: terms, holds and amounts of that day', async () => {
    await addSeller(1, 30_000n);
    has(0n);
    await run();
    setTerms(seller(1), 'MANUAL');
    has(100_000n);
    await nextRun();
    expect(states(1)).toEqual(['awaiting-approval']);
    expect(payments.instructed).toEqual([]);
  });

  it('voids an approved payout that waited when the payout account changed since', async () => {
    await addSeller(1, 30_000n, 'MANUAL');
    await run();
    await approveOnly(1);
    has(0n);
    await nextRun();
    later({ hours: 1 });
    payments.accountChanges.set(seller(1), clock.now());
    has(100_000n);
    await nextRun();
    expect(made(1)[0]).toMatchObject({ state: 'voided', outcomeCode: 'voided.account-changed' });
    expect(payments.instructed).toEqual([]);
  });

  it('starts no new payout past the approved ones it has not read', async () => {
    for (let n = 0; n < 101; n += 1) {
      const sellerId = id<'Seller'>(0x9000 + n);
      const items = [{ sellerOrderId: id<'SellerOrder'>(0xa000 + n), amount: 10_000n }];
      const payout = openPayout({
        id: id<'Payout'>(0xb000 + n),
        sellerId,
        currency: fixture.currency,
        items,
        netted: 0n,
        approvalMode: 'MANUAL',
        firstPayout: false,
        minimum: 1n,
        slotAt: T0,
        now: T0,
      });
      await payouts.insert(market, must(approve(payout, 10_000n, ADMIN, clock.now())), items);
      ledger.set(sellerId, items[0]!.sellerOrderId, 10_000n);
      access.eligibleSellers.add(sellerId);
      payments.ready.add(sellerId);
      await stores.cursors.ensure(market, sellerId, T0);
      const at = clock.now();
      await stores.cursors.save(
        market,
        sellerId,
        {
          ...(await stores.cursors.find(market, sellerId))!,
          nextSlotAt: at.add({ hours: 24 }),
          evaluatedAt: at,
        },
        at,
      );
    }
    await addSeller(1, 20_000n);
    expect(await run()).toMatchObject({ instructed: 100, evaluated: 0 });
    expect(await nextRun()).toMatchObject({ instructed: 2, evaluated: 1 });
  });

  // --- unreadable -------------------------------------------------------------------------------

  it.each([['no answer'], ['another currency'], ['an error']])(
    'sends nothing on %s, and says so instead of zero',
    async (what) => {
      await addSeller(1, 30_000n);
      await addSeller(2, 30_000n, 'MANUAL');
      await run();
      expect(sentTo()).toEqual([seller(1)]);
      await approveOnly(2);
      await addSeller(3, 10_000n);
      const read = payments.platformBalance.bind(payments);
      payments.platformBalance = async (context) => {
        if (what === 'an error') throw new Error('no connection');
        const balance = await read(context);
        return what === 'no answer' || balance === 'unavailable'
          ? 'unavailable'
          : { ...balance, currency: 'NZD' };
      };
      expect(await nextRun()).toMatchObject({ instructed: 0, waitingForBalance: 2, alerts: 1 });
      expect(sentTo()).toEqual([seller(1)]);
      expect(states(2)).toEqual(['approved']);
      expect(check()).toMatchObject({
        outcome: 'unreadable',
        availableMinor: null,
        pendingMinor: null,
        waitingCount: 2,
      });
      expect(fundingAlerts()).toEqual(['balance-unreadable']);
    },
  );

  it('still settles by netting and asks for approvals while the balance cannot be read', async () => {
    await addSeller(1, 30_000n, 'MANUAL');
    payments.balance = 'unavailable';
    expect(await run()).toMatchObject({ created: 1, waitingForBalance: 0, alerts: 0 });
    expect(states(1)).toEqual(['awaiting-approval']);
    expect(fundingAlerts()).toEqual([]);
    expect(check()).toMatchObject({ outcome: 'unreadable', waitingCount: 0 });
  });

  // --- alerts -----------------------------------------------------------------------------------

  it('alerts once in four hours for each kind of trouble, also when the kinds alternate', async () => {
    await addSeller(1, 30_000n);
    has(0n);
    await run();
    payments.balance = 'unavailable';
    await nextRun();
    has(0n);
    await nextRun();
    payments.balance = 'unavailable';
    await nextRun();
    expect(fundingAlerts()).toEqual(['balance-short', 'balance-unreadable']);
    has(0n);
    later({ hours: 3 });
    await nextRun();
    expect(fundingAlerts()).toEqual(['balance-short', 'balance-unreadable', 'balance-short']);
  });

  it('reports the job as failed when the check cannot be written', async () => {
    await addSeller(1, 30_000n);
    has(0n);
    funding.save = () => Promise.reject(new Error('no connection'));
    await expect(run()).rejects.toThrow('raised no alert');
  });

  // --- refused by Stripe all the same -----------------------------------------------------------

  it('stops the run at a refusal for lack of balance, pauses an hour, and pays the same slot then', async () => {
    await addSeller(1, 30_000n);
    await addSeller(2, 20_000n);
    has(100_000n);
    payments.instructAnswer = { kind: 'refused', code: BALANCE_TOO_LOW };
    expect(await run()).toMatchObject({ notSent: 1, instructed: 0, waitingForBalance: 2 });
    expect(sentTo()).toEqual([seller(1)]);
    expect(made(1)).toMatchObject([{ state: 'not-sent', outcomeCode: BALANCE_TOO_LOW }]);
    expect((await cursor(1)).blockReason).toBeNull();
    expect(fundingAlerts()).toEqual(['balance-short']);
    // No alert of the seller's kind beside it.
    expect(security.events.map((event) => event.type)).toEqual([
      'commission-payouts.payout.funding-alert',
    ]);

    payments.instructAnswer = { kind: 'accepted', transferExecutionId: '' };
    await nextRun();
    await nextRun();
    await nextRun();
    expect(sentTo()).toEqual([seller(1)]);
    await nextRun();
    // In the queue as before, each once.
    expect(sentTo()).toEqual([seller(1), seller(1), seller(2)]);
    expect(states(1)).toEqual(['not-sent', 'instructed']);
    expect(made(1)[1]!.slotAt.equals(made(1)[0]!.slotAt)).toBe(true);
    await nextRun();
    expect(payments.instructed).toHaveLength(3);
  });

  it('keeps the place of a seller who waited since an earlier slot when Stripe refuses it', async () => {
    await addSeller(1, 30_000n);
    has(0n);
    await run();
    const since = (await cursor(1)).nextSlotAt!;
    // A week later the second seller's slot comes, and Stripe refuses the first one's transfer.
    later({ hours: 7 * 24 });
    await addSeller(2, 20_000n);
    await stores.cursors.save(
      market,
      seller(2),
      {
        ...(await cursor(2)),
        lastSlotAt: clock.now().subtract({ hours: 24 * 6 }),
        evaluatedAt: T0,
      },
      T0,
    );
    has(100_000n);
    payments.instructAnswer = { kind: 'refused', code: BALANCE_TOO_LOW };
    await run();
    expect(sentTo()).toEqual([seller(1)]);
    expect((await cursor(1)).nextSlotAt!.equals(since)).toBe(true);
    // Only one of them can be paid then: the one who has waited longest.
    payments.instructAnswer = { kind: 'accepted', transferExecutionId: '' };
    has(30_000n);
    later({ hours: 1 });
    await run();
    expect(sentTo()).toEqual([seller(1), seller(1)]);
    expect(states(2)).toEqual([]);
  });

  it('keeps the place of a waiting seller whose terms change', async () => {
    await addSeller(1, 30_000n);
    has(0n);
    await run();
    const since = (await cursor(1)).nextSlotAt!;
    later({ hours: 7 * 24 });
    await termsMove(seller(1));
    await run();
    expect((await cursor(1)).nextSlotAt!.equals(since)).toBe(true);
  });

  // --- terms that change while a payout waits (commission settings PR 3) ------------------------

  describe('terms that change while a payout waits', () => {
    const put = (numbers: Partial<Record<PayoutSetting, number>>, startsAt: Temporal.Instant) =>
      stores.sellerSettings.put(market, seller(1), numbers, startsAt);
    const DAY = { hours: 24 };
    const estimate = async () => {
      const actor = testAuthenticatedActor(market, {
        accountId: id<'Account'>(0x5e),
        sessionId: id<'Session'>(0x5f),
        population: 'seller',
        sellerId: seller(1),
      });
      return must(await viewNextPayout(deps, testCallContext(market, actor, 'cpf-seller-abcd')));
    };

    it('does not hold a higher minimum against a payout that waited for money', async () => {
      await addSeller(1, 30_000n);
      has(0n);
      await run();
      const place = (await cursor(1)).nextSlotAt!;
      put({ 'payout-minimum': 40_000 }, clock.now().add(DAY));
      // A later slot has come, under the higher minimum.
      later({ hours: 8 * 24 });
      expect(await run()).toMatchObject({ waitingForBalance: 1, blocked: 0 });
      expect(await estimate()).toMatchObject({ slotAt: clock.now(), blockReason: null });
      has(30_000n);
      expect(await nextRun()).toMatchObject({ instructed: 1 });
      expect(made(1)).toMatchObject([{ slotAt: place, minimum: code === 'AU' ? 5_000n : 3_000n }]);
    });

    it('gives a payout that waited a lower minimum of the newest slot', async () => {
      const paused = await addSeller(1, 30_000n);
      stores.sellerSettings.put(market, paused, { 'payout-minimum': 40_000 });
      has(0n);
      clock.set(clock.now().subtract({ hours: 20 }));
      const start = clock.now().add({ hours: 20 + 24 });
      put({ 'payout-minimum': 20_000 }, start);
      // Nothing ran at the first slot: the run answers it with the one a week later.
      clock.set(start.add({ hours: 7 * 24 }));
      expect(await run()).toMatchObject({ waitingForBalance: 1, blocked: 0 });
    });

    it('pays a slot that opened again after the payout days changed, and at its own place', async () => {
      await addSeller(1, 30_000n);
      has(30_000n);
      payments.instructAnswer = { kind: 'refused', code: BALANCE_TOO_LOW };
      await run();
      const { slotAt } = made(1)[0]!;
      expect(states(1)).toEqual(['not-sent']);
      const days = weekdaysToMask([code === 'AU' ? 'FRI' : 'SAT']);
      put({ 'payout-days': days }, clock.now().add({ minutes: 30 }));
      await termsMove(seller(1));
      payments.instructAnswer = { kind: 'accepted', transferExecutionId: '' };
      later({ hours: 1 });
      expect((await estimate()).slotAt).toEqual(clock.now());
      expect(await run()).toMatchObject({ instructed: 1 });
      expect(made(1)[1]).toMatchObject({ slotAt, state: 'instructed' });
      expect(await nextRun()).toMatchObject({ created: 0 });
    });

    it('asks an admin about a slot that opened again once approval is asked for', async () => {
      await addSeller(1, 30_000n);
      payments.instructAnswer = { kind: 'refused', code: BALANCE_TOO_LOW };
      await run();
      put({ 'payout-approval': 1 }, clock.now().add({ minutes: 30 }));
      payments.instructAnswer = { kind: 'accepted', transferExecutionId: '' };
      later({ hours: 1 });
      await run();
      expect(states(1)).toEqual(['not-sent', 'awaiting-approval']);
    });

    it('judges a slot that opened again by its own minimum when the next slot has come too', async () => {
      await addSeller(1, 30_000n);
      payments.instructAnswer = { kind: 'refused', code: BALANCE_TOO_LOW };
      await run();
      put({ 'payout-minimum': 40_000 }, clock.now().add(DAY));
      payments.instructAnswer = { kind: 'accepted', transferExecutionId: '' };
      later({ hours: 8 * 24 });
      expect(await estimate()).toMatchObject({ slotAt: clock.now(), blockReason: null });
      expect(await run()).toMatchObject({ instructed: 1 });
    });

    it('shows when a slot that opened again and is held back is looked at', async () => {
      await addSeller(1, 30_000n);
      payments.instructAnswer = { kind: 'refused', code: BALANCE_TOO_LOW };
      await run();
      payments.ready.clear();
      later({ hours: 1 });
      await run();
      expect((await estimate()).slotAt).toEqual(clock.now().add({ hours: 1 }));
    });

    it('closes a slot that opened again when nothing is due for it, and pays nothing between slots', async () => {
      await addSeller(1, 30_000n);
      payments.instructAnswer = { kind: 'refused', code: BALANCE_TOO_LOW };
      await run();
      payments.instructAnswer = { kind: 'accepted', transferExecutionId: '' };
      put({ 'payout-minimum': 40_000 }, clock.now().add(DAY));
      const [[order]] = [[...payouts.itemRows.values()].at(-1)!];
      ledger.set(seller(1), order!.sellerOrderId, 1_000n);
      later({ hours: 1 });
      expect(await run()).toMatchObject({ created: 0, blocked: 1 });
      await addOrder(seller(1), 20_000n);
      await termsMove(seller(1));
      expect(await nextRun()).toMatchObject({ created: 0, blocked: 0 });
    });

    it('does not take the start of other payout days for a slot', async () => {
      await addSeller(1, 30_000n);
      await run();
      await addOrder(seller(1), 9_000n);
      const start = clock.now().add({ hours: 2 });
      const days = weekdaysToMask([code === 'AU' ? 'FRI' : 'SAT']);
      put({ 'payout-days': days }, start);
      await stores.cursors.lookAgainAt(market, seller(1), start, clock.now());
      clock.set(start.add({ minutes: 1 }));
      const { slotAt } = await estimate();
      expect(Temporal.Instant.compare(slotAt!, clock.now().add({ hours: 12 }))).toBe(1);
    });

    it('ends an approval by the payout days that hold then', async () => {
      setTerms(await addSeller(1, 30_000n), 'MANUAL');
      await run();
      has(0n);
      await approveOnly(1);
      put({ 'payout-days': weekdaysToMask(EVERY_DAY) }, clock.now().add({ hours: 12 }));
      later({ hours: 23 });
      await run();
      expect(states(1)[0]).toBe('approved');
      later({ hours: 26 });
      await run();
      expect(made(1)[0]!.outcomeCode).toBe('voided.approval-expired');
    });
  });

  it('looks at a seller whose slot is not known after those who wait', async () => {
    await addSeller(1, 30_000n);
    await addSeller(2, 30_000n);
    has(0n);
    await run();
    const unknown = { ...(await cursor(1)), nextSlotAt: null, evaluatedAt: null };
    stores.cursors.rows.set(`${market.marketId}:${seller(1)}`, unknown);
    has(30_000n);
    await nextRun();
    expect(sentTo()).toEqual([seller(2)]);
  });

  it('reaches the sellers behind a hundred that cannot be worked out', async () => {
    for (let n = 1; n <= 101; n += 1) await addSeller(n, 30_000n);
    const zones = access.zones.bind(access);
    const all = [...access.zonesBySeller.keys()];
    access.zones = (context, ids) =>
      ids[0] === all.at(-1) ? zones(context, ids) : Promise.resolve('unavailable');
    expect(await run()).toMatchObject({ skipped: 100, instructed: 1 });
  });

  it('keeps the place of a seller whose old payout ends at the turn of another seller', async () => {
    const waited = await addSeller(3, 30_000n, 'MANUAL');
    await run();
    const { slotAt } = await approveOnly(3);
    has(0n);
    later({ hours: 1 });
    await run();
    clock.set(slotAt.add({ hours: 7 * 24 }));
    setTerms(waited, 'AUTO');
    for (const n of [1, 3, 4]) {
      if (n !== 3) await addSeller(n, 30_000n);
      const row = { ...(await cursor(n)), lastSlotAt: slotAt, nextSlotAt: clock.now() };
      // Set anew, so that the run takes them in this order.
      stores.cursors.rows.delete(`${market.marketId}:${seller(n)}`);
      stores.cursors.rows.set(`${market.marketId}:${seller(n)}`, row);
    }
    has(60_000n);
    expect(await run()).toMatchObject({ voided: 1, skipped: 0, instructed: 2 });
    expect(sentTo()).toEqual([seller(1), waited]);
  });

  it.each([['amount-changed'], ['account-changed']])(
    'works an approved payout out again at once when it is voided while it waits (%s)',
    async (why) => {
      const sellerId = await addSeller(1, 30_000n, 'MANUAL');
      await run();
      const first = await approveOnly(1);
      has(0n);
      later({ hours: 48 });
      await run();
      if (why === 'account-changed') payments.accountChanges.set(sellerId, clock.now());
      else
        ledger.set(
          sellerId,
          payouts.itemRows.get(`${market.marketId}:${first.id}`)![0]!.sellerOrderId,
          29_000n,
        );
      await nextRun();
      expect(made(1)).toMatchObject([
        { state: 'voided', outcomeCode: `voided.${why}` },
        {
          state: 'awaiting-approval',
          transfer: why === 'account-changed' ? 30_000n : 29_000n,
          slotAt: first.slotAt,
        },
      ]);
    },
  );

  it('takes a payout off that the reconcile job settles between the two reads', async () => {
    await addSeller(1, 30_000n);
    payments.instructAnswer = 'unavailable';
    await run();
    const sent = made(1)[0]!;
    await addSeller(2, 20_000n);
    // The balance is read before the transfer left, the payout is settled right after.
    has(40_000n);
    const read = payments.platformBalance.bind(payments);
    payments.platformBalance = async (context) => {
      const transferExecutionId = id<'TransferExecution'>((numbers += 1));
      await payouts.change(market, sent, {
        ...sent,
        state: 'instructed',
        transferExecutionId,
        version: sent.version + 1,
      });
      return read(context);
    };
    payments.instructAnswer = { kind: 'accepted', transferExecutionId: '' };
    expect(await nextRun()).toMatchObject({ instructed: 0, waitingForBalance: 1 });
  });

  describe('a payout whose key was fenced', () => {
    const fenced = async () => {
      await addSeller(1, 30_000n);
      payments.instructAnswer = 'unavailable';
      await run();
      payments.instructAnswer = { kind: 'accepted', transferExecutionId: '' };
      payments.instructed.length = 0;
      later({ minutes: 6 });
      payments.balance = 'unavailable';
      await reconcile();
      later({ minutes: 15 });
      payments.abandonAnswer = { kind: 'still-abandoned' };
      await reconcile();
      has(100_000n);
      const payout = made(1)[0]!;
      expect(payout).toMatchObject({ state: 'not-sent', outcomeCode: 'payout-unwound' });
      const found = (state: 'executed' | 'failed' | 'sending' | 'abandoned') =>
        payments.transfers.set(payout.id, {
          instructionKey: payout.id,
          state,
          transferExecutionId: null,
          amountMinor: payout.transfer,
          currency: payout.currency,
        });
      return { found };
    };

    it.each([['executed'], ['failed'], ['sending']] as const)(
      'is not made again at once when its transfer shows up after all (%s)',
      async (state) => {
        const { found } = await fenced();
        found(state);
        await nextRun();
        expect(states(1)).toEqual(['not-sent']);
        expect(payments.instructed).toEqual([]);
        // As every payout that was not sent: the next slot, when a person has seen the alert.
        expect(Temporal.Instant.compare((await cursor(1)).nextSlotAt!, clock.now())).toBe(1);
      },
    );

    it('waits while payments does not say, and is made again when the key is still fenced', async () => {
      const { found } = await fenced();
      payments.lookupUnavailable = true;
      expect(await nextRun()).toMatchObject({ skipped: 1, created: 0 });
      payments.lookupUnavailable = false;
      found('abandoned');
      await nextRun();
      expect(states(1)).toEqual(['not-sent', 'instructed']);
    });
  });

  it('looks up every fenced payout of the slot, not only the newest', async () => {
    const sellerId = await addSeller(1, 30_000n);
    payments.instructAnswer = 'unavailable';
    await run();
    payments.instructAnswer = { kind: 'accepted', transferExecutionId: '' };
    const lost = made(1)[0]!;
    const ended = {
      ...lost,
      state: 'not-sent' as const,
      outcomeCode: 'payout-unwound',
      version: lost.version + 1,
    };
    await payouts.change(market, lost, ended);
    // The slot is paid again, by a payout that waits for an admin and is then cancelled.
    setTerms(sellerId, 'MANUAL');
    has(100_000n);
    await termsMove(sellerId);
    await nextRun();
    await approveOnly(1);
    payments.accountChanges.set(sellerId, clock.now().add({ minutes: 1 }));
    payments.transfers.set(lost.id, {
      instructionKey: lost.id,
      state: 'executed',
      transferExecutionId: null,
      amountMinor: lost.transfer,
      currency: lost.currency,
    });
    await nextRun();
    await nextRun();
    expect(states(1)).toEqual(['not-sent', 'voided']);
    expect(payments.instructed).toHaveLength(1);

    // A new slot does not pay it a second time either, although no approval is needed any more.
    setTerms(sellerId, 'AUTO');
    later({ hours: 7 * 24 });
    await run();
    expect(security.events.at(-1)).toMatchObject({
      type: 'commission-payouts.payout.alert',
      payload: { sellerId, reason: 'transfer-unmatched' },
    });
    later({ hours: 1 });
    await run();
    expect(states(1)).toEqual(['not-sent', 'voided']);
    expect(payments.instructed).toHaveLength(1);

    // Posted as money the seller owes, it is settled against what is due.
    const late = id<'TransferExecution'>(0x77);
    await payouts.postLateTransfer(market, made(1)[0]!, late, clock.now());
    later({ hours: 1 });
    await run();
    // The payout account changed since: an admin looks first, then it is settled.
    expect(states(1)).toEqual(['not-sent', 'voided']);
    const released = await stores.holds.releaseBySource(market, 'admin-review', late, {
      releasedAt: clock.now(),
      releasedBy: null,
      reason: 'review-complete',
    });
    expect(released).toHaveLength(1);
    later({ hours: 1 });
    await run();
    expect(states(1)).toEqual(['not-sent', 'voided', 'settled-by-netting']);
    expect(payments.instructed).toHaveLength(1);
  });

  it('does not send an approved payout while the transfer of the one before it is in doubt', async () => {
    const sellerId = await addSeller(1, 30_000n);
    payments.instructAnswer = 'unavailable';
    await run();
    payments.instructAnswer = { kind: 'accepted', transferExecutionId: '' };
    payments.instructed.length = 0;
    const lost = made(1)[0]!;
    const ended = {
      ...lost,
      state: 'not-sent' as const,
      outcomeCode: 'payout-unwound',
      version: lost.version + 1,
    };
    await payouts.change(market, lost, ended);
    setTerms(sellerId, 'MANUAL');
    has(100_000n);
    await termsMove(sellerId);
    await nextRun();
    await approveOnly(1);
    const found = (state: 'executed' | 'failed') =>
      payments.transfers.set(lost.id, {
        instructionKey: lost.id,
        state,
        transferExecutionId: null,
        amountMinor: lost.transfer,
        currency: lost.currency,
      });
    found('executed');
    // It waits for an answer, not for money, so it is not in the queue for it.
    expect(await nextRun()).toMatchObject({ instructed: 0, waitingForBalance: 0 });
    payments.lookupUnavailable = true;
    expect(await nextRun()).toMatchObject({ instructed: 0, skipped: 1 });
    payments.lookupUnavailable = false;
    expect(states(1)).toEqual(['not-sent', 'approved']);
    // The transfer failed after all: nothing was sent, and the approval stands.
    found('failed');
    await nextRun();
    expect(states(1)).toEqual(['not-sent', 'instructed']);
    expect(payments.instructed).toHaveLength(1);
  });

  it('keeps the slot open when the parts made for a reopened slot are cancelled', async () => {
    const sellerId = await addSeller(1, 400_000n);
    payments.instructAnswer = { kind: 'refused', code: BALANCE_TOO_LOW };
    await run();
    payments.instructAnswer = { kind: 'accepted', transferExecutionId: '' };
    const { slotAt } = made(1)[0]!;
    // More is owed by the time the slot is worked out again: it goes in parts.
    const more = await addOrder(sellerId, 300_000n);
    later({ hours: 1 });
    await run();
    expect(states(1)).toEqual(['not-sent', 'awaiting-approval', 'queued']);
    ledger.set(sellerId, more, 200_000n);
    await nextRun();
    expect(made(1).slice(1)).toMatchObject([
      { state: 'voided', outcomeCode: 'voided.amount-changed' },
      { state: 'voided', outcomeCode: 'voided.split-stopped' },
      { state: 'awaiting-approval', slotAt },
      { state: 'queued', slotAt },
    ]);
  });

  it('asks an admin at the next slot, not at once, when parts planned after missed slots are refused', async () => {
    const sellerId = await addSeller(1, 600_000n, 'MANUAL');
    later({ hours: 21 * 24 });
    await run();
    const [part] = made(1);
    const [approved] = must(approveSplit([part!], 600_000n, 'order-checked', ADMIN, clock.now()));
    await payouts.change(market, part!, approved!);
    payments.instructAnswer = { kind: 'refused', code: 'payments.transfer.cooling-off' };
    has(1_000_000n);
    await nextRun();
    await nextRun();
    expect(states(1)).toEqual(['not-sent']);
    clock.set((await stores.cursors.find(market, sellerId))!.nextSlotAt!);
    await run();
    expect(states(1)).toEqual(['not-sent', 'awaiting-approval']);
  });

  // --- an approval that was not used -----------------------------------------------------------

  describe('an approval that was not used by the next slot', () => {
    const DAY = { hours: 24 };
    /** Approved while there is no money; the approval ends a week after the slot it was given for. */
    const waiting = async () => {
      setTerms(await addSeller(1, 30_000n), 'MANUAL', [code === 'AU' ? 'TUE' : 'THU']);
      await run();
      has(0n);
      await approveOnly(1);
      await nextRun();
      const payout = made(1)[0]!;
      const next = (await cursor(1)).nextSlotAt!;
      return { payout, next };
    };

    it('ends at the slot, sends nothing although the money is there, and asks again at once', async () => {
      const { payout, next } = await waiting();
      clock.set(next.subtract({ minutes: 1 }));
      await run();
      expect(states(1)).toEqual(['approved']);

      has(100_000n);
      clock.set(next);
      expect(await run()).toMatchObject({ voided: 1, created: 1, instructed: 0 });
      expect(made(1)).toMatchObject([
        { id: payout.id, state: 'voided', outcomeCode: 'voided.approval-expired' },
        { state: 'awaiting-approval', approval: null, slotAt: payout.slotAt, transfer: 30_000n },
      ]);
      expect(payments.instructed).toEqual([]);

      await approveOnly(1);
      await nextRun();
      expect(states(1)).toEqual(['voided', 'instructed']);
      expect(payments.instructed).toHaveLength(1);
    });

    it('holds for a day at least when the seller is paid every day', async () => {
      setTerms(await addSeller(1, 30_000n), 'MANUAL', EVERY_DAY);
      await run();
      has(0n);
      clock.set((await cursor(1)).nextSlotAt!.subtract({ minutes: 5 }));
      await approveOnly(1);
      await nextRun();
      expect(states(1)).toEqual(['approved']);
      later(DAY);
      await run();
      expect(made(1)[0]!.outcomeCode).toBe('voided.approval-expired');
    });

    it.each([['terms'], ['zone']])(
      'decides nothing and sends nothing while the %s cannot be read',
      async (what) => {
        const { next } = await waiting();
        clock.set(next);
        has(100_000n);
        const zones = access.zones.bind(access);
        const read = deps.terms.read.bind(deps.terms);
        if (what === 'zone') access.zones = () => Promise.resolve('unavailable');
        else {
          deps.terms.read = () => Promise.resolve(null);
        }
        await run();
        if (what === 'terms') {
          expect(security.events.at(-1)).toMatchObject({
            payload: { reason: 'terms-unavailable' },
          });
        }
        expect(states(1)).toEqual(['approved']);
        expect(payments.instructed).toEqual([]);
        access.zones = zones;
        deps.terms.read = read;
        later({ hours: 1 });
        await run();
        expect(states(1)).toEqual(['voided', 'awaiting-approval']);
      },
    );

    it('ends after a day for a seller who has no approved zone any more', async () => {
      const { payout } = await waiting();
      access.zonesBySeller.delete(payout.sellerId);
      clock.set(payout.approval!.approvedAt.add(DAY).subtract({ minutes: 1 }));
      await run();
      expect(states(1)).toEqual(['approved']);
      later({ minutes: 1 });
      await run();
      expect(made(1)).toMatchObject([{ state: 'voided', outcomeCode: 'voided.approval-expired' }]);
    });

    it('ends for every part still to go, also one permitted above the limit', async () => {
      const sellerId = await addSeller(1, 600_000n, 'MANUAL');
      await addOrder(sellerId, 40_000n);
      await run();
      const parts = made(1);
      expect(parts).toHaveLength(2);
      const approved = must(approveSplit(parts, 640_000n, 'order-checked', ADMIN, clock.now()));
      for (const [i, part] of parts.entries()) await payouts.change(market, part, approved[i]!);
      has(0n);
      await nextRun();
      expect(states(1)).toEqual(['approved', 'queued']);
      has(1_000_000n);
      later({ hours: 7 * 24 });
      await run();
      expect(made(1)).toMatchObject([
        { state: 'voided', outcomeCode: 'voided.approval-expired' },
        { state: 'voided', outcomeCode: 'voided.split-stopped' },
        { state: 'awaiting-approval', approval: null, slotAt: parts[0]!.slotAt },
        { state: 'queued', approval: null, slotAt: parts[0]!.slotAt },
      ]);
      expect(payments.instructed).toEqual([]);
    });

    it('keeps the place of a split that is planned again when the seller was not due yet', async () => {
      const sellerId = await addSeller(1, 600_000n, 'MANUAL');
      await run();
      const [part] = made(1);
      const approved = must(approveSplit([part!], 600_000n, 'order-checked', ADMIN, clock.now()));
      await payouts.change(market, part!, approved[0]!);
      has(0n);
      later({ hours: 7 * 24 });
      const now = clock.now();
      await stores.cursors.save(
        market,
        sellerId,
        { ...(await cursor(1)), nextSlotAt: now.add({ minutes: 40 }), evaluatedAt: now },
        now,
      );
      await run();
      expect(made(1)).toMatchObject([
        { state: 'voided', outcomeCode: 'voided.approval-expired' },
        { state: 'awaiting-approval', slotAt: part!.slotAt },
      ]);
    });

    it('keeps the place of a seller whose zone was missing for a while', async () => {
      const { payout } = await waiting();
      access.zonesBySeller.delete(payout.sellerId);
      later(DAY);
      await run();
      later({ hours: 7 * 24 });
      access.zonesBySeller.set(payout.sellerId, { zone: fixture.zone, provisional: false });
      await run();
      expect(made(1)[1]).toMatchObject({ state: 'awaiting-approval', slotAt: payout.slotAt });
    });
  });

  it('learns of such a refusal from the reconcile job as well', async () => {
    await addSeller(1, 30_000n);
    payments.instructAnswer = 'unavailable';
    await run();
    const payout = made(1)[0]!;
    payments.transfers.set(payout.id, {
      instructionKey: payout.id,
      state: 'refused',
      transferExecutionId: null,
      amountMinor: payout.transfer,
      currency: payout.currency,
      balanceTooLow: true,
    });
    await reconcile();
    expect(made(1)).toMatchObject([{ state: 'not-sent', outcomeCode: BALANCE_TOO_LOW }]);
    expect(check().refusedAt?.equals(clock.now())).toBe(true);
    payments.instructAnswer = { kind: 'accepted', transferExecutionId: '' };
    await nextRun();
    expect(payments.instructed).toHaveLength(1);
    later({ hours: 1 });
    await run();
    expect(states(1)).toEqual(['not-sent', 'instructed']);
  });

  // --- the reconcile job's own first call -------------------------------------------------------

  it.each([['too low'], ['unreadable']])(
    'does not make the first call itself while the balance is %s, and reopens the slot',
    async (what) => {
      await addSeller(1, 30_000n);
      payments.instructAnswer = 'unavailable';
      await run();
      payments.instructAnswer = { kind: 'accepted', transferExecutionId: '' };
      payments.instructed.length = 0;
      if (what === 'too low') has(29_999n);
      else payments.balance = 'unavailable';
      later({ minutes: 1 });
      expect(await reconcile()).toMatchObject({ waiting: 1, instructed: 0 });
      expect(payments.instructed).toEqual([]);
      // Past the timeout the key is given up, and after the quarantine the payout is closed.
      later({ minutes: 5 });
      await reconcile();
      later({ minutes: 15 });
      payments.abandonAnswer = { kind: 'still-abandoned' };
      await reconcile();
      expect(made(1)).toMatchObject([{ state: 'not-sent', outcomeCode: 'payout-unwound' }]);
      has(30_000n);
      await nextRun();
      expect(states(1)).toEqual(['not-sent', 'instructed']);
      expect(payments.instructed).toHaveLength(1);
    },
  );

  it('makes that call when the balance covers everything being sent', async () => {
    await addSeller(1, 30_000n);
    payments.instructAnswer = 'unavailable';
    await run();
    payments.instructAnswer = { kind: 'accepted', transferExecutionId: '' };
    has(30_000n);
    later({ minutes: 1 });
    expect(await reconcile()).toMatchObject({ instructed: 1 });
  });

  it('makes no first call in the hour after a refusal, nor another one in the same pass', async () => {
    await addSeller(1, 30_000n);
    await addSeller(2, 20_000n);
    payments.instructAnswer = 'unavailable';
    await run();
    payments.instructed.length = 0;
    payments.instructAnswer = { kind: 'refused', code: BALANCE_TOO_LOW };
    later({ minutes: 1 });
    expect(await reconcile()).toMatchObject({ notSent: 1, waiting: 1 });
    expect(payments.instructed).toHaveLength(1);
    later({ minutes: 1 });
    await reconcile();
    expect(payments.instructed).toHaveLength(1);
  });

  it('makes no other first call in a pass that learns of a refusal by lookup', async () => {
    for (const n of [1, 2, 3]) await addSeller(n, 30_000n);
    payments.instructAnswer = 'unavailable';
    await run();
    payments.instructed.length = 0;
    const refused = made(2)[0]!;
    payments.transfers.set(refused.id, {
      instructionKey: refused.id,
      state: 'refused',
      transferExecutionId: null,
      amountMinor: refused.transfer,
      currency: refused.currency,
      balanceTooLow: true,
    });
    later({ minutes: 1 });
    await reconcile();
    // The first call was made before the refusal was known, the third one is not.
    expect(sentTo()).toEqual([seller(1)]);
  });

  it('leaves a stopped split to an admin when its part is refused for lack of balance', async () => {
    const sellerId = await addSeller(1, 400_000n, 'MANUAL');
    await addOrder(sellerId, 300_000n);
    await run();
    const parts = made(1);
    expect(parts).toHaveLength(2);
    for (const part of parts) {
      const approval = {
        approvedBy: ADMIN,
        approvedAt: clock.now(),
        approvedTransfer: part.transfer,
      };
      const state = part.split!.partNo === 1 ? ('approved' as const) : part.state;
      await payouts.change(market, part, { ...part, state, approval, version: part.version + 1 });
    }
    payments.instructAnswer = { kind: 'refused', code: BALANCE_TOO_LOW };
    await nextRun();
    expect(states(1)).toEqual(['not-sent', 'voided']);
  });

  // --- what people see --------------------------------------------------------------------------

  const adminWith = (...keys: string[]) => {
    const context = testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'admin',
        accountId: ADMIN,
        sessionId: id<'Session'>(0x61),
        sellerId: null,
      }),
      'cpf-admin-abcd',
    );
    const own = createUseCaseGate(markets, {
      check: (_context, { rule }) =>
        Promise.resolve(
          rule.kind === 'permissions' && rule.allOf.every((key) => keys.includes(key))
            ? { allowed: true }
            : { allowed: false, denial: { code: 'access.denied' } },
        ),
    });
    return new ViewPayoutFunding(own, deps).execute(context);
  };
  const BOTH = ['commission-payouts.payout.view', 'commission-payouts.settlement.view'];

  it('shows an admin who may see settlements the last check, and when it is old', async () => {
    expect(await adminWith(...BOTH)).toEqual({ ok: true, value: null });
    await addSeller(1, 30_000n);
    has(-200n, 7_000n);
    await run();
    const reads = payments.balanceReads;
    const { currency } = fixture;
    expect(must(await adminWith(...BOTH))).toMatchObject({
      current: true,
      outcome: 'short',
      available: { amountMinor: -200n, currency },
      pending: { amountMinor: 7_000n, currency },
      needed: { amountMinor: 30_000n, currency },
      waiting: { amountMinor: 30_000n, currency },
      waitingCount: 1,
    });
    later({ minutes: 31 });
    expect(must(await adminWith(...BOTH))).toMatchObject({ current: false });
    // Reading the page asks Stripe nothing.
    expect(payments.balanceReads).toBe(reads);
    payments.balance = 'unavailable';
    await run();
    expect(must(await adminWith(...BOTH))).toMatchObject({ available: null, pending: null });
  });

  it.each([[[BOTH[0]!]], [[BOTH[1]!]], [[]]])('refuses an admin with only %j', async (keys) => {
    expect(await adminWith(...keys)).toEqual({ ok: false, error: { code: 'access.denied' } });
  });

  it('tells the seller nothing about the balance', async () => {
    await addSeller(1, 30_000n);
    payments.instructAnswer = { kind: 'refused', code: BALANCE_TOO_LOW };
    await run();
    expect(ownView(made(1)[0]!)).toMatchObject({ status: 'not-sent', reason: null });
    const context = testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'seller',
        accountId: id<'Account'>(0xa1),
        sessionId: id<'Session'>(0x62),
        sellerId: seller(1),
      }),
      'cpf-seller-abcd',
    );
    // Looked at from now on, not a week later.
    expect(must(await viewNextPayout(deps, context))).toMatchObject({
      slotAt: clock.now(),
      estimatedAmount: { amountMinor: 30_000n },
      blockReason: null,
    });
    // The same for the other payout that is made again by itself: one reason missing would tell.
    expect(ownView({ ...made(1)[0]!, outcomeCode: 'payout-unwound' }).reason).toBeNull();
    expect(ownView({ ...made(1)[0]!, outcomeCode: 'transfer-refused' }).reason).not.toBeNull();
  });

  it('shows a seller who waits for money a time that is not past', async () => {
    await addSeller(1, 30_000n);
    has(0n);
    await run();
    later({ hours: 5 });
    const context = testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'seller',
        accountId: id<'Account'>(0xa1),
        sessionId: id<'Session'>(0x62),
        sellerId: seller(1),
      }),
      'cpf-seller-abcd',
    );
    const next = must(await viewNextPayout(deps, context));
    expect(next.slotAt?.equals(clock.now())).toBe(true);
    expect(next.blockReason).toBeNull();
  });
});
