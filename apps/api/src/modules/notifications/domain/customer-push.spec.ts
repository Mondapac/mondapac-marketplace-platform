import { Temporal } from '@mondapac/shared-kernel';
import { keptSeconds } from './customer-push';

describe('how long a marketing notification waits for a device that is off', () => {
  const now = Temporal.Instant.from('2026-12-25T01:00:00Z');
  const after = (hours: number) => now.add({ minutes: hours * 60 });

  it.each([
    ['at most twelve hours', [after(20), null], 12 * 3600],
    [
      'until the quiet hours or the end of the campaign, the first of them',
      [after(9), after(2)],
      7200,
    ],
    ['not at all when that is now or past', [after(-1), after(5)], 0],
    ['twelve hours without an end', [null], 12 * 3600],
  ])('is %s', (_name, ends, seconds) => {
    expect(keptSeconds(now, ends)).toBe(seconds);
  });
});
