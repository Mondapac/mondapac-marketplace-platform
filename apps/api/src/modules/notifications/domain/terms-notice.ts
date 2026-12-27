import type { Temporal } from '@mondapac/shared-kernel';

// Who is told about a new version of the Terms of use, when, and from which day it applies (lawyer's
// answer 24).

/** A version waits this long before it is announced: a slip corrected on the day is announced once. */
export const TERMS_NOTICE_WAIT_HOURS = 24;
/** An older version is not announced: a rule switched on later does not write about an old change. */
export const TERMS_NOTICE_MAX_AGE_DAYS = 30;
/** Days a run of mails may take before a buyer reads a later day than the others. */
const SENDING_DAYS = 2;

export type TermsNoticeTime = 'too-early' | 'due' | 'too-late';

export function termsNoticeTime(
  publishedAt: Temporal.Instant,
  now: Temporal.Instant,
): TermsNoticeTime {
  const hours = (now.epochMilliseconds - publishedAt.epochMilliseconds) / 3_600_000;
  if (hours < TERMS_NOTICE_WAIT_HOURS) return 'too-early';
  return hours > TERMS_NOTICE_MAX_AGE_DAYS * 24 ? 'too-late' : 'due';
}

export interface TermsReader {
  readonly status: 'active' | 'disabled';
  readonly emailVerifiedAt: Temporal.Instant | null;
  readonly signedUpAt: Temporal.Instant;
}

/** Customers who signed up before it was published; the others read the new version. */
export const isToldOfTerms = (reader: TermsReader, publishedAt: Temporal.Instant): boolean =>
  reader.status === 'active' &&
  reader.emailVerifiedAt !== null &&
  reader.signedUpAt.epochMilliseconds < publishedAt.epochMilliseconds;

/**
 * The day the new version applies from, in the Market's zone: the same for everyone, and later for a
 * buyer whose mail leaves late, so that each has all `noticeDays` full days.
 */
export function termsApplyFrom(input: {
  readonly publishedAt: Temporal.Instant;
  readonly now: Temporal.Instant;
  readonly noticeDays: number;
  readonly timeZone: string;
}): Temporal.PlainDate {
  const { publishedAt, now, noticeDays, timeZone } = input;
  const day = (at: Temporal.Instant) => at.toZonedDateTimeISO(timeZone).toPlainDate();
  const forAll = day(publishedAt.add({ hours: TERMS_NOTICE_WAIT_HOURS })).add({
    days: noticeDays + SENDING_DAYS,
  });
  const forThis = day(now).add({ days: noticeDays + 1 });
  return forAll.since(forThis, { largestUnit: 'day' }).days >= 0 ? forAll : forThis;
}
