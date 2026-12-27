import { Temporal } from '@mondapac/shared-kernel';
import { isToldOfTerms, termsApplyFrom, termsNoticeTime } from './terms-notice';

const at = (text: string) => Temporal.Instant.from(text);
const PUBLISHED = at('2027-01-10T02:00:00Z');

describe('when a new version of the Terms of use is announced', () => {
  it.each([
    [0, 'too-early'],
    [23, 'too-early'],
    [24, 'due'],
    [30 * 24, 'due'],
    [30 * 24 + 1, 'too-late'],
  ])('%s hours after it was published: %s', (hours, expected) => {
    expect(termsNoticeTime(PUBLISHED, PUBLISHED.add({ hours }))).toBe(expected);
  });
});

describe('who is told', () => {
  const customer = {
    status: 'active' as const,
    emailVerifiedAt: PUBLISHED,
    signedUpAt: PUBLISHED.subtract({ hours: 1 }),
  };
  it('is a customer from before the new version, with a confirmed address', () => {
    expect(isToldOfTerms(customer, PUBLISHED)).toBe(true);
    expect(isToldOfTerms({ ...customer, signedUpAt: PUBLISHED }, PUBLISHED)).toBe(false);
    expect(isToldOfTerms({ ...customer, emailVerifiedAt: null }, PUBLISHED)).toBe(false);
    expect(isToldOfTerms({ ...customer, status: 'disabled' }, PUBLISHED)).toBe(false);
  });
});

describe('the day it applies from', () => {
  const from = (now: string, timeZone = 'Australia/Brisbane', publishedAt = PUBLISHED) =>
    termsApplyFrom({ publishedAt, now: at(now), noticeDays: 14, timeZone }).toString();

  it('is one day for everyone told in the first two days', () => {
    expect(from('2027-01-11T02:00:00Z')).toBe('2027-01-27');
    expect(from('2027-01-12T13:59:00Z')).toBe('2027-01-27');
  });

  it('leaves all the days to a customer who is told late', () => {
    expect(from('2027-01-12T14:00:00Z')).toBe('2027-01-28');
    expect(from('2027-02-08T02:00:00Z')).toBe('2027-02-23');
  });

  it('counts the days of the Market', () => {
    const late = at('2027-01-10T20:00:00Z');
    expect(from('2027-01-11T20:00:00Z', 'Australia/Brisbane', late)).toBe('2027-01-28');
    expect(from('2027-01-11T20:00:00Z', 'Europe/London', late)).toBe('2027-01-27');
  });
});
