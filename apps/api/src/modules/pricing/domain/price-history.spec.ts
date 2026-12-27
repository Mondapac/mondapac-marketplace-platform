import { money, Temporal } from '@mondapac/shared-kernel';
import { SequenceIdGenerator } from '@mondapac/shared-kernel/testing';
import { daysAtPrice } from './price-history';
import { effectivePriceAt, type PriceSeries } from './price-series';
import {
  PRICING_FIXTURES,
  amountOf,
  newClock,
  newSeries,
} from '../../../../test/support/pricing-fixtures';

// Days at a price (the was-price fact), on both Market fixtures, built through the series' own
// writes so the records carry the effective periods the aggregate gives them.
describe.each(PRICING_FIXTURES)('daysAtPrice in market $code', (fixture) => {
  const { policy } = fixture;
  const start = Temporal.Instant.from('2026-06-01T00:00:00Z');

  function setUp() {
    const clock = newClock();
    clock.set(start);
    const ids = new SequenceIdGenerator(clock);
    const seller = ids.next<'Account'>();
    const series = newSeries(fixture, clock, ids);
    const after = (days: number) => start.add({ hours: days * 24 });
    const at = (days: number) => clock.set(after(days));
    const setRegular = (minor: bigint) => {
      const result = series.setRegularPrice({
        recordId: ids.next<'RegularPriceRecord'>(),
        amount: amountOf(fixture, minor),
        submittedBy: seller,
        taxInclusive: fixture.taxInclusive,
        now: clock.now(),
        policy,
      });
      if (!result.ok || result.value.kind === 'unchanged') throw new Error('setup');
      return result.value.kind;
    };
    const setSpecial = (minor: bigint, fromDay: number, toDay: number) => {
      const result = series.setSpecialPrice({
        recordId: ids.next<'SpecialPriceRecord'>(),
        amount: amountOf(fixture, minor),
        submittedBy: seller,
        taxInclusive: fixture.taxInclusive,
        startsAt: after(fromDay),
        endsAt: after(toDay),
        now: clock.now(),
        policy,
      });
      if (!result.ok || result.value.kind !== 'accepted') throw new Error('setup: special');
    };
    const days = (s: PriceSeries, minor: bigint, fromDay: number, toDay: number) =>
      daysAtPrice(
        s.state,
        money(minor, policy.currency),
        [{ from: after(fromDay), to: null }],
        after(toDay),
      );
    return { series, at, after, setRegular, setSpecial, days };
  }

  const base = fixture.base;
  const raised = (base * 110n) / 100n;
  const discounted = (base * 90n) / 100n;

  it('counts the whole days a regular price was in force', () => {
    const t = setUp();
    t.setRegular(base);
    expect(t.days(t.series, base, 0, 90)).toBe(90);
    expect(t.days(t.series, base, 50, 90)).toBe(40);
  });

  it('splits the window at a regular price change', () => {
    const t = setUp();
    t.setRegular(base);
    t.at(30);
    expect(t.setRegular(raised)).toBe('accepted');
    expect(t.days(t.series, base, 0, 90)).toBe(30);
    expect(t.days(t.series, raised, 0, 90)).toBe(60);
  });

  it('counts the days a special was the effective price, and not for the regular price', () => {
    const t = setUp();
    t.setRegular(base);
    t.setSpecial(discounted, 10, 17);
    expect(t.days(t.series, discounted, 0, 90)).toBe(7);
    expect(t.days(t.series, base, 0, 90)).toBe(83);
  });

  it('counts no time before the first price and floors a part day', () => {
    const t = setUp();
    t.at(80);
    t.setRegular(base);
    // In force from day 80 to day 90 less 12 hours: 9.5 days, so 9.
    const end = t.after(90).subtract({ hours: 12 });
    const whole = [{ from: t.after(0), to: null }];
    expect(daysAtPrice(t.series.state, money(base, policy.currency), whole, end)).toBe(9);
  });

  it('never counts a held price that was not approved', () => {
    const t = setUp();
    t.setRegular(base);
    t.at(5);
    expect(t.setRegular(base * 3n)).toBe('held');
    expect(t.days(t.series, base * 3n, 0, 90)).toBe(0);
    expect(t.days(t.series, base, 0, 90)).toBe(90);
  });

  it('counts a retired series until its retirement', () => {
    const t = setUp();
    t.setRegular(base);
    t.series.retire('offer-removed', t.after(20));
    expect(t.days(t.series, base, 0, 90)).toBe(20);
    expect(t.days(t.series, base, 20, 90)).toBe(0);
  });

  it('answers 0 for another currency and for an empty window', () => {
    const t = setUp();
    t.setRegular(base);
    const other = policy.currency === 'AUD' ? 'JPY' : 'AUD';
    const whole = [{ from: t.after(0), to: null }];
    expect(daysAtPrice(t.series.state, money(base, other), whole, t.after(90))).toBe(0);
    expect(t.days(t.series, base, 10, 10)).toBe(0);
    expect(t.days(t.series, base, 20, 10)).toBe(0);
  });

  it('counts only the spans given, their part days together', () => {
    const t = setUp();
    t.setRegular(base);
    t.at(30);
    t.setRegular(raised);
    const count = (spans: readonly (readonly [number, number | null])[]) =>
      daysAtPrice(
        t.series.state,
        money(base, policy.currency),
        spans.map(([from, to]) => ({ from: t.after(from), to: to === null ? null : t.after(to) })),
        t.after(90),
      );
    expect(count([])).toBe(0);
    expect(
      count([
        [2, 5],
        [28, 40],
      ]),
    ).toBe(5);
    expect(
      count([
        [1, 1.5],
        [3, 3.5],
        [5, 5.25],
      ]),
    ).toBe(1);
    expect(count([[95, null]])).toBe(0);
  });

  it('never answers more days than the window holds', () => {
    const t = setUp();
    t.setRegular(base);
    t.at(100);
    expect(t.days(t.series, base, 10, 100)).toBe(90);
  });

  it('agrees with the price asked at every moment, over a long history and any window', () => {
    const t = setUp();
    const low = (base * 95n) / 100n;
    for (let n = 0; n < 40; n += 1) {
      t.at(n * 3);
      t.setRegular([base, raised, base + 1n][n % 3]!);
      if (n % 4 === 1) t.setSpecial([low, discounted][n % 8 === 1 ? 0 : 1]!, n * 3 + 1, n * 3 + 5);
      if (n % 16 === 5) {
        t.at(n * 3 + 2);
        const withdrawn = t.series.withdrawSpecialPrice(t.after(n * 3 + 2));
        expect(withdrawn.ok).toBe(true);
      }
    }
    for (const [from, to] of [
      [0, 130],
      [31, 97],
      [60, 61],
    ] as const) {
      for (const minor of [base, raised, base + 1n, low, discounted]) {
        let expected = 0;
        for (let day = from; day < to; day += 1) {
          if (effectivePriceAt(t.series.state, t.after(day))?.amount.amount === minor)
            expected += 1;
        }
        expect([from, to, minor, t.days(t.series, minor, from, to)]).toEqual([
          from,
          to,
          minor,
          expected,
        ]);
      }
    }
  });
});
