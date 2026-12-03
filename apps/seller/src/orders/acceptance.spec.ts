import { describe, expect, it } from 'vitest';
import { deadlineLeft, deadlineShare, isUrgent } from './acceptance.ts';

const now = Date.parse('2026-11-30T10:00:00.000Z');
const at = (ms: number) => new Date(now + ms).toISOString();

describe('deadlineLeft', () => {
  it('counts hours and whole minutes down', () => {
    expect(deadlineLeft(at(65 * 60_000 + 30_000), now)).toEqual({
      kind: 'left',
      hours: 1,
      minutes: 5,
    });
    expect(deadlineLeft(at(25 * 60_000), now)).toEqual({ kind: 'left', hours: 0, minutes: 25 });
  });

  it('says soon under a minute and overdue at or after the deadline', () => {
    expect(deadlineLeft(at(59_999), now)).toEqual({ kind: 'soon' });
    expect(deadlineLeft(at(0), now)).toEqual({ kind: 'overdue' });
    expect(deadlineLeft(at(-1), now)).toEqual({ kind: 'overdue' });
  });

  it('reads nothing from an unreadable instant', () => {
    expect(deadlineLeft('soon', now)).toBeNull();
  });

  it('is urgent in the last ten minutes, soon and overdue', () => {
    const left = (ms: number) => deadlineLeft(at(ms), now)!;
    expect(isUrgent(left(9 * 60_000))).toBe(true);
    expect(isUrgent(left(10 * 60_000))).toBe(false);
    expect(isUrgent(left(90 * 60_000))).toBe(false);
    expect(isUrgent(left(30_000))).toBe(true);
    expect(isUrgent(left(-5))).toBe(true);
  });
});

describe('deadlineShare', () => {
  const start = at(-15 * 60_000);
  it('is green above two thirds of the order own window left', () => {
    expect(deadlineShare(at(45 * 60_000), start, now)?.band).toBe('green');
  });
  it('is orange between one and two thirds, red in the last third', () => {
    expect(deadlineShare(at(30 * 60_000), start, now)?.band).toBe('orange');
    expect(deadlineShare(at(5 * 60_000), start, now)?.band).toBe('red');
  });
  it('is a full red bar once overdue, and null for an unreadable instant', () => {
    expect(deadlineShare(at(-1), start, now)).toEqual({ fraction: 1, band: 'red' });
    expect(deadlineShare('nope', start, now)).toBeNull();
  });
  it('uses the share of each order own window, not a fixed number of minutes', () => {
    // 20 min left of a 30 min window is orange; the same 20 min of a 4 h window is red.
    expect(deadlineShare(at(20 * 60_000), at(-10 * 60_000), now)?.band).toBe('orange');
    expect(deadlineShare(at(20 * 60_000), at(-220 * 60_000), now)?.band).toBe('red');
  });
});
