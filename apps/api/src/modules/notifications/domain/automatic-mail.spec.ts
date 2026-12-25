import { Temporal } from '@mondapac/shared-kernel';
import {
  isBlocked,
  mailInstant,
  mailPercent,
  nextTake,
  renderAutomaticMail,
  type AutomaticMailState,
} from './automatic-mail';

const NOW = Temporal.Instant.from('2027-01-03T02:00:00Z');
const kept = (state: AutomaticMailState, hoursAgo: number, occasion = 'a') => ({
  occasion,
  state,
  takenAt: NOW.subtract({ minutes: Math.round(hoursAgo * 60) }),
});

describe('taking an automatic email', () => {
  it('goes once for an occasion, and to another one after three days', () => {
    expect(nextTake([], 'a', NOW)).toBe('insert');
    expect(nextTake([kept('sent', 100)], 'a', NOW)).toBeNull();
    for (const state of [
      'taken',
      'sent',
      'held-out',
      'no-consent',
      'no-address',
      'failed',
    ] as const) {
      expect(nextTake([kept(state, 71.9)], 'b', NOW)).toBeNull();
      expect(nextTake([kept(state, 72)], 'b', NOW)).toBe('insert');
    }
  });

  it('tries again a day after a full week, and never within the day, whatever the occasion', () => {
    expect(nextTake([kept('weekly-limit', 23)], 'a', NOW)).toBeNull();
    expect(nextTake([kept('weekly-limit', 23)], 'b', NOW)).toBeNull();
    expect(nextTake([kept('weekly-limit', 24)], 'a', NOW)).toBe('retry');
    expect(nextTake([kept('weekly-limit', 24)], 'b', NOW)).toBe('insert');
    expect(isBlocked([kept('weekly-limit', 30), kept('sent', 40, 'b')], NOW)).toBe(true);
  });
});

describe('the text of an automatic email', () => {
  const shopUrl = 'https://shop.example/';

  it('leaves out a row without a value, also in a translation, and no other', () => {
    const values = { shopUrl, discount: '10%', minimum: null, cap: '$15.00' };
    const { text } = renderAutomaticMail('welcome-offer', 'en', values);
    expect(text).toContain('First order discount: 10%\nMaximum discount: $15.00\n');
    expect(text).not.toContain('Minimum spend');
    expect(text).not.toMatch(/\{\w+\}/);
    expect(text).not.toContain('\u0000');
  });

  it('writes the end with its day, time and zone, and a percentage without needless digits', () => {
    const end = Temporal.Instant.from('2027-01-03T13:59:00Z');
    expect(mailInstant(end, 'en-AU', 'Australia/Brisbane')).toBe(
      'Sunday 3 January 2027 at 11:59 pm AEST',
    );
    expect([mailPercent(1000), mailPercent(750), mailPercent(1)]).toEqual(['10%', '7.5%', '0.01%']);
  });
});
