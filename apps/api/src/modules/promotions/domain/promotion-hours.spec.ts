import { Temporal } from '@mondapac/shared-kernel';
import {
  clockText,
  closesAt,
  isAlways,
  isOpenAt,
  minuteOf,
  sameHours,
  type PromotionHours,
} from './promotion-hours';

const EVERY_DAY = [1, 2, 3, 4, 5, 6, 7];
const hours = (
  timeZone: string,
  from: string,
  until: string,
  weekdays: readonly number[] = EVERY_DAY,
): PromotionHours => ({
  weekdays,
  fromMinute: minuteOf(from) ?? NaN,
  untilMinute: until === '24:00' ? 1440 : (minuteOf(until) ?? NaN),
  timeZone,
});
const open = (rule: PromotionHours, instant: string) =>
  isOpenAt(rule, Temporal.Instant.from(instant));

describe('the hours of a promotion', () => {
  it('has no limit without hours', () => {
    expect(isOpenAt(null, Temporal.Instant.from('2026-10-04T00:00:00Z'))).toBe(true);
  });

  // The same rule, "18:00 to 21:00", on six clocks.
  it.each([
    ['Australia/Brisbane', '+10:00'],
    ['Australia/Perth', '+08:00'],
    ['Australia/Sydney', '+11:00'],
    ['Australia/Adelaide', '+10:30'],
    ['Pacific/Auckland', '+13:00'],
    ['Australia/Eucla', '+08:45'],
  ])('starts and ends on the clock of %s', (zone, offset) => {
    const rule = hours(zone, '18:00', '21:00');
    expect(open(rule, `2026-12-15T17:59:59.999${offset}`)).toBe(false);
    expect(open(rule, `2026-12-15T18:00:00${offset}`)).toBe(true);
    expect(open(rule, `2026-12-15T20:59:59.999${offset}`)).toBe(true);
    expect(open(rule, `2026-12-15T21:00:00${offset}`)).toBe(false);
  });

  it('runs on its weekdays, of the owner and not of UTC', () => {
    const tuesday = hours('Australia/Brisbane', '00:00', '24:00', [2]);
    // Monday 14:00 UTC is midnight of Tuesday in Brisbane.
    expect(open(tuesday, '2026-12-14T13:59:59Z')).toBe(false);
    expect(open(tuesday, '2026-12-14T14:00:00Z')).toBe(true);
    expect(open(tuesday, '2026-12-15T13:59:59Z')).toBe(true);
    expect(open(tuesday, '2026-12-15T14:00:00Z')).toBe(false);
  });

  it('runs past midnight on the day it started, Sunday into Monday too', () => {
    const sunday = hours('Australia/Brisbane', '22:00', '02:00', [7]);
    expect(open(sunday, '2026-12-13T01:00:00+10:00')).toBe(false); // the night before
    expect(open(sunday, '2026-12-13T22:00:00+10:00')).toBe(true);
    expect(open(sunday, '2026-12-14T01:59:59+10:00')).toBe(true);
    expect(open(sunday, '2026-12-14T02:00:00+10:00')).toBe(false);
    expect(open(sunday, '2026-12-14T22:00:00+10:00')).toBe(false);
  });

  it('ends at midnight', () => {
    const evening = hours('Australia/Brisbane', '18:00', '24:00', [5]);
    expect(open(evening, '2026-12-18T23:59:59+10:00')).toBe(true);
    expect(open(evening, '2026-12-19T00:00:00+10:00')).toBe(false);
  });

  describe('when daylight saving starts (Sydney, 4 October 2026, 02:00 becomes 03:00)', () => {
    it('keeps the evening hours on the wall clock before and after', () => {
      const rule = hours('Australia/Sydney', '18:00', '21:00');
      expect(open(rule, '2026-10-03T08:00:00Z')).toBe(true); // 18:00 at +10:00
      expect(open(rule, '2026-10-03T07:59:59Z')).toBe(false);
      expect(open(rule, '2026-10-04T07:00:00Z')).toBe(true); // 18:00 at +11:00
      expect(open(rule, '2026-10-04T06:59:59Z')).toBe(false);
      expect(open(rule, '2026-10-04T10:00:00Z')).toBe(false); // 21:00 at +11:00
    });

    it('has no time in an hour that is skipped, and ends at the jump', () => {
      const skipped = hours('Australia/Sydney', '02:00', '03:00');
      expect(open(skipped, '2026-10-03T15:59:59Z')).toBe(false); // 01:59:59
      expect(open(skipped, '2026-10-03T16:00:00Z')).toBe(false); // 03:00
      const across = hours('Australia/Sydney', '01:00', '02:30');
      expect(open(across, '2026-10-03T15:59:59Z')).toBe(true);
      expect(open(across, '2026-10-03T16:00:00Z')).toBe(false);
    });
  });

  describe('when daylight saving ends (Sydney, 4 April 2027, 03:00 becomes 02:00)', () => {
    it('keeps the evening hours on the wall clock before and after', () => {
      const rule = hours('Australia/Sydney', '18:00', '21:00');
      expect(open(rule, '2027-04-03T07:00:00Z')).toBe(true); // 18:00 at +11:00
      expect(open(rule, '2027-04-04T07:00:00Z')).toBe(false); // 17:00 at +10:00
      expect(open(rule, '2027-04-04T08:00:00Z')).toBe(true); // 18:00 at +10:00
    });

    it('runs both times in an hour that is repeated', () => {
      const rule = hours('Australia/Sydney', '02:00', '02:30');
      expect(open(rule, '2027-04-03T15:15:00Z')).toBe(true); // 02:15 at +11:00
      expect(open(rule, '2027-04-03T15:45:00Z')).toBe(false);
      expect(open(rule, '2027-04-03T16:15:00Z')).toBe(true); // 02:15 at +10:00
      expect(open(rule, '2027-04-03T16:45:00Z')).toBe(false);
    });
  });

  it('follows both clock changes of Adelaide, and none in Brisbane and Perth', () => {
    const adelaide = hours('Australia/Adelaide', '18:00', '21:00');
    expect(open(adelaide, '2026-10-03T08:30:00Z')).toBe(true); // +09:30
    expect(open(adelaide, '2026-10-04T07:30:00Z')).toBe(true); // +10:30
    expect(open(adelaide, '2027-04-04T07:30:00Z')).toBe(false); // 17:00 at +09:30
    expect(open(adelaide, '2027-04-04T08:30:00Z')).toBe(true);
    for (const [zone, start] of [
      ['Australia/Brisbane', '08:00:00Z'],
      ['Australia/Perth', '10:00:00Z'],
    ] as const) {
      for (const day of ['2026-10-03', '2026-10-04', '2027-04-03', '2027-04-04']) {
        expect(open(hours(zone, '18:00', '21:00'), `${day}T${start}`)).toBe(true);
      }
    }
  });

  it('reads and writes times of the day', () => {
    expect(minuteOf('00:00')).toBe(0);
    expect(minuteOf('23:59')).toBe(1439);
    for (const text of ['24:00', '7:00', '12:60', '', null, 720]) expect(minuteOf(text)).toBeNull();
    expect([0, 1080, 1440].map(clockText)).toEqual(['00:00', '18:00', '00:00']);
  });

  it('knows a rule that leaves nothing out, and two that are the same', () => {
    const always = hours('Australia/Brisbane', '00:00', '24:00');
    expect(isAlways(always)).toBe(true);
    expect(isAlways({ ...always, weekdays: [1, 2] })).toBe(false);
    expect(isAlways({ ...always, untilMinute: 600 })).toBe(false);
    expect(sameHours(null, null)).toBe(true);
    expect(sameHours(always, null)).toBe(false);
    expect(sameHours(always, { ...always })).toBe(true);
    expect(sameHours(always, { ...always, timeZone: 'Australia/Perth' })).toBe(false);
    expect(sameHours({ ...always, weekdays: [1, 2] }, { ...always, weekdays: [1, 3] })).toBe(false);
  });
});

describe('when the hours close', () => {
  const closes = (rule: PromotionHours | null, now: string) =>
    closesAt(rule, Temporal.Instant.from(now))?.toString() ?? null;

  it('is never without hours', () => {
    expect(closes(null, '2026-12-15T08:00:00Z')).toBeNull();
  });

  it('is the end of the evening, of the night or of the last day in a row', () => {
    const at = (from: string, until: string, days?: readonly number[]) =>
      closes(hours('Australia/Brisbane', from, until, days), '2026-12-15T23:30:00+10:00');
    expect(at('18:00', '24:00')).toBe('2026-12-15T14:00:00Z');
    expect(at('22:00', '02:00')).toBe('2026-12-15T16:00:00Z');
    // Tuesday to Thursday, all day: not at the first midnight.
    expect(at('00:00', '24:00', [2, 3, 4])).toBe('2026-12-17T14:00:00Z');
  });

  // Against a walk minute by minute, over both clock changes of Sydney and a half-hour one.
  it.each([
    ['Australia/Sydney', '2026-10-03T00:00:00Z'],
    ['Australia/Sydney', '2027-04-03T00:00:00Z'],
    ['Australia/Lord_Howe', '2026-10-03T00:00:00Z'],
    ['Australia/Lord_Howe', '2027-04-03T00:00:00Z'],
  ])('is the first closed minute in %s from %s', (zone, start) => {
    const rules = [
      hours(zone, '18:00', '21:00'),
      hours(zone, '22:00', '02:30'),
      hours(zone, '01:30', '02:15'),
      hours(zone, '02:20', '02:10'),
      hours(zone, '00:00', '24:00', [7]),
      hours(zone, '03:00', '01:45', [6, 7]),
    ];
    for (const rule of rules) {
      for (let hour = 0; hour < 48; hour += 5) {
        const now = Temporal.Instant.from(start).add({ hours: hour, minutes: 7 });
        if (!isOpenAt(rule, now)) continue;
        let walk = now;
        while (isOpenAt(rule, walk)) walk = walk.add({ minutes: 1 });
        expect(closesAt(rule, now)?.toString()).toBe(walk.toString());
      }
    }
  });
});
