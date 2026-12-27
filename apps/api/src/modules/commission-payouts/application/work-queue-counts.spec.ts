import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import {
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import {
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
  TEST_MARKETS,
} from '../../../../test/support/test-config';
import type { AccessDeclaration } from '../../../platform/authz';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { PLATFORM_TENANT_ID } from '../../../platform/market-context/tenant';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type { WorkQueueCountDependencies } from '../../../platform/work-queue/count-work-queue';
import type { WorkQueueCountQuery } from '../../../platform/work-queue/work-queue-count';
import {
  COMMISSION_PAYOUTS_DISPUTE_VIEW,
  COMMISSION_PAYOUTS_MONEY_CHECK_VIEW,
  COMMISSION_PAYOUTS_PAYOUT_VIEW,
  COMMISSION_PAYOUTS_SETTLEMENT_VIEW,
} from '../contracts/permissions';
import type { CommissionPayoutsWorkQueueCountReader } from './ports/work-queue-count.reader';
import { CountDisputesDue } from './use-cases/count-disputes-due.use-case';
import { CountMoneyDifferences } from './use-cases/count-money-differences.use-case';
import { CountFailedPayouts } from './use-cases/count-failed-payouts.use-case';
import { CountPayoutsToApprove } from './use-cases/count-payouts-to-approve.use-case';
import { CountPayoutHolds } from './use-cases/count-payout-holds.use-case';
import { CountDisputesOpened } from './use-cases/count-disputes-opened.use-case';

// The commission-payouts counts of the dashboard's work queue (dashboards upgrade, phase 1), on both Market
// fixtures: each use case's key, platform admins only, the query's times passed to the reader in
// the caller's Market, and `access.unavailable` once the dashboard stopped waiting or the store
// fails.

type Deps = WorkQueueCountDependencies<CommissionPayoutsWorkQueueCountReader>;

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const NOW = Temporal.Instant.from('2026-11-22T01:00:00Z');
const STALE = NOW.subtract({ hours: 48 });
const COUNT = { count: 3, overdue: 1, oldestAt: NOW.subtract({ hours: 50 }) };

let declarations: AccessDeclaration[];
let reads: { method: string; market: MarketContext; times: Temporal.Instant[] }[];
let failing: boolean;

const gate = createUseCaseGate(markets, {
  check: (_context, declaration) => {
    declarations.push(declaration);
    return Promise.resolve({ allowed: true as const });
  },
});
const unitOfWork = {
  run: (_market: MarketContext, work: () => Promise<unknown>, options?: { readOnly?: boolean }) => {
    if (options?.readOnly !== true) throw new Error('expected a read-only unit');
    return work();
  },
} as unknown as UnitOfWork;
const record = (method: string, market: MarketContext, times: Temporal.Instant[]) => {
  reads.push({ method, market, times });
  return failing ? Promise.reject(new Error('down')) : Promise.resolve(COUNT);
};
const counts: CommissionPayoutsWorkQueueCountReader = {
  failedPayouts: (m, now, staleBefore) => record('failedPayouts', m, [now, staleBefore]),
  moneyDifferences: (m, staleBefore) => record('moneyDifferences', m, [staleBefore]),
  payoutsToApprove: (m, now, staleBefore) => record('payoutsToApprove', m, [now, staleBefore]),
  payoutHolds: (m, now, staleBefore) => record('payoutHolds', m, [now, staleBefore]),
  disputesDue: (m, now) => record('disputesDue', m, [now]),
  // The seller tasks have their own spec (seller-work-queue-counts.spec.ts).
  sellerDisputesNeedingReply: () => Promise.reject(new Error('not an admin count')),
  sellerPayoutHolds: () => Promise.reject(new Error('not an admin count')),
  disputesOpened: (m, from, to) => {
    reads.push({ method: 'disputesOpened', market: m, times: [from, to] });
    return failing ? Promise.reject(new Error('down')) : Promise.resolve(4);
  },
};
const USE_CASES = [
  {
    method: 'failedPayouts',
    make: (deps: Deps) => new CountFailedPayouts(gate, deps),
    key: COMMISSION_PAYOUTS_PAYOUT_VIEW.key,
    times: [NOW, STALE],
  },
  {
    method: 'moneyDifferences',
    make: (deps: Deps) => new CountMoneyDifferences(gate, deps),
    key: COMMISSION_PAYOUTS_MONEY_CHECK_VIEW.key,
    times: [STALE],
  },
  {
    method: 'payoutsToApprove',
    make: (deps: Deps) => new CountPayoutsToApprove(gate, deps),
    key: COMMISSION_PAYOUTS_PAYOUT_VIEW.key,
    times: [NOW, STALE],
  },
  {
    method: 'payoutHolds',
    make: (deps: Deps) => new CountPayoutHolds(gate, deps),
    key: COMMISSION_PAYOUTS_SETTLEMENT_VIEW.key,
    times: [NOW, STALE],
  },
  {
    // Counted against each dispute's own deadline, so only `now` is passed.
    method: 'disputesDue',
    make: (deps: Deps) => new CountDisputesDue(gate, deps),
    key: COMMISSION_PAYOUTS_DISPUTE_VIEW.key,
    times: [NOW],
  },
];

beforeEach(() => {
  declarations = [];
  reads = [];
  failing = false;
});

describe.each(TEST_MARKETS)('commission-payouts work-queue counts in market %s', (code) => {
  const market = testMarketContext(code, PLATFORM_TENANT_ID);
  const actor = (population: 'admin' | 'seller'): CallContext =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId: id(0xa1),
        sessionId: id(0xa2),
        sellerId: population === 'seller' ? id(0xa3) : null,
      }),
    );
  /** The admin acting as a seller (Login as Seller): never a platform-wide count. */
  const actingAs = (): CallContext => {
    const own = actor('admin');
    return Object.assign(Object.create(Object.getPrototypeOf(own) as object) as object, own, {
      actor: { ...own.actor, actingAs: { sellerId: id(0xa4) } },
    });
  };
  const query = (signal: AbortSignal = new AbortController().signal): WorkQueueCountQuery => ({
    now: NOW,
    staleBefore: STALE,
    signal,
  });

  describe.each(USE_CASES)('$method', ({ method, make, key, times }) => {
    const useCase = make({ unitOfWork, counts });

    it("counts behind its key, with the times of the query, in the caller's Market", async () => {
      expect(await useCase.execute(actor('admin'), query())).toEqual(ok(COUNT));
      expect(declarations.map((d) => d.rule)).toEqual([{ kind: 'permissions', allOf: [key] }]);
      expect(reads).toEqual([{ method, market, times }]);
    });

    it('refuses a seller and an acting-as session, before any read', async () => {
      expect(await useCase.execute(actor('seller'), query())).toEqual(
        err({ code: 'access.denied' }),
      );
      expect(await useCase.execute(actingAs(), query())).toEqual(err({ code: 'access.denied' }));
      expect(reads).toHaveLength(0);
    });

    it('answers access.unavailable once the dashboard stopped waiting, or the store fails', async () => {
      const stopped = new AbortController();
      stopped.abort();
      expect(await useCase.execute(actor('admin'), query(stopped.signal))).toEqual(
        err({ code: 'access.unavailable' }),
      );
      expect(reads).toHaveLength(0);
      failing = true;
      expect(await useCase.execute(actor('admin'), query())).toEqual(
        err({ code: 'access.unavailable' }),
      );
    });
  });
});

describe.each(TEST_MARKETS)('commission-payouts disputes-opened count in market %s', (code) => {
  const market = testMarketContext(code, PLATFORM_TENANT_ID);
  const useCase = new CountDisputesOpened(gate, { unitOfWork, counts });
  const FROM = Temporal.Instant.from('2026-10-25T14:00:00Z');
  const TO = Temporal.Instant.from('2026-11-24T14:00:00Z');
  const actor = (population: 'admin' | 'seller'): CallContext =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId: id(0xa1),
        sessionId: id(0xa2),
        sellerId: population === 'seller' ? id(0xa3) : null,
      }),
    );
  const query = (signal: AbortSignal = new AbortController().signal) => ({
    from: FROM,
    to: TO,
    signal,
  });

  it("counts the window behind the dispute key, in the caller's Market", async () => {
    expect(await useCase.execute(actor('admin'), query())).toEqual(ok({ count: 4 }));
    expect(declarations.map((d) => d.rule)).toEqual([
      { kind: 'permissions', allOf: [COMMISSION_PAYOUTS_DISPUTE_VIEW.key] },
    ]);
    expect(reads).toEqual([{ method: 'disputesOpened', market, times: [FROM, TO] }]);
  });

  /** The admin acting as a seller (Login as Seller): never a platform-wide count. */
  const actingAs = (): CallContext => {
    const own = actor('admin');
    return Object.assign(Object.create(Object.getPrototypeOf(own) as object) as object, own, {
      actor: { ...own.actor, actingAs: { sellerId: id(0xa4) } },
    });
  };

  it('refuses a seller and an acting-as session before any read; unavailable when stopped or failing', async () => {
    expect(await useCase.execute(actor('seller'), query())).toEqual(err({ code: 'access.denied' }));
    expect(await useCase.execute(actingAs(), query())).toEqual(err({ code: 'access.denied' }));
    const stopped = new AbortController();
    stopped.abort();
    expect(await useCase.execute(actor('admin'), query(stopped.signal))).toEqual(
      err({ code: 'access.unavailable' }),
    );
    expect(reads).toHaveLength(0);
    failing = true;
    expect(await useCase.execute(actor('admin'), query())).toEqual(
      err({ code: 'access.unavailable' }),
    );
  });
});
