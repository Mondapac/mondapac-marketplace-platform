import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import type { PermissionKey } from '../../../platform/authz';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { SignUpGroupTotals, SignUpTestGroup } from '../domain/guest-sign-ups';
import { ViewMarketplaceGuestSignUps } from './use-cases/view-marketplace-guest-sign-ups.use-case';

// The result card of the guest sign-up form (guest sign-up PR 3.1b) on both Market fixtures: whole
// weeks that are counted, days added up before a small group is hidden, groups compared by who was
// shown the form only, and never a winner.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const KEYS = ['ordering.order.view', 'storefront.popup.read'] as PermissionKey[];
type Row = SignUpGroupTotals & { readonly day: string; readonly arm: string };

describe.each([['AU'], ['ZZ']] as const)('the guest sign-up test in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  // A Saturday: day 31 before it is Wednesday 25 November, so the last full week ends on the 22nd.
  const clock = new FixedClock(Temporal.Instant.from('2026-12-26T02:00:00Z'));
  let rows: Row[];
  let guests: Record<SignUpTestGroup, number>;
  let read: { market: string; from: string; to: string }[];
  let view: ViewMarketplaceGuestSignUps;
  let allowed: readonly PermissionKey[];
  const admin = testCallContext(
    market,
    testAuthenticatedActor(market, {
      population: 'admin',
      accountId: '01990000-0000-7000-8000-00000000f001' as Id<'Account'>,
      sessionId: '01990000-0000-7000-8000-00000000f002' as Id<'Session'>,
      sellerId: null,
    }),
  );

  beforeEach(() => {
    clock.set(Temporal.Instant.from('2026-12-26T02:00:00Z'));
    guests = { A: 12_000, B: 11_900 };
    rows = [];
    read = [];
    allowed = KEYS;
    view = new ViewMarketplaceGuestSignUps(
      createUseCaseGate(markets, {
        check: (_context, { rule }) =>
          Promise.resolve(
            rule.kind === 'permissions' && rule.allOf.every((key) => allowed.includes(key))
              ? { allowed: true as const }
              : { allowed: false as const, denial: { code: 'access.denied' as const } },
          ),
      }),
      {
        unitOfWork: new FakeUnitOfWork(),
        clock,
        store: {
          totalsByGroup: (of: MarketContext, from, to) => {
            read.push({ market: of.marketId, from: from.toString(), to: to.toString() });
            const sum = (arm: string) =>
              rows
                .filter((row) => row.arm === arm)
                .reduce(
                  (all, row) => ({
                    accounts: all.accounts + row.accounts,
                    ordered: all.ordered + row.ordered,
                  }),
                  { accounts: 0, ordered: 0 },
                );
            return Promise.resolve({ A: sum('A'), B: sum('B') });
          },
        },
        source: { countedAfterDays: 30, guestsByGroup: () => Promise.resolve(ok(guests)) },
      },
    );
  });
  const answer = async () => {
    const out = await view.execute(admin, {});
    if (!out.ok) throw new Error(out.error.code);
    return out.value;
  };
  const days = (arm: string, count: number, accounts: number, ordered: number) =>
    Array.from({ length: count }, (_, n) => ({ day: `d${n}`, arm, accounts, ordered }));

  it('reads the last 12 full weeks whose accounts are all counted', async () => {
    const { from, to } = await answer();
    expect([from.toString(), to.toString()]).toEqual(['2026-08-31', '2026-11-22']);
    expect([from.dayOfWeek, to.dayOfWeek]).toEqual([1, 7]);
    expect(read).toEqual([{ market: code, from: '2026-08-31', to: '2026-11-22' }]);
  });

  it.each([
    // Day 31 before is a Saturday, a Sunday (whose week is full) and a Monday.
    ['2026-12-29T23:59:59Z', '2026-11-22'],
    ['2026-12-30T00:00:00Z', '2026-11-29'],
    ['2026-12-31T00:00:00Z', '2026-11-29'],
  ])('at %s ends its weeks on %s', async (now, to) => {
    clock.set(Temporal.Instant.from(now));
    expect((await answer()).to.toString()).toBe(to);
  });

  it('adds the days up first: many days of one account are a group that shows', async () => {
    rows = [...days('A', 312, 1, 0), ...days('A', 40, 0, 1), ...days('B', 238, 1, 0)];
    expect((await answer()).result).toEqual({
      status: 'available',
      withForm: {
        guests: 12_000,
        accounts: 312,
        accountRateBp: 260,
        ordered: 40,
        orderRateBp: 33,
      },
      withoutForm: {
        guests: 11_900,
        accounts: 238,
        accountRateBp: 200,
        ordered: null,
        orderRateBp: null,
      },
      enoughGuests: true,
      minimumGuests: 10_000,
    });
  });

  it.each([
    ['fewer than five accounts', 4, 4, [null, null]],
    ['fewer than five that ordered', 60, 4, [60, null]],
    ['fewer than five that did not order', 60, 56, [60, null]],
    ['five of each', 10, 5, [10, 5]],
  ])('hides %s', async (_name, accounts, ordered, shown) => {
    rows = days('A', 1, accounts, ordered);
    const { result } = await answer();
    if (result.status !== 'available') throw new Error(result.status);
    const { withForm } = result;
    expect([withForm.accounts, withForm.ordered]).toEqual(shown);
    expect([withForm.accountRateBp === null, withForm.orderRateBp === null]).toEqual(
      shown.map((value) => value === null),
    );
    expect(JSON.stringify(result)).not.toContain('"ordered":4');
  });

  it('says when a group is too small to compare, and gives no share of guests that cannot be', async () => {
    guests = { A: 12_000, B: 9_999 };
    rows = days('A', 1, 50, 10);
    expect((await answer()).result).toMatchObject({ enoughGuests: false });
    guests = { A: 20, B: 0 };
    expect((await answer()).result).toMatchObject({ withForm: { accountRateBp: null } });
  });

  it('has no data when nothing was counted', async () => {
    guests = { A: 0, B: 0 };
    expect((await answer()).result).toEqual({ status: 'no-data' });
  });

  it.each(KEYS)('is refused without %s', async (key) => {
    allowed = KEYS.filter((held) => held !== key);
    expect(await view.execute(admin, {})).toEqual(err({ code: 'access.denied' }));
    expect(read).toEqual([]);
  });
});
