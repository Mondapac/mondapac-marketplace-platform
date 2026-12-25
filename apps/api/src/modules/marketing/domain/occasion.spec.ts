import { Temporal } from '@mondapac/shared-kernel';
import { calendarOccasions, occasionYears, plainDateOf, type Occasion } from './occasion';

const day = (text: string) => Temporal.PlainDate.from(text);
const occasion = (key: string, leadWeeks: number): Occasion => ({
  key,
  name: key,
  when: 'It moves each year',
  categories: ['Sweets'],
  leadWeeks,
  suggestedText: 'Sweets.',
});
const TODAY = day('2026-06-01');
const NEW_YEAR = occasion('new-year', 4);
const FEAST = occasion('feast', 6);
const shown = (list: ReturnType<typeof calendarOccasions>) =>
  list.map(
    (one) => `${one.occasion.key} ${one.year} ${one.dates?.prepareFrom.toString() ?? 'waiting'}`,
  );

describe('the occasions of a calendar page', () => {
  const confirmed = [
    { key: 'feast', year: 2027, startsOn: day('2027-02-08'), endsOn: day('2027-03-10') },
    { key: 'new-year', year: 2027, startsOn: day('2027-02-06'), endsOn: day('2027-02-07') },
  ];

  it('shows a confirmed one from its preparation to its last day, and never a guessed date', () => {
    const page = (from: string, to: string) =>
      shown(calendarOccasions([FEAST, NEW_YEAR], confirmed, day(from), day(to), TODAY));
    // Preparing for February starts in December: the page of December already shows it.
    expect(page('2026-12-01', '2026-12-31')).toEqual([
      'feast 2027 2026-12-28',
      'feast 2026 waiting',
      'new-year 2026 waiting',
    ]);
    expect(page('2027-02-01', '2027-02-28')).toEqual([
      'new-year 2027 2027-01-09',
      'feast 2027 2026-12-28',
    ]);
    expect(page('2027-03-10', '2027-03-10')).toEqual(['feast 2027 2026-12-28']);
    expect(page('2027-03-11', '2027-03-31')).toEqual([]);
  });

  it('asks for the next year in time for its preparation, and keeps one that ends in the new year', () => {
    expect(occasionYears([FEAST], day('2026-06-01'), day('2026-06-30'))).toEqual([2026]);
    expect(occasionYears([FEAST], day('2026-12-01'), day('2026-12-31'))).toEqual([2026, 2027]);
    expect(occasionYears([], day('2027-01-01'), day('2027-01-31'))).toEqual([2026, 2027]);
    const late = [
      { key: 'feast', year: 2026, startsOn: day('2026-12-20'), endsOn: day('2027-01-05') },
    ];
    expect(
      shown(calendarOccasions([FEAST], late, day('2027-01-01'), day('2027-01-31'), TODAY)),
    ).toEqual(['feast 2026 2026-11-08', 'feast 2027 waiting']);
  });

  it('stops asking for the dates of an occasion that cannot be ahead any more', () => {
    const spring: Occasion = { ...occasion('spring', 4), overBy: '05-10' };
    const waiting = (today: string, year = 2026) =>
      shown(
        calendarOccasions(
          [spring, FEAST],
          [],
          day(`${year}-01-01`),
          day(`${year}-12-31`),
          day(today),
        ),
      ).filter((line) => line.includes(String(year)));
    expect(waiting('2026-05-10')).toEqual(['spring 2026 waiting', 'feast 2026 waiting']);
    expect(waiting('2026-05-11')).toEqual(['feast 2026 waiting']);
    // It moves through the whole year: asked for while there is time to prepare it.
    expect(waiting('2026-11-19')).toEqual(['feast 2026 waiting']);
    expect(waiting('2026-11-20')).toEqual([]);
    expect(waiting('2026-12-25', 2027)).toEqual(['spring 2027 waiting', 'feast 2027 waiting']);
    expect(waiting('2027-01-02')).toEqual([]);
  });
});

it('reads only a real YYYY-MM-DD day', () => {
  expect(plainDateOf('2028-02-29')?.toString()).toBe('2028-02-29');
  for (const text of ['2027-02-29', '2027-2-1', '20270201', '2027-02-01T00:00', 1, null]) {
    expect(plainDateOf(text)).toBeNull();
  }
});
