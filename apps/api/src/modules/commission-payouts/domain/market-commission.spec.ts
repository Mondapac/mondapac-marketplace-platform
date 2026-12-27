import { Temporal } from '@mondapac/shared-kernel';
import { nextStartAfter, valueAt, type DatedValue } from './market-commission';

const at = (text: string) => Temporal.Instant.from(text);
const APRIL = at('2027-04-01T00:00:00Z');
const JULY = at('2027-07-01T00:00:00Z');
// Out of order on purpose: the store promises no order.
const versions: readonly DatedValue<number>[] = [
  { startsAt: JULY, value: 1800 },
  { startsAt: null, value: 1500 },
  { startsAt: APRIL, value: 1700 },
];

describe('dated commission values', () => {
  it.each([
    ['before every start', APRIL.subtract({ milliseconds: 1 }), 1500, APRIL],
    ['at the instant a version starts', APRIL, 1700, JULY],
    ['just before the next one', JULY.subtract({ milliseconds: 1 }), 1700, JULY],
    ['after the last start', JULY, 1800, null],
  ])('answers the value in force and its end %s', (_when, instant, value, end) => {
    expect(valueAt(versions, instant)).toBe(value);
    expect(nextStartAfter(versions, instant)?.toString()).toBe(end?.toString());
  });

  it('keeps a value of null apart from no value', () => {
    expect(valueAt([{ startsAt: null, value: null }], APRIL)).toBeNull();
  });

  it('guesses nothing from a list without a first value', () => {
    const damaged = [{ startsAt: JULY, value: 1800 }];
    expect(() => valueAt(damaged, APRIL)).toThrow('commission-payouts.market-commission-invalid');
    expect(() => valueAt([], APRIL)).toThrow('commission-payouts.market-commission-invalid');
  });
});
