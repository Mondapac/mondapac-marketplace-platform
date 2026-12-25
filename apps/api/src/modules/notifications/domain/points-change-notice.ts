import type { Temporal } from '@mondapac/shared-kernel';

// When the mail about a change of the points program is tried again (marketing plan R20). The change
// starts weeks later: a mail that cannot leave is tried often for some days, then once a week until
// the change starts, for a buyer whose address works again.

const DAILY = 24;
/** From this attempt on, a week passes before the next. */
const WEEKLY_FROM = 8;

/** One buyer's mail about one version; `attempts` counts this one once it is taken. */
export interface NoticeRecord {
  readonly attempts: number;
  readonly nextTryAt: Temporal.Instant;
  readonly sentAt: Temporal.Instant | null;
}

/** Whether a buyer still has to be told, now. */
export const isNoticeDue = (record: NoticeRecord | undefined, now: Temporal.Instant): boolean =>
  record === undefined ||
  (record.sentAt === null && record.nextTryAt.epochMilliseconds <= now.epochMilliseconds);

/** When the attempt after this one may start: 1, 2, 4, 8, 16, 24 and 24 hours later, then weekly. */
export const nextNoticeTry = (attempt: number, now: Temporal.Instant): Temporal.Instant =>
  now.add({ hours: attempt < WEEKLY_FROM ? Math.min(2 ** (attempt - 1), DAILY) : 7 * DAILY });
