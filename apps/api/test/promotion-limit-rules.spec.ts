import { Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, Id } from '@mondapac/shared-kernel';
import type { FactoryProvider } from '@nestjs/common';
import {
  FixedClock,
  SequenceIdGenerator,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { SellerReferralDependencies } from '../src/modules/marketing/application/seller-referral-dependencies';
import { previewReferralTerms } from '../src/modules/marketing/application/seller-referral-admin-flow';
import { ConfigMarketingPolicy } from '../src/modules/marketing/infrastructure/config-marketing-policy';
import { PromotionsPaymentFees } from '../src/modules/marketing/infrastructure/promotions-payment-fees';
import type { PromotionsDependencies } from '../src/modules/promotions/application/promotions-dependencies';
import { ReadOrderPaymentFees } from '../src/modules/promotions/application/use-cases/read-order-payment-fees.use-case';
import { ApprovePromotionLimit } from '../src/modules/promotions/application/use-cases/approve-promotion-limit.use-case';
import { CancelPromotionLimit } from '../src/modules/promotions/application/use-cases/cancel-promotion-limit.use-case';
import { ChangePromotionLimit } from '../src/modules/promotions/application/use-cases/change-promotion-limit.use-case';
import { ViewPromotionLimitHistory } from '../src/modules/promotions/application/use-cases/view-promotion-limit-history.use-case';
import { ViewPromotionLimits } from '../src/modules/promotions/application/use-cases/view-promotion-limits.use-case';
import { createUseCaseGate } from '../src/platform/authz/use-case-gate';
import {
  PROMOTIONS_POLICY,
  type PromotionsPolicy,
} from '../src/modules/promotions/application/ports/promotions-policy';
import { PROMOTION_LIMIT_ADMIN } from '../src/modules/promotions/application/ports/promotion-limit-admin';
import {
  PROMOTION_LIMITS,
  type PromotionLimit,
} from '../src/modules/promotions/domain/promotion-limits';
import { ConfigPromotionsPolicy } from '../src/modules/promotions/infrastructure/config-promotions-policy';
import { promotionsProviders } from '../src/modules/promotions/infrastructure/promotions-providers';
import { StoredPromotionsPolicy } from '../src/modules/promotions/infrastructure/stored-promotions-policy';
import {
  approveLimit,
  cancelLimit,
  changeLimit,
  type LimitDependencies,
  type LimitVersion,
} from '../src/platform/dated-limits';
import { loadMarketConfigs } from '../src/platform/market-config/market-config';
import { MarketRegistry } from '../src/platform/market-config/market-registry';
import { MemoryLimits } from './support/dated-limits-fake';
import { limitAdmin, OMAR, wiredLimits } from './support/dated-limits-wiring';
import { FakeTaxTopics } from './support/fake-tax-topics';
import { FakeUnitOfWork } from './support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from './support/test-config';

// The limits of discounts, rewards and coupons as the application wires them, and as promotions reads
// them: which direction waits or needs a second admin, what the audit log keeps, and that every limit
// reaches the rule it stands for.

const T0 = Temporal.Instant.from('2026-12-26T10:00:00Z');
const LATER = T0.add({ hours: 72 });
const REASON = 'Agreed with the finance team.';
const ACTION = 'promotions.promotion-limit';
const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));

const STAFF: readonly string[] = ['apology-per-order', 'staff-month', 'gift-per-customer-month'];
const WAITS_WHEN_LOWER: readonly string[] = [
  'new-seller-days',
  'payment-fee-rate',
  'payment-fee-fixed',
];

/** A change that has started, as the table holds it. */
const startedChange = (
  setting: PromotionLimit,
  amount: bigint,
  before: number,
): LimitVersion<PromotionLimit> => ({
  id: new SequenceIdGenerator(new FixedClock(T0)).next<'LimitVersion'>(),
  setting,
  amount,
  amountBefore: BigInt(before),
  supersedesId: null,
  reason: REASON,
  requestedAt: T0,
  requestedBy: OMAR,
  needsApproval: false,
  approvedAt: null,
  approvedBy: null,
  startsAt: T0,
  cancelledAt: null,
  cancelledBy: null,
  cancelReason: null,
});

describe.each([['AU'], ['ZZ']] as const)('the promotion limits of market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const { defaultCurrency: currency } = markets.get(market.marketId);
  const [sara, omar] = [limitAdmin(code), limitAdmin(code, OMAR)];
  let clock: FixedClock;
  let codes: string[];
  let entries: AuditEntry[];
  let deps: LimitDependencies<string>;

  beforeEach(() => {
    clock = new FixedClock(T0);
    codes = [];
    entries = [];
    const settled = [sara, omar].map(({ actor }) =>
      actor.kind === 'authenticated' ? actor.accountId : OMAR,
    );
    deps = wiredLimits(promotionsProviders, PROMOTION_LIMIT_ADMIN, {
      markets,
      clock,
      codes,
      entries,
      settled,
    });
  });

  const fileAmount = (setting: string) => deps.fileAmount(market, setting);
  const change = async (
    setting: string,
    amount: bigint,
    followsId: Id<'LimitVersion'> | null = null,
  ) => {
    const asked = { setting, amount: amount.toString(), followsId, reason: REASON };
    const result = await changeLimit(deps, sara, asked);
    if (!result.ok) throw new Error(`${setting}: ${JSON.stringify(result.error)}`);
    return result.value;
  };

  it('starts from Market file values that fit the hard limits', () => {
    const missing = PROMOTION_LIMITS.filter(({ setting, min, max }) => {
      const amount = fileAmount(setting);
      if (amount !== null)
        expect([setting, amount >= min && amount <= max]).toEqual([setting, true]);
      return amount === null;
    });
    expect(missing).toEqual([]);
  });

  it('makes the riskier direction wait, and asks a second admin for what an admin gives alone', async () => {
    for (const { setting } of PROMOTION_LIMITS) {
      const file = fileAmount(setting);
      if (file === null || setting === 'cashback-seller-min-rate') continue;
      const riskier = WAITS_WHEN_LOWER.includes(setting) ? -1n : 1n;
      const safe = await change(setting, file - riskier);
      expect(safe).toMatchObject({ setting, startsAt: T0, needsApproval: false });
      const back = await change(setting, file, safe.id);
      expect(back).toMatchObject(
        STAFF.includes(setting)
          ? { setting, startsAt: null, needsApproval: true }
          : { setting, startsAt: LATER, needsApproval: false },
      );
    }
  });

  it('keeps the discount that needs approval below the maximum of a seller', async () => {
    const most = fileAmount('seller-max-discount')!;
    const file = fileAmount('approval-above-discount')!;
    const raise = (amount: bigint) =>
      changeLimit(deps, sara, {
        setting: 'approval-above-discount',
        amount: amount.toString(),
        followsId: null,
        reason: REASON,
      });
    expect(await raise(most)).toMatchObject({
      error: { fields: [{ path: 'amount', code: 'order' }] },
    });
    expect(file < most).toBe(true);
    // The maximum itself is never held up by it.
    await change('seller-max-discount', file);
    expect((await raise(file - 1n)).ok).toBe(true);
  });

  it('lets the least cashback move at once, but never above the most', async () => {
    const [least, highest] = [
      fileAmount('cashback-seller-min-rate'),
      fileAmount('cashback-max-rate'),
    ];
    if (least === null || highest === null) return;
    const most = highest - 100n;
    const { id: mostId } = await change('cashback-max-rate', most);
    const up = await change('cashback-seller-min-rate', most);
    expect(up.startsAt).toEqual(T0);
    for (const [setting, amount, followsId] of [
      ['cashback-seller-min-rate', most + 1n, up.id],
      ['cashback-max-rate', most - 1n, mostId],
    ] as const) {
      const crossed = { setting, amount: amount.toString(), followsId, reason: REASON };
      expect(await changeLimit(deps, sara, crossed)).toMatchObject({
        error: { code: 'validation.failed', fields: [{ path: 'amount', code: 'order' }] },
      });
    }
    const down = await change('cashback-seller-min-rate', least, up.id);
    expect(down.startsAt).toEqual(T0);
  });

  it('starts a higher staff limit 72 hours after another admin approved it, and records each step', async () => {
    const file = fileAmount('staff-month');
    if (file === null) return;
    const { id } = await change('staff-month', file + 1n);
    expect(await approveLimit(deps, sara, { id })).toMatchObject({
      error: { code: 'limit.second-admin-required' },
    });
    clock.advance(Temporal.Duration.from({ hours: 5 }));
    const startsAt = LATER.add({ hours: 5 });
    expect(await approveLimit(deps, omar, { id })).toMatchObject({ ok: true, value: { startsAt } });
    expect((await cancelLimit(deps, sara, { id, reason: REASON })).ok).toBe(true);
    const inForce = { money: { amount: file, currency } };
    const asked = { setting: 'staff-month', money: { amount: file + 1n, currency } };
    expect(entries.map(({ action, before, after }) => [action, before, after])).toMatchObject([
      [`${ACTION}.change`, inForce, { ...asked, needsApproval: true, reasonGiven: true }],
      [`${ACTION}.approve`, inForce, { ...asked, startsAt }],
      [`${ACTION}.cancel`, { ...asked, startsAt }, { ...inForce, reasonGiven: true }],
    ]);
    expect(codes).toEqual([
      `${ACTION}.change staff-month:${file + 1n}:file`,
      `${ACTION}.approve ${id}`,
      `${ACTION}.cancel ${id}`,
    ]);
  });

  it('records a share as a number, never as money', async () => {
    const file = fileAmount('line-discount-cap')!;
    await change('line-discount-cap', file - 1n);
    expect(entries[0]).toMatchObject({
      before: { number: Number(file) },
      after: { setting: 'line-discount-cap', number: Number(file) - 1 },
    });
    expect(
      JSON.stringify(entries[0]!.after, (_key, value: unknown) => String(value)),
    ).not.toContain(currency);
  });

  describe('as promotions reads them', () => {
    const limits = () => new MemoryLimits<PromotionLimit>();
    const policyOf = (repository: MemoryLimits<PromotionLimit>) =>
      new StoredPromotionsPolicy(
        new ConfigPromotionsPolicy(markets, new FakeTaxTopics()),
        markets,
        repository,
        new FakeUnitOfWork(),
        new FixedClock(T0),
      );

    it('gives the file values until an admin changes one', async () => {
      const file = new ConfigPromotionsPolicy(markets, new FakeTaxTopics()).settings(market);
      expect(await policyOf(limits()).inForce(market)).toEqual({ ...file, limitsApplied: true });
    });

    it('puts every changed limit into the rule it stands for', async () => {
      const file = new ConfigPromotionsPolicy(markets, new FakeTaxTopics()).settings(market)!;
      const repository = limits();
      // A different amount for each, so a limit that reaches the wrong rule shows.
      const amounts = new Map(
        PROMOTION_LIMITS.map(({ setting, max }, at) => [setting, max - BigInt(at)]),
      );
      const started = await change('line-discount-cap', fileAmount('line-discount-cap')! - 1n);
      for (const [setting, amount] of amounts) {
        if (fileAmount(setting) === null) continue;
        await repository.insert(market, {
          ...started,
          id: deps.ids.next<'LimitVersion'>(),
          setting,
          amount,
        });
      }
      const of = (setting: PromotionLimit) => Number(amounts.get(setting));
      const money = (setting: PromotionLimit) => amounts.get(setting)!;
      const read = (await policyOf(repository).inForce(market))!;
      expect(read.lineDiscountCapBps).toBe(of('line-discount-cap'));
      expect(read.rules).toMatchObject({
        sellerMaxDiscountBps: of('seller-max-discount'),
        priorApprovalDiscountBps: of('approval-above-discount'),
        newSellerDays: of('new-seller-days'),
      });
      expect(read.rules.referral).toEqual(
        file.rules.referral && {
          ...file.rules.referral,
          maxRewardMinor: money('referral-max-reward'),
          maxRewardedPerReferrer: of('referral-max-friends'),
          qualifyWithinDays: of('referral-days'),
        },
      );
      expect(read.rules.cashback).toEqual(
        file.rules.cashback && {
          maxBps: of('cashback-max-rate'),
          maxCapMinor: money('cashback-max-amount'),
          sellerMinBps: file.rules.cashback.sellerMinBps && of('cashback-seller-min-rate'),
        },
      );
      expect(read.apologyLimits).toEqual(
        file.apologyLimits && {
          perOrderMinor: money('apology-per-order'),
          monthlyPerStaffMinor: money('staff-month'),
        },
      );
      expect(read.giftLimits).toEqual(
        file.giftLimits && {
          perCustomerMonthlyMinor: money('gift-per-customer-month'),
          monthlyPerStaffMinor: money('staff-month'),
        },
      );
      expect(read.referralOrderMargin).toEqual(
        file.referralOrderMargin && {
          ...file.referralOrderMargin,
          paymentFeeBps: of('payment-fee-rate'),
          paymentFeeFixedMinor: money('payment-fee-fixed'),
        },
      );
    });

    it('throws when the changes cannot be read, never the file values', async () => {
      const repository = limits();
      repository.failure = new Error('database down');
      await expect(policyOf(repository).inForce(market)).rejects.toThrow('down');
    });
  });
});

describe.each([['AU'], ['ZZ']] as const)('the card fee of the shop referrals in %s', (code) => {
  const market = testMarketContext(code, 'default');
  const file = new ConfigPromotionsPolicy(markets, new FakeTaxTopics()).settings(
    market,
  )!.referralOrderMargin!;
  const gate = createUseCaseGate(markets, {
    // An admin without any key of promotions.
    check: (_context, { rule }) =>
      Promise.resolve(
        rule.kind === 'permissions'
          ? { allowed: false, denial: { code: 'access.denied' } }
          : { allowed: true },
      ),
  });
  const feesOf = (repository: MemoryLimits<PromotionLimit>) => {
    const policy = new StoredPromotionsPolicy(
      new ConfigPromotionsPolicy(markets, new FakeTaxTopics()),
      markets,
      repository,
      new FakeUnitOfWork(),
      new FixedClock(T0),
    );
    // The use case reads its policy only.
    const read = new ReadOrderPaymentFees(gate, { policy } as unknown as PromotionsDependencies);
    return new PromotionsPaymentFees({ orderPaymentFees: (caller) => read.execute(caller) });
  };
  const preview = (repository: MemoryLimits<PromotionLimit>) =>
    previewReferralTerms(
      {
        policy: new ConfigMarketingPolicy(markets, new FakeTaxTopics()),
        generalCommission: { rateBps: () => Promise.resolve(1500) },
        paymentFees: feesOf(repository),
      } as unknown as SellerReferralDependencies,
      limitAdmin(code),
      {
        terms: {
          open: true,
          goalMinor: GOAL.toString(),
          goalDays: 30,
          yearlyLimit: 2,
          referrer: { rate: null, amount: { amountMinor: '5000', months: 12 } },
          shop: { rate: { rateBps: 100, months: 3, capMinor: '900' }, amount: null },
          shopRateStart: 'GOAL',
        },
      },
    );
  const GOAL = 1_000_000n;
  const leftWith = async (repository: MemoryLimits<PromotionLimit>) => {
    const cost = await preview(repository);
    if (!cost.ok) throw new Error(cost.error.code);
    return cost.value.leftMinor!;
  };

  it('is the one an admin set, and the cost check counts it', async () => {
    const changed = new MemoryLimits<PromotionLimit>();
    const higher = BigInt(file.paymentFeeBps + 100);
    await changed.insert(market, startedChange('payment-fee-rate', higher, file.paymentFeeBps));
    expect(await feesOf(changed).now(limitAdmin(code))).toEqual({
      paymentFeeBps: Number(higher),
      paymentFeeFixedMinor: file.paymentFeeFixedMinor,
    });
    const before = await leftWith(new MemoryLimits());
    expect(before - (await leftWith(changed))).toBe(GOAL / 100n);
  });

  it('is told to nobody but a platform admin', async () => {
    for (const actor of ['system', 'anonymous'] as const) {
      const context = testCallContext(market, actor, 'limit-rules-abcd');
      expect(await feesOf(new MemoryLimits()).now(context)).toBe('unavailable');
    }
    for (const population of ['customer', 'seller'] as const) {
      const admin = limitAdmin(code);
      const context = { ...admin, actor: { ...admin.actor, population } } as CallContext;
      expect(await feesOf(new MemoryLimits()).now(context)).toBe('unavailable');
    }
  });

  it('stops the check when it cannot be read, never a cost without it', async () => {
    const repository = new MemoryLimits<PromotionLimit>();
    repository.failure = new Error('database down');
    expect(await preview(repository)).toEqual({
      ok: false,
      error: { code: 'marketing.unavailable' },
    });
  });
});

it('gives the application the reader of the stored changes, not the Market file', async () => {
  const market = testMarketContext('AU', 'default');
  const change = startedChange('line-discount-cap', 5_000n, 8_000);
  const row = {
    ...change,
    marketId: market.marketId,
    requestedAt: new Date(T0.epochMilliseconds),
    startsAt: new Date(T0.epochMilliseconds),
  };
  const prisma = { tx: () => ({ promotionsLimitVersion: { findMany: () => [row] } }) };
  const provider = promotionsProviders.find(({ provide }) => provide === PROMOTIONS_POLICY)!;
  const policy = (provider as FactoryProvider<PromotionsPolicy>).useFactory(
    markets,
    new FakeTaxTopics(),
    prisma,
    new FakeUnitOfWork(),
    new FixedClock(T0),
  ) as PromotionsPolicy;
  expect((await policy.inForce(market))?.lineDiscountCapBps).toBe(5_000);
});

it.each([
  ['a change', ChangePromotionLimit],
  ['an approval', ApprovePromotionLimit],
  ['a cancellation', CancelPromotionLimit],
] as const)('%s needs the key to manage, not only the one to see', (_name, useCase) => {
  expect(useCase.access.rule).toEqual({
    kind: 'permissions',
    allOf: ['promotions.settings.manage'],
  });
});
it.each([ViewPromotionLimits, ViewPromotionLimitHistory])('%p needs the key to see', (useCase) => {
  expect(useCase.access.rule).toEqual({
    kind: 'permissions',
    allOf: ['promotions.settings.view'],
  });
});

it('has the hard limits of the code in the database CHECK', () => {
  const root = join(__dirname, '../../../prisma/migrations');
  const folder = readdirSync(root).find((name) => name.endsWith('_promotion_limit_versions'))!;
  const sql = readFileSync(join(root, folder, 'migration.sql'), 'utf8');
  const found = [...sql.matchAll(/WHEN '([a-z0-9-]+)' THEN "amount" BETWEEN (\d+) AND (\d+)/g)];
  expect(found.map(([, setting, min, max]) => [setting, BigInt(min!), BigInt(max!)])).toEqual(
    PROMOTION_LIMITS.map(({ setting, min, max }) => [setting, min, max]),
  );
});
