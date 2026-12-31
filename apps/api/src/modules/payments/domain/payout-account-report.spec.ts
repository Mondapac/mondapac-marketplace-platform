import { Temporal } from '@mondapac/shared-kernel';
import { isReportResolution, reportPauseEnd } from './payout-account-report';

describe('a report of a payout account change', () => {
  it('keeps the pause for 14 days from the change', () => {
    expect(reportPauseEnd(Temporal.Instant.from('2026-12-31T10:00:00Z')).toString()).toBe(
      '2027-01-14T10:00:00Z',
    );
  });

  it('knows its two resolutions only', () => {
    expect(isReportResolution('owner-confirmed')).toBe(true);
    expect(isReportResolution('account-closed')).toBe(true);
    for (const other of ['closed', '', null, undefined, 1]) {
      expect(isReportResolution(other)).toBe(false);
    }
  });
});
