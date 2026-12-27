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
import { ScriptedAccess } from '../../../../test/support/commission-payouts-payout-fakes';
import { MemoryMarketCommission } from '../../../../test/support/commission-payouts-fakes';
import type { AccessDeclaration } from '../../../platform/authz';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { PLATFORM_TENANT_ID } from '../../../platform/market-context/tenant';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type { WorkQueueCountDependencies } from '../../../platform/work-queue/count-work-queue';
import type { WorkQueueCountQuery } from '../../../platform/work-queue/work-queue-count';
import { COMMISSION_PAYOUTS_EARNINGS_VIEW } from '../contracts/permissions';
import { sellerDisputeDeadline } from '../domain/seller-dispute';
import { ConfigCommissionPolicy } from '../infrastructure/config-commission-policy';
import { MarketCommissionReader } from './market-commission-reader';
import type {
  CommissionPayoutsWorkQueueCountReader,
  SellerDisputeDates,
} from './ports/work-queue-count.reader';
import type { SellerDeadlineDependencies } from './seller-deadline-rule';
import { CountSellerDisputesNeedingReply } from './use-cases/count-seller-disputes-needing-reply.use-case';
import { CountSellerPayoutHolds } from './use-cases/count-seller-payout-holds.use-case';
import { FakeTaxTopics } from '../../../../test/support/fake-tax-topics';

// The commission-payouts seller tasks of the dashboard (dashboards upgrade, phase 1, PR 6), on both Market
// fixtures: each use case's key and seller-state answer, the session's seller passed to the
// reader (never another), a customer and an admin acting as themselves refused before any read,
// and `access.unavailable` once the dashboard stopped waiting or the store fails.

type Deps = WorkQueueCountDependencies<CommissionPayoutsWorkQueueCountReader> &
  SellerDeadlineDependencies;
type Read = { method: string; market: MarketContext; sellerId: Id<'Seller'>; times: unknown[] };

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const NOW = Temporal.Instant.from('2026-11-22T01:00:00Z');
const STALE = NOW.subtract({ hours: 48 });
const COUNT = { count: 1, overdue: 0, oldestAt: NOW.subtract({ hours: 5 }) };
const SELLER = id<'Seller'>(0xa3);
const ZONE = 'Pacific/Auckland';
const policy = new ConfigCommissionPolicy(markets, new FakeTaxTopics());
const stored = new MemoryMarketCommission();
const marketCommission = new MarketCommissionReader(policy, stored);
/** The bank's date of the one dispute, and the lead days it was opened with. */
const BANK = NOW.add({ hours: 24 * 10 });
const DATES: SellerDisputeDates = { evidenceDueBy: BANK, leadDays: 5, count: 1 };
/** What the disputes task answers for DATES: the seller's own deadline, not the bank's date. */
const ownCount = (zone = ZONE, leadDays = 5) => ({
  count: 1,
  overdue: 0,
  oldestAt: sellerDisputeDeadline(BANK, { leadDays, zone }),
});

let declarations: AccessDeclaration[];
let reads: Read[];
let failing: boolean;
let dates: readonly SellerDisputeDates[];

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
const record = <T>(read: Read, answer: T) => {
  reads.push(read);
  return failing ? Promise.reject(new Error('down')) : Promise.resolve(answer);
};
const admin = () => Promise.reject(new Error('not a seller count'));
const counts: CommissionPayoutsWorkQueueCountReader = {
  failedPayouts: admin,
  moneyDifferences: admin,
  payoutsToApprove: () => Promise.reject(new Error('not a seller count')),
  payoutHolds: admin,
  disputesDue: admin,
  disputesOpened: admin,
  sellerDisputesNeedingReply: (market, sellerId) =>
    record({ method: 'sellerDisputesNeedingReply', market, sellerId, times: [] }, dates),
  sellerPayoutHolds: (market, sellerId, staleBefore) =>
    record({ method: 'sellerPayoutHolds', market, sellerId, times: [staleBefore] }, COUNT),
};
const USE_CASES = [
  {
    method: 'sellerDisputesNeedingReply',
    make: (deps: Deps) => new CountSellerDisputesNeedingReply(gate, deps),
    key: COMMISSION_PAYOUTS_EARNINGS_VIEW.key,
    notApproved: 'allow',
    times: [],
    answer: ownCount(),
  },
  {
    method: 'sellerPayoutHolds',
    make: (deps: Deps) => new CountSellerPayoutHolds(gate, deps),
    key: COMMISSION_PAYOUTS_EARNINGS_VIEW.key,
    notApproved: 'allow',
    times: [STALE],
    answer: COUNT,
  },
];

beforeEach(() => {
  declarations = [];
  reads = [];
  failing = false;
  dates = [DATES];
  stored.leadDays = [];
});

describe.each(TEST_MARKETS)('commission-payouts seller tasks in market %s', (code) => {
  const market = testMarketContext(code, PLATFORM_TENANT_ID);
  const actor = (population: 'admin' | 'seller' | 'customer', sellerId = SELLER): CallContext =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId: id(0xa1),
        sessionId: id(0xa2),
        sellerId: population === 'seller' ? sellerId : null,
      }),
    );
  const access = new ScriptedAccess();
  for (const seller of [SELLER, id<'Seller'>(0xb3)])
    access.zonesBySeller.set(seller, { zone: ZONE, provisional: false });
  const deps: Deps = { unitOfWork, counts, marketCommission, access };
  const query = (signal: AbortSignal = new AbortController().signal): WorkQueueCountQuery => ({
    now: NOW,
    staleBefore: STALE,
    signal,
  });

  describe.each(USE_CASES)('$method', ({ method, make, key, notApproved, times, answer }) => {
    const useCase = make(deps);

    it("counts behind its key for the session's seller only", async () => {
      expect(await useCase.execute(actor('seller'), query())).toEqual(ok(answer));
      expect(declarations).toEqual([
        expect.objectContaining({
          rule: { kind: 'permissions', allOf: [key] },
          whenSellerNotApproved: notApproved,
        }),
      ]);
      expect(reads).toEqual([{ method, market, sellerId: SELLER, times }]);
      const other = id<'Seller'>(0xb3);
      await useCase.execute(actor('seller', other), query());
      expect(reads[1]?.sellerId).toBe(other);
    });

    it('refuses a customer and an admin acting as themselves, before any read', async () => {
      expect(await useCase.execute(actor('customer'), query())).toEqual(
        err({ code: 'access.denied' }),
      );
      expect(await useCase.execute(actor('admin'), query())).toEqual(
        err({ code: 'access.denied' }),
      );
      expect(reads).toHaveLength(0);
    });

    it('answers access.unavailable once the dashboard stopped waiting, or the store fails', async () => {
      const stopped = new AbortController();
      stopped.abort();
      expect(await useCase.execute(actor('seller'), query(stopped.signal))).toEqual(
        err({ code: 'access.unavailable' }),
      );
      expect(reads).toHaveLength(0);
      failing = true;
      expect(await useCase.execute(actor('seller'), query())).toEqual(
        err({ code: 'access.unavailable' }),
      );
    });
  });

  describe("the disputes task and the bank's date", () => {
    const run = (changed: Partial<Deps>) =>
      new CountSellerDisputesNeedingReply(gate, { ...deps, ...changed }).execute(
        actor('seller'),
        query(),
      );

    it("never answers the bank's own date", async () => {
      const answered = await run({});
      expect(answered.ok && Temporal.Instant.compare(answered.value.oldestAt!, BANK)).toBe(-1);
    });

    it('counts in UTC when the zone cannot be read', async () => {
      const down = { zones: () => Promise.reject(new Error('sellers down')) };
      expect(await run({ access: down })).toEqual(ok(ownCount('UTC')));
    });

    it('gives the count and no date in a Market without the setting', async () => {
      dates = [{ ...DATES, leadDays: null }];
      const noSetting = { settings: () => null, firstValues: () => null };
      const none = new MarketCommissionReader(noSetting, stored);
      expect(await run({ marketCommission: none })).toEqual(
        ok({ count: 1, overdue: 0, oldestAt: null }),
      );
    });

    it('works out every dispute with its own lead days, whatever is in force now', async () => {
      const first = policy.firstValues(market)!.disputeLeadDays;
      stored.leadDays = [
        { startsAt: null, value: first },
        { startsAt: NOW.subtract({ hours: 1 }), value: 14 },
      ];
      // Ten days to the bank's date: past with 14 lead days, not yet with 5 or the first value.
      dates = [
        { evidenceDueBy: BANK, leadDays: 14, count: 2 },
        { evidenceDueBy: BANK, leadDays: 5, count: 3 },
        { evidenceDueBy: BANK, leadDays: null, count: 1 },
        { evidenceDueBy: null, leadDays: 14, count: 1 },
      ];
      const oldestAt = sellerDisputeDeadline(BANK, { leadDays: 14, zone: ZONE });
      expect(await run({})).toEqual(ok({ count: 7, overdue: 2, oldestAt }));
      dates = [{ evidenceDueBy: BANK, leadDays: null, count: 1 }];
      expect(await run({})).toEqual(ok(ownCount(ZONE, first)));
    });

    it('is overdue from the second after the deadline, not at it', async () => {
      const at = (now: Temporal.Instant) =>
        new CountSellerDisputesNeedingReply(gate, deps).execute(actor('seller'), {
          ...query(),
          now,
        });
      const { oldestAt } = ownCount();
      expect(await at(oldestAt)).toMatchObject({ value: { overdue: 0 } });
      expect(await at(oldestAt.add({ seconds: 1 }))).toMatchObject({ value: { overdue: 1 } });
    });
  });
});
