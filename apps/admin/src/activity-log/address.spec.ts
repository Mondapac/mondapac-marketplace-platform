import { describe, expect, it } from 'vitest';
import { ACTIVITY_ADDRESS, daysOf, whenRange } from './address.ts';

const ID = '01990000-0000-7000-8000-000000000001';
const { write: writeAddress } = ACTIVITY_ADDRESS;
const read = (text: string) => ACTIVITY_ADDRESS.read(new URLSearchParams(text));

describe('the URL of the Activity page', () => {
  it('opens with the last 30 days, and says nothing about them', () => {
    expect(read('')).toEqual({ tab: 'all', filters: { when: 'last-30-days' }, entry: null });
    expect(writeAddress(read(''))).toBe('');
  });

  it.each([
    'view=money&when=last-7-days&actor=' + ID,
    'when=all',
    'when=all&area=money&action=wallet.admin-credit.issued&module=commission-payouts',
    'when=2026-12-01..2026-12-31&seller=' + ID,
    `targetType=sellers.seller&target=${ID}`,
    'when=last-30-days&request=request-0001',
    `view=views-exports&entry=${ID}`,
  ])('gives %s back as it was', (text) => {
    const sorted = (query: string) => [...new URLSearchParams(query)].sort();
    expect(sorted(writeAddress(read(text)))).toEqual(sorted(text));
  });

  it('looks for one record or one request over all time', () => {
    expect(read(`target=${ID}`).filters).toEqual({ target: ID });
    expect(read('request=request-0001').filters).toEqual({ request: 'request-0001' });
  });

  it('leaves out what is not valid, and never holds the search text', () => {
    expect(
      read(
        'view=x&when=2026-13-01..2026-13-02&actor=Sara&actorType=x&area=A&request=no&entry=1&q=a',
      ),
    ).toEqual({ tab: 'all', filters: { when: 'last-30-days' }, entry: null });
  });
});

describe('the days of the When filter', () => {
  it('knows two real days in order', () => {
    expect(daysOf('2026-12-01..2026-12-01')).not.toBeNull();
    expect(daysOf('2026-12-02..2026-12-01')).toBeNull();
    expect(daysOf('2026-02-30..2026-03-01')).toBeNull();
  });

  it('means whole days on the clock of the zone, the last one included', () => {
    const now = new Date('2026-12-31T00:00:00Z');
    expect(whenRange('2026-12-01..2026-12-02', 'Australia/Brisbane', now)).toEqual({
      from: '2026-11-30T14:00:00.000Z',
      to: '2026-12-02T14:00:00.000Z',
    });
    expect(whenRange('2026-12-01..2026-12-02', 'UTC', now)?.to).toBe('2026-12-03T00:00:00.000Z');
    // A day of 23 hours, and one of 25, in two Markets.
    expect(whenRange('2026-10-04..2026-10-04', 'Australia/Sydney', now)).toEqual({
      from: '2026-10-03T14:00:00.000Z',
      to: '2026-10-04T13:00:00.000Z',
    });
    expect(whenRange('2026-04-05..2026-04-05', 'Pacific/Auckland', now)).toEqual({
      from: '2026-04-04T11:00:00.000Z',
      to: '2026-04-05T12:00:00.000Z',
    });
    expect(whenRange('today', 'UTC', now)?.from).toBe('2026-12-31T00:00:00.000Z');
    expect(whenRange('soon', 'UTC', now)).toBeNull();
  });
});
