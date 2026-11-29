import { err, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { MemoryRefundLimits, OrderingAuditWriter } from '../../../../test/support/ordering-fakes';
import { testOrderingPolicy } from '../../../../test/support/ordering-policy';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { FakeStepUp } from '../../../../test/support/reviews-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import type { AccessDecision } from '../../../platform/authz';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { ORDERING_STEP_UP_ACTIONS } from '../contracts/step-up';
import type { RefundLimitsDependencies } from './refund-limits-flow';
import { AdminRemoveRefundLimit } from './use-cases/admin-remove-refund-limit.use-case';
import { AdminSetRefundLimit } from './use-cases/admin-set-refund-limit.use-case';

// BUG-006 (test G-07): every change to a cap on seller refunds (the Market default, a seller's
// own, removing a seller's own) spends a fresh admin two-step code in the unit of the change, on
// both Market fixtures. Without one nothing is written or audited.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const ADMIN = id<'Account'>(0xad);
const SELLER = id<'Seller'>(0x5e);
const ACTION = 'ordering.refund-limits.change';

describe('the step-up action', () => {
  it('is an admin action that always asks for a code and cannot be switched off', () => {
    expect(ORDERING_STEP_UP_ACTIONS.find((a) => a.key === ACTION)).toEqual({
      key: ACTION,
      defaultRequired: true,
      locked: true,
      audience: 'admin',
    });
  });
});

describe.each([['AU'], ['ZZ']] as const)('refund-limit changes in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const currency = markets.get(market.marketId).defaultCurrency;

  let allowed: boolean;
  let stepUp: FakeStepUp;
  let store: MemoryRefundLimits;
  let audit: OrderingAuditWriter;
  let deps: RefundLimitsDependencies;
  let gate: ReturnType<typeof createUseCaseGate>;

  const adminCtx = (): CallContext =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'admin',
        accountId: ADMIN,
        sessionId: id<'Session'>(0x62),
        sellerId: null,
      }),
      'refund-limits-admin-abcd',
    );
  const set = (input: object, context: CallContext = adminCtx()) =>
    new AdminSetRefundLimit(gate, deps).execute(context, {
      sellerId: null,
      maxCount: 3,
      maxAmount: '5000',
      expectedVersion: 0,
      ...input,
    });
  const remove = (expectedVersion: number) =>
    new AdminRemoveRefundLimit(gate, deps).execute(adminCtx(), {
      sellerId: SELLER,
      expectedVersion,
    });

  beforeEach(() => {
    allowed = true;
    gate = createUseCaseGate(markets, {
      check: (): Promise<AccessDecision> =>
        Promise.resolve(
          allowed ? { allowed: true } : { allowed: false, denial: { code: 'access.denied' } },
        ),
    });
    const clock = new FixedClock(Temporal.Instant.from('2026-11-29T01:00:00Z'));
    stepUp = new FakeStepUp();
    store = new MemoryRefundLimits();
    audit = new OrderingAuditWriter();
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      refunds: store.repository,
      policy: testOrderingPolicy(markets),
      audit,
      ids: new SequenceIdGenerator(clock),
      clock,
      stepUp,
    };
  });

  it('refuses the Market default without a fresh code, writing nothing', async () => {
    stepUp.proofs = 0;
    expect(await set({})).toEqual(err({ code: 'second-factor.required', actionKey: ACTION }));
    expect(store.rows.size).toBe(0);
    expect(audit.rows).toEqual([]);
  });

  it('refuses a seller own cap without a fresh code, writing nothing', async () => {
    stepUp.proofs = 0;
    expect(await set({ sellerId: SELLER })).toEqual(
      err({ code: 'second-factor.required', actionKey: ACTION }),
    );
    expect(store.rows.size).toBe(0);
    expect(audit.rows).toEqual([]);
  });

  it('sets the Market default with a fresh code, spends it once and names it in the audit', async () => {
    const saved = await set({});
    expect(saved.ok && saved.value.marketDefault).toMatchObject({
      maxCount: 3,
      maxAmount: { amount: 5000n, currency },
      version: 1,
    });
    expect(stepUp.spent).toEqual([ACTION]);
    expect(audit.rows).toHaveLength(1);
    expect(audit.rows[0]).toMatchObject({
      action: 'ordering.refund-limit.set',
      after: {
        scope: 'market',
        version: 1,
        stepUpSessionId: '0198a000-0000-7000-8000-0000000000aa',
        stepUpVerifiedAt: Temporal.Instant.from('2026-11-01T00:00:00Z'),
      },
    });
  });

  it('spends one code per change: a second change needs a new one', async () => {
    stepUp.proofs = 1;
    expect((await set({})).ok).toBe(true);
    expect(await set({ maxCount: 4, expectedVersion: 1 })).toEqual(
      err({ code: 'second-factor.required', actionKey: ACTION }),
    );
    expect(store.rows.get('default')?.maxCount).toBe(3);
    expect(audit.rows).toHaveLength(1);
  });

  it('removes a seller own cap only with a fresh code', async () => {
    expect((await set({ sellerId: SELLER })).ok).toBe(true);
    stepUp.proofs = 0;
    expect(await remove(1)).toEqual(err({ code: 'second-factor.required', actionKey: ACTION }));
    expect(store.rows.has(SELLER)).toBe(true);
    stepUp.proofs = 1;
    const removed = await remove(1);
    expect(removed.ok && removed.value).toMatchObject({ own: null });
    expect(stepUp.spent).toEqual([ACTION, ACTION]);
    expect(audit.rows.map((r) => r.action)).toEqual([
      'ordering.refund-limit.set',
      'ordering.refund-limit.removed',
    ]);
    expect(audit.rows[1]).toMatchObject({
      after: { stepUpSessionId: '0198a000-0000-7000-8000-0000000000aa' },
    });
  });

  it('spends no code on a refused input, a stale version or a caller without the key', async () => {
    expect((await set({ maxCount: 0 })).ok).toBe(false);
    expect(await set({ expectedVersion: 3 })).toEqual(err({ code: 'conflict.retry' }));
    allowed = false;
    expect(await set({})).toEqual(err({ code: 'access.denied' }));
    expect(stepUp.spent).toEqual([]);
  });

  it('refuses an acting-as session before any code is spent, for a set and a removal', async () => {
    expect((await set({ sellerId: SELLER })).ok).toBe(true);
    const actingAs = {
      ...adminCtx(),
      actor: { ...adminCtx().actor, actingAs: { adminAccountId: ADMIN } },
    } as unknown as CallContext;
    expect(await set({}, actingAs)).toEqual(err({ code: 'access.denied' }));
    expect(
      await new AdminRemoveRefundLimit(gate, deps).execute(actingAs, {
        sellerId: SELLER,
        expectedVersion: 1,
      }),
    ).toEqual(err({ code: 'access.denied' }));
    expect(stepUp.spent).toEqual([ACTION]);
    expect(store.rows.has(SELLER)).toBe(true);
  });

  it('passes an admin without an enrolled second factor on to enrol, writing nothing', async () => {
    deps = {
      ...deps,
      stepUp: {
        consume: (_context, actionKey) =>
          Promise.resolve(err({ code: 'second-factor.enrolment-required', actionKey } as const)),
      },
    };
    expect(await set({})).toEqual(
      err({ code: 'second-factor.enrolment-required', actionKey: ACTION }),
    );
    expect(store.rows.size).toBe(0);
    expect(audit.rows).toEqual([]);
  });

  it('answers a step-up the identity side could not check as unavailable, writing nothing', async () => {
    deps = {
      ...deps,
      stepUp: { consume: () => Promise.resolve(err({ code: 'access.unavailable' } as const)) },
    };
    expect(await set({})).toEqual(err({ code: 'access.unavailable' }));
    expect(store.rows.size).toBe(0);
  });
});
