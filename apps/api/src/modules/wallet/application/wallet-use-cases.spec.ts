import { RecordingModuleOutbox } from '../../../../test/support/recording-module-outbox';
import { WALLET_EVENTS } from '../domain/events';
import {
  changeTrailOf,
  FakeChangeActors,
  InMemoryAuditTrail,
} from '../../../../test/support/change-trail-fakes';
import { RecordingReview } from '../../../../test/support/system-request-fakes';
import { err, money, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { MemoryMarketSetting, MemoryWallet } from '../../../../test/support/wallet-fakes';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import type { AccessDecision } from '../../../platform/authz';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { TransactionConflictError } from '../../../platform/unit-of-work/errors';
import { WALLET_AUDIT_ACTIONS } from '../domain/audit';
import type { WalletLimits } from './ports/wallet-policy';
import { startingLimitsReader } from './testing/starting-limits';
import { ConfigWalletPolicy } from '../infrastructure/config-wallet-policy';
import { WalletFacadeImplementation } from '../presentation/wallet.facade';
import { viewMyWallet } from './customer-flow';
import { setStatus } from './settings-flow';
import { AdminBalanceOf } from './use-cases/admin-balance-of.use-case';
import { AdminCustomerCreditsOf } from './use-cases/admin-customer-credits-of.use-case';
import { AdminCustomersWithCreditOf } from './use-cases/admin-customers-with-credit-of.use-case';
import { BalanceOf } from './use-cases/balance-of.use-case';
import { HoldOwnCredit } from './use-cases/hold-own-credit.use-case';
import { OwnCreditMovements } from './use-cases/own-credit-movements.use-case';
import { OwnPromoCreditSpent } from './use-cases/own-promo-credit-spent.use-case';
import { OwnSpendConfirmLimit } from './use-cases/own-spend-confirm-limit.use-case';
import { OwnSpendableCredit } from './use-cases/own-spendable-credit.use-case';
import { ReleaseOwnCredit } from './use-cases/release-own-credit.use-case';
import { OwnBalanceOf } from './use-cases/own-balance-of.use-case';
import { CaptureHold } from './use-cases/capture-hold.use-case';
import { ExpireWalletCredit } from './use-cases/expire-wallet-credit.use-case';
import { ClawBackCredit } from './use-cases/claw-back-credit.use-case';
import { GrantCredit } from './use-cases/grant-credit.use-case';
import { PlaceHold } from './use-cases/place-hold.use-case';
import { CompareWalletBooks } from './use-cases/compare-books.use-case';
import { ReconcileWallet } from './use-cases/reconcile-wallet.use-case';
import { reconcileWalletJob } from '../presentation/jobs/reconcile-wallet.job';
import { ReleaseHold } from './use-cases/release-hold.use-case';
import { ReturnCredit } from './use-cases/return-credit.use-case';
import { SetWalletStatus } from './use-cases/set-wallet-status.use-case';
import { ViewMyHistory } from './use-cases/view-my-history.use-case';
import { ViewMyWallet } from './use-cases/view-my-wallet.use-case';
import { ViewWalletSettingsHistory } from './use-cases/view-wallet-settings-history.use-case';
import { ViewWalletSettings } from './use-cases/view-wallet-settings.use-case';
import type { OwnCreditReader } from './ports/own-credit.reader';
import { ownCreditMovements } from './own-credit-flow';
import type { WalletDependencies } from './wallet-dependencies';
import { WALLET_STATUS_SUBJECT_KIND } from './wallet-review';
import { WalletStatusReverter } from './wallet-reverter';

// The wallet ledger core in memory on both Market fixtures (AU: AUD, cap 500.00, promo 12 months;
// ZZ: JPY, cap 30000, promo 6 months): the switch (off by default; off, active, paused, frozen),
// grants within the cap, lots spent soonest-expiring first, holds, capture, release, the expiry
// sweeps and the hard rules of the switch. The tables' own guards have their database spec.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-10-25T10:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const REQUEST = id<'SystemRequest'>(0x5e01);
const CUSTOMER = id<'Account'>(0xc1);
const OTHER_CUSTOMER = id<'Account'>(0xc2);
const ADMIN = id<'Account'>(0xad);
const ADMIN_SESSION = id<'Session'>(0x62);
const ORDER_1 = id<'Order'>(0x101);
const ORDER_2 = id<'Order'>(0x102);

const ACTIONS = new Set<string>(WALLET_AUDIT_ACTIONS.map((a) => a.action));

class RecordingAudit extends InMemoryAuditTrail implements AuditWriter {
  override record(context: CallContext, entry: AuditEntry): Promise<void> {
    if (!ACTIONS.has(entry.action)) throw new Error(`audit: unknown action ${entry.action}`);
    return super.record(context, entry);
  }
}

/** What the store would answer, and whom it was asked about. The real reads have a database spec. */
class FakeOwnCredit implements OwnCreditReader {
  readonly asked: Id<'Account'>[] = [];
  movements(_market: unknown, accountId: Id<'Account'>) {
    this.asked.push(accountId);
    return Promise.resolve([]);
  }
  promoSpent(_market: unknown, accountId: Id<'Account'>) {
    this.asked.push(accountId);
    return Promise.resolve(700n);
  }
}

describe.each([['AU'], ['ZZ']] as const)('wallet ledger core in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const config = markets.get(market.marketId);
  const currency = config.defaultCurrency;
  const cap = BigInt(config.wallet!.balanceCapMinor);
  const promoMonths = config.wallet!.promoExpiryMonths;
  const amount = (minor: bigint) => money(minor, currency);

  let clock: FixedClock;
  let denyKeys: boolean;
  let gate: ReturnType<typeof createUseCaseGate>;
  let wallet: MemoryWallet;
  let setting: MemoryMarketSetting;
  let audit: RecordingAudit;
  let actors: FakeChangeActors;
  let deps: WalletDependencies;
  /** The numbers an admin changed; read at every call. */
  let changed: Partial<WalletLimits>;
  let outbox: RecordingModuleOutbox;
  let review = new RecordingReview();
  let seq = 0;
  // identity's spend of the admin step-up proof (issue #491): a proof unless a test says otherwise.
  let stepUpAnswer: Awaited<ReturnType<WalletDependencies['stepUp']['consume']>>;
  let stepUpAsked: string[];

  const customerCtx = (accountId = CUSTOMER) =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'customer',
        accountId,
        sessionId: id<'Session'>(0x61),
        sellerId: null,
      }),
      'wallet-customer-abcd',
    );
  const adminCtx = () =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'admin',
        accountId: ADMIN,
        sessionId: ADMIN_SESSION,
        sellerId: null,
      }),
      'wallet-admin-abcd',
    );
  const system = testCallContext(market, 'system', 'wallet-system-abcd');

  beforeEach(() => {
    seq = 0;
    clock = new FixedClock(T0);
    denyKeys = false;
    changed = {};
    gate = createUseCaseGate(markets, {
      check: (): Promise<AccessDecision> =>
        Promise.resolve(
          denyKeys ? { allowed: false, denial: { code: 'access.denied' } } : { allowed: true },
        ),
    });
    wallet = new MemoryWallet();
    setting = new MemoryMarketSetting();
    audit = new RecordingAudit(clock);
    outbox = new RecordingModuleOutbox(WALLET_EVENTS);
    actors = new FakeChangeActors();
    const unitOfWork = new FakeUnitOfWork();
    review = new RecordingReview();
    deps = {
      unitOfWork,
      wallet,
      settings: setting,
      policy: new ConfigWalletPolicy(markets),
      limits: startingLimitsReader(new ConfigWalletPolicy(markets), () => changed),
      review,
      audit,
      ids: new SequenceIdGenerator(clock),
      clock,
      stepUp: {
        consume: (_context, actionKey) => {
          stepUpAsked.push(actionKey);
          return Promise.resolve(stepUpAnswer);
        },
      },
      trail: changeTrailOf(unitOfWork, audit, actors),
      outbox,
    };
    stepUpAnswer = ok({ sessionId: ADMIN_SESSION, verifiedAt: T0 });
    stepUpAsked = [];
  });

  const dailyCheck = () => new ReconcileWallet(gate, deps).execute(system, {});
  const key = (label: string) => `${label}-${(seq += 1)}`.padEnd(8, '0');
  // The admin's tab is fresh unless a test says otherwise: the version it sends is the current one.
  const turn = (
    status: string,
    reasonCode?: string,
    context = adminCtx(),
    expectedVersion: unknown = setting.record?.version ?? 0,
  ) => new SetWalletStatus(gate, deps).execute(context, { status, reasonCode, expectedVersion });
  const open = async (status: 'active' | 'paused' | 'frozen' = 'active') => {
    const result = await turn(status, status === 'active' ? undefined : 'maintenance');
    expect(result.ok).toBe(true);
  };
  const grant = (
    minor: bigint,
    source: 'promo' | 'refund' = 'promo',
    idempotencyKey = key('grant'),
    customerAccountId = CUSTOMER,
  ) =>
    new GrantCredit(gate, deps).execute(system, {
      customerAccountId,
      source,
      amount: amount(minor),
      reasonCode: 'welcome',
      idempotencyKey,
    });
  const hold = (
    minor: bigint,
    orderId = ORDER_1,
    idempotencyKey = key('hold'),
    expiresInHours = 2,
  ) =>
    new PlaceHold(gate, deps).execute(system, {
      customerAccountId: CUSTOMER,
      orderId,
      amount: amount(minor),
      expiresAt: clock.now().add({ hours: expiresInHours }),
      idempotencyKey,
    });
  const settle = (what: 'capture' | 'release', orderId = ORDER_1, idempotencyKey = key(what)) => {
    const useCase = what === 'capture' ? new CaptureHold(gate, deps) : new ReleaseHold(gate, deps);
    return useCase.execute(system, { customerAccountId: CUSTOMER, orderId, idempotencyKey });
  };
  const balance = async () => {
    const result = await new BalanceOf(gate, deps).execute(system, { customerAccountId: CUSTOMER });
    if (!result.ok) throw new Error(result.error.code);
    return result.value;
  };
  const sweep = () => new ExpireWalletCredit(gate, deps).execute(system, {});
  const lotsOf = () => [...wallet.lots.values()].map((l) => [l.source, l.remaining] as const);
  const snapshot = () =>
    JSON.stringify(
      {
        balances: [...wallet.balances.values()],
        lots: [...wallet.lots.values()],
        journals: wallet.journals.length,
      },
      (_key, value: unknown) => (typeof value === 'bigint' ? value.toString() : value),
    );

  // ---- the switch -------------------------------------------------------------------------

  describe('the Market switch', () => {
    it('is off by default: every write answers wallet.disabled and the customer sees nothing', async () => {
      expect(await new ViewWalletSettings(gate, deps).execute(adminCtx(), {})).toEqual(
        ok({ status: 'off', reason: null, updatedAt: null, version: 0, lastChanged: null }),
      );
      expect(await grant(100n)).toEqual(err({ code: 'wallet.disabled' }));
      expect(await hold(100n)).toEqual(err({ code: 'wallet.disabled' }));
      expect(await settle('capture')).toEqual(err({ code: 'wallet.disabled' }));
      expect(await settle('release')).toEqual(err({ code: 'wallet.disabled' }));
      expect(await new ViewMyWallet(gate, deps).execute(customerCtx(), {})).toEqual(
        err({ code: 'wallet.disabled' }),
      );
      expect(await new ViewMyHistory(gate, deps).execute(customerCtx(), {})).toEqual(
        err({ code: 'wallet.disabled' }),
      );
      expect(wallet.journals).toHaveLength(0);
    });

    it('a balance can still be read by a system caller when the wallet is off', async () => {
      const read = await balance();
      expect(read.available).toEqual(amount(0n));
      expect(read.marketStatus).toBe('off');
    });

    it('round trip: active, paused, frozen, active; each change is audited with before and after', async () => {
      await open('active');
      await turn('paused', 'wind-down');
      await turn('frozen', 'security-incident');
      await turn('active');
      const proof = { stepUpSessionId: ADMIN_SESSION, stepUpVerifiedAt: T0 };
      expect(audit.entries.map((e) => [e.before, e.after])).toEqual([
        [
          { status: 'off', reason: null },
          { status: 'active', reason: null, ...proof },
        ],
        [
          { status: 'active', reason: null },
          { status: 'paused', reason: 'wind-down', ...proof },
        ],
        [
          { status: 'paused', reason: 'wind-down' },
          { status: 'frozen', reason: 'security-incident', ...proof },
        ],
        [
          { status: 'frozen', reason: 'security-incident' },
          { status: 'active', reason: null, ...proof },
        ],
      ]);
      expect(audit.entries.every((e) => e.targetId === 'wallet-settings')).toBe(true);
      expect(await new ViewWalletSettings(gate, deps).execute(adminCtx(), {})).toMatchObject({
        ok: true,
        value: { status: 'active', reason: null },
      });
    });

    it('is idempotent: the same state twice writes nothing and records one audit row', async () => {
      await open('active');
      const saves = setting.saves;
      const again = await turn('active');
      expect(again).toMatchObject({ ok: true, value: { status: 'active' } });
      expect(setting.saves).toBe(saves);
      expect(audit.entries).toHaveLength(1);
      // off to off with no row is also a no-op.
      setting.record = null;
      audit.entries.length = 0;
      await turn('off');
      expect(audit.entries).toHaveLength(0);
    });

    it('needs the manage key: without it the gate refuses and nothing changes', async () => {
      denyKeys = true;
      expect(await turn('active')).toEqual(err({ code: 'access.denied' }));
      expect(await new ViewWalletSettings(gate, deps).execute(adminCtx(), {})).toEqual(
        err({ code: 'access.denied' }),
      );
      expect(setting.record).toBeNull();
      expect(audit.entries).toHaveLength(0);
    });

    it('is refused for a customer, and in an acting-as session', async () => {
      expect(await turn('active', undefined, customerCtx())).toEqual(
        err({ code: 'access.denied' }),
      );
      const context = adminCtx();
      const actingAs = {
        ...context,
        actor: { ...context.actor, actingAs: { adminAccountId: ADMIN } },
      } as unknown as CallContext;
      // The gate refuses a context that is not minted, so the flow itself is called here: it must
      // refuse the reserved acting-as marker on its own, before any write.
      expect(await setStatus(deps, actingAs, { status: 'active' })).toEqual(
        err({ code: 'access.denied' }),
      );
      expect(setting.record).toBeNull();
      expect(audit.entries).toHaveLength(0);
    });

    it('spends the admin step-up of wallet.settings.change in the unit of the change, fail closed', async () => {
      await open('active');
      expect(stepUpAsked).toEqual(['wallet.settings.change']);
      audit.entries.length = 0;
      const saves = setting.saves;
      for (const refusal of [
        { code: 'second-factor.required', actionKey: 'wallet.settings.change' },
        { code: 'second-factor.enrolment-required', actionKey: 'wallet.settings.change' },
      ] as const) {
        stepUpAnswer = err(refusal);
        expect(await turn('paused', 'maintenance')).toEqual(err(refusal));
      }
      stepUpAnswer = err({ code: 'access.unavailable' });
      expect(await turn('paused', 'maintenance')).toEqual(err({ code: 'access.unavailable' }));
      stepUpAnswer = err({ code: 'access.denied' });
      expect(await turn('paused', 'maintenance')).toEqual(err({ code: 'access.denied' }));
      expect(setting.saves).toBe(saves);
      expect(setting.record?.status).toBe('active');
      expect(audit.entries).toHaveLength(0);
    });

    it('spends no proof for an invalid body, a refused caller, a no-op or a refused change', async () => {
      expect((await turn('on')).ok).toBe(false);
      expect((await turn('active', undefined, customerCtx())).ok).toBe(false);
      await open('active');
      stepUpAsked = [];
      expect((await turn('active')).ok).toBe(true);
      expect(stepUpAsked).toEqual([]);
    });

    it('versions the switch: 0 before any change, +1 per real change, none for a no-op', async () => {
      const view = async () => {
        const result = await new ViewWalletSettings(gate, deps).execute(adminCtx(), {});
        if (!result.ok) throw new Error(result.error.code);
        return result.value.version;
      };
      expect(await view()).toBe(0);
      await open('active');
      expect(await view()).toBe(1);
      await turn('active'); // no-op
      expect(await view()).toBe(1);
      await turn('paused', 'maintenance');
      expect(await view()).toBe(2);
    });

    it('a stale expectedVersion answers wallet.settings-conflict and spends no proof (step-up ordering)', async () => {
      await open('active'); // version 1
      await turn('paused', 'maintenance'); // another admin: version 2
      stepUpAsked = [];
      audit.entries.length = 0;
      const saves = setting.saves;
      // The refusal names the winning change: who and when.
      expect(await turn('frozen', 'security-incident', adminCtx(), 1)).toEqual(
        err({
          code: 'wallet.settings-conflict',
          lastChanged: { at: T0, byDisplayName: null, byKind: 'member' },
        }),
      );
      // The stale save is refused before the unit reaches the step-up consumer.
      expect(stepUpAsked).toEqual([]);
      expect(setting.saves).toBe(saves);
      expect(setting.record).toMatchObject({ status: 'paused', version: 2 });
      expect(audit.entries).toHaveLength(0);
      // The same request with the current version goes through and then spends the proof once.
      expect((await turn('frozen', 'security-incident', adminCtx(), 2)).ok).toBe(true);
      expect(stepUpAsked).toEqual(['wallet.settings.change']);
    });

    it('says who switched the wallet last and when, on the read and the save', async () => {
      actors.labels.set(ADMIN, { kind: 'member', displayName: 'Sara K.' });
      const saved = await turn('active');
      const lastChanged = { at: T0, byDisplayName: 'Sara K.', byKind: 'member' };
      expect(saved.ok && saved.value.lastChanged).toEqual(lastChanged);
      const read = await new ViewWalletSettings(gate, deps).execute(adminCtx(), {});
      expect(read.ok && read.value.lastChanged).toEqual(lastChanged);
    });

    it('lists the switch history with the state and reason before and after, never the step-up proof', async () => {
      actors.labels.set(ADMIN, { kind: 'member', displayName: 'Sara K.' });
      await turn('active');
      await turn('paused', 'maintenance');
      const history = (input: object, context = adminCtx()) =>
        new ViewWalletSettingsHistory(gate, deps).execute(context, input);
      const page = await history({});
      expect(page.ok && page.value.items.map((i) => [i.byDisplayName, i.fields])).toEqual([
        ['Sara K.', ['reason', 'status']],
        ['Sara K.', ['status']],
      ]);
      expect(page.ok && page.value.items.map((i) => i.changes)).toEqual([
        [
          { field: 'reason', before: null, after: 'maintenance' },
          { field: 'status', before: 'active', after: 'paused' },
        ],
        [{ field: 'status', before: 'off', after: 'active' }],
      ]);
      expect(JSON.stringify(page)).not.toMatch(/stepUp/);
      expect((await history({ limit: 0 })).ok).toBe(false);
      expect((await history({}, customerCtx())).ok).toBe(false);
    });

    it('a stale version is a conflict even for the state already set, and a first save needs 0', async () => {
      expect(await turn('active', undefined, adminCtx(), 3)).toEqual(
        err({ code: 'wallet.settings-conflict', lastChanged: null }),
      );
      expect((await turn('active', undefined, adminCtx(), 0)).ok).toBe(true);
      expect(await turn('active', undefined, adminCtx(), 0)).toEqual(
        err({
          code: 'wallet.settings-conflict',
          lastChanged: { at: T0, byDisplayName: null, byKind: 'member' },
        }),
      );
      expect(stepUpAsked).toEqual(['wallet.settings.change']);
    });

    it('keeps the conflict and the history refusal distinct, and checks the version first', async () => {
      await open('active');
      expect((await grant(100n)).ok).toBe(true);
      expect(await turn('off')).toEqual(err({ code: 'wallet.cannot-turn-off-with-history' }));
      expect(await turn('off', undefined, adminCtx(), 0)).toEqual(
        err({
          code: 'wallet.settings-conflict',
          lastChanged: { at: T0, byDisplayName: null, byKind: 'member' },
        }),
      );
    });

    it('requires expectedVersion: a missing, negative or fractional value is a field error', async () => {
      await open('active');
      stepUpAsked = [];
      for (const [value, code] of [
        [-1, 'value'],
        [1.5, 'value'],
        ['1', 'value'],
      ] as const) {
        expect(await turn('paused', 'maintenance', adminCtx(), value)).toEqual(
          err({ code: 'validation.failed', fields: [{ path: 'expectedVersion', code }] }),
        );
      }
      // Left out entirely (a default parameter would fill in `undefined`, so call the use case).
      expect(
        await new SetWalletStatus(gate, deps).execute(adminCtx(), {
          status: 'paused',
          reasonCode: 'maintenance',
        }),
      ).toEqual(
        err({
          code: 'validation.failed',
          fields: [{ path: 'expectedVersion', code: 'required' }],
        }),
      );
      expect(stepUpAsked).toEqual([]);
      expect(setting.record?.status).toBe('active');
    });

    it('validates the body: a reason is required for paused and frozen and not allowed otherwise', async () => {
      await open('active');
      expect(await turn('paused')).toEqual(
        err({ code: 'validation.failed', fields: [{ path: 'reasonCode', code: 'required' }] }),
      );
      expect(await turn('frozen', 'because')).toEqual(
        err({ code: 'validation.failed', fields: [{ path: 'reasonCode', code: 'value' }] }),
      );
      expect(await turn('active', 'maintenance')).toEqual(
        err({ code: 'validation.failed', fields: [{ path: 'reasonCode', code: 'not-allowed' }] }),
      );
      expect(await turn('on')).toEqual(
        err({ code: 'validation.failed', fields: [{ path: 'status', code: 'value' }] }),
      );
    });

    it('refuses going back to off once the Market has a journal (use paused)', async () => {
      await open('active');
      expect((await turn('off')).ok).toBe(true);
      await open('active');
      expect((await grant(100n)).ok).toBe(true);
      expect(await turn('off')).toEqual(err({ code: 'wallet.cannot-turn-off-with-history' }));
      expect((await turn('paused', 'wind-down')).ok).toBe(true);
      stepUpAsked = [];
      expect(await turn('off')).toEqual(err({ code: 'wallet.cannot-turn-off-with-history' }));
      // A refused change keeps the admin's proof for the next try.
      expect(stepUpAsked).toEqual([]);
    });
  });

  // ---- grants -----------------------------------------------------------------------------

  describe('review of the switch in System requests (area money)', () => {
    const revert = (
      before: Record<string, unknown>,
      after: Record<string, unknown>,
      context = adminCtx(),
    ) =>
      new WalletStatusReverter(deps).revert(context, {
        requestId: REQUEST,
        subjectRef: 'wallet-settings',
        before: before as Record<string, null>,
        after: after as Record<string, null>,
      });

    it('labels the switch for the queue, and nothing else', async () => {
      const labels = await new WalletStatusReverter(deps).describe(adminCtx(), [
        'wallet-settings',
        'other',
      ]);
      expect([...labels]).toEqual([['wallet-settings', 'Wallet status']]);
    });

    it('opens nothing where the Market does not review money', async () => {
      expect(await turn('active')).toMatchObject({ ok: true, value: { request: null } });
      expect(review.opened).toHaveLength(0);
    });

    it('opens a review with the state before and after and the note, and refuses a switch without a note', async () => {
      review.review('money', 'high');
      expect(await turn('active')).toMatchObject({
        ok: false,
        error: { code: 'validation.failed', fields: [{ path: 'note' }] },
      });
      // (The fake unit does not roll back, so the refused save is still stored: start from it.)
      setting.record = null;
      const opened = await new SetWalletStatus(gate, deps).execute(adminCtx(), {
        status: 'active',
        expectedVersion: 0,
        note: 'Launch',
      });
      expect(opened).toMatchObject({ ok: true, value: { request: { number: 1 } } });
      expect(review.opened).toEqual([
        {
          area: 'money',
          subjectKind: WALLET_STATUS_SUBJECT_KIND,
          subjectRef: 'wallet-settings',
          before: { status: 'off', reason: null },
          after: { status: 'active', reason: null },
          note: 'Launch',
          risk: 'high',
        },
      ]);
    });

    it('restores the state before while the switch still holds the state after, audited as a revert', async () => {
      await open('active');
      await turn('off');
      audit.entries.length = 0;
      expect(
        await revert({ status: 'active', reason: null }, { status: 'off', reason: null }),
      ).toBe('reverted');
      expect(setting.record).toMatchObject({ status: 'active', reason: null, version: 3 });
      expect(audit.entries.map((e) => [e.action, e.before, e.after])).toEqual([
        [
          'wallet.market-status.reverted',
          { status: 'off', reason: null },
          { status: 'active', reason: null, requestId: REQUEST },
        ],
      ]);
      expect(review.opened).toHaveLength(0);
    });

    it('opens no review for a pause or a freeze, and never lifts one through a decision', async () => {
      review.review('money', 'low');
      const stop = (status: string, expectedVersion: number) =>
        new SetWalletStatus(gate, deps).execute(adminCtx(), {
          status,
          reasonCode: 'security-incident',
          expectedVersion,
          note: 'Incident',
        });
      expect(await stop('paused', 0)).toMatchObject({ ok: true, value: { request: null } });
      expect(await stop('frozen', 1)).toMatchObject({ ok: true, value: { request: null } });
      expect(review.opened).toHaveLength(0);
      expect(
        await revert(
          { status: 'active', reason: null },
          { status: 'frozen', reason: 'security-incident' },
        ),
      ).toBe('not-permitted');
      expect(setting.record).toMatchObject({ status: 'frozen', version: 2 });
      // A switch back to active is reviewed, at high risk whatever the policy says.
      await new SetWalletStatus(gate, deps).execute(adminCtx(), {
        status: 'active',
        expectedVersion: 2,
        note: 'Incident over',
      });
      expect(review.opened.map((o) => [o.before, o.after, o.risk])).toEqual([
        [
          { status: 'frozen', reason: 'security-incident' },
          { status: 'active', reason: null },
          'high',
        ],
      ]);
    });

    it('answers changed-since when the switch moved on or off is no longer possible, and gone for a bad state', async () => {
      await open('active');
      expect(
        await revert({ status: 'off', reason: null }, { status: 'paused', reason: 'maintenance' }),
      ).toBe('changed-since');
      expect(
        await revert({ status: 'sideways', reason: null }, { status: 'active', reason: null }),
      ).toBe('gone');
      expect(
        await revert({ status: 'paused', reason: null }, { status: 'active', reason: null }),
      ).toBe('gone');
      await grant(500n);
      // Off with journals: the wallet has moved on.
      expect(
        await revert({ status: 'off', reason: null }, { status: 'active', reason: null }),
      ).toBe('changed-since');
      expect(setting.record).toMatchObject({ status: 'active', version: 1 });
    });

    it('turns the wallet back off while it has no journals, and a repeat switch opens nothing', async () => {
      await open('active');
      expect(
        await revert({ status: 'off', reason: null }, { status: 'active', reason: null }),
      ).toBe('reverted');
      expect(setting.record).toMatchObject({ status: 'off', reason: null, version: 2 });
      review.review('money', 'high');
      const repeat = await new SetWalletStatus(gate, deps).execute(adminCtx(), {
        status: 'off',
        expectedVersion: 2,
        note: 'Same state',
      });
      expect(repeat).toMatchObject({ ok: true, value: { status: 'off', request: null } });
      expect(review.opened).toHaveLength(0);
    });

    it('throws for anyone but a signed-in admin acting as themselves', async () => {
      await open('active');
      for (const context of [customerCtx()]) {
        await expect(
          revert({ status: 'off', reason: null }, { status: 'active', reason: null }, context),
        ).rejects.toThrow();
      }
    });
  });

  describe('grants', () => {
    beforeEach(open);

    it('creates a lot and raises the balance; promo expires after the Market months, refund never', async () => {
      const promo = await grant(1000n, 'promo');
      expect(promo).toMatchObject({ ok: true, value: { balance: { available: amount(1000n) } } });
      await grant(500n, 'refund');
      const lots = [...wallet.lots.values()];
      expect(lots.find((l) => l.source === 'refund')!.expiresAt).toBeNull();
      expect(lots.find((l) => l.source === 'promo')!.expiresAt!.toString()).toBe(
        T0.toZonedDateTimeISO(config.timezone).add({ months: promoMonths }).toInstant().toString(),
      );
      expect((await balance()).available).toEqual(amount(1500n));
    });

    it('books balanced journals against the platform accounts', async () => {
      await grant(1000n, 'promo');
      await grant(500n, 'refund');
      for (const journal of wallet.journals) {
        expect(journal.postings.reduce((sum, p) => sum + p.amountMinor, 0n)).toBe(0n);
        expect(journal.postings.length).toBeGreaterThanOrEqual(2);
      }
      const kinds = [...wallet.accounts.values()].map((a) => a.kind).sort();
      expect(kinds).toEqual(['credit_liability', 'promo_expense', 'refund_clearing']);
    });

    it('same key and same request returns the first result and writes nothing again', async () => {
      const first = await grant(1000n, 'promo', 'grant-key-1');
      const journals = wallet.journals.length;
      const second = await grant(1000n, 'promo', 'grant-key-1');
      expect(second).toEqual(first);
      expect(wallet.journals).toHaveLength(journals);
      expect((await balance()).available).toEqual(amount(1000n));
    });

    it('same key with another request is refused as idempotency.key-reused', async () => {
      await grant(1000n, 'promo', 'grant-key-1');
      expect(await grant(999n, 'promo', 'grant-key-1')).toEqual(
        err({ code: 'idempotency.key-reused' }),
      );
      expect(await grant(1000n, 'refund', 'grant-key-1')).toEqual(
        err({ code: 'idempotency.key-reused' }),
      );
      expect(await grant(1000n, 'promo', 'grant-key-1', OTHER_CUSTOMER)).toEqual(
        err({ code: 'idempotency.key-reused' }),
      );
    });

    it('is refused over the Market cap, counting what is held, and allowed up to the cap', async () => {
      expect((await grant(cap - 100n)).ok).toBe(true);
      expect(await grant(101n)).toEqual(err({ code: 'wallet.cap-exceeded' }));
      expect((await hold(50n)).ok).toBe(true);
      expect(await grant(101n)).toEqual(err({ code: 'wallet.cap-exceeded' }));
      expect((await grant(100n)).ok).toBe(true);
      expect((await balance()).available.amount + (await balance()).held.amount).toBe(cap);
    });

    it('is refused on a frozen or closed customer wallet', async () => {
      await grant(100n);
      const account = [...wallet.accounts.values()].find((a) => a.kind === 'credit_liability')!;
      wallet.accounts.set(account.id, { ...account, status: 'frozen' });
      expect(await grant(100n)).toEqual(err({ code: 'wallet.account-not-active' }));
      wallet.accounts.set(account.id, { ...account, status: 'closed' });
      expect(await grant(100n)).toEqual(err({ code: 'wallet.account-not-active' }));
      expect((await hold(10n)).ok).toBe(false);
    });

    it('validates the request', async () => {
      const bad = await new GrantCredit(gate, deps).execute(system, {
        customerAccountId: 'nope' as Id<'Account'>,
        source: 'gift' as 'promo',
        amount: money(0n, currency),
        reasonCode: 'Bad Reason',
        idempotencyKey: 'x',
      });
      expect(bad).toMatchObject({ ok: false, error: { code: 'validation.failed' } });
      const wrongCurrency = await new GrantCredit(gate, deps).execute(system, {
        customerAccountId: CUSTOMER,
        source: 'promo',
        amount: money(100n, currency === 'AUD' ? 'JPY' : 'AUD'),
        reasonCode: 'welcome',
        idempotencyKey: key('grant'),
      });
      expect(wallet.journals).toHaveLength(0);
      expect(wrongCurrency).toMatchObject({ ok: false, error: { fields: [{ path: 'amount' }] } });
    });

    it('is for the system only: a customer cannot grant themselves credit', async () => {
      const result = await new GrantCredit(gate, deps).execute(customerCtx(), {
        customerAccountId: CUSTOMER,
        source: 'promo',
        amount: amount(100n),
        reasonCode: 'welcome',
        idempotencyKey: key('grant'),
      });
      expect(result).toMatchObject({ ok: false, error: { code: 'access.denied' } });
    });
  });

  // ---- holds ------------------------------------------------------------------------------

  describe('holds', () => {
    beforeEach(open);

    it('spends the soonest-expiring lot first, promo before refund, and never an expired lot', async () => {
      await grant(300n, 'refund');
      await grant(300n, 'promo');
      clock.advance(Temporal.Duration.from({ hours: 24 }));
      await grant(300n, 'promo');
      expect((await hold(400n)).ok).toBe(true);
      // The first promo lot expires first, then the second, then refund credit.
      expect(lotsOf()).toEqual([
        ['refund', 300n],
        ['promo', 0n],
        ['promo', 200n],
      ]);
      expect(await hold(1000n, ORDER_2)).toEqual(err({ code: 'wallet.insufficient-funds' }));
    });

    it('does not spend promo credit past its expiry', async () => {
      await grant(300n, 'promo');
      clock.advance(Temporal.Duration.from({ hours: 24 * 31 * promoMonths + 24 }));
      expect(await hold(100n)).toEqual(err({ code: 'wallet.insufficient-funds' }));
    });

    it('needs the amount to be available, one hold per order, and moves available to held', async () => {
      await grant(1000n);
      expect(await hold(1001n)).toEqual(err({ code: 'wallet.insufficient-funds' }));
      const placed = await hold(400n);
      expect(placed).toMatchObject({ ok: true, value: { status: 'held', amount: amount(400n) } });
      expect(await balance()).toMatchObject({ available: amount(600n), held: amount(400n) });
      expect(await hold(100n, ORDER_1)).toEqual(err({ code: 'wallet.hold-exists' }));
    });

    it('is idempotent by key and refuses a reused key for another request', async () => {
      await grant(1000n);
      const first = await hold(400n, ORDER_1, 'hold-key-1');
      expect(await hold(400n, ORDER_1, 'hold-key-1')).toEqual(first);
      expect(await balance()).toMatchObject({ available: amount(600n), held: amount(400n) });
      expect(await hold(300n, ORDER_1, 'hold-key-1')).toEqual(
        err({ code: 'idempotency.key-reused' }),
      );
    });

    it('a wallet that was never granted credit has nothing to hold', async () => {
      expect(await hold(1n)).toEqual(err({ code: 'wallet.insufficient-funds' }));
    });

    it('capture spends the held credit once; a second capture or a release afterwards is refused', async () => {
      await grant(1000n);
      await hold(400n);
      const captured = await settle('capture');
      expect(captured).toMatchObject({ ok: true, value: { status: 'captured' } });
      expect(await balance()).toMatchObject({ available: amount(600n), held: amount(0n) });
      expect(await settle('capture')).toEqual(err({ code: 'wallet.hold-not-held' }));
      expect(await settle('release')).toEqual(err({ code: 'wallet.hold-not-held' }));
      const kinds = wallet.journals.map((j) => j.kind);
      expect(kinds).toEqual(['grant-promo', 'hold', 'capture']);
    });

    it('capture and release are idempotent by key', async () => {
      await grant(1000n);
      await hold(400n);
      const first = await settle('capture', ORDER_1, 'capture-key-1');
      expect(await settle('capture', ORDER_1, 'capture-key-1')).toEqual(first);
      expect(wallet.journals.filter((j) => j.kind === 'capture')).toHaveLength(1);
      expect(await settle('capture', ORDER_2, 'capture-key-1')).toEqual(
        err({ code: 'idempotency.key-reused' }),
      );
    });

    it('release restores the exact lots and the available balance', async () => {
      await grant(300n, 'refund');
      await grant(300n, 'promo');
      const before = lotsOf();
      await hold(450n);
      expect(lotsOf()).not.toEqual(before);
      const released = await settle('release');
      expect(released).toMatchObject({ ok: true, value: { status: 'released' } });
      expect(lotsOf()).toEqual(before);
      expect(await balance()).toMatchObject({ available: amount(600n), held: amount(0n) });
      // Released credit can be held again for the order.
      expect(await settle('release')).toEqual(err({ code: 'wallet.hold-not-held' }));
    });

    it('capture or release of an order without a hold is wallet.not-found', async () => {
      await grant(100n);
      expect(await settle('capture', ORDER_2)).toEqual(err({ code: 'wallet.not-found' }));
      expect(await settle('release', ORDER_2)).toEqual(err({ code: 'wallet.not-found' }));
    });

    it('every journal balances and the cached balance equals the sum of the lots', async () => {
      await grant(700n, 'promo');
      await grant(300n, 'refund');
      await hold(500n);
      await settle('capture');
      await hold(100n, ORDER_2);
      await settle('release', ORDER_2);
      for (const journal of wallet.journals) {
        expect(journal.postings.reduce((sum, p) => sum + p.amountMinor, 0n)).toBe(0n);
      }
      const inLots = [...wallet.lots.values()].reduce((sum, l) => sum + l.remaining, 0n);
      expect((await balance()).available.amount).toBe(inLots);
    });
  });

  describe('clawback of a promo grant (customers phase 4c-2)', () => {
    beforeEach(open);

    const clawBack = (
      grantJournalId: unknown,
      minor: bigint,
      idempotencyKey = key('claw'),
      customerAccountId: unknown = CUSTOMER,
      context = system,
    ) =>
      new ClawBackCredit(gate, deps).execute(context, {
        customerAccountId: customerAccountId as Id<'Account'>,
        grantJournalId: grantJournalId as Id<'WalletJournal'>,
        amount: amount(minor),
        reasonCode: 'cashback-refund',
        orderId: ORDER_1,
        idempotencyKey,
      });
    const journalOf = async (minor: bigint, source: 'promo' | 'refund' = 'promo') => {
      const granted = await grant(minor, source);
      if (!granted.ok) throw new Error(granted.error.code);
      return granted.value.journalId;
    };

    it('takes back up to the amount from the grant’s lot, to promo expense, in one balanced journal', async () => {
      const journal = await journalOf(1000n);
      await grant(500n, 'refund');
      const taken = await clawBack(journal, 300n);
      expect(taken).toMatchObject({
        ok: true,
        value: { clawedBack: amount(300n), balance: { available: amount(1200n) } },
      });
      expect(taken.ok && taken.value.journalId).not.toBeNull();
      const last = wallet.journals.at(-1)!;
      expect(last).toMatchObject({ kind: 'clawback', orderId: ORDER_1 });
      expect(last.reasonCode).toBe('cashback-refund');
      // The customer is not told the order: a reward for an invite carries the friend's.
      const mine = await new ViewMyHistory(gate, deps).execute(customerCtx(), {});
      expect(mine).toMatchObject({
        value: { entries: [{ kind: 'clawback', orderId: null }, {}, {}] },
      });
      expect(last.lotId).not.toBeNull();
      expect(last.postings.reduce((sum, p) => sum + p.amountMinor, 0n)).toBe(0n);
      expect(lotsOf()).toEqual([
        ['promo', 700n],
        ['refund', 500n],
      ]);
      const inLots = [...wallet.lots.values()].reduce((sum, l) => sum + l.remaining, 0n);
      expect((await balance()).available.amount).toBe(inLots);
    });

    it('leaves what the customer spent or holds, and answers zero with no journal when nothing is left', async () => {
      const journal = await journalOf(1000n);
      await hold(600n);
      await settle('capture');
      expect(await clawBack(journal, 900n)).toMatchObject({
        ok: true,
        value: { clawedBack: amount(400n), balance: { available: amount(0n) } },
      });
      const journals = wallet.journals.length;
      expect(await clawBack(journal, 100n)).toEqual(
        ok({
          journalId: null,
          clawedBack: amount(0n),
          balance: { available: amount(0n), held: amount(0n) },
        }),
      );
      expect(wallet.journals).toHaveLength(journals);
    });

    it('answers a repeat with the first result and refuses a reused key for another request', async () => {
      const journal = await journalOf(1000n);
      const first = await clawBack(journal, 300n, 'claw-key-1');
      expect(await clawBack(journal, 300n, 'claw-key-1')).toEqual(first);
      expect((await balance()).available).toEqual(amount(700n));
      expect(await clawBack(journal, 200n, 'claw-key-1')).toEqual(
        err({ code: 'idempotency.key-reused' }),
      );
    });

    it('takes only from a promo grant of this very customer', async () => {
      const refund = await journalOf(500n, 'refund');
      expect(await clawBack(refund, 100n)).toEqual(err({ code: 'wallet.not-found' }));
      const other = await grant(500n, 'promo', key('grant'), OTHER_CUSTOMER);
      if (!other.ok) throw new Error('grant');
      expect(await clawBack(other.value.journalId, 100n)).toEqual(
        err({ code: 'wallet.not-found' }),
      );
      expect(await clawBack(id<'WalletJournal'>(0x999), 100n)).toEqual(
        err({ code: 'wallet.not-found' }),
      );
    });

    it('works while the wallet is paused or frozen, and on a frozen customer wallet', async () => {
      const journal = await journalOf(1000n);
      await turn('paused', 'maintenance');
      expect((await clawBack(journal, 100n)).ok).toBe(true);
      await turn('frozen', 'maintenance');
      expect((await clawBack(journal, 100n)).ok).toBe(true);
      const account = [...wallet.accounts.values()].find((a) => a.kind === 'credit_liability')!;
      wallet.accounts.set(account.id, { ...account, status: 'frozen' });
      expect((await clawBack(journal, 100n)).ok).toBe(true);
      expect((await balance()).available).toEqual(amount(700n));
    });

    it('validates the request and is for the system only', async () => {
      const journal = await journalOf(1000n);
      expect(await clawBack('nope', 100n)).toMatchObject({
        ok: false,
        error: { code: 'validation.failed' },
      });
      expect(await clawBack(journal, 0n)).toMatchObject({
        ok: false,
        error: { code: 'validation.failed' },
      });
      expect(await clawBack(journal, 100n, 'sys:internal-key')).toMatchObject({
        ok: false,
        error: { code: 'validation.failed' },
      });
      expect((await clawBack(journal, 100n, key('claw'), CUSTOMER, customerCtx())).ok).toBe(false);
      expect((await balance()).available).toEqual(amount(1000n));
    });
  });

  describe('return of credit an order spent (marketing 3.1a)', () => {
    beforeEach(() => open());

    const give = (
      minor: bigint,
      idempotencyKey = key('return'),
      overrides: Record<string, unknown> = {},
      context = system,
    ) =>
      new ReturnCredit(gate, deps).execute(context, {
        customerAccountId: CUSTOMER,
        orderId: ORDER_1,
        amount: amount(minor),
        reasonCode: 'order-refund',
        idempotencyKey,
        ...overrides,
      });
    const spend = async (minor: bigint, orderId = ORDER_1) => {
      expect((await hold(minor, orderId)).ok).toBe(true);
      expect((await settle('capture', orderId)).ok).toBe(true);
    };
    const total = (kind: string) => {
      const ids = [...wallet.accounts.values()].filter((a) => a.kind === kind).map((a) => a.id);
      return wallet.journals
        .flatMap((j) => j.postings)
        .filter((p) => ids.includes(p.accountId))
        .reduce((sum, p) => sum + p.amountMinor, 0n);
    };

    it('puts the credit back into the lots it came from: the longest lasting first, no new lot', async () => {
      await grant(300n, 'promo');
      await grant(500n, 'refund');
      const before = [...wallet.lots.values()].map((l) => l.expiresAt);
      await spend(600n);
      expect(lotsOf()).toEqual([
        ['promo', 0n],
        ['refund', 200n],
      ]);
      expect(await give(350n)).toMatchObject({
        ok: true,
        value: {
          amount: amount(350n),
          expired: amount(0n),
          balance: { available: amount(550n), held: amount(0n) },
        },
      });
      expect(lotsOf()).toEqual([
        ['promo', 50n],
        ['refund', 500n],
      ]);
      expect((await give(250n)).ok).toBe(true);
      expect(lotsOf()).toEqual([
        ['promo', 300n],
        ['refund', 500n],
      ]);
      expect([...wallet.lots.values()].map((l) => l.expiresAt)).toEqual(before);
      expect(total('order_clearing')).toBe(0n);
    });

    it('never gives back more in all than the hold captured', async () => {
      await grant(1000n);
      await spend(600n);
      expect((await give(400n)).ok).toBe(true);
      const before = snapshot();
      expect(await give(201n)).toEqual(err({ code: 'wallet.return-exceeds' }));
      expect(snapshot()).toBe(before);
      expect((await give(200n)).ok).toBe(true);
      expect(await give(1n)).toEqual(err({ code: 'wallet.return-exceeds' }));
      expect((await balance()).available).toEqual(amount(1000n));
    });

    it('credit that expired meanwhile does not come back: it goes to breakage income', async () => {
      await grant(300n, 'promo');
      await grant(500n, 'refund');
      await spend(600n);
      clock.advance(Temporal.Duration.from({ hours: 24 * 31 * (promoMonths + 1) }));
      expect(await give(600n)).toMatchObject({
        ok: true,
        value: {
          amount: amount(600n),
          expired: amount(300n),
          balance: { available: amount(500n) },
        },
      });
      expect(lotsOf()).toEqual([
        ['promo', 0n],
        ['refund', 500n],
      ]);
      expect(total('breakage_income')).toBe(300n);
      expect(audit.entries.at(-1)).toMatchObject({
        action: 'wallet.order-credit.returned',
        after: { amount: amount(600n), expired: amount(300n), reasonCode: 'order-refund' },
      });
      // The sweep finds nothing left to expire.
      await sweep();
      expect(total('breakage_income')).toBe(300n);
    });

    it('a lot partly clawed back gets back what was spent of it, and no more', async () => {
      const granted = await grant(100n, 'promo');
      if (!granted.ok) throw new Error(granted.error.code);
      await spend(60n);
      const clawed = await new ClawBackCredit(gate, deps).execute(system, {
        customerAccountId: CUSTOMER,
        grantJournalId: granted.value.journalId,
        amount: amount(100n),
        reasonCode: 'cashback-refund',
        idempotencyKey: key('claw'),
      });
      expect(clawed).toMatchObject({ ok: true, value: { clawedBack: amount(40n) } });
      expect((await give(60n)).ok).toBe(true);
      expect((await balance()).available).toEqual(amount(60n));
    });

    it('answers a repeat with the first result and refuses a reused key for another request', async () => {
      await grant(1000n);
      await spend(600n);
      const first = await give(100n, 'return-key-1');
      const journals = wallet.journals.length;
      const audited = audit.entries.length;
      expect(await give(100n, 'return-key-1')).toEqual(first);
      expect(wallet.journals).toHaveLength(journals);
      expect(audit.entries).toHaveLength(audited);
      expect(await give(200n, 'return-key-1')).toEqual(err({ code: 'idempotency.key-reused' }));
    });

    it('is owed whatever the Market switch says, on a frozen customer wallet and over the cap', async () => {
      await grant(cap, 'refund');
      await spend(500n);
      await grant(500n, 'refund');
      expect((await turn('paused', 'maintenance')).ok).toBe(true);
      expect((await give(100n)).ok).toBe(true);
      expect((await turn('frozen', 'maintenance')).ok).toBe(true);
      expect((await give(100n)).ok).toBe(true);
      setting.record = { ...setting.record!, status: 'off', reason: null };
      expect((await give(100n)).ok).toBe(true);
      const account = [...wallet.accounts.values()].find((a) => a.kind === 'credit_liability')!;
      wallet.accounts.set(account.id, { ...account, status: 'frozen' });
      expect((await give(100n)).ok).toBe(true);
      expect((await balance()).available).toEqual(amount(cap + 400n));
    });

    it('a closed customer wallet refuses it and nothing changes', async () => {
      await grant(1000n);
      await spend(600n);
      const account = [...wallet.accounts.values()].find((a) => a.kind === 'credit_liability')!;
      wallet.accounts.set(account.id, { ...account, status: 'closed' });
      const before = snapshot();
      expect(await give(100n)).toEqual(err({ code: 'wallet.account-not-active' }));
      expect(snapshot()).toBe(before);
    });

    it('only for an order of this customer whose credit was captured', async () => {
      await grant(1000n);
      expect(await give(100n)).toEqual(err({ code: 'wallet.not-found' }));
      await hold(600n);
      expect(await give(100n)).toEqual(err({ code: 'wallet.hold-not-captured' }));
      await settle('release');
      expect(await give(100n)).toEqual(err({ code: 'wallet.hold-not-captured' }));
      await spend(200n, ORDER_2);
      await grant(100n, 'promo', key('grant'), OTHER_CUSTOMER);
      expect(
        await give(100n, key('return'), { customerAccountId: OTHER_CUSTOMER, orderId: ORDER_2 }),
      ).toEqual(err({ code: 'wallet.not-found' }));
    });

    it('validates the request and is for the system only', async () => {
      await grant(1000n);
      await spend(600n);
      for (const overrides of [
        { customerAccountId: 'nope' },
        { orderId: 'nope' },
        { amount: amount(0n) },
        { amount: amount(-5n) },
        { amount: money(5n, 'CHF') },
        { reasonCode: 'because' },
        { idempotencyKey: 'sys:internal-key' },
      ]) {
        expect(await give(100n, key('return'), overrides)).toMatchObject({
          ok: false,
          error: { code: 'validation.failed' },
        });
      }
      expect((await give(100n, key('return'), {}, customerCtx())).ok).toBe(false);
      expect((await give(100n, key('return'), {}, adminCtx())).ok).toBe(false);
      expect((await balance()).available).toEqual(amount(400n));
    });
  });

  describe('daily check of the books (marketing 3.1a2)', () => {
    const drift = (minor: bigint) => {
      const [id_, record] = [...wallet.balances.entries()][0]!;
      wallet.balances.set(id_, { ...record, availableMinor: record.availableMinor + minor });
      return id_;
    };

    it('finds nothing in good books, in every wallet state, and publishes nothing', async () => {
      expect(await dailyCheck()).toEqual(
        ok({ mismatches: [], journalsRead: 0, complete: true, readError: null }),
      );
      await open();
      await grant(1000n);
      await hold(300n);
      await settle('capture');
      expect(await dailyCheck()).toEqual(
        ok({ mismatches: [], journalsRead: 3, complete: true, readError: null }),
      );
      await turn('frozen', 'maintenance');
      expect(await dailyCheck()).toMatchObject({ ok: true, value: { mismatches: [] } });
      expect(outbox.events).toEqual([]);
    });

    it('names what disagrees and publishes one event with the count only; it repairs nothing', async () => {
      await open();
      await grant(1000n);
      const account = drift(7n);
      const before = snapshot();
      expect(await dailyCheck()).toMatchObject({
        ok: true,
        value: {
          complete: true,
          mismatches: [
            { check: 'postings-vs-available', subject: account, expected: 1007n, actual: 1000n },
            { check: 'lots-vs-available', subject: account, expected: 1007n, actual: 1000n },
          ],
        },
      });
      expect(snapshot()).toBe(before);
      expect(outbox.events).toHaveLength(1);
      expect(outbox.events[0]).toMatchObject({
        type: 'wallet.books-mismatched.v1',
        payload: { mismatches: 2 },
        marketId: code,
      });
    });

    it('reports at most 100 and says that journals were left', async () => {
      await open();
      await grant(1000n);
      const [journal] = wallet.journals;
      for (let n = 0; n < 150; n += 1) {
        wallet.journals.push({ ...journal!, id: id<'WalletJournal'>(0xf000 + n), postings: [] });
      }
      const result = await dailyCheck();
      expect(result.ok && result.value.mismatches).toHaveLength(100);
      expect(result).toMatchObject({ ok: true, value: { complete: false } });
      expect(outbox.events[0]!.payload).toEqual({ mismatches: 100 });
    });

    it('still reports what the balances showed when the journals cannot be read', async () => {
      await open();
      await grant(1000n);
      const account = drift(7n);
      const read = jest
        .spyOn(wallet, 'unbalancedJournals')
        .mockRejectedValue(new Error('statement timeout'));
      const result = await dailyCheck();
      read.mockRestore();
      expect(result).toMatchObject({
        ok: true,
        value: { complete: false, readError: 'Error', journalsRead: 0 },
      });
      expect(result.ok && result.value.mismatches.map((m) => m.subject)).toEqual([
        account,
        account,
      ]);
      expect(outbox.events[0]!.payload).toEqual({ mismatches: 2 });
      // The job writes its lines, then fails the run.
      const job = reconcileWalletJob({
        execute: () => Promise.resolve(result),
      } as unknown as ReconcileWallet);
      await expect(job.run(system as never)).rejects.toThrow('could not be read');
    });

    it('compares the same books for the nightly money checks, and tells nobody itself', async () => {
      await open();
      await grant(1000n);
      const account = drift(7n);
      const compare = (deadline: Temporal.Instant) =>
        new CompareWalletBooks(gate, deps).execute(system, { deadline });
      const later = clock.now().add({ minutes: 1 });
      expect(await compare(later)).toMatchObject({
        ok: true,
        value: {
          currency: deps.policy.settings(system.market)!.currency,
          complete: true,
          mismatches: [{ subject: account }, { subject: account }],
        },
      });
      expect(outbox.events).toEqual([]);
      // No time left: the journals are not read, and it does not say that all is well.
      expect(await compare(clock.now())).toMatchObject({
        ok: true,
        value: { complete: false, journalsRead: 0 },
      });
      const read = jest
        .spyOn(wallet, 'unbalancedJournals')
        .mockRejectedValue(new Error('statement timeout'));
      expect(await compare(later)).toMatchObject({ ok: true, value: { complete: false } });
      read.mockRestore();
    });

    it('is for the system only', async () => {
      const deadline = clock.now();
      for (const context of [customerCtx(), adminCtx()]) {
        expect((await new ReconcileWallet(gate, deps).execute(context, {})).ok).toBe(false);
        expect((await new CompareWalletBooks(gate, deps).execute(context, { deadline })).ok).toBe(
          false,
        );
      }
    });
  });

  // ---- the states in use ------------------------------------------------------------------

  describe('review hardening', () => {
    beforeEach(async () => {
      await open();
    });

    it('answers wallet.busy when the switch cannot be locked in time', async () => {
      deps = {
        ...deps,
        unitOfWork: {
          run: () => Promise.reject(new TransactionConflictError('55P03')),
        } as unknown as WalletDependencies['unitOfWork'],
      };
      expect(await turn('paused', 'maintenance')).toEqual(err({ code: 'wallet.busy' }));
    });

    it('keeps the sys: prefix for the keys the worker generates', async () => {
      const refused = err({
        code: 'validation.failed',
        fields: [{ path: 'idempotencyKey', code: 'format' }],
      });
      expect(await grant(10n, 'promo', 'sys:hold-expire:abcdef')).toEqual(refused);
      expect(await hold(10n, ORDER_1, 'sys:hold-expire:abcdef')).toEqual(refused);
      await grant(100n);
      await hold(50n, ORDER_1, 'caller-key-1');
      clock.advance(Temporal.Duration.from({ hours: 3 }));
      expect(await sweep()).toMatchObject({ ok: true, value: { expiredHolds: 1, failed: [] } });
      expect(
        wallet.journals.map((j) => j.idempotencyKey).filter((k) => k.startsWith('sys:')),
      ).toHaveLength(1);
    });

    it('refuses to capture a hold past its expiry, until the sweep releases it', async () => {
      await grant(500n);
      await hold(200n, ORDER_1, 'caller-key-1', 1);
      expect((await settle('capture', ORDER_1)).ok).toBe(true);
      await hold(100n, ORDER_2, 'caller-key-2', 1);
      clock.advance(Temporal.Duration.from({ hours: 2 }));
      expect(await settle('capture', ORDER_2)).toEqual(err({ code: 'wallet.hold-expired' }));
      expect((await settle('release', ORDER_2)).ok).toBe(true);
      expect(await settle('capture', ORDER_2)).toEqual(err({ code: 'wallet.hold-not-held' }));
    });

    it('answers a replayed placeHold with the hold as it is now', async () => {
      await grant(500n);
      const first = await hold(200n, ORDER_1, 'caller-key-1');
      expect(first).toMatchObject({ ok: true, value: { status: 'held' } });
      expect(await hold(200n, ORDER_1, 'caller-key-1')).toEqual(first);
      await settle('capture', ORDER_1);
      expect(await hold(200n, ORDER_1, 'caller-key-1')).toMatchObject({
        ok: true,
        value: { status: 'captured' },
      });
    });

    it('fails closed when the wallet is not in the Market currency', async () => {
      await grant(500n);
      for (const account of wallet.accounts.values()) {
        if (account.customer !== null)
          wallet.accounts.set(account.id, { ...account, currency: 'XXX' });
      }
      expect(await grant(10n)).toEqual(err({ code: 'wallet.unavailable' }));
      expect(await hold(10n, ORDER_1)).toEqual(err({ code: 'wallet.unavailable' }));
    });
  });

  describe('paused and frozen', () => {
    beforeEach(async () => {
      await open();
      await grant(1000n);
      await hold(300n, ORDER_1);
      await hold(200n, ORDER_2);
    });

    it('paused: no new grants or holds; existing holds still capture and release; reads work', async () => {
      await turn('paused', 'wind-down');
      expect(await grant(10n)).toEqual(err({ code: 'wallet.paused' }));
      expect(await hold(10n, id<'Order'>(0x103))).toEqual(err({ code: 'wallet.paused' }));
      expect((await settle('capture', ORDER_1)).ok).toBe(true);
      expect((await settle('release', ORDER_2)).ok).toBe(true);
      expect(await new ViewMyWallet(gate, deps).execute(customerCtx(), {})).toMatchObject({
        ok: true,
        value: { available: 700n, marketStatus: 'paused' },
      });
    });

    it('a retry with a known key gets its first answer after the switch changed; a new key meets the gate', async () => {
      const order3 = id<'Order'>(0x104);
      const first = {
        grant: await grant(50n, 'promo', 'replay-grant-1'),
        hold: await hold(40n, order3, 'replay-hold-1'),
        capture: await settle('capture', ORDER_1, 'replay-capture-1'),
        release: await settle('release', ORDER_2, 'replay-release-1'),
      };
      for (const result of Object.values(first)) expect(result.ok).toBe(true);
      const before = snapshot();
      await turn('paused', 'wind-down');
      expect(await grant(50n, 'promo', 'replay-grant-1')).toEqual(first.grant);
      expect(await hold(40n, order3, 'replay-hold-1')).toEqual(first.hold);
      expect(await settle('capture', ORDER_1, 'replay-capture-1')).toEqual(first.capture);
      expect(await settle('release', ORDER_2, 'replay-release-1')).toEqual(first.release);
      await turn('frozen', 'security-incident');
      expect(await grant(50n, 'promo', 'replay-grant-1')).toEqual(first.grant);
      expect(await hold(40n, order3, 'replay-hold-1')).toEqual(first.hold);
      expect(await settle('capture', ORDER_1, 'replay-capture-1')).toEqual(first.capture);
      expect(snapshot()).toBe(before);
      expect(await grant(50n, 'promo', 'replay-grant-2')).toEqual(err({ code: 'wallet.frozen' }));
      expect(await hold(40n, id<'Order'>(0x105), 'replay-hold-2')).toEqual(
        err({ code: 'wallet.frozen' }),
      );
      expect(await settle('capture', order3, 'replay-capture-2')).toEqual(
        err({ code: 'wallet.frozen' }),
      );
      expect(await dailyCheck()).toMatchObject({ ok: true, value: { mismatches: [] } });
    });

    it('frozen: no grants, holds or capture; release still works; reads work', async () => {
      await turn('frozen', 'security-incident');
      expect(await grant(10n)).toEqual(err({ code: 'wallet.frozen' }));
      expect(await hold(10n, id<'Order'>(0x103))).toEqual(err({ code: 'wallet.frozen' }));
      expect(await settle('capture', ORDER_1)).toEqual(err({ code: 'wallet.frozen' }));
      expect((await settle('release', ORDER_1)).ok).toBe(true);
      expect((await balance()).marketStatus).toBe('frozen');
      expect(await new ViewMyHistory(gate, deps).execute(customerCtx(), {})).toMatchObject({
        ok: true,
      });
    });

    it('hard rule 1: no switch change deletes or zeroes a balance or a lot', async () => {
      const before = snapshot();
      await turn('paused', 'wind-down');
      await turn('frozen', 'security-incident');
      await turn('active');
      await turn('paused', 'maintenance');
      expect(snapshot()).toBe(before);
    });
  });

  // ---- the worker sweeps ------------------------------------------------------------------

  describe('expiry sweeps', () => {
    it('release holds past their expiry, in active, paused and frozen alike (hard rules 2 and 3)', async () => {
      await open();
      await grant(1000n);
      await hold(300n, ORDER_1);
      await hold(200n, ORDER_2, key('hold'), 5);
      clock.advance(Temporal.Duration.from({ hours: 3 }));
      await turn('frozen', 'security-incident');
      expect(await sweep()).toMatchObject({
        ok: true,
        value: { expiredHolds: 1, expiredLots: 0, failed: [] },
      });
      expect(await balance()).toMatchObject({ available: amount(800n), held: amount(200n) });
      expect(wallet.holds.get([...wallet.holds.keys()][0]!)!.status).toBe('expired');
      await turn('paused', 'wind-down');
      clock.advance(Temporal.Duration.from({ hours: 3 }));
      expect(await sweep()).toMatchObject({ ok: true, value: { expiredHolds: 1 } });
      expect(await balance()).toMatchObject({ available: amount(1000n), held: amount(0n) });
      // Running again finds nothing, and the lots are back where they were.
      expect(await sweep()).toMatchObject({ ok: true, value: { expiredHolds: 0, expiredLots: 0 } });
      expect(lotsOf()).toEqual([['promo', 1000n]]);
    });

    it('does nothing while the wallet is off', async () => {
      await open();
      await grant(1000n);
      await hold(300n);
      await turn('paused', 'wind-down');
      setting.record = { ...setting.record!, status: 'off', reason: null };
      clock.advance(Temporal.Duration.from({ hours: 3 }));
      expect(await sweep()).toMatchObject({ ok: true, value: { expiredHolds: 0, expiredLots: 0 } });
      expect(wallet.holds.size).toBe(1);
      expect([...wallet.holds.values()][0]!.status).toBe('held');
    });

    it('expires promo lots past their expiry to breakage income, never refund credit', async () => {
      await open();
      await grant(600n, 'promo');
      await grant(400n, 'refund');
      clock.advance(Temporal.Duration.from({ hours: 24 * 31 * promoMonths + 24 }));
      expect(await sweep()).toMatchObject({ ok: true, value: { expiredLots: 1 } });
      expect(lotsOf()).toEqual([
        ['promo', 0n],
        ['refund', 400n],
      ]);
      expect((await balance()).available).toEqual(amount(400n));
      const expire = wallet.journals.find((j) => j.kind === 'expire')!;
      const breakage = [...wallet.accounts.values()].find((a) => a.kind === 'breakage_income')!;
      expect(expire.postings).toContainEqual({ accountId: breakage.id, amountMinor: 600n });
      expect(expire.postings.reduce((sum, p) => sum + p.amountMinor, 0n)).toBe(0n);
      // The lot and its history stay; a second run finds nothing.
      expect(wallet.lots.size).toBe(2);
      expect(await sweep()).toMatchObject({ ok: true, value: { expiredLots: 0 } });
    });

    it('credit held while its lot expires is expired once the hold is released', async () => {
      await open();
      await grant(600n, 'promo');
      await hold(250n);
      clock.advance(Temporal.Duration.from({ hours: 24 * 31 * promoMonths + 24 }));
      // The unheld 350 expires; the hold itself expired with the same clock jump.
      await sweep();
      expect((await balance()).available).toEqual(amount(0n));
      await sweep();
      expect(lotsOf()).toEqual([['promo', 0n]]);
      expect(await balance()).toMatchObject({ available: amount(0n), held: amount(0n) });
    });
  });

  // ---- customer reads ---------------------------------------------------------------------

  describe('the numbers an admin changed', () => {
    beforeEach(open);

    it('the balance cap holds from then on, and takes nothing from a customer above it', async () => {
      expect((await grant(cap)).ok).toBe(true);
      changed = { balanceCapMinor: cap - 100n };
      expect(await grant(1n)).toEqual(err({ code: 'wallet.cap-exceeded' }));
      expect((await balance()).available).toEqual(amount(cap));
      changed = { balanceCapMinor: cap + 1n };
      expect((await grant(1n)).ok).toBe(true);
    });

    it('the expiry of promo credit counts for the credit given after it', async () => {
      await grant(100n);
      changed = { promoExpiryMonths: promoMonths + 1 };
      await grant(200n);
      const start = T0.toZonedDateTimeISO(config.timezone);
      expect([...wallet.lots.values()].map(({ expiresAt }) => expiresAt)).toEqual([
        start.add({ months: promoMonths }).toInstant(),
        start.add({ months: promoMonths + 1 }).toInstant(),
      ]);
    });

    it('the days of "expiring soon" decide what the customer sees', async () => {
      await grant(100n);
      const [lot] = [...wallet.lots.values()];
      clock.set(lot!.expiresAt!.subtract({ hours: 24 * 10 }));
      const soon = async () => {
        const view = await new ViewMyWallet(gate, deps).execute(customerCtx(), {});
        if (!view.ok) throw new Error(view.error.code);
        return view.value.expiringSoon.length;
      };
      changed = { expiringSoonDays: 9 };
      expect(await soon()).toBe(0);
      changed = { expiringSoonDays: 11 };
      expect(await soon()).toBe(1);
    });

    it('the confirmation limit is what the customer is told', async () => {
      changed = { spendConfirmAboveMinor: 77n };
      expect(await new OwnSpendConfirmLimit(gate, deps).execute(customerCtx(), {})).toEqual(
        ok(amount(77n)),
      );
    });

    it('no credit moves while they cannot be read', async () => {
      deps = { ...deps, limits: { inForceAt: () => Promise.reject(new Error('down')) } };
      await expect(grant(100n)).rejects.toThrow('down');
      expect(wallet.journals).toHaveLength(0);
      expect(wallet.lots.size).toBe(0);
    });
  });

  describe('customer reads', () => {
    beforeEach(open);

    it('shows the balance and promo credit expiring soon, in the Market currency', async () => {
      await grant(500n, 'refund');
      await grant(700n, 'promo');
      const soon = config.wallet!.expiringSoonDays;
      const expiresAt = [...wallet.lots.values()].find((l) => l.source === 'promo')!.expiresAt!;
      clock.set(expiresAt.subtract({ hours: 24 * (soon - 1) }));
      const view = await new ViewMyWallet(gate, deps).execute(customerCtx(), {});
      expect(view).toMatchObject({
        ok: true,
        value: { currency, available: 1200n, held: 0n, marketStatus: 'active' },
      });
      // No Market has checkout with store credit switched on yet.
      expect(view.ok && view.value.spendsAtCheckout).toBe(false);
      expect(view.ok && view.value.expiringSoon.map((l) => l.amount)).toEqual([700n]);
    });

    it('lists only the customer own history, newest first', async () => {
      await grant(500n);
      await grant(300n, 'promo', key('grant'), OTHER_CUSTOMER);
      await hold(200n);
      const mine = await new ViewMyHistory(gate, deps).execute(customerCtx(), {});
      expect(mine.ok && mine.value.entries.map((e) => [e.kind, e.amount])).toEqual([
        ['hold', -200n],
        ['grant-promo', 500n],
      ]);
      const theirs = await new ViewMyHistory(gate, deps).execute(customerCtx(OTHER_CUSTOMER), {});
      expect(theirs.ok && theirs.value.entries.map((e) => e.amount)).toEqual([300n]);
    });

    it('never tells the order of a promo grant, which can be a friend they invited', async () => {
      const friendsOrder = id<'Order'>(0x1f);
      const given = await new GrantCredit(gate, deps).execute(system, {
        customerAccountId: CUSTOMER,
        source: 'promo',
        amount: amount(500n),
        reasonCode: 'referral',
        orderId: friendsOrder,
        idempotencyKey: key('grant'),
      });
      expect(given.ok).toBe(true);
      await hold(200n);
      const mine = await new ViewMyHistory(gate, deps).execute(customerCtx(), {});
      expect(mine.ok && mine.value.entries.map((e) => [e.kind, e.orderId])).toEqual([
        ['hold', ORDER_1],
        ['grant-promo', null],
      ]);
      expect(wallet.journals.map((journal) => journal.orderId)).toContain(friendsOrder);
    });

    it('refuses a bad page and any actor that is not a customer', async () => {
      expect(
        await new ViewMyHistory(gate, deps).execute(customerCtx(), { limit: 0 }),
      ).toMatchObject({
        ok: false,
        error: { code: 'validation.failed' },
      });
      expect(
        await new ViewMyHistory(gate, deps).execute(customerCtx(), { cursor: 'x' }),
      ).toMatchObject({
        ok: false,
        error: { code: 'validation.failed' },
      });
      expect(await new ViewMyWallet(gate, deps).execute(adminCtx(), {})).toEqual(
        err({ code: 'access.denied' }),
      );
      expect(await new ViewMyWallet(gate, deps).execute(system, {})).toMatchObject({ ok: false });
    });

    it('works in an acting-as session (support may look)', async () => {
      const context = customerCtx();
      const actingAs = {
        ...context,
        actor: { ...context.actor, actingAs: { adminAccountId: ADMIN } },
      } as unknown as CallContext;
      expect(await viewMyWallet(deps, actingAs)).toMatchObject({ ok: true });
    });
  });

  it('the admin balance read answers a platform admin only, not an acting-as session', async () => {
    await open();
    const read = new AdminBalanceOf(gate, deps);
    expect(await read.execute(adminCtx(), { customerAccountId: CUSTOMER })).toMatchObject({
      ok: true,
    });
    const actingAs = {
      ...adminCtx(),
      actor: { ...adminCtx().actor, actingAs: { adminAccountId: CUSTOMER } },
    } as unknown as CallContext;
    for (const context of [actingAs, system]) {
      expect(await read.execute(context, { customerAccountId: CUSTOMER })).toMatchObject({
        ok: false,
      });
    }
  });

  describe('the credit of many customers, for the admin Customers list', () => {
    const NEVER = id<'Account'>(0xc3);
    const credits = (context = adminCtx(), ids: readonly Id<'Account'>[] = [CUSTOMER, NEVER]) =>
      new AdminCustomerCreditsOf(gate, deps).execute(context, { customerAccountIds: ids });
    const withCredit = (limit = 10, context = adminCtx()) =>
      new AdminCustomersWithCreditOf(gate, deps).execute(context, { limit });
    const give = (customerAccountId: Id<'Account'>, idempotencyKey: string) =>
      new GrantCredit(gate, deps).execute(system, {
        customerAccountId,
        source: 'refund',
        amount: amount(100n),
        reasonCode: 'order-refund',
        idempotencyKey,
      });

    it('needs the key of the wallet credit', () => {
      for (const useCase of [AdminCustomerCreditsOf, AdminCustomersWithCreditOf]) {
        expect(useCase.access.rule).toEqual({
          kind: 'permissions',
          allOf: ['wallet.credit.view'],
        });
      }
    });

    it('answers what each can spend: a customer never granted credit holds zero', async () => {
      await open();
      expect((await give(CUSTOMER, 'credits-key-1')).ok).toBe(true);
      expect(await credits()).toEqual(
        ok({
          currency,
          availableMinor: new Map([
            [CUSTOMER, 100n],
            [NEVER, 0n],
          ]),
        }),
      );
      expect(await withCredit()).toEqual(ok({ customerAccountIds: [CUSTOMER], more: false }));
      expect((await give(OTHER_CUSTOMER, 'credits-key-2')).ok).toBe(true);
      expect(await withCredit(1)).toMatchObject({ value: { more: true } });
    });

    it('answers "off", not zeros, while the wallet of the Market is off', async () => {
      expect(await credits()).toEqual(err({ code: 'wallet.disabled' }));
      expect(await withCredit()).toEqual(err({ code: 'wallet.disabled' }));
    });

    it('refuses the system, a customer, an acting-as session and more than 500 customers', async () => {
      await open();
      const actingAs = {
        ...adminCtx(),
        actor: { ...adminCtx().actor, actingAs: { adminAccountId: CUSTOMER } },
      } as unknown as CallContext;
      for (const context of [system, customerCtx(), actingAs]) {
        expect(await credits(context)).toMatchObject({ ok: false });
        expect(await withCredit(10, context)).toMatchObject({ ok: false });
      }
      const many = Array.from({ length: 501 }, (_, n) => id<'Account'>(0x9000 + n));
      expect(await credits(adminCtx(), many)).toMatchObject({
        error: { code: 'validation.failed' },
      });
    });
  });

  describe('hold own credit (marketing 3.1)', () => {
    const holdOwn = (context: CallContext, extra: object = {}, orderId = ORDER_1) =>
      new HoldOwnCredit(gate, deps).execute(context, {
        orderId,
        amount: amount(300n),
        expiresAt: clock.now().add({ hours: 4 }),
        withoutPromo: false,
        idempotencyKey: `ordering:${orderId}:credit-hold`,
        ...extra,
      });

    const releaseOwn = (context: CallContext, orderId = ORDER_1) =>
      new ReleaseOwnCredit(gate, deps).execute(context, {
        orderId,
        idempotencyKey: `ordering:${orderId}:credit-release`,
      });
    const spendable = (context = customerCtx()) =>
      new OwnSpendableCredit(gate, deps).execute(context, {});

    it('gives the held credit back, and the system may repeat it with the same key', async () => {
      await open();
      expect((await grant(500n)).ok).toBe(true);
      expect((await holdOwn(customerCtx())).ok).toBe(true);
      expect(await releaseOwn(customerCtx(OTHER_CUSTOMER))).toMatchObject({
        error: { code: 'wallet.not-found' },
      });
      expect(await releaseOwn(customerCtx())).toMatchObject({ ok: true });
      expect(await settle('release', ORDER_1, `ordering:${ORDER_1}:credit-release`)).toMatchObject({
        ok: true,
        value: { status: 'released' },
      });
      expect(await balance()).toMatchObject({ available: amount(500n), held: amount(0n) });
    });

    it('answers what a hold could take: never expired credit, and nothing in a stopped wallet', async () => {
      await open();
      expect(await spendable()).toEqual(
        ok({ spendable: amount(0n), withoutPromo: amount(0n), held: amount(0n) }),
      );
      expect((await grant(500n)).ok).toBe(true);
      expect((await grant(200n, 'refund')).ok).toBe(true);
      expect((await holdOwn(customerCtx(), { amount: amount(100n) })).ok).toBe(true);
      expect(await spendable()).toEqual(
        ok({ spendable: amount(600n), withoutPromo: amount(200n), held: amount(100n) }),
      );
      clock.advance(Temporal.Duration.from({ hours: 24 * 800 }));
      expect(await spendable()).toMatchObject({ ok: true, value: { spendable: amount(200n) } });
      await open('paused');
      expect(await spendable()).toEqual(ok(null));
    });

    it('holds the session account credit, once per order', async () => {
      await open();
      expect((await grant(500n)).ok).toBe(true);
      expect(await holdOwn(customerCtx())).toMatchObject({ ok: true, value: { status: 'held' } });
      expect(await holdOwn(customerCtx())).toMatchObject({ ok: true, value: { status: 'held' } });
      expect(await balance()).toMatchObject({ available: amount(200n), held: amount(300n) });
      expect(await holdOwn(customerCtx(), {}, ORDER_2)).toEqual(
        err({ code: 'wallet.insufficient-funds' }),
      );
    });

    it('takes no promo credit for a hold without it, and gives it back to the same credit (R7)', async () => {
      await open();
      expect((await grant(500n)).ok).toBe(true);
      expect((await grant(200n, 'refund')).ok).toBe(true);
      const asked = { withoutPromo: true };
      expect(await holdOwn(customerCtx(), asked)).toEqual(
        err({ code: 'wallet.insufficient-funds' }),
      );
      expect(await balance()).toMatchObject({ available: amount(700n), held: amount(0n) });
      const request = { ...asked, amount: amount(200n) };
      expect((await holdOwn(customerCtx(), request)).ok).toBe(true);
      expect(await spendable()).toMatchObject({
        value: { spendable: amount(500n), withoutPromo: amount(0n) },
      });
      // The same key names one request: with or without promo credit are two.
      expect((await holdOwn(customerCtx(), request)).ok).toBe(true);
      expect(await holdOwn(customerCtx(), { amount: amount(200n) })).toEqual(
        err({ code: 'idempotency.key-reused' }),
      );
      expect((await releaseOwn(customerCtx())).ok).toBe(true);
      expect(await spendable()).toMatchObject({ value: { withoutPromo: amount(200n) } });
      expect(await holdOwn(customerCtx(), { withoutPromo: 'yes' }, ORDER_2)).toEqual(
        err({ code: 'validation.failed', fields: [{ path: 'withoutPromo', code: 'type' }] }),
      );
    });

    it('ignores an account in the request: only the session decides whose credit is spent', async () => {
      await open();
      expect((await grant(500n, 'promo', key('grant'), OTHER_CUSTOMER)).ok).toBe(true);
      expect(await holdOwn(customerCtx(), { customerAccountId: OTHER_CUSTOMER })).toEqual(
        err({ code: 'wallet.insufficient-funds' }),
      );
    });

    it('refuses the system and an admin', async () => {
      await open();
      expect((await grant(500n)).ok).toBe(true);
      for (const context of [system, adminCtx()]) {
        expect(await holdOwn(context)).toMatchObject({ error: { code: 'access.denied' } });
        expect(await releaseOwn(context)).toMatchObject({ error: { code: 'access.denied' } });
        expect(await spendable(context)).toMatchObject({ error: { code: 'access.denied' } });
      }
      expect(await balance()).toMatchObject({ available: amount(500n), held: amount(0n) });
    });

    it.each(['paused', 'frozen'] as const)('refuses while the wallet is %s', async (status) => {
      await open();
      expect((await grant(500n)).ok).toBe(true);
      await open(status);
      expect(await holdOwn(customerCtx())).toMatchObject({ ok: false });
      expect(await balance()).toMatchObject({ held: amount(0n) });
    });
  });

  describe('what a customer is told of their own credit (marketing 3.9)', () => {
    const page = { limit: 10, before: null };
    const year = { from: T0, to: T0.add({ hours: 1 }) };

    it('reads the caller only, in every state but off', async () => {
      const credit = new FakeOwnCredit();
      const list = (context: CallContext) =>
        new OwnCreditMovements(gate, { ...deps, credit }).execute(context, page);
      const spent = (context: CallContext) =>
        new OwnPromoCreditSpent(gate, { ...deps, credit }).execute(context, year);

      expect(await list(customerCtx())).toEqual(err({ code: 'wallet.disabled' }));
      expect(await spent(customerCtx())).toEqual(err({ code: 'wallet.disabled' }));
      expect(credit.asked).toEqual([]);
      for (const status of ['active', 'paused', 'frozen'] as const) {
        await open(status);
        expect(await list(customerCtx())).toEqual(ok([]));
        expect(await spent(customerCtx())).toEqual(ok(amount(700n)));
      }
      expect(new Set(credit.asked)).toEqual(new Set([CUSTOMER]));
      for (const other of [adminCtx(), system]) {
        expect(await list(other)).toMatchObject({ ok: false });
        expect(await spent(other)).toMatchObject({ ok: false });
      }
      const actingAs = {
        ...customerCtx(),
        actor: { ...customerCtx().actor, actingAs: { adminAccountId: ADMIN } },
      } as unknown as CallContext;
      expect(await ownCreditMovements({ ...deps, credit }, actingAs, page)).toEqual(
        err({ code: 'access.denied' }),
      );
    });

    it('refuses a page out of bounds and a window that ends before it starts', async () => {
      await open();
      const all = { ...deps, credit: new FakeOwnCredit() };
      for (const limit of [0, 101, 1.5]) {
        expect(
          await new OwnCreditMovements(gate, all).execute(customerCtx(), { limit, before: null }),
        ).toMatchObject({ ok: false, error: { code: 'validation.failed' } });
      }
      expect(
        await new OwnPromoCreditSpent(gate, all).execute(customerCtx(), { from: T0, to: T0 }),
      ).toMatchObject({ ok: false, error: { code: 'validation.failed' } });
    });
  });

  it('the facade passes the caller context unchanged to the use cases', async () => {
    await open();
    const credit = new FakeOwnCredit();
    const facade = new WalletFacadeImplementation(
      new GrantCredit(gate, deps),
      new PlaceHold(gate, deps),
      new CaptureHold(gate, deps),
      new ReleaseHold(gate, deps),
      new BalanceOf(gate, deps),
      new OwnBalanceOf(gate, deps),
      new AdminBalanceOf(gate, deps),
      new ClawBackCredit(gate, deps),
      new AdminCustomerCreditsOf(gate, deps),
      new AdminCustomersWithCreditOf(gate, deps),
      new ReturnCredit(gate, deps),
      new HoldOwnCredit(gate, deps),
      new ReleaseOwnCredit(gate, deps),
      new OwnSpendableCredit(gate, deps),
      new OwnCreditMovements(gate, { ...deps, credit }),
      new OwnPromoCreditSpent(gate, { ...deps, credit }),
      new OwnSpendConfirmLimit(gate, deps),
    );
    const granted = await facade.grantCredit(system, {
      customerAccountId: CUSTOMER,
      source: 'refund',
      amount: amount(100n),
      reasonCode: 'order-refund',
      idempotencyKey: 'facade-key-1',
    });
    expect(granted.ok).toBe(true);
    expect(await facade.balanceOf(system, CUSTOMER)).toMatchObject({
      ok: true,
      value: { available: amount(100n) },
    });
    expect(
      await facade.grantCredit(customerCtx(), {
        customerAccountId: CUSTOMER,
        source: 'refund',
        amount: amount(100n),
        reasonCode: 'order-refund',
        idempotencyKey: 'facade-key-2',
      }),
    ).toMatchObject({ ok: false, error: { code: 'access.denied' } });
    // The customer's own balance comes from the session, in any state; the system actor has none.
    expect(await facade.ownBalanceOf(customerCtx())).toMatchObject({
      ok: true,
      value: { available: amount(100n) },
    });
    expect(await facade.ownBalanceOf(system)).toMatchObject({
      ok: false,
      error: { code: 'access.denied' },
    });
  });
});
