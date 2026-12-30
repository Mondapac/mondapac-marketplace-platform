import { parseId, Temporal } from '@mondapac/shared-kernel';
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
  MARKET_CURRENCIES,
  MemoryPayoutFunding,
  MemoryPayouts,
  NetLedger,
  ScriptedAccess,
  ScriptedPayments,
  ScriptedPrerequisites,
} from '../../../../test/support/commission-payouts-payout-fakes';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { FakeTaxTopics } from '../../../../test/support/fake-tax-topics';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { COMMISSION_PAYOUTS_AUDIT_ACTIONS } from '../domain/audit';
import { openPayout, type Payout } from '../domain/payout';
import { ConfigCommissionPolicy } from '../infrastructure/config-commission-policy';
import { ConfigPayoutTermsPolicy } from '../infrastructure/config-payout-terms-policy';
import type { PayoutDependencies } from './payout-dependencies';
import type { TransferLookup } from './ports/payout-gateways';
import { ApprovePayout } from './use-cases/approve-payout.use-case';
import { ReconcileInstructions } from './use-cases/reconcile-instructions.use-case';
import { RunPayouts } from './use-cases/run-payouts.use-case';
import { ViewNextPayout } from './use-cases/view-next-payout.use-case';
import { ViewPayout } from './use-cases/view-payout.use-case';

// A seller owed more than one transfer may carry (accounting 0.4; design 4.13), on both Market
// fixtures with a limit of 500000 minor units: the money goes in parts, one after the other, under
// one approval of the total, and every way a part can end leaves the rest with an admin.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-10-14T10:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const SELLER = id<'Seller'>(0x51);
const OTHER_SELLER = id<'Seller'>(0x52);
const ADMIN = id<'Account'>(0xad);
const order = (n: number) => id<'SellerOrder'>(0x200 + n);
const ACTIONS = new Set<string>(COMMISSION_PAYOUTS_AUDIT_ACTIONS.map((a) => a.action));
const LIMIT = 500_000n;
const FIXTURES = {
  AU: { zone: 'Australia/Sydney', currency: 'AUD', runAt: '2026-10-20T00:00:00Z' },
  ZZ: { zone: 'Asia/Tokyo', currency: 'JPY', runAt: '2026-10-15T06:00:00Z' },
} as const;

const must = <T>(result: Result<T, unknown>): T => {
  if (!result.ok) throw new Error(`expected ok, got ${JSON.stringify(result.error)}`);
  return result.value;
};

describe.each([['AU'], ['ZZ']] as const)('a payout in several transfers in market %s', (code) => {
  const fixture = FIXTURES[code];
  const market = testMarketContext(code, 'default');
  const clock = new FixedClock(T0);
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const actorOf = (population: 'admin' | 'seller', sellerId: Id<'Seller'> | null) =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId: population === 'admin' ? ADMIN : id<'Account'>(0xa1),
        sessionId: id<'Session'>(0x61),
        sellerId,
      }),
      `cps-${population}-abcd`,
    );
  const admin = actorOf('admin', null);
  const system = testCallContext(market, 'system', 'cps-system-abcd');

  let entries: AuditEntry[];
  let stores: ReturnType<typeof payoutStores>;
  let payouts: MemoryPayouts;
  let ledger: NetLedger;
  let access: ScriptedAccess;
  let payments: ScriptedPayments;
  let funding: MemoryPayoutFunding;
  let security: RecordingSecurityEvents;
  let policy: FixedPayoutPolicy;
  let deps: PayoutDependencies;

  beforeEach(async () => {
    clock.set(Temporal.Instant.from(fixture.runAt));
    entries = [];
    stores = payoutStores(new ConfigPayoutTermsPolicy(markets));
    payouts = new MemoryPayouts();
    ledger = new NetLedger();
    access = new ScriptedAccess();
    payments = new ScriptedPayments(
      (m) => MARKET_CURRENCIES[m.marketId]!,
      () => clock.now(),
    );
    funding = new MemoryPayoutFunding();
    security = new RecordingSecurityEvents();
    policy = new FixedPayoutPolicy(
      { AU: 'Australia/Sydney', ZZ: 'Asia/Tokyo' },
      { AU: 'AUD', ZZ: 'JPY' },
    );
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
      payoutPolicy: policy,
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
          if (!ACTIONS.has(entry.action)) throw new Error(`audit: unknown ${entry.action}`);
          entries.push(entry);
          return Promise.resolve();
        },
      },
      ids: new SequenceIdGenerator(clock),
      clock,
    };
    await addSeller(SELLER);
  });

  const addSeller = async (sellerId: Id<'Seller'>) => {
    access.eligibleSellers.add(sellerId);
    access.zonesBySeller.set(sellerId, { zone: fixture.zone, provisional: false });
    payments.ready.add(sellerId);
    await stores.cursors.ensure(market, sellerId, T0);
  };
  /** Delivered seller orders worth these amounts; the first one could be paid first. */
  const owe = async (amounts: readonly bigint[], sellerId = SELLER, from = 1) => {
    for (const [index, net] of amounts.entries()) {
      const sellerOrderId = order(from + index);
      ledger.set(sellerId, sellerOrderId, net);
      await stores.anchors.insertIfAbsent(market, {
        sellerOrderId,
        orderId: id<'Order'>(0x100 + from + index),
        sellerId,
        deliveredAt: T0,
        source: 'carrier',
        holdDaysApplied: 7,
        eligibleAt: T0.subtract({ hours: 24 - index }),
        recordedAt: T0,
      });
    }
  };
  const later = (duration: Temporal.DurationLike) =>
    clock.advance(Temporal.Duration.from(duration));
  let sent = 0;
  const run = async () => {
    sent += 1;
    payments.instructAnswer =
      payments.instructAnswer === 'unavailable' || payments.instructAnswer.kind !== 'accepted'
        ? payments.instructAnswer
        : { kind: 'accepted', transferExecutionId: id<'TransferExecution'>(0xe000 + sent) };
    return must(await new RunPayouts(gate, deps).execute(system, {}));
  };
  const nextRun = async () => {
    later({ minutes: 15 });
    return run();
  };
  const reconcile = async () =>
    must(await new ReconcileInstructions(gate, deps).execute(system, {}));
  const approve = (
    payoutId: Id<'Payout'>,
    amount: bigint,
    aboveLimitReason?: string,
    context = admin,
  ) =>
    new ApprovePayout(gate, deps).execute(context, {
      payoutId,
      amountMinor: amount.toString(),
      ...(aboveLimitReason === undefined ? {} : { aboveLimitReason }),
    });
  const rows = (sellerId = SELLER): Payout[] =>
    [...payouts.rows.values()]
      .filter((row) => row.sellerId === sellerId)
      .sort(
        (a, b) =>
          a.createdAt.epochMilliseconds - b.createdAt.epochMilliseconds ||
          (a.split?.partNo ?? 0) - (b.split?.partNo ?? 0),
      );
  const states = () => rows().map((row) => row.state);
  const itemsOf = (payout: Payout) =>
    payouts.itemRows.get(`${market.marketId}:${payout.id}`)!.map((item) => item.sellerOrderId);
  /** What payments says of the transfer of this payout, then the job that asks. */
  const settle = async (payout: Payout, state: TransferLookup['state']) => {
    const stored = payouts.rows.get(`${market.marketId}:${payout.id}`)!;
    payments.transfers.set(payout.id, {
      instructionKey: payout.id,
      state,
      transferExecutionId: stored.transferExecutionId,
      amountMinor: payout.transfer,
      currency: payout.currency,
    });
    return reconcile();
  };
  const cursor = async () => (await stores.cursors.find(market, SELLER))!;
  const hold = (sellerOrderId: Id<'SellerOrder'> | null) =>
    stores.holds.insertIfAbsent(market, {
      id: id<'PayoutHold'>(0x300),
      sellerId: SELLER,
      sellerOrderId,
      reason: 'dispute',
      origin: 'system',
      sourceRef: 'src-1',
      placedBy: null,
      placedAt: T0,
      releasedAt: null,
      releasedBy: null,
      releaseReason: null,
    });
  const alerts = () =>
    security.events
      .filter((event) => event.type === 'commission-payouts.payout.alert')
      .map((event) => (event.payload as { reason: string }).reason);
  /** Three parts of 400000, waiting for an admin. */
  const threeParts = async () => {
    await owe([400_000n, 400_000n, 400_000n]);
    await run();
    expect(states()).toEqual(['awaiting-approval', 'queued', 'queued']);
    return rows();
  };
  /** The three parts approved, and the first one sent. */
  const firstSent = async () => {
    const parts = await threeParts();
    must(await approve(parts[0]!.id, 1_200_000n));
    await nextRun();
    expect(states()).toEqual(['instructed', 'queued', 'queued']);
    return parts;
  };

  describe('making the parts', () => {
    it('takes the oldest seller orders first and keeps the slot open', async () => {
      const before = (await cursor()).lastSlotAt;
      await owe([300_000n, 200_000n, 250_000n]);
      expect(await run()).toMatchObject({ created: 1, instructed: 0 });
      const [first, second, ...others] = rows();
      expect(others).toEqual([]);
      expect(itemsOf(first!)).toEqual([order(1), order(2)]);
      expect(itemsOf(second!)).toEqual([order(3)]);
      expect(first!.split).toEqual({
        id: second!.split!.id,
        partNo: 1,
        partCount: 2,
        total: 750_000n,
        limit: LIMIT,
      });
      const row = await cursor();
      expect(row.lastSlotAt.equals(before)).toBe(true);
      expect(row.nextSlotAt!.equals(clock.now().add({ hours: 1 }))).toBe(true);
      expect(row.blockReason).toBe('awaiting-approval');
    });

    it('stays one payout at exactly the limit, and splits one unit above it', async () => {
      await owe([LIMIT]);
      await run();
      expect(rows()).toMatchObject([{ split: null, transfer: LIMIT }]);
      await addSeller(OTHER_SELLER);
      await owe([LIMIT, 1n], OTHER_SELLER, 11);
      await nextRun();
      expect(rows(OTHER_SELLER).map((row) => row.transfer)).toEqual([LIMIT, 1n]);
    });

    it('takes a debt larger than the first seller order from the first part', async () => {
      // Paid 100000 for an order that was refunded since: the seller owes it.
      const paid = openPayout({
        id: id<'Payout'>(0x900),
        sellerId: SELLER,
        currency: fixture.currency,
        items: [{ sellerOrderId: order(90), amount: 100_000n }],
        netted: 0n,
        approvalMode: 'AUTO',
        firstPayout: false,
        minimum: 5000n,
        slotAt: T0,
        now: T0,
      });
      await payouts.insert(market, { ...paid, state: 'paid' }, [
        { sellerOrderId: order(90), amount: 100_000n },
      ]);
      ledger.set(SELLER, order(90), 0n);
      await owe([50_000n, 500_000n, 400_000n]);
      await run();
      const parts = rows().slice(1);
      expect(parts.map((part) => [part.gross, part.netted, part.transfer])).toEqual([
        [550_000n, 100_000n, 450_000n],
        [400_000n, 0n, 400_000n],
      ]);
      must(await approve(parts[0]!.id, 850_000n));
      await nextRun();
      await settle(parts[0]!, 'executed');
      // The debt went with the first part: the second one is still what was approved.
      await nextRun();
      expect(rows()[2]).toMatchObject({ state: 'instructed', transfer: 400_000n });
    });

    it('decides nothing while the limit cannot be read', async () => {
      policy.maxTransferMinor = null;
      await owe([400_000n]);
      expect(await run()).toMatchObject({ created: 0, skipped: 1 });
      expect(rows()).toEqual([]);
    });
  });

  describe('approving', () => {
    it('binds the total, on the first part only, with one code for all parts', async () => {
      const parts = await threeParts();
      const changed = { ok: false, error: { code: 'commission-payouts.payout.amount-changed' } };
      expect(await approve(parts[0]!.id, 400_000n)).toEqual(changed);
      expect(await approve(parts[1]!.id, 1_200_000n)).toEqual({
        ok: false,
        error: { code: 'commission-payouts.payout.not-awaiting-approval' },
      });
      expect(await approve(parts[0]!.id, 1_200_000n, 'order-checked')).toMatchObject({
        ok: false,
        error: { code: 'validation.failed', fields: [{ path: 'aboveLimitReason' }] },
      });
      expect(stores.stepUp.spent).toEqual([]);

      expect(must(await approve(parts[0]!.id, 1_200_000n))).toMatchObject({
        state: 'approved',
        transfer: { amountMinor: 1_200_000n, currency: fixture.currency },
      });
      expect(stores.stepUp.subjects).toEqual([`${parts[0]!.id}:1200000:none`]);
      expect(rows().map((row) => [row.state, row.approval?.approvedBy])).toEqual([
        ['approved', ADMIN],
        ['queued', ADMIN],
        ['queued', ADMIN],
      ]);
      expect(entries.at(-1)).toMatchObject({
        action: 'commission-payouts.payout.approve',
        after: {
          transfer: { amount: 1_200_000n },
          approvalReason: parts[0]!.approvalReason,
          partCount: 3,
          partIds: parts.map((part) => part.id),
        },
      });
      expect(payments.permitted).toEqual([]);
    });

    it('lets one of two approvals through', async () => {
      const parts = await threeParts();
      const answers = await Promise.all([
        approve(parts[0]!.id, 1_200_000n),
        approve(parts[0]!.id, 1_200_000n),
      ]);
      expect(answers.filter((answer) => answer.ok)).toHaveLength(1);
      expect(entries.map((entry) => entry.action)).toEqual(['commission-payouts.payout.approve']);
    });

    it('needs a reason and a permit for one seller order above the limit', async () => {
      await owe([100_000n, 700_000n]);
      await run();
      const [small, large] = rows();
      expect(await approve(small!.id, 800_000n)).toEqual({
        ok: false,
        error: { code: 'commission-payouts.payout.above-limit-reason-required' },
      });
      expect(payments.permitted).toEqual([]);
      must(await approve(small!.id, 800_000n, 'buyer-confirmed'));
      const subject = `${small!.id}:800000:buyer-confirmed`;
      expect(payments.permitted).toEqual([
        {
          instructionKey: large!.id,
          sellerId: SELLER,
          amountMinor: 700_000n,
          currency: fixture.currency,
          reason: 'buyer-confirmed',
          proofSubject: subject,
        },
      ]);
      expect(stores.stepUp.subjects).toEqual([subject]);
      expect(rows().map((row) => row.aboveLimitReason)).toEqual([null, 'buyer-confirmed']);
    });

    it.each([
      ['not-allowed', { kind: 'not-allowed' }, 'payout.above-limit-not-allowed'],
      ['account-not-ready', { kind: 'account-not-ready' }, 'payout.account-not-ready'],
      ['unavailable', 'unavailable', 'unavailable'],
    ] as const)('approves nothing when the permit is %s', async (_name, answer, refusal) => {
      await owe([700_000n]);
      await run();
      expect(rows()).toMatchObject([{ split: { partNo: 1, partCount: 1 } }]);
      payments.permitAnswer = answer;
      expect(await approve(rows()[0]!.id, 700_000n, 'order-checked')).toEqual({
        ok: false,
        error: { code: `commission-payouts.${refusal}` },
      });
      expect(states()).toEqual(['awaiting-approval']);
      expect(stores.stepUp.spent).toEqual([]);
    });

    it('names what the code must be given for when payments wants one', async () => {
      await owe([700_000n]);
      await run();
      const payout = rows()[0]!;
      payments.permitAnswer = { kind: 'step-up', code: 'second-factor.required' };
      expect(await approve(payout.id, 700_000n, 'order-checked')).toEqual({
        ok: false,
        error: {
          code: 'second-factor.required',
          actionKey: 'commission-payouts.payout.approve',
          subject: `${payout.id}:700000:order-checked`,
        },
      });
    });

    it('sends nothing on a permit whose approval failed, and asks a new one with a new reason', async () => {
      await owe([700_000n]);
      await run();
      const payout = rows()[0]!;
      payments.onPermit = () => (policy.maxTransferMinor = 600_000n);
      expect(await approve(payout.id, 700_000n, 'order-checked')).toMatchObject({ ok: false });
      expect(states()).toEqual(['awaiting-approval']);
      payments.onPermit = null;
      policy.maxTransferMinor = LIMIT;
      await nextRun();
      expect(payments.instructed).toEqual([]);
      must(await approve(payout.id, 700_000n, 'seller-confirmed'));
      expect(payments.permitted.map((call) => call.reason)).toEqual([
        'order-checked',
        'seller-confirmed',
      ]);
      await nextRun();
      expect(payments.instructed.map((call) => call.instructionKey)).toEqual([payout.id]);
    });
  });

  describe('sending one part after the other', () => {
    it('sends the next part when the one before it is paid, and moves the slot at the last', async () => {
      const parts = await firstSent();
      const slot = parts[0]!.slotAt;
      // Nothing more goes while the first one is on its way, and no other payout is made.
      await owe([10_000n], SELLER, 8);
      later({ hours: 2 });
      await run();
      expect(payments.instructed).toHaveLength(1);
      expect(rows()).toHaveLength(3);

      await settle(parts[0]!, 'executed');
      expect(states()).toEqual(['paid', 'approved', 'queued']);
      expect(entries.at(-1)).toMatchObject({
        action: 'commission-payouts.payout-part.released',
        targetId: parts[1]!.id,
        after: { partNo: 2, afterPayoutId: parts[0]!.id },
      });
      await nextRun();
      await settle(parts[1]!, 'executed');
      expect((await cursor()).lastSlotAt.equals(slot)).toBe(false);
      await nextRun();
      expect(states()).toEqual(['paid', 'paid', 'instructed']);
      // Every slot that had come when the parts were planned is answered.
      expect((await cursor()).lastSlotAt.equals(parts[0]!.createdAt)).toBe(true);
      expect(payments.instructed.map((call) => call.instructionKey)).toEqual(
        parts.map((part) => part.id),
      );
      expect(stores.stepUp.spent).toHaveLength(1);
      await settle(parts[2]!, 'executed');
      expect(states()).toEqual(['paid', 'paid', 'paid']);
    });

    it('alerts each day a sent part is not reported paid, also while payments does not answer', async () => {
      await firstSent();
      later({ hours: 24, minutes: 2 });
      await reconcile();
      later({ minutes: 5 });
      await reconcile();
      expect(alerts().filter((reason) => reason === 'part-waiting')).toHaveLength(1);
      later({ hours: 23, minutes: 56 });
      payments.lookupUnavailable = true;
      await reconcile();
      expect(alerts().filter((reason) => reason === 'part-waiting')).toHaveLength(2);
    });

    it('settles a part whose waiting alert cannot be written, and reports the job as failed', async () => {
      await firstSent();
      later({ hours: 24, minutes: 2 });
      jest.spyOn(security, 'record').mockRejectedValue(new Error('no connection'));
      await expect(settle(rows()[0]!, 'executed')).rejects.toMatchObject({ count: 1 });
      expect(states()[0]).toBe('paid');
    });

    it('pays newer money by itself while the last part is on its way', async () => {
      // The seller's first payout is behind it.
      await owe([50_000n], SELLER, 9);
      await run();
      must(await approve(rows()[0]!.id, 50_000n));
      await nextRun();
      await settle(rows()[0]!, 'executed');
      later({ hours: 24 * 7 });
      await owe([400_000n, 400_000n]);
      await run();
      const [, first, last] = rows();
      // Approved only after the next slot has passed; the last part is sent in the same run that
      // looks at that slot.
      later({ hours: 24 * 7 });
      must(await approve(first!.id, 800_000n));
      await nextRun();
      await settle(first!, 'executed');
      await owe([20_000n], SELLER, 20);
      await nextRun();
      await nextRun();
      expect(payments.instructed.map((call) => call.instructionKey)).toContain(last!.id);
      // By the seller's own terms (AU automatic, ZZ manual), not because of the split.
      expect(rows()[3]).toMatchObject({
        approvalReason: code === 'AU' ? null : 'terms',
        transfer: 20_000n,
      });
    });

    it('stops when the seller is suspended right before a part is sent', async () => {
      const parts = await threeParts();
      must(await approve(parts[0]!.id, 1_200_000n));
      const before = access.eligibleCalls;
      access.onEligible = (call) => {
        if (call === before + 2) access.eligibleSellers.delete(SELLER);
      };
      await nextRun();
      expect(payments.instructed).toEqual([]);
      expect(rows()).toMatchObject([
        { state: 'not-sent', outcomeCode: 'payout-unwound' },
        { state: 'voided', outcomeCode: 'voided.split-stopped' },
        { state: 'voided', outcomeCode: 'voided.split-stopped' },
      ]);
    });

    it('stops when the worker died before the send: the key is given up, then the later parts', async () => {
      const parts = await threeParts();
      must(await approve(parts[0]!.id, 1_200_000n));
      payments.instructAnswer = 'unavailable';
      await nextRun();
      expect(states()).toEqual(['instructing', 'queued', 'queued']);
      later({ minutes: 5 });
      await settle(parts[0]!, 'reserved');
      expect(payments.abandoned).toEqual([parts[0]!.id]);
      expect(states()).toEqual(['instructing', 'queued', 'queued']);
      later({ minutes: 16 });
      payments.abandonAnswer = { kind: 'still-abandoned' };
      await settle(parts[0]!, 'abandoned');
      expect(states()).toEqual(['not-sent', 'voided', 'voided']);
      payments.instructAnswer = { kind: 'accepted', transferExecutionId: '' };
      later({ hours: 24 * 7 });
      await run();
      expect(rows()[3]).toMatchObject({ state: 'awaiting-approval', approvalMode: 'MANUAL' });
    });

    it.each([
      ['first', 0],
      ['middle', 1],
      ['last', 2],
    ] as const)('leaves the rest to an admin when the %s part is refused', async (_name, at) => {
      const parts = await threeParts();
      must(await approve(parts[0]!.id, 1_200_000n));
      for (let i = 0; i < at; i += 1) {
        await nextRun();
        await settle(parts[i]!, 'executed');
      }
      payments.instructAnswer = {
        kind: 'refused',
        code: 'payments.transfer.insufficient-platform-balance',
      };
      await nextRun();
      const split = rows().slice(0, 3);
      expect(split.map((row) => row.state)).toEqual(
        parts.map((_part, i) => (i < at ? 'paid' : i === at ? 'not-sent' : 'voided')),
      );
      expect(split.slice(at + 1).map((row) => row.outcomeCode)).toEqual(
        split.slice(at + 1).map(() => 'voided.split-stopped'),
      );
      expect(entries.at(-1)).toMatchObject({
        action: 'commission-payouts.payout-split.stopped',
        after: { partNo: at + 1, state: 'not-sent', partsVoided: 2 - at },
      });
      // Nothing in the hours after it, whatever the money still owed.
      payments.instructAnswer = { kind: 'accepted', transferExecutionId: '' };
      later({ hours: 3 });
      await run();
      expect(rows()).toHaveLength(3);
      // At the next slot an admin is asked again, also for one transfer within the limit.
      later({ hours: 24 * 7 });
      await run();
      const again = rows().slice(3);
      expect(again[0]).toMatchObject({ state: 'awaiting-approval', approvalMode: 'MANUAL' });
      expect(again.reduce((sum, row) => sum + row.transfer, 0n)).toBe(BigInt(3 - at) * 400_000n);
    });

    it('stops when a sent part fails later, and reports the seller a check, not a pause', async () => {
      const parts = await firstSent();
      await settle(parts[0]!, 'failed');
      expect(states()).toEqual(['failed', 'voided', 'voided']);
    });
  });

  describe('what changes meanwhile', () => {
    it.each([
      ['the payout account changes', 'voided.account-changed'],
      ['the third order is held', 'voided.hold'],
      ['the seller is held', 'voided.hold'],
      ['the third order is refunded in part', 'voided.amount-changed'],
      ['the first order, paid already, is refunded', 'voided.amount-changed'],
      ['the limit is lowered', 'voided.limit-changed'],
      ['the seller may no longer sell', 'voided.access'],
    ] as const)('stops before the second part when %s', async (what, outcome) => {
      const parts = await firstSent();
      await settle(parts[0]!, 'executed');
      later({ minutes: 1 });
      if (what === 'the payout account changes') payments.accountChanges.set(SELLER, clock.now());
      if (what === 'the third order is held') await hold(order(3));
      if (what === 'the seller is held') await hold(null);
      if (what === 'the third order is refunded in part') ledger.set(SELLER, order(3), 399_999n);
      if (what === 'the first order, paid already, is refunded') ledger.set(SELLER, order(1), 0n);
      if (what === 'the limit is lowered') policy.maxTransferMinor = 300_000n;
      if (what === 'the seller may no longer sell') access.eligibleSellers.delete(SELLER);
      await nextRun();
      expect(rows().slice(0, 3)).toMatchObject([
        { state: 'paid' },
        { state: 'voided', outcomeCode: outcome },
        { state: 'voided', outcomeCode: 'voided.split-stopped' },
      ]);
      expect(payments.instructed).toHaveLength(1);
    });

    it('stops before the first part when the order of the last one is held', async () => {
      const parts = await threeParts();
      must(await approve(parts[0]!.id, 1_200_000n));
      await hold(order(3));
      await nextRun();
      expect(payments.instructed).toEqual([]);
      // The slot is still open: the same run plans the two orders that are not held.
      expect(states()).toEqual(['voided', 'voided', 'voided', 'awaiting-approval', 'queued']);
      expect(rows()[3]).toMatchObject({ split: { partCount: 2, total: 800_000n } });
    });

    it('waits while payments cannot say whether the account changed', async () => {
      const parts = await firstSent();
      await settle(parts[0]!, 'executed');
      payments.accountChangeUnavailable = true;
      await nextRun();
      expect(states()).toEqual(['paid', 'approved', 'queued']);
    });

    it('goes on after the approval when the limit is raised, and plans again before it', async () => {
      const parts = await firstSent();
      policy.maxTransferMinor = 2_000_000n;
      await settle(parts[0]!, 'executed');
      await nextRun();
      expect(states()).toEqual(['paid', 'instructed', 'queued']);

      await addSeller(OTHER_SELLER);
      await owe([1_500_000n, 1_500_000n], OTHER_SELLER, 11);
      await nextRun();
      policy.maxTransferMinor = 3_000_000n;
      await nextRun();
      const others = rows(OTHER_SELLER);
      expect(others.map((row) => [row.state, row.transfer])).toEqual([
        ['voided', 1_500_000n],
        ['voided', 1_500_000n],
        ['awaiting-approval', 3_000_000n],
      ]);
      expect(others[2]!.split).toBeNull();
    });

    it('makes one waiting payout above a lowered limit again in parts, in the same slot', async () => {
      await owe([200_000n, 200_000n]);
      await run();
      const before = rows()[0]!;
      expect(before).toMatchObject({ split: null, state: 'awaiting-approval' });
      policy.maxTransferMinor = 200_000n;
      expect(await approve(before.id, 400_000n)).toEqual({
        ok: false,
        error: { code: 'commission-payouts.payout.amount-changed' },
      });
      await nextRun();
      expect(states()).toEqual(['voided', 'awaiting-approval', 'queued']);
      expect(rows()[0]!.outcomeCode).toBe('voided.limit-changed');
      expect(rows()[1]!.slotAt.equals(before.slotAt)).toBe(true);
    });

    it('keeps a permitted transfer above the limit when the limit moves, and only that one', async () => {
      await owe([700_000n]);
      await run();
      must(await approve(rows()[0]!.id, 700_000n, 'order-checked'));
      policy.maxTransferMinor = 300_000n;
      await nextRun();
      expect(states()).toEqual(['instructed']);
    });

    it('gives up the key of a voided part above the limit at payments', async () => {
      await owe([700_000n, 100_000n]);
      await run();
      const [large, small] = rows();
      // Approved, and voided, long after it was made.
      later({ hours: 24 * 8 });
      must(await approve(large!.id, 800_000n, 'order-checked'));
      await hold(null);
      await nextRun();
      expect(states()).toEqual(['voided', 'voided']);
      await reconcile();
      expect(payments.abandoned).toEqual([large!.id]);
      expect(payments.abandoned).not.toContain(small!.id);
    });

    it('gives up the other keys when one fails, reports the job as failed, and asks again', async () => {
      await owe([700_000n, 600_000n]);
      await run();
      must(await approve(rows()[0]!.id, 1_300_000n, 'order-checked'));
      await hold(null);
      await nextRun();
      expect(states()).toEqual(['voided', 'voided']);
      const abandon = payments.abandon.bind(payments);
      let calls = 0;
      jest.spyOn(payments, 'abandon').mockImplementation((context, key) => {
        calls += 1;
        return calls === 1 ? Promise.reject(new Error('boom')) : abandon(context, key);
      });
      await expect(reconcile()).rejects.toMatchObject({ count: 1 });
      expect(payments.abandoned).toHaveLength(1);
      await reconcile();
      expect(new Set(payments.abandoned)).toEqual(new Set(rows().map((row) => row.id)));
    });
  });

  describe('what people see', () => {
    it('shows an admin the parts, the total and the last change of the account', async () => {
      await owe([100_000n, 700_000n]);
      await run();
      const [first] = rows();
      const changedAt = T0.subtract({ hours: 5 });
      payments.accountChanges.set(SELLER, changedAt);
      const view = must(await new ViewPayout(gate, deps).execute(admin, { payoutId: first!.id }));
      expect(view).toMatchObject({
        split: { partNo: 1, partCount: 2, total: { amountMinor: 800_000n } },
        parts: [
          { partNo: 1, state: 'awaiting-approval', orderCount: 1, aboveLimit: false },
          { partNo: 2, state: 'queued', orderCount: 1, aboveLimit: true, aboveLimitReason: null },
        ],
        bankChangeKnown: true,
      });
      expect(view.lastBankChangeAt!.equals(changedAt)).toBe(true);
      payments.accountChangeUnavailable = true;
      expect(
        must(await new ViewPayout(gate, deps).execute(admin, { payoutId: first!.id })),
      ).toMatchObject({ lastBankChangeAt: null, bankChangeKnown: false });
    });

    it('tells the seller what is still to come, and that we are checking it', async () => {
      const seller = actorOf('seller', SELLER);
      const next = async () =>
        must(await new ViewNextPayout(gate, deps).execute(seller, undefined));
      const parts = await threeParts();
      expect(await next()).toMatchObject({
        estimatedAmount: { amountMinor: 1_200_000n },
        blockReason: 'awaiting-approval',
      });
      must(await approve(parts[0]!.id, 1_200_000n));
      await nextRun();
      await settle(parts[0]!, 'executed');
      expect(await next()).toMatchObject({
        estimatedAmount: { amountMinor: 800_000n },
        blockReason: null,
      });
    });
  });
});
