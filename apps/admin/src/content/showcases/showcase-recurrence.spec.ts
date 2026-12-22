import { describe, expect, it } from 'vitest';
import {
  NO_RECURRENCE,
  inSlotNow,
  recurrenceBodyOf,
  recurrenceFormOf,
  recurrenceProblem,
  withPreset,
} from './showcase-recurrence.ts';

const ZONE = 'Australia/Brisbane';
const dated = { startsAt: '2027-02-17T00:00', endsAt: '2027-03-19T00:00' };

describe('weekly recurrence in the panel', () => {
  it('reads none as off and writes off as no recurrence', () => {
    expect(recurrenceFormOf(null)).toEqual(NO_RECURRENCE);
    expect(recurrenceBodyOf(NO_RECURRENCE)).toBeNull();
  });

  it('shows the end of the day as 00:00 and sends it back as 24:00, days sorted once', () => {
    const form = recurrenceFormOf({ preset: 'weekend', days: [6, 7], from: '00:00', to: '24:00' });
    expect(form).toMatchObject({ repeat: true, to: '00:00' });
    expect(recurrenceBodyOf({ ...form, days: [7, 6, 7] })).toEqual({
      preset: 'weekend',
      days: [6, 7],
      from: '00:00',
      to: '24:00',
    });
  });

  it('fills a suggestion for each preset that the admin can change', () => {
    const on = { ...NO_RECURRENCE, repeat: true };
    expect(withPreset(on, 'weekend')).toMatchObject({ days: [6, 7], from: '00:00', to: '00:00' });
    expect(withPreset(on, 'ramadan')).toMatchObject({
      days: [1, 2, 3, 4, 5, 6, 7],
      from: '17:00',
      to: '02:00',
    });
    expect(withPreset(on, 'eid').days).toHaveLength(7);
  });

  it('checks days, hours and the dates a repeat needs', () => {
    const on = { ...NO_RECURRENCE, repeat: true, days: [1] };
    expect(recurrenceProblem(NO_RECURRENCE, { startsAt: '', endsAt: '' })).toBeNull();
    expect(recurrenceProblem({ ...on, days: [] }, dated)).toBe('days');
    expect(recurrenceProblem({ ...on, from: '9' }, dated)).toBe('time');
    expect(recurrenceProblem({ ...on, from: '10:00', to: '10:00' }, dated)).toBe('same');
    expect(recurrenceProblem({ ...on, from: '00:00', to: '00:00' }, dated)).toBeNull();
    expect(recurrenceProblem(on, { ...dated, endsAt: '' })).toBe('needs-end');
    expect(recurrenceProblem({ ...on, preset: 'ramadan' }, { ...dated, startsAt: '' })).toBe(
      'needs-start',
    );
    expect(recurrenceProblem(on, { ...dated, startsAt: '' })).toBeNull();
  });

  it('tells whether now is inside a slot on the Market clock, past midnight too', () => {
    const evenings = { preset: 'ramadan' as const, days: [3], from: '17:00', to: '02:00' };
    // Wednesday 23 Dec 2026, 18:00 in Brisbane (UTC+10).
    expect(inSlotNow(evenings, new Date('2026-12-23T08:00:00Z'), ZONE)).toBe(true);
    // Thursday 01:30 belongs to Wednesday's slot.
    expect(inSlotNow(evenings, new Date('2026-12-23T15:30:00Z'), ZONE)).toBe(true);
    // Thursday 02:00 is past it; Wednesday 16:59 is before it.
    expect(inSlotNow(evenings, new Date('2026-12-23T16:00:00Z'), ZONE)).toBe(false);
    expect(inSlotNow(evenings, new Date('2026-12-23T06:59:00Z'), ZONE)).toBe(false);
    const allDay = { preset: 'weekend' as const, days: [6], from: '00:00', to: '24:00' };
    // Saturday 26 Dec 23:59 in Brisbane.
    expect(inSlotNow(allDay, new Date('2026-12-26T13:59:00Z'), ZONE)).toBe(true);
  });
});
