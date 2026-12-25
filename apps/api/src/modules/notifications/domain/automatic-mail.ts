import { createHash } from 'node:crypto';
import type { Temporal } from '@mondapac/shared-kernel';
import {
  renderTemplate,
  type RenderedMessage,
  type TemplateId,
  type TranslatedTexts,
} from './message-templates';

// The automatic emails to customers (marketing plan PR 5.4): a welcome, a coupon that ends soon,
// and a customer who has been away. Each goes out by itself when its moment comes, at most once
// for that moment.

export const AUTOMATIC_MAILS = ['welcome', 'coupon-ending', 'win-back'] as const;
export type AutomaticMail = (typeof AUTOMATIC_MAILS)[number];

export const isAutomaticMail = (value: unknown): value is AutomaticMail =>
  typeof value === 'string' && (AUTOMATIC_MAILS as readonly string[]).includes(value);

/**
 * When each one is due, in hours. `welcome`: this long after the customer first agreed to marketing
 * email. `coupon-ending`: the first coupon ends within this time, and not so soon that the mail is no
 * help. `win-back`: this long after the last paid order. The far ends keep a switch-on, or a long
 * stop, from mailing everybody of the past.
 */
export const WELCOME_FROM_HOURS = 1;
export const WELCOME_TO_HOURS = 72;
export const COUPON_ENDING_FROM_HOURS = 12;
export const COUPON_ENDING_TO_HOURS = 72;
export const WIN_BACK_FROM_HOURS = 60 * 24;
export const WIN_BACK_TO_HOURS = 67 * 24;

/** After one message, the customer gets no other of the same kind for this long. */
export const AUTOMATIC_MAIL_GAP_HOURS = 72;
/** A mail the customer's full week kept back is tried again after this long, while it is due. */
export const WEEKLY_LIMIT_RETRY_HOURS = 24;

/** Rows are kept this many days: longer than any message can be due. The admin counts cover them. */
export const AUTOMATIC_MAIL_KEPT_DAYS = 30;

/** What the two-step code to switch a message on is for: that message at that version. */
export const automaticMailProofSubject = (message: AutomaticMail, version: number): string =>
  `${message}:${version}`;

/** What became of one automatic email; `taken` is one whose send never answered. */
export const AUTOMATIC_MAIL_STATES = [
  'taken',
  'sent',
  'held-out',
  'weekly-limit',
  'no-consent',
  'no-address',
  'failed',
] as const;
export type AutomaticMailState = (typeof AUTOMATIC_MAIL_STATES)[number];

/** One kept row: what became of a message for one moment (`occasion`) of the customer. */
export interface KeptAutomaticMail {
  readonly occasion: string;
  readonly state: AutomaticMailState;
  readonly takenAt: Temporal.Instant;
}

/**
 * Whether the rows kept for a customer and a message let the next one through, whatever its
 * occasion: none in the last three days, and after a full week one try a day.
 */
export function isBlocked(kept: readonly KeptAutomaticMail[], now: Temporal.Instant): boolean {
  return kept.some(({ state, takenAt }) => {
    const hours = state === 'weekly-limit' ? WEEKLY_LIMIT_RETRY_HOURS : AUTOMATIC_MAIL_GAP_HOURS;
    return now.epochMilliseconds - takenAt.epochMilliseconds < hours * 3_600_000;
  });
}

/** What taking a message for an occasion means: a new row, a second try of its row, or nothing. */
export function nextTake(
  kept: readonly KeptAutomaticMail[],
  occasion: string,
  now: Temporal.Instant,
): 'insert' | 'retry' | null {
  if (isBlocked(kept, now)) return null;
  const same = kept.find((row) => row.occasion === occasion);
  if (same === undefined) return 'insert';
  return same.state === 'weekly-limit' ? 'retry' : null;
}

/**
 * Whether the customer is in the share that gets nothing, to compare with later: by a hash of the
 * message and the account, so it is the same customers in every run.
 */
export function isHeldOut(message: AutomaticMail, accountId: string, holdOutBps: number): boolean {
  const hash = createHash('sha256').update(`${message}:${accountId}`).digest();
  return hash.readUInt32BE(0) % 10_000 < holdOutBps;
}

/** The templates of the automatic emails. */
export const AUTOMATIC_TEMPLATES = [
  'welcome',
  'welcome-offer',
  'coupon-ending',
  'coupons-ending',
  'win-back',
] as const satisfies readonly TemplateId[];
export type AutomaticTemplate = (typeof AUTOMATIC_TEMPLATES)[number];

/** Stands for a slot without a value; no template and no translation can hold it. */
const ABSENT = '\u0000';

/** The text of an automatic email. A row whose slot is null is left out, in every language. */
export function renderAutomaticMail(
  id: AutomaticTemplate,
  locale: string,
  values: Readonly<Record<string, string | null>>,
  translated?: TranslatedTexts,
): RenderedMessage {
  const mail = renderTemplate(
    id,
    locale,
    Object.fromEntries(Object.entries(values).map(([slot, value]) => [slot, value ?? ABSENT])),
    translated,
  );
  const text = mail.text
    .split('\n')
    .filter((line) => !line.includes(ABSENT))
    .join('\n');
  return { ...mail, text };
}

/** An instant as a customer reads it: the day, the time and the zone ("Sunday 3 January 2027 at 11:59 pm AEST"). */
export const mailInstant = (at: Temporal.Instant, locale: string, timeZone: string): string =>
  new Intl.DateTimeFormat(locale, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZone,
    timeZoneName: 'short',
  }).format(new Date(at.epochMilliseconds));

/** Basis points as a percentage without needless digits ("10%", "7.5%"). */
export const mailPercent = (bps: number): string => `${bps / 100}%`;
