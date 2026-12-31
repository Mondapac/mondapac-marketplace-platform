import { ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, Id, Result } from '@mondapac/shared-kernel';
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
  MemoryPayoutFunding,
  MemoryPayouts,
  NetLedger,
  ScriptedAccess,
  ScriptedPayments,
  ScriptedPrerequisites,
} from '../../../../test/support/commission-payouts-payout-fakes';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { openPayout, type Payout, type PayoutState } from '../domain/payout';
import { ConfigCommissionPolicy } from '../infrastructure/config-commission-policy';
import { ConfigPayoutTermsPolicy } from '../infrastructure/config-payout-terms-policy';
import type { PayoutDependencies } from './payout-dependencies';
import type { StoredTransfer } from './ports/payout-gateways';
import { ApplyTransferChange } from './use-cases/apply-transfer-change.use-case';
import { ApprovePayout } from './use-cases/approve-payout.use-case';
import { RunPayouts } from './use-cases/run-payouts.use-case';
import { ViewPayout } from './use-cases/view-payout.use-case';
import { FakeTaxTopics } from '../../../../test/support/fake-tax-topics';

// A transfer that arrives after its payout was given up as not sent (accounting 1.2; design 4.11a),
// on both Market fixtures: it is posted once, the next payouts keep it back, what Stripe takes back
// is owed no longer, and anything that does not agree is an alert and no money.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-10-14T10:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const SELLER = id<'Seller'>(0x51);
const OTHER_SELLER = id<'Seller'>(0x52);
const ORDER = id<'SellerOrder'>(0x201);
const ORDER_2 = id<'SellerOrder'>(0x202);
const LOST = id<'Payout'>(0x901);
const LATE = id<'TransferExecution'>(0xe01);
const AMOUNT = 20_000n;
const TRY_AGAIN = { ok: false, error: { code: 'commission-payouts.try-again' } };
const FIXTURES = {
  AU: { zone: 'Australia/Sydney', currency: 'AUD', runAt: '2026-10-20T00:00:00Z' },
  ZZ: { zone: 'Asia/Tokyo', currency: 'JPY', runAt: '2026-10-15T06:00:00Z' },
} as const;

const must = <T>(result: Result<T, unknown>): T => {
  if (!result.ok) throw new Error(`expected ok, got ${JSON.stringify(result.error)}`);
  return result.value;
};

describe.each([['AU'], ['ZZ']] as const)('a late transfer in market %s', (code) => {
  const fixture = FIXTURES[code];
  const market = testMarketContext(code, 'default');
  const clock = new FixedClock(T0);
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const admin = testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'admin',
      accountId: id<'Account'>(0xad),
      sessionId: id<'Session'>(0x61),
      sellerId: null,
    }),
    'cpl-admin-abcd',
  );
  const system = testCallContext(market, 'system', 'cpl-system-abcd');

  let entries: AuditEntry[];
  let stores: ReturnType<typeof payoutStores>;
  let payouts: MemoryPayouts;
  let ledger: NetLedger;
  let payments: ScriptedPayments;
  let security: RecordingSecurityEvents;
  let deps: PayoutDependencies;
  let events: number;

  beforeEach(async () => {
    clock.set(Temporal.Instant.from(fixture.runAt));
    entries = [];
    events = 0;
    stores = payoutStores(new ConfigPayoutTermsPolicy(markets));
    payouts = new MemoryPayouts();
    ledger = new NetLedger();
    payments = new ScriptedPayments();
    security = new RecordingSecurityEvents();
    const access = new ScriptedAccess();
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      payouts,
      cursors: stores.cursors,
      funding: new MemoryPayoutFunding(),
      ledger: ledger.asRepository(),
      documents: new RecordingDocumentTasks(),
      anchors: stores.anchors,
      holds: stores.holds,
      terms: stores.terms,
      policy: new ConfigCommissionPolicy(markets, new FakeTaxTopics()),
      payoutPolicy: new FixedPayoutPolicy(
        { AU: 'Australia/Sydney', ZZ: 'Asia/Tokyo' },
        { AU: 'AUD', ZZ: 'JPY' },
      ),
      access,
      prerequisites: new ScriptedPrerequisites(),
      payments,
      sellerNames: new FakeSellerNames(),
      orderLabels: new FakeOrderLabels(),
      adminNames: new FakeAdminNames(),
      securityEvents: security,
      stepUp: stores.stepUp,
      audit: {
        record: (_context: CallContext, entry: AuditEntry) => {
          entries.push(entry);
          return Promise.resolve();
        },
      },
      ids: new SequenceIdGenerator(clock),
      clock,
    };
    access.eligibleSellers.add(SELLER);
    access.zonesBySeller.set(SELLER, { zone: fixture.zone, provisional: false });
    payments.ready.add(SELLER);
    await stores.cursors.ensure(market, SELLER, T0);
    await owe(ORDER, AMOUNT);
    await store(LOST, 'not-sent');
  });

  const owe = async (sellerOrderId: Id<'SellerOrder'>, net: bigint) => {
    ledger.set(SELLER, sellerOrderId, net);
    await stores.anchors.insertIfAbsent(market, {
      sellerOrderId,
      orderId: id<'Order'>(0x101),
      sellerId: SELLER,
      deliveredAt: T0,
      source: 'carrier',
      holdDaysApplied: 7,
      eligibleAt: T0,
      recordedAt: T0,
    });
  };
  /** The payout of ORDER, put in `state` as it would be after its transfer was asked for at T0. */
  const store = async (payoutId: Id<'Payout'>, state: PayoutState, over: Partial<Payout> = {}) => {
    const items = [{ sellerOrderId: ORDER, amount: AMOUNT }];
    const opened = openPayout({
      id: payoutId,
      sellerId: SELLER,
      currency: fixture.currency,
      items,
      netted: 0n,
      approvalMode: 'AUTO',
      firstPayout: false,
      minimum: 3000n,
      slotAt: T0,
      now: T0,
    });
    await payouts.insert(
      market,
      { ...opened, state, instructingAt: T0, outcomeCode: 'payout-unwound', ...over },
      items,
    );
  };
  const paymentsHolds = (over: Partial<StoredTransfer> = {}, transferId = LATE) =>
    payments.stored.set(transferId, {
      instructionKey: LOST,
      state: 'executed',
      sellerId: SELLER,
      amountMinor: AMOUNT,
      currency: fixture.currency,
      reversedMinor: 0n,
      ...over,
    });
  const deliver = (transferId: string = LATE, sellerId: string = SELLER, n = (events += 1)) =>
    new ApplyTransferChange(gate, deps).execute(system, {
      delivery: {
        eventId: id<'event'>(0xe00 + n),
        subscriber: 'commission-payouts.apply-transfer-change',
        attempt: 1,
      },
      transferExecutionId: transferId,
      sellerId,
    });
  const run = async () => {
    clock.advance(Temporal.Duration.from({ minutes: 15 }));
    payments.instructAnswer = {
      kind: 'accepted',
      transferExecutionId: id<'TransferExecution'>(0xf00 + (events += 1)),
    };
    return must(await new RunPayouts(gate, deps).execute(system, {}));
  };
  const reasons = () =>
    security.events
      .filter((event) => event.type === 'commission-payouts.payout.alert')
      .map((event) => (event.payload as { reason: string }).reason);
  const late = () => payouts.findLateTransfer(market, LOST);
  const others = () => [...payouts.rows.values()].filter((row) => row.id !== LOST);
  const view = async () =>
    must(await new ViewPayout(gate, deps).execute(admin, { payoutId: LOST })).lateTransfer;
  const amount = (amountMinor: bigint) => ({ amountMinor, currency: fixture.currency });

  it('posts it once as money the seller owes, alerts, and leaves the payout not sent', async () => {
    paymentsHolds();
    expect(await deliver()).toEqual(ok('late-posted'));
    expect(await late()).toEqual({
      transferExecutionId: LATE,
      amount: AMOUNT,
      returned: 0n,
      returns: 0,
      postedAt: clock.now(),
    });
    expect((await payouts.find(market, LOST))!.state).toBe('not-sent');
    expect(reasons()).toEqual(['transfer-after-abandon']);

    // The same event again, and another event that says nothing new.
    expect(await deliver(LATE, SELLER, 1)).toEqual(ok('already-handled'));
    expect(await deliver()).toEqual(ok('unchanged'));
    expect((await late())!.amount).toBe(AMOUNT);
    expect(reasons()).toHaveLength(1);
    expect(
      (await stores.holds.listForSeller(market, SELLER, { activeOnly: true, limit: 9 })).length,
    ).toBe(0);
  });

  it('is kept back from the next payouts, so the seller has the money once', async () => {
    paymentsHolds();
    await deliver();
    await run();
    expect(others()).toMatchObject([
      { state: 'settled-by-netting', gross: AMOUNT, netted: AMOUNT, transfer: 0n },
    ]);
    // Settled: a later order is paid in full.
    await owe(ORDER_2, 9000n);
    clock.advance(Temporal.Duration.from({ hours: 24 * 7 }));
    await run();
    expect(others()[1]).toMatchObject({ gross: 9000n, netted: 0n, transfer: 9000n });
  });

  it('owes nothing after Stripe took it back in two steps, and an older answer changes nothing', async () => {
    paymentsHolds();
    await deliver();
    paymentsHolds({ reversedMinor: 5000n });
    expect(await deliver()).toEqual(ok('late-posted'));
    paymentsHolds({ reversedMinor: AMOUNT });
    expect(await deliver()).toEqual(ok('late-posted'));
    paymentsHolds({ reversedMinor: 5000n });
    expect(await deliver()).toEqual(ok('unchanged'));
    expect(await late()).toMatchObject({ returned: AMOUNT, returns: 2 });
    expect(reasons()).toEqual(['transfer-after-abandon']);
    expect(await view()).toMatchObject({ returned: amount(AMOUNT), sellerCredit: amount(0n) });

    await run();
    expect(others()).toMatchObject([{ gross: AMOUNT, netted: 0n, transfer: AMOUNT }]);
  });

  it('posts the transfer and its return together when the first event comes after the return', async () => {
    paymentsHolds({ reversedMinor: AMOUNT });
    expect(await deliver()).toEqual(ok('late-posted'));
    expect(await late()).toMatchObject({ amount: AMOUNT, returned: AMOUNT, returns: 1 });
    expect(reasons()).toEqual(['transfer-after-abandon']);
  });

  it('says what the platform owes the seller when the money was kept back before Stripe took it back', async () => {
    paymentsHolds();
    await deliver();
    await run();
    paymentsHolds({ reversedMinor: 15_000n });
    expect(await deliver()).toEqual(ok('late-posted'));
    expect(reasons()).toEqual(['transfer-after-abandon', 'seller-owed']);
    expect(await view()).toEqual({
      amount: amount(AMOUNT),
      postedAt: (await late())!.postedAt,
      returned: amount(15_000n),
      sellerCredit: amount(15_000n),
      accountUnderReview: false,
    });
  });

  it('names the whole credit of the seller, which can be more than this transfer', async () => {
    const lost2 = id<'Payout'>(0x903);
    const late2 = id<'TransferExecution'>(0xe03);
    await owe(ORDER_2, AMOUNT);
    await store(lost2, 'not-sent');
    paymentsHolds();
    paymentsHolds({ instructionKey: lost2 }, late2);
    await deliver();
    await deliver(late2);
    await run();
    paymentsHolds({ reversedMinor: AMOUNT });
    await deliver();
    expect((await view())!.sellerCredit).toEqual(amount(AMOUNT));
    paymentsHolds({ instructionKey: lost2, reversedMinor: AMOUNT }, late2);
    await deliver(late2);
    expect(await view()).toMatchObject({
      returned: amount(AMOUNT),
      sellerCredit: amount(2n * AMOUNT),
    });
  });

  it('holds every payout for a review when the payout account changed after the lost send', async () => {
    payments.accountChanges.set(SELLER, T0.add({ hours: 1 }));
    paymentsHolds();
    expect(await deliver()).toEqual(ok('late-posted'));
    expect(
      await stores.holds.listForSeller(market, SELLER, { activeOnly: true, limit: 9 }),
    ).toMatchObject([
      { reason: 'admin-review', origin: 'system', sellerOrderId: null, sourceRef: LATE },
    ]);
    expect(entries).toMatchObject([
      { action: 'commission-payouts.payout-hold.place', after: { reason: 'admin-review' } },
    ]);
    expect((await view())!.accountUnderReview).toBe(true);
    await run();
    expect(others()).toHaveLength(0);
  });

  it('places the hold also when the account change is known only at a later event, and once', async () => {
    const held = async () =>
      (await stores.holds.listForSeller(market, SELLER, { activeOnly: false, limit: 9 })).length;
    paymentsHolds();
    await deliver();
    expect(await held()).toBe(0);
    payments.accountChanges.set(SELLER, T0.add({ hours: 1 }));
    await deliver();
    await deliver();
    expect(await held()).toBe(1);
  });

  describe('asks again before a payout keeps the late transfer back', () => {
    const holds = () => stores.holds.listForSeller(market, SELLER, { activeOnly: false, limit: 9 });

    it('holds the seller when the change became known after the last event', async () => {
      paymentsHolds();
      await deliver();
      payments.accountChanges.set(SELLER, T0.add({ hours: 1 }));
      await run();
      expect(others()).toHaveLength(0);
      expect(await holds()).toMatchObject([{ reason: 'admin-review', sourceRef: LATE }]);
      expect((await view())!.accountUnderReview).toBe(true);
      // Once: the next run finds the seller held.
      await run();
      expect(await holds()).toHaveLength(1);
      expect((await stores.cursors.find(market, SELLER))!.blockReason).toBe('payouts-paused');
    });

    it.each([
      ['by netting alone', AMOUNT, 0n],
      ['by a payout that also sent money', AMOUNT + 9000n, 9000n],
    ])('leaves a transfer alone that was settled %s', async (_name, owed, sent) => {
      paymentsHolds();
      await deliver();
      await owe(ORDER, owed);
      await run();
      const settling = others()[0]!;
      expect(settling).toMatchObject({ netted: AMOUNT, transfer: sent });
      if (sent > 0n) {
        // As if an admin had approved it and Stripe had paid it.
        for (const [k, row] of payouts.rows) {
          if (row.id === settling.id) payouts.rows.set(k, { ...row, state: 'paid' });
        }
      }
      // The seller changes the bank account long after, and has a new order to be paid.
      clock.advance(Temporal.Duration.from({ hours: 960 }));
      payments.accountChanges.set(SELLER, clock.now());
      await owe(ORDER_2, 9000n);
      await run();
      expect(await holds()).toHaveLength(0);
      expect(others()).toHaveLength(2);
    });

    it('still asks while a part of it is out', async () => {
      paymentsHolds();
      await deliver();
      await owe(ORDER, 5000n);
      await run();
      expect(others()).toMatchObject([{ state: 'settled-by-netting', netted: 5000n }]);
      clock.advance(Temporal.Duration.from({ hours: 960 }));
      payments.accountChanges.set(SELLER, clock.now());
      await owe(ORDER_2, 9000n);
      await run();
      expect(await holds()).toHaveLength(1);
    });

    /** An order paid at T0 for AMOUNT that is worth `net` now. */
    const paidBefore = async (n: number, net: bigint): Promise<Id<'SellerOrder'>> => {
      const paidOrder = id<'SellerOrder'>(0x2f0 + n);
      const items = [{ sellerOrderId: paidOrder, amount: AMOUNT }];
      const opened = openPayout({
        id: id<'Payout'>(0x9f0 + n),
        sellerId: SELLER,
        currency: fixture.currency,
        items,
        netted: 0n,
        approvalMode: 'AUTO',
        firstPayout: false,
        minimum: 3000n,
        slotAt: T0,
        now: T0,
      });
      await payouts.insert(market, { ...opened, state: 'paid', instructingAt: T0 }, items);
      ledger.set(SELLER, paidOrder, net);
      return paidOrder;
    };
    /** The payouts made by a run of the test. */
    const made = () => others().filter(({ slotAt }) => !slotAt.equals(T0));
    /** The seller changes the bank account long after, and the next payout is due. */
    const changeAccountAndRun = async () => {
      clock.advance(Temporal.Duration.from({ hours: 960 }));
      payments.accountChanges.set(SELLER, clock.now());
      await owe(ORDER_2, 9000n);
      await run();
    };
    const holdOrder = (sellerOrderId: Id<'SellerOrder'>) =>
      stores.holds.insertIfAbsent(market, {
        id: id<'PayoutHold'>(0x7f1),
        sellerId: SELLER,
        sellerOrderId,
        reason: 'admin-review',
        origin: 'system',
        sourceRef: sellerOrderId,
        placedBy: null,
        placedAt: clock.now(),
        releasedAt: null,
        releasedBy: null,
        releaseReason: null,
      });
    const lateHolds = async () => (await holds()).filter(({ sellerOrderId }) => !sellerOrderId);

    it('does not take what paid another debt for this one', async () => {
      paymentsHolds();
      await deliver();
      // A refund on another paid order: the seller owes twice, and a payout keeps back one of the two.
      await paidBefore(1, 0n);
      await owe(ORDER, AMOUNT);
      await run();
      expect(made()).toMatchObject([{ state: 'settled-by-netting', netted: AMOUNT }]);
      await changeAccountAndRun();
      expect(await holds()).toHaveLength(1);
    });

    it('does not ask again for a debt that came after a payout that sent money', async () => {
      paymentsHolds();
      await deliver();
      await owe(ORDER, AMOUNT + 9000n);
      await run();
      for (const [k, row] of payouts.rows) {
        if (row.id === made()[0]!.id) payouts.rows.set(k, { ...row, state: 'paid' });
      }
      await paidBefore(1, 0n);
      await changeAccountAndRun();
      expect(await holds()).toHaveLength(0);
    });

    it('still asks when only a part was kept back and something else paid the rest', async () => {
      paymentsHolds();
      await deliver();
      const paidOrder = await paidBefore(1, AMOUNT);
      await owe(ORDER, 5000n);
      await run();
      expect(made()).toMatchObject([{ state: 'settled-by-netting', netted: 5000n }]);
      ledger.set(SELLER, paidOrder, AMOUNT + 15_000n);
      await changeAccountAndRun();
      expect(await holds()).toHaveLength(1);
    });

    it('still asks when what pays the debt is under a hold, as the next payout sees it', async () => {
      paymentsHolds();
      await deliver();
      await paidBefore(1, 0n);
      await owe(ORDER, AMOUNT);
      await run();
      expect(made()).toMatchObject([{ state: 'settled-by-netting', netted: AMOUNT }]);
      const worthMore = await paidBefore(2, 2n * AMOUNT);
      await holdOrder(worthMore);
      await changeAccountAndRun();
      expect(await lateHolds()).toMatchObject([{ sourceRef: LATE }]);
    });

    it('does not count a payout that sent money while money under a hold is there', async () => {
      paymentsHolds();
      await deliver();
      await owe(ORDER, AMOUNT + 9000n);
      await run();
      for (const [k, row] of payouts.rows) {
        if (row.id === made()[0]!.id) payouts.rows.set(k, { ...row, state: 'paid' });
      }
      await paidBefore(1, 0n);
      await holdOrder(await paidBefore(2, 2n * AMOUNT));
      await changeAccountAndRun();
      expect(await lateHolds()).toHaveLength(1);
    });

    it.each([
      ['asks about both while one of two is settled', AMOUNT, 2],
      ['asks about neither when both are settled', 2n * AMOUNT, 0],
    ])('%s', async (_name, kept, asked) => {
      const lost2 = id<'Payout'>(0x903);
      const late2 = id<'TransferExecution'>(0xe03);
      await store(lost2, 'not-sent');
      paymentsHolds();
      paymentsHolds({ instructionKey: lost2 }, late2);
      await deliver();
      await deliver(late2);
      await owe(ORDER, kept);
      await run();
      expect(made()).toMatchObject([{ state: 'settled-by-netting', netted: kept }]);
      await changeAccountAndRun();
      expect(await holds()).toHaveLength(asked);
    });

    it('decides nothing while payments cannot say, and pays in the next run', async () => {
      paymentsHolds();
      await deliver();
      payments.accountChangeUnavailable = true;
      expect(await run()).toMatchObject({ skipped: 1, settledByNetting: 0 });
      expect(others()).toHaveLength(0);
      payments.accountChangeUnavailable = false;
      expect(await run()).toMatchObject({ settledByNetting: 1 });
      expect(await holds()).toHaveLength(0);
    });

    it('does not ask again after an admin released the hold', async () => {
      paymentsHolds();
      await deliver();
      payments.accountChanges.set(SELLER, T0.add({ hours: 1 }));
      await run();
      const [hold] = await holds();
      await stores.holds.releaseBySource(market, 'admin-review', hold!.sourceRef, {
        releasedAt: clock.now(),
        releasedBy: null,
        reason: 'review-complete',
      });
      await run();
      expect(await holds()).toHaveLength(1);
    });

    it('voids an approved payout that keeps the late transfer back', async () => {
      paymentsHolds();
      await deliver();
      await owe(ORDER_2, 9000n);
      await run();
      const waiting = others()[0]!;
      expect(waiting).toMatchObject({ state: 'awaiting-approval', netted: AMOUNT });
      // The change is older than the approval, and becomes known after it.
      payments.accountChanges.set(SELLER, T0.add({ hours: 1 }));
      must(
        await new ApprovePayout(gate, deps).execute(admin, {
          payoutId: waiting.id,
          amountMinor: '9000',
        }),
      );
      await run();
      expect((await payouts.find(market, waiting.id))!).toMatchObject({
        state: 'voided',
        outcomeCode: 'voided.hold',
      });
      expect(payments.instructed).toHaveLength(0);
    });
  });

  it('places no hold for a later account change once all of the transfer was taken back', async () => {
    paymentsHolds();
    await deliver();
    payments.accountChanges.set(SELLER, T0.add({ hours: 1 }));
    paymentsHolds({ reversedMinor: AMOUNT });
    await deliver();
    expect(
      await stores.holds.listForSeller(market, SELLER, { activeOnly: false, limit: 9 }),
    ).toHaveLength(0);
  });

  it('voids an approved payout whose amount the late transfer changed, and plans it again', async () => {
    await run();
    const waiting = others()[0]!;
    expect(waiting).toMatchObject({ state: 'awaiting-approval', transfer: AMOUNT });
    await owe(ORDER_2, 9000n);
    paymentsHolds();
    await deliver();
    must(
      await new ApprovePayout(gate, deps).execute(admin, {
        payoutId: waiting.id,
        amountMinor: AMOUNT.toString(),
      }),
    );
    await run();
    expect((await payouts.find(market, waiting.id))!.state).toBe('voided');
    expect(payments.instructed).toHaveLength(0);
    clock.advance(Temporal.Duration.from({ hours: 24 * 7 }));
    await run();
    expect(others()[1]).toMatchObject({ gross: 29_000n, netted: AMOUNT, transfer: 9000n });
  });

  it('takes a part of a split payout like any other payout', async () => {
    const part = id<'Payout'>(0x902);
    await store(part, 'not-sent', {
      split: { id: id(0x5b), partNo: 2, partCount: 2, total: 2n * AMOUNT, limit: AMOUNT },
    });
    paymentsHolds({ instructionKey: part });
    expect(await deliver()).toEqual(ok('late-posted'));
    expect(await payouts.findLateTransfer(market, part)).toMatchObject({ amount: AMOUNT });
  });

  it.each(['refused', 'abandoned', 'reserved', 'sending'] as const)(
    'has nothing to do for a transfer that is %s',
    async (state) => {
      paymentsHolds({ state });
      expect(await deliver()).toEqual(ok('unchanged'));
      expect(await late()).toBeNull();
      expect(reasons()).toEqual([]);
    },
  );

  it('asks for a retry while the answer is not known', async () => {
    expect(await deliver()).toEqual(TRY_AGAIN);
    paymentsHolds();
    payments.lookupUnavailable = true;
    expect(await deliver()).toEqual(TRY_AGAIN);
    payments.lookupUnavailable = false;
    payments.accountChangeUnavailable = true;
    expect(await deliver()).toEqual(TRY_AGAIN);
    expect(await late()).toBeNull();
    expect(reasons()).toEqual([]);
  });

  it('asks for a retry while the payout is still being sent', async () => {
    const sending = id<'Payout'>(0x903);
    await store(sending, 'instructing');
    paymentsHolds({ instructionKey: sending });
    expect(await deliver()).toEqual(TRY_AGAIN);
    expect(reasons()).toEqual([]);
  });

  it.each([
    ['another amount', { amountMinor: AMOUNT - 1n }],
    ['another currency', { currency: 'XXX' }],
    ['another seller', { sellerId: OTHER_SELLER }],
    ['more taken back than it carried', { reversedMinor: AMOUNT + 1n }],
    ['a key that is no payout', { instructionKey: 'manual-1' }],
    ['a payout nobody knows', { instructionKey: id<'Payout'>(0x9ff) }],
    ['a failure after the payout was given up', { state: 'failed' }],
  ] as const)('raises an alert and posts nothing for %s', async (_label, over) => {
    paymentsHolds(over);
    expect(await deliver()).toEqual(ok('alerted'));
    expect(await late()).toBeNull();
    expect(reasons()).toEqual(['transfer-unmatched']);
  });

  it('raises an alert when the event names another seller, the payout was paid by another transfer, or a second transfer comes', async () => {
    paymentsHolds();
    expect(await deliver(LATE, OTHER_SELLER)).toEqual(ok('alerted'));
    const paid = id<'Payout'>(0x904);
    await store(paid, 'paid', { transferExecutionId: id<'TransferExecution'>(0xe09) });
    paymentsHolds({ instructionKey: paid });
    expect(await deliver()).toEqual(ok('alerted'));
    expect(await late()).toBeNull();

    paymentsHolds();
    await deliver();
    const second = id<'TransferExecution'>(0xe02);
    paymentsHolds({}, second);
    expect(await deliver(second)).toEqual(ok('alerted'));
    expect(await late()).toMatchObject({ transferExecutionId: LATE, amount: AMOUNT });
  });

  it('shows an admin nothing for a payout without a late transfer', async () => {
    expect(await view()).toBeNull();
  });
});
