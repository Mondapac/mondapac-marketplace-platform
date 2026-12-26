import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import {
  changeTrailOf,
  FakeChangeActors,
  InMemoryAuditTrail,
} from '../../../../test/support/change-trail-fakes';
import { MemoryPaymentWindows } from '../../../../test/support/ordering-fakes';
import { testOrderingPolicy } from '../../../../test/support/ordering-policy';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { FakeStepUp } from '../../../../test/support/step-up-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { StoredPaymentWindow } from '../infrastructure/stored-payment-window.reader';
import type { PaymentWindowDependencies } from './payment-window-flow';
import { AdminSetPaymentWindow } from './use-cases/admin-set-payment-window.use-case';
import { AdminViewPaymentWindow } from './use-cases/admin-view-payment-window.use-case';

// The payment time limit as an admin setting, in memory, on both Market fixtures. What an order
// does with it is in ordering-use-cases.spec.ts; the table's own rules are in the database test.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2027-01-10T02:00:00Z');
const KEY = 'ordering.payment-window.change';
const REASON = 'Bank checks take longer than we thought';
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};

describe.each(['AU', 'ZZ'] as const)('the payment time limit in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const other = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');
  const by = (population: 'admin' | 'customer', target = market) =>
    testCallContext(
      target,
      testAuthenticatedActor(target, {
        population,
        accountId: id<'Account'>(0xad),
        sessionId: id<'Session'>(0x61),
        sellerId: null,
      }),
    );
  let allowed: boolean;
  let asked: string[];
  let windows: MemoryPaymentWindows;
  let audit: InMemoryAuditTrail;
  let stepUp: FakeStepUp;
  let view: AdminViewPaymentWindow;
  let change: AdminSetPaymentWindow;
  let reader: StoredPaymentWindow;

  beforeEach(() => {
    allowed = true;
    asked = [];
    const clock = new FixedClock(T0);
    windows = new MemoryPaymentWindows();
    audit = new InMemoryAuditTrail(clock);
    stepUp = new FakeStepUp();
    const unitOfWork = new FakeUnitOfWork();
    const gate = createUseCaseGate(markets, {
      check: (_context: unknown, keys: unknown) => {
        asked.push(JSON.stringify(keys));
        return Promise.resolve(allowed ? { allowed: true } : { allowed: false });
      },
    } as never);
    const deps: PaymentWindowDependencies = {
      unitOfWork,
      windows,
      policy: testOrderingPolicy(markets),
      audit,
      trail: changeTrailOf(unitOfWork, audit, new FakeChangeActors()),
      stepUp,
      clock,
    };
    view = new AdminViewPaymentWindow(gate, deps);
    change = new AdminSetPaymentWindow(gate, deps);
    reader = new StoredPaymentWindow(unitOfWork, windows);
  });
  const set = (input: object, context: CallContext = by('admin')) =>
    change.execute(context, { minutes: 45, reason: REASON, expectedVersion: 0, ...input });

  it('is 30 minutes until an admin changes it', async () => {
    expect(await view.execute(by('admin'), {})).toEqual({
      ok: true,
      value: {
        minutes: 30,
        version: 0,
        reason: null,
        stockHoldMinutes: markets.get(market.marketId).inventory!.reservationMinutes,
        lastChanged: null,
      },
    });
    expect(await reader.read(by('customer'))).toBe(30);
  });

  it('changes with a code for these minutes over that version, in this Market only', async () => {
    expect(await set({})).toMatchObject({
      ok: true,
      value: { minutes: 45, version: 1, reason: REASON, lastChanged: { byKind: 'member' } },
    });
    expect([stepUp.spent, stepUp.subjects]).toEqual([[KEY], ['45:0']]);
    expect(await reader.read(by('customer'))).toBe(45);
    expect(await reader.read(by('customer', other))).toBe(30);
    expect(audit.entries).toMatchObject([
      {
        action: 'ordering.payment-window.changed',
        targetId: 'payment-window',
        before: { minutes: 30, version: 0 },
        after: { minutes: 45, version: 1 },
      },
    ]);
    expect(JSON.stringify(audit.entries)).not.toContain(REASON);
  });

  it('changes nothing without the code, from an old version, or for the minutes it has', async () => {
    stepUp.proofs = 0;
    expect(await set({})).toEqual({
      ok: false,
      error: { code: 'second-factor.required', actionKey: KEY },
    });
    expect(await set({ minutes: 30 })).toMatchObject({ value: { minutes: 30, version: 0 } });
    expect(audit.entries).toEqual([]);
    stepUp.proofs = 5;
    await set({});
    expect(await set({ minutes: 20 })).toEqual({ ok: false, error: { code: 'conflict.retry' } });
    expect(await reader.read(by('customer'))).toBe(45);
  });

  it('takes 10 to 60 whole minutes with a reason', async () => {
    for (const minutes of [9, 61, 30.5, '30', null, undefined]) {
      expect(await set({ minutes })).toEqual({
        ok: false,
        error: { code: 'validation.failed', fields: [{ path: 'minutes', code: 'range' }] },
      });
    }
    expect(await set({ reason: 'short' })).toMatchObject({
      error: { fields: [{ path: 'reason', code: 'invalid' }] },
    });
    expect(await set({ expectedVersion: -1 })).toMatchObject({
      error: { fields: [{ path: 'expectedVersion', code: 'range' }] },
    });
    expect(stepUp.spent).toEqual([]);
    expect(await set({ minutes: 10 })).toMatchObject({ ok: true });
    expect(await set({ minutes: 60, expectedVersion: 1 })).toMatchObject({ ok: true });
  });

  it('is for an admin of their own session with the permission', async () => {
    const actor = { ...by('admin').actor, actingAs: { sellerId: id<'Seller'>(1) } };
    expect((await set({}, { ...by('admin'), actor } as CallContext)).ok).toBe(false);
    expect((await set({}, by('customer'))).ok).toBe(false);
    allowed = false;
    expect((await set({})).ok).toBe(false);
    expect((await view.execute(by('admin'), {})).ok).toBe(false);
    expect(asked.some((keys) => keys.includes('ordering.payment-window.manage'))).toBe(true);
    expect(asked.some((keys) => keys.includes('ordering.payment-window.view'))).toBe(true);
    expect(windows.rows.size).toBe(0);
  });

  it('tells "cannot be read" apart from "never set", also for a value nobody could set', async () => {
    windows.down = true;
    expect(await reader.read(by('customer'))).toBeNull();
    windows.down = false;
    windows.rows.set(market.marketId, [
      { minutes: 600, version: 1, reason: REASON, changedAt: T0 },
    ]);
    expect(await reader.read(by('customer'))).toBeNull();
  });
});
