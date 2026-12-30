import { Temporal } from '@mondapac/shared-kernel';
import { parseMarketDay } from './facts';
import {
  automaticMonths,
  daysOf,
  mayAskFor,
  monthBefore,
  monthEndWindow,
  parseMonthEndMonth,
  type MonthEndMonth,
} from './month-end';

const month = (text: string) => text as MonthEndMonth;
const day = parseMarketDay;

describe('the month of a month end package', () => {
  it.each(['2026-00', '2026-13', '2026-1', '26-01', '2026-01-01', ' 2026-01', '', null, 202601])(
    'refuses %p',
    (text) => expect(parseMonthEndMonth(text)).toBeNull(),
  );
  it('takes a month', () => expect(parseMonthEndMonth('2026-11')).toBe('2026-11'));

  it('may be asked for once it ended, and 84 months back', () => {
    const today = day('2026-12-01');
    expect(mayAskFor(month('2026-12'), today)).toBe(false);
    expect(mayAskFor(month('2027-01'), today)).toBe(false);
    expect(mayAskFor(month('2026-11'), today)).toBe(true);
    expect(mayAskFor(monthBefore(today, 84), today)).toBe(true);
    expect(mayAskFor(monthBefore(today, 85), today)).toBe(false);
  });

  it('is made by itself from the fourth day on, for three months, none before the first sale', () => {
    const first = month('2020-01');
    expect(automaticMonths(day('2026-12-03'), first)).toEqual(['2026-08', '2026-09', '2026-10']);
    expect(automaticMonths(day('2026-12-04'), first)).toEqual(['2026-09', '2026-10', '2026-11']);
    expect(automaticMonths(day('2026-12-04'), month('2026-11'))).toEqual(['2026-11']);
    expect(automaticMonths(day('2026-12-04'), month('2026-12'))).toEqual([]);
    expect(automaticMonths(day('2026-12-04'), null)).toEqual([]);
  });

  it('starts and ends in the zone of the Market, also in a month whose clock changes', () => {
    const at = (text: string, zone: string) => {
      const { from, to } = monthEndWindow(month(text), zone);
      return [from.toString(), to.toString()];
    };
    expect(at('2026-07', 'Australia/Brisbane')).toEqual([
      '2026-06-30T14:00:00Z',
      '2026-07-31T14:00:00Z',
    ]);
    // Sydney leaves daylight time on 5 April 2026.
    expect(at('2026-04', 'Australia/Sydney')).toEqual([
      '2026-03-31T13:00:00Z',
      '2026-04-30T14:00:00Z',
    ]);
  });

  it('ends where the next begins, for every month of a year', () => {
    for (let n = 1; n < 12; n += 1) {
      const [one, next] = [n, n + 1].map((m) =>
        monthEndWindow(month(`2028-${String(m).padStart(2, '0')}`), 'Australia/Sydney'),
      );
      expect(Temporal.Instant.compare(one!.to, next!.from)).toBe(0);
      expect(daysOf(one!).at(-1)).toBe(one!.lastDay);
    }
    expect(daysOf(monthEndWindow(month('2028-02'), 'UTC'))).toHaveLength(29);
  });
});
