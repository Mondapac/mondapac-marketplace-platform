import { describe, expect, it } from 'vitest';
import { deadlineLeft, isUrgent } from './acceptance.ts';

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
