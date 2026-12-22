import { Temporal } from '@mondapac/shared-kernel';
import type { Problems } from './fields';
import {
  parseRecurrence,
  readRecurrence,
  recurrenceSlotAt,
  recurrenceWindowProblems,
  storedRecurrence,
  UNREADABLE_RECURRENCE,
  type ShowcaseRecurrence,
} from './showcase-recurrence';

// Two zones with different offsets and daylight saving: the slot is wall-clock in each.
const ZONES = ['Australia/Sydney', 'Pacific/Auckland'] as const;
const at = (local: string, zone: string) =>
  Temporal.PlainDateTime.from(local).toZonedDateTime(zone).toInstant();
const parsed = (value: unknown): { recurrence: ShowcaseRecurrence | null; problems: Problems } => {
  const problems: Problems = [];
  return { recurrence: parseRecurrence(problems, 'recurrence', value), problems };
};

describe('showcase weekly recurrence (phase 5)', () => {
  describe('parsing', () => {
    it('reads a slot, sorts the days and defaults the preset to custom', () => {
      expect(parsed({ days: [7, 5, 6], from: '18:00', to: '22:00' })).toEqual({
        recurrence: { preset: 'custom', days: [5, 6, 7], from: '18:00', to: '22:00' },
        problems: [],
      });
      expect(parsed(null).recurrence).toBeNull();
      expect(parsed(undefined).recurrence).toBeNull();
      expect(parsed({ preset: 'eid', days: [1], from: '00:00', to: '24:00' }).recurrence).toEqual({
        preset: 'eid',
        days: [1],
        from: '00:00',
        to: '24:00',
      });
    });

    it('names every wrong field', () => {
      const { recurrence, problems } = parsed({
        preset: 'holiday',
        days: [1, 1],
        from: '9:00',
        to: '00:00',
      });
      expect(recurrence).toBeNull();
      expect(problems.map((problem) => problem.path)).toEqual(
        expect.arrayContaining([
          'recurrence.preset',
          'recurrence.days',
          'recurrence.from',
          'recurrence.to',
        ]),
      );
      expect(parsed({ days: [], from: '10:00', to: '11:00' }).problems.length).toBeGreaterThan(0);
      expect(parsed({ days: [8], from: '10:00', to: '11:00' }).problems.length).toBeGreaterThan(0);
      expect(parsed({ days: [1], from: '10:00', to: '10:00' }).problems).toEqual([
        { path: 'recurrence.to', code: 'same-as-from' },
      ]);
      expect(parsed({ days: [1], from: '10:00', to: '11:00', extra: true }).recurrence).toBeNull();
      expect(parsed('weekend').recurrence).toBeNull();
    });

    it('needs an end date, and a start date for the dated presets', () => {
      const end = Temporal.Instant.from('2027-03-01T00:00:00Z');
      const check = (
        preset: ShowcaseRecurrence['preset'],
        startsAt: Temporal.Instant | null,
        endsAt: Temporal.Instant | null,
      ) => {
        const problems: Problems = [];
        recurrenceWindowProblems(
          problems,
          '',
          { preset, days: [5], from: '18:00', to: '22:00' },
          { startsAt, endsAt },
        );
        return problems.map((problem) => problem.code);
      };
      expect(check('weekend', null, end)).toEqual([]);
      expect(check('custom', null, null)).toEqual(['required-with-recurrence']);
      expect(check('ramadan', null, end)).toEqual(['required-with-preset']);
      expect(check('eid', end, end)).toEqual([]);
    });

    it('round-trips the stored JSON and refuses a damaged row', () => {
      const recurrence = parsed({
        preset: 'weekend',
        days: [6, 7],
        from: '09:00',
        to: '21:00',
      }).recurrence!;
      expect(readRecurrence(storedRecurrence(recurrence))).toEqual(recurrence);
      expect(readRecurrence(null)).toBeNull();
      expect(
        readRecurrence({ preset: 'weekend', days: [7, 6, 7], from: '09:00', to: '21:00' }),
      ).toEqual(recurrence);
      // A damaged row never throws (the whole list would fail) and never shows: no day.
      const damaged = readRecurrence({ days: [9], from: 'x', to: 'y' });
      expect(damaged).toBe(UNREADABLE_RECURRENCE);
      expect(readRecurrence([1, 2])).toBe(UNREADABLE_RECURRENCE);
      for (const hour of ['00:00', '00:30', '12:00', '23:59']) {
        const now = at(`2027-01-15T${hour}`, 'Australia/Sydney');
        expect(recurrenceSlotAt(damaged!, now, 'Australia/Sydney').active).toBe(false);
      }
    });
  });

  describe.each(ZONES)('slots in %s', (zone) => {
    const fridayEvening: ShowcaseRecurrence = {
      preset: 'weekend',
      days: [5],
      from: '18:00',
      to: '22:00',
    };
    const lateNight: ShowcaseRecurrence = {
      preset: 'ramadan',
      days: [5],
      from: '20:00',
      to: '02:00',
    };

    it('is active from the start time up to (not including) the end time, on its days', () => {
      // 2027-01-15 is a Friday.
      expect(recurrenceSlotAt(fridayEvening, at('2027-01-15T17:59', zone), zone).active).toBe(
        false,
      );
      expect(recurrenceSlotAt(fridayEvening, at('2027-01-15T18:00', zone), zone)).toEqual({
        active: true,
        endsAt: at('2027-01-15T22:00', zone),
      });
      expect(recurrenceSlotAt(fridayEvening, at('2027-01-15T22:00', zone), zone).active).toBe(
        false,
      );
      expect(recurrenceSlotAt(fridayEvening, at('2027-01-16T19:00', zone), zone).active).toBe(
        false,
      );
    });

    it('runs past midnight into the next day', () => {
      expect(recurrenceSlotAt(lateNight, at('2027-01-15T23:30', zone), zone)).toEqual({
        active: true,
        endsAt: at('2027-01-16T02:00', zone),
      });
      // Saturday 01:00 belongs to Friday's slot, not to a Saturday one.
      expect(recurrenceSlotAt(lateNight, at('2027-01-16T01:00', zone), zone)).toEqual({
        active: true,
        endsAt: at('2027-01-16T02:00', zone),
      });
      expect(recurrenceSlotAt(lateNight, at('2027-01-16T02:00', zone), zone).active).toBe(false);
      expect(recurrenceSlotAt(lateNight, at('2027-01-15T01:00', zone), zone).active).toBe(false);
    });

    it('ends a whole-day slot at the next midnight', () => {
      const allDay: ShowcaseRecurrence = { preset: 'eid', days: [5], from: '00:00', to: '24:00' };
      expect(recurrenceSlotAt(allDay, at('2027-01-15T00:00', zone), zone)).toEqual({
        active: true,
        endsAt: at('2027-01-16T00:00', zone),
      });
      expect(recurrenceSlotAt(allDay, at('2027-01-16T00:00', zone), zone).active).toBe(false);
    });

    it('keeps its wall-clock hours across a daylight-saving change', () => {
      // A Sunday slot either side of the April change (clocks go back in both zones in 2027).
      const sunday: ShowcaseRecurrence = {
        preset: 'custom',
        days: [7],
        from: '09:00',
        to: '10:00',
      };
      const before = recurrenceSlotAt(sunday, at('2027-03-28T09:30', zone), zone);
      const after = recurrenceSlotAt(sunday, at('2027-04-04T09:30', zone), zone);
      expect(before).toEqual({ active: true, endsAt: at('2027-03-28T10:00', zone) });
      expect(after).toEqual({ active: true, endsAt: at('2027-04-04T10:00', zone) });
      // One week apart in wall time is not 168 hours across the change.
      expect(after.endsAt!.since(before.endsAt!).total({ unit: 'hours' })).toBe(169);
    });
  });
});
