import { Temporal } from '@mondapac/shared-kernel';
import type { PushOutcome, PushService } from './push-device';

// Whether the browsers' push services take our phone notifications (Web Push, panel sound phase 2):
// what is counted, and when an admin is alerted. Pure: no clock, no I/O.

/** Requests are counted per service in slots of this many minutes. */
export const PUSH_COUNT_SLOT_MINUTES = 15;

/** The counts are kept this many days. */
export const PUSH_COUNT_DAYS = 30;

/** What the admin page adds up, and how long without a request closes an alert by itself. */
export const PUSH_HEALTH_HOURS = 24;

/**
 * Unanswered requests in the slots looked at before a service counts as not answering. One phone is
 * tried five times over 7.5 minutes, so four mean several minutes, even with one phone and one order.
 */
export const PUSH_NO_ANSWER_LIMIT = 4;

/**
 * The admins get at most one notice in this many hours about one service and reason: one that comes
 * and goes must not fill the bell. An alert opened sooner waits, and is told then if still open.
 */
export const PUSH_ALERT_QUIET_HOURS = 6;

/** Why a service was alerted: it refuses our requests (our key), or it does not answer. */
export const PUSH_DELIVERY_REASONS = ['refused', 'no-answer'] as const;
export type PushDeliveryReason = (typeof PUSH_DELIVERY_REASONS)[number];

/** Requests to one service by what became of them; a retry counts again. */
export type PushCounts = Readonly<Record<PushOutcome, number>>;

export const NO_PUSH_COUNTS: PushCounts = { sent: 0, gone: 0, refused: 0, failed: 0 };

export interface PushCountSlot extends PushCounts {
  readonly service: PushService;
  /** The start of the slot. */
  readonly slot: Temporal.Instant;
}

/** The start of the slot an instant falls in. */
export function pushCountSlot(at: Temporal.Instant): Temporal.Instant {
  const length = PUSH_COUNT_SLOT_MINUTES * 60_000;
  return Temporal.Instant.fromEpochMilliseconds(Math.floor(at.epochMilliseconds / length) * length);
}

export function addPushCounts(a: PushCounts, b: PushCounts): PushCounts {
  return {
    sent: a.sent + b.sent,
    gone: a.gone + b.gone,
    refused: a.refused + b.refused,
    failed: a.failed + b.failed,
  };
}

/** The counts of one service, over the slots that began at or after `since`. */
export function pushCountsOf(
  slots: readonly PushCountSlot[],
  service: PushService,
  since?: Temporal.Instant,
): PushCounts {
  return slots
    .filter((row) => row.service === service)
    .filter((row) => since === undefined || Temporal.Instant.compare(row.slot, since) >= 0)
    .reduce<PushCounts>(addPushCounts, NO_PUSH_COUNTS);
}

/**
 * `failing`: more is lost than taken; `working`: it takes notifications; `idle`: nothing was sent
 * to it for a day; `unknown`: too little to say, so whatever was said before stands.
 */
export type PushServiceState =
  | { readonly state: 'failing'; readonly reason: PushDeliveryReason }
  | { readonly state: 'working' | 'idle' | 'unknown' };

/**
 * How a service does now, from the slots of the last {@link PUSH_HEALTH_HOURS} hours. It looks at the
 * running slot and the one before (15 to 30 minutes). A refusal is never retried, so one that no
 * accepted request outweighs is enough; an unanswered request is, so it takes
 * {@link PUSH_NO_ANSWER_LIMIT}. A service with only `gone` phones says nothing about our side.
 */
export function assessPushService(
  slots: readonly PushCountSlot[],
  service: PushService,
  now: Temporal.Instant,
): PushServiceState {
  if (!slots.some((row) => row.service === service)) return { state: 'idle' };
  const recent = pushCountSlot(now).subtract({ minutes: PUSH_COUNT_SLOT_MINUTES });
  const { sent, refused, failed } = pushCountsOf(slots, service, recent);
  if (refused > sent) return { state: 'failing', reason: 'refused' };
  if (failed >= PUSH_NO_ANSWER_LIMIT && failed > sent) {
    return { state: 'failing', reason: 'no-answer' };
  }
  return { state: sent > 0 ? 'working' : 'unknown' };
}
