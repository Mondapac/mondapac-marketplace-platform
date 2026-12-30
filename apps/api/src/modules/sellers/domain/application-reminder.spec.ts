import { Temporal } from '@mondapac/shared-kernel';
import {
  REMINDERS_MAX,
  reminderDue,
  reminderRefusal,
  reminderStandingOf,
  STEPS_TOTAL,
  type RemindersSent,
} from './application-reminder';

// When an unfinished application is reminded of (seller sign-up journey PR 4.1).

const WORK = Temporal.Instant.from('2026-12-01T00:00:00Z');
const after = (days: number, minutes = 0) => WORK.add({ minutes: days * 24 * 60 + minutes });
const sent = (sentCount: number, lastSentAt: Temporal.Instant, stopped = false): RemindersSent => ({
  sentCount,
  lastSentAt,
  stoppedAt: stopped ? lastSentAt : null,
});

describe('when a reminder is due', () => {
  it.each([
    ['the first, 1 day after the last work', null, 1],
    ['the second, 3 days after it', sent(1, after(1)), 3],
    ['the third, 7 days after it', sent(2, after(3)), 7],
  ])('%s', (_name, before, day) => {
    expect(reminderDue(WORK, before, after(day, -1))).toBe(false);
    expect(reminderDue(WORK, before, after(day))).toBe(true);
  });

  it('is never due again after the last one', () => {
    expect(REMINDERS_MAX).toBe(3);
    for (const day of [8, 14, 30])
      expect(reminderDue(WORK, sent(3, after(7)), after(day))).toBe(false);
  });

  it('is never due once the seller stopped them', () => {
    expect(reminderDue(WORK, sent(1, after(1), true), after(5))).toBe(false);
  });

  it('never sends two at once when the first one went out late', () => {
    // The switch went on at day 20: the next ones keep the 2 and 4 days between them.
    const first = sent(1, after(20));
    expect(reminderDue(WORK, first, after(20, 60))).toBe(false);
    expect(reminderDue(WORK, first, after(22))).toBe(true);
    expect(reminderDue(WORK, sent(2, after(22)), after(25))).toBe(false);
    expect(reminderDue(WORK, sent(2, after(22)), after(26))).toBe(true);
  });

  it('starts counting again when the seller works on the application', () => {
    const work = after(2);
    expect(reminderDue(work, sent(1, after(1)), after(4))).toBe(false);
    expect(reminderDue(work, sent(1, after(1)), after(5))).toBe(true);
  });

  it('leaves alone what nobody touched for more than 30 days', () => {
    expect(reminderDue(WORK, null, after(30))).toBe(true);
    expect(reminderDue(WORK, null, after(30, 1))).toBe(false);
  });
});

describe('a reminder an admin sends', () => {
  it.each([
    ['nothing went out yet', null, null],
    ['the last one is a day old', sent(1, WORK.subtract({ hours: 24 })), null],
    ['the last one is younger', sent(1, WORK.subtract({ hours: 23, minutes: 59 })), 'too-soon'],
    ['all went out', sent(3, WORK.subtract({ hours: 90 })), 'limit-reached'],
    ['the seller stopped them', sent(1, WORK.subtract({ hours: 90 }), true), 'stopped'],
  ])('%s', (_name, before, expected) => {
    expect(reminderRefusal(before, WORK)).toBe(expected);
  });
});

describe('the step the mail names', () => {
  it('is the first one that misses something, of the four the panel shows', () => {
    expect(STEPS_TOTAL).toBe(4);
    expect(reminderStandingOf(['slug', 'storeName'])).toEqual({ kind: 'step', step: 2 });
    expect(reminderStandingOf(['address', 'phone'])).toEqual({ kind: 'step', step: 1 });
    expect(reminderStandingOf(['timezone'])).toEqual({ kind: 'step', step: 3 });
    expect(reminderStandingOf([])).toEqual({ kind: 'ready' });
  });
});
