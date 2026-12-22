import { describe, expect, it } from 'vitest';
import { endDateOf, nextChangeIn, tickMs, timeLeftOf } from '../src/home/showcase-time.ts';

const END = Date.parse('2026-12-28T10:00:00Z');
const HOUR = 3_600_000;

describe('time left of a special', () => {
  it('says the end date until the last 24 hours', () => {
    expect(timeLeftOf(END, END - 24 * HOUR).mode).toBe('date');
    expect(timeLeftOf(END, END - 5 * 24 * HOUR).mode).toBe('date');
  });
  it('counts hours and minutes in the last 24 hours', () => {
    expect(timeLeftOf(END, END - (22 * HOUR + 32 * 60_000 + 10_000))).toEqual({
      mode: 'hours',
      hours: 22,
      minutes: 32,
    });
    expect(timeLeftOf(END, END - HOUR)).toEqual({ mode: 'hours', hours: 1, minutes: 0 });
  });
  it('counts minutes and seconds in the last hour', () => {
    expect(timeLeftOf(END, END - (32 * 60_000 + 29_000))).toEqual({
      mode: 'minutes',
      minutes: 32,
      seconds: 29,
    });
  });
  it('is ended at the end and after it', () => {
    expect(timeLeftOf(END, END).mode).toBe('ended');
    expect(timeLeftOf(END, END + 1).mode).toBe('ended');
  });
  it('ticks each second only in the last hour, never after the end', () => {
    expect(tickMs(timeLeftOf(END, END - 1000))).toBe(1000);
    expect(tickMs(timeLeftOf(END, END - 2 * HOUR))).toBe(60_000);
    expect(tickMs(timeLeftOf(END, END + 1))).toBeNull();
  });
  it('writes the date with Latin digits', () => {
    expect(endDateOf(Date.parse('2026-12-28T12:00:00Z'), 'en')).toMatch(/28/u);
  });
  it('writes the end date in the Market zone when it is known', () => {
    const late = Date.parse('2026-12-28T23:30:00Z');
    expect(endDateOf(late, 'en', 'UTC')).toBe('28 Dec');
    expect(endDateOf(late, 'en', 'Australia/Brisbane')).toBe('29 Dec');
  });
  it('changes on a boundary of the time left, not of the clock minute', () => {
    const now = END - (2 * HOUR + 30_000 + 7_000);
    const left = timeLeftOf(END, now);
    // 2h 0m 37s left: the text next changes when 37 s have passed (the minute turns).
    expect(nextChangeIn(left, END - now)).toBe(37_000 + 5);
    expect(nextChangeIn(timeLeftOf(END, END), 0)).toBeNull();
  });
});
