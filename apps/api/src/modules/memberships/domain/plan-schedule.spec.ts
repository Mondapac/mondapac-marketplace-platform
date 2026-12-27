import { Temporal } from '@mondapac/shared-kernel';
import { earliestAfterNotice, localInstant, parsePublishTimes } from './plan-schedule';

const NOW = Temporal.Instant.from('2026-12-24T09:00:00Z');

describe('the times of a publish', () => {
  it('reads a wall-clock time in the zone of the program', () => {
    expect(String(localInstant('2027-02-01T00:00', 'Australia/Brisbane'))).toBe(
      '2027-01-31T14:00:00Z',
    );
    // Sydney changes its clocks on 4 April 2027: midnight is an hour later in UTC after it.
    expect(String(localInstant('2027-04-04T00:00', 'Australia/Sydney'))).toBe(
      '2027-04-03T13:00:00Z',
    );
    expect(String(localInstant('2027-04-05T00:00', 'Australia/Sydney'))).toBe(
      '2027-04-04T14:00:00Z',
    );
  });

  it('refuses a time the clocks skip and takes the first of a time that comes twice', () => {
    expect(localInstant('2027-10-03T02:30', 'Australia/Sydney')).toBe('not-a-local-time');
    expect(String(localInstant('2027-04-04T02:30', 'Australia/Sydney'))).toBe(
      '2027-04-03T15:30:00Z',
    );
  });

  it.each(['2027-02-30T00:00', '2027-02-01', '2027-02-01T00:00Z', 5, 'x'])(
    'refuses %p as a time',
    (raw) => {
      expect(localInstant(raw, 'Australia/Brisbane')).toBe('format');
    },
  );

  it('means now and no return when nothing is given', () => {
    expect(parsePublishTimes({}, 'Australia/Brisbane', NOW)).toEqual({
      startsAt: null,
      endsAt: null,
    });
  });

  it('refuses a start in the past or too far, and a return before its start', () => {
    const issues = (startsAt: unknown, endsAt?: unknown) =>
      parsePublishTimes({ startsAt, endsAt }, 'Australia/Brisbane', NOW);
    expect(issues('2026-12-24T18:59')).toEqual([{ path: 'startsAt', code: 'too-soon' }]);
    expect(issues('2028-03-01T00:00')).toEqual([{ path: 'startsAt', code: 'too-far' }]);
    expect(issues('2027-02-01T00:00', '2027-02-01T00:59')).toEqual([
      { path: 'endsAt', code: 'too-soon' },
    ]);
    expect(issues(null, '2026-12-24T19:59')).toEqual([{ path: 'endsAt', code: 'too-soon' }]);
    expect(issues('2027-02-01T00:00', '2027-02-08T00:00')).toMatchObject({
      endsAt: { epochMilliseconds: Date.UTC(2027, 1, 7, 14) },
    });
  });

  it('gives the calendar days of notice of the rule, across a clock change too', () => {
    const told = Temporal.Instant.from('2027-03-20T01:00:00Z');
    // 12:00 in Sydney both times, so an hour more than 30 x 24 hours.
    expect(String(earliestAfterNotice(told, 'Australia/Sydney', 30))).toBe('2027-04-19T02:00:00Z');
    expect(String(earliestAfterNotice(told, 'Australia/Brisbane', 30))).toBe(
      '2027-04-19T01:00:00Z',
    );
    expect(String(earliestAfterNotice(told, 'Australia/Brisbane', 14))).toBe(
      '2027-04-03T01:00:00Z',
    );
  });
});
