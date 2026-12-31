import { AllowingStepUp } from '../../../../test/support/commission-payouts-fakes';
import { err, money, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { Logger } from '@nestjs/common';
import {
  MemoryCursors,
  MemoryHolds,
  MemoryMarketCommission,
} from '../../../../test/support/commission-payouts-fakes';
import {
  FakeDisputeSource,
  FakeOrderLookup,
  FakeAdminNames,
  FakeOrderLabels,
  FakeSellerNames,
  MarketLedger,
  MemoryDisputes,
  RecordingCpOutbox,
  RecordingSecurityEvents,
} from '../../../../test/support/commission-payouts-dispute-fakes';
import { ScriptedAccess } from '../../../../test/support/commission-payouts-payout-fakes';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { MemoryAdminDisputeList } from '../../../../test/support/commission-payouts-dispute-list-fakes';
import {
  FakeStoreSearch,
  ScriptedProbe,
} from '../../../../test/support/commission-payouts-list-fakes';
import { ExceljsSheetWriter } from '../../../platform/list-export';
import type { AdminDisputeListDependencies } from './admin-dispute-list-flow';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import type { EventDelivery } from '../../../platform/events/event-delivery';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { COMMISSION_PAYOUTS_DISPUTE_ATTRIBUTE } from '../contracts/permissions';
import { COMMISSION_PAYOUTS_AUDIT_ACTIONS } from '../domain/audit';
import type { LedgerEntry, LedgerKind } from '../domain/ledger';
import type { DisputeDependencies } from './dispute-dependencies';
import { ConfigCommissionPolicy } from '../infrastructure/config-commission-policy';
import { MarketCommissionReader } from './market-commission-reader';
import type { ProviderDispute } from './ports/dispute-source';
import { DecideDispute } from './use-cases/decide-dispute.use-case';
import { ListDisputes } from './use-cases/list-disputes.use-case';
import { ListOwnDisputes } from './use-cases/list-own-disputes.use-case';
import { SyncDispute } from './use-cases/sync-dispute.use-case';
import { ViewDispute } from './use-cases/view-dispute.use-case';
import { SellerLostDisputes } from './use-cases/seller-lost-disputes.use-case';
import { FakeTaxTopics } from '../../../../test/support/fake-tax-topics';

// Dispute effects (package 8b) in memory on both Market fixtures: the consumer holds and releases
// by the state payments returns, an admin decision writes its ledger row once, the seller reads
// only what D8 allows.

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
const ORDER = id<'Order'>(0x101);
const SO_A = id<'SellerOrder'>(0x201);
const SO_B = id<'SellerOrder'>(0x202);
const DISPUTE = id<'Dispute'>(0xd01);
const INTENT = 'pi_own';
const ACTIONS = new Set<string>(COMMISSION_PAYOUTS_AUDIT_ACTIONS.map((a) => a.action));
let deliveryNo = 0;
const delivery = (): EventDelivery => ({
  eventId: id<'event'>(0xe000 + ++deliveryNo),
  subscriber: 'commission-payouts.sync-dispute',
  attempt: 1,
});

class RecordingAudit implements AuditWriter {
  readonly entries: AuditEntry[] = [];
  record(_context: CallContext, entry: AuditEntry): Promise<void> {
    if (!ACTIONS.has(entry.action)) throw new Error(`audit: unknown action ${entry.action}`);
    this.entries.push(entry);
    return Promise.resolve();
  }
}

describe.each([['AU'], ['ZZ']] as const)('dispute effects in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const other = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');
  const currency = markets.get(market.marketId).defaultCurrency;
  const clock = new FixedClock(T0);
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const actor = (
    mkt: typeof market,
    population: 'admin' | 'seller' | 'customer',
    sellerId: Id<'Seller'> | null,
  ) =>
    testCallContext(
      mkt,
      testAuthenticatedActor(mkt, {
        population,
        accountId: population === 'admin' ? ADMIN : id<'Account'>(0xa1),
        sessionId: id<'Session'>(0x61),
        sellerId,
      }),
      `disp-${population}-abcd`,
    );
  const admin = actor(market, 'admin', null);
  const sellerA = actor(market, 'seller', SELLER_A);
  const sellerB = actor(market, 'seller', SELLER_B);
  const customer = actor(market, 'customer', null);
  const system = testCallContext(market, 'system', 'disp-system-abcd');

  let ledger: MarketLedger;
  let disputes: MemoryDisputes;
  let holds: MemoryHolds;
  let cursors: MemoryCursors;
  let stepUp: AllowingStepUp;
  let source: FakeDisputeSource;
  let orders: FakeOrderLookup;
  let names: FakeSellerNames;
  let access: ScriptedAccess;
  let outbox: RecordingCpOutbox;
  let securityEvents: RecordingSecurityEvents;
  let audit: RecordingAudit;
  let labels: FakeOrderLabels;
  let admins: FakeAdminNames;
  let leadDaysStored: MemoryMarketCommission;
  let deps: DisputeDependencies;

  const seed = (
    sellerOrderId: Id<'SellerOrder'>,
    sellerId: Id<'Seller'>,
    sale: bigint,
    commission: bigint,
    mkt = market,
  ) => {
    const row = (kind: LedgerKind, amount: bigint, n: number): LedgerEntry => ({
      id: id<'LedgerEntry'>(parseInt(sellerOrderId.slice(-3), 16) * 16 + n),
      sellerId,
      orderId: ORDER,
      sellerOrderId,
      orderLineId: kind === 'shipping' ? null : id<'OrderLine'>(0x300 + n),
      kind,
      amount: money(amount, currency),
      rateBps: null,
      baseAmount: null,
      sourceId: null,
      occurredAt: T0,
      recordedAt: T0,
    });
    return ledger.append(mkt, [row('sale', sale, 1), row('commission', commission, 2)]);
  };

  const provider = (state: Partial<ProviderDispute> & { version: number }): ProviderDispute => ({
    disputeId: DISPUTE,
    orderId: ORDER,
    providerDisputeId: 'dp_1',
    paymentIntentRef: INTENT,
    amount: money(2000n, currency),
    status: 'needs_response',
    reason: 'fraudulent',
    inquiry: false,
    closed: false,
    evidenceDueBy: BANK_DATE,
    fundsWithdrawn: false,
    fundsWithdrawnAt: null,
    fundsReinstated: false,
    fundsReinstatedAt: null,
    outcome: null,
    openedAt: T0,
    ...state,
  });
  const publish = (state: Partial<ProviderDispute> & { version: number }) =>
    source.disputes.set(DISPUTE, provider(state));
  const sync = (context = system, d = delivery()) =>
    new SyncDispute(gate, deps).execute(context, { delivery: d, disputeId: DISPUTE });
  const lost = (extra: Partial<ProviderDispute> = {}) =>
    publish({
      version: 3,
      status: 'lost',
      closed: true,
      outcome: 'lost',
      fundsWithdrawn: true,
      fundsWithdrawnAt: T0,
      ...extra,
    });
  const decide = (
    sellerOrderId: unknown,
    bearer: unknown,
    amountMinor?: unknown,
    reasonCode: unknown = 'other',
    context = admin,
  ) =>
    new DecideDispute(gate, deps).execute(context, {
      disputeId: DISPUTE,
      sellerOrderId,
      bearer,
      amountMinor,
      reasonCode,
    });
  /** The admin Disputes list over the same cases and ledger. */
  const listDeps = (): AdminDisputeListDependencies => ({
    unitOfWork: new FakeUnitOfWork(),
    list: new MemoryAdminDisputeList(disputes, ledger),
    disputes,
    orderLabels: labels,
    work: new MemoryAdminDisputeList(disputes, ledger),
    adminNames: admins,
    sellerNames: names,
    storeSearch: new FakeStoreSearch(names.names),
    probes: { [COMMISSION_PAYOUTS_DISPUTE_ATTRIBUTE.key]: new ScriptedProbe(true) },
    sheetWriter: new ExceljsSheetWriter(),
    clock,
  });
  const BANK_DATE = T0.add({ hours: 24 * 7 });
  const policy = new ConfigCommissionPolicy(markets, new FakeTaxTopics());
  const leadDays = policy.firstValues(market)!.disputeLeadDays;
  /** The end of the day, in `zone`, the Market's lead days before the bank's date. */
  const ownDeadline = (zone: string, days = leadDays) =>
    BANK_DATE.toZonedDateTimeISO(zone)
      .subtract({ days })
      .with({ hour: 23, minute: 59, second: 59 })
      .toInstant();
  const activeHolds = () => [...holds.rows.values()].filter((h) => h.releasedAt === null);

  beforeEach(async () => {
    ledger = new MarketLedger();
    disputes = new MemoryDisputes(ledger);
    holds = new MemoryHolds();
    cursors = new MemoryCursors();
    stepUp = new AllowingStepUp();
    await cursors.ensure(market, SELLER_A, T0);
    await cursors.ensure(market, SELLER_B, T0);
    source = new FakeDisputeSource();
    orders = new FakeOrderLookup();
    names = new FakeSellerNames();
    access = new ScriptedAccess();
    leadDaysStored = new MemoryMarketCommission();
    access.zonesBySeller.set(SELLER_A, { zone: 'Pacific/Auckland', provisional: false });
    outbox = new RecordingCpOutbox();
    securityEvents = new RecordingSecurityEvents();
    audit = new RecordingAudit();
    labels = new FakeOrderLabels();
    admins = new FakeAdminNames();
    orders.intents.set(ORDER, INTENT);
    names.names.set(SELLER_A, 'Alpha Store');
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      disputes,
      ledger,
      holds,
      cursors,
      source,
      orders,
      providerMode: () => 'test',
      sellerNames: names,
      orderLabels: labels,
      adminNames: admins,
      marketCommission: new MarketCommissionReader(policy, leadDaysStored),
      access,
      outbox,
      securityEvents,
      authorisation: { check: () => Promise.resolve({ allowed: true }) },
      stepUp,
      audit,
      ids: new SequenceIdGenerator(clock),
      clock,
    };
    await seed(SO_A, SELLER_A, 1000n, 150n);
  });

  describe('the consumer', () => {
    it('holds the seller order while open, tells the seller once, and keeps the snapshot', async () => {
      publish({ version: 1, status: 'warning_needs_response', inquiry: true });
      expect(await sync()).toEqual(ok('synced'));
      expect(activeHolds()).toHaveLength(1);
      expect(activeHolds()[0]).toMatchObject({
        reason: 'dispute',
        origin: 'system',
        sourceRef: DISPUTE,
        sellerOrderId: SO_A,
        sellerId: SELLER_A,
      });
      expect(outbox.events.map((e) => [e.type, e.payload])).toEqual([
        [
          'commission-payouts.seller-order-disputed.v1',
          { sellerOrderId: SO_A, sellerId: SELLER_A, orderId: ORDER, disputeId: DISPUTE },
        ],
      ]);
      expect(disputes.cases.get(`${market.marketId}:${DISPUTE}`)).toMatchObject({
        bucket: 'needs-response',
        inquiry: true,
        lastSyncedVersion: 1,
      });
      // The inquiry becomes a chargeback: the same hold, no second notice.
      publish({ version: 2, status: 'needs_response', fundsWithdrawn: true, fundsWithdrawnAt: T0 });
      await sync();
      expect(activeHolds()).toHaveLength(1);
      expect(outbox.events).toHaveLength(1);
      expect(ledger.all(market).map((r) => r.kind)).toEqual(['sale', 'commission']);
    });

    it('releases the holds when the chargeback is won, by the system', async () => {
      publish({ version: 1 });
      await sync();
      publish({ version: 2, status: 'won', closed: true, outcome: 'won' });
      await sync();
      expect(activeHolds()).toHaveLength(0);
      const hold = [...holds.rows.values()][0]!;
      expect(hold).toMatchObject({ releasedBy: null, releaseReason: 'resolved' });
      expect(disputes.cases.get(`${market.marketId}:${DISPUTE}`)).toMatchObject({
        bucket: 'won',
        closedAt: T0,
      });
      expect(audit.entries.map((e) => e.action)).toEqual([
        'commission-payouts.payout-hold.place',
        'commission-payouts.payout-hold.release',
      ]);
    });

    it('releases a closed inquiry', async () => {
      publish({ version: 1, status: 'warning_needs_response', inquiry: true });
      await sync();
      publish({ version: 2, status: 'warning_closed', inquiry: true, closed: true });
      await sync();
      expect(activeHolds()).toHaveLength(0);
      expect(disputes.cases.get(`${market.marketId}:${DISPUTE}`)?.bucket).toBe('closed');
    });

    it('spends the step-up proof exactly once per decision, and none on a refusal', async () => {
      publish({ version: 1 });
      await sync();
      lost();
      await sync();
      expect((await decide(SO_A, 'seller', '100')).ok).toBe(true);
      expect(stepUp.spent).toEqual([COMMISSION_PAYOUTS_DISPUTE_ATTRIBUTE.key]);
      // Already decided, a bad amount, a bad bearer and a non-admin caller spend nothing.
      expect((await decide(SO_A, 'seller', '100')).ok).toBe(false);
      expect((await decide(SO_A, 'seller', 'x')).ok).toBe(false);
      expect((await decide(SO_A, 'nobody')).ok).toBe(false);
      expect((await decide(SO_A, 'platform', undefined, 'other', sellerA)).ok).toBe(false);
      expect(stepUp.spent).toHaveLength(1);
    });

    it("takes the seller's cursor lock for a decision", async () => {
      publish({ version: 1 });
      await sync();
      lost();
      await sync();
      cursors.lockLog.length = 0;
      expect((await decide(SO_A, 'platform')).ok).toBe(true);
      expect(cursors.lockLog).toContain(SELLER_A);
    });

    it('keeps the hold on a lost chargeback until every seller order is decided', async () => {
      await seed(SO_B, SELLER_B, 500n, 75n);
      publish({ version: 1 });
      await sync();
      expect(activeHolds()).toHaveLength(2);
      lost();
      await sync();
      expect(activeHolds()).toHaveLength(2);
      expect(disputes.cases.get(`${market.marketId}:${DISPUTE}`)?.bucket).toBe('decision-needed');
      expect((await decide(SO_A, 'platform')).ok).toBe(true);
      // The holds go together, once every seller order has a decision.
      expect(activeHolds()).toHaveLength(2);
      const last = await decide(SO_B, 'seller', '100');
      expect(last).toMatchObject({ ok: true, value: { holdsReleased: true, bucket: 'closed' } });
      expect(activeHolds()).toHaveLength(0);
      // Two holds, then every decision, also the one that writes no ledger row.
      expect(outbox.events.slice(2).map((e) => [e.type, e.payload])).toEqual(
        [SO_A, SO_B].map((sellerOrderId) => [
          'commission-payouts.seller-order-dispute-decided.v1',
          {
            decisionId: expect.any(String) as unknown,
            disputeId: DISPUTE,
            orderId: ORDER,
            sellerOrderId,
          },
        ]),
      );
    });

    it("takes the sellers' cursor locks, in sellerId order, before it places the holds", async () => {
      await seed(SO_B, SELLER_B, 500n, 75n);
      publish({ version: 1 });
      cursors.lockLog.length = 0;
      expect(await sync()).toEqual(ok('synced'));
      expect(cursors.lockLog).toEqual([SELLER_A, SELLER_B]);
    });

    it('takes no cursor lock when it releases', async () => {
      publish({ version: 1 });
      await sync();
      cursors.lockLog.length = 0;
      publish({ version: 2, status: 'won', closed: true, outcome: 'won' });
      await sync();
      expect(activeHolds()).toHaveLength(0);
      expect(cursors.lockLog).toEqual([]);
    });

    it('holds nothing when the order has no ledger rows yet, and still keeps the case', async () => {
      ledger.rows.clear();
      publish({ version: 1 });
      expect(await sync()).toEqual(ok('synced'));
      expect(holds.rows.size).toBe(0);
      expect(outbox.events).toHaveLength(0);
      expect(disputes.cases.size).toBe(1);
    });

    it('is idempotent: a redelivery and an older read change nothing', async () => {
      publish({ version: 2 });
      const d = delivery();
      expect(await sync(system, d)).toEqual(ok('synced'));
      expect(await sync(system, d)).toEqual(ok('already-handled'));
      publish({ version: 1, status: 'under_review' });
      expect(await sync()).toEqual(ok('stale'));
      expect(disputes.cases.get(`${market.marketId}:${DISPUTE}`)).toMatchObject({
        lastSyncedVersion: 2,
        status: 'needs_response',
      });
      // A newer delivery of the same state again: still one hold and one notice.
      expect(await sync()).toEqual(ok('stale'));
      publish({ version: 2 });
      await sync();
      expect(holds.rows.size).toBe(1);
      expect(outbox.events).toHaveLength(1);
    });

    it('parks a PaymentIntent mismatch and an unknown order: alert, no hold, no snapshot', async () => {
      publish({ version: 1, paymentIntentRef: 'pi_other' });
      expect(await sync()).toEqual(ok('parked'));
      orders.intents.clear();
      expect(await sync()).toEqual(ok('parked'));
      expect(holds.rows.size).toBe(0);
      expect(disputes.cases.size).toBe(0);
      expect(securityEvents.events.map((e) => e.payload)).toEqual([
        { disputeId: DISPUTE, reason: 'payment-intent-mismatch' },
        { disputeId: DISPUTE, reason: 'unknown-order' },
      ]);
    });

    it('parks a read that names another order than the stored case: alert, nothing refreshed', async () => {
      publish({ version: 1 });
      await sync();
      const before = disputes.cases.get(`${market.marketId}:${DISPUTE}`);
      const otherOrder = id<'Order'>(0x1ff);
      orders.intents.set(otherOrder, INTENT);
      publish({ version: 2, orderId: otherOrder, status: 'under_review' });
      expect(await sync()).toEqual(ok('parked'));
      expect(disputes.cases.get(`${market.marketId}:${DISPUTE}`)).toEqual(before);
      expect(securityEvents.events.map((e) => e.payload)).toEqual([
        { disputeId: DISPUTE, reason: 'order-changed' },
      ]);
    });

    it.each([
      ['lost, and later reversed', 'lost' as const],
      ['won while the order still waits', 'won' as const],
    ])(
      'tells the admins once when the money of an unpaid order comes back: %s',
      async (_n, end) => {
        ledger = new MarketLedger();
        deps = { ...deps, ledger, disputes: (disputes = new MemoryDisputes(ledger)) };
        orders.unpaid.add(ORDER);
        const taken = { closed: true, outcome: end, status: end, fundsWithdrawn: true };
        publish({ version: 1, ...taken, fundsWithdrawnAt: T0 });
        await sync();
        expect(securityEvents.events).toEqual([]);
        const back = {
          ...taken,
          fundsWithdrawnAt: T0,
          fundsReinstated: true,
          fundsReinstatedAt: T0,
        };
        publish({ version: 2, ...back });
        expect(await sync()).toEqual(ok('synced'));
        publish({ version: 3, ...back });
        await sync();
        expect(securityEvents.events).toMatchObject([
          {
            type: 'commission-payouts.dispute.money-without-order',
            payload: { disputeId: DISPUTE, orderId: ORDER },
          },
        ]);
      },
    );

    it('says nothing about money that comes back for a confirmed order', async () => {
      publish({
        version: 1,
        status: 'won',
        closed: true,
        outcome: 'won',
        fundsWithdrawn: true,
        fundsWithdrawnAt: T0,
        fundsReinstated: true,
        fundsReinstatedAt: T0,
      });
      await sync();
      expect(securityEvents.events).toEqual([]);
    });

    it('keeps the hold through an appeal, with its new deadline', async () => {
      publish({ version: 1, status: 'under_review' });
      await sync();
      const due = T0.add({ hours: 24 * 20 });
      publish({ version: 2, status: 'appeal_needs_response', evidenceDueBy: due });
      await sync();
      expect(activeHolds()).toHaveLength(1);
      const stored = () => disputes.cases.get(`${market.marketId}:${DISPUTE}`);
      expect(stored()).toMatchObject({ bucket: 'needs-response', evidenceDueBy: due });
      publish({ version: 3, status: 'appeal_under_review' });
      await sync();
      expect(stored()).toMatchObject({ bucket: 'under-review', closed: false });
      expect(activeHolds()).toHaveLength(1);
    });

    it('retries when a read is unavailable, and finishes when payments does not know the dispute', async () => {
      source.unavailable = true;
      expect(await sync()).toMatchObject({
        ok: false,
        error: { code: 'commission-payouts.try-again' },
      });
      source.unavailable = false;
      orders.unavailable = true;
      publish({ version: 1 });
      expect(await sync()).toMatchObject({
        ok: false,
        error: { code: 'commission-payouts.try-again' },
      });
      orders.unavailable = false;
      source.disputes.clear();
      expect(await sync()).toEqual(ok('unknown-dispute'));
      expect(
        await new SyncDispute(gate, deps).execute(system, { delivery: delivery(), disputeId: 'x' }),
      ).toMatchObject({
        ok: false,
        error: { code: 'validation.failed' },
      });
    });

    it('refuses every caller but the system', async () => {
      publish({ version: 1 });
      for (const context of [admin, sellerA, customer]) {
        expect(await sync(context)).toMatchObject({ ok: false, error: { code: 'access.denied' } });
      }
    });

    it('keeps the Markets apart', async () => {
      publish({ version: 1 });
      await seed(id<'SellerOrder'>(0x2ff), SELLER_B, 900n, 90n, other);
      await sync();
      expect(disputes.cases.has(`${other.marketId}:${DISPUTE}`)).toBe(false);
      const foreign = actor(other, 'admin', null);
      expect(
        await new ViewDispute(gate, deps).execute(foreign, { disputeId: DISPUTE }),
      ).toMatchObject({ ok: false, error: { code: 'commission-payouts.dispute-not-found' } });
      expect(
        (await new ListDisputes(gate, listDeps()).execute(foreign, {})).ok &&
          (await new ListDisputes(gate, listDeps()).execute(foreign, {})),
      ).toMatchObject({ value: { disputes: [] } });
    });
  });

  describe('the admin decision', () => {
    beforeEach(async () => {
      publish({ version: 1 });
      await sync();
    });

    it('refuses until the chargeback is lost', async () => {
      expect(await decide(SO_A, 'platform')).toMatchObject({
        ok: false,
        error: { code: 'commission-payouts.dispute.not-decidable' },
      });
      publish({ version: 2, status: 'won', closed: true, outcome: 'won' });
      await sync();
      expect(await decide(SO_A, 'seller', '10')).toMatchObject({
        ok: false,
        error: { code: 'commission-payouts.dispute.not-decidable' },
      });
    });

    it('lets the platform bear a lost chargeback: no ledger row, holds released', async () => {
      lost();
      await sync();
      const result = await decide(SO_A, 'platform', undefined, 'card-fraud-not-seller');
      expect(result).toMatchObject({
        ok: true,
        value: { bearer: 'platform', amount: null, holdsReleased: true, bucket: 'closed' },
      });
      expect(ledger.all(market).map((r) => r.kind)).toEqual(['sale', 'commission']);
      expect(activeHolds()).toHaveLength(0);
      expect(audit.entries.map((e) => e.action)).toContain('commission-payouts.dispute.decide');
      expect(await decide(SO_A, 'platform')).toMatchObject({
        ok: false,
        error: { code: 'commission-payouts.dispute.already-decided' },
      });
    });

    it('recovers from the seller up to its unreversed share, once, as a dispute-debit', async () => {
      lost();
      await sync();
      // sale 1000 - commission 150 = 850 is the cap (commission is not reversed).
      for (const bad of ['0', '851', '-1', '1.5', 'abc', 100]) {
        expect(await decide(SO_A, 'seller', bad)).toMatchObject({ ok: false });
      }
      expect(await decide(SO_A, 'seller', '850')).toMatchObject({
        ok: true,
        value: { bearer: 'seller', amount: { amountMinor: 850n, currency } },
      });
      const debit = ledger.all(market).find((r) => r.kind === 'dispute-debit')!;
      expect(debit).toMatchObject({ sourceId: DISPUTE, sellerOrderId: SO_A, occurredAt: T0 });
      expect(debit.amount).toEqual(money(850n, currency));
      expect(
        audit.entries.find((e) => e.action === 'commission-payouts.dispute.decide'),
      ).toMatchObject({
        action: 'commission-payouts.dispute.decide',
        before: { bearer: null, capAmount: money(850n, currency) },
        after: { bearer: 'seller', amount: money(850n, currency), reversal: false },
      });
      expect(await decide(SO_A, 'seller', '10')).toMatchObject({
        ok: false,
        error: { code: 'commission-payouts.dispute.already-decided' },
      });
    });

    it('refuses an amount over the cap as out of range', async () => {
      lost();
      await sync();
      expect(await decide(SO_A, 'seller', '851')).toMatchObject({
        ok: false,
        error: { code: 'commission-payouts.dispute.amount-out-of-range' },
      });
      const r = await decide(SO_A, 'seller', '99999');
      expect(r).toMatchObject({
        ok: false,
        error: { code: 'commission-payouts.dispute.amount-out-of-range' },
      });
    });

    it.each([
      ['the whole cap', '850', true],
      ['one under the cap', '849', true],
      ['one minor unit', '1', true],
      ['one over the cap', '851', false],
    ] as const)('takes %s (cap 850): accepted is %s', async (_name, amount, accepted) => {
      lost();
      await sync();
      expect(await decide(SO_A, 'seller', amount)).toMatchObject(
        accepted
          ? { ok: true, value: { amount: { amountMinor: BigInt(amount), currency } } }
          : { ok: false, error: { code: 'commission-payouts.dispute.amount-out-of-range' } },
      );
    });

    it('refuses a seller bearer on a seller order whose cap is zero, and lets the platform bear it', async () => {
      // Sale 100, commission 100: nothing left to recover.
      await seed(SO_B, SELLER_B, 100n, 100n);
      lost();
      await sync();
      expect(await decide(SO_B, 'seller', '1')).toMatchObject({
        ok: false,
        error: { code: 'commission-payouts.dispute.amount-out-of-range' },
      });
      expect(ledger.all(market).filter((r) => r.kind === 'dispute-debit')).toHaveLength(0);
      expect(await decide(SO_B, 'platform')).toMatchObject({ ok: true });
    });

    it('reverses a partial seller decision by exactly that amount, and the cap is whole again', async () => {
      lost();
      await sync();
      await decide(SO_A, 'seller', '300');
      lost({ version: 4, fundsReinstated: true, fundsReinstatedAt: T0.add({ hours: 48 }) });
      await sync();
      expect(await decide(SO_A, 'platform')).toMatchObject({ ok: true, value: { reversal: true } });
      const rows = ledger.all(market).filter((r) => r.kind.startsWith('dispute-'));
      expect(rows.map((r) => [r.kind, r.amount.amount])).toEqual([
        ['dispute-debit', 300n],
        ['dispute-reinstate', 300n],
      ]);
    });

    it('reverses a seller decision only in needs-review, once, as a dispute-reinstate', async () => {
      lost();
      await sync();
      await decide(SO_A, 'seller', '400');
      // Not reinstated yet: a second decision is refused.
      expect(await decide(SO_A, 'platform')).toMatchObject({
        ok: false,
        error: { code: 'commission-payouts.dispute.already-decided' },
      });
      lost({ version: 4, fundsReinstated: true, fundsReinstatedAt: T0.add({ hours: 48 }) });
      await sync();
      expect(disputes.cases.get(`${market.marketId}:${DISPUTE}`)?.bucket).toBe('decision-needed');
      // The seller may not be charged again, nor the same decision repeated.
      expect(await decide(SO_A, 'seller', '10')).toMatchObject({
        ok: false,
        error: { code: 'commission-payouts.dispute.already-decided' },
      });
      expect(await decide(SO_A, 'platform', undefined, 'other')).toMatchObject({
        ok: true,
        value: { bearer: 'platform', reversal: true, amount: null, bucket: 'closed' },
      });
      const credit = ledger.all(market).find((r) => r.kind === 'dispute-reinstate')!;
      expect(credit).toMatchObject({ sourceId: DISPUTE, sellerOrderId: SO_A });
      expect(credit.amount).toEqual(money(400n, currency));
      expect(await decide(SO_A, 'platform')).toMatchObject({
        ok: false,
        error: { code: 'commission-payouts.dispute.already-decided' },
      });
    });

    it('refuses a bad request, a foreign seller order, an unknown dispute, and non-admins', async () => {
      lost();
      await sync();
      expect(await decide('nope', 'maybe', undefined, 'x')).toMatchObject({
        ok: false,
        error: {
          code: 'validation.failed',
          fields: [
            { path: 'sellerOrderId', code: 'format' },
            { path: 'bearer', code: 'format' },
            { path: 'reasonCode', code: 'format' },
          ],
        },
      });
      expect(await decide(SO_A, 'platform', '5')).toMatchObject({
        ok: false,
        error: { code: 'validation.failed' },
      });
      expect(await decide(id<'SellerOrder'>(0x2aa), 'platform')).toMatchObject({
        ok: false,
        error: { code: 'commission-payouts.seller-order-not-found' },
      });
      const unknown = await new DecideDispute(gate, deps).execute(admin, {
        disputeId: id<'Dispute'>(0xdff),
        sellerOrderId: SO_A,
        bearer: 'platform',
        reasonCode: 'other',
      });
      expect(unknown).toMatchObject({
        ok: false,
        error: { code: 'commission-payouts.dispute-not-found' },
      });
      for (const context of [sellerA, customer, system]) {
        expect(await decide(SO_A, 'platform', undefined, 'other', context)).toMatchObject({
          ok: false,
          error: { code: 'access.denied' },
        });
      }
    });
  });

  describe('the seller health feed', () => {
    const count = (input: object, context = system) =>
      new SellerLostDisputes(gate, deps).execute(context, input);
    const around = {
      from: T0.subtract({ hours: 1 }).toString(),
      to: T0.add({ hours: 1 }).toString(),
    };
    const before = {
      from: T0.subtract({ hours: 48 }).toString(),
      to: T0.subtract({ hours: 24 }).toString(),
    };

    beforeEach(async () => {
      publish({ version: 1 });
      await sync();
      lost();
      await sync();
    });

    it('counts the disputes the seller was charged for, in the window of the decision', async () => {
      await decide(SO_A, 'seller', '400');

      expect(await count({ sellerId: SELLER_A, windows: [around, before] })).toEqual(
        ok([{ lost: 1 }, { lost: 0 }]),
      );
      // Another seller, and the time after the decision, count nothing.
      expect(await count({ sellerId: SELLER_B, windows: [around] })).toEqual(ok([{ lost: 0 }]));
    });

    it('leaves out a loss the platform bears', async () => {
      await decide(SO_A, 'platform', undefined, 'card-fraud-not-seller');

      expect(await count({ sellerId: SELLER_A, windows: [around] })).toEqual(ok([{ lost: 0 }]));
    });

    it('leaves out a seller decision the bank reversed', async () => {
      await decide(SO_A, 'seller', '400');
      lost({ version: 4, fundsReinstated: true, fundsReinstatedAt: T0.add({ minutes: 5 }) });
      await sync();
      await decide(SO_A, 'platform', undefined, 'other');

      expect(await count({ sellerId: SELLER_A, windows: [around] })).toEqual(ok([{ lost: 0 }]));
    });

    it('answers only the system and refuses bad windows', async () => {
      const input = { sellerId: SELLER_A, windows: [around] };
      for (const context of [admin, sellerA, customer]) {
        expect((await count(input, context)).ok).toBe(false);
      }
      for (const windows of [
        [],
        'x',
        [{ from: 'nope', to: T0.toString() }],
        [{ from: T0.toString(), to: T0.toString() }],
        Array.from({ length: 9 }, () => around),
        // One window longer than a local day, and a span wider than ten days.
        [{ from: T0.toString(), to: T0.add({ hours: 27 }).toString() }],
        [
          {
            from: T0.subtract({ hours: 24 * 11 }).toString(),
            to: T0.subtract({ hours: 24 * 11 - 20 }).toString(),
          },
          around,
        ],
      ]) {
        expect(await count({ sellerId: SELLER_A, windows })).toEqual(
          err({ code: 'validation.failed' }),
        );
      }
      expect(await count({ sellerId: 'not-an-id', windows: [around] })).toEqual(
        err({ code: 'validation.failed' }),
      );
    });
  });

  describe('the reads', () => {
    beforeEach(async () => {
      await seed(SO_B, SELLER_B, 500n, 75n);
      publish({ version: 1 });
      await sync();
    });

    it('lists by bucket with counts, store names and the money state', async () => {
      const list = await new ListDisputes(gate, listDeps()).execute(admin, {});
      expect(list).toMatchObject({
        ok: true,
        value: {
          counts: {
            'needs-response': 1,
            'decision-needed': 0,
            'under-review': 0,
            won: 0,
            closed: 0,
          },
          nextCursor: null,
        },
      });
      expect(list.ok && list.value.disputes[0]).toMatchObject({
        disputeId: DISPUTE,
        orderId: ORDER,
        reason: 'fraudulent',
        moneyState: 'none',
        bucket: 'needs-response',
        amount: { amountMinor: 2000n, currency },
      });
      expect(list.ok && list.value.disputes[0]!.sellers).toEqual([
        { sellerId: SELLER_A, storeName: 'Alpha Store' },
        { sellerId: SELLER_B, storeName: null },
      ]);
      const empty = await new ListDisputes(gate, listDeps()).execute(admin, { filter: 'won' });
      expect(empty).toMatchObject({ ok: true, value: { disputes: [] } });
      names.unavailable = true;
      expect(await new ListDisputes(gate, listDeps()).execute(admin, {})).toMatchObject({
        ok: true,
      });
    });

    it('names the case, its parts and the admins, each missing on its own', async () => {
      lost();
      await sync();
      const view = async () => {
        const read = await new ViewDispute(gate, deps).execute(admin, { disputeId: DISPUTE });
        if (!read.ok) throw new Error('no view');
        const part = (sellerOrderId: string) =>
          read.value.sellerOrders.find((entry) => entry.sellerOrderId === sellerOrderId)!;
        return { ...read.value, a: part(SO_A), b: part(SO_B) };
      };
      await decide(SO_A, 'seller', '300');
      // Nothing can be named: the ids stay, the page still opens.
      expect(await view()).toMatchObject({
        orderReference: null,
        a: { reference: null, decided: { decidedBy: ADMIN, decidedByName: null } },
        b: { reference: null, decided: null },
      });
      const second = testCallContext(
        market,
        testAuthenticatedActor(market, {
          population: 'admin',
          accountId: id<'Account'>(0xad2),
          sessionId: id<'Session'>(0x62),
          sellerId: null,
        }),
        'cp-admin-two',
      );
      lost({ version: 4, fundsReinstated: true, fundsReinstatedAt: T0 });
      await sync();
      await decide(SO_A, 'platform', undefined, 'other', second);
      labels.orders.set(ORDER, 'MP-7K3D-9QXA');
      labels.sellerOrders.set(SO_B, { orderId: ORDER, reference: 'MP-7K3D-9QXA-2' });
      admins.names.set(ADMIN, 'Dana Ali');
      admins.names.set(id<'Account'>(0xad2), 'Sam Lee');
      const unit = deps.unitOfWork as FakeUnitOfWork;
      labels.onRead = admins.onRead = () => expect(unit.open).toBe(0);
      expect(await view()).toMatchObject({
        orderReference: 'MP-7K3D-9QXA',
        a: {
          reference: null,
          decided: { decidedByName: 'Dana Ali', reversal: { decidedByName: 'Sam Lee' } },
        },
        b: { reference: 'MP-7K3D-9QXA-2' },
      });
    });

    it('refuses a bad filter, cursor or limit, and every caller but an admin', async () => {
      expect(
        await new ListDisputes(gate, listDeps()).execute(admin, {
          filter: 'x',
          cursor: 'y',
          limit: 0,
        }),
      ).toMatchObject({
        ok: false,
        error: {
          code: 'validation.failed',
          fields: [
            { path: 'filter', code: 'value' },
            { path: 'limit', code: 'range' },
            { path: 'cursor', code: 'format' },
          ],
        },
      });
      for (const context of [sellerA, customer, system]) {
        expect(await new ListDisputes(gate, listDeps()).execute(context, {})).toMatchObject({
          ok: false,
          error: { code: 'access.denied' },
        });
      }
    });

    it('pages by cursor', async () => {
      publish({ version: 1 });
      const second = id<'Dispute'>(0xd02);
      source.disputes.set(second, {
        ...provider({ version: 1 }),
        disputeId: second,
        openedAt: T0.add({ hours: 1 }),
      });
      await new SyncDispute(gate, deps).execute(system, {
        delivery: delivery(),
        disputeId: second,
      });
      const first = await new ListDisputes(gate, listDeps()).execute(admin, { limit: 1 });
      expect(first.ok && first.value.disputes.map((d) => d.disputeId)).toEqual([second]);
      const cursor = first.ok ? first.value.nextCursor : null;
      expect(cursor).not.toBeNull();
      const next = await new ListDisputes(gate, listDeps()).execute(admin, { limit: 1, cursor });
      expect(next.ok && next.value.disputes.map((d) => d.disputeId)).toEqual([DISPUTE]);
      expect(next.ok && next.value.nextCursor).toBeNull();
    });

    it('shows the case with each seller order, cap, hold, decision and timeline', async () => {
      lost();
      await sync();
      await decide(SO_A, 'seller', '300');
      const view = await new ViewDispute(gate, deps).execute(admin, { disputeId: DISPUTE });
      expect(view).toMatchObject({
        ok: true,
        value: {
          providerDisputeId: 'dp_1',
          providerMode: 'test',
          bucket: 'decision-needed',
          needsReview: false,
          outcome: 'lost',
        },
      });
      // The mode comes from the deployment, not from the case.
      expect(
        await new ViewDispute(gate, { ...deps, providerMode: () => 'live' }).execute(admin, {
          disputeId: DISPUTE,
        }),
      ).toMatchObject({ value: { providerMode: 'live' } });
      const rows = view.ok ? view.value.sellerOrders : [];
      const a = rows.find((r) => r.sellerOrderId === SO_A)!;
      const b = rows.find((r) => r.sellerOrderId === SO_B)!;
      expect(a).toMatchObject({
        storeName: 'Alpha Store',
        sellerShare: { amountMinor: 850n },
        recoverableCap: { amountMinor: 550n },
        holdActive: true,
        decision: 'not-allowed',
        decided: { bearer: 'seller', amount: { amountMinor: 300n } },
      });
      expect(b).toMatchObject({
        sellerShare: { amountMinor: 425n },
        recoverableCap: { amountMinor: 425n },
        holdActive: true,
        decision: 'allowed',
        decided: null,
      });
      const kinds = view.ok ? view.value.timeline.map((t) => t.kind) : [];
      expect(kinds).toEqual(['opened', 'funds-withdrawn', 'closed', 'decided']);
      expect(await new ViewDispute(gate, deps).execute(admin, { disputeId: 'nope' })).toMatchObject(
        { ok: false, error: { code: 'validation.failed' } },
      );
      expect(
        await new ViewDispute(gate, deps).execute(sellerA, { disputeId: DISPUTE }),
      ).toMatchObject({ ok: false, error: { code: 'access.denied' } });
    });

    it('shows the held banner but not the repaid amount to a member without earnings.view', async () => {
      const asked: string[] = [];
      deps = {
        ...deps,
        authorisation: {
          check: (_context, declaration) => {
            asked.push(JSON.stringify(declaration.rule));
            return Promise.resolve({
              allowed: false,
              denial: { code: 'access.denied' },
            } as never);
          },
        },
      };
      lost();
      await sync();
      await decide(SO_A, 'seller', '300');
      await decide(SO_B, 'platform');
      expect(await new ListOwnDisputes(gate, deps).execute(sellerA, undefined)).toEqual(
        ok([
          {
            sellerOrderId: SO_A,
            orderId: ORDER,
            since: T0,
            open: false,
            recoveredAmount: null,
            reasonCategory: null,
            sellerDeadline: null,
          },
        ]),
      );
      expect(asked).toEqual([
        JSON.stringify({ kind: 'permissions', allOf: ['commission-payouts.earnings.view'] }),
      ]);
      // A failing check is "no" as well.
      deps = {
        ...deps,
        authorisation: { check: () => Promise.reject(new Error('identity down')) },
      };
      expect(await new ListOwnDisputes(gate, deps).execute(sellerA, undefined)).toMatchObject({
        ok: true,
        value: [{ recoveredAmount: null }],
      });
    });

    it('tells a seller only its own seller order, with a reason category and no provider data', async () => {
      const mine = await new ListOwnDisputes(gate, deps).execute(sellerA, undefined);
      expect(mine).toEqual(
        ok([
          {
            sellerOrderId: SO_A,
            orderId: ORDER,
            since: T0,
            open: true,
            recoveredAmount: null,
            reasonCategory: 'payment-not-recognised',
            sellerDeadline: ownDeadline('Pacific/Auckland'),
          },
        ]),
      );
      const open = JSON.stringify(mine);
      expect(open).not.toMatch(/fraudulent|dp_1|evidence/i);
      expect(open).not.toContain(BANK_DATE.toString());
      lost();
      await sync();
      await decide(SO_A, 'seller', '300');
      await decide(SO_B, 'platform');
      const after = await new ListOwnDisputes(gate, deps).execute(sellerA, undefined);
      expect(after).toEqual(
        ok([
          {
            sellerOrderId: SO_A,
            orderId: ORDER,
            since: T0,
            open: false,
            recoveredAmount: { amountMinor: 300n, currency },
            reasonCategory: null,
            sellerDeadline: null,
          },
        ]),
      );
      const theirs = await new ListOwnDisputes(gate, deps).execute(sellerB, undefined);
      expect(theirs).toEqual(
        ok([
          {
            sellerOrderId: SO_B,
            orderId: ORDER,
            since: T0,
            open: false,
            recoveredAmount: null,
            reasonCategory: null,
            sellerDeadline: null,
          },
        ]),
      );
      const text = JSON.stringify(after, (_k, v: unknown) => (typeof v === 'bigint' ? `${v}` : v));
      expect(text).not.toMatch(/fraudulent|dp_1|evidence|payment-not-recognised/i);
      for (const context of [admin, customer, system]) {
        expect(await new ListOwnDisputes(gate, deps).execute(context, undefined)).toMatchObject({
          ok: false,
        });
      }
    });

    it('tells neither the category nor the deadline to a member without earnings.view', async () => {
      deps = {
        ...deps,
        authorisation: {
          check: () =>
            Promise.resolve({ allowed: false, denial: { code: 'access.denied' } } as never),
        },
      };
      expect(await new ListOwnDisputes(gate, deps).execute(sellerA, undefined)).toMatchObject({
        ok: true,
        value: [{ open: true, reasonCategory: null, sellerDeadline: null }],
      });
    });

    it('reads a reason without a category of its own as Other', async () => {
      publish({ version: 2, reason: 'a_code_of_next_year' });
      await sync();
      expect(await new ListOwnDisputes(gate, deps).execute(sellerA, undefined)).toMatchObject({
        value: [{ reasonCategory: 'other' }],
      });
    });

    it('gives no deadline once answered, without a date, or in a Market without the setting', async () => {
      const answer = async () => {
        const own = await new ListOwnDisputes(gate, deps).execute(sellerA, undefined);
        return own.ok ? own.value.map((d) => [d.reasonCategory, d.sellerDeadline]) : own.error;
      };
      const none = [['payment-not-recognised', null]];
      publish({ version: 2, status: 'under_review' });
      await sync();
      expect(await answer()).toEqual(none);
      publish({ version: 3, evidenceDueBy: null });
      await sync();
      expect(await answer()).toEqual(none);
      publish({ version: 4 });
      await sync();
      const key = `${market.marketId}:${DISPUTE}`;
      disputes.cases.set(key, { ...disputes.cases.get(key)!, sellerLeadDays: null });
      const noSetting = { settings: () => null, firstValues: () => null };
      deps = { ...deps, marketCommission: new MarketCommissionReader(noSetting, leadDaysStored) };
      expect(await answer()).toEqual(none);
    });

    describe('after a change of the lead days', () => {
      const CHANGE = T0.add({ hours: 24 });
      const LATER = id<'Dispute'>(0xd02);
      const changed = () => {
        leadDaysStored.leadDays = [
          { startsAt: null, value: leadDays },
          { startsAt: CHANGE, value: leadDays + 2 },
        ];
      };
      const deadlines = async () => {
        const own = await new ListOwnDisputes(gate, deps).execute(sellerA, undefined);
        if (!own.ok) throw new Error(own.error.code);
        return own.value.map(({ sellerDeadline }) => sellerDeadline?.toString()).sort();
      };
      const syncLater = async (openedAt: Temporal.Instant) => {
        source.disputes.set(LATER, { ...provider({ version: 1 }), disputeId: LATER, openedAt });
        await new SyncDispute(gate, deps).execute(system, {
          delivery: delivery(),
          disputeId: LATER,
        });
      };
      const leadOf = (disputeId: string) =>
        disputes.cases.get(`${market.marketId}:${disputeId}`)?.sellerLeadDays;

      it('keeps the deadline of an open dispute, also when it is synced again', async () => {
        changed();
        publish({ version: 2 });
        await sync();
        expect(leadOf(DISPUTE)).toBe(leadDays);
        expect(await deadlines()).toEqual([ownDeadline('Pacific/Auckland').toString()]);
      });

      it('gives a new dispute the value in force when it was opened, not when it arrived', async () => {
        changed();
        await syncLater(CHANGE.subtract({ seconds: 1 }));
        expect(leadOf(LATER)).toBe(leadDays);
      });

      it('gives a dispute opened from the start on the new value', async () => {
        changed();
        await syncLater(CHANGE);
        expect(leadOf(LATER)).toBe(leadDays + 2);
        expect(await deadlines()).toEqual([
          ownDeadline('Pacific/Auckland', leadDays + 2).toString(),
          ownDeadline('Pacific/Auckland').toString(),
        ]);
      });

      it('reads a case without lead days, stored by the release before, with the first value', async () => {
        changed();
        const key = `${market.marketId}:${DISPUTE}`;
        disputes.cases.set(key, { ...disputes.cases.get(key)!, sellerLeadDays: null });
        expect(await deadlines()).toEqual([ownDeadline('Pacific/Auckland').toString()]);
      });

      it('still holds the money when the stored value is damaged, and says so in the log', async () => {
        const logged = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
        leadDaysStored.leadDays = [{ startsAt: CHANGE, value: 5 }];
        const before = activeHolds().length;
        await syncLater(CHANGE);
        expect(leadOf(LATER)).toBeNull();
        expect(activeHolds()).toHaveLength(before + 2);
        expect(logged).toHaveBeenCalledWith(
          expect.objectContaining({ msg: 'commission-payouts.dispute-lead-days-unreadable' }),
        );
        // The seller still sees both disputes, this one without a deadline.
        expect(await deadlines()).toEqual([ownDeadline('Pacific/Auckland').toString(), undefined]);
        logged.mockRestore();
      });
    });

    it('uses UTC when the zone of the seller is missing, provisional or cannot be read', async () => {
      const deadline = async () => {
        const own = await new ListOwnDisputes(gate, deps).execute(sellerA, undefined);
        return own.ok ? own.value[0]?.sellerDeadline : own.error;
      };
      access.zonesBySeller.set(SELLER_A, { zone: 'Pacific/Auckland', provisional: true });
      expect(await deadline()).toEqual(ownDeadline('UTC'));
      access.zonesBySeller.delete(SELLER_A);
      expect(await deadline()).toEqual(ownDeadline('UTC'));
      access.unavailable = true;
      expect(await deadline()).toEqual(ownDeadline('UTC'));
      deps = { ...deps, access: { zones: () => Promise.reject(new Error('sellers down')) } };
      expect(await deadline()).toEqual(ownDeadline('UTC'));
    });
  });
});
