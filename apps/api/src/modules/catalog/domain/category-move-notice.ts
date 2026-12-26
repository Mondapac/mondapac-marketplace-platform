// When the mail about a moved product (application/seller-mails.ts, categoryMoveMail) is tried again.

import type { Temporal } from '@mondapac/shared-kernel';

/**
 * Sends of one seller email before it is given up (N1): a send that always fails cannot keep the
 * job running (and its source category blocked) for ever.
 */
export const MAX_MOVE_NOTICE_ATTEMPTS = 5;

/**
 * When a seller email whose send failed is tried again: 5 minutes after the first failure,
 * doubling each time (5, 10, 20, 40 minutes). `null` once the attempts are used up: the email is
 * given up and the job may end.
 */
export function moveNoticeRetryAt(
  attemptsSoFar: number,
  now: Temporal.Instant,
): Temporal.Instant | null {
  const attempts = attemptsSoFar + 1;
  if (attempts >= MAX_MOVE_NOTICE_ATTEMPTS) return null;
  return now.add({ minutes: 5 * 2 ** (attempts - 1) });
}
