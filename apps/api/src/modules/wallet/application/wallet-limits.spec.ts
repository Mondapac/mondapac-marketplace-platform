import { ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, Id, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { MemoryLimits } from '../../../../test/support/dated-limits-fake';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { RecordingModuleOutbox } from '../../../../test/support/recording-module-outbox';
import { FakeStepUp } from '../../../../test/support/step-up-fakes';
import {
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
  TEST_MARKETS,
} from '../../../../test/support/test-config';
import { approveLimit, cancelLimit, changeLimit } from '../../../platform/dated-limits';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { WALLET_EVENTS } from '../domain/events';
import { WALLET_LIMIT_DEFINITIONS, type WalletLimitSetting } from '../domain/wallet-limits';
import { ConfigWalletPolicy } from '../infrastructure/config-wallet-policy';
import type { WalletLimitRepository } from './ports/wallet-limit.repository';
import {
  announceStartedLimits,
  storedWalletLimits,
  walletLimitDependencies,
  type WalletLimitDependencies,
} from './wallet-limits-flow';

// The wallet's numbers as admin settings, in both Market fixtures: what each reader gets, which change
// waits and which needs a second admin, and what the audit log and the admins are told. The shared flow
// itself is tested in platform/dated-limits.

const policy = new ConfigWalletPolicy(
  new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS)),
);
const T0 = Temporal.Instant.from('2026-12-26T10:00:00Z');
const REASON = 'Agreed with the finance team.';
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const [SARA, OMAR] = [id<'Account'>(1), id<'Account'>(2)];

class MemoryWalletLimits extends MemoryLimits<WalletLimitSetting> implements WalletLimitRepository {
  readonly announced = new Set<string>();

  announce(_market: MarketContext, change: Id<'LimitVersion'>) {
    if (this.announced.has(change)) return Promise.resolve(false);
    this.announced.add(change);
    return Promise.resolve(true);
  }

  async unannounced(market: MarketContext, at: Temporal.Instant) {
    return (await this.live(market)).filter(
      ({ id: change, startsAt, requestedAt }) =>
        startsAt !== null &&
        !startsAt.equals(requestedAt) &&
        Temporal.Instant.compare(startsAt, at) <= 0 &&
        !this.announced.has(change),
    );
  }
}

describe.each(TEST_MARKETS)("the wallet's numbers in market %s", (code) => {
  const market = testMarketContext(code, 'default');
  const starting = policy.startingLimits(market)!;
  let clock: FixedClock;
  let repository: MemoryWalletLimits;
  let outbox: RecordingModuleOutbox;
  let stepUp: FakeStepUp;
  let audit: AuditEntry[];
  let deps: WalletLimitDependencies;

  const as = (accountId: Id<'Account'>) =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'admin',
        accountId,
        sessionId: id<'Session'>(9),
        sellerId: null,
      }),
      'wallet-limits-0001',
    );
  const change = (setting: WalletLimitSetting, amount: bigint, followsId: string | null = null) =>
    changeLimit(deps, as(SARA), { setting, amount: String(amount), followsId, reason: REASON });
  const inForce = () => storedWalletLimits(repository, policy).inForceAt(market, clock.now());
  const news = () => outbox.events.map(({ payload }) => payload);

  beforeEach(() => {
    clock = new FixedClock(T0);
    repository = new MemoryWalletLimits();
    outbox = new RecordingModuleOutbox(WALLET_EVENTS);
    stepUp = new FakeStepUp();
    audit = [];
    deps = walletLimitDependencies({
      unitOfWork: new FakeUnitOfWork(),
      clock,
      ids: new SequenceIdGenerator(clock),
      stepUp,
      policy,
      outbox,
      audit: {
        record: (_context, entry) => {
          audit.push(entry);
          return Promise.resolve();
        },
      },
      repository,
      namesOf: () => Promise.resolve(new Map()),
      settledAdmins: () => Promise.resolve([SARA, OMAR]),
    });
  });

  it('are the Market file’s until an admin changes one, all inside the hard limits', async () => {
    expect(await inForce()).toEqual(starting);
    for (const { setting, min, max } of WALLET_LIMIT_DEFINITIONS) {
      const amount = deps.fileAmount(market, setting)!;
      expect([setting, amount >= min && amount <= max]).toEqual([setting, true]);
    }
  });

  it('gives each changed number to the reader that asks for it, and no other', async () => {
    const readers: Record<WalletLimitSetting, (limits: typeof starting) => bigint> = {
      'balance-cap': (limits) => limits.balanceCapMinor,
      'promo-expiry-months': (limits) => BigInt(limits.promoExpiryMonths),
      'admin-issue-cap': (limits) => limits.adminIssueCapMinor,
      'admin-daily-cap': (limits) => limits.adminDailyCapMinor,
      'request-expiry-days': (limits) => BigInt(limits.adminRequestExpiryDays),
      'expiring-soon-days': (limits) => BigInt(limits.expiringSoonDays),
      'spend-confirm-above': (limits) => limits.spendConfirmAboveMinor,
    };
    for (const { setting, min, max } of WALLET_LIMIT_DEFINITIONS) {
      const before = await inForce();
      const amount = readers[setting](before) === min ? max : min;
      const changed = await change(setting, amount);
      if (!changed.ok) throw new Error(`${setting}: ${changed.error.code}`);
      if (changed.value.needsApproval) {
        expect(await approveLimit(deps, as(OMAR), { id: changed.value.id })).toMatchObject({
          ok: true,
        });
      }
      clock.advance(Temporal.Duration.from({ hours: 72 }));
      const after = await inForce();
      for (const [other, read] of Object.entries(readers)) {
        expect([other, read(after)]).toEqual([other, other === setting ? amount : read(before)]);
      }
    }
  });

  it.each([
    ['balance-cap', 1n, false],
    ['promo-expiry-months', 1n, false],
    ['promo-expiry-months', -1n, false],
    ['spend-confirm-above', 1n, false],
    ['admin-issue-cap', 1n, true],
    ['admin-daily-cap', 1n, true],
  ] as const)('%s changed by %s waits (second admin: %s)', async (setting, step, second) => {
    const from = deps.fileAmount(market, setting)!;
    expect(await change(setting, from + step)).toMatchObject({
      ok: true,
      value: { needsApproval: second, startsAt: second ? null : T0.add({ hours: 72 }) },
    });
    expect(await inForce()).toEqual(starting);
    expect(news()).toEqual([{ setting, news: second ? 'waiting' : 'scheduled' }]);
  });

  it.each([
    ['balance-cap', -1n],
    ['spend-confirm-above', -1n],
    ['admin-issue-cap', -1n],
    ['admin-daily-cap', -1n],
    ['request-expiry-days', 1n],
    ['request-expiry-days', -1n],
    ['expiring-soon-days', 1n],
    ['expiring-soon-days', -1n],
  ] as const)('%s changed by %s starts at once', async (setting, step) => {
    const from = deps.fileAmount(market, setting)!;
    if (from + step < 0n) {
      // ZZ confirms every spend already: there is nothing lower.
      expect(await change(setting, from + step)).toMatchObject({
        ok: false,
        error: { code: 'validation.failed' },
      });
      return;
    }
    expect(await change(setting, from + step)).toMatchObject({
      ok: true,
      value: { needsApproval: false, startsAt: T0 },
    });
    expect(news()).toEqual([{ setting, news: 'changed' }]);
    // Told already: the worker says nothing more.
    expect(await announceStartedLimits({ ...deps, outbox, repository }, system())).toEqual(ok(0));
  });

  const system = () => testCallContext(market, 'system', 'wallet-limits-0002');

  it('records who raised a staff cap, who approved it, and tells the admins at every step', async () => {
    const asked = await change('admin-issue-cap', starting.adminIssueCapMinor + 1n);
    if (!asked.ok) throw new Error(asked.error.code);
    clock.advance(Temporal.Duration.from({ hours: 5 }));
    expect(await approveLimit(deps, as(SARA), { id: asked.value.id })).toEqual({
      ok: false,
      error: { code: 'limit.second-admin-required' },
    });
    await approveLimit(deps, as(OMAR), { id: asked.value.id });
    const before = { setting: 'admin-issue-cap', amount: Number(starting.adminIssueCapMinor) };
    expect(audit).toMatchObject([
      {
        action: 'wallet.limit.requested',
        targetId: asked.value.id,
        before,
        after: { amount: before.amount + 1, needsApproval: true, startsAt: null },
      },
      {
        action: 'wallet.limit.approved',
        before,
        after: { requestedBy: SARA, startsAt: T0.add({ hours: 77 }) },
      },
    ]);
    // The text of the reason stays on the row.
    expect(JSON.stringify(audit)).not.toContain(REASON);
    clock.advance(Temporal.Duration.from({ hours: 71 }));
    expect(await announceStartedLimits({ ...deps, outbox, repository }, system())).toEqual(ok(0));
    clock.advance(Temporal.Duration.from({ hours: 1 }));
    expect(await announceStartedLimits({ ...deps, outbox, repository }, system())).toEqual(ok(1));
    expect(await announceStartedLimits({ ...deps, outbox, repository }, system())).toEqual(ok(0));
    expect(
      outbox.events.map(({ aggregateVersion, payload }) => [aggregateVersion, payload]),
    ).toEqual(
      (
        [
          [1, 'waiting'],
          [2, 'scheduled'],
          [4, 'started'],
        ] as const
      ).map(([version, what]) => [version, { setting: 'admin-issue-cap', news: what }]),
    );
  });

  it('a cancelled change never starts, and the admins are told', async () => {
    const asked = await change('balance-cap', starting.balanceCapMinor + 1n);
    if (!asked.ok) throw new Error(asked.error.code);
    await cancelLimit(deps, as(OMAR), { id: asked.value.id, reason: REASON });
    clock.advance(Temporal.Duration.from({ hours: 100 }));
    expect(await inForce()).toEqual(starting);
    expect(await announceStartedLimits({ ...deps, outbox, repository }, system())).toEqual(ok(0));
    expect(news().at(-1)).toEqual({ setting: 'balance-cap', news: 'cancelled' });
    expect(audit.at(-1)).toMatchObject({
      action: 'wallet.limit.cancelled',
      before: { amount: Number(starting.balanceCapMinor) + 1 },
      after: { amount: Number(starting.balanceCapMinor) },
    });
    expect(stepUp.spent).toEqual(['wallet.limit.change', 'wallet.limit.cancel']);
    expect(stepUp.subjects).toEqual([
      `balance-cap:${starting.balanceCapMinor + 1n}:file`,
      asked.value.id,
    ]);
  });

  it('a read that fails throws, and never answers the Market file', async () => {
    repository.failure = new Error('down');
    await expect(inForce()).rejects.toThrow('down');
  });
});
