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
import type { AccessDeclaration } from '../../../platform/authz';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { PLATFORM_TENANT_ID } from '../../../platform/market-context/tenant';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type { WorkQueueCountDependencies } from '../../../platform/work-queue/count-work-queue';
import type { WorkQueueCountQuery } from '../../../platform/work-queue/work-queue-count';
import { COMMISSION_PAYOUTS_EARNINGS_VIEW } from '../contracts/permissions';
import { sellerDeadlinePassedBefore, sellerDisputeDeadline } from '../domain/seller-dispute';
import { ConfigCommissionPolicy } from '../infrastructure/config-commission-policy';
import type { CommissionPayoutsWorkQueueCountReader } from './ports/work-queue-count.reader';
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
/** The Market's lead days in the seller's zone. */
const ruleIn = (market: MarketContext, zone: string) => ({
  leadDays: policy.settings(market)!.sellerDisputeLeadDays,
  zone,
});
const passedBefore = (market: MarketContext, zone = ZONE) =>
  sellerDeadlinePassedBefore(NOW, ruleIn(market, zone));
/** What the disputes task answers for COUNT: the seller's own deadline, not the bank's date. */
const ownCount = (market: MarketContext, zone = ZONE) => ({
  ...COUNT,
  oldestAt: sellerDisputeDeadline(COUNT.oldestAt, ruleIn(market, zone)),
});

let declarations: AccessDeclaration[];
let reads: Read[];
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
const record = (read: Read) => {
  reads.push(read);
  return failing ? Promise.reject(new Error('down')) : Promise.resolve(COUNT);
};
const admin = () => Promise.reject(new Error('not a seller count'));
const counts: CommissionPayoutsWorkQueueCountReader = {
  failedPayouts: admin,
  moneyDifferences: admin,
  payoutsToApprove: () => Promise.reject(new Error('not a seller count')),
  payoutHolds: admin,
  disputesDue: admin,
  disputesOpened: admin,
  sellerDisputesNeedingReply: (market, sellerId, before) =>
    record({ method: 'sellerDisputesNeedingReply', market, sellerId, times: [before] }),
  sellerPayoutHolds: (market, sellerId, staleBefore) =>
    record({ method: 'sellerPayoutHolds', market, sellerId, times: [staleBefore] }),
};
const USE_CASES = [
  {
    method: 'sellerDisputesNeedingReply',
    make: (deps: Deps) => new CountSellerDisputesNeedingReply(gate, deps),
    key: COMMISSION_PAYOUTS_EARNINGS_VIEW.key,
    notApproved: 'allow',
    times: (market: MarketContext) => [passedBefore(market)],
    answer: (market: MarketContext) => ownCount(market),
  },
  {
    method: 'sellerPayoutHolds',
    make: (deps: Deps) => new CountSellerPayoutHolds(gate, deps),
    key: COMMISSION_PAYOUTS_EARNINGS_VIEW.key,
    notApproved: 'allow',
    times: () => [STALE],
    answer: () => COUNT,
  },
];

beforeEach(() => {
  declarations = [];
  reads = [];
  failing = false;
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
  const deps: Deps = { unitOfWork, counts, policy, access };
  const query = (signal: AbortSignal = new AbortController().signal): WorkQueueCountQuery => ({
    now: NOW,
    staleBefore: STALE,
    signal,
  });

  describe.each(USE_CASES)('$method', ({ method, make, key, notApproved, times, answer }) => {
    const useCase = make(deps);

    it("counts behind its key for the session's seller only", async () => {
      expect(await useCase.execute(actor('seller'), query())).toEqual(ok(answer(market)));
      expect(declarations).toEqual([
        expect.objectContaining({
          rule: { kind: 'permissions', allOf: [key] },
          whenSellerNotApproved: notApproved,
        }),
      ]);
      expect(reads).toEqual([{ method, market, sellerId: SELLER, times: times(market) }]);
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
      expect(answered.ok && answered.value.oldestAt?.equals(COUNT.oldestAt)).toBe(false);
      expect(
        answered.ok && Temporal.Instant.compare(answered.value.oldestAt!, COUNT.oldestAt),
      ).toBe(-1);
    });

    it('counts in UTC when the zone cannot be read', async () => {
      const down = { zones: () => Promise.reject(new Error('sellers down')) };
      expect(await run({ access: down })).toEqual(ok(ownCount(market, 'UTC')));
      expect(reads[0]?.times).toEqual([passedBefore(market, 'UTC')]);
    });

    it('gives the count and no date in a Market without the setting', async () => {
      expect(await run({ policy: { settings: () => null, firstValues: () => null } })).toEqual(
        ok({ count: COUNT.count, overdue: 0, oldestAt: null }),
      );
    });
  });
});
