import { MarketCommissionReader } from './market-commission-reader';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { RecordingDocumentTasks } from '../../../../test/support/commission-document-fakes';
import {
  MemoryMarketCommission,
  payoutStores,
} from '../../../../test/support/commission-payouts-fakes';
import {
  holdsOf,
  sellerPageDepsOf,
} from '../../../../test/support/commission-payouts-seller-page-fakes';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { RecordingReview } from '../../../../test/support/system-request-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import type { EventDelivery } from '../../../platform/events/event-delivery';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import {
  COMMISSION_PAYOUTS_PAYOUT_HOLD_PLACE,
  COMMISSION_PAYOUTS_PAYOUT_HOLD_RELEASE,
} from '../contracts/permissions';
import { COMMISSION_PAYOUTS_AUDIT_ACTIONS } from '../domain/audit';
import { ConfigCommissionPolicy } from '../infrastructure/config-commission-policy';
import { ConfigPayoutTermsPolicy } from '../infrastructure/config-payout-terms-policy';
import type { CommissionPayoutsDependencies } from './commission-payouts-dependencies';
import type { LedgerRepository } from './ports/ledger.repository';
import { ListSellerPayoutHolds } from './use-cases/list-seller-payout-holds.use-case';
import { NoteSellerReinstated } from './use-cases/note-seller-reinstated.use-case';
import { PlacePayoutHold } from './use-cases/place-payout-hold.use-case';
import { payoutReportSubscriptions } from '../presentation/subscribers/payout-report.subscriptions';
import { payoutReviewSubscriptions } from '../presentation/subscribers/payout-review.subscriptions';
import { PlacePayoutReportHold } from './use-cases/place-payout-report-hold.use-case';
import { PlacePayoutReviewHold } from './use-cases/place-payout-review-hold.use-case';
import { PlaceSellerSuspendedHold } from './use-cases/place-seller-suspended-hold.use-case';
import { RecordSellerOrderDelivered } from './use-cases/record-seller-order-delivered.use-case';
import { ReleasePayoutHold } from './use-cases/release-payout-hold.use-case';
import { FakeTaxTopics } from '../../../../test/support/fake-tax-topics';
import { FakeCommissionTax } from '../../../../test/support/fake-commission-tax';

// Package 6b on both Market fixtures (AU: AUD, hold 7/14 days; ZZ: JPY, hold 10/21 days): the holds an
// admin places and releases, the system hold from identity's suspension event, and the eligibility anchor.
// The payout terms themselves are in seller-setting-flow.spec.ts.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-10-14T10:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const SELLER_A = id<'Seller'>(0x51);
const SELLER_B = id<'Seller'>(0x52);
const GHOST = id<'Seller'>(0x5f);
const ADMIN = id<'Account'>(0xad);
const ORDER = id<'Order'>(0x101);
const SELLER_ORDER = id<'SellerOrder'>(0x201);
const OTHER_ORDER = id<'SellerOrder'>(0x202);
const DECISION = id<'SellerAccessDecision'>(0xd1);
const ACTIONS = new Set<string>(COMMISSION_PAYOUTS_AUDIT_ACTIONS.map((a) => a.action));
const delivery = (n: number, subscriber: string): EventDelivery => ({
  eventId: id<'event'>(0xe00 + n),
  subscriber,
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

/** Only what package 6b reads of the ledger: which seller a seller order belongs to. */
const ledgerOf = (owners: ReadonlyMap<string, Id<'Seller'>>): LedgerRepository =>
  ({
    sellerOfSellerOrder: (_m: MarketContext, sellerOrderId: Id<'SellerOrder'>) =>
      Promise.resolve(owners.get(sellerOrderId) ?? null),
  }) as unknown as LedgerRepository;

describe.each([['AU'], ['ZZ']] as const)('payout terms and holds in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const config = markets.get(market.marketId);
  const marketTerms = config.commissionPayouts!.payoutTerms!;
  const clock = new FixedClock(T0);
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const actor = (population: 'admin' | 'seller', sellerId: Id<'Seller'> | null) =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId: population === 'admin' ? ADMIN : id<'Account'>(0xa1),
        sessionId: id<'Session'>(0x61),
        sellerId,
      }),
      `cp-${population}-abcd`,
    );
  const admin = actor('admin', null);
  const sellerA = actor('seller', SELLER_A);
  const system = testCallContext(market, 'system', 'cp-system-abcd');

  let audit: RecordingAudit;
  let stores: ReturnType<typeof payoutStores>;
  let policyTerms: ConfigPayoutTermsPolicy | { marketTerms: () => null };
  let deps: CommissionPayoutsDependencies;
  let review: RecordingReview;
  const build = (policy: ConfigPayoutTermsPolicy | { marketTerms: () => null }) => {
    policyTerms = policy;
    review = new RecordingReview();
    stores = payoutStores(policy);
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      ledger: ledgerOf(new Map([[SELLER_ORDER, SELLER_A]])),
      documents: new RecordingDocumentTasks(),
      policy: new ConfigCommissionPolicy(markets, new FakeTaxTopics()),
      commissionTax: new FakeCommissionTax(),
      marketCommission: new MarketCommissionReader(
        new ConfigCommissionPolicy(markets, new FakeTaxTopics()),
        new MemoryMarketCommission(),
      ),
      ...stores,
      authorisation: { check: () => Promise.resolve({ allowed: true }) },
      sellers: {
        inPayoutReview: () => Promise.resolve(inReview),
        exists: (_c: CallContext, sellerId: Id<'Seller'>) =>
          Promise.resolve(sellerId === SELLER_A || sellerId === SELLER_B),
      },
      names: { namesOf: () => Promise.resolve(new Map()) },
      audit,
      review,
      ids: new SequenceIdGenerator(clock),
      clock,
    };
  };

  let inReview: boolean | 'unavailable' = true;
  beforeEach(() => {
    audit = new RecordingAudit();
    build(new ConfigPayoutTermsPolicy(markets));
  });

  describe('holds placed by an admin', () => {
    const place = (input: Record<string, unknown>, context = admin) =>
      new PlacePayoutHold(gate, deps).execute(context, input as never);
    const release = (holdId: unknown, reason: unknown = 'resolved', context = admin) =>
      new ReleasePayoutHold(gate, deps).execute(context, { holdId, reason });

    it('places a seller hold and a seller-order hold, audited', async () => {
      const seller = await place({ sellerId: SELLER_A, reason: 'admin-review' });
      expect(seller).toMatchObject({
        ok: true,
        value: { sellerId: SELLER_A, sellerOrderId: null, reason: 'admin-review', active: true },
      });
      const order = await place({
        sellerId: SELLER_A,
        sellerOrderId: SELLER_ORDER,
        reason: 'bank-change',
      });
      expect(order).toMatchObject({ ok: true, value: { sellerOrderId: SELLER_ORDER } });
      expect(stores.holds.rows.size).toBe(2);
      expect(audit.entries.map((e) => e.action)).toEqual([
        'commission-payouts.payout-hold.place',
        'commission-payouts.payout-hold.place',
      ]);
      expect(audit.entries[0]!.before).toBeNull();
      expect(audit.entries[0]!.after).toMatchObject({ sellerId: SELLER_A, reason: 'admin-review' });
    });

    it('spends the step-up proof exactly once per place and per release, and none on a refusal', async () => {
      const spent = stores.stepUp.spent;
      const placed = await place({ sellerId: SELLER_A, reason: 'admin-review' });
      if (!placed.ok) throw new Error('unreachable');
      expect(spent).toEqual([COMMISSION_PAYOUTS_PAYOUT_HOLD_PLACE.key]);
      expect((await release(placed.value.holdId, 'review-complete')).ok).toBe(true);
      expect(spent).toEqual([
        COMMISSION_PAYOUTS_PAYOUT_HOLD_PLACE.key,
        COMMISSION_PAYOUTS_PAYOUT_HOLD_RELEASE.key,
      ]);
      // Refused before the unit: a bad reason, and a caller who is not an admin.
      expect((await place({ sellerId: SELLER_A, reason: 'x' })).ok).toBe(false);
      expect((await place({ sellerId: SELLER_A, reason: 'admin-review' }, sellerA)).ok).toBe(false);
      expect((await release(placed.value.holdId, 'resolved', sellerA)).ok).toBe(false);
      expect(spent).toHaveLength(2);
    });

    it('requires a reason code from the admin set and a valid, known seller and seller order', async () => {
      for (const reason of [undefined, 'seller-suspended', 'dispute', 'refund-pending', 'x']) {
        expect(await place({ sellerId: SELLER_A, reason })).toMatchObject({
          ok: false,
          error: { code: 'validation.failed' },
        });
      }
      expect(await place({ sellerId: 'nope', reason: 'admin-review' })).toMatchObject({
        ok: false,
        error: { code: 'validation.failed' },
      });
      expect(await place({ sellerId: GHOST, reason: 'admin-review' })).toEqual(
        err({ code: 'commission-payouts.seller-not-found' }),
      );
      // A seller order that is unknown, or belongs to another seller, is not found.
      for (const sellerOrderId of [OTHER_ORDER, SELLER_ORDER]) {
        expect(await place({ sellerId: SELLER_B, sellerOrderId, reason: 'admin-review' })).toEqual(
          err({ code: 'commission-payouts.seller-order-not-found' }),
        );
      }
      expect(stores.holds.rows.size).toBe(0);
      expect(audit.entries).toEqual([]);
    });

    it('releases a hold once, audited with the reason; a second release and an unknown hold are refused', async () => {
      const placed = await place({ sellerId: SELLER_A, reason: 'admin-review' });
      if (!placed.ok) throw new Error('unreachable');
      const holdId = placed.value.holdId;
      expect(await release(holdId, 'nonsense')).toMatchObject({
        ok: false,
        error: { code: 'validation.failed' },
      });
      expect(await release(holdId, 'review-complete')).toMatchObject({
        ok: true,
        value: { active: false, releaseReason: 'review-complete', releasedAt: T0 },
      });
      expect(await release(holdId)).toEqual(
        err({ code: 'commission-payouts.hold-already-released' }),
      );
      expect(await release(id<'PayoutHold'>(0xfff))).toEqual(
        err({ code: 'commission-payouts.hold-not-found' }),
      );
      expect(audit.entries.at(-1)).toMatchObject({
        action: 'commission-payouts.payout-hold.release',
        targetId: holdId,
        after: { releaseReason: 'review-complete' },
      });
      expect(audit.entries).toHaveLength(2);
    });

    it('lists a seller holds and refuses every caller but an admin', async () => {
      await place({ sellerId: SELLER_A, reason: 'admin-review' });
      const list = (sellerId: unknown, context = admin) =>
        new ListSellerPayoutHolds(
          gate,
          sellerPageDepsOf(deps, { holds: holdsOf(stores.holds) }),
        ).execute(context, { sellerId });
      expect(await list(SELLER_A)).toMatchObject({
        ok: true,
        value: { holds: [{ reason: 'admin-review', actions: ['release'] }], total: 1 },
      });
      expect(await list(SELLER_B)).toMatchObject({ ok: true, value: { holds: [], total: 0 } });
      expect(await list(GHOST)).toEqual(err({ code: 'commission-payouts.seller-not-found' }));
      expect(await list(SELLER_A, sellerA)).toEqual(err({ code: 'access.denied' }));
      expect(await place({ sellerId: SELLER_A, reason: 'admin-review' }, sellerA)).toEqual(
        err({ code: 'access.denied' }),
      );
      expect(await release(id<'PayoutHold'>(1), 'resolved', sellerA)).toEqual(
        err({ code: 'access.denied' }),
      );
      expect(await release(id<'PayoutHold'>(1), 'resolved', system)).toMatchObject({ ok: false });
    });
  });

  describe('the seller-suspended hold from identity events', () => {
    const suspended = (n: number, decisionId: unknown = DECISION, context = system) =>
      new PlaceSellerSuspendedHold(gate, deps).execute(context, {
        delivery: delivery(n, 'commission-payouts.place-suspended-hold'),
        sellerId: SELLER_A,
        decisionId: decisionId as string,
      });
    const reinstated = (n: number, context = system) =>
      new NoteSellerReinstated(gate, deps).execute(context, {
        delivery: delivery(n, 'commission-payouts.note-seller-reinstated'),
        sellerId: SELLER_A,
        decisionId: id<'SellerAccessDecision'>(0xd2),
      });

    it('places one system hold on the whole seller, once per delivery and per decision', async () => {
      expect(await suspended(1)).toEqual(ok('placed'));
      expect(await suspended(1)).toEqual(ok('already-placed'));
      // A second delivery of the same decision (a replay) adds nothing either.
      expect(await suspended(2)).toEqual(ok('already-placed'));
      expect([...stores.holds.rows.values()]).toMatchObject([
        {
          sellerId: SELLER_A,
          sellerOrderId: null,
          reason: 'seller-suspended',
          origin: 'system',
          sourceRef: DECISION,
          placedBy: null,
          releasedAt: null,
        },
      ]);
      expect(audit.entries.map((e) => e.action)).toEqual(['commission-payouts.payout-hold.place']);
      // A new decision is a new hold.
      expect(await suspended(3, id<'SellerAccessDecision'>(0xd3))).toEqual(ok('placed'));
      expect(stores.holds.rows.size).toBe(2);
    });

    it('refuses a malformed event and every caller but the system', async () => {
      expect(await suspended(4, 'nope')).toEqual(err({ code: 'validation.failed' }));
      expect(await suspended(5, DECISION, admin)).toEqual(err({ code: 'access.denied' }));
      expect(stores.holds.rows.size).toBe(0);
    });

    it('never releases the hold on reinstatement: it only logs a notice', async () => {
      await suspended(1);
      expect(await reinstated(2)).toEqual(ok('noted'));
      expect(await reinstated(2)).toEqual(ok('already-noted'));
      expect([...stores.holds.rows.values()].every((h) => h.releasedAt === null)).toBe(true);
      expect(await reinstated(3, admin)).toEqual(err({ code: 'access.denied' }));
    });

    it('lets an admin release the seller-suspended hold', async () => {
      await suspended(1);
      const [hold] = [...stores.holds.rows.values()];
      const result = await new ReleasePayoutHold(gate, deps).execute(admin, {
        holdId: hold!.id,
        reason: 'seller-reinstated',
      });
      expect(result).toMatchObject({
        ok: true,
        value: { reason: 'seller-suspended', active: false, releaseReason: 'seller-reinstated' },
      });
      expect(stores.holds.rows.get(`${market.marketId}:${hold!.id}`)).toMatchObject({
        releasedBy: ADMIN,
      });
    });
  });

  describe('the hold of the review of a seller without a payout account', () => {
    const CASE = id<'SellerPayoutAccountCase'>(0xe1);
    const review = (n: number, caseId: string = CASE, context = system) =>
      new PlacePayoutReviewHold(gate, deps).execute(context, {
        delivery: delivery(n, 'commission-payouts.place-payout-review-hold'),
        sellerId: SELLER_A,
        caseId,
      });

    beforeEach(() => {
      inReview = true;
    });

    it('holds nothing when the review is over, and tries again when nobody can say', async () => {
      inReview = false;
      expect(await review(8)).toEqual(ok('not-in-review'));
      inReview = 'unavailable';
      expect(await review(9)).toEqual(err({ code: 'commission-payouts.unavailable' }));
      expect(stores.holds.rows.size).toBe(0);
      inReview = true;
      expect(await review(9)).toEqual(ok('placed'));
    });

    it('places one system hold on the whole seller, once per case', async () => {
      expect(await review(1)).toEqual(ok('placed'));
      expect(await review(1)).toEqual(ok('already-placed'));
      expect(await review(2)).toEqual(ok('already-placed'));
      expect([...stores.holds.rows.values()]).toMatchObject([
        {
          ...{ sellerId: SELLER_A, sellerOrderId: null, reason: 'admin-review' },
          ...{ origin: 'system', sourceRef: CASE, placedBy: null, releasedAt: null },
        },
      ]);
      expect(audit.entries.map((e) => e.action)).toEqual(['commission-payouts.payout-hold.place']);
    });

    it('refuses a malformed event and every caller but the system', async () => {
      expect(await review(3, 'nope')).toEqual(err({ code: 'validation.failed' }));
      expect(await review(4, CASE, admin)).toEqual(err({ code: 'access.denied' }));
      expect(stores.holds.rows.size).toBe(0);
    });

    it('is released by an admin, by hand', async () => {
      await review(1);
      const [hold] = [...stores.holds.rows.values()];
      const released = await new ReleasePayoutHold(gate, deps).execute(admin, {
        holdId: hold!.id,
        reason: 'review-complete',
      });
      expect(released).toMatchObject({ ok: true, value: { active: false } });
      // A late second delivery does not place it again.
      expect(await review(5)).toEqual(ok('already-placed'));
    });

    it('answers only the notice of the review', async () => {
      const [entry] = payoutReviewSubscriptions(new PlacePayoutReviewHold(gate, deps));
      const tell = (notice: string, n: number) =>
        entry!.handle(
          { payload: { caseId: CASE, sellerId: SELLER_A, notice } } as never,
          delivery(n, entry!.name),
          system as never,
        );
      for (const notice of ['asked', 'reminder', 'stopped']) await tell(notice, 6);
      expect(stores.holds.rows.size).toBe(0);
      await tell('review', 7);
      expect(stores.holds.rows.size).toBe(1);
    });
  });

  describe('the hold of "this wasn\'t me" about the payout account', () => {
    const REPORT = id<'PayoutAccountReport'>(0xe1);
    const report = (n: number, reportId: string = REPORT, context = system) =>
      new PlacePayoutReportHold(gate, deps).execute(context, {
        delivery: delivery(n, 'commission-payouts.place-payout-report-hold'),
        sellerId: SELLER_A,
        reportId,
      });

    it('places one system hold on the whole seller, once per report', async () => {
      expect(await report(1)).toEqual(ok('placed'));
      expect(await report(1)).toEqual(ok('already-placed'));
      expect(await report(2)).toEqual(ok('already-placed'));
      expect([...stores.holds.rows.values()]).toMatchObject([
        {
          ...{ sellerId: SELLER_A, sellerOrderId: null, reason: 'admin-review' },
          ...{ origin: 'system', sourceRef: REPORT, releasedAt: null },
        },
      ]);
      // A second report is a second hold: releasing the first lets nothing go.
      expect(await report(3, id(0xe2))).toEqual(ok('placed'));
      expect(stores.holds.rows.size).toBe(2);
    });

    it('takes ids only, and only from the system', async () => {
      expect(await report(4, 'nope')).toEqual(err({ code: 'validation.failed' }));
      expect(await report(5, REPORT, admin)).toEqual(err({ code: 'access.denied' }));
      expect(stores.holds.rows.size).toBe(0);
    });

    it('answers the event of payments, and throws a refusal so that it is tried again', async () => {
      const [entry] = payoutReportSubscriptions(new PlacePayoutReportHold(gate, deps));
      const tell = (reportId: string, n: number) =>
        entry!.handle(
          { payload: { reportId, sellerId: SELLER_A } } as never,
          delivery(n, entry!.name),
          system as never,
        );
      await tell(REPORT, 6);
      expect(stores.holds.rows.size).toBe(1);
      await expect(tell('nope', 7)).rejects.toThrow('refused: validation.failed');
    });
  });

  describe('the eligibility anchor', () => {
    const ORDERED = Temporal.Instant.from('2026-10-05T01:00:00Z');
    const DELIVERED = Temporal.Instant.from('2026-10-10T03:30:00Z');
    const delivered = (
      source: 'carrier' | 'seller-click',
      overrides: Record<string, unknown> = {},
      context = system,
    ) =>
      new RecordSellerOrderDelivered(gate, deps).execute(context, {
        orderId: ORDER,
        sellerOrderId: SELLER_ORDER,
        sellerId: SELLER_A,
        orderedAt: ORDERED,
        deliveredAt: DELIVERED,
        source,
        ...overrides,
      });
    const anchor = () => stores.anchors.rows.get(`${market.marketId}:${SELLER_ORDER}`);

    it('adds the carrier hold days to a carrier-confirmed delivery', async () => {
      expect(await delivered('carrier')).toEqual(ok('anchored'));
      expect(anchor()).toMatchObject({
        source: 'carrier',
        deliveredAt: DELIVERED,
        holdDaysApplied: marketTerms.holdDaysCarrier,
        eligibleAt: DELIVERED.add({ hours: marketTerms.holdDaysCarrier * 24 }),
      });
    });

    it('adds the longer seller-click hold days to a delivery only the seller confirmed', async () => {
      expect(await delivered('seller-click')).toEqual(ok('anchored'));
      expect(anchor()).toMatchObject({
        source: 'seller-click',
        holdDaysApplied: marketTerms.holdDaysSellerClick,
        eligibleAt: DELIVERED.add({ hours: marketTerms.holdDaysSellerClick * 24 }),
      });
      expect(marketTerms.holdDaysSellerClick).toBeGreaterThan(marketTerms.holdDaysCarrier);
    });

    it('holds for the days that were in force when the order was placed', async () => {
      const days = { 'payout-hold-carrier': 20 } as const;
      // Both the Market's and the seller's days changed after the order and before its delivery.
      stores.marketNumbers.payout = {
        'payout-hold-carrier': [
          { startsAt: null, value: 9 },
          { startsAt: ORDERED.add({ hours: 1 }), value: 30 },
        ],
      };
      stores.sellerSettings.put(market, SELLER_A, days, ORDERED.add({ hours: 2 }));
      await delivered('carrier');
      expect(anchor()).toMatchObject({
        holdDaysApplied: 9,
        eligibleAt: DELIVERED.add({ hours: 9 * 24 }),
      });
    });

    it("uses the seller's own days from their start on, and an anchor does not move", async () => {
      stores.sellerSettings.put(market, SELLER_A, { 'payout-hold-carrier': 20 }, ORDERED);
      await delivered('carrier');
      expect(anchor()).toMatchObject({ holdDaysApplied: 20 });
      expect(await delivered('carrier', { deliveredAt: DELIVERED.add({ hours: 5 }) })).toEqual(
        ok('already-anchored'),
      );
      expect(anchor()).toMatchObject({ holdDaysApplied: 20, deliveredAt: DELIVERED });
    });

    it('anchors nothing on a damaged value, however good the others are', async () => {
      stores.sellerSettings.put(market, SELLER_A, { 'payout-hold-seller-click': 3 });
      expect(await delivered('carrier')).toEqual(
        err({ code: 'commission-payouts.terms-unavailable' }),
      );
      expect(stores.anchors.rows.size).toBe(0);
    });

    it('is set once: a later carrier confirmation does not change a seller-click anchor', async () => {
      await delivered('seller-click');
      const before = anchor();
      expect(await delivered('carrier')).toEqual(ok('already-anchored'));
      expect(anchor()).toEqual(before);
      expect(stores.anchors.rows.size).toBe(1);
    });

    it('anchors nothing while the terms are unavailable', async () => {
      build({ marketTerms: () => null });
      expect(await delivered('carrier')).toEqual(
        err({ code: 'commission-payouts.terms-unavailable' }),
      );
      expect(stores.anchors.rows.size).toBe(0);
    });

    it('refuses a malformed fact and every caller but the system', async () => {
      expect(await delivered('carrier', { deliveredAt: '2026-10-10' })).toEqual(
        err({ code: 'validation.failed' }),
      );
      expect(await delivered('carrier', { orderedAt: undefined })).toEqual(
        err({ code: 'validation.failed' }),
      );
      expect(await delivered('other' as never)).toEqual(err({ code: 'validation.failed' }));
      expect(await delivered('carrier', {}, admin)).toEqual(err({ code: 'access.denied' }));
      expect(await delivered('carrier', {}, sellerA)).toMatchObject({ ok: false });
      expect(stores.anchors.rows.size).toBe(0);
    });
  });

  it('keeps the policy under test in use', () => {
    expect(policyTerms).toBeDefined();
  });
});
