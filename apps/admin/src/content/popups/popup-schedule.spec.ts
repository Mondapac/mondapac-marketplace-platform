import { describe, expect, it } from 'vitest';
import { FREQUENCY_PRESETS, frequencyOf, windowOf } from './popup-schedule.ts';

const ZONE = 'Australia/Brisbane';
/** Wednesday 23 December 2026, 10:00 in Brisbane. */
const WEDNESDAY = new Date('2026-12-23T00:00:00Z');

describe('how often: the ready choices', () => {
  it('reads each choice back from its numbers, and anything else as custom', () => {
    for (const name of ['gentle', 'normal', 'persistent'] as const) {
      expect(frequencyOf({ ...FREQUENCY_PRESETS[name], neverAgain: false })).toBe(name);
    }
    expect(frequencyOf({ maxViews: '3', restDays: '8', neverAgain: false })).toBe('custom');
    expect(frequencyOf({ maxViews: '', restDays: '', neverAgain: false })).toBe('custom');
    expect(frequencyOf({ ...FREQUENCY_PRESETS.normal, neverAgain: true })).toBe('custom');
  });
});

describe('the live window: the ready choices', () => {
  it('takes the next weekend, or the one that runs, on the clock of the zone', () => {
    const at = (now: string, zone = ZONE) => windowOf('weekend', '', new Date(now), zone);
    expect(windowOf('weekend', '', WEDNESDAY, ZONE)).toEqual({
      startsAt: '2026-12-26T00:00',
      endsAt: '2026-12-27T23:59',
    });
    // Friday 20:00 UTC is already Saturday 06:00 in Brisbane, and still Friday in Los Angeles.
    expect(at('2026-12-25T20:00:00Z')).toEqual({
      startsAt: '2026-12-26T06:00',
      endsAt: '2026-12-27T23:59',
    });
    expect(at('2026-12-25T20:00:00Z', 'America/Los_Angeles').startsAt).toBe('2026-12-26T00:00');
    // Sunday: what is left of it.
    expect(at('2026-12-27T02:30:00Z')).toEqual({
      startsAt: '2026-12-27T12:30',
      endsAt: '2026-12-27T23:59',
    });
  });

  it('counts 7 and 30 days from a start still ahead, else from now', () => {
    expect(windowOf('week', '2027-01-04T09:00', WEDNESDAY, ZONE)).toEqual({
      startsAt: '2027-01-04T09:00',
      endsAt: '2027-01-11T09:00',
    });
    for (const past of ['2026-12-01T09:00', '']) {
      expect(windowOf('month', past, WEDNESDAY, ZONE)).toEqual({
        startsAt: '2026-12-23T10:00',
        endsAt: '2027-01-22T10:00',
      });
    }
  });
});
