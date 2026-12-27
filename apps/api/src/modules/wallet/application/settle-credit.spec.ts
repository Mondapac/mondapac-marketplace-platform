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
import { FakeCreditPeople } from '../../../../test/support/wallet-credit-list-fakes';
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
import type { SettleCreditDependencies, SettleCreditInput } from './settle-credit-flow';
import { GrantCredit } from './use-cases/grant-credit.use-case';
import { PlaceHold } from './use-cases/place-hold.use-case';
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
const SETTLE = 'wallet.credit.settle';

describe.each([['AU'], ['ZZ']] as const)("settling a customer's credit in market %s", (code) => {
  const market = testMarketContext(code, 'default');
  const currency = markets.get(market.marketId).defaultCurrency;
  let clock: FixedClock;
  let allowed: boolean;
  let gate: ReturnType<typeof createUseCaseGate>;
  let wallet: MemoryWallet;
  let setting: MemoryMarketSetting;
  let settlements: MemoryCreditSettlements;
  let audit: AuditEntry[];
  let asked: string[];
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
    proven = true;
    const customers = new FakeCustomerDirectory();
    customers.add(CUSTOMER, market.marketId);
    customers.add(FOREIGN, code === 'AU' ? 'ZZ' : 'AU');
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      wallet,
      settings: setting,
      policy: new ConfigWalletPolicy(markets),
      limits: startingLimitsReader(new ConfigWalletPolicy(markets)),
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
      outbox: new RecordingModuleOutbox(WALLET_EVENTS),
      trail: unusedChangeTrail,
      identity: customers,
      people: new FakeCreditPeople(),
      stepUp: {
        consume: (context, actionKey) => {
          asked.push(actionKey);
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
    expect(settlements.rows).toHaveLength(0);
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
        settledBy: ADMIN,
        settledAt: T0,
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
    expect(settlements.rows).toHaveLength(1);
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
      error: { code: 'second-factor.required', actionKey: SETTLE },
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
});
