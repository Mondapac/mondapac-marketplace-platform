import { Temporal } from '@mondapac/shared-kernel';
import {
  addOpenMinutes,
  firstOpeningOnLaterDate,
  isStoreOpenAt,
  nextOpeningAt,
  openSpans,
  openTimesPast,
  storeBreakAt,
  storeStateAt,
  weekOfBusinessHours,
  type ClosedDays,
  type SpecialDay,
  type StoreSchedule,
  type WeeklyPeriod,
} from './store-schedule';

// Both test Markets' zones: Sydney changes its clock, Brisbane and Kuala Lumpur never do.
const SYDNEY = 'Australia/Sydney';
const BRISBANE = 'Australia/Brisbane';
const KUALA_LUMPUR = 'Asia/Kuala_Lumpur';

const at = (local: string, zone = BRISBANE) =>
  Temporal.PlainDateTime.from(local).toZonedDateTime(zone).toInstant();
const date = (text: string) => Temporal.PlainDate.from(text);
const local = (instant: Temporal.Instant | null, zone = BRISBANE) =>
  instant === null
    ? null
    : instant.toZonedDateTimeISO(zone).toPlainDateTime().toString({ smallestUnit: 'minute' });

const every = (startMinute: number, lengthMinutes: number, days = [1, 2, 3, 4, 5, 6, 7]) =>
  days.map((startDay): WeeklyPeriod => ({ startDay, startMinute, lengthMinutes }));
const special = (day: string, periods: SpecialDay['periods'] = []): SpecialDay => ({
  date: date(day),
  periods,
  label: null,
});
const closing = (first: string, last: string, startsAt: Temporal.Instant | null = null) =>
  ({ firstDate: date(first), lastDate: date(last), startsAt, message: null }) satisfies ClosedDays;

const schedule = (over: Partial<StoreSchedule> = {}): StoreSchedule => ({
  zone: BRISBANE,
  weekOf: 'store',
  week: every(9 * 60, 8 * 60, [1, 2, 3, 4, 5]), // Monday to Friday, 9:00 to 17:00
  specialDays: [],
  closedDays: null,
  shortStatus: null,
  version: 1,
  ...over,
});

describe('the week', () => {
  it.each([BRISBANE, KUALA_LUMPUR])('opens at the opening and not at the closing (%s)', (zone) => {
    const store = schedule({ zone });
    expect(isStoreOpenAt(store, at('2027-01-04T08:59', zone))).toBe(false);
    expect(isStoreOpenAt(store, at('2027-01-04T09:00', zone))).toBe(true);
    expect(isStoreOpenAt(store, at('2027-01-04T16:59', zone))).toBe(true);
    expect(isStoreOpenAt(store, at('2027-01-04T17:00', zone))).toBe(false);
  });

  it('keeps the night of a day open past midnight, also from Sunday into Monday', () => {
    const store = schedule({ week: every(22 * 60, 6 * 60, [7]) });
    expect(isStoreOpenAt(store, at('2027-01-04T03:59'))).toBe(true); // Monday
    expect(isStoreOpenAt(store, at('2027-01-04T04:00'))).toBe(false);
    expect(isStoreOpenAt(store, at('2027-01-04T23:00'))).toBe(false);
  });

  it('is open all the time with a full day every day', () => {
    const store = schedule({ week: every(0, 1440) });
    expect(isStoreOpenAt(store, at('2027-01-04T00:00'))).toBe(true);
    // No change is planned inside the walk that a reader must know: the days touch.
    expect(storeStateAt(store, at('2027-01-04T10:00')).openNow).toBe(true);
  });

  it('counts open minutes over the nights and the weekend', () => {
    // Friday 16:00: one hour left, then Monday.
    expect(local(addOpenMinutes(schedule(), at('2027-01-08T16:00'), 90))).toBe('2027-01-11T09:30');
    // A minute that ends exactly at the closing stays on that day.
    expect(local(addOpenMinutes(schedule(), at('2027-01-08T16:00'), 60))).toBe('2027-01-08T17:00');
    // While closed the count starts at the opening.
    expect(local(addOpenMinutes(schedule(), at('2027-01-09T12:00'), 30))).toBe('2027-01-11T09:30');
  });

  it('gives no time past the walk, and none for a count that is no whole number', () => {
    const store = schedule({ week: every(0, 1, [1]) });
    expect(addOpenMinutes(store, at('2027-01-04T10:00'), 8)).not.toBeNull();
    expect(addOpenMinutes(store, at('2027-01-04T10:00'), 9)).toBeNull();
    expect(addOpenMinutes(store, at('2027-01-04T10:00'), -1)).toBeNull();
    expect(addOpenMinutes(store, at('2027-01-04T10:00'), 1.5)).toBeNull();
  });
});

describe('a clock change inside a night (Sydney)', () => {
  const nights = schedule({ zone: SYDNEY, week: every(22 * 60, 6 * 60) }); // 22:00 to 04:00

  it('closes when the clock says 04:00, on the short and on the long night', () => {
    // 4 October 2026: 02:00 becomes 03:00. 4 April 2027: 03:00 becomes 02:00.
    const lengthOf = (day: string) => {
      const [span] = openSpans(nights, date(day), 1);
      expect(local(span!.end, SYDNEY)?.slice(11)).toBe('04:00');
      return span!.start.until(span!.end).total('hours');
    };
    expect(lengthOf('2026-10-02')).toBe(6);
    expect(lengthOf('2026-10-03')).toBe(5);
    expect(lengthOf('2027-04-03')).toBe(7);
  });

  it('counts real minutes through the change', () => {
    // Five real hours of the short night, so six hours of promise reach into the next evening.
    expect(local(addOpenMinutes(nights, at('2026-10-03T22:00', SYDNEY), 360), SYDNEY)).toBe(
      '2026-10-04T23:00',
    );
    expect(local(addOpenMinutes(nights, at('2027-04-03T22:00', SYDNEY), 360), SYDNEY)).toBe(
      '2027-04-04T03:00',
    );
  });

  it('counts an hour once when the change pushes two periods over each other', () => {
    // 01:30 to 02:30 and 02:30 to 03:30 on the short night: 02:30 does not exist and reads 03:30.
    const store = schedule({
      zone: SYDNEY,
      week: [],
      specialDays: [
        special('2026-10-04', [
          { startMinute: 90, lengthMinutes: 60 },
          { startMinute: 150, lengthMinutes: 60 },
        ]),
      ],
    });
    const spans = openSpans(store, date('2026-10-04'), 1);
    const minutes = spans.reduce((sum, s) => sum + s.start.until(s.end).total('minutes'), 0);
    expect(minutes).toBe(60);
  });
});

describe('special days and closings', () => {
  it('replaces the week of a date whole, and keeps the evening before', () => {
    const store = schedule({
      week: every(18 * 60, 8 * 60), // 18:00 to 02:00
      specialDays: [
        special('2027-01-05'),
        special('2027-01-06', [{ startMinute: 600, lengthMinutes: 60 }]),
      ],
    });
    expect(isStoreOpenAt(store, at('2027-01-05T01:00'))).toBe(true); // Monday's night
    expect(isStoreOpenAt(store, at('2027-01-05T19:00'))).toBe(false);
    expect(isStoreOpenAt(store, at('2027-01-06T10:30'))).toBe(true);
    expect(isStoreOpenAt(store, at('2027-01-06T19:00'))).toBe(false);
  });

  it('lets the evening before a planned closing run to its end', () => {
    const store = schedule({
      week: every(18 * 60, 8 * 60),
      closedDays: closing('2027-01-05', '2027-01-06'),
    });
    expect(storeStateAt(store, at('2027-01-05T01:00'))).toMatchObject({
      status: 'open',
      openNow: true,
    });
    expect(storeStateAt(store, at('2027-01-05T02:00')).status).toBe('closed');
    expect(local(nextOpeningAt(store, at('2027-01-05T12:00')))).toBe('2027-01-07T18:00');
    // The closing ends at midnight; the hours start again at 18:00.
    expect(local(storeStateAt(store, at('2027-01-05T12:00')).changesAt)).toBe('2027-01-07T00:00');
  });

  it('stops everything at the instant of a closing made for today, also the night before', () => {
    const now = at('2027-01-05T01:00');
    const store = schedule({
      week: every(18 * 60, 8 * 60),
      closedDays: closing('2027-01-05', '2027-01-05', now),
    });
    expect(isStoreOpenAt(store, at('2027-01-05T00:59'))).toBe(true);
    expect(storeStateAt(store, now)).toMatchObject({ status: 'closed', openNow: false });
    expect(local(nextOpeningAt(store, now))).toBe('2027-01-06T18:00');
  });

  it('puts a closing over a special day with hours', () => {
    const store = schedule({
      specialDays: [special('2027-01-05', [{ startMinute: 600, lengthMinutes: 60 }])],
      closedDays: closing('2027-01-05', '2027-01-05'),
    });
    expect(isStoreOpenAt(store, at('2027-01-05T10:30'))).toBe(false);
  });
});

describe('busy and paused', () => {
  const paused = schedule({
    shortStatus: {
      kind: 'paused',
      startsAt: at('2027-01-04T10:00'),
      until: at('2027-01-04T11:00'),
    },
  });

  it('takes the paused time out of the open time and changes nothing else', () => {
    expect(isStoreOpenAt(paused, at('2027-01-04T09:59'))).toBe(true);
    expect(isStoreOpenAt(paused, at('2027-01-04T10:00'))).toBe(false);
    expect(isStoreOpenAt(paused, at('2027-01-04T11:00'))).toBe(true);
    // An hour of work before 11:00 waits until after the pause.
    expect(local(addOpenMinutes(paused, at('2027-01-04T09:30'), 60))).toBe('2027-01-04T11:30');
    expect(storeStateAt(paused, at('2027-01-04T10:30'))).toEqual({
      status: 'paused',
      openNow: false,
      changesAt: at('2027-01-04T11:00'),
    });
  });

  it('says busy and leaves the hours as they are', () => {
    const busy = schedule({
      shortStatus: {
        kind: 'busy',
        startsAt: at('2027-01-04T10:00'),
        until: at('2027-01-04T11:00'),
        extraMinutes: 30,
      },
    });
    expect(storeStateAt(busy, at('2027-01-04T10:30'))).toMatchObject({
      status: 'busy',
      openNow: true,
    });
    expect(storeStateAt(busy, at('2027-01-04T11:00')).status).toBe('open');
    expect(local(addOpenMinutes(busy, at('2027-01-04T09:30'), 60))).toBe('2027-01-04T10:30');
  });

  it('finds the first opening of a later date, whatever pause runs now', () => {
    expect(local(firstOpeningOnLaterDate(paused, at('2027-01-04T10:30')))).toBe('2027-01-05T09:00');
    // Friday before the opening: Monday, not the same day.
    expect(local(firstOpeningOnLaterDate(paused, at('2027-01-08T07:00')))).toBe('2027-01-11T09:00');
  });
});

describe('the break of a store', () => {
  const pause = (from: string, until: string) =>
    ({ kind: 'paused', startsAt: at(from), until: at(until) }) as const;

  it('ends with the pause, or at the midnight after the last closed date', () => {
    const paused = schedule({ shortStatus: pause('2027-01-04T10:00', '2027-01-04T12:00') });
    expect(storeBreakAt(paused, at('2027-01-04T11:00'))).toEqual({
      kind: 'paused',
      until: at('2027-01-04T12:00'),
    });
    const closed = schedule({ closedDays: closing('2027-01-05', '2027-01-06') });
    expect(storeBreakAt(closed, at('2027-01-05T10:00'))).toEqual({
      kind: 'closed',
      lastDate: date('2027-01-06'),
      until: at('2027-01-07T00:00'),
    });
  });

  it('is the paused and closed of the state, hour by hour', () => {
    const night = every(18 * 60, 8 * 60);
    const stores = [
      schedule(),
      schedule({ shortStatus: pause('2027-01-04T10:00', '2027-01-04T12:00') }),
      schedule({
        shortStatus: {
          kind: 'busy',
          startsAt: at('2027-01-04T10:00'),
          until: at('2027-01-04T12:00'),
          extraMinutes: 15,
        },
      }),
      schedule({ week: night, closedDays: closing('2027-01-05', '2027-01-05') }),
      schedule({
        week: night,
        closedDays: closing('2027-01-04', '2027-01-05', at('2027-01-04T20:30')),
        shortStatus: pause('2027-01-04T19:00', '2027-01-06T01:00'),
      }),
      schedule({
        week: night,
        closedDays: closing('2027-01-05', '2027-01-05'),
        shortStatus: pause('2027-01-04T23:00', '2027-01-05T01:00'),
      }),
    ];
    for (const store of stores) {
      for (let hour = 0; hour < 72; hour += 1) {
        const instant = at('2027-01-04T00:00').add({ hours: hour });
        const { status } = storeStateAt(store, instant);
        const expected = status === 'paused' || status === 'closed' ? status : undefined;
        expect(storeBreakAt(store, instant)?.kind).toBe(expected);
      }
    }
  });
});

describe('the open time any pause can end in', () => {
  const shown = (store: StoreSchedule, from: string, until: string) =>
    openTimesPast(store, at(from), at(until)).map((span) => [local(span.start), local(span.end)]);
  const twice = [...every(9 * 60, 3 * 60), ...every(14 * 60, 4 * 60)];

  it('goes up to the first stretch that ends after the given instant', () => {
    const day = '2027-01-04';
    expect(shown(schedule({ week: twice }), `${day}T10:00`, `${day}T11:00`)).toEqual([
      [`${day}T09:00`, `${day}T12:00`],
    ]);
    // A pause that ends in the break, or at the closing itself, needs the stretch after it.
    for (const until of ['12:00', '13:00', '17:59']) {
      expect(shown(schedule({ week: twice }), `${day}T10:00`, `${day}T${until}`)).toHaveLength(2);
    }
  });

  it('leaves the pause out and the closed days in', () => {
    const paused = {
      kind: 'paused' as const,
      startsAt: at('2027-01-04T10:00'),
      until: at('2027-01-04T11:00'),
    };
    const store = schedule({
      shortStatus: paused,
      closedDays: closing('2027-01-05', '2027-01-06'),
    });
    expect(shown(store, '2027-01-04T10:30', '2027-01-07T09:00')).toEqual([
      ['2027-01-04T09:00', '2027-01-04T17:00'],
      ['2027-01-07T09:00', '2027-01-07T17:00'],
    ]);
  });

  it('is one stretch where periods touch, and empty when the store never opens', () => {
    const night = schedule({ week: every(0, 24 * 60) });
    expect(shown(night, '2027-01-04T10:00', '2027-01-04T11:00')).toHaveLength(1);
    expect(shown(schedule({ week: [] }), '2027-01-04T10:00', '2027-01-04T11:00')).toEqual([]);
  });
});

describe("the Market's hours as a week", () => {
  it('reads days, opening and closing', () => {
    expect(weekOfBusinessHours({ days: [1, 2], open: '09:30', close: '17:00' })).toEqual([
      { startDay: 1, startMinute: 570, lengthMinutes: 450 },
      { startDay: 2, startMinute: 570, lengthMinutes: 450 },
    ]);
  });

  it('is null for hours that never open', () => {
    expect(weekOfBusinessHours({ days: [], open: '09:00', close: '17:00' })).toBeNull();
    expect(weekOfBusinessHours({ days: [1], open: '17:00', close: '09:00' })).toBeNull();
  });
});
