import { describe, expect, it } from 'vitest';
import { formatDeadline } from '../src/format/instant.ts';

describe('formatDeadline', () => {
  const at = '2026-12-31T20:30:00Z';

  it("gives the day and time in the Market's zone, whatever the viewer's zone", () => {
    expect(formatDeadline(at, 'en-AU', 'Australia/Brisbane')).toMatch(
      /^Fri,? 1 Jan 2027,? (?:at )?6:30\sam\u00a0AEST$/u,
    );
    expect(formatDeadline(at, 'en', 'Etc/UTC')).toMatch(/^Thu, Dec 31, 2026, 8:30\sPM\u00a0UTC$/u);
  });

  it('keeps Latin digits and the Gregorian calendar in Persian', () => {
    expect(formatDeadline(at, 'fa', 'Australia/Brisbane')).toMatch(/2027.*6:30/u);
  });
});
