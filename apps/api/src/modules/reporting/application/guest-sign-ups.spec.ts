import { Logger } from '@nestjs/common';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { expectSystemOnly } from '../../../../test/support/system-only-denial';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { CountedSignUp } from '../../identity/contracts/sign-up-sources.facade';
import type { GuestSignUpGroup } from '../domain/guest-sign-ups';
import { FacadeGuestSignUpSources } from '../infrastructure/facade-guest-sign-up-sources';
import { rollUpGuestSignUpsJob } from '../presentation/jobs/roll-up-guest-sign-ups.job';
import type { GuestSignUpStore } from './ports/guest-sign-up-store';
import { RollUpGuestSignUps } from './use-cases/roll-up-guest-sign-ups.use-case';

// The daily roll-up of guest sign-ups (guest sign-up PR 1.2) on both Market fixtures: each day due
// becomes totals per place and group once, then identity deletes it; a stop between the two repeats
// only the deletion; a day an owner cannot answer stays; the adapter pages through a day, hands the
// ids to ordering and answers totals only.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const account = (n: number): Id<'Account'> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<'Account'>;
};
const D1 = Temporal.PlainDate.from('2026-11-24');
const D2 = Temporal.PlainDate.from('2026-11-25');

class FakeStore implements GuestSignUpStore {
  readonly days = new Map<string, readonly GuestSignUpGroup[]>();
  purgedBefore: string | null = null;

  insertDay(market: MarketContext, day: Temporal.PlainDate, groups: readonly GuestSignUpGroup[]) {
    const key = `${market.marketId}|${day.toString()}`;
    if (this.days.has(key)) return Promise.resolve(false);
    this.days.set(key, groups);
    return Promise.resolve(true);
  }
  totalsByGroup() {
    return Promise.reject(new Error('not the roll-up'));
  }
  purgeBefore(_market: MarketContext, day: Temporal.PlainDate) {
    this.purgedBefore = day.toString();
    return Promise.resolve(3);
  }
}

describe.each([['AU'], ['ZZ']] as const)('guest sign-up roll-up in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const system = testCallContext(market, 'system');
  const clock = new FixedClock(Temporal.Instant.from('2026-12-25T00:10:00Z'));
  let store: FakeStore;
  let rows: Map<string, CountedSignUp[]>;
  let ordered: Set<string>;
  let forgetFails: boolean;
  let asked: { accountIds: readonly string[]; before: string }[];
  let rollUp: RollUpGuestSignUps;
  let warnings: jest.SpyInstance;
  let orderingFails: string | null;

  beforeEach(() => {
    warnings = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    store = new FakeStore();
    asked = [];
    ordered = new Set([account(1), account(4)]);
    forgetFails = false;
    orderingFails = null;
    rows = new Map([
      [
        D1.toString(),
        [
          { accountId: account(1), source: 'popup', arm: 'A' },
          { accountId: account(2), source: 'popup', arm: 'A' },
          { accountId: account(3), source: 'checkout', arm: 'B' },
        ],
      ],
      [D2.toString(), [{ accountId: account(4), source: 'cart', arm: null }]],
    ]);
    const sources = new FacadeGuestSignUpSources(
      {
        daysToCount: () =>
          Promise.resolve(ok([...rows.keys()].sort().map((day) => Temporal.PlainDate.from(day)))),
        // Pages of two.
        signUpsOf: (_context, { day, after }) => {
          const all = rows.get(day.toString()) ?? [];
          const left = all.filter((row) => after === null || row.accountId > after);
          const items = left.slice(0, 2);
          return Promise.resolve(ok({ items, next: left.length > 2 ? items[1]!.accountId : null }));
        },
        forgetDay: (_context, { day }) => {
          if (forgetFails) return Promise.resolve(err({ code: 'validation.failed' as const }));
          rows.delete(day.toString());
          return Promise.resolve(ok({ deleted: 1 }));
        },
      },
      {
        firstOrdersPaidBefore: (_context, { accountIds, before }) => {
          asked.push({ accountIds, before: before.toString() });
          if (orderingFails === before.toString()) {
            return Promise.resolve(err({ code: 'validation.failed' as const }));
          }
          return Promise.resolve(ok(accountIds.filter((id) => ordered.has(id))));
        },
      },
    );
    rollUp = new RollUpGuestSignUps(createUseCaseGate(markets, null), {
      unitOfWork: new FakeUnitOfWork(),
      store,
      sources,
      clock,
    });
  });
  afterEach(() => warnings.mockRestore());

  it('keeps the totals of each day once and has identity delete it', async () => {
    expect(await rollUp.execute(system, {})).toEqual(ok({ days: 2, failedDays: 0, purged: 3 }));
    expect(Object.fromEntries(store.days)).toEqual({
      [`${code}|2026-11-24`]: [
        { source: 'checkout', arm: 'B', accounts: 1, ordered: 0 },
        { source: 'popup', arm: 'A', accounts: 2, ordered: 1 },
      ],
      [`${code}|2026-11-25`]: [{ source: 'cart', arm: 'none', accounts: 1, ordered: 1 }],
    });
    // 30 whole UTC days, the created day included, page by page.
    expect(asked).toEqual([
      { accountIds: [account(1), account(2)], before: '2026-12-24T00:00:00Z' },
      { accountIds: [account(3)], before: '2026-12-24T00:00:00Z' },
      { accountIds: [account(4)], before: '2026-12-25T00:00:00Z' },
    ]);
    expect(rows.size).toBe(0);
    expect(store.purgedBefore).toBe('2025-11-25');
  });

  it('keeps the first totals when only the deletion has to be repeated', async () => {
    forgetFails = true;
    expect(await rollUp.execute(system, {})).toEqual(ok({ days: 0, failedDays: 2, purged: 3 }));
    const first = store.days.get(`${code}|2026-11-24`);
    // Meanwhile an account of the day was erased.
    rows.set(D1.toString(), rows.get(D1.toString())!.slice(1));
    forgetFails = false;
    expect(await rollUp.execute(system, {})).toEqual(ok({ days: 2, failedDays: 0, purged: 3 }));
    expect(store.days.get(`${code}|2026-11-24`)).toBe(first);
    expect(rows.size).toBe(0);
  });

  it('leaves a day ordering cannot answer for the next run, and the job fails', async () => {
    orderingFails = '2026-12-24T00:00:00Z';
    await expect(rollUpGuestSignUpsJob(rollUp).run(system as never)).rejects.toThrow(
      '1 day(s) not counted',
    );
    expect([...store.days.keys()]).toEqual([`${code}|2026-11-25`]);
    expect([...rows.keys()]).toEqual(['2026-11-24']);
    expect(JSON.stringify(warnings.mock.calls)).toContain('ordering:validation.failed');
    expect(JSON.stringify(warnings.mock.calls)).not.toContain(account(1));
  });

  it('goes on with the later days and the purge when one day throws', async () => {
    const insert = store.insertDay.bind(store);
    store.insertDay = (at, day, groups) => {
      if (day.equals(D1)) throw new TypeError('secret detail');
      return insert(at, day, groups);
    };
    expect(await rollUp.execute(system, {})).toEqual(ok({ days: 1, failedDays: 1, purged: 3 }));
    expect([...store.days.keys()]).toEqual([`${code}|2026-11-25`]);
    expect([...rows.keys()]).toEqual(['2026-11-24']);
    expect(JSON.stringify(warnings.mock.calls)).toContain('threw:TypeError');
    expect(JSON.stringify(warnings.mock.calls)).not.toContain('secret detail');
  });

  it('deletes a day with no confirmed account without totals', async () => {
    rows = new Map([[D1.toString(), []]]);
    expect(await rollUp.execute(system, {})).toEqual(ok({ days: 1, failedDays: 0, purged: 3 }));
    expect(store.days.size).toBe(0);
    expect(rows.size).toBe(0);
  });

  it('runs for the system only', () => expectSystemOnly(code, (c) => rollUp.execute(c, {})));
});
