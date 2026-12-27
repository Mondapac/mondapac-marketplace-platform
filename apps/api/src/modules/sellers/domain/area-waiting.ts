import { err, ok, type Result, type Temporal } from '@mondapac/shared-kernel';

// The waiting list of the areas that take no sellers yet (seller sign-up journey PR 1.4).

/**
 * The versions of the text a person agrees to when they ask for the mail; the newest is last. The buyer
 * site shows the text (`sell.waiting.consent`) and sends the version it showed. Changing what the text
 * promises is a new version here.
 */
export const AREA_WAITING_CONSENT_VERSIONS = ['area-waiting-1'] as const;
export type AreaWaitingConsentVersion = (typeof AREA_WAITING_CONSENT_VERSIONS)[number];

export const isAreaWaitingConsentVersion = (value: unknown): value is AreaWaitingConsentVersion =>
  AREA_WAITING_CONSENT_VERSIONS.some((version) => version === value);

/** An address that nobody confirmed is deleted this many hours after it was typed. */
export const UNCONFIRMED_KEPT_HOURS = 48;

/** Unconfirmed rows made at or before this instant are over: they confirm no more and are deleted. */
export const unconfirmedBefore = (now: Temporal.Instant): Temporal.Instant =>
  now.subtract({ hours: UNCONFIRMED_KEPT_HOURS });

/** Confirmed rows from before this instant are over: calendar months on the UTC calendar. */
export const confirmedBefore = (now: Temporal.Instant, months: number): Temporal.Instant =>
  now.toZonedDateTimeISO('UTC').subtract({ months }).toInstant();

/** An address of the list, trimmed and in lower case: what is mailed and what is compared. */
export type WaitingEmail = string & { readonly __waitingEmail: true };

const EMAIL_MAX_LENGTH = 254;
// ASCII only: anybody can type an address here, so a look-alike letter or a hidden character is refused
// rather than mailed. An international domain is typed in its ASCII form.
const EMAIL =
  /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*@([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/;

export function parseWaitingEmail(raw: unknown): Result<WaitingEmail, 'required' | 'format'> {
  if (raw === undefined || raw === null || raw === '') return err('required');
  if (typeof raw !== 'string') return err('format');
  // Before the pattern runs: a long text costs nothing.
  if (raw.length > 2 * EMAIL_MAX_LENGTH) return err('format');
  const value = raw.trim().toLowerCase();
  if (value === '') return err('required');
  return value.length <= EMAIL_MAX_LENGTH && value.indexOf('@') <= 64 && EMAIL.test(value)
    ? ok(value as WaitingEmail)
    : err('format');
}

/** The address without a `+tag`: every tag of an address reaches one mailbox, so they share its cap. */
export const mailboxOf = (email: WaitingEmail): WaitingEmail =>
  email.replace(/^([^+@]+)\+[^@]*/, '$1') as WaitingEmail;

/** The waits after each failed try of the one mail; after the last try the row goes without a mail. */
const MAIL_RETRY_MINUTES = [15, 60, 6 * 60, 24 * 60, 72 * 60] as const;
export const MAIL_ATTEMPTS_MAX = MAIL_RETRY_MINUTES.length + 1;

/** When a try that starts now may be followed by another. `attempt` counts from 1. */
export const nextMailTry = (now: Temporal.Instant, attempt: number): Temporal.Instant =>
  now.add({
    minutes: MAIL_RETRY_MINUTES[Math.min(attempt, MAIL_RETRY_MINUTES.length) - 1]!,
  });
