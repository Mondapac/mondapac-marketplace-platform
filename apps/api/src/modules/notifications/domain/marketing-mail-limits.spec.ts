import { Temporal } from '@mondapac/shared-kernel';
import { isQuietTime, nextQuietStart, withOneMore, withoutOne } from './marketing-mail-limits';

// The limits of every marketing mail (marketing plan PR 5.3): two a week for one customer and
// none in the Market's quiet hours.

const at = (text: string) => Temporal.Instant.from(text);
const T0 = at('2026-12-01T02:00:00Z');
const days = (n: number) => T0.add({ hours: 24 * n });

const WEEK = { perWindow: 2, windowDays: 7 };

describe('the marketing mails of one customer', () => {
  it('takes a first and a second mail, and no third until the older one is a week old', () => {
    const one = withOneMore(null, T0, WEEK)!;
    expect(one).toEqual({ previous: null, latest: T0 });
    const two = withOneMore(one, days(3), WEEK)!;
    expect(two).toEqual({ previous: T0, latest: days(3) });
    expect(withOneMore(two, days(5), WEEK)).toBeNull();
    expect(withOneMore(two, days(7).subtract({ milliseconds: 1 }), WEEK)).toBeNull();
    expect(withOneMore(two, days(7), WEEK)).toEqual({ previous: days(3), latest: days(7) });
  });

  it('never holds more than two mails in any seven days, however they are asked for', () => {
    let slots: ReturnType<typeof withOneMore> = null;
    const sent: Temporal.Instant[] = [];
    for (let hour = 0; hour < 24 * 60; hour += 5) {
      const next = withOneMore(slots, T0.add({ hours: hour }), WEEK);
      if (next === null) continue;
      slots = next;
      sent.push(next.latest);
    }
    expect(sent.length).toBeGreaterThan(10);
    sent.slice(2).forEach((mail, index) => {
      const third = mail.epochMilliseconds - sent[index]!.epochMilliseconds;
      expect(third).toBeGreaterThanOrEqual(7 * 24 * 3_600_000);
    });
  });

  it('follows the rule: one instead of two, in a longer or shorter window', () => {
    const one = { previous: null, latest: days(3) };
    const single = { perWindow: 1, windowDays: 30 };
    expect(withOneMore(null, T0, single)).toEqual({ previous: null, latest: T0 });
    expect(withOneMore(one, days(32), single)).toBeNull();
    expect(withOneMore(one, days(33), single)).toEqual({ previous: days(3), latest: days(33) });
    const two = { previous: T0, latest: days(1) };
    expect(withOneMore(two, days(1), { perWindow: 2, windowDays: 1 })).not.toBeNull();
    expect(withOneMore(two, days(29), { perWindow: 2, windowDays: 30 })).toBeNull();
  });

  it('keeps the order when this node’s clock is behind the last mail', () => {
    expect(withOneMore({ previous: null, latest: days(1) }, T0, WEEK)).toEqual({
      previous: days(1),
      latest: days(1),
    });
  });

  it('gives back only the mail that was not sent', () => {
    expect(withoutOne({ previous: null, latest: T0 }, T0)).toBeNull();
    expect(withoutOne({ previous: T0, latest: days(1) }, days(1))).toEqual({
      previous: null,
      latest: T0,
    });
    expect(withoutOne({ previous: T0, latest: days(1) }, T0)).toEqual({
      previous: null,
      latest: days(1),
    });
    expect(withoutOne({ previous: T0, latest: days(1) }, days(2))).toEqual({
      previous: T0,
      latest: days(1),
    });
  });
});

describe('quiet hours', () => {
  const night = { from: '20:00', until: '09:00' };
  it.each([
    ['2026-12-01T09:59:59Z', false], // 19:59:59 in Brisbane
    ['2026-12-01T10:00:00Z', true],
    ['2026-12-01T14:00:00Z', true], // midnight
    ['2026-12-01T22:59:59Z', true],
    ['2026-12-01T23:00:00Z', false], // 09:00
    ['2026-12-01T02:00:00Z', false],
  ])('%s in Brisbane is quiet: %s', (instant, quiet) => {
    expect(isQuietTime(at(instant), 'Australia/Brisbane', night)).toBe(quiet);
  });

  it('follows the clock of the place through daylight saving', () => {
    // 21:30Z is 08:30 in Melbourne in summer (UTC+11) and 07:30 in winter (UTC+10).
    const morning = { from: '20:00', until: '08:00' };
    expect(isQuietTime(at('2026-12-01T21:30:00Z'), 'Australia/Melbourne', morning)).toBe(false);
    expect(isQuietTime(at('2026-07-01T21:30:00Z'), 'Australia/Melbourne', morning)).toBe(true);
  });

  it('reads a window within one day too', () => {
    const noon = { from: '12:00', until: '14:00' };
    expect(isQuietTime(at('2026-12-01T03:00:00Z'), 'Australia/Brisbane', noon)).toBe(true);
    expect(isQuietTime(at('2026-12-01T04:00:00Z'), 'Australia/Brisbane', noon)).toBe(false);
  });
});

describe('the next start of the quiet hours', () => {
  const quiet = { from: '20:00', until: '09:00' };

  it.each([
    ['later today', '2026-12-25T01:00:00Z', '2026-12-25T10:00:00Z'],
    ['tomorrow, at its very start', '2026-12-25T10:00:00Z', '2026-12-26T10:00:00Z'],
    ['tomorrow, while it is quiet', '2026-12-25T12:00:00Z', '2026-12-26T10:00:00Z'],
  ])('is %s in Brisbane', (_name, now, start) => {
    expect(nextQuietStart(at(now), 'Australia/Brisbane', quiet)?.toString()).toBe(start);
  });

  it('follows a clock change of the zone', () => {
    // Sydney goes from +11 to +10 on 4 April 2027, 03:00.
    const start = nextQuietStart(at('2027-04-03T10:00:00Z'), 'Australia/Sydney', quiet);
    expect(start?.toString()).toBe('2027-04-04T10:00:00Z');
  });

  it('is never for an empty window', () => {
    const never = { from: '00:00', until: '00:00' };
    expect(nextQuietStart(at('2026-12-25T01:00:00Z'), 'Australia/Brisbane', never)).toBeNull();
  });
});
