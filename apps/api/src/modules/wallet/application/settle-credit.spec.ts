import { err, money, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { unusedChangeTrail } from '../../../../test/support/change-trail-fakes';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { RecordingModuleOutbox } from '../../../../test/support/recording-module-outbox';
import { RecordingReview } from '../../../../test/support/system-request-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import {
  FakeCreditPeople,
  MemoryAdminCreditList,
} from '../../../../test/support/wallet-credit-list-fakes';
import {
  FakeCustomerDirectory,
  MemoryAdminCredits,
  MemoryCreditSettlements,
  MemoryMarketSetting,
  MemoryWallet,
} from '../../../../test/support/wallet-fakes';
import type { AccessDecision } from '../../../platform/authz';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { WALLET_EVENTS } from '../domain/events';
import { ConfigWalletPolicy } from '../infrastructure/config-wallet-policy';
import { viewCustomerWallet } from './admin-credit-flow';
import { startingLimitsReader } from './testing/starting-limits';
import type { WalletLimits } from './ports/wallet-policy';
import type { TakeBackCreditInput } from './take-back-flow';
import type { SettleCreditDependencies, SettleCreditInput } from './settle-credit-flow';
import { ApproveSettlement } from './use-cases/approve-settlement.use-case';
import { ExpireSettlements } from './use-cases/expire-settlements.use-case';
import { GrantCredit } from './use-cases/grant-credit.use-case';
import { IssueAdminCredit } from './use-cases/issue-admin-credit.use-case';
import { TakeBackCredit } from './use-cases/take-back-credit.use-case';
import { ViewTakeBack } from './use-cases/view-take-back.use-case';
import { LastSettledAt } from './use-cases/last-settled-at.use-case';
import { ListWaitingSettlements } from './use-cases/list-waiting-settlements.use-case';
import { PlaceHold } from './use-cases/place-hold.use-case';
import { RejectSettlement } from './use-cases/reject-settlement.use-case';
import { TakenBackCreditOf } from './use-cases/taken-back-credit-of.use-case';
import { SettledCreditOf } from './use-cases/settled-credit-of.use-case';
import { SettleCredit } from './use-cases/settle-credit.use-case';

// Settling a customer's credit before their account is deleted, in memory, on both Market fixtures.
// The table's guards, the lot ledger and the proof's single use have their database spec
// (wallet-admin-credit.db-spec.ts).

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-10-25T10:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const CUSTOMER = id<'Account'>(0xc1);
const FOREIGN = id<'Account'>(0xc2);
const ADMIN = id<'Account'>(0xa1);
const SECOND = id<'Account'>(0xa2);
const SETTLE = 'wallet.credit.settle';

describe.each([['AU'], ['ZZ']] as const)("settling a customer's credit in market %s", (code) => {
  const market = testMarketContext(code, 'default');
  const currency = markets.get(market.marketId).defaultCurrency;
  let clock: FixedClock;
  let customers: FakeCustomerDirectory;
  let allowed: boolean;
  let gate: ReturnType<typeof createUseCaseGate>;
  let wallet: MemoryWallet;
  let setting: MemoryMarketSetting;
  let settlements: MemoryCreditSettlements;
  let audit: AuditEntry[];
  let asked: string[];
  let subjects: (string | undefined)[];
  let outbox: RecordingModuleOutbox;
  let limits: Partial<WalletLimits>;
  let proven: boolean;
  let deps: SettleCreditDependencies;

  const admin = testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'admin',
      accountId: ADMIN,
      sessionId: id<'Session'>(0x61),
      sellerId: null,
    }),
    'wallet-settle-abcd',
  );
  const second = testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'admin',
      accountId: SECOND,
      sessionId: id<'Session'>(0x62),
      sellerId: null,
    }),
    'wallet-settle-second',
  );
  const system = testCallContext(market, 'system', 'wallet-settle-system');
  const switchTo = (status: 'off' | 'active' | 'paused' | 'frozen') => {
    setting.record = {
      status,
      reason: status === 'paused' || status === 'frozen' ? 'maintenance' : null,
      updatedAt: T0,
      updatedBy: ADMIN,
      version: 1,
    };
  };

  beforeEach(() => {
    clock = new FixedClock(T0);
    allowed = true;
    gate = createUseCaseGate(markets, {
      check: (): Promise<AccessDecision> =>
        Promise.resolve(
          allowed ? { allowed: true } : { allowed: false, denial: { code: 'access.denied' } },
        ),
    });
    wallet = new MemoryWallet();
    setting = new MemoryMarketSetting();
    switchTo('active');
    settlements = new MemoryCreditSettlements();
    audit = [];
    asked = [];
    subjects = [];
    outbox = new RecordingModuleOutbox(WALLET_EVENTS);
    // High on purpose: the cases about the caps set their own.
    limits = { adminIssueCapMinor: 1_000_000n, adminDailyCapMinor: 1_000_000n };
    proven = true;
    customers = new FakeCustomerDirectory();
    customers.add(CUSTOMER, market.marketId);
    customers.add(FOREIGN, code === 'AU' ? 'ZZ' : 'AU');
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      wallet,
      settings: setting,
      policy: new ConfigWalletPolicy(markets),
      limits: startingLimitsReader(new ConfigWalletPolicy(markets), () => limits),
      review: new RecordingReview(),
      audit: {
        record: (_context, entry) => {
          audit.push(entry);
          return Promise.resolve();
        },
      },
      ids: new SequenceIdGenerator(clock),
      clock,
      credits: new MemoryAdminCredits(),
      settlements,
      outbox,
      trail: unusedChangeTrail,
      identity: customers,
      people: new FakeCreditPeople(),
      stepUp: {
        consume: (context, actionKey, subject) => {
          asked.push(actionKey);
          subjects.push(subject);
          return Promise.resolve(
            proven
              ? ok({
                  sessionId: (context.actor as { sessionId: Id<'Session'> }).sessionId,
                  verifiedAt: clock.now(),
                })
              : err({ code: 'second-factor.required', actionKey }),
          );
        },
      },
    };
  });

  let seq = 0;
  const grant = async (source: 'promo' | 'refund', minor: bigint) => {
    const result = await new GrantCredit(gate, deps).execute(system, {
      customerAccountId: CUSTOMER,
      source,
      amount: money(minor, currency),
      reasonCode: 'goodwill',
      idempotencyKey: `grant-key-${(seq += 1)}`,
    });
    if (!result.ok) throw new Error(result.error.code);
  };
  const settle = (input: Partial<SettleCreditInput> = {}, context = admin) =>
    new SettleCredit(gate, deps).execute(context, {
      customerAccountId: CUSTOMER,
      promo: '0',
      refund: '0',
      currency,
      ticketRef: 'SUP-1042',
      customerAgreed: true,
      idempotencyKey: 'settle-key-0001',
      ...input,
    });
  /** What each kind of account got from the settlement. */
  const movedTo = () => {
    const out: Record<string, bigint> = {};
    for (const journal of wallet.journals.filter((j) => j.kind === 'settle')) {
      for (const leg of journal.postings) {
        const kind = wallet.accounts.get(leg.accountId)!.kind;
        out[kind] = (out[kind] ?? 0n) + leg.amountMinor;
      }
    }
    return out;
  };
  const balance = () => {
    const [record] = [...wallet.balances.values()];
    return { available: record!.availableMinor, held: record!.heldMinor };
  };
  const nothingSettled = () => {
    expect(settlements.requests).toHaveLength(0);
    expect(wallet.journals.some((j) => j.kind === 'settle')).toBe(false);
    expect(audit).toHaveLength(0);
  };

  it('gives up promotional credit, one journal a lot, and leaves nothing in the wallet', async () => {
    await grant('promo', 300n);
    await grant('promo', 200n);
    const result = await settle({ promo: '500' });
    expect(result).toMatchObject({
      ok: true,
      value: {
        customerAccountId: CUSTOMER,
        currency,
        promo: 500n,
        refund: 0n,
        refundOutcome: null,
        paymentReference: null,
        ticketRef: 'SUP-1042',
        status: 'settled',
        approvalReason: null,
        requestedBy: ADMIN,
        requestedAt: T0,
        expiresAt: null,
        decidedBy: null,
      },
    });
    if (!result.ok) return;
    expect(balance()).toEqual({ available: 0n, held: 0n });
    expect([...wallet.lots.values()].map((lot) => lot.remaining)).toEqual([0n, 0n]);
    expect(movedTo()).toEqual({ credit_liability: -500n, breakage_income: 500n });
    expect(wallet.journals.filter((j) => j.kind === 'settle')).toMatchObject([
      { settlementId: result.value.id, reasonCode: 'credit-given-up', actor: { kind: 'admin' } },
      { settlementId: result.value.id, reasonCode: 'credit-given-up', actor: { id: ADMIN } },
    ]);
    expect(await wallet.balanceMismatches(market, 10)).toEqual([]);
    expect(asked).toEqual([SETTLE]);
    expect(audit).toMatchObject([
      {
        action: 'wallet.customer-credit.settled',
        targetId: result.value.id,
        after: { customerAccountId: CUSTOMER, promo: money(500n, currency) },
      },
    ]);
  });

  it('records credit from refunds as paid back, with the reference and never in the audit row', async () => {
    await grant('promo', 300n);
    await grant('refund', 700n);
    const result = await settle({
      promo: '300',
      refund: '700',
      refundOutcome: 'paid-back',
      paymentReference: 're_3Nx9',
    });
    expect(result).toMatchObject({
      ok: true,
      value: { refund: 700n, refundOutcome: 'paid-back', paymentReference: 're_3Nx9' },
    });
    expect(movedTo()).toEqual({
      credit_liability: -1000n,
      breakage_income: 300n,
      refund_clearing: 700n,
    });
    expect(audit[0]).toMatchObject({ after: { refundOutcome: 'paid-back' } });
    const text = JSON.stringify(audit, (_k, v: unknown) => (typeof v === 'bigint' ? `${v}` : v));
    expect(text).not.toContain('re_3Nx9');
    expect(text).not.toContain('SUP-1042');
  });

  it('sends credit from refunds that the customer gave up to breakage income', async () => {
    await grant('refund', 700n);
    expect(await settle({ refund: '700', refundOutcome: 'given-up' })).toMatchObject({ ok: true });
    expect(movedTo()).toEqual({ credit_liability: -700n, breakage_income: 700n });
  });

  it('settles a lot that expired but was not swept yet', async () => {
    await grant('promo', 300n);
    clock.set(T0.add({ hours: 24 * 3000 }));
    expect(await settle({ promo: '300' })).toMatchObject({ ok: true });
    expect(balance().available).toBe(0n);
  });

  it('answers the same request again without settling twice, and refuses the key for another', async () => {
    await grant('promo', 300n);
    const first = await settle({ promo: '300' });
    expect(await settle({ promo: '300' })).toEqual(first);
    expect(await settle({ promo: '300', ticketRef: 'SUP-2' })).toEqual({
      ok: false,
      error: { code: 'idempotency.key-reused' },
    });
    expect(settlements.requests).toHaveLength(1);
    expect(asked).toEqual([SETTLE]);
  });

  it('settles nothing when the wallet holds other amounts than the admin saw, or holds none', async () => {
    const changed = { ok: false, error: { code: 'wallet.balance-changed' } };
    expect(await settle({ promo: '300' })).toEqual(changed);
    await grant('promo', 300n);
    await grant('refund', 100n);
    expect(await settle({ promo: '300' })).toEqual(changed);
    expect(await settle({ promo: '400' })).toEqual(changed);
    expect(await settle({ promo: '299', refund: '101', refundOutcome: 'given-up' })).toEqual(
      changed,
    );
    expect(asked).toEqual([]);
    nothingSettled();
  });

  it('refuses while credit is set aside for an order', async () => {
    await grant('promo', 300n);
    const held = await new PlaceHold(gate, deps).execute(system, {
      customerAccountId: CUSTOMER,
      orderId: id<'Order'>(0x0d),
      amount: money(100n, currency),
      expiresAt: T0.add({ hours: 1 }),
      idempotencyKey: 'hold-key-0001',
    });
    expect(held.ok).toBe(true);
    expect(await settle({ promo: '200' })).toEqual({
      ok: false,
      error: { code: 'wallet.credit-held' },
    });
    nothingSettled();
  });

  it('works while the wallet is paused or frozen, and not while it is off', async () => {
    await grant('promo', 300n);
    switchTo('off');
    expect(await settle({ promo: '300' })).toEqual({
      ok: false,
      error: { code: 'wallet.disabled' },
    });
    switchTo('frozen');
    expect(await settle({ promo: '300' })).toMatchObject({ ok: true });
    switchTo('active');
    await grant('promo', 50n);
    switchTo('paused');
    expect(await settle({ promo: '50', idempotencyKey: 'settle-key-0002' })).toMatchObject({
      ok: true,
    });
  });

  it('needs the permission, an admin of its own session, a customer of the Market and a fresh code', async () => {
    await grant('promo', 300n);
    const denied = { ok: false, error: { code: 'access.denied' } };
    allowed = false;
    expect(await settle({ promo: '300' })).toMatchObject(denied);
    allowed = true;
    const actingAs = {
      ...admin,
      actor: { ...admin.actor, actingAs: { adminAccountId: ADMIN } },
    } as unknown as CallContext;
    expect(await settle({ promo: '300' }, actingAs)).toEqual(denied);
    expect(await settle({ promo: '300', customerAccountId: FOREIGN })).toEqual({
      ok: false,
      error: { code: 'wallet.customer-not-found' },
    });
    proven = false;
    expect(await settle({ promo: '300' })).toEqual({
      ok: false,
      error: {
        code: 'second-factor.required',
        actionKey: SETTLE,
        subject: expect.stringMatching(new RegExp(`^${CUSTOMER}:[0-9a-f]{64}$`)) as unknown,
      },
    });
    nothingSettled();
  });

  it.each<[string, Partial<SettleCreditInput>, string]>([
    ['no agreement', { promo: '300', customerAgreed: false }, 'customerAgreed'],
    ['agreement as text', { promo: '300', customerAgreed: 'true' }, 'customerAgreed'],
    ['nothing to settle', {}, 'promo'],
    ['a signed amount', { promo: '-300' }, 'promo'],
    ['another currency', { promo: '300', currency: 'EUR' }, 'currency'],
    ['no ticket', { promo: '300', ticketRef: '' }, 'ticketRef'],
    ['an email as the ticket', { promo: '300', ticketRef: 'a@b.example' }, 'ticketRef'],
    ['a client key of the system', { promo: '300', idempotencyKey: 'sys:key-1' }, 'idempotencyKey'],
    ['no outcome for refund credit', { refund: '5' }, 'refundOutcome'],
    [
      'an outcome without refund credit',
      { promo: '5', refundOutcome: 'given-up' },
      'refundOutcome',
    ],
    [
      'paid back without a reference',
      { refund: '5', refundOutcome: 'paid-back' },
      'paymentReference',
    ],
    [
      'a bank account as the reference',
      { refund: '5', refundOutcome: 'paid-back', paymentReference: 'BSB064-000/12345678' },
      'paymentReference',
    ],
    [
      'a reference for credit given up',
      { refund: '5', refundOutcome: 'given-up', paymentReference: 're_1' },
      'paymentReference',
    ],
  ])('refuses %s', async (_name, input, path) => {
    await grant('promo', 300n);
    expect(await settle(input)).toMatchObject({
      ok: false,
      error: { code: 'validation.failed', fields: [{ path }] },
    });
    expect(asked).toEqual([]);
    nothingSettled();
  });

  it('shows the admin the two parts of the balance', async () => {
    await grant('promo', 300n);
    await grant('refund', 700n);
    expect(await viewCustomerWallet(deps, admin, { customerAccountId: CUSTOMER })).toMatchObject({
      ok: true,
      value: { available: 1000n, availablePromo: 300n, availableRefund: 700n },
    });
  });

  describe('above the caps of an admin', () => {
    const LATER = { idempotencyKey: 'settle-key-0002' };
    const approve = (settlementId: string, context = second) =>
      new ApproveSettlement(gate, deps).execute(context, { settlementId });
    const reject = (settlementId: string, reasonCode: unknown = 'no-agreement', context = second) =>
      new RejectSettlement(gate, deps).execute(context, { settlementId, reasonCode });
    const inQuestion = new MemoryAdminCreditList(() => []);
    const waiting = (context = second) =>
      new ListWaitingSettlements(gate, {
        ...deps,
        credits: inQuestion,
        probes: {
          'wallet.credit.approve': { execute: () => Promise.resolve({ ok: allowed }) },
        },
      }).execute(context, {});
    /** A refund of 101, one above the per-issue cap, that waits. */
    const pending = async () => {
      limits = { adminIssueCapMinor: 100n, adminDailyCapMinor: 1000n, adminRequestExpiryDays: 7 };
      await grant('refund', 101n);
      const filed = await settle({
        refund: '101',
        refundOutcome: 'paid-back',
        paymentReference: 'Re_Abc1',
      });
      if (!filed.ok) throw new Error(filed.error.code);
      return filed.value;
    };

    it('settles at once exactly at the caps, and files the first minor unit above', async () => {
      limits = { adminIssueCapMinor: 100n, adminDailyCapMinor: 350n };
      await grant('refund', 100n);
      // Promotional credit has no per-issue cap here: it is only given up.
      await grant('promo', 200n);
      expect(
        await settle({ promo: '200', refund: '100', refundOutcome: 'given-up' }),
      ).toMatchObject({ ok: true, value: { status: 'settled' } });
      await grant('promo', 51n);
      expect(await settle({ promo: '51', ...LATER })).toMatchObject({
        ok: true,
        value: { status: 'pending', approvalReason: 'daily-cap' },
      });
      expect(balance().available).toBe(51n);
      // Another admin has a day of their own.
      expect(await settle({ promo: '51', idempotencyKey: 'settle-key-0003' }, second)).toEqual({
        ok: false,
        error: { code: 'wallet.settlement-pending' },
      });
    });

    it('moves nothing until a second admin approves, then empties the wallet and publishes it', async () => {
      const filed = await pending();
      expect(filed).toMatchObject({ status: 'pending', approvalReason: 'issue-cap' });
      expect(filed.expiresAt).not.toBeNull();
      expect(balance().available).toBe(101n);
      expect(settlements.settled).toHaveLength(0);
      expect(outbox.events).toHaveLength(0);
      expect(audit).toMatchObject([
        { action: 'wallet.credit-settlement.requested', after: { approvalReason: 'issue-cap' } },
      ]);

      expect(await approve(filed.id, admin)).toEqual({
        ok: false,
        error: { code: 'wallet.approver-is-requester' },
      });
      expect(await reject(filed.id, 'duplicate', admin)).toMatchObject({
        error: { code: 'wallet.approver-is-requester' },
      });
      subjects = [];
      expect(await approve(filed.id)).toMatchObject({
        ok: true,
        value: { status: 'approved', requestedBy: ADMIN, decidedBy: SECOND, decidedAt: T0 },
      });
      expect(subjects).toEqual([`approve:${filed.id}`]);
      expect(balance()).toEqual({ available: 0n, held: 0n });
      expect(movedTo()).toEqual({ credit_liability: -101n, refund_clearing: 101n });
      expect(audit[1]).toMatchObject({
        action: 'wallet.credit-settlement.approved',
        after: { requestedBy: ADMIN },
      });
      expect(outbox.events.map((event) => event.type)).toEqual(['wallet.credit-settled.v1']);
      expect(await approve(filed.id)).toEqual({
        ok: false,
        error: { code: 'wallet.settlement-decided' },
      });
    });

    it('approves nothing for a disabled customer, who would get no email; rejecting still works', async () => {
      const filed = await pending();
      customers.add(CUSTOMER, market.marketId, 'customer', 'disabled');
      subjects = [];
      expect(await approve(filed.id)).toEqual({
        ok: false,
        error: { code: 'wallet.customer-not-found' },
      });
      expect(subjects).toEqual([]);
      expect(balance().available).toBe(101n);
      expect(outbox.events).toHaveLength(0);
      expect(await reject(filed.id)).toMatchObject({ ok: true, value: { status: 'rejected' } });
    });

    it('checks everything again when it is approved: new credit, a hold, the switch, the code', async () => {
      const filed = await pending();
      proven = false;
      expect(await approve(filed.id)).toEqual({
        ok: false,
        error: {
          code: 'second-factor.required',
          actionKey: SETTLE,
          subject: `approve:${filed.id}`,
        },
      });
      proven = true;
      await grant('promo', 1n);
      expect(await approve(filed.id)).toEqual({
        ok: false,
        error: { code: 'wallet.balance-changed' },
      });
      switchTo('off');
      expect(await approve(filed.id)).toMatchObject({ error: { code: 'wallet.disabled' } });
      expect(settlements.settled).toHaveLength(0);
      expect(settlements.requests[0]!.status).toBe('pending');
    });

    it('leaves the credit when it is rejected, and lets the payment and the wallet be used again', async () => {
      const filed = await pending();
      expect(await reject(filed.id, 'because')).toMatchObject({
        error: { code: 'validation.failed', fields: [{ path: 'reasonCode' }] },
      });
      subjects = [];
      expect(await reject(filed.id, 'wrong-details')).toMatchObject({
        ok: true,
        value: { status: 'rejected', decisionReason: 'wrong-details', decidedBy: SECOND },
      });
      expect(subjects).toEqual([`reject:${filed.id}`]);
      expect(balance().available).toBe(101n);
      expect(outbox.events).toHaveLength(0);
      expect(
        await settle({
          refund: '101',
          refundOutcome: 'paid-back',
          paymentReference: 're_abc1',
          ...LATER,
        }),
      ).toMatchObject({ ok: true, value: { status: 'pending' } });
    });

    it('takes a payment once, in any case and punctuation, and answers the same request again', async () => {
      const filed = await pending();
      expect(
        await settle({ refund: '101', refundOutcome: 'paid-back', paymentReference: 'Re_Abc1' }),
      ).toEqual({ ok: true, value: filed });
      expect(await approve(filed.id)).toMatchObject({ ok: true });
      await grant('refund', 5n);
      expect(
        await settle({
          refund: '5',
          refundOutcome: 'paid-back',
          paymentReference: 're-ABC1.',
          ...LATER,
        }),
      ).toEqual({ ok: false, error: { code: 'wallet.payment-reference-used' } });
    });

    it('expires when nobody decides, and then nobody can', async () => {
      const filed = await pending();
      const sweep = () => new ExpireSettlements(gate, deps).execute(system, {});
      expect(await sweep()).toEqual({ ok: true, value: { expired: 0, failed: [] } });
      clock.set(filed.expiresAt!);
      expect(await approve(filed.id)).toEqual({
        ok: false,
        error: { code: 'wallet.settlement-expired' },
      });
      expect(await waiting()).toMatchObject({ ok: true, value: { entries: [] } });
      expect(await sweep()).toEqual({ ok: true, value: { expired: 1, failed: [] } });
      expect(settlements.requests[0]).toMatchObject({ status: 'expired', decidedBy: null });
      expect(audit[1]).toMatchObject({ action: 'wallet.credit-settlement.expired' });
      expect(await new ExpireSettlements(gate, deps).execute(admin, {})).toMatchObject({
        ok: false,
      });
    });

    it('shows what waits, and who may decide', async () => {
      const filed = await pending();
      expect(await waiting()).toMatchObject({
        ok: true,
        value: { entries: [{ id: filed.id, own: false, canDecide: true }], more: false },
      });
      expect(await waiting(admin)).toMatchObject({
        value: { entries: [{ own: true, canDecide: false }] },
      });
      expect(await approve(id(0xdead))).toEqual({
        ok: false,
        error: { code: 'wallet.settlement-not-found' },
      });
    });
  });

  describe('taking back a wrong credit that an admin gave', () => {
    /** Caps of 100 a credit and 1,000 a day; the credits themselves are given under high ones. */
    const CAPS = { adminIssueCapMinor: 100n, adminDailyCapMinor: 1000n, adminRequestExpiryDays: 7 };
    const give = async (minor: bigint) => {
      const caps = limits;
      limits = { adminIssueCapMinor: 1_000_000n, adminDailyCapMinor: 1_000_000n };
      const given = await new IssueAdminCredit(gate, deps).execute(admin, {
        customerAccountId: CUSTOMER,
        amount: money(minor, currency),
        reasonCode: 'goodwill',
        idempotencyKey: `issue-key-${(seq += 1)}`,
      });
      limits = caps;
      if (!given.ok) throw new Error(given.error.code);
      audit = [];
      outbox.events.length = 0;
      subjects = [];
      return given.value.id;
    };
    const takeBack = (
      credit: string,
      amount: bigint,
      more: Partial<TakeBackCreditInput> = {},
      context = admin,
    ) =>
      new TakeBackCredit(gate, deps).execute(context, {
        creditRequestId: credit,
        amount: amount.toString(),
        currency,
        reasonCode: 'wrong-amount',
        idempotencyKey: `take-back-${(seq += 1)}`,
        ...more,
      } as TakeBackCreditInput);
    const view = (credit: string, context = admin) =>
      new ViewTakeBack(gate, deps).execute(context, { creditRequestId: credit });
    const approveIt = (settlementId: string, kind?: string, context = second) =>
      new ApproveSettlement(gate, deps).execute(context, { settlementId, kind });
    const rejectIt = (settlementId: string, reasonCode: string) =>
      new RejectSettlement(gate, deps).execute(second, { settlementId, reasonCode });
    const clawbacks = () => wallet.journals.filter((journal) => journal.kind === 'clawback');

    beforeEach(() => {
      limits = { ...CAPS };
    });

    it('takes a part with a journal of its own; the credit stays as it was given', async () => {
      const credit = await give(100n);
      const before = await deps.credits.find(market, credit);
      const done = await takeBack(credit, 40n, { ticketRef: 'SUP-1042' });
      expect(done).toMatchObject({
        ok: true,
        value: {
          kind: 'take-back',
          status: 'settled',
          creditRequestId: credit,
          customerAccountId: CUSTOMER,
          promo: 40n,
          refund: 0n,
          takeBackReason: 'wrong-amount',
          ticketRef: 'SUP-1042',
        },
      });
      if (!done.ok) return;
      expect(balance().available).toBe(60n);
      expect(await deps.credits.find(market, credit)).toEqual(before);
      expect(clawbacks()).toMatchObject([
        // What the customer's own history can show says nothing of the reason.
        { idempotencyKey: `sys:take-back:${done.value.id}`, reasonCode: 'credit-taken-back' },
      ]);
      expect(clawbacks()[0]!.postings.map((leg) => leg.amountMinor)).toEqual([-40n, 40n]);
      expect(subjects).toEqual([expect.stringMatching(new RegExp(`^take-back:${credit}:`))]);
      expect(audit).toMatchObject([
        {
          action: 'wallet.admin-credit.taken-back',
          targetId: credit,
          after: { takeBackId: done.value.id, reasonCode: 'wrong-amount' },
        },
      ]);
      expect(Object.values(audit[0]!.after ?? {})).not.toContain('SUP-1042');
      expect(outbox.events).toMatchObject([
        { type: 'wallet.credit-taken-back.v1', payload: { takeBackId: done.value.id } },
        { type: 'wallet.admin-credit-taken-back.v1', payload: { creditId: credit } },
      ]);
      expect(await view(credit)).toEqual({
        ok: true,
        value: {
          creditRequestId: credit,
          grantJournalId: null,
          currency,
          amount: 100n,
          takenBack: 40n,
          left: 60n,
          alone: 60n,
          requestWaits: false,
        },
      });
    });

    it('takes only what is left of this credit: not another, not held, not past its last day', async () => {
      const credit = await give(50n);
      await grant('promo', 500n);
      expect(await takeBack(credit, 51n)).toEqual({
        ok: false,
        error: { code: 'wallet.balance-changed' },
      });
      const held = await new PlaceHold(gate, deps).execute(system, {
        customerAccountId: CUSTOMER,
        orderId: id<'Order'>(0x0d),
        amount: money(30n, currency),
        expiresAt: T0.add({ hours: 1 }),
        idempotencyKey: 'hold-key-0001',
      });
      expect(held.ok).toBe(true);
      const left = await view(credit);
      if (!left.ok) throw new Error(left.error.code);
      // The hold took from the credit that ends first, which is this one.
      expect(left.value.left).toBe(20n);
      expect(await takeBack(credit, 21n)).toMatchObject({
        error: { code: 'wallet.balance-changed' },
      });
      clock.set(T0.add({ hours: 24 * 400 }));
      expect(await view(credit)).toMatchObject({ value: { left: 0n } });
      expect(await takeBack(credit, 1n)).toMatchObject({
        error: { code: 'wallet.balance-changed' },
      });
      expect(clawbacks()).toHaveLength(0);
    });

    it('asks a second admin above the cap, also when a credit is taken in small parts', async () => {
      const credit = await give(200n);
      expect(await takeBack(credit, 60n)).toMatchObject({ value: { status: 'settled' } });
      // 60 + 41 is over 100, whoever asks.
      expect(await view(credit, second)).toMatchObject({ value: { alone: 40n } });
      const filed = await takeBack(credit, 41n, {}, second);
      expect(filed).toMatchObject({
        ok: true,
        value: { status: 'pending', approvalReason: 'issue-cap' },
      });
      if (!filed.ok) return;
      expect(balance().available).toBe(140n);
      expect(audit[1]).toMatchObject({
        action: 'wallet.credit-settlement.requested',
        after: { kind: 'take-back', creditRequestId: credit, takeBackReason: 'wrong-amount' },
      });
      // Nothing else is asked for while it waits, and a settlement neither.
      expect(await takeBack(credit, 1n)).toMatchObject({
        error: { code: 'wallet.settlement-pending' },
      });
      expect(await settle({ promo: '140' })).toMatchObject({
        error: { code: 'wallet.settlement-pending' },
      });
      expect(await view(credit)).toMatchObject({ value: { requestWaits: true } });
      // The second admin sees the credit as it stands now.
      const inQuestion = new MemoryAdminCreditList(() => [
        ...(deps.credits as MemoryAdminCredits).rows.values(),
      ]);
      inQuestion.standings.set(credit, { left: 140n, takenBack: 60n, requestWaits: true });
      expect(
        await new ListWaitingSettlements(gate, {
          ...deps,
          credits: inQuestion,
          probes: { 'wallet.credit.approve': { execute: () => Promise.resolve({ ok: true }) } },
        }).execute(admin, {}),
      ).toMatchObject({
        value: {
          entries: [
            {
              id: filed.value.id,
              canDecide: true,
              credit: { given: 200n, takenBack: 60n, left: 140n },
            },
          ],
        },
      });

      expect(await approveIt(filed.value.id, 'take-back', second)).toMatchObject({
        error: { code: 'wallet.approver-is-requester' },
      });
      expect(await approveIt(filed.value.id, 'take-back', admin)).toMatchObject({
        ok: true,
        value: { status: 'approved', decidedBy: ADMIN },
      });
      expect(balance().available).toBe(99n);
      expect(settlements.settled).toHaveLength(0);
      expect(audit[2]).toMatchObject({
        action: 'wallet.credit-settlement.approved',
        after: { kind: 'take-back', creditRequestId: credit },
      });
      expect(outbox.events.map((event) => event.type)).toEqual([
        'wallet.credit-taken-back.v1',
        'wallet.admin-credit-taken-back.v1',
        'wallet.credit-taken-back.v1',
        'wallet.admin-credit-taken-back.v1',
      ]);
      // What a second admin approved counts too: nothing more of this credit goes by one admin.
      expect(await view(credit)).toMatchObject({ value: { takenBack: 101n, alone: 0n } });
      expect(await takeBack(credit, 1n)).toMatchObject({
        value: { status: 'pending', approvalReason: 'issue-cap' },
      });
    });

    it("counts the admin's day together with what they settled", async () => {
      limits = { ...CAPS, adminDailyCapMinor: 150n };
      await grant('promo', 80n);
      expect(await settle({ promo: '80' })).toMatchObject({ value: { status: 'settled' } });
      const credit = await give(100n);
      expect(await view(credit)).toMatchObject({ value: { alone: 70n } });
      expect(await takeBack(credit, 71n)).toMatchObject({
        value: { status: 'pending', approvalReason: 'daily-cap' },
      });
    });

    it('is approved only as what it is: a panel that names no kind shows a settlement', async () => {
      const credit = await give(200n);
      const filed = await takeBack(credit, 200n);
      if (!filed.ok) throw new Error(filed.error.code);
      subjects = [];
      for (const kind of [undefined, 'settle', 'other']) {
        expect(await approveIt(filed.value.id, kind)).toEqual({
          ok: false,
          error: { code: 'validation.failed', fields: [{ path: 'kind', code: 'value' }] },
        });
      }
      expect(await rejectIt(filed.value.id, 'no-agreement')).toMatchObject({
        error: { code: 'validation.failed', fields: [{ path: 'reasonCode' }] },
      });
      expect(subjects).toEqual([]);
      expect(await rejectIt(filed.value.id, 'policy')).toMatchObject({
        ok: true,
        value: { status: 'rejected' },
      });
      expect(balance().available).toBe(200n);
      expect(audit[1]).toMatchObject({ after: { kind: 'take-back' } });
      expect(outbox.events).toHaveLength(0);
    });

    it('checks what is left again when it is approved', async () => {
      const credit = await give(200n);
      const filed = await takeBack(credit, 200n);
      if (!filed.ok) throw new Error(filed.error.code);
      await new PlaceHold(gate, deps).execute(system, {
        customerAccountId: CUSTOMER,
        orderId: id<'Order'>(0x0e),
        amount: money(1n, currency),
        expiresAt: T0.add({ hours: 1 }),
        idempotencyKey: 'hold-key-0002',
      });
      subjects = [];
      expect(await approveIt(filed.value.id, 'take-back')).toEqual({
        ok: false,
        error: { code: 'wallet.balance-changed' },
      });
      switchTo('off');
      expect(await approveIt(filed.value.id, 'take-back')).toMatchObject({
        error: { code: 'wallet.disabled' },
      });
      expect(subjects).toEqual([]);
      expect(settlements.requests[0]!.status).toBe('pending');
    });

    it('takes nothing when the credit ended while the request waited, and keeps the code', async () => {
      const credit = await give(200n);
      const filed = await takeBack(credit, 200n);
      if (!filed.ok || filed.value.expiresAt === null) throw new Error('not filed');
      // The last moment to decide; the credit ended just before it.
      clock.set(filed.value.expiresAt.subtract({ seconds: 1 }));
      const [lot] = [...wallet.lots.values()];
      wallet.lots.set(lot!.id, {
        ...lot!,
        expiresAt: filed.value.expiresAt.subtract({ seconds: 2 }),
      });
      subjects = [];
      expect(await approveIt(filed.value.id, 'take-back')).toEqual({
        ok: false,
        error: { code: 'wallet.balance-changed' },
      });
      expect(subjects).toEqual([]);
      expect(clawbacks()).toHaveLength(0);
    });

    it('answers the same request again, also once nothing is left, and refuses another with its key', async () => {
      const credit = await give(100n);
      const more = { idempotencyKey: 'take-back-same' };
      const first = await takeBack(credit, 100n, more);
      expect(first.ok).toBe(true);
      switchTo('off');
      expect(await takeBack(credit, 100n, more)).toEqual(first);
      switchTo('active');
      expect(await takeBack(credit, 99n, more)).toEqual({
        ok: false,
        error: { code: 'idempotency.key-reused' },
      });
      expect(await takeBack(credit, 100n, more, second)).toMatchObject({
        error: { code: 'idempotency.key-reused' },
      });
      expect(clawbacks()).toHaveLength(1);
      expect(outbox.events).toHaveLength(2);
    });

    it('works for a disabled customer and while the wallet is paused or frozen, never while it is off', async () => {
      const credit = await give(100n);
      customers.add(CUSTOMER, market.marketId, 'customer', 'disabled');
      switchTo('paused');
      expect(await takeBack(credit, 10n)).toMatchObject({ ok: true });
      switchTo('frozen');
      expect(await takeBack(credit, 10n)).toMatchObject({ ok: true });
      switchTo('off');
      expect(await takeBack(credit, 10n)).toMatchObject({ error: { code: 'wallet.disabled' } });
      expect(await view(credit)).toMatchObject({ error: { code: 'wallet.disabled' } });
      switchTo('active');
      expect(await settle({ promo: '80' })).toMatchObject({
        error: { code: 'wallet.customer-not-found' },
      });
    });

    it('refuses without the code, naming what it must be given for, and writes nothing', async () => {
      const credit = await give(100n);
      proven = false;
      const refused = await takeBack(credit, 10n);
      expect(refused).toMatchObject({
        ok: false,
        error: { code: 'second-factor.required', actionKey: SETTLE },
      });
      expect(!refused.ok && 'subject' in refused.error && refused.error.subject).toMatch(
        new RegExp(`^take-back:${credit}:[0-9a-f]{64}$`),
      );
      expect(balance().available).toBe(100n);
      expect(settlements.requests).toHaveLength(0);
      expect(audit).toHaveLength(0);
    });

    it('refuses a credit that was not given, bad fields, no permission and an acting-as session', async () => {
      const credit = await give(100n);
      expect(await takeBack(id(0xbeef), 1n)).toEqual({
        ok: false,
        error: { code: 'wallet.credit-request-not-found' },
      });
      const waits = await new IssueAdminCredit(gate, deps).execute(admin, {
        customerAccountId: CUSTOMER,
        amount: money(101n, currency),
        reasonCode: 'goodwill',
        idempotencyKey: 'issue-that-waits',
      });
      if (!waits.ok) throw new Error(waits.error.code);
      expect(waits.value.status).toBe('pending');
      expect(await takeBack(waits.value.id, 1n)).toMatchObject({
        error: { code: 'wallet.credit-request-not-found' },
      });
      expect(await view(waits.value.id)).toMatchObject({
        error: { code: 'wallet.credit-request-not-found' },
      });
      expect(
        await takeBack('x', 0n, {
          currency: 'XXX',
          reasonCode: 'because',
          ticketRef: 'a b',
          idempotencyKey: 'sys:x',
        }),
      ).toMatchObject({
        error: {
          code: 'validation.failed',
          fields: [
            'requestId',
            'amount',
            'currency',
            'reasonCode',
            'ticketRef',
            'idempotencyKey',
          ].map((path) => ({ path })),
        },
      });
      expect(await takeBack(credit, 1n, {}, system)).toMatchObject({
        error: { code: 'access.denied' },
      });
      const actingAs = {
        ...admin,
        actor: { ...admin.actor, actingAs: { adminAccountId: ADMIN } },
      } as unknown as CallContext;
      expect(await takeBack(credit, 1n, {}, actingAs)).toMatchObject({
        error: { code: 'access.denied' },
      });
      allowed = false;
      expect(await takeBack(credit, 1n)).toMatchObject({ error: { code: 'access.denied' } });
      expect(balance().available).toBe(100n);
    });
  });

  describe('taking back credit that a promotion gave', () => {
    /** Cashback or an invite reward, as promotions grants it; answers the journal of the grant. */
    const give = async (minor: bigint, reasonCode = 'promotion') => {
      const given = await new GrantCredit(gate, deps).execute(system, {
        customerAccountId: CUSTOMER,
        source: 'promo',
        amount: money(minor, currency),
        reasonCode,
        idempotencyKey: `promotion-key-${(seq += 1)}`,
      });
      if (!given.ok) throw new Error(given.error.code);
      return given.value.journalId as string;
    };
    const takeBack = (grantJournalId: string, amount: bigint, more: object = {}, context = admin) =>
      new TakeBackCredit(gate, deps).execute(context, {
        grantJournalId,
        amount: amount.toString(),
        currency,
        reasonCode: 'misuse',
        idempotencyKey: `take-back-${(seq += 1)}`,
        ...more,
      });
    const view = (grantJournalId: string) =>
      new ViewTakeBack(gate, deps).execute(admin, { grantJournalId });
    const takenBack = (takeBackId: Id<'WalletCreditSettlement'>) =>
      new TakenBackCreditOf(gate, deps).execute(system, { takeBackId });

    beforeEach(() => {
      limits = { adminIssueCapMinor: 100n, adminDailyCapMinor: 1000n, adminRequestExpiryDays: 7 };
    });

    it('takes a part with a reversing journal, and says so to promotions and the customer', async () => {
      const cashback = await give(100n);
      const other = await give(30n);
      const done = await takeBack(cashback, 40n);
      expect(done).toMatchObject({
        ok: true,
        value: {
          kind: 'take-back',
          status: 'settled',
          creditRequestId: null,
          grantJournalId: cashback,
          customerAccountId: CUSTOMER,
          takeBackReason: 'misuse',
        },
      });
      if (!done.ok) return;
      expect(balance().available).toBe(90n);
      const clawback = wallet.journals.at(-1)!;
      expect(clawback).toMatchObject({ kind: 'clawback', reasonCode: 'credit-taken-back' });
      expect(clawback.postings.map((leg) => leg.amountMinor)).toEqual([-40n, 40n]);
      expect(audit).toMatchObject([
        {
          action: 'wallet.promotion-credit.taken-back',
          targetId: cashback,
          after: { takeBackId: done.value.id, reasonCode: 'misuse' },
        },
      ]);
      // Not the event of an admin's credit: reporting subtracts that one from what admins gave.
      expect(outbox.events).toMatchObject([
        { type: 'wallet.credit-taken-back.v1', payload: { takeBackId: done.value.id } },
      ]);
      expect(subjects).toEqual([
        expect.stringMatching(new RegExp(`^take-back-promotion:${cashback}:[0-9a-f]{64}$`)),
      ]);
      expect(await view(cashback)).toMatchObject({
        value: { creditRequestId: null, grantJournalId: cashback, takenBack: 40n, left: 60n },
      });
      expect(await view(other)).toMatchObject({ value: { takenBack: 0n, left: 30n } });
      expect(await takenBack(done.value.id)).toEqual({
        ok: true,
        value: {
          customerAccountId: CUSTOMER,
          amount: money(40n, currency),
          available: money(90n, currency),
          grantJournalId: cashback,
          journalId: clawback.id,
        },
      });
    });

    it('is for the reasons that fit, and for credit of a promotion only', async () => {
      const cashback = await give(50n);
      for (const reasonCode of ['wrong-customer', 'wrong-amount']) {
        expect(await takeBack(cashback, 1n, { reasonCode })).toMatchObject({
          error: { fields: [{ path: 'reasonCode' }] },
        });
      }
      expect(await takeBack('x', 1n)).toMatchObject({ error: { fields: [{ path: 'grantId' }] } });
      const notFound = { ok: false, error: { code: 'wallet.credit-request-not-found' } };
      // Credit for points, and credit that an admin gave (its journal is no promotion's grant).
      const points = await give(50n, 'points-reward');
      const byAdmin = await new IssueAdminCredit(gate, deps).execute(admin, {
        customerAccountId: CUSTOMER,
        amount: money(20n, currency),
        reasonCode: 'promotion',
        idempotencyKey: 'issue-as-promotion',
      });
      if (!byAdmin.ok || byAdmin.value.journalId === null) throw new Error('not given');
      for (const grant of [points, byAdmin.value.journalId, id(0xbeef)]) {
        expect(await takeBack(grant, 1n)).toEqual(notFound);
        expect(await view(grant)).toEqual(notFound);
      }
      expect(settlements.requests).toHaveLength(0);
    });

    it('asks a second admin past the cap of one credit, who carries it out', async () => {
      const cashback = await give(150n);
      expect(await takeBack(cashback, 100n)).toMatchObject({ value: { status: 'settled' } });
      const filed = await takeBack(cashback, 1n);
      expect(filed).toMatchObject({ value: { status: 'pending', approvalReason: 'issue-cap' } });
      if (!filed.ok) return;
      expect(await takenBack(filed.value.id)).toEqual({ ok: true, value: null });
      expect(audit.at(-1)).toMatchObject({
        action: 'wallet.credit-settlement.requested',
        after: { grantJournalId: cashback, takeBackReason: 'misuse' },
      });
      const inQuestion = new MemoryAdminCreditList(() => []);
      inQuestion.grantStandings.set(cashback, { given: 150n, takenBack: 100n, left: 50n });
      const queue = new ListWaitingSettlements(gate, {
        ...deps,
        credits: inQuestion,
        probes: { 'wallet.credit.approve': { execute: () => Promise.resolve({ ok: true }) } },
      });
      expect(await queue.execute(second, {})).toMatchObject({
        value: { entries: [{ credit: { given: 150n, takenBack: 100n, left: 50n } }] },
      });
      outbox.events.length = 0;
      const approve = (context: CallContext) =>
        new ApproveSettlement(gate, deps).execute(context, {
          settlementId: filed.value.id,
          kind: 'take-back',
        });
      expect(await approve(admin)).toMatchObject({
        error: { code: 'wallet.approver-is-requester' },
      });
      expect(await approve(second)).toMatchObject({ value: { status: 'approved' } });
      expect(balance().available).toBe(49n);
      expect(outbox.events).toMatchObject([
        { type: 'wallet.credit-taken-back.v1', payload: { takeBackId: filed.value.id } },
      ]);
    });

    it('answers a take-back to the system only', async () => {
      const done = await takeBack(await give(5n), 5n);
      if (!done.ok) throw new Error(done.error.code);
      expect(
        await new TakenBackCreditOf(gate, deps).execute(admin, { takeBackId: done.value.id }),
      ).toMatchObject({ ok: false });
      expect(await takenBack(id(0xdead))).toEqual({ ok: true, value: null });
    });
  });

  it('tells the system what was settled and when, never the payment', async () => {
    const last = () => new LastSettledAt(gate, { ...deps }).execute(system, { customer: CUSTOMER });
    expect(await last()).toEqual({ ok: true, value: null });
    await grant('refund', 700n);
    const done = await settle({
      refund: '700',
      refundOutcome: 'paid-back',
      paymentReference: 're_3Nx9',
    });
    if (!done.ok) throw new Error(done.error.code);
    expect(outbox.events).toMatchObject([
      { type: 'wallet.credit-settled.v1', payload: { settlementId: done.value.id } },
    ]);
    expect(await last()).toEqual({ ok: true, value: T0 });
    const read = new SettledCreditOf(gate, deps);
    expect(await read.execute(system, { settlementId: done.value.id })).toEqual({
      ok: true,
      value: {
        customerAccountId: CUSTOMER,
        promo: null,
        refund: money(700n, currency),
        refundOutcome: 'paid-back',
      },
    });
    expect(await read.execute(system, { settlementId: id(0xdead) })).toEqual({
      ok: true,
      value: null,
    });
    expect(await read.execute(admin, { settlementId: done.value.id })).toMatchObject({ ok: false });
  });
});
