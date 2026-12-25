import { endOfPackDate, packDayOf, samePackDate } from './pack-date';

describe('the date on a pack', () => {
  it('is a real calendar day written in full', () => {
    expect(packDayOf('2026-12-31')).toBe('2026-12-31');
    expect(packDayOf('2028-02-29')).toBe('2028-02-29');
    for (const raw of ['2026-02-29', '2026-13-01', '1999-12-31', '26-12-31', '2026-12-31T00', 5]) {
      expect(packDayOf(raw)).toBeNull();
    }
  });

  it('ends with the day on the clock of the shop, on a clock change too', () => {
    const end = (date: string, zone: string) =>
      endOfPackDate({ kind: 'USE_BY', date }, zone).toString();
    expect(end('2026-12-31', 'Australia/Brisbane')).toBe('2026-12-31T14:00:00Z');
    expect(end('2026-12-31', 'Pacific/Auckland')).toBe('2026-12-31T11:00:00Z');
    // Sydney goes forward on 4 October 2026: that day has 23 hours.
    expect(end('2026-10-03', 'Australia/Sydney')).toBe('2026-10-03T14:00:00Z');
    expect(end('2026-10-04', 'Australia/Sydney')).toBe('2026-10-04T13:00:00Z');
  });

  it('is the same only with the same kind and day', () => {
    const useBy = { kind: 'USE_BY', date: '2026-12-31' } as const;
    expect(samePackDate(useBy, { ...useBy })).toBe(true);
    expect(samePackDate(null, null)).toBe(true);
    expect(samePackDate(useBy, null)).toBe(false);
    expect(samePackDate(useBy, { ...useBy, kind: 'BEST_BEFORE' })).toBe(false);
    expect(samePackDate(useBy, { ...useBy, date: '2027-01-01' })).toBe(false);
  });
});
