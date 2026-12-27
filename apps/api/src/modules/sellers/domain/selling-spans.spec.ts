import { Temporal, type TimeSpan } from '@mondapac/shared-kernel';
import { sellingSpans, type StoreBreakHistory } from './selling-spans';

// When a store could sell, in a zone with a clock change (its first Sunday of October has 23 hours)
// and in one without.
describe.each(['Australia/Sydney', 'Asia/Tokyo'])('sellingSpans in %s', (zone) => {
  /** Midnight in the store's zone, `n` dates after 28 September. */
  const date = (n: number) => Temporal.PlainDate.from('2026-09-28').add({ days: n });
  const day = (n: number) => date(n).toZonedDateTime({ timeZone: zone }).toInstant();
  const span = (from: number, to: number | null): TimeSpan => ({
    from: day(from),
    to: to === null ? null : day(to),
  });
  const NONE: StoreBreakHistory = { pauses: [], closings: [], closedDates: [] };
  const closing = (first: number, last: number, endedAt: Temporal.Instant | null = null) => ({
    firstDate: date(first),
    lastDate: date(last),
    startsAt: null,
    endedAt,
  });
  const read = (breaks: Partial<StoreBreakHistory>, approved = [span(0, null)]) =>
    sellingSpans(approved, { ...NONE, ...breaks }, zone, day(0), day(20));

  it('is the time the seller was approved, for a store without a break', () => {
    expect(read({})).toEqual([span(0, null)]);
    expect(read({}, [span(2, 5), span(9, null)])).toEqual([span(2, 5), span(9, null)]);
    expect(read({}, [])).toEqual([]);
  });

  it('leaves out whole closed dates, over a clock change too, and a closed special day', () => {
    expect(read({ closings: [closing(4, 7)], closedDates: [date(12), date(13)] })).toEqual([
      span(0, 4),
      span(8, 12),
      span(14, null),
    ]);
  });

  it('leaves out a pause and a closing only until they were ended by hand', () => {
    const pause = { startsAt: day(2), until: day(5), endedAt: day(3) };
    const ranOut = { startsAt: day(6), until: day(7), endedAt: day(9) };
    expect(read({ pauses: [pause, ranOut], closings: [closing(10, 14, day(11))] })).toEqual([
      span(0, 2),
      span(3, 6),
      span(7, 10),
      span(11, null),
    ]);
    // Taken back before it began, and one that began in the middle of its first date.
    const fromNoon = { ...closing(3, 3), startsAt: day(3).add({ hours: 12 }) };
    expect(read({ closings: [closing(10, 14, day(8)), fromNoon] })).toEqual([
      { from: day(0), to: fromNoon.startsAt },
      span(4, null),
    ]);
  });

  it('says nothing of the time after now', () => {
    expect(read({ closings: [closing(25, 30)] })).toEqual([span(0, null)]);
    expect(read({ closings: [closing(18, 30)] })).toEqual([span(0, 18)]);
    expect(read({}, [span(0, 25)])).toEqual([span(0, null)]);
  });

  it('refuses a zone it does not know', () => {
    const breaks = { ...NONE, closedDates: [date(1)] };
    expect(() => sellingSpans([span(0, null)], breaks, 'Mars/Base', day(0), day(20))).toThrow(
      RangeError,
    );
  });
});
