import type { Temporal } from '@mondapac/shared-kernel';
import type { DraftPart } from './draft-parts';
import { SETUP_STEPS, STEP_OF_PART } from './setup-steps';

// The reminders of an application that was started and not submitted (seller sign-up journey PR 4.1).

/** The days after the seller's last work at which the first, second and third reminder are due. */
const REMINDER_DAYS = [1, 3, 7] as const;
/** At most this many for one application, the ones an admin sends included. The database holds it too. */
export const REMINDERS_MAX = REMINDER_DAYS.length;
/** An application that nobody worked on for longer gets no automatic reminder any more. */
export const REMINDER_LATEST_DAYS = 30;
/** An admin sends none this soon after another one. */
export const REMINDER_APART_HOURS = 24;

const DAY_HOURS = 24;
const later = (a: Temporal.Instant, b: Temporal.Instant): Temporal.Instant =>
  a.epochMilliseconds >= b.epochMilliseconds ? a : b;

/** What was sent of an application; null: nothing yet. */
export interface RemindersSent {
  /** 1 to {@link REMINDERS_MAX}. */
  readonly sentCount: number;
  readonly lastSentAt: Temporal.Instant;
  /** When the seller asked for no more. */
  readonly stoppedAt: Temporal.Instant | null;
}

/** The span of last work in which an application may be due now. */
export const reminderWindow = (now: Temporal.Instant) => ({
  from: now.subtract({ hours: REMINDER_LATEST_DAYS * DAY_HOURS }),
  to: now.subtract({ hours: REMINDER_DAYS[0] * DAY_HOURS }),
});

/**
 * Whether the next automatic reminder is due: 1, 3 and 7 days after the seller's last work, and never
 * closer to the one before than those days are apart, so nobody gets two at once.
 */
export function reminderDue(
  lastWorkAt: Temporal.Instant,
  sent: RemindersSent | null,
  now: Temporal.Instant,
): boolean {
  const { from, to } = reminderWindow(now);
  const worked = lastWorkAt.epochMilliseconds;
  if (worked < from.epochMilliseconds || worked > to.epochMilliseconds) return false;
  const count = sent?.sentCount ?? 0;
  const days = REMINDER_DAYS[count];
  if (days === undefined || (sent !== null && sent.stoppedAt !== null)) return false;
  let due = lastWorkAt.add({ hours: days * DAY_HOURS });
  if (sent !== null) {
    due = later(
      due,
      sent.lastSentAt.add({ hours: (days - REMINDER_DAYS[count - 1]!) * DAY_HOURS }),
    );
  }
  return due.epochMilliseconds <= now.epochMilliseconds;
}

export type ReminderRefusal = 'stopped' | 'limit-reached' | 'too-soon';

/** Why an admin can send none now; null: they can. */
export function reminderRefusal(
  sent: RemindersSent | null,
  now: Temporal.Instant,
): ReminderRefusal | null {
  if (sent === null) return null;
  if (sent.stoppedAt !== null) return 'stopped';
  if (sent.sentCount >= REMINDERS_MAX) return 'limit-reached';
  const next = sent.lastSentAt.add({ hours: REMINDER_APART_HOURS });
  return next.epochMilliseconds > now.epochMilliseconds ? 'too-soon' : null;
}

/** What the mail says: every detail is there, or the number of the step to go on with. */
export type ReminderStanding =
  { readonly kind: 'ready' } | { readonly kind: 'step'; readonly step: number };

/** The step as the panel numbers it (the first one that misses something), of {@link STEPS_TOTAL}. */
export function reminderStandingOf(missing: readonly DraftPart[]): ReminderStanding {
  const index = SETUP_STEPS.findIndex((step) =>
    missing.some((part) => STEP_OF_PART[part] === step),
  );
  return index === -1 ? { kind: 'ready' } : { kind: 'step', step: index + 1 };
}

/** The three steps that hold details, and "Check and send". */
export const STEPS_TOTAL = SETUP_STEPS.length + 1;
