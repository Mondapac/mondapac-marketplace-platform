import { Temporal } from '@mondapac/shared-kernel';
import { storeOpeningAt } from './store-opening';
import { nextOpeningAt, storeStateAt, type OpenPeriod, type StoreSchedule } from './store-schedule';

// What a buyer is told, in both test Markets' zones and in one that changes its clock.
const ZONES = ['Australia/Brisbane', 'Asia/Kuala_Lumpur', 'Australia/Sydney'] as const;
const date = (text: string) => Temporal.PlainDate.from(text);
const week = (startMinute: number, lengthMinutes: number, days = [1, 2, 3, 4, 5, 6, 7]) =>
  days.map((startDay) => ({ startDay, startMinute, lengthMinutes }));
const closedDay = (day: string, periods: OpenPeriod[] = [], label: string | null = null) => ({
  date: date(day),
  periods,
  label,
});

describe.each(ZONES)('what a buyer is told of a store in %s', (zone) => {
  const at = (local: string) =>
    Temporal.PlainDateTime.from(local).toZonedDateTime(zone).toInstant();
  const store = (over: Partial<StoreSchedule> = {}): StoreSchedule => ({
    zone,
    weekOf: 'store',
    week: week(9 * 60, 8 * 60, [1, 2, 3, 4, 5]), // Monday to Friday, 9:00 to 17:00
    specialDays: [],
    closedDays: null,
    shortStatus: null,
    version: 1,
    ...over,
  });
  const closing = {
    firstDate: date('2027-01-06'),
    lastDate: date('2027-01-08'),
    startsAt: null,
    message: 'Back soon',
  };

  it('says until when it is open, also past midnight', () => {
    expect(storeOpeningAt(store(), at('2027-01-04T10:00'))).toMatchObject({
      status: 'open',
      openNow: true,
      closesAt: at('2027-01-04T17:00'),
      opensAt: null,
      changesAt: at('2027-01-04T17:00'),
    });
    const late = store({ week: week(18 * 60, 8 * 60) });
    expect(storeOpeningAt(late, at('2027-01-05T01:30'))).toMatchObject({
      openNow: true,
      closesAt: at('2027-01-05T02:00'),
    });
  });

  it('says when it opens next, over a weekend, a special day and closed days', () => {
    const friday = at('2027-01-08T18:00');
    expect(storeOpeningAt(store(), friday)).toMatchObject({
      openNow: false,
      closesAt: null,
      opensAt: at('2027-01-11T09:00'),
    });
    const special = store({ specialDays: [closedDay('2027-01-11')] });
    expect(storeOpeningAt(special, friday).opensAt).toEqual(at('2027-01-12T09:00'));
    expect(storeOpeningAt(store({ closedDays: closing }), at('2027-01-07T10:00'))).toMatchObject({
      status: 'closed',
      opensAt: at('2027-01-11T09:00'),
      closedDays: {
        firstDate: closing.firstDate,
        lastDate: closing.lastDate,
        message: 'Back soon',
      },
    });
  });

  it('keeps the words of a planned closing until it begins, and drops a past one', () => {
    const planned = storeOpeningAt(store({ closedDays: closing }), at('2027-01-04T10:00'));
    expect(planned).toMatchObject({ status: 'open', closedDays: { message: null } });
    const past = storeOpeningAt(store({ closedDays: closing }), at('2027-01-09T00:30'));
    expect(past.closedDays).toBeNull();
  });

  it('gives no closing for a store that never closes, and no opening for one that never opens', () => {
    const always = storeOpeningAt(store({ week: week(0, 1440) }), at('2027-01-04T10:00'));
    expect(always).toMatchObject({ openNow: true, closesAt: null, opensAt: null });
    const never = storeOpeningAt(store({ week: [] }), at('2027-01-04T10:00'));
    expect(never).toMatchObject({ openNow: false, opensAt: null, changesAt: null });
  });

  it('gives the extra minutes only while busy, and the real opening after a pause', () => {
    const now = at('2027-01-04T16:30');
    const busy = {
      kind: 'busy' as const,
      startsAt: at('2027-01-04T16:00'),
      until: at('2027-01-04T16:45'),
      extraMinutes: 15,
    };
    expect(storeOpeningAt(store({ shortStatus: busy }), now)).toMatchObject({
      status: 'busy',
      extraMinutes: 15,
      changesAt: busy.until,
      closesAt: at('2027-01-04T17:00'),
    });
    expect(storeOpeningAt(store({ shortStatus: busy }), busy.until).extraMinutes).toBeNull();
    // The pause ends after closing time: the store is back the next morning.
    const paused = {
      kind: 'paused' as const,
      startsAt: busy.startsAt,
      until: at('2027-01-04T17:30'),
    };
    expect(storeOpeningAt(store({ shortStatus: paused }), now)).toMatchObject({
      status: 'paused',
      openNow: false,
      opensAt: at('2027-01-05T09:00'),
    });
  });

  it('shows the special days from today, four weeks ahead, by date', () => {
    const specialDays = ['2027-02-02', '2027-02-01', '2027-01-04', '2027-01-03'].map((day) =>
      closedDay(day),
    );
    const shown = storeOpeningAt(store({ specialDays }), at('2027-01-04T10:00')).specialDays;
    expect(shown.map((day) => day.date.toString())).toEqual(['2027-01-04', '2027-02-01']);
  });

  it('agrees with the rules every other reader uses', () => {
    const schedules = [
      store(),
      store({ week: week(18 * 60, 9 * 60), specialDays: [closedDay('2027-01-06')] }),
      store({ closedDays: closing }),
      store({ closedDays: { ...closing, startsAt: at('2027-01-06T11:00') } }),
      store({
        shortStatus: {
          kind: 'paused',
          startsAt: at('2027-01-05T10:00'),
          until: at('2027-01-05T12:00'),
        },
      }),
    ];
    for (const one of schedules) {
      for (let step = 0; step < 24; step += 1) {
        const now = at('2027-01-04T00:00').add({ minutes: step * 307 });
        const told = storeOpeningAt(one, now);
        const { status, openNow, changesAt } = storeStateAt(one, now);
        expect({ ...told }).toMatchObject({ status, openNow, changesAt });
        expect(told.openNow ? now : told.opensAt).toEqual(nextOpeningAt(one, now));
      }
    }
  });
});
