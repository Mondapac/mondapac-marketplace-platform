import { Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, Id } from '@mondapac/shared-kernel';
import { FixedClock, testMarketContext } from '@mondapac/shared-kernel/testing';
import type { FactoryProvider } from '@nestjs/common';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  PROGRAM_POLICY,
  type ProgramLimitsPolicy,
} from '../src/modules/loyalty/application/ports/loyalty-policy';
import { POINTS_LIMIT_ADMIN } from '../src/modules/loyalty/application/ports/points-limit-admin';
import { ApprovePointsLimit } from '../src/modules/loyalty/application/use-cases/approve-points-limit.use-case';
import { CancelPointsLimit } from '../src/modules/loyalty/application/use-cases/cancel-points-limit.use-case';
import { ChangePointsLimit } from '../src/modules/loyalty/application/use-cases/change-points-limit.use-case';
import { ViewPointsLimitHistory } from '../src/modules/loyalty/application/use-cases/view-points-limit-history.use-case';
import { ViewPointsLimits } from '../src/modules/loyalty/application/use-cases/view-points-limits.use-case';
import { POINTS_LIMITS, type PointsLimit } from '../src/modules/loyalty/domain/points-limits';
import { ConfigLoyaltyPolicy } from '../src/modules/loyalty/infrastructure/config-loyalty-policy';
import { loyaltyInfrastructure } from '../src/modules/loyalty/infrastructure/loyalty-providers';
import { pointsLimitProviders } from '../src/modules/loyalty/infrastructure/points-limit-providers';
import { StoredLoyaltyPolicy } from '../src/modules/loyalty/infrastructure/stored-loyalty-policy';
import { ConfigPromotionsPolicy } from '../src/modules/promotions/infrastructure/config-promotions-policy';
import {
  approveLimit,
  cancelLimit,
  changeLimit,
  type LimitDependencies,
} from '../src/platform/dated-limits';
import { loadMarketConfigs } from '../src/platform/market-config/market-config';
import { MarketRegistry } from '../src/platform/market-config/market-registry';
import { MemoryLimits } from './support/dated-limits-fake';
import { limitAdmin, OMAR, SARA, wiredLimits } from './support/dated-limits-wiring';
import { FakeTaxTopics } from './support/fake-tax-topics';
import { FakeUnitOfWork } from './support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from './support/test-config';

// The limits of the points program as the application wires them, and as loyalty reads them: which
// direction waits or needs a second admin, what the audit log keeps, and that every limit reaches the
// rule it stands for. What the program and the corrections do with them is in their own specs.

const T0 = Temporal.Instant.from('2026-12-27T10:00:00Z');
const LATER = T0.add({ hours: 72 });
const REASON = 'Agreed with the finance team.';
const ACTION = 'loyalty.points-limit';
const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const STAFF: readonly string[] = [
  'correction-buyer-month',
  'correction-staff-month',
  'correction-max',
];
const WAITS_WHEN_LOWER: readonly string[] = ['min-delivery-points', 'min-plan-month-points'];

describe.each([['AU'], ['ZZ']] as const)('the limits of the points program in %s', (code) => {
  const market = testMarketContext(code, 'default');
  const { defaultCurrency: currency } = markets.get(market.marketId);
  const [sara, omar] = [limitAdmin(code), limitAdmin(code, OMAR)];
  const file = new ConfigLoyaltyPolicy(markets, new FakeTaxTopics()).program(market)!;
  let clock: FixedClock;
  let codes: string[];
  let entries: AuditEntry[];
  let deps: LimitDependencies<string>;

  beforeEach(() => {
    clock = new FixedClock(T0);
    codes = [];
    entries = [];
    deps = wiredLimits(pointsLimitProviders, POINTS_LIMIT_ADMIN, {
      markets,
      clock,
      codes,
      entries,
      settled: [SARA, OMAR],
    });
  });

  const fileAmount = (setting: string) => deps.fileAmount(market, setting)!;
  const ask = (setting: string, amount: bigint, followsId: Id<'LimitVersion'> | null = null) =>
    changeLimit(deps, sara, { setting, amount: amount.toString(), followsId, reason: REASON });
  const change = async (...asked: Parameters<typeof ask>) => {
    const result = await ask(...asked);
    if (!result.ok) throw new Error(`${asked[0]}: ${JSON.stringify(result.error)}`);
    return result.value;
  };

  it('starts from Market file values that fit the hard limits', () => {
    for (const { setting, min, max } of POINTS_LIMITS) {
      const amount = fileAmount(setting);
      expect([setting, amount >= min && amount <= max]).toEqual([setting, true]);
    }
  });

  it('makes the riskier direction wait, and asks a second admin for points by hand', async () => {
    for (const { setting } of POINTS_LIMITS) {
      const amount = fileAmount(setting);
      const riskier = WAITS_WHEN_LOWER.includes(setting) ? -1n : 1n;
      const safe = await change(setting, amount - riskier);
      expect(safe).toMatchObject({ setting, startsAt: T0, needsApproval: false });
      expect(await change(setting, amount, safe.id)).toMatchObject(
        STAFF.includes(setting)
          ? { setting, startsAt: null, needsApproval: true }
          : { setting, startsAt: LATER, needsApproval: false },
      );
    }
  });

  it.each(['correction-staff-month', 'correction-max'])(
    'keeps the month of a buyer at or below %s, which can still go below it',
    async (other) => {
      const buyer = fileAmount('correction-buyer-month');
      await change(other, buyer - 1n);
      expect(await ask('correction-buyer-month', buyer + 1n)).toMatchObject({
        error: { code: 'validation.failed', fields: [{ path: 'amount', code: 'order' }] },
      });
      await change('correction-buyer-month', buyer - 1n);
    },
  );

  it('starts a higher limit 72 hours after another admin approved it, and records each step', async () => {
    const amount = fileAmount('correction-staff-month');
    const { id } = await change('correction-staff-month', amount + 1n);
    expect(await approveLimit(deps, sara, { id })).toMatchObject({
      error: { code: 'limit.second-admin-required' },
    });
    clock.advance(Temporal.Duration.from({ hours: 5 }));
    const startsAt = LATER.add({ hours: 5 });
    expect(await approveLimit(deps, omar, { id })).toMatchObject({ ok: true, value: { startsAt } });
    expect((await cancelLimit(deps, sara, { id, reason: REASON })).ok).toBe(true);
    const inForce = { number: Number(amount) };
    const asked = { setting: 'correction-staff-month', number: Number(amount) + 1 };
    expect(entries.map(({ action, before, after }) => [action, before, after])).toMatchObject([
      [`${ACTION}.change`, inForce, { ...asked, needsApproval: true, reasonGiven: true }],
      [`${ACTION}.approve`, inForce, { ...asked, startsAt }],
      [`${ACTION}.cancel`, { ...asked, startsAt }, { ...inForce, reasonGiven: true }],
    ]);
    expect(codes).toEqual([
      `${ACTION}.change correction-staff-month:${amount + 1n}:file`,
      `${ACTION}.approve ${id}`,
      `${ACTION}.cancel ${id}`,
    ]);
  });

  it('records the most money of a reward as money of the Market', async () => {
    const amount = fileAmount('max-reward');
    await change('max-reward', amount - 1n);
    expect(entries[0]).toMatchObject({
      before: { money: { amount, currency } },
      after: { setting: 'max-reward', money: { amount: amount - 1n, currency } },
    });
  });

  it('stops a coupon of a reward in promotions only above the hard maximum', () => {
    const settings = new ConfigPromotionsPolicy(markets, new FakeTaxTopics()).settings(market);
    const hard = POINTS_LIMITS.find(({ setting }) => setting === 'max-reward')!.max;
    expect(settings?.pointsRewardMaxMinor).toBe(hard);
  });

  describe('as loyalty reads them', () => {
    const policyOf = (repository: MemoryLimits<PointsLimit>) =>
      new StoredLoyaltyPolicy(
        markets,
        new ConfigLoyaltyPolicy(markets, new FakeTaxTopics()),
        repository,
        new FakeUnitOfWork(),
        new FixedClock(T0),
      );
    const both = (policy: ProgramLimitsPolicy) =>
      Promise.all([policy.inForce(market), policy.inForceInUnit(market)]);

    it('gives the file values until an admin changes one', async () => {
      expect(await both(policyOf(new MemoryLimits()))).toEqual([file, file]);
    });

    it('puts every changed limit into the rule it stands for', async () => {
      const repository = new MemoryLimits<PointsLimit>();
      const started = await change('max-return', fileAmount('max-return') - 1n);
      // A different amount for each, so a limit that reaches the wrong rule shows.
      const amounts = new Map(
        POINTS_LIMITS.map(({ setting, max }, at) => [setting, max - BigInt(at)]),
      );
      for (const [setting, amount] of amounts) {
        const id = deps.ids.next<'LimitVersion'>();
        await repository.insert(market, { ...started, id, setting, amount });
      }
      const of = (setting: PointsLimit) => Number(amounts.get(setting));
      const expected = {
        ...file,
        maxRewardMinor: amounts.get('max-reward'),
        maxReturnBps: of('max-return'),
        minDeliveryPoints: of('min-delivery-points'),
        minPlanMonthPoints: of('min-plan-month-points'),
        corrections: {
          buyerMonthPoints: of('correction-buyer-month'),
          staffMonthPoints: of('correction-staff-month'),
          maxPoints: of('correction-max'),
        },
      };
      expect(await both(policyOf(repository))).toEqual([expected, expected]);
    });

    it('throws when the changes cannot be read, never the file values', async () => {
      const repository = new MemoryLimits<PointsLimit>();
      repository.failure = new Error('database down');
      const policy = policyOf(repository);
      await expect(policy.inForce(market)).rejects.toThrow('down');
      await expect(policy.inForceInUnit(market)).rejects.toThrow('down');
    });
  });
});

it('gives the application the reader of the stored changes, not the Market file', async () => {
  const market = testMarketContext('AU', 'default');
  const at = new Date(T0.epochMilliseconds);
  const row = {
    id: '01990000-0000-7000-8000-0000000000e1',
    marketId: market.marketId,
    setting: 'max-return',
    amount: 500n,
    amountBefore: 1000n,
    supersedesId: null,
    reason: REASON,
    requestedAt: at,
    requestedBy: OMAR,
    needsApproval: false,
    approvedAt: null,
    approvedBy: null,
    startsAt: at,
    cancelledAt: null,
    cancelledBy: null,
    cancelReason: null,
  };
  const provider = loyaltyInfrastructure.find(({ provide }) => provide === PROGRAM_POLICY)!;
  const policy = (provider as FactoryProvider<ProgramLimitsPolicy>).useFactory(
    markets,
    new FakeTaxTopics(),
    { tx: () => ({ loyaltyLimitVersion: { findMany: () => [row] } }) },
    new FakeUnitOfWork(),
    new FixedClock(T0),
  ) as ProgramLimitsPolicy;
  expect((await policy.inForce(market))?.maxReturnBps).toBe(500);
});

it.each([
  ['a change', ChangePointsLimit],
  ['an approval', ApprovePointsLimit],
  ['a cancellation', CancelPointsLimit],
] as const)('%s needs the key to publish, not only the one to see', (_name, useCase) => {
  expect(useCase.access.rule).toEqual({ kind: 'permissions', allOf: ['loyalty.program.publish'] });
});
it.each([ViewPointsLimits, ViewPointsLimitHistory])('%p needs the key to see', (useCase) => {
  expect(useCase.access.rule).toEqual({ kind: 'permissions', allOf: ['loyalty.program.view'] });
});

it('has the hard limits of the code in the database CHECK', () => {
  const root = join(__dirname, '../../../prisma/migrations');
  const folder = readdirSync(root).find((name) => name.endsWith('_loyalty_limit_versions'))!;
  const sql = readFileSync(join(root, folder, 'migration.sql'), 'utf8');
  const found = [...sql.matchAll(/WHEN '([a-z0-9-]+)' THEN "amount" BETWEEN (\d+) AND (\d+)/g)];
  expect(found.map(([, setting, min, max]) => [setting, BigInt(min!), BigInt(max!)])).toEqual(
    POINTS_LIMITS.map(({ setting, min, max }) => [setting, min, max]),
  );
});
