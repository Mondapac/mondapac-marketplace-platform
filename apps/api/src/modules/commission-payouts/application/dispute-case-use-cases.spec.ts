import { Logger } from '@nestjs/common';
import { err, money, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, Id, MarketContext, Money } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import {
  FakeAdminNames,
  MarketLedger,
  MemoryDisputes,
  RecordingCpOutbox,
} from '../../../../test/support/commission-payouts-dispute-fakes';
import { MemoryHolds } from '../../../../test/support/commission-payouts-fakes';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { UuidV7IdGenerator } from '../../../platform/ids/uuid-v7-id-generator';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { COMMISSION_PAYOUTS_AUDIT_ACTIONS } from '../domain/audit';
import type { DisputeCase } from '../domain/dispute';
import type { ClosedCaseGroup, DisputeOwner, DisputeReminder } from '../domain/dispute-case-work';
import { disputeEvidencePackBody } from '../presentation/dispute-case.dto';
import type { DisputeCaseDependencies } from './dispute-case-flow';
import type {
  DisputedOrderBuyer,
  DisputedOrderFacts,
  DisputedOrderReceipt,
} from './ports/dispute-case-sources';
import type {
  DisputeCaseWorkRepository,
  StoredDisputeNote,
} from './ports/dispute-case-work.repository';
import { AddDisputeNote } from './use-cases/add-dispute-note.use-case';
import { ListDisputeOwnerCandidates } from './use-cases/list-dispute-owner-candidates.use-case';
import { OpenDisputeEvidence } from './use-cases/open-dispute-evidence.use-case';
import { RecordSellerAnswer } from './use-cases/record-seller-answer.use-case';
import { RemindDisputeSeller } from './use-cases/remind-dispute-seller.use-case';
import { SetDisputeOwner } from './use-cases/set-dispute-owner.use-case';
import { ViewDisputeCaseWork } from './use-cases/view-dispute-case-work.use-case';
import { ViewOpenDisputes } from './use-cases/view-open-disputes.use-case';
import { ViewDisputeTotals } from './use-cases/view-dispute-totals.use-case';

type DisputedOrderReceiptPart = DisputedOrderReceipt['parts'][number];

// The work on a dispute case and its evidence pack (accounting PR 3.1) in memory, in both Market
// fixtures: the owner, the sealed notes and answers, the reminder's 24 hours, the checklist that
// never says "missing" for what it could not read, the totals, and for the pack the order count ->
// read -> audit -> answer, where any step that fails shows nothing. CANARIES stand for what the
// pack must never hold.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-12-20T03:00:00Z');
const PAID_AT = Temporal.Instant.from('2026-12-01T03:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId<T>(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value;
};
const ME = id<'Account'>(0xad);
const COLLEAGUE = id<'Account'>(0xae);
const BUYER = id<'Account'>(0xb1);
const SELLER_A = id<'Seller'>(0x51);
const SELLER_B = id<'Seller'>(0x52);
const ORDER = id<'Order'>(0x101);
const SO_A = id<'SellerOrder'>(0x201);
const SO_B = id<'SellerOrder'>(0x202);
const DISPUTE = id<'Dispute'>(0xd01);
const REFERENCE = 'MP-7K3D-9QXA';
const ACTIONS = new Set<string>(COMMISSION_PAYOUTS_AUDIT_ACTIONS.map((a) => a.action));
const CANARY = 'CANARY-NEVER-IN-THE-PACK';

class MemoryCaseWork implements DisputeCaseWorkRepository {
  readonly owners = new Map<string, DisputeOwner>();
  readonly notes: StoredDisputeNote[] = [];
  readonly reminders: DisputeReminder[] = [];
  groups: readonly ClosedCaseGroup[] = [];
  openCases: { count: number; amount: Money }[] = [];
  openTotals() {
    return Promise.resolve(this.openCases);
  }
  readonly asked: (string | null)[] = [];
  ownerOf(_market: MarketContext, disputeId: Id<'Dispute'>) {
    return Promise.resolve(this.owners.get(disputeId) ?? { accountId: null, version: 0 });
  }
  ownersOf() {
    return Promise.resolve(new Map<string, Id<'Account'>>());
  }
  saveOwner(_market: MarketContext, disputeId: Id<'Dispute'>, owner: DisputeOwner) {
    this.owners.set(disputeId, owner);
    return Promise.resolve();
  }
  insertNote(_market: MarketContext, note: StoredDisputeNote) {
    this.notes.unshift(note);
    return Promise.resolve();
  }
  notesOf(_market: MarketContext, disputeId: Id<'Dispute'>, limit: number) {
    return Promise.resolve(
      this.notes.filter((n) => n.disputeId === disputeId && n.kind === 'note').slice(0, limit),
    );
  }
  latestAnswers(_market: MarketContext, disputeId: Id<'Dispute'>) {
    const latest = new Map<string, StoredDisputeNote>();
    for (const n of this.notes) {
      if (n.disputeId === disputeId && n.sellerOrderId !== null && !latest.has(n.sellerOrderId)) {
        latest.set(n.sellerOrderId, n);
      }
    }
    return Promise.resolve([...latest.values()]);
  }
  hasAnswer(_market: MarketContext, disputeId: Id<'Dispute'>, part: Id<'SellerOrder'>) {
    return Promise.resolve(
      this.notes.some((n) => n.disputeId === disputeId && n.sellerOrderId === part),
    );
  }
  insertReminder(_market: MarketContext, reminder: DisputeReminder) {
    this.reminders.push(reminder);
    return Promise.resolve();
  }
  lastReminders() {
    return Promise.resolve(new Map(this.reminders.map((r) => [r.sellerOrderId, r.remindedAt])));
  }
  closedSince(_market: MarketContext, from: Temporal.Instant | null) {
    this.asked.push(from === null ? null : from.toString());
    return Promise.resolve(this.groups);
  }
}

describe.each([['AU'], ['ZZ']] as const)('the work on a dispute in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const currency = markets.get(market.marketId).defaultCurrency;
  const contextOf = (population: 'admin' | 'seller'): CallContext =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId: ME,
        sessionId: id<'Session'>(0x61),
        sellerId: population === 'seller' ? SELLER_A : null,
      }),
      `case-${population}-abcd`,
    );
  const admin = contextOf('admin');
  /** An admin inside a Login-as-Seller session. */
  const actingAs = {
    ...admin,
    actor: { ...admin.actor, actingAs: { sellerId: SELLER_A } },
  } as never as CallContext;

  let refusedKeys: Set<string>;
  const check = (_context: CallContext, access: { readonly rule: unknown }) => {
    const { allOf = [] } = access.rule as { readonly allOf?: readonly string[] };
    return Promise.resolve(
      allOf.some((key) => refusedKeys.has(key))
        ? { allowed: false, denial: { code: 'access.denied' } }
        : { allowed: true },
    );
  };
  const gate = createUseCaseGate(markets, { check: check as never });

  let work: MemoryCaseWork;
  let disputes: MemoryDisputes;
  let ledger: MarketLedger;
  let holds: MemoryHolds;
  let outbox: RecordingCpOutbox;
  let clock: FixedClock;
  let names: FakeAdminNames;
  let steps: string[];
  let audited: AuditEntry[];
  let auditFails: boolean;
  let erased: boolean;
  let facts: DisputedOrderFacts;
  let receipt: DisputedOrderReceipt;
  let buyer: DisputedOrderBuyer;
  let ordering: { facts: unknown; receipt: unknown; buyer: unknown };
  let courier: unknown;
  let mails: unknown;
  let count: unknown;
  let noted: unknown;
  let deps: DisputeCaseDependencies;

  const part = (
    sellerOrderId: Id<'SellerOrder'>,
    fields: Partial<DisputedOrderReceiptPart> = {},
  ): DisputedOrderReceiptPart => ({
    sellerOrderId,
    reference: `${REFERENCE}-${sellerOrderId === SO_A ? 1 : 2}`,
    sellerId: sellerOrderId === SO_A ? SELLER_A : SELLER_B,
    storeName: sellerOrderId === SO_A ? 'Halal Corner' : 'Spice Lane',
    deliveryMethod: 'delivery',
    carrier: 'Australia Post',
    trackingRef: 'AP1',
    shippedAt: PAID_AT.add({ hours: 24 }),
    deliveredAt: PAID_AT.add({ hours: 48 }),
    cancelledAt: null,
    lines: [
      {
        productName: 'Dates 1 kg',
        variantLabel: null,
        quantity: 2,
        unitPrice: money(500n, currency),
        discount: money(0n, currency),
        amount: money(1000n, currency),
      },
    ],
    shipping: money(0n, currency),
    shippingDiscount: money(0n, currency),
    tax: null,
    total: money(1000n, currency),
    ...fields,
  });
  const setParts = (...parts: DisputedOrderReceiptPart[]) => {
    facts = { orderId: ORDER, reference: REFERENCE, accountId: BUYER, paidAt: PAID_AT, parts };
    receipt = {
      orderId: ORDER,
      reference: REFERENCE,
      placedAt: PAID_AT,
      paidAt: PAID_AT,
      total: money(2000n, currency),
      tax: null,
      storeCredit: money(0n, currency),
      cardAmount: money(2000n, currency),
      parts,
      refunds: [],
    };
    ordering.facts = ok(facts);
    ordering.receipt = ok(receipt);
  };
  const setCase = (fields: Partial<DisputeCase> = {}) =>
    disputes.cases.set(`${market.marketId}:${DISPUTE}`, {
      disputeId: DISPUTE,
      orderId: ORDER,
      providerDisputeId: 'dp_1',
      amount: money(2000n, currency),
      status: 'needs_response',
      inquiry: false,
      closed: false,
      outcome: null,
      reason: 'product_not_received',
      evidenceDueBy: T0.add({ hours: 240 }),
      sellerLeadDays: 3,
      fundsWithdrawn: true,
      fundsWithdrawnAt: T0,
      fundsReinstated: false,
      fundsReinstatedAt: null,
      openedAt: T0,
      closedAt: null,
      bucket: 'needs-response',
      lastSyncedVersion: 1,
      createdAt: T0,
      updatedAt: T0,
      ...fields,
    });
  const answered = (value: unknown) => (step: string) => () => {
    steps.push(step);
    const now = typeof value === 'function' ? (value as () => unknown)() : value;
    return now instanceof Error ? Promise.reject(now) : Promise.resolve(now);
  };

  beforeEach(async () => {
    refusedKeys = new Set();
    steps = [];
    audited = [];
    auditFails = false;
    erased = false;
    work = new MemoryCaseWork();
    ledger = new MarketLedger();
    disputes = new MemoryDisputes(ledger);
    holds = new MemoryHolds();
    outbox = new RecordingCpOutbox();
    clock = new FixedClock(T0);
    names = new FakeAdminNames();
    names.names.set(ME, 'Amina').set(COLLEAGUE, 'Zaid');
    ordering = { facts: null, receipt: null, buyer: null };
    setParts(part(SO_A), part(SO_B));
    buyer = {
      accountId: BUYER,
      displayName: 'Buyer Name',
      email: 'buyer@example.test',
      address: {
        recipient: 'Buyer Name',
        line1: '1 Test St',
        line2: null,
        suburb: 'Woolloongabba',
        region: 'QLD',
        postcode: '4102',
        countryCode: 'AU',
        // What a wider source could carry one day.
        ...({ phone: `${CANARY}-phone`, deliveryNote: `${CANARY}-note` } as object),
      },
    };
    ordering.buyer = ok(buyer);
    courier = ok({
      fleet: 'uber-direct',
      carrierReference: 'del_1',
      proofOfDelivery: true,
      bookedAt: PAID_AT,
      updatedAt: PAID_AT.add({ hours: 48 }),
      fee: money(777n, currency),
      trackingUrl: `https://${CANARY}.example`,
    });
    mails = ok({
      mails: [{ kind: 'confirmation', sellerOrderId: null, sentAt: PAID_AT }],
    });
    count = ok(true);
    noted = ok(true);
    setCase();
    let n = 0;
    for (const [sellerOrderId, sellerId] of [
      [SO_A, SELLER_A],
      [SO_B, SELLER_B],
    ] as const) {
      n += 1;
      await ledger.append(market, [
        {
          id: id<'LedgerEntry'>(0x900 + n),
          sellerId,
          orderId: ORDER,
          sellerOrderId,
          orderLineId: id<'OrderLine'>(0x700 + n),
          kind: 'sale',
          amount: money(1000n, currency),
          rateBps: null,
          baseAmount: null,
          sourceId: null,
          occurredAt: T0,
          recordedAt: T0,
        },
      ]);
      await holds.insertIfAbsent(market, {
        id: id<'PayoutHold'>(0x800 + n),
        sellerId,
        sellerOrderId,
        reason: 'dispute',
        origin: 'system',
        sourceRef: DISPUTE,
        placedAt: T0,
        releasedAt: null,
      } as never);
    }
    const seal = (owner: string, kind: string, text: string) => `${owner}|${kind}|${text}`;
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      disputes,
      holds,
      work,
      cipher: {
        seal: (_market, owner, kind, text) =>
          Promise.resolve(
            erased ? err({ code: 'subject-key.destroyed' } as never) : ok(seal(owner, kind, text)),
          ),
        open: (_market, owner, kind, sealed) => {
          if (erased) return Promise.resolve(err({ code: 'subject-key.destroyed' } as never));
          const label = `${owner}|${kind}|`;
          if (!sealed.startsWith(label)) throw new Error('wrong key or label');
          return Promise.resolve(ok(sealed.slice(label.length)));
        },
      },
      ordering: {
        orderFacts: answered(() => ordering.facts)('facts') as never,
        receipt: answered(() => ordering.receipt)('receipt') as never,
        buyer: answered(() => ordering.buyer)('buyer') as never,
      },
      orderMails: { buyerMailsOf: answered(() => mails)('mails') as never },
      shipping: { adminCarrierDetail: answered(() => courier)('courier') as never },
      reveals: {
        countReveal: answered(() => count)('count') as never,
        noteAddressShown: answered(() => noted)('timeline') as never,
      },
      identity: { disputeCaseAdmins: () => Promise.resolve(ok([COLLEAGUE, ME])) },
      adminNames: names,
      authorisation: { check: check as never },
      policy: {
        settings: () => ({ timeZone: 'Australia/Brisbane', currency }) as never,
      },
      outbox,
      audit: {
        record: (_context, entry) => {
          steps.push('audit');
          if (auditFails) return Promise.reject(new Error('audit is down'));
          if (!ACTIONS.has(entry.action)) throw new Error(`unknown action ${entry.action}`);
          audited.push(entry);
          return Promise.resolve();
        },
      },
      ids: new UuidV7IdGenerator(clock),
      clock,
    };
  });

  const must = <T>(result: { ok: true; value: T } | { ok: false; error: unknown }): T => {
    if (!result.ok) throw new Error(JSON.stringify(result.error));
    return result.value;
  };
  const refusal = (reason: string) => ({ ok: false, error: { code: reason } });
  const view = async (context = admin) =>
    must(await new ViewDisputeCaseWork(gate, deps).execute(context, { disputeId: DISPUTE }));
  const setOwner = (owner: unknown, version: unknown, context = admin) =>
    new SetDisputeOwner(gate, deps).execute(context, { disputeId: DISPUTE, owner, version });
  const note = (body: unknown, context = admin) =>
    new AddDisputeNote(gate, deps).execute(context, { disputeId: DISPUTE, body });
  const answer = (sellerOrderId: unknown, body: unknown = 'It was delivered.') =>
    new RecordSellerAnswer(gate, deps).execute(admin, { disputeId: DISPUTE, sellerOrderId, body });
  const remind = (sellerOrderId: unknown = SO_A) =>
    new RemindDisputeSeller(gate, deps).execute(admin, { disputeId: DISPUTE, sellerOrderId });
  const open = (context = admin, disputeId: unknown = DISPUTE) =>
    new OpenDisputeEvidence(gate, deps).execute(context, { disputeId });

  it('is for a platform admin acting as themselves, on every route', async () => {
    for (const context of [actingAs, contextOf('seller')]) {
      const outcomes = [
        await new ViewDisputeCaseWork(gate, deps).execute(context, { disputeId: DISPUTE }),
        await new ViewDisputeTotals(gate, deps).execute(context, {}),
        await new ViewOpenDisputes(gate, deps).execute(context),
        await new ListDisputeOwnerCandidates(gate, deps).execute(context, {}),
        await setOwner('me', 0, context),
        await note('Hello', context),
        await new RecordSellerAnswer(gate, deps).execute(context, {
          disputeId: DISPUTE,
          sellerOrderId: SO_A,
          body: 'Hello',
        }),
        await new RemindDisputeSeller(gate, deps).execute(context, {
          disputeId: DISPUTE,
          sellerOrderId: SO_A,
        }),
        await open(context),
      ];
      for (const outcome of outcomes) expect(outcome).toEqual(refusal('access.denied'));
    }
    expect(steps).toEqual([]);
    expect(work.notes).toEqual([]);
  });

  describe('the owner', () => {
    it('is set, changed and taken off under its version, each audited once', async () => {
      expect(must(await setOwner('me', 0))).toEqual({ version: 1 });
      expect((await view()).owner).toEqual({
        accountId: ME,
        name: 'Amina',
        isYou: true,
        version: 1,
      });
      expect(await setOwner(COLLEAGUE, 0)).toEqual(refusal('commission-payouts.version-conflict'));
      expect(must(await setOwner(COLLEAGUE, 1))).toEqual({ version: 2 });
      // The same owner again changes nothing.
      expect(must(await setOwner(COLLEAGUE, 2))).toEqual({ version: 2 });
      expect(must(await setOwner(null, 2))).toEqual({ version: 3 });
      expect((await view()).owner).toMatchObject({ accountId: null, name: null, isYou: false });
      expect(audited.map((entry) => entry.action)).toEqual(
        Array(3).fill('commission-payouts.dispute.owner-change'),
      );
    });

    it('must be an admin who may see disputes; the picker holds id and name only', async () => {
      expect(await setOwner(id<'Account'>(0xaf), 0)).toEqual(
        refusal('commission-payouts.dispute.owner-not-allowed'),
      );
      expect(await setOwner('nobody', 0)).toMatchObject(refusal('validation.failed'));
      expect(await setOwner('me', '0')).toMatchObject(refusal('validation.failed'));
      expect(must(await new ListDisputeOwnerCandidates(gate, deps).execute(admin, {}))).toEqual([
        { accountId: ME, name: 'Amina', isYou: true },
        { accountId: COLLEAGUE, name: 'Zaid', isYou: false },
      ]);
    });
  });

  describe('notes and answers', () => {
    it('are sealed for the buyer, shown to admins and audited without their text', async () => {
      must(await note('  Call the store  '));
      must(await answer(SO_A, 'Signed by the neighbour.'));
      expect(work.notes.map((n) => n.bodySealed)).toEqual([
        `${BUYER}|seller-answer|Signed by the neighbour.`,
        `${BUYER}|note|Call the store`,
      ]);
      const shown = await view();
      expect(shown.notes).toMatchObject([
        { body: 'Call the store', authorName: 'Amina', byYou: true },
      ]);
      expect(shown.evidence.answers).toMatchObject([
        { sellerOrderId: SO_A, state: 'ready', body: 'Signed by the neighbour.' },
        { sellerOrderId: SO_B, state: 'missing', body: null },
      ]);
      expect(audited.map((entry) => entry.action)).toEqual([
        'commission-payouts.dispute.note-add',
        'commission-payouts.dispute.note-add',
      ]);
      expect(JSON.stringify(audited)).not.toMatch(/Call the store|neighbour/);
    });

    it('need the order: refused without its key, and never lost as "no notes"', async () => {
      must(await note('Kept'));
      ordering.facts = err({ code: 'access.denied' });
      expect(await note('Another')).toEqual(refusal('access.denied'));
      const shown = await view();
      expect(shown.notes).toBeNull();
      expect(shown.evidence.order.state).toBe('not-loaded');
      expect(shown.evidence.delivery).toBeNull();
      expect(shown.evidence.emails.state).toBe('not-loaded');
      ordering.facts = new Error('ordering is down');
      expect(await note('Another')).toEqual(refusal('commission-payouts.unavailable'));
      expect(work.notes).toHaveLength(1);
    });

    it('cannot be written or read once the buyer was erased', async () => {
      must(await note('Kept'));
      must(await answer(SO_A));
      erased = true;
      expect(await note('Another')).toEqual(refusal('commission-payouts.customer-erased'));
      const shown = await view();
      expect(shown.notes).toMatchObject([{ body: null }]);
      expect(shown.evidence.answers[0]).toMatchObject({ state: 'ready', body: null });
      const pack = must(await open());
      expect(pack.sellerAnswers).toEqual([]);
      expect(pack.gaps).toContain('seller-answer');
    });

    it('takes an answer only for a seller of the order, and only while the case is open', async () => {
      expect(await answer(id<'SellerOrder'>(0x299))).toEqual(
        refusal('commission-payouts.seller-order-not-found'),
      );
      expect(await answer('x')).toMatchObject(refusal('validation.failed'));
      expect(await answer(SO_A, '  ')).toMatchObject(refusal('validation.failed'));
      setCase({ closed: true, closedAt: T0, outcome: 'won', status: 'won', bucket: 'won' });
      expect(await answer(SO_A)).toEqual(refusal('commission-payouts.dispute.closed'));
      // A note may still be written.
      expect((await note('Closed now')).ok).toBe(true);
    });
  });

  describe('the reminder', () => {
    it('goes out once in 24 hours per seller order', async () => {
      must(await remind());
      expect(outbox.events).toHaveLength(1);
      expect(outbox.events[0]).toMatchObject({
        type: 'commission-payouts.seller-order-dispute-reminded.v1',
      });
      expect(await remind()).toEqual(refusal('commission-payouts.dispute.reminded-recently'));
      expect((await view()).evidence.answers).toMatchObject([
        { canRemind: false, remindAgainAt: T0.add({ hours: 24 }), remindedAt: T0, askedAt: T0 },
        { canRemind: true, remindAgainAt: null, remindedAt: null },
      ]);
      must(await remind(SO_B));
      clock.set(T0.add({ hours: 24 }));
      must(await remind());
      expect(outbox.events).toHaveLength(3);
      expect(audited).toHaveLength(3);
    });

    it('is not needed once the seller answered, the hold ended or the bank has the evidence', async () => {
      must(await answer(SO_A));
      expect(await remind()).toEqual(refusal('commission-payouts.dispute.reminder-not-needed'));
      const held = (await holds.listBySource(market, 'dispute', DISPUTE)).find(
        (hold) => hold.sellerOrderId === SO_B,
      )!;
      await holds.release(market, held.id, {
        releasedAt: T0,
        releasedBy: null,
        reason: null,
      } as never);
      expect(await remind(SO_B)).toEqual(refusal('commission-payouts.dispute.reminder-not-needed'));
      expect(await remind(id<'SellerOrder'>(0x299))).toEqual(
        refusal('commission-payouts.seller-order-not-found'),
      );
      expect(outbox.events).toEqual([]);
    });
  });

  describe('the checklist', () => {
    it('says what is ready, missing, not needed and not recorded', async () => {
      setParts(
        part(SO_A, { deliveredAt: null }),
        part(SO_B, { shippedAt: null, deliveredAt: null, cancelledAt: T0, trackingRef: null }),
      );
      mails = ok({ mails: [] });
      courier = err({ code: 'access.denied' });
      const { evidence } = await view();
      expect(evidence.order).toEqual({ state: 'ready', paidAt: PAID_AT });
      expect(evidence.delivery).toMatchObject([
        { state: 'missing', hasTracking: true, hasCourierRecord: null },
        { state: 'not-needed', hasTracking: false },
      ]);
      expect(evidence.emails.state).toBe('no-record');
      // The log holds the kind of the fault, never its text: it could name the buyer.
      const logged = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      mails = new Error('no mail for jane@example.com');
      expect((await view()).evidence.emails.state).toBe('not-loaded');
      expect(logged).toHaveBeenCalledTimes(1);
      expect(logged.mock.calls[0]).toMatchObject([{ source: 'notifications', error: 'Error' }]);
      expect(JSON.stringify(logged.mock.calls)).not.toContain('jane');
      logged.mockRestore();
      setCase({ closed: true, closedAt: T0, outcome: 'lost', status: 'lost', bucket: 'closed' });
      expect((await view()).evidence.answers).toMatchObject([
        { state: 'not-needed', canRecord: false, canRemind: false },
        { state: 'not-needed' },
      ]);
    });

    it('offers only what the admin may do', async () => {
      refusedKeys = new Set([
        'commission-payouts.dispute.follow-up',
        'commission-payouts.dispute.evidence',
      ]);
      const shown = await view();
      expect(shown).toMatchObject({ canFollowUp: false, canOpenEvidence: false });
      expect(shown.evidence.answers).toMatchObject([
        { canRemind: false, canRecord: false },
        { canRemind: false, canRecord: false },
      ]);
      expect(await setOwner('me', 0)).toEqual(refusal('access.denied'));
      expect(await open()).toEqual(refusal('access.denied'));
      expect(steps).not.toContain('count');
    });

    it('does not know a dispute of another Market', async () => {
      const other = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');
      const foreign = testCallContext(
        other,
        testAuthenticatedActor(other, {
          population: 'admin',
          accountId: ME,
          sessionId: id<'Session'>(0x61),
          sellerId: null,
        }),
        'case-other-abcd',
      );
      const unknown = refusal('commission-payouts.dispute-not-found');
      expect(
        await new ViewDisputeCaseWork(gate, deps).execute(foreign, { disputeId: DISPUTE }),
      ).toEqual(unknown);
      expect(await setOwner('me', 0, foreign)).toEqual(unknown);
      expect(await note('Hello', foreign)).toEqual(unknown);
      expect(await open(foreign)).toEqual(unknown);
    });
  });

  describe('the evidence pack', () => {
    it('counts, reads, audits and only then answers', async () => {
      must(await answer(SO_A, 'Old words'));
      must(await answer(SO_A, 'Signed by the neighbour.'));
      must(await answer(SO_B, 'Collected by the buyer.'));
      steps = [];
      audited = [];
      const pack = must(await open());
      expect(steps[0]).toBe('count');
      expect(steps.slice(-2)).toEqual(['audit', 'timeline']);
      expect(audited).toMatchObject([{ action: 'commission-payouts.dispute.evidence-open' }]);
      expect(JSON.stringify(audited)).not.toMatch(/buyer@example|Test St|neighbour/);
      expect(pack.gaps).toEqual([]);
      expect(pack.buyer).toMatchObject({ email: 'buyer@example.test' });
      expect(pack.sellerAnswers.map((a) => a.text)).toEqual([
        'Signed by the neighbour.',
        'Collected by the buyer.',
      ]);
    });

    it('never holds a note, the owner, a phone, a delivery note, a fee or a tracking link', async () => {
      must(await note(`${CANARY}-internal`));
      must(await setOwner('me', 0));
      must(await answer(SO_A));
      const text = JSON.stringify(disputeEvidencePackBody(must(await open())));
      expect(text).toContain('1 Test St');
      expect(text).not.toContain(CANARY);
      expect(text).not.toContain('777');
      expect(text).not.toContain('Amina');
      expect(text).not.toContain(BUYER);
      expect(text).not.toContain(SELLER_A);
    });

    it('leaves the buyer out, and says so, without the customer key', async () => {
      ordering.buyer = err({ code: 'access.denied' });
      const pack = must(await open());
      expect(pack.buyer).toBeNull();
      expect(pack.gaps).toContain('buyer-hidden');
      expect(audited[0]).toMatchObject({ after: { withBuyer: false } });
      expect(steps).not.toContain('timeline');
    });

    it('is still made after the buyer was erased, with nothing of them and nothing noted', async () => {
      ordering.buyer = ok({ ...buyer, displayName: null, email: null, address: null });
      noted = err({ code: 'customers.customer-not-found' });
      const pack = must(await open());
      expect(pack.buyer).toBeNull();
      expect(pack.gaps).toContain('buyer');
      expect(pack.gaps).not.toContain('buyer-hidden');
      expect(audited[0]).toMatchObject({ after: { withBuyer: false } });
      expect(steps).not.toContain('timeline');
    });

    it('tells the timeline of an address only when one is shown', async () => {
      ordering.buyer = ok({ ...buyer, address: null });
      expect(must(await open()).buyer).toMatchObject({ email: 'buyer@example.test' });
      expect(audited[0]).toMatchObject({ after: { withBuyer: true } });
      expect(steps).not.toContain('timeline');
    });

    it('says what it lacks', async () => {
      setParts(part(SO_A, { deliveredAt: null }));
      ordering.buyer = ok({ ...buyer, address: null });
      courier = new Error('shipping is down');
      mails = ok({ mails: [] });
      expect(must(await open()).gaps).toEqual([
        'buyer',
        'delivery',
        'courier-record',
        'emails',
        'seller-answer',
      ]);
    });

    it.each([
      ['the hourly limit is reached', 'request.throttled'],
      ['the limit cannot be checked', 'access.unavailable'],
    ])('reads nothing when %s', async (_name, reason) => {
      count = err({ code: reason, retryAfterSeconds: 60 });
      expect(await open()).toMatchObject(refusal(reason));
      expect(steps).toEqual(['count']);
    });

    it('counts an unknown dispute too', async () => {
      expect(await open(admin, id<'Dispute'>(0xdff))).toEqual(
        refusal('commission-payouts.dispute-not-found'),
      );
      expect(steps).toEqual(['count']);
    });

    it('shows nothing when it cannot be audited, or a source fails', async () => {
      auditFails = true;
      expect(await open()).toEqual(refusal('commission-payouts.unavailable'));
      auditFails = false;
      noted = err({ code: 'customers.customer-not-found' });
      expect(await open()).toEqual(refusal('commission-payouts.unavailable'));
      noted = ok(true);
      ordering.receipt = err({ code: 'access.denied' });
      expect(await open()).toEqual(refusal('access.denied'));
      ordering.receipt = new Error('ordering is down');
      expect(await open()).toEqual(refusal('commission-payouts.unavailable'));
    });
  });

  describe('the totals', () => {
    const totals = (input: Record<string, unknown> = {}) =>
      new ViewDisputeTotals(gate, deps).execute(admin, input);

    it("reads the period in the Market's days, 90 of them unless asked", async () => {
      work.groups = [
        {
          outcome: 'lost',
          inquiry: false,
          fundsReinstated: false,
          amount: money(500n, currency),
          count: 1,
        },
      ];
      expect(must(await totals())).toEqual({
        period: '90d',
        won: 0,
        lost: 1,
        winRateBps: 0,
        amountLost: [money(500n, currency)],
      });
      must(await totals({ period: 'all' }));
      expect(work.asked).toEqual(['2026-09-21T14:00:00Z', null]);
      expect(await totals({ period: '1d' })).toMatchObject(refusal('validation.failed'));
    });

    it("answers a zero in the Market's currency while nothing was lost", async () => {
      expect(must(await totals({ period: '30d' }))).toMatchObject({
        winRateBps: null,
        amountLost: [money(0n, currency)],
      });
    });

    it('adds up the open disputes, with a zero while there is none', async () => {
      const open = async () => must(await new ViewOpenDisputes(gate, deps).execute(admin));
      expect(await open()).toEqual({ count: 0, amounts: [money(0n, currency)] });
      work.openCases = [
        { count: 2, amount: money(500n, currency) },
        { count: 1, amount: money(70n, 'USD') },
      ];
      expect(await open()).toEqual({
        count: 3,
        amounts: [money(500n, currency), money(70n, 'USD')],
      });
    });
  });
});
