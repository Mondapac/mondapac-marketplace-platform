import { ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { RecordingDocumentTasks } from '../../../../test/support/commission-document-fakes';
import { AllowingStepUp, payoutStores } from '../../../../test/support/commission-payouts-fakes';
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
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import type { StepUpProofConsumer } from '../../../platform/authz';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import type { EventDelivery } from '../../../platform/events/event-delivery';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { COMMISSION_PAYOUTS_AUDIT_ACTIONS } from '../domain/audit';
import { openPayout, type Payout, type PayoutItem } from '../domain/payout';
import { latestSlot, slotsBetween } from '../domain/payout-schedule';
import { spendStepUp } from './step-up';
import { ConfigCommissionPolicy } from '../infrastructure/config-commission-policy';
import { ConfigPayoutTermsPolicy } from '../infrastructure/config-payout-terms-policy';
import type { PayoutDependencies } from './payout-dependencies';
import {
  MAX_FAILURE_ALERTS,
  MAX_UNRECORDED_FAILURES,
  PayoutFailuresUnrecordedError,
} from './payout-failures';
import { APPROVAL_ALERT_AFTER } from './payout-run-flow';
import { ApplyTransferChange } from './use-cases/apply-transfer-change.use-case';
import { ApprovePayout } from './use-cases/approve-payout.use-case';
import { ListOwnPayoutHolds } from './use-cases/list-own-payout-holds.use-case';
import { ListOwnPayouts } from './use-cases/list-own-payouts.use-case';
import { ExportOwnPayouts } from './use-cases/export-own-payouts.use-case';
import { COMMISSION_PAYOUTS_EARNINGS_VIEW } from '../contracts/permissions';
import { ListPayouts } from './use-cases/list-payouts.use-case';
import { PAYOUT_ROW_KEYS, type AdminPayoutListDependencies } from './admin-payout-list-flow';
import { ExceljsSheetWriter } from '../../../platform/list-export';
import {
  FakeStoreSearch,
  MemoryAdminPayoutList,
  ScriptedProbe,
} from '../../../../test/support/commission-payouts-list-fakes';
import { ReconcileInstructions } from './use-cases/reconcile-instructions.use-case';
import { RunPayouts } from './use-cases/run-payouts.use-case';
import { ViewNextPayout } from './use-cases/view-next-payout.use-case';
import { ViewPayout } from './use-cases/view-payout.use-case';
import { FakeTaxTopics } from '../../../../test/support/fake-tax-topics';

// Package 6d: the payout run, the approval, the reconciliation with payments and what admins and
// sellers see, on both Market fixtures. AU: AUD, Tuesday 10:00 in Sydney, minimum 5000, AUTO with
// a manual first payout. ZZ: JPY, Thursday and Friday 14:30 in Tokyo, minimum 3000, MANUAL.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-10-14T10:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const SELLER_A = id<'Seller'>(0x51);
const SELLER_B = id<'Seller'>(0x52);
const ADMIN = id<'Account'>(0xad);
const ORDER_1 = id<'SellerOrder'>(0x201);
const ORDER_2 = id<'SellerOrder'>(0x202);
const PRIOR_ORDER = id<'SellerOrder'>(0x2f0);
const TRANSFER = '01990000-0000-7000-8000-0000000000e1';
const PRIOR_TRANSFER = '01990000-0000-7000-8000-0000000000e0';
const json = (value: unknown) =>
  JSON.stringify(value, (_key, v: unknown) => (typeof v === 'bigint' ? v.toString() : v));
const ACTIONS = new Set<string>(COMMISSION_PAYOUTS_AUDIT_ACTIONS.map((a) => a.action));
const delivery = (n: number): EventDelivery => ({
  eventId: id<'event'>(0xe00 + n),
  subscriber: 'commission-payouts.apply-transfer-change',
  attempt: 1,
});

const MARKET_FIXTURES = {
  AU: {
    zone: 'Australia/Sydney',
    currency: 'AUD',
    runAt: '2026-10-20T00:00:00Z',
    slot: '2026-10-19T23:00:00Z',
    minimum: 5000n,
    firstPayoutManual: true,
  },
  ZZ: {
    zone: 'Asia/Tokyo',
    currency: 'JPY',
    runAt: '2026-10-15T06:00:00Z',
    slot: '2026-10-15T05:30:00Z',
    minimum: 3000n,
    firstPayoutManual: false,
  },
} as const;

class RecordingAudit implements AuditWriter {
  readonly entries: AuditEntry[] = [];
  record(_context: CallContext, entry: AuditEntry): Promise<void> {
    if (!ACTIONS.has(entry.action)) throw new Error(`audit: unknown action ${entry.action}`);
    this.entries.push(entry);
    return Promise.resolve();
  }
}

class RefusingStepUp implements StepUpProofConsumer {
  calls = 0;
  consume(_context: CallContext, actionKey: string) {
    this.calls += 1;
    return Promise.resolve({
      ok: false as const,
      error: { code: 'second-factor.required' as const, actionKey },
    });
  }
}

const must = <T>(result: { ok: true; value: T } | { ok: false; error: unknown }): T => {
  if (!result.ok) throw new Error(`expected ok, got ${JSON.stringify(result.error)}`);
  return result.value;
};

describe.each([['AU'], ['ZZ']] as const)('payouts in market %s', (code) => {
  const fixture = MARKET_FIXTURES[code];
  const market = testMarketContext(code, 'default');
  const otherMarket = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');
  const clock = new FixedClock(T0);
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const actorOf = (
    m: MarketContext,
    population: 'admin' | 'seller',
    sellerId: Id<'Seller'> | null,
  ) =>
    testCallContext(
      m,
      testAuthenticatedActor(m, {
        population,
        accountId: population === 'admin' ? ADMIN : id<'Account'>(0xa1),
        sessionId: id<'Session'>(0x61),
        sellerId,
      }),
      `cp-${population}-abcd`,
    );
  const admin = actorOf(market, 'admin', null);
  const sellerCtx = actorOf(market, 'seller', SELLER_A);
  const sellerBCtx = actorOf(market, 'seller', SELLER_B);
  const system = testCallContext(market, 'system', 'cp-system-abcd');

  let audit: RecordingAudit;
  let stores: ReturnType<typeof payoutStores>;
  let payouts: MemoryPayouts;
  let ledger: NetLedger;
  let access: ScriptedAccess;
  let prerequisites: ScriptedPrerequisites;
  let payments: ScriptedPayments;
  let funding: MemoryPayoutFunding;
  let security: RecordingSecurityEvents;
  let names: FakeSellerNames;
  let labels: FakeOrderLabels;
  let admins: FakeAdminNames;
  let documents: RecordingDocumentTasks;
  let deps: PayoutDependencies;
  let seq: number;

  beforeEach(() => {
    clock.set(Temporal.Instant.from(fixture.runAt));
    audit = new RecordingAudit();
    stores = payoutStores(new ConfigPayoutTermsPolicy(markets));
    payouts = new MemoryPayouts();
    ledger = new NetLedger();
    access = new ScriptedAccess();
    prerequisites = new ScriptedPrerequisites();
    payments = new ScriptedPayments(
      (m) => MARKET_CURRENCIES[m.marketId]!,
      () => clock.now(),
    );
    funding = new MemoryPayoutFunding();
    payments.instructAnswer = { kind: 'accepted', transferExecutionId: TRANSFER };
    security = new RecordingSecurityEvents();
    names = new FakeSellerNames();
    labels = new FakeOrderLabels();
    admins = new FakeAdminNames();
    seq = 0;
    documents = new RecordingDocumentTasks();
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      payouts,
      cursors: stores.cursors,
      funding,
      ledger: ledger.asRepository(),
      documents,
      anchors: stores.anchors,
      holds: stores.holds,
      terms: stores.terms,
      policy: new ConfigCommissionPolicy(markets, new FakeTaxTopics()),
      payoutPolicy: new FixedPayoutPolicy(
        { AU: 'Australia/Sydney', ZZ: 'Asia/Tokyo' },
        { AU: 'AUD', ZZ: 'JPY' },
      ),
      access,
      prerequisites,
      payments,
      sellerNames: names,
      orderLabels: labels,
      adminNames: admins,
      securityEvents: security,
      stepUp: stores.stepUp,
      audit,
      ids: new SequenceIdGenerator(clock),
      clock,
    };
  });

  // --- fixtures ---------------------------------------------------------------------------------

  /** A seller who can be paid: approved, in its zone, with a ready account and a cursor. */
  const addSeller = async (sellerId: Id<'Seller'> = SELLER_A) => {
    access.eligibleSellers.add(sellerId);
    access.zonesBySeller.set(sellerId, { zone: fixture.zone, provisional: false });
    payments.ready.add(sellerId);
    await stores.cursors.ensure(market, sellerId, T0);
  };
  /** A delivered seller order worth `net`, eligible since T0. */
  const addOrder = async (
    sellerOrderId: Id<'SellerOrder'>,
    net: bigint,
    sellerId: Id<'Seller'> = SELLER_A,
  ) => {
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
  };
  /** Terms that pay at once (AUTO) and a payout of an earlier slot that was paid. */
  const makeAuto = async (taken: bigint, netNow: bigint = taken, sellerId = SELLER_A) => {
    stores.sellerSettings.put(market, sellerId, { 'payout-approval': 0 });
    ledger.set(sellerId, PRIOR_ORDER, netNow);
    const items: PayoutItem[] = [{ sellerOrderId: PRIOR_ORDER, amount: taken }];
    const base = openPayout({
      id: id<'Payout'>(0x900),
      sellerId,
      currency: fixture.currency,
      items,
      netted: 0n,
      approvalMode: 'AUTO',
      firstPayout: false,
      minimum: fixture.minimum,
      slotAt: T0,
      now: T0,
    });
    await payouts.insert(
      market,
      { ...base, state: 'paid', transferExecutionId: PRIOR_TRANSFER },
      items,
    );
  };
  const run = async () => must(await new RunPayouts(gate, deps).execute(system, {}));
  const reconcile = async () =>
    must(await new ReconcileInstructions(gate, deps).execute(system, {}));
  const only = (): Payout => {
    const rows = [...payouts.rows.values()].filter((row) => row.id !== id<'Payout'>(0x900));
    expect(rows).toHaveLength(1);
    return rows[0]!;
  };
  const cursor = async (sellerId = SELLER_A) => (await stores.cursors.find(market, sellerId))!;
  const hold = (
    reason: 'dispute' | 'refund-pending' | 'admin-review' | 'seller-suspended',
    sellerOrderId: Id<'SellerOrder'> | null,
  ) =>
    stores.holds.insertIfAbsent(market, {
      id: id<'PayoutHold'>(0x300 + (seq += 1)),
      sellerId: SELLER_A,
      sellerOrderId,
      reason,
      origin: 'system',
      sourceRef: `src-${seq}`,
      placedBy: null,
      placedAt: T0,
      releasedAt: null,
      releasedBy: null,
      releaseReason: null,
    });
  const alerts = () =>
    security.events.filter((event) => event.type === 'commission-payouts.payout.alert');

  // --- the run ----------------------------------------------------------------------------------

  describe('the payout run', () => {
    it("makes the seller's first payout wait for an admin and instructs nothing", async () => {
      await addSeller();
      await addOrder(ORDER_1, 20000n);
      const summary = await run();
      expect(summary).toMatchObject({ evaluated: 1, created: 1, instructed: 0 });
      const payout = only();
      expect(payout).toMatchObject({
        state: 'awaiting-approval',
        approvalMode: 'MANUAL',
        approvalReason: fixture.firstPayoutManual ? 'first-payout' : 'terms',
        gross: 20000n,
        netted: 0n,
        transfer: 20000n,
        currency: fixture.currency,
        sellerId: SELLER_A,
        minimum: fixture.minimum,
      });
      expect(payout.slotAt.toString()).toBe(Temporal.Instant.from(fixture.slot).toString());
      expect(payments.instructed).toEqual([]);
      const row = await cursor();
      expect(row.lastSlotAt.toString()).toBe(payout.slotAt.toString());
      expect(row.blockReason).toBe('awaiting-approval');
      expect(stores.cursors.locks).toBeGreaterThan(0);
    });

    it('does not make a second payout while the first one is live', async () => {
      await addSeller();
      await addOrder(ORDER_1, 20000n);
      await run();
      await addOrder(ORDER_2, 20000n);
      clock.advance(Temporal.Duration.from({ hours: 2 }));
      const summary = await run();
      expect(summary.created).toBe(0);
      expect(payouts.rows.size).toBe(1);
      expect((await cursor()).blockReason).toBe('awaiting-approval');
    });

    it('instructs at once when the seller was paid before and the terms are AUTO', async () => {
      await addSeller();
      await makeAuto(10000n);
      await addOrder(ORDER_1, 20000n);
      const summary = await run();
      expect(summary).toMatchObject({ created: 1, instructed: 1 });
      const payout = only();
      expect(payout).toMatchObject({
        state: 'instructed',
        approvalMode: 'AUTO',
        approvalReason: null,
        transferExecutionId: TRANSFER,
      });
      // The instruction key is the payout id, stored before the call; one call, the transfer amount.
      expect(payments.instructed).toEqual([
        {
          instructionKey: payout.id,
          sellerId: SELLER_A,
          amountMinor: 20000n,
          currency: fixture.currency,
        },
      ]);
    });

    it('takes back what the seller owes: a refund after payout is netted, the rest transferred', async () => {
      await addSeller();
      // 10000 was paid for the earlier order, which is worth 4000 now: 6000 is owed.
      await makeAuto(10000n, 4000n);
      await addOrder(ORDER_1, 20000n);
      await run();
      expect(only()).toMatchObject({ gross: 20000n, netted: 6000n, transfer: 14000n });
      expect(payments.instructed.map((call) => call.amountMinor)).toEqual([14000n]);
    });

    it('settles by netting when the debt takes everything, and sends nothing', async () => {
      await addSeller();
      await makeAuto(30000n, 0n);
      await addOrder(ORDER_1, 20000n);
      const summary = await run();
      expect(summary).toMatchObject({ settledByNetting: 1, created: 0, instructed: 0 });
      expect(only()).toMatchObject({ state: 'settled-by-netting', transfer: 0n, netted: 20000n });
      expect(payments.instructed).toEqual([]);
      // Its commission is final too: an invoice is owed.
      expect(documents.invoices).toEqual([only().id]);
      // The next payout only owes what is left.
      await addOrder(ORDER_2, 20000n);
      clock.advance(Temporal.Duration.from({ hours: 192 }));
      await run();
      const next = [...payouts.rows.values()].find(
        (row) => row.state !== 'paid' && row.gross === 20000n && row.netted === 10000n,
      );
      expect(next).toMatchObject({ netted: 10000n, transfer: 10000n });
    });

    describe('money the platform owes beside the orders', () => {
      const rows = () => [...payouts.rows.values()].filter((row) => row.id !== id<'Payout'>(0x900));
      const nextWeek = () => clock.advance(Temporal.Duration.from({ hours: 192 }));

      it('is added to the next payout, once, when a paid order is worth more now', async () => {
        await addSeller();
        await makeAuto(10000n, 16000n);
        await addOrder(ORDER_1, 20000n);
        await run();
        expect(only()).toMatchObject({ gross: 20000n, netted: -6000n, transfer: 26000n });
        expect(payments.instructed.map((call) => call.amountMinor)).toEqual([26000n]);
        nextWeek();
        await run();
        expect(rows()).toHaveLength(1);
        // Worth less again: now the seller owes what was added and the rest.
        ledger.set(SELLER_A, PRIOR_ORDER, 9000n);
        await addOrder(ORDER_2, 20000n);
        nextWeek();
        await run();
        expect(rows()[1]).toMatchObject({ gross: 20000n, netted: 7000n, transfer: 13000n });
      });

      it('goes out alone when no order is due, without an invoice for a commission', async () => {
        await addSeller();
        await makeAuto(10000n, 16000n);
        await run();
        const payout = only();
        expect(payout).toMatchObject({ gross: 0n, netted: -6000n, transfer: 6000n });
        payments.transfers.set(payout.id, {
          instructionKey: payout.id,
          state: 'executed',
          transferExecutionId: TRANSFER,
          amountMinor: 6000n,
          currency: fixture.currency,
        });
        await reconcile();
        expect(only().state).toBe('paid');
        expect(documents.invoices).toEqual([]);
      });

      it('waits below the minimum, and passes every check of a payout', async () => {
        await addSeller();
        await makeAuto(10000n, 10000n + fixture.minimum - 1n);
        await run();
        expect((await cursor()).blockReason).toBe('below-minimum');
        ledger.set(SELLER_A, PRIOR_ORDER, 16000n);
        nextWeek();
        payments.ready.delete(SELLER_A);
        await run();
        expect((await cursor()).blockReason).toBe('account-not-ready');
        payments.ready.add(SELLER_A);
        await hold('seller-suspended', null);
        nextWeek();
        await run();
        expect(rows()).toEqual([]);
      });

      it('stays back while the paid order it is owed for has a hold, and is no debt either', async () => {
        await addSeller();
        await makeAuto(10000n, 16000n);
        await addOrder(ORDER_1, 20000n);
        await hold('dispute', PRIOR_ORDER);
        await run();
        expect(only()).toMatchObject({ netted: 0n, transfer: 20000n });
      });

      it('pays no debt of the seller while it is held, and goes out once after the release', async () => {
        await addSeller();
        await makeAuto(10000n, 16000n);
        await hold('dispute', PRIOR_ORDER);
        // Never paid, and refunded beyond its worth.
        ledger.set(SELLER_A, ORDER_2, -4000n);
        await addOrder(ORDER_1, 20000n);
        await run();
        expect(only()).toMatchObject({ netted: 4000n, transfer: 16000n });
        for (const row of stores.holds.rows.values()) {
          await stores.holds.release(market, row.id, {
            releasedAt: clock.now(),
            releasedBy: ADMIN,
            reason: 'resolved',
          });
        }
        nextWeek();
        await run();
        nextWeek();
        await run();
        expect(rows().slice(1)).toMatchObject([{ gross: 0n, netted: -6000n, transfer: 6000n }]);
      });

      it('is no debt when the hold comes after it was given back', async () => {
        await addSeller();
        await makeAuto(10000n, 16000n);
        await run();
        expect(only()).toMatchObject({ gross: 0n, netted: -6000n, transfer: 6000n });
        await hold('dispute', PRIOR_ORDER);
        await addOrder(ORDER_1, 20000n);
        nextWeek();
        await run();
        expect(rows()[1]).toMatchObject({ gross: 20000n, netted: 0n, transfer: 20000n });
      });

      it('is owed again, once, when the payout that gave it back failed', async () => {
        await addSeller();
        await makeAuto(10000n, 16000n);
        await run();
        payments.transfers.set(only().id, {
          instructionKey: only().id,
          state: 'failed',
          transferExecutionId: TRANSFER,
          amountMinor: 6000n,
          currency: fixture.currency,
        });
        await reconcile();
        expect(only().state).toBe('failed');
        nextWeek();
        await run();
        nextWeek();
        await run();
        expect(rows().slice(1)).toMatchObject([{ gross: 0n, netted: -6000n, transfer: 6000n }]);
      });

      it('is set off against what the seller owes for another order', async () => {
        await addSeller();
        await makeAuto(10000n, 16000n);
        // Never paid, and refunded beyond its worth.
        ledger.set(SELLER_A, ORDER_2, -8000n);
        await addOrder(ORDER_1, 20000n);
        await run();
        expect(only()).toMatchObject({ netted: 2000n, transfer: 18000n });
      });

      it('voids an approved payout that would give back more than is owed now, not one that gives less', async () => {
        await addSeller();
        await makeAuto(10000n, 16000n);
        stores.sellerSettings.put(market, SELLER_A, { 'payout-approval': 1 }, T0);
        await run();
        const approve = (payout: Payout) =>
          new ApprovePayout(gate, deps).execute(admin, {
            payoutId: payout.id,
            amountMinor: payout.transfer.toString(),
          });
        must(await approve(only()));
        ledger.set(SELLER_A, PRIOR_ORDER, 15000n);
        clock.advance(Temporal.Duration.from({ minutes: 15 }));
        await run();
        expect(rows()).toMatchObject([
          { state: 'voided', outcomeCode: 'voided.amount-changed' },
          { state: 'awaiting-approval', transfer: 5000n },
        ]);
        must(await approve(rows()[1]!));
        ledger.set(SELLER_A, PRIOR_ORDER, 17000n);
        clock.advance(Temporal.Duration.from({ minutes: 15 }));
        await run();
        expect(rows()[1]).toMatchObject({ state: 'instructed', transfer: 5000n });
      });
    });

    it('moves the cursor but keeps the money when it is below the minimum', async () => {
      await addSeller();
      await makeAuto(10000n);
      await addOrder(ORDER_1, fixture.minimum - 1n);
      const summary = await run();
      expect(summary).toMatchObject({ created: 0, blocked: 1 });
      expect(payouts.rows.size).toBe(1);
      const row = await cursor();
      expect(row.blockReason).toBe('below-minimum');
      expect(row.lastSlotAt.toString()).toBe(Temporal.Instant.from(fixture.slot).toString());
      // The order is still free for the next slot.
      expect((await payouts.position(market, SELLER_A)).itemAmounts.has(ORDER_1)).toBe(false);
    });

    it('does nothing before the slot, and records when the next one is', async () => {
      await addSeller();
      await addOrder(ORDER_1, 20000n);
      clock.set(Temporal.Instant.from(fixture.slot).subtract({ hours: 1 }));
      await run();
      expect(payouts.rows.size).toBe(0);
      expect((await cursor()).nextSlotAt?.toString()).toBe(
        Temporal.Instant.from(fixture.slot).toString(),
      );
    });

    it("keeps the slot at the same local time across the seller zone's daylight-saving change", async () => {
      await addSeller();
      // Melbourne moves its clocks on Sunday 4 October 2026 (02:00 to 03:00).
      access.zonesBySeller.set(SELLER_A, { zone: 'Australia/Melbourne', provisional: false });
      const terms = (await stores.terms.read(market, SELLER_A))!.at(clock.now())!;
      const nextSlotFrom = async (at: string) => {
        clock.set(Temporal.Instant.from(at));
        await stores.cursors.lookAgainAt(market, SELLER_A, clock.now(), clock.now());
        await run();
        return (await cursor()).nextSlotAt!;
      };
      const before = await nextSlotFrom('2026-09-01T00:00:00Z');
      const after = await nextSlotFrom('2026-10-06T00:00:00Z');
      const local = (slot: Temporal.Instant) => slot.toZonedDateTimeISO('Australia/Melbourne');
      expect(local(before).toPlainTime().toString()).toBe(
        Temporal.PlainTime.from(terms.localTime).toString(),
      );
      expect(local(after).toPlainTime().toString()).toBe(
        Temporal.PlainTime.from(terms.localTime).toString(),
      );
      // The same local time, one hour earlier in UTC after the clocks went forward.
      expect(local(before).offsetNanoseconds).toBe(10 * 3600e9);
      expect(local(after).offsetNanoseconds).toBe(11 * 3600e9);
    });

    it('makes a payout with the terms of its slot, whatever changed since', async () => {
      await addSeller();
      await makeAuto(10000n);
      await addOrder(ORDER_1, 20000n);
      const slot = Temporal.Instant.from(fixture.slot);
      const larger = { 'payout-minimum': 30000 };
      stores.sellerSettings.put(market, SELLER_A, larger, slot.add({ seconds: 1 }));
      expect(await run()).toMatchObject({ created: 1 });
      expect(only().slotAt).toEqual(slot);
    });

    it('holds a new minimum from the very slot it starts at', async () => {
      await addSeller();
      await makeAuto(10000n);
      await addOrder(ORDER_1, 20000n);
      const larger = { 'payout-minimum': 30000 };
      stores.sellerSettings.put(market, SELLER_A, larger, Temporal.Instant.from(fixture.slot));
      expect(await run()).toMatchObject({ created: 0, blocked: 1 });
      expect((await cursor()).blockReason).toBe('below-minimum');
    });

    it('lets an admin approve a payout from the moment that is asked for', async () => {
      await addSeller();
      await makeAuto(10000n);
      await addOrder(ORDER_1, 20000n);
      const slot = Temporal.Instant.from(fixture.slot);
      const manual = { 'payout-approval': 1 };
      stores.sellerSettings.put(market, SELLER_A, manual, slot.add({ seconds: 1 }));
      await run();
      expect(only().state).toBe('awaiting-approval');
      expect(payments.instructed).toEqual([]);
    });

    it('looks again when another payout time starts, not at a slot worked out before it', async () => {
      await addSeller();
      const slot = Temporal.Instant.from(fixture.slot);
      clock.set(slot.subtract({ hours: 20 }));
      const start = slot.subtract({ hours: 2 });
      const mask = 127;
      stores.sellerSettings.put(market, SELLER_A, { 'payout-days': mask }, start);
      await run();
      expect((await cursor()).nextSlotAt).toEqual(start);
      clock.set(start);
      await run();
      expect((await cursor()).nextSlotAt).toEqual(slot);
    });

    it('pays at once when the time of today moves to an hour just gone by', async () => {
      await addSeller();
      await makeAuto(10000n);
      await addOrder(ORDER_1, 20000n);
      const slot = Temporal.Instant.from(fixture.slot);
      const start = slot.subtract({ minutes: 10 });
      const minute = slot.toZonedDateTimeISO(fixture.zone).toPlainTime();
      const earlier = minute.hour * 60 + minute.minute - 60;
      stores.sellerSettings.put(market, SELLER_A, { 'payout-time': earlier }, start);
      clock.set(start);
      expect(await run()).toMatchObject({ created: 1 });
      expect((await cursor()).lastSlotAt).toEqual(start);
      clock.set(slot);
      expect(await run()).toMatchObject({ created: 0 });
    });

    it('pays nothing on unusable terms and alerts, once an hour, and never uses the file instead', async () => {
      await addSeller();
      await makeAuto(10000n);
      await addOrder(ORDER_1, 20000n);
      stores.sellerSettings.put(market, SELLER_A, { 'payout-hold-carrier': 3 });
      expect(await run()).toMatchObject({ created: 0, failed: 1, alerts: 1 });
      expect(payouts.rows.size).toBe(1);
      expect(security.events.at(-1)).toMatchObject({
        payload: { sellerId: SELLER_A, reason: 'terms-unavailable' },
      });
      expect(await run()).toMatchObject({ evaluated: 0 });
    });

    it('makes one payout for several missed slots, in the place of the first one, and answers them all', async () => {
      await addSeller();
      await addOrder(ORDER_1, 20000n);
      clock.set(Temporal.Instant.from(fixture.runAt).add({ hours: 384 }));
      await run();
      const terms = (await stores.terms.read(market, SELLER_A))!.at(clock.now())!;
      const latest = latestSlot(
        { weekdays: terms.weekdays, localTime: terms.localTime },
        fixture.zone,
        T0,
        clock.now(),
      )!;
      expect(payouts.rows.size).toBe(1);
      const missed = slotsBetween(terms, fixture.zone, T0, clock.now());
      expect(missed.length).toBeGreaterThan(1);
      expect(only().slotAt.toString()).toBe(missed[0]!.toString());
      const { lastSlotAt } = await cursor();
      expect(lastSlotAt.toString()).toBe(latest.toString());
    });

    it('skips a seller with no approved zone, alerts once and never uses the Market zone', async () => {
      await addSeller();
      await addOrder(ORDER_1, 20000n);
      access.zonesBySeller.delete(SELLER_A);
      await run();
      expect(payouts.rows.size).toBe(0);
      expect(await cursor()).toMatchObject({ blockReason: 'zone-missing', nextSlotAt: null });
      expect(alerts()).toHaveLength(1);
      expect(alerts()[0]!.payload).toEqual({ sellerId: SELLER_A, reason: 'zone-missing' });
      clock.advance(Temporal.Duration.from({ hours: 2 }));
      await run();
      expect(alerts()).toHaveLength(1);
      // A draft zone is no zone either.
      access.zonesBySeller.set(SELLER_A, { zone: fixture.zone, provisional: true });
      clock.advance(Temporal.Duration.from({ hours: 2 }));
      await run();
      expect(payouts.rows.size).toBe(0);
    });

    it.each([
      ['the account is not ready', 'account-not-ready'],
      ['the seller is not approved', 'payouts-paused'],
      ['the owner second factor is missing', 'second-factor-required'],
      ['the business number is not checked again', 'business-id-recheck'],
    ] as const)('holds the slot open when %s, then pays once it clears', async (_label, reason) => {
      await addSeller();
      await makeAuto(10000n);
      await addOrder(ORDER_1, 20000n);
      if (reason === 'account-not-ready') payments.ready.delete(SELLER_A);
      if (reason === 'payouts-paused') access.eligibleSellers.delete(SELLER_A);
      if (reason === 'second-factor-required' || reason === 'business-id-recheck') {
        prerequisites.answer = reason;
      }
      const before = await cursor();
      await run();
      expect(payouts.rows.size).toBe(1);
      const blocked = await cursor();
      expect(blocked.blockReason).toBe(reason);
      expect(blocked.lastSlotAt.toString()).toBe(before.lastSlotAt.toString());
      expect(payments.instructed).toEqual([]);

      payments.ready.add(SELLER_A);
      access.eligibleSellers.add(SELLER_A);
      prerequisites.answer = 'ok';
      clock.advance(Temporal.Duration.from({ hours: 1 }));
      await run();
      expect(only().state).toBe('instructed');
      expect(only().slotAt.toString()).toBe(Temporal.Instant.from(fixture.slot).toString());
    });

    it('names a reported change of the payout account as the reason, not a pause', async () => {
      await addSeller();
      await makeAuto(10000n);
      await addOrder(ORDER_1, 20000n);
      payments.instructAnswer = {
        kind: 'refused',
        code: 'payments.transfer.account-under-review',
      };
      await run();
      // The seller reads why, not "paused"; nobody is asked to approve a payout for it.
      expect((await cursor()).blockReason).toBe('account-under-review');
      const next = must(await new ViewNextPayout(gate, deps).execute(sellerCtx, undefined));
      expect(next.blockReason).toBe('account-under-review');
    });

    it('sends nothing and tells the seller while real payouts are not open, then pays', async () => {
      await addSeller();
      await makeAuto(10000n);
      await addOrder(ORDER_1, 20000n);
      const next = async () =>
        must(await new ViewNextPayout(gate, deps).execute(sellerCtx, undefined));
      prerequisites.answer = 'not-open';
      const before = await cursor();
      expect(await run()).toMatchObject({ created: 0, blocked: 0, skipped: 1, alerts: 0 });
      expect(payouts.rows.size).toBe(1);
      expect(payments.instructed).toEqual([]);
      const after = await cursor();
      expect(after.blockReason).toBeNull();
      expect(after.lastSlotAt.toString()).toBe(before.lastSlotAt.toString());
      expect(await next()).toMatchObject({
        slotAt: null,
        estimatedAmount: { amountMinor: 20000n },
        blockReason: 'payouts-not-open',
      });

      // What the seller can put right is said first.
      payments.ready.delete(SELLER_A);
      clock.advance(Temporal.Duration.from({ hours: 1 }));
      await run();
      expect((await next()).blockReason).toBe('account-not-ready');
      payments.ready.add(SELLER_A);
      clock.advance(Temporal.Duration.from({ hours: 1 }));
      await run();
      expect((await next()).blockReason).toBe('payouts-not-open');

      prerequisites.answer = 'ok';
      clock.advance(Temporal.Duration.from({ hours: 1 }));
      await run();
      expect(only().state).toBe('instructed');
      expect(only().slotAt.toString()).toBe(Temporal.Instant.from(fixture.slot).toString());
    });

    it('pays nothing on an answer of the prerequisites that it does not know', async () => {
      await addSeller();
      await makeAuto(10000n);
      await addOrder(ORDER_1, 20000n);
      prerequisites.answer = 'a-new-answer' as never;
      const summary = await run();
      expect(summary).toMatchObject({ created: 0, instructed: 0, skipped: 1 });
      expect(payments.instructed).toEqual([]);
      expect([...payouts.rows.values()].filter((row) => row.state !== 'paid')).toEqual([]);
    });

    it('decides nothing when another module cannot answer', async () => {
      await addSeller();
      await addOrder(ORDER_1, 20000n);
      access.unavailable = true;
      expect(await run()).toMatchObject({ skipped: 1, created: 0 });
      access.unavailable = false;
      payments.unavailable = true;
      expect(await run()).toMatchObject({ skipped: 1, created: 0 });
      payments.unavailable = false;
      prerequisites.answer = 'unavailable';
      expect(await run()).toMatchObject({ skipped: 1, created: 0 });
      expect(payouts.rows.size).toBe(0);
      expect((await cursor()).lastSlotAt.toString()).toBe(T0.toString());
    });

    it('keeps the money of a held seller order out, and of a held seller altogether', async () => {
      await addSeller();
      await makeAuto(10000n);
      await addOrder(ORDER_1, 20000n);
      await addOrder(ORDER_2, 9000n);
      await hold('dispute', ORDER_1);
      await run();
      expect(only()).toMatchObject({ gross: 9000n });

      // A second seller: a hold on the whole seller pays nothing.
      await addSeller(SELLER_B);
      await addOrder(id<'SellerOrder'>(0x211), 20000n, SELLER_B);
      await stores.holds.insertIfAbsent(market, {
        id: id<'PayoutHold'>(0x3b0),
        sellerId: SELLER_B,
        sellerOrderId: null,
        reason: 'seller-suspended',
        origin: 'system',
        sourceRef: 'suspended',
        placedBy: null,
        placedAt: T0,
        releasedAt: null,
        releasedBy: null,
        releaseReason: null,
      });
      clock.advance(Temporal.Duration.from({ hours: 2 }));
      await run();
      expect(await cursor(SELLER_B)).toMatchObject({ blockReason: 'payouts-paused' });
      expect(
        [...payouts.rows.values()].filter(
          (row) => row.sellerId === SELLER_B && row.state !== 'paid',
        ),
      ).toEqual([]);
    });

    it('works at most 100 sellers per batch', async () => {
      const limits: number[] = [];
      const listDue = stores.cursors.listDue.bind(stores.cursors);
      stores.cursors.listDue = (m, now, stale, limit) => {
        limits.push(limit);
        return listDue(m, now, stale, limit);
      };
      for (let n = 0; n < 120; n += 1) {
        const sellerId = id<'Seller'>(0x1000 + n);
        await addSeller(sellerId);
        await addOrder(id<'SellerOrder'>(0x5000 + n), 20000n, sellerId);
      }
      const summary = await run();
      expect(summary).toMatchObject({ evaluated: 120, created: 120 });
      // 100 new ones each time: room is added for those already seen, which may still be due.
      expect(limits).toEqual([100, 200, 220]);
    });

    it('does not read or write another Market', async () => {
      await addSeller();
      await addOrder(ORDER_1, 20000n);
      const elsewhere = testCallContext(otherMarket, 'system', 'cp-system-other');
      must(await new RunPayouts(gate, deps).execute(elsewhere, {}));
      expect(payouts.rows.size).toBe(0);
    });
  });

  // --- sending ----------------------------------------------------------------------------------

  describe('an error at one seller', () => {
    const ORDER_B = id<'SellerOrder'>(0x20b);
    const hours = (count: number) => Temporal.Duration.from({ hours: count });
    const minutes = (count: number) => Temporal.Duration.from({ minutes: count });
    const breakPlanOf = (broken: (sellerId: Id<'Seller'>) => boolean) => {
      const read = payouts.position.bind(payouts);
      return jest
        .spyOn(payouts, 'position')
        .mockImplementation((target, sellerId) =>
          broken(sellerId) ? Promise.reject(new Error('P2029')) : read(target, sellerId),
        );
    };
    const of = (sellerId: Id<'Seller'>) =>
      [...payouts.rows.values()].filter(
        (row) => row.sellerId === sellerId && row.id !== id<'Payout'>(0x900),
      );
    const twoSellers = async () => {
      await addSeller(SELLER_A);
      await addOrder(ORDER_1, 20000n, SELLER_A);
      await addSeller(SELLER_B);
      await addOrder(ORDER_B, 30000n, SELLER_B);
    };

    it('works out the sellers after it, alerts an admin, and tries that seller again in an hour', async () => {
      await twoSellers();
      const before = await cursor(SELLER_A);
      const broken = breakPlanOf((sellerId) => sellerId === SELLER_A);
      expect(await run()).toMatchObject({ evaluated: 2, created: 1, failed: 1, alerts: 1 });
      expect(of(SELLER_A)).toEqual([]);
      expect(of(SELLER_B)).toHaveLength(1);
      expect(alerts().map((event) => event.payload)).toEqual([
        { sellerId: SELLER_A, reason: 'run-failed' },
      ]);
      // The slot stays open: the money is late, never skipped.
      const after = await cursor(SELLER_A);
      expect(after.lastSlotAt.equals(before.lastSlotAt)).toBe(true);
      expect(after.nextSlotAt!.equals(clock.now().add(hours(1)))).toBe(true);

      clock.advance(minutes(15));
      expect(await run()).toMatchObject({ failed: 0 });
      broken.mockRestore();
      clock.advance(minutes(45));
      expect(await run()).toMatchObject({ created: 1, failed: 0 });
      expect(of(SELLER_A)).toHaveLength(1);
      expect(of(SELLER_B)).toHaveLength(1);
    });

    it('never sends twice when the answer to a transfer is lost: the reconcile job settles it', async () => {
      await addSeller(SELLER_A);
      await makeAuto(10000n);
      await addOrder(ORDER_1, 20000n, SELLER_A);
      await addSeller(SELLER_B);
      await addOrder(ORDER_B, 30000n, SELLER_B);
      const instruct = payments.instruct.bind(payments);
      const lost = jest.spyOn(payments, 'instruct').mockImplementation(async (context, request) => {
        await instruct(context, request);
        throw new Error('connection reset');
      });
      expect(await run()).toMatchObject({ created: 2, pendingAnswer: 1, failed: 1, instructed: 0 });
      lost.mockRestore();
      const [sent] = of(SELLER_A);
      expect(sent!.state).toBe('instructing');
      expect(of(SELLER_B)).toHaveLength(1);
      expect(alerts().map((event) => event.payload)).toEqual([
        { sellerId: SELLER_A, reason: 'run-failed' },
      ]);

      // While the answer is open no run makes or sends another payout, at the next slot either.
      for (const step of [minutes(15), hours(1), hours(192)]) {
        clock.advance(step);
        await run();
      }
      expect(of(SELLER_A)).toHaveLength(1);
      expect(payments.instructed.map((call) => call.instructionKey)).toEqual([sent!.id]);

      payments.transfers.set(sent!.id, {
        instructionKey: sent!.id,
        state: 'executed',
        transferExecutionId: TRANSFER,
        amountMinor: sent!.transfer,
        currency: sent!.currency,
      });
      expect(documents.invoices).toEqual([]);
      expect(await reconcile()).toMatchObject({ paid: 1 });
      expect(documents.invoices).toHaveLength(1);
      expect(payments.instructed).toHaveLength(1);
    });

    it('keeps a waiting payout that cannot be checked, goes on, and alerts once an hour', async () => {
      await twoSellers();
      await run();
      for (const sellerId of [SELLER_A, SELLER_B]) {
        const [waiting] = of(sellerId);
        must(
          await new ApprovePayout(gate, deps).execute(admin, {
            payoutId: waiting!.id,
            amountMinor: waiting!.transfer.toString(),
          }),
        );
      }
      const broken = breakPlanOf((sellerId) => sellerId === SELLER_A);
      expect(await run()).toMatchObject({ instructed: 1, failed: 1, alerts: 1 });
      expect(of(SELLER_A)[0]!.state).toBe('approved');
      expect(of(SELLER_B)[0]!.state).toBe('instructed');
      for (const [passed, raised] of [
        [15, 1],
        [30, 1],
        [45, 1],
        [60, 2],
      ] as const) {
        clock.advance(minutes(15));
        expect(await run()).toMatchObject({ failed: 1 });
        expect([passed, alerts().length]).toEqual([passed, raised]);
      }
      broken.mockRestore();
      clock.advance(minutes(15));
      expect(await run()).toMatchObject({ instructed: 1, failed: 0 });
      expect(payments.instructed.map((call) => call.sellerId)).toEqual([SELLER_B, SELLER_A]);
    });

    it('reports the job as failed when the failure cannot be written down, after the other sellers', async () => {
      await twoSellers();
      breakPlanOf((sellerId) => sellerId === SELLER_A);
      jest.spyOn(security, 'record').mockRejectedValue(new Error('no connection'));
      await expect(run()).rejects.toBeInstanceOf(PayoutFailuresUnrecordedError);
      expect(of(SELLER_B)).toHaveLength(1);
    });

    it('alerts also when the cursor of the seller is what fails, and still goes on', async () => {
      await twoSellers();
      const lock = stores.cursors.lock.bind(stores.cursors);
      jest.spyOn(stores.cursors, 'lock').mockImplementation((target, sellerId) => {
        if (sellerId === SELLER_A) throw new Error('55P03');
        return lock(target, sellerId);
      });
      expect(await run()).toMatchObject({ created: 1, failed: 1, alerts: 1 });
      expect(of(SELLER_A)).toEqual([]);
      expect(of(SELLER_B)).toHaveLength(1);
    });

    it('keeps the payout of a unit that committed before the error, and makes no other', async () => {
      await addSeller(SELLER_A);
      await addOrder(ORDER_1, 20000n, SELLER_A);
      const work = deps.unitOfWork.run.bind(deps.unitOfWork);
      let lost = 0;
      jest.spyOn(deps.unitOfWork, 'run').mockImplementation(async (target, inUnit, options) => {
        const made = payouts.rows.size;
        const result = await work(target, inUnit, options);
        if (payouts.rows.size === made) return result;
        lost += 1;
        throw new Error('connection lost at commit');
      });
      expect(await run()).toMatchObject({ created: 0, failed: 1, alerts: 1 });
      const slot = (await cursor(SELLER_A)).lastSlotAt;
      expect(slot.equals(of(SELLER_A)[0]!.slotAt)).toBe(true);
      clock.advance(hours(1));
      expect(await run()).toMatchObject({ created: 0, failed: 0 });
      expect(lost).toBe(1);
      expect(of(SELLER_A)).toHaveLength(1);
    });

    it('raises a bounded number of alerts when every seller fails, and moves every cursor', async () => {
      const sellers = MAX_FAILURE_ALERTS + 3;
      for (let n = 0; n < sellers; n += 1) {
        const sellerId = id<'Seller'>(0x700 + n);
        await addSeller(sellerId);
        await addOrder(id<'SellerOrder'>(0x800 + n), 20000n, sellerId);
      }
      breakPlanOf(() => true);
      expect(await run()).toMatchObject({ failed: sellers, alerts: MAX_FAILURE_ALERTS });
      clock.advance(minutes(15));
      expect(await run()).toMatchObject({ evaluated: 0, failed: 0 });
    });

    it('stops also when nothing can be written any more after the last alert of the run', async () => {
      const sellers = MAX_FAILURE_ALERTS + MAX_UNRECORDED_FAILURES + 3;
      for (let n = 0; n < sellers; n += 1) {
        const sellerId = id<'Seller'>(0x700 + n);
        await addSeller(sellerId);
        await addOrder(id<'SellerOrder'>(0x800 + n), 20000n, sellerId);
      }
      const plan = breakPlanOf(() => true);
      const lock = stores.cursors.lock.bind(stores.cursors);
      jest.spyOn(stores.cursors, 'lock').mockImplementation((target, sellerId) => {
        if (alerts().length >= MAX_FAILURE_ALERTS) throw new Error('no connection');
        return lock(target, sellerId);
      });
      await expect(run()).rejects.toMatchObject({ count: MAX_UNRECORDED_FAILURES });
      expect(plan).toHaveBeenCalledTimes(MAX_FAILURE_ALERTS + MAX_UNRECORDED_FAILURES);
    });

    it('stops when no failure can be written down: the fault is not one seller', async () => {
      for (let n = 0; n < MAX_UNRECORDED_FAILURES + 3; n += 1) {
        const sellerId = id<'Seller'>(0x700 + n);
        await addSeller(sellerId);
        await addOrder(id<'SellerOrder'>(0x800 + n), 20000n, sellerId);
      }
      const plan = breakPlanOf(() => true);
      jest.spyOn(security, 'record').mockRejectedValue(new Error('no connection'));
      await expect(run()).rejects.toMatchObject({ count: MAX_UNRECORDED_FAILURES });
      expect(plan).toHaveBeenCalledTimes(MAX_UNRECORDED_FAILURES);
      expect(payouts.rows.size).toBe(0);
    });
  });

  describe('instructing the transfer', () => {
    const autoSetup = async () => {
      await addSeller();
      await makeAuto(10000n);
      await addOrder(ORDER_1, 20000n);
    };

    it('closes a refused payout as not sent and frees its seller orders for a new payout', async () => {
      await autoSetup();
      payments.instructAnswer = { kind: 'refused', code: 'payments.transfer.account-not-ready' };
      const summary = await run();
      expect(summary).toMatchObject({ notSent: 1, instructed: 0 });
      const first = only();
      expect(first).toMatchObject({
        state: 'not-sent',
        outcomeCode: 'payments.transfer.account-not-ready',
      });
      // The seller can act on this one; no operator alert.
      expect((await cursor()).blockReason).toBe('account-not-ready');
      expect(alerts()).toEqual([]);

      payments.instructAnswer = { kind: 'accepted', transferExecutionId: TRANSFER };
      payments.ready.add(SELLER_A);
      // The slot was answered: the money is proposed again at the next one.
      clock.advance(Temporal.Duration.from({ hours: 192 }));
      await run();
      const second = [...payouts.rows.values()].find((row) => row.state === 'instructed')!;
      // A retry is a new payout with a new instruction key.
      expect(second.id).not.toBe(first.id);
      expect(second.gross).toBe(20000n);
    });

    it('raises an operator alert for a refusal the seller cannot act on, and shows a pause', async () => {
      await autoSetup();
      payments.instructAnswer = { kind: 'refused', code: 'payments.transfer.over-limit' };
      await run();
      expect((await cursor()).blockReason).toBe('payouts-paused');
      expect(alerts().map((event) => event.payload)).toEqual([
        { sellerId: SELLER_A, reason: 'transfer-refused' },
      ]);
    });

    it('unwinds a payout whose seller was suspended after the gate, minutes before the send', async () => {
      await autoSetup();
      // Call 1 is the gate of the evaluation; call 2 is the re-check right before the send. The
      // suspension lands in between, the way a delayed seller-suspended event would.
      access.onEligible = (call) => {
        if (call === 2) {
          clock.advance(Temporal.Duration.from({ minutes: 4 }));
          access.eligibleSellers.delete(SELLER_A);
        }
      };
      const summary = await run();
      expect(payments.instructed).toEqual([]);
      const unwound = only();
      expect(payments.abandoned).toEqual([unwound.id]);
      expect(summary).toMatchObject({ notSent: 1, instructed: 0 });
      // Nothing was sent, so no quarantine: closed at once and the seller orders are free.
      expect(unwound).toMatchObject({ state: 'not-sent', outcomeCode: 'payout-unwound' });
      expect(unwound.abandonedAt).toBeNull();
      expect((await payouts.position(market, SELLER_A)).itemAmounts.has(ORDER_1)).toBe(false);
    });

    it('unwinds when the re-check cannot be answered, and sends nothing', async () => {
      await autoSetup();
      access.onEligible = (call) => {
        if (call === 2) access.unavailable = true;
      };
      await run();
      expect(payments.instructed).toEqual([]);
      expect(only()).toMatchObject({ state: 'not-sent', outcomeCode: 'payout-unwound' });
    });

    it('leaves the payout instructing when the fence cannot be confirmed', async () => {
      await autoSetup();
      access.onEligible = (call) => {
        if (call === 2) access.eligibleSellers.delete(SELLER_A);
      };
      payments.abandonAnswer = { kind: 'in-flight' };
      const summary = await run();
      expect(payments.instructed).toEqual([]);
      expect(summary.pendingAnswer).toBe(1);
      expect(only().state).toBe('instructing');
    });

    it('takes a transfer that was already sent when the fence is refused', async () => {
      await autoSetup();
      access.onEligible = (call) => {
        if (call === 2) access.eligibleSellers.delete(SELLER_A);
      };
      payments.abandonAnswer = { kind: 'already-sent', transferExecutionId: TRANSFER };
      await run();
      expect(only()).toMatchObject({ state: 'instructed', transferExecutionId: TRANSFER });
    });

    it('keeps a payout instructing on idempotency.key-reused, and raises an alert', async () => {
      await autoSetup();
      payments.instructAnswer = { kind: 'refused', code: 'idempotency.key-reused' };
      const summary = await run();
      expect(summary).toMatchObject({ notSent: 0, pendingAnswer: 1 });
      expect(only().state).toBe('instructing');
      expect((await payouts.position(market, SELLER_A)).itemAmounts.has(ORDER_1)).toBe(true);
      expect(alerts().map((event) => event.payload)).toEqual([
        { sellerId: SELLER_A, reason: 'transfer-refused' },
      ]);
    });

    it('leaves an unanswered payout instructing, and never sends it again from the run', async () => {
      await autoSetup();
      payments.instructAnswer = 'unavailable';
      const summary = await run();
      expect(summary).toMatchObject({ pendingAnswer: 1, instructed: 0 });
      expect(only().state).toBe('instructing');
      clock.advance(Temporal.Duration.from({ hours: 2 }));
      await run();
      expect(payments.instructed).toHaveLength(1);
    });
  });

  // --- approval ---------------------------------------------------------------------------------

  describe('approving a payout', () => {
    const waiting = async () => {
      await addSeller();
      await addOrder(ORDER_1, 20000n);
      await run();
      return only();
    };
    const approve = (payoutId: unknown, amountMinor: unknown, context: CallContext = admin) =>
      new ApprovePayout(gate, deps).execute(context, { payoutId, amountMinor });

    it('binds the echoed amount, audits, spends the step-up once, and leaves the sending to the worker', async () => {
      const payout = await waiting();
      const result = must(await approve(payout.id, '20000'));
      expect(result).toMatchObject({ state: 'approved', approvedBy: ADMIN });
      expect(result.transfer).toEqual({ amountMinor: 20000n, currency: fixture.currency });
      expect(only()).toMatchObject({
        state: 'approved',
        approval: { approvedBy: ADMIN, approvedTransfer: 20000n },
      });
      expect(stores.stepUp.spent).toEqual(['commission-payouts.payout.approve']);
      expect(audit.entries.map((entry) => entry.action)).toEqual([
        'commission-payouts.payout.approve',
      ]);
      expect(json(audit.entries)).not.toContain('secret');
      expect(payments.instructed).toEqual([]);

      // The worker instructs it at its next run, after the checks of that day.
      clock.advance(Temporal.Duration.from({ minutes: 15 }));
      const summary = await run();
      expect(summary.instructed).toBe(1);
      expect(only().state).toBe('instructed');
      expect(payments.instructed).toHaveLength(1);
    });

    it('refuses an amount that is not the transfer, without spending the proof', async () => {
      const payout = await waiting();
      const result = await approve(payout.id, '19999');
      expect(result).toEqual({
        ok: false,
        error: { code: 'commission-payouts.payout.amount-changed' },
      });
      expect(stores.stepUp.spent).toEqual([]);
      expect(only().state).toBe('awaiting-approval');
      expect(audit.entries).toEqual([]);
    });

    it('refuses a payout that does not wait, and approving twice', async () => {
      const payout = await waiting();
      must(await approve(payout.id, '20000'));
      expect(await approve(payout.id, '20000')).toEqual({
        ok: false,
        error: { code: 'commission-payouts.payout.not-awaiting-approval' },
      });
      expect(stores.stepUp.spent).toHaveLength(1);
    });

    it('answers the same for an unknown payout and one of another Market', async () => {
      const payout = await waiting();
      const unknown = await approve(id<'Payout'>(0xdead), '20000');
      const foreign = await approve(payout.id, '20000', actorOf(otherMarket, 'admin', null));
      expect(unknown).toEqual({
        ok: false,
        error: { code: 'commission-payouts.payout-not-found' },
      });
      expect(foreign).toEqual(unknown);
      expect(only().state).toBe('awaiting-approval');
    });

    it('validates the id and the amount text before anything else', async () => {
      const result = await approve('x', 20000);
      expect(result).toEqual({
        ok: false,
        error: {
          code: 'validation.failed',
          fields: [
            { path: 'payoutId', code: 'format' },
            { path: 'amountMinor', code: 'required' },
          ],
        },
      });
      expect(await approve(id<'Payout'>(1), '-5')).toMatchObject({
        ok: false,
        error: { fields: [{ path: 'amountMinor', code: 'format' }] },
      });
    });

    it('is refused for a seller, and spends no proof there', async () => {
      const payout = await waiting();
      expect(await approve(payout.id, '20000', sellerCtx)).toEqual({
        ok: false,
        error: { code: 'access.denied' },
      });
      expect(stores.stepUp.spent).toEqual([]);
      expect(only().state).toBe('awaiting-approval');
    });

    it('returns the step-up refusal as given and approves nothing', async () => {
      const payout = await waiting();
      const refusing = new RefusingStepUp();
      deps = { ...deps, stepUp: refusing };
      expect(await approve(payout.id, '20000')).toEqual({
        ok: false,
        error: {
          code: 'second-factor.required',
          actionKey: 'commission-payouts.payout.approve',
          // What the code must be given for: this payout, this amount, no reason.
          subject: `${payout.id}:20000:none`,
        },
      });
      expect(refusing.calls).toBe(1);
      expect(only().state).toBe('awaiting-approval');
      expect(audit.entries).toEqual([]);
    });

    it.each([
      ['a hold is placed', 'voided.hold'],
      ['a seller order is refunded', 'voided.amount-changed'],
    ] as const)('voids a waiting payout when %s', async (_label, outcome) => {
      const payout = await waiting();
      if (outcome === 'voided.hold') await hold('dispute', ORDER_1);
      else ledger.set(SELLER_A, ORDER_1, 15000n);
      const summary = await run();
      expect(summary.voided).toBe(1);
      expect(only()).toMatchObject({ id: payout.id, state: 'voided', outcomeCode: outcome });
      expect(payments.instructed).toEqual([]);
    });

    it('voids an approved payout whose account stopped being ready, before sending', async () => {
      const payout = await waiting();
      must(await approve(payout.id, '20000'));
      payments.ready.delete(SELLER_A);
      await run();
      expect(only()).toMatchObject({ state: 'voided', outcomeCode: 'voided.account-not-ready' });
      expect(payments.instructed).toEqual([]);
    });

    it.each([
      ['second-factor-required', 'voided.second-factor'],
      ['business-id-recheck', 'voided.business-id-recheck'],
    ] as const)('voids an approved payout on %s, before sending', async (answer, outcomeCode) => {
      const payout = await waiting();
      must(await approve(payout.id, '20000'));
      // The void itself keeps the reason: the second look of the same run gets no answer.
      let looks = 0;
      const check = () => Promise.resolve(looks++ === 0 ? answer : ('unavailable' as const));
      deps = { ...deps, prerequisites: { check, notOpen: () => false } };
      await run();
      expect(only()).toMatchObject({ state: 'voided', outcomeCode });
      expect(payments.instructed).toEqual([]);
      expect(
        must(await new ViewNextPayout(gate, deps).execute(sellerCtx, undefined)).blockReason,
      ).toBe(answer);
    });

    it('keeps an approved payout waiting while the prerequisites cannot be read, and alerts on a fault', async () => {
      const payout = await waiting();
      must(await approve(payout.id, '20000'));
      prerequisites.answer = 'unavailable';
      expect(await run()).toMatchObject({ skipped: 1, voided: 0 });
      deps = {
        ...deps,
        prerequisites: {
          check: () => Promise.reject(new Error('identity is down')),
          notOpen: () => false,
        },
      };
      expect(await run()).toMatchObject({ failed: 1, alerts: 1, voided: 0 });
      expect(only().state).toBe('approved');
      expect(payments.instructed).toEqual([]);
    });

    it('keeps an approved payout while real payouts are not open', async () => {
      const payout = await waiting();
      must(await approve(payout.id, '20000'));
      prerequisites.answer = 'not-open';
      expect(await run()).toMatchObject({ skipped: 1, voided: 0, alerts: 0, failed: 0 });
      expect(only().state).toBe('approved');
      expect(payments.instructed).toEqual([]);
      const view = must(await new ViewNextPayout(gate, deps).execute(sellerCtx, undefined));
      expect(view).toMatchObject({ slotAt: null, blockReason: 'payouts-not-open' });
    });

    it('voids an approved payout whose receivable grew since the approval', async () => {
      await addSeller();
      await makeAuto(10000n);
      stores.sellerSettings.put(market, SELLER_A, { 'payout-approval': 1 }, T0);
      await addOrder(ORDER_1, 20000n);
      await run();
      const payout = only();
      expect(payout.state).toBe('awaiting-approval');
      must(await approve(payout.id, '20000'));
      // A refund on an order that is not in the payout: the seller now owes 3000.
      ledger.set(SELLER_A, PRIOR_ORDER, 7000n);
      clock.advance(Temporal.Duration.from({ minutes: 15 }));
      await run();
      // The slot is still open: the new amount waits for an admin now, not a week later.
      expect([...payouts.rows.values()].slice(1)).toMatchObject([
        { state: 'voided', outcomeCode: 'voided.amount-changed' },
        { state: 'awaiting-approval', transfer: 17000n, slotAt: payout.slotAt },
      ]);
      expect(payments.instructed).toEqual([]);
    });

    it('alerts once when an approval has waited a day', async () => {
      const payout = await waiting();
      clock.set(payout.stateChangedAt.add(APPROVAL_ALERT_AFTER).add({ minutes: 5 }));
      await run();
      expect(alerts().map((event) => event.payload)).toEqual([
        { sellerId: SELLER_A, reason: 'approval-waiting' },
      ]);
      clock.advance(Temporal.Duration.from({ minutes: 15 }));
      await run();
      expect(alerts()).toHaveLength(1);
    });
  });

  // --- reconciliation ---------------------------------------------------------------------------

  describe('reconciling with payments', () => {
    const instructing = async () => {
      await addSeller();
      await makeAuto(10000n);
      await addOrder(ORDER_1, 20000n);
      payments.instructAnswer = 'unavailable';
      await run();
      payments.instructAnswer = { kind: 'accepted', transferExecutionId: TRANSFER };
      return only();
    };
    const lookupIs = (
      payout: Payout,
      state: 'none' | 'reserved' | 'sending' | 'executed' | 'refused' | 'abandoned' | 'failed',
      transferExecutionId: string | null = null,
      amountMinor: bigint | null = payout.transfer,
      currency: string | null = payout.currency,
    ) =>
      payments.transfers.set(payout.id, {
        instructionKey: payout.id,
        state,
        transferExecutionId,
        amountMinor,
        currency,
      });

    /** Open payouts of `count` sellers, the oldest first; payments says each was executed. */
    const executed = async (count: number): Promise<readonly Payout[]> => {
      const opened: Payout[] = [];
      for (let n = 0; n < count; n += 1) {
        const items: PayoutItem[] = [
          { sellerOrderId: id<'SellerOrder'>(0x800 + n), amount: 9000n },
        ];
        const payout = openPayout({
          id: id<'Payout'>(0xa00 + n),
          sellerId: id<'Seller'>(0x700 + n),
          currency: fixture.currency,
          items,
          netted: 0n,
          approvalMode: 'AUTO',
          firstPayout: false,
          minimum: fixture.minimum,
          slotAt: clock.now(),
          now: clock.now(),
        });
        await stores.cursors.ensure(market, payout.sellerId, T0);
        await payouts.insert(market, payout, items);
        lookupIs(payout, 'executed', TRANSFER);
        opened.push(payout);
      }
      return opened;
    };
    const breakSettlingOf = (broken: (payoutId: Id<'Payout'>) => boolean) => {
      const change = payouts.change.bind(payouts);
      return jest
        .spyOn(payouts, 'change')
        .mockImplementation((target, before, after) =>
          broken(before.id) ? Promise.reject(new Error('boom')) : change(target, before, after),
        );
    };
    const stateOf = async (payout: Payout) => (await payouts.find(market, payout.id))!.state;

    it('settles the payouts after one that fails, and alerts once an hour while it lasts', async () => {
      const [stuck, next] = await executed(2);
      const broken = breakSettlingOf((payoutId) => payoutId === stuck!.id);
      expect(await reconcile()).toMatchObject({ asked: 2, paid: 1, errors: 1 });
      expect(await stateOf(stuck!)).toBe('instructing');
      expect(await stateOf(next!)).toBe('paid');
      expect(alerts().map((event) => event.payload)).toEqual([
        { sellerId: stuck!.sellerId, reason: 'reconcile-failed' },
      ]);
      for (let pass = 1; pass <= 12; pass += 1) {
        clock.advance(Temporal.Duration.from({ minutes: 5 }));
        // Between two alerts the job itself is reported as failed.
        if (pass < 12) await expect(reconcile()).rejects.toMatchObject({ count: 1 });
        else expect(await reconcile()).toMatchObject({ errors: 1 });
        expect([pass, alerts().length]).toEqual([pass, pass < 12 ? 1 : 2]);
      }
      broken.mockRestore();
      expect(await reconcile()).toMatchObject({ paid: 1, errors: 0 });
      // Settled by key: nothing was sent again.
      expect(payments.instructed).toEqual([]);
    });

    it('bounds its alerts, and stops when no failure can be written down', async () => {
      const opened = await executed(MAX_FAILURE_ALERTS + 3);
      const change = breakSettlingOf(() => true);
      await expect(reconcile()).rejects.toMatchObject({
        count: opened.length - MAX_FAILURE_ALERTS,
      });
      expect(change).toHaveBeenCalledTimes(opened.length);
      expect(alerts()).toHaveLength(MAX_FAILURE_ALERTS);

      change.mockClear();
      jest.spyOn(security, 'record').mockRejectedValue(new Error('no connection'));
      await expect(reconcile()).rejects.toMatchObject({ count: MAX_UNRECORDED_FAILURES });
      expect(change).toHaveBeenCalledTimes(MAX_UNRECORDED_FAILURES);
    });

    it('asks again by key, and makes the first call itself when payments never saw the key', async () => {
      const payout = await instructing();
      payments.instructed.length = 0;
      const summary = await reconcile();
      expect(summary).toMatchObject({ asked: 1, instructed: 1 });
      expect(payments.instructed.map((call) => call.instructionKey)).toEqual([payout.id]);
      expect(only().state).toBe('instructed');
    });

    it('makes no first call while an earlier given-up transfer is in doubt, or cannot be asked about', async () => {
      const payout = await instructing();
      payments.instructed.length = 0;
      const items = [{ sellerOrderId: ORDER_2, amount: 9000n }];
      const lost: Payout = {
        ...openPayout({
          id: id<'Payout'>(0x8ff),
          sellerId: SELLER_A,
          currency: fixture.currency,
          items,
          netted: 0n,
          approvalMode: 'AUTO',
          firstPayout: false,
          minimum: fixture.minimum,
          slotAt: T0,
          now: T0,
        }),
        state: 'not-sent',
        outcomeCode: 'payout-unwound',
      };
      await payouts.insert(market, lost, items);
      lookupIs(lost, 'executed', PRIOR_TRANSFER);
      expect(await reconcile()).toMatchObject({ waiting: 1, instructed: 0 });
      expect(payments.instructed).toEqual([]);
      const lookup = payments.lookup.bind(payments);
      const asked = jest
        .spyOn(payments, 'lookup')
        .mockImplementation((context, keys) =>
          keys.includes(lost.id) ? Promise.resolve('unavailable') : lookup(context, keys),
        );
      expect(await reconcile()).toMatchObject({ waiting: 1, instructed: 0 });
      asked.mockRestore();
      expect(payments.instructed).toEqual([]);
      // It sent nothing after all: the call is made.
      lookupIs(lost, 'abandoned');
      expect(await reconcile()).toMatchObject({ instructed: 1 });
      expect(payments.instructed.map((call) => call.instructionKey)).toEqual([payout.id]);
    });

    it('makes no first call when a late transfer became a debt after the payout was planned', async () => {
      const payout = await instructing();
      payments.instructed.length = 0;
      const items = [{ sellerOrderId: ORDER_2, amount: 9000n }];
      const opened = openPayout({
        id: id<'Payout'>(0x8ff),
        sellerId: SELLER_A,
        currency: fixture.currency,
        items,
        netted: 0n,
        approvalMode: 'AUTO',
        firstPayout: false,
        minimum: fixture.minimum,
        slotAt: T0,
        now: T0,
      });
      const lost: Payout = { ...opened, state: 'not-sent', outcomeCode: 'payout-unwound' };
      await payouts.insert(market, lost, items);
      await payouts.postLateTransfer(market, lost, PRIOR_TRANSFER, clock.now());
      expect(await reconcile()).toMatchObject({ waiting: 1, instructed: 0 });
      expect(payments.instructed).toEqual([]);
      // Past the timeout its key is fenced, so the run plans again with the debt.
      clock.advance(Temporal.Duration.from({ hours: 2 }));
      expect(await reconcile()).toMatchObject({ fenced: 1 });
      expect(payments.abandoned).toEqual([payout.id]);
    });

    it('re-checks the seller before it makes the first call itself, and unwinds if it fails', async () => {
      const payout = await instructing();
      payments.instructed.length = 0;
      access.eligibleSellers.delete(SELLER_A);
      const summary = await reconcile();
      expect(payments.instructed).toEqual([]);
      expect(payments.abandoned).toEqual([payout.id]);
      expect(summary).toMatchObject({ notSent: 1, instructed: 0 });
      expect(only()).toMatchObject({ state: 'not-sent', outcomeCode: 'payout-unwound' });
    });

    it('follows an executed transfer to PAID', async () => {
      const payout = await instructing();
      lookupIs(payout, 'executed', TRANSFER);
      expect(await reconcile()).toMatchObject({ paid: 1 });
      expect(only()).toMatchObject({ state: 'paid', transferExecutionId: TRANSFER });
    });

    it.each(['executed', 'failed'] as const)(
      'leaves the payout as it is and alerts when the %s transfer under its key is for another amount',
      async (state) => {
        const payout = await instructing();
        lookupIs(payout, state, TRANSFER, payout.transfer + 1n);
        expect(await reconcile()).toMatchObject({ paid: 0, failed: 0, instructed: 0, waiting: 1 });
        expect(only()).toMatchObject({ state: 'instructing', transferExecutionId: null });
        expect(alerts().map((event) => event.payload)).toEqual([
          { sellerId: SELLER_A, reason: 'transfer-unmatched' },
        ]);
        // Another currency, or no amount at all, is not this payout's transfer either.
        lookupIs(payout, state, TRANSFER, payout.transfer, 'XXX');
        await reconcile();
        lookupIs(payout, state, TRANSFER, null, null);
        await reconcile();
        expect(only().state).toBe('instructing');
        expect(alerts()).toHaveLength(3);
      },
    );

    it('marks a failed transfer FAILED and frees the seller orders', async () => {
      const payout = await instructing();
      lookupIs(payout, 'failed', TRANSFER);
      expect(await reconcile()).toMatchObject({ failed: 1 });
      expect(only()).toMatchObject({ state: 'failed', outcomeCode: 'transfer-failed' });
      expect(documents.invoices).toEqual([]);
      expect((await payouts.position(market, SELLER_A)).itemAmounts.has(ORDER_1)).toBe(false);
    });

    it('closes a transfer payments refused as NOT_SENT', async () => {
      const payout = await instructing();
      lookupIs(payout, 'refused');
      expect(await reconcile()).toMatchObject({ notSent: 1 });
      expect(only()).toMatchObject({ state: 'not-sent', outcomeCode: 'transfer-refused' });
    });

    it('changes nothing when payments cannot answer', async () => {
      await instructing();
      payments.lookupUnavailable = true;
      expect(await reconcile()).toMatchObject({ asked: 0, waiting: 1 });
      expect(only().state).toBe('instructing');
    });

    it('fences after the send timeout, waits out the quarantine, then unwinds', async () => {
      const payout = await instructing();
      lookupIs(payout, 'none');
      // Inside the timeout (twice payments send lease: 120 s) nothing is fenced.
      clock.advance(Temporal.Duration.from({ seconds: 119 }));
      lookupIs(payout, 'reserved');
      expect(await reconcile()).toMatchObject({ fenced: 0, waiting: 1 });
      expect(payments.abandoned).toEqual([]);

      clock.advance(Temporal.Duration.from({ seconds: 2 }));
      payments.abandonAnswer = { kind: 'abandoned' };
      expect(await reconcile()).toMatchObject({ fenced: 1 });
      expect(payments.abandoned).toEqual([payout.id]);
      const fenced = only();
      expect(fenced.state).toBe('instructing');
      expect(fenced.abandonedAt).not.toBeNull();

      // The quarantine: asked again only 15 minutes after the fence.
      clock.advance(Temporal.Duration.from({ minutes: 14 }));
      lookupIs(payout, 'abandoned');
      expect(await reconcile()).toMatchObject({ waiting: 1 });
      expect(payments.abandoned).toHaveLength(1);

      clock.advance(Temporal.Duration.from({ minutes: 2 }));
      payments.abandonAnswer = { kind: 'still-abandoned' };
      expect(await reconcile()).toMatchObject({ notSent: 1 });
      expect(only()).toMatchObject({ state: 'not-sent', outcomeCode: 'payout-unwound' });
    });

    it('takes a transfer that turns out to have been sent when the fence is refused', async () => {
      const payout = await instructing();
      lookupIs(payout, 'sending');
      clock.advance(Temporal.Duration.from({ minutes: 5 }));
      payments.abandonAnswer = { kind: 'already-sent', transferExecutionId: TRANSFER };
      expect(await reconcile()).toMatchObject({ instructed: 1 });
      expect(only()).toMatchObject({ state: 'instructed', transferExecutionId: TRANSFER });
    });

    it('does not fence while the send is still in flight at payments', async () => {
      const payout = await instructing();
      lookupIs(payout, 'sending');
      clock.advance(Temporal.Duration.from({ minutes: 5 }));
      payments.abandonAnswer = { kind: 'in-flight' };
      expect(await reconcile()).toMatchObject({ fenced: 0, waiting: 1 });
      expect(only().abandonedAt).toBeNull();
    });
  });

  // --- the consumer of the transfer event ---------------------------------------------------------

  describe('the transfer-changed consumer', () => {
    const instructed = async () => {
      await addSeller();
      await makeAuto(10000n);
      await addOrder(ORDER_1, 20000n);
      await run();
      return only();
    };
    const apply = (transferExecutionId: unknown, n = 1) =>
      new ApplyTransferChange(gate, deps).execute(system, {
        delivery: delivery(n),
        transferExecutionId: transferExecutionId as string,
        sellerId: SELLER_A,
      });

    it('marks the payout PAID from what payments holds for its key, once per delivery', async () => {
      const payout = await instructed();
      payments.transfers.set(payout.id, {
        instructionKey: payout.id,
        state: 'executed',
        transferExecutionId: TRANSFER,
        amountMinor: payout.transfer,
        currency: payout.currency,
      });
      expect(await apply(TRANSFER)).toEqual(ok('paid'));
      expect(only().state).toBe('paid');
      expect(await apply(TRANSFER)).toEqual(ok('already-handled'));
      expect(documents.invoices).toEqual([payout.id]);
    });

    it('marks it FAILED when the transfer failed', async () => {
      const payout = await instructed();
      payments.transfers.set(payout.id, {
        instructionKey: payout.id,
        state: 'failed',
        transferExecutionId: TRANSFER,
        amountMinor: payout.transfer,
        currency: payout.currency,
      });
      expect(await apply(TRANSFER)).toEqual(ok('failed'));
      expect(only()).toMatchObject({ state: 'failed', outcomeCode: 'transfer-failed' });
    });

    it('changes nothing for a transfer that has not finished', async () => {
      const payout = await instructed();
      payments.transfers.set(payout.id, {
        instructionKey: payout.id,
        state: 'sending',
        transferExecutionId: TRANSFER,
        amountMinor: payout.transfer,
        currency: payout.currency,
      });
      expect(await apply(TRANSFER)).toEqual(ok('unchanged'));
      expect(only().state).toBe('instructed');
    });

    it('asks for a retry when no payout owns the transfer yet, and refuses a bad id', async () => {
      await instructed();
      expect(await apply(id<'TransferExecution'>(0x999))).toEqual({
        ok: false,
        error: { code: 'commission-payouts.try-again' },
      });
      expect(await apply('nope')).toEqual({ ok: false, error: { code: 'validation.failed' } });
    });

    it.each([
      ['another amount', (p: Payout) => ({ amountMinor: p.transfer - 1n, currency: p.currency })],
      ['another currency', (p: Payout) => ({ amountMinor: p.transfer, currency: 'XXX' })],
      ['no amount', () => ({ amountMinor: null, currency: null })],
    ] as const)(
      'raises an alert and changes nothing when the record under the key has %s',
      async (_label, amount) => {
        const payout = await instructed();
        for (const state of ['executed', 'failed'] as const) {
          payments.transfers.set(payout.id, {
            instructionKey: payout.id,
            state,
            transferExecutionId: TRANSFER,
            ...amount(payout),
          });
          expect(await apply(TRANSFER, state === 'executed' ? 1 : 2)).toEqual(ok('alerted'));
          expect(only().state).toBe('instructed');
        }
        expect(alerts().map((event) => event.payload)).toEqual([
          { sellerId: SELLER_A, reason: 'transfer-unmatched' },
          { sellerId: SELLER_A, reason: 'transfer-unmatched' },
        ]);
      },
    );

    it('raises an alert instead of paying when payments holds another transfer for the key', async () => {
      const payout = await instructed();
      payments.transfers.set(payout.id, {
        instructionKey: payout.id,
        state: 'executed',
        transferExecutionId: id<'TransferExecution'>(0x777),
        amountMinor: payout.transfer,
        currency: payout.currency,
      });
      expect(await apply(TRANSFER)).toEqual(ok('alerted'));
      expect(only().state).toBe('instructed');
      expect(alerts().map((event) => event.payload)).toEqual([
        { sellerId: SELLER_A, reason: 'transfer-unmatched' },
      ]);
    });
  });

  // --- what admins see ----------------------------------------------------------------------------

  describe('the admin views', () => {
    const list = (input: Record<string, unknown>, context: CallContext = admin) => {
      const held = new ScriptedProbe(true);
      const listDeps: AdminPayoutListDependencies = {
        unitOfWork: deps.unitOfWork,
        payouts: new MemoryAdminPayoutList(payouts, stores.holds),
        sellerNames: names,
        storeSearch: new FakeStoreSearch(names.names),
        probes: Object.fromEntries(PAYOUT_ROW_KEYS.map((k) => [k, held])),
        sheetWriter: new ExceljsSheetWriter(),
        clock,
      };
      return new ListPayouts(gate, listDeps).execute(context, input);
    };
    const view = (payoutId: unknown, context: CallContext = admin) =>
      new ViewPayout(gate, deps).execute(context, { payoutId });

    const several = async () => {
      for (let n = 0; n < 3; n += 1) {
        const sellerId = id<'Seller'>(0x60 + n);
        await addSeller(sellerId);
        await addOrder(id<'SellerOrder'>(0x600 + n), 20000n + BigInt(n), sellerId);
        names.names.set(sellerId, `Store ${n}`);
        clock.advance(Temporal.Duration.from({ seconds: 1 }));
      }
      await run();
    };

    it('lists newest first, in pages, with the store name', async () => {
      await several();
      const first = must(await list({ limit: 2 }));
      expect(first.payouts).toHaveLength(2);
      expect(first.nextCursor).not.toBeNull();
      expect(first.payouts[0]!.storeName).toMatch(/^Store /);
      const second = must(await list({ limit: 2, cursor: first.nextCursor }));
      expect(second.payouts).toHaveLength(1);
      expect(second.nextCursor).toBeNull();
      const ids = [...first.payouts, ...second.payouts].map((row) => row.payoutId);
      expect(new Set(ids).size).toBe(3);
    });

    it('filters by state in either spelling and refuses what it does not know', async () => {
      await several();
      expect(must(await list({ status: 'AWAITING_APPROVAL' })).payouts).toHaveLength(3);
      expect(must(await list({ status: 'awaiting-approval' })).payouts).toHaveLength(3);
      expect(must(await list({ status: 'paid' })).payouts).toHaveLength(0);
      expect(await list({ status: 'nonsense', cursor: 'x', limit: 0 })).toEqual({
        ok: false,
        error: {
          code: 'validation.failed',
          fields: [
            { path: 'status', code: 'value' },
            { path: 'limit', code: 'range' },
            { path: 'cursor', code: 'format' },
          ],
        },
      });
    });

    it('shows one payout with its items, the limits and the day total', async () => {
      await addSeller();
      await makeAuto(10000n);
      await addOrder(ORDER_1, 20000n);
      await run();
      const payout = only();
      const detail = must(await view(payout.id));
      expect(detail).toMatchObject({
        payoutId: payout.id,
        state: 'instructed',
        accountReadiness: 'ready',
        lastBankChangeAt: null,
        items: [{ sellerOrderId: ORDER_1, amount: { amountMinor: 20000n } }],
        orderCount: 1,
      });
      expect(detail.limits).toEqual({
        perTransfer: { amountMinor: 500_000n, currency: fixture.currency },
        todayTotal: { amountMinor: 20000n + 0n, currency: fixture.currency },
        dailyAlertLevel: { amountMinor: 2_000_000n, currency: fixture.currency },
        overDailyAlertLevel: false,
        transferAboveLimit: false,
      });
    });

    it('names the seller orders and the approver, each missing on its own', async () => {
      await addSeller();
      const all = Array.from({ length: 101 }, (_, n) => id<'SellerOrder'>(0x700 + n));
      for (const sellerOrderId of all) await addOrder(sellerOrderId, 1000n);
      await run();
      const payoutId = only().id;
      const unit = deps.unitOfWork as FakeUnitOfWork;
      labels.onRead = admins.onRead = () => expect(unit.open).toBe(0);
      const waiting = must(await view(payoutId));
      expect(waiting.approval).toBeNull();
      // The answer names the first 100 orders; the orders list of the payout has them all.
      expect(waiting.items).toHaveLength(100);
      expect(waiting.orderCount).toBe(101);
      expect(waiting.items.every((i) => i.reference === null && i.orderId === null)).toBe(true);
      const order = id<'Order'>(0x101);
      for (const [n, sellerOrderId] of all.entries()) {
        labels.sellerOrders.set(sellerOrderId, {
          orderId: order,
          reference: `MP-7K3D-9QXA-${n + 1}`,
        });
      }
      must(
        await new ApprovePayout(gate, deps).execute(admin, {
          payoutId,
          amountMinor: waiting.transfer.amountMinor.toString(),
        }),
      );
      const unnamed = must(await view(payoutId));
      expect(unnamed.approval).toMatchObject({ approvedBy: ADMIN, approvedByName: null });
      admins.names.set(ADMIN, 'Dana Ali');
      const named = must(await view(payoutId));
      expect(named.approval).toMatchObject({ approvedByName: 'Dana Ali' });
      expect(named.history).toMatchObject([
        { state: 'awaiting-approval', admin: null, outcomeCode: null },
        { state: 'approved', admin: { accountId: ADMIN, name: 'Dana Ali' }, outcomeCode: null },
      ]);
      expect(new Set(named.items.map((i) => i.reference)).size).toBe(100);
      expect(named.items.every((i) => i.orderId === order)).toBe(true);
    });

    it('flags a transfer above the per-transfer limit and a day total over the alert level', async () => {
      await addSeller();
      await addOrder(ORDER_1, 600_000n);
      await run();
      const detail = must(await view(only().id));
      expect(detail.limits).toMatchObject({ transferAboveLimit: true, overDailyAlertLevel: false });
      deps = {
        ...deps,
        payoutPolicy: new FixedPayoutPolicy(
          { AU: 'Australia/Sydney', ZZ: 'Asia/Tokyo' },
          { AU: 'AUD', ZZ: 'JPY' },
          500_000n,
          100_000n,
        ),
      };
      expect(must(await view(only().id)).limits).toMatchObject({ overDailyAlertLevel: true });
    });

    it('answers the same for an unknown payout and a payout of another Market', async () => {
      await addSeller();
      await addOrder(ORDER_1, 20000n);
      await run();
      const unknown = await view(id<'Payout'>(0xbeef));
      expect(unknown).toEqual({
        ok: false,
        error: { code: 'commission-payouts.payout-not-found' },
      });
      expect(await view(only().id, actorOf(otherMarket, 'admin', null))).toEqual(unknown);
      expect(await view('bad')).toMatchObject({ ok: false, error: { code: 'validation.failed' } });
    });

    it('refuses a seller on both admin reads', async () => {
      expect(await list({}, sellerCtx)).toEqual({ ok: false, error: { code: 'access.denied' } });
      expect(await view(id<'Payout'>(1), sellerCtx)).toEqual({
        ok: false,
        error: { code: 'access.denied' },
      });
    });
  });

  // --- what sellers see ---------------------------------------------------------------------------

  describe('the seller views', () => {
    const next = (context: CallContext = sellerCtx) =>
      new ViewNextPayout(gate, deps).execute(context, undefined);
    const history = (input: Record<string, unknown> = {}, context: CallContext = sellerCtx) =>
      new ListOwnPayouts(gate, {
        unitOfWork: deps.unitOfWork,
        payouts: new MemoryAdminPayoutList(payouts, stores.holds),
        access,
        sheetWriter: new ExceljsSheetWriter(),
        clock,
      }).execute(context, input);
    const held = (context: CallContext = sellerCtx) =>
      new ListOwnPayoutHolds(gate, deps).execute(context, undefined);

    it('needs earnings.view for the payouts file, and the gate refuses a team member without it', async () => {
      expect(ExportOwnPayouts.access.rule).toEqual({
        kind: 'permissions',
        allOf: [COMMISSION_PAYOUTS_EARNINGS_VIEW.key],
      });
      // A check that holds no key: the export is refused before anything is read.
      const withoutKeys = createUseCaseGate(markets, {
        check: (_context, declaration) =>
          Promise.resolve(
            declaration.rule.kind === 'permissions'
              ? { allowed: false, denial: { code: 'access.denied' } }
              : { allowed: true },
          ),
      });
      const reader = new MemoryAdminPayoutList(payouts, stores.holds);
      const exported = await new ExportOwnPayouts(withoutKeys, {
        unitOfWork: deps.unitOfWork,
        payouts: reader,
        access,
        sheetWriter: new ExceljsSheetWriter(),
        clock,
      }).execute(sellerCtx, {});
      expect(exported).toEqual({ ok: false, error: { code: 'access.denied' } });
      expect(reader.reads).toBe(0);
    });

    it('estimates the next payout with its slot and amount before the slot', async () => {
      await addSeller();
      await addOrder(ORDER_1, 20000n);
      await stores.cursors.ensure(market, SELLER_A, T0);
      clock.set(T0);
      const view = must(await next());
      expect(view.zone).toBe(fixture.zone);
      expect(view.estimatedAmount).toEqual({ amountMinor: 20000n, currency: fixture.currency });
      expect(view.blockReason).toBeNull();
      expect(Temporal.Instant.compare(view.slotAt!, T0)).toBeGreaterThan(0);
    });

    it.each([
      ['below the minimum', 'below-minimum'],
      ['a missing zone', 'zone-missing'],
      ['a hold on the seller', 'payouts-paused'],
      ['a payout waiting for an admin', 'awaiting-approval'],
    ] as const)('says why nothing is coming: %s', async (_label, reason) => {
      await addSeller();
      await addOrder(ORDER_1, reason === 'below-minimum' ? fixture.minimum - 1n : 20000n);
      if (reason === 'zone-missing') access.zonesBySeller.delete(SELLER_A);
      if (reason === 'payouts-paused') await hold('seller-suspended', null);
      if (reason === 'awaiting-approval') await run();
      const view = must(await next());
      expect(view.blockReason).toBe(reason);
      if (reason === 'zone-missing') expect(view.slotAt).toBeNull();
    });

    it.each(['second-factor-required', 'business-id-recheck'] as const)(
      'tells the seller that %s holds the payout',
      async (answer) => {
        await addSeller();
        await makeAuto(10000n);
        await addOrder(ORDER_1, 20000n);
        prerequisites.answer = answer;
        await run();
        expect(must(await next()).blockReason).toBe(answer);
      },
    );

    it('remembers a reason the last evaluation found until the next one', async () => {
      await addSeller();
      await makeAuto(10000n);
      await addOrder(ORDER_1, 20000n);
      payments.ready.delete(SELLER_A);
      await run();
      expect(must(await next()).blockReason).toBe('account-not-ready');
    });

    it('lists only its own payouts, hides voided ones and says why a transfer did not go', async () => {
      await addSeller();
      await makeAuto(10000n);
      await addOrder(ORDER_1, 20000n);
      payments.instructAnswer = { kind: 'refused', code: 'payments.transfer.cooling-off' };
      await run();
      await addSeller(SELLER_B);
      await addOrder(id<'SellerOrder'>(0x221), 20000n, SELLER_B);
      await run();
      const own = must(await history());
      expect(own.payouts.map((row) => row.status).sort()).toEqual(['not-sent', 'paid']);
      expect(own.payouts.find((row) => row.status === 'not-sent')!.reason).toBe('cooling-off');
      expect(json(own)).not.toContain(SELLER_B);
      expect(own.counts).toMatchObject({ all: 2, paid: 1, 'not-sent': 1 });

      const otherSeller = must(await history({}, sellerBCtx));
      expect(otherSeller.payouts).toHaveLength(1);
      expect(otherSeller.payouts[0]!.status).toBe('awaiting-approval');

      // A voided payout never happened.
      const waiting = [...payouts.rows.values()].find((row) => row.sellerId === SELLER_B)!;
      payouts.rows.set(`${market.marketId}:${waiting.id}`, { ...waiting, state: 'voided' });
      expect(must(await history({}, sellerBCtx)).payouts).toEqual([]);
    });

    it('pages its history and refuses a bad page', async () => {
      await addSeller();
      await makeAuto(10000n);
      expect(must(await history({ limit: 1 })).nextCursor).toBeNull();
      expect(await history({ limit: 1000 })).toMatchObject({
        ok: false,
        error: { code: 'validation.failed' },
      });
    });

    it('shows money on hold per seller order, with the reason in the seller words and no admin note', async () => {
      await addSeller();
      await addOrder(ORDER_1, 20000n);
      await addOrder(ORDER_2, 8000n);
      const waitingOrder = id<'SellerOrder'>(0x203);
      ledger.set(SELLER_A, waitingOrder, 3000n);
      await stores.anchors.insertIfAbsent(market, {
        sellerOrderId: waitingOrder,
        orderId: id<'Order'>(0x101),
        sellerId: SELLER_A,
        deliveredAt: T0,
        source: 'carrier',
        holdDaysApplied: 7,
        eligibleAt: T0.add({ hours: 720 }),
        recordedAt: T0,
      });
      const undelivered = id<'SellerOrder'>(0x204);
      ledger.set(SELLER_A, undelivered, 1000n);
      await hold('refund-pending', ORDER_1);
      await hold('dispute', ORDER_2);
      const rows = must(await held());
      const byOrder = new Map(rows.map((row) => [row.sellerOrderId, row]));
      expect(byOrder.get(ORDER_1)).toMatchObject({ reason: 'refund-pending', availableFrom: null });
      expect(byOrder.get(ORDER_2)).toMatchObject({ reason: 'on-hold' });
      expect(byOrder.get(waitingOrder)).toMatchObject({ reason: 'holding-period' });
      expect(byOrder.get(waitingOrder)!.availableFrom!.toString()).toBe(
        T0.add({ hours: 720 }).toString(),
      );
      expect(byOrder.get(undelivered)).toMatchObject({ reason: 'awaiting-delivery' });
      const text = JSON.stringify(rows, (_k, v: unknown) =>
        typeof v === 'bigint' ? v.toString() : v,
      );
      expect(text).not.toContain('dispute');
      expect(text).not.toContain('admin-review');
      expect(text).not.toContain('src-');
    });

    it('refuses an admin on the seller reads', async () => {
      expect(await next(admin)).toEqual({ ok: false, error: { code: 'access.denied' } });
      expect(await history({}, admin)).toEqual({ ok: false, error: { code: 'access.denied' } });
      expect(await held(admin)).toEqual({ ok: false, error: { code: 'access.denied' } });
    });
  });

  it('spends no step-up proof in an acting-as session (Login as Seller)', async () => {
    const consumer = new AllowingStepUp();
    const acting = { actor: { kind: 'authenticated', actingAs: { sellerId: SELLER_A } } };
    expect(
      await spendStepUp({ stepUp: consumer }, acting as never, 'commission-payouts.payout.approve'),
    ).toEqual({
      ok: false,
      error: { code: 'access.denied' },
    });
    expect(consumer.spent).toEqual([]);
  });

  it('never lets two live payouts exist for one seller', async () => {
    await addSeller();
    await addOrder(ORDER_1, 20000n);
    await run();
    const [payout] = [...payouts.rows.values()];
    expect(() =>
      payouts.insert(market, { ...payout!, id: id<'Payout'>(0xabc) }, [
        { sellerOrderId: ORDER_2, amount: payout!.gross },
      ]),
    ).toThrow(/one live payout/);
  });

  it('records no step-up spend on a pure read or run', async () => {
    await addSeller();
    await addOrder(ORDER_1, 20000n);
    await run();
    expect(stores.stepUp).toBeInstanceOf(AllowingStepUp);
    expect(stores.stepUp.spent).toEqual([]);
  });
});
