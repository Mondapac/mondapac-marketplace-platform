import type { Temporal } from '@mondapac/shared-kernel';

// When the mail about a change of the points program is tried again (marketing plan R20). The change
// starts weeks later, so a mail that cannot leave now has days to try.

export const MAX_NOTICE_ATTEMPTS = 8;
const LONGEST_WAIT_HOURS = 24;

/** One buyer's mail about one version; `attempts` counts this one once it is taken. */
export interface NoticeRecord {
  readonly attempts: number;
  readonly nextTryAt: Temporal.Instant;
  readonly sentAt: Temporal.Instant | null;
}

/** Whether a buyer still has to be told, now. */
export const isNoticeDue = (record: NoticeRecord | undefined, now: Temporal.Instant): boolean =>
  record === undefined ||
  (record.sentAt === null &&
    record.attempts < MAX_NOTICE_ATTEMPTS &&
    record.nextTryAt.epochMilliseconds <= now.epochMilliseconds);

/** When the attempt after this one may start: 1, 2, 4, 8, 16, then 24 hours later. */
export const nextNoticeTry = (attempt: number, now: Temporal.Instant): Temporal.Instant =>
  now.add({ hours: Math.min(2 ** (attempt - 1), LONGEST_WAIT_HOURS) });
