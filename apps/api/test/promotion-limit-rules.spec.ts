import { Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, Id } from '@mondapac/shared-kernel';
import { FixedClock, testMarketContext } from '@mondapac/shared-kernel/testing';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { SellerReferralDependencies } from '../src/modules/marketing/application/seller-referral-dependencies';
import { previewReferralTerms } from '../src/modules/marketing/application/seller-referral-admin-flow';
import { ConfigMarketingPolicy } from '../src/modules/marketing/infrastructure/config-marketing-policy';
import { PromotionsPaymentFees } from '../src/modules/marketing/infrastructure/promotions-payment-fees';
import type { PromotionsDependencies } from '../src/modules/promotions/application/promotions-dependencies';
import { ReadOrderPaymentFees } from '../src/modules/promotions/application/use-cases/read-order-payment-fees.use-case';
import { createUseCaseGate } from '../src/platform/authz/use-case-gate';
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
} from '../src/platform/dated-limits';
import { loadMarketConfigs } from '../src/platform/market-config/market-config';
import { MarketRegistry } from '../src/platform/market-config/market-registry';
import { MemoryLimits } from './support/dated-limits-fake';
import { limitAdmin, OMAR, wiredLimits } from './support/dated-limits-wiring';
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
    if (code === 'AU') expect(missing).toEqual([]);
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
      new StoredPromotionsPolicy(markets, repository, new FakeUnitOfWork(), new FixedClock(T0));

    it('gives the file values until an admin changes one', async () => {
      const file = new ConfigPromotionsPolicy(markets).settings(market);
      expect(await policyOf(limits()).inForce(market)).toEqual({ ...file, limitsApplied: true });
    });

    it('puts every changed limit into the rule it stands for', async () => {
      const file = new ConfigPromotionsPolicy(markets).settings(market)!;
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

describe('the card fee in the cost check of the shop referrals', () => {
  const market = testMarketContext('AU', 'default');
  const context = limitAdmin('AU');
  const fees = (repository: MemoryLimits<PromotionLimit>) => {
    const policy = new StoredPromotionsPolicy(
      markets,
      repository,
      new FakeUnitOfWork(),
      new FixedClock(T0),
    );
    // Holds no key at all: the card fee is no secret.
    const denied = { allowed: false, reason: 'permission' } as const;
    const gate = createUseCaseGate(markets, { check: () => Promise.resolve(denied) } as never);
    // The use case reads its policy only.
    const read = new ReadOrderPaymentFees(gate, { policy } as unknown as PromotionsDependencies);
    return new PromotionsPaymentFees({ orderPaymentFees: (caller) => read.execute(caller) });
  };
  const preview = (repository: MemoryLimits<PromotionLimit>) =>
    previewReferralTerms(
      {
        policy: new ConfigMarketingPolicy(markets),
        paymentFees: fees(repository),
      } as unknown as SellerReferralDependencies,
      context,
      {
        terms: {
          open: true,
          goalMinor: '100000',
          goalDays: 30,
          yearlyLimit: 2,
          referrer: { rate: null, amount: { amountMinor: '5000', months: 12 } },
          shop: { rate: { rateBps: 100, months: 3, capMinor: '900' }, amount: null },
          shopRateStart: 'GOAL',
        },
      },
    );

  it('is the one an admin set, for any admin who may see that check', async () => {
    const file = new ConfigPromotionsPolicy(markets).settings(market)!.referralOrderMargin!;
    expect(await fees(new MemoryLimits()).now(context)).toEqual({
      paymentFeeBps: file.paymentFeeBps,
      paymentFeeFixedMinor: file.paymentFeeFixedMinor,
    });
  });

  it('is counted in what is left of the sales', async () => {
    const { ok: answered } = await preview(new MemoryLimits());
    expect(answered).toBe(true);
  });

  it('stops the check when it cannot be read, never a cost without it', async () => {
    const repository = new MemoryLimits<PromotionLimit>();
    repository.failure = new Error('database down');
    expect(await fees(repository).now(context)).toBe('unavailable');
    expect(await preview(repository)).toEqual({
      ok: false,
      error: { code: 'marketing.unavailable' },
    });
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
