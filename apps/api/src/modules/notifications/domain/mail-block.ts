import type { Temporal } from '@mondapac/shared-kernel';

// Which mail an address still gets after it bounced or complained (Connections PR 9).

/** How long a bounce stops the mail to an address. */
export const BOUNCE_BLOCK_DAYS = 180;
/** How long it stops a mail somebody waits for, and one to a colleague of ours. */
export const AWAITED_BOUNCE_BLOCK_HOURS = 24;
/** How long a complaint that nobody released is kept after the last one. */
export const COMPLAINT_KEPT_DAYS = 730;

/**
 * `offer`: marketing, a cart reminder, a review request. `awaited`: a code or a link somebody waits
 * for, a warning about an account, and a mail to our own people. `ordinary`: the rest, such as an order mail.
 */
export type MailNeed = 'offer' | 'awaited' | 'ordinary';

export interface OpenMailBlock {
  readonly reason: 'bounce' | 'complaint';
  readonly lastEventAt: Temporal.Instant;
}

/**
 * The address as the marks are made of it: trimmed, NFC and lower-cased, the same as a sign-in address
 * of `identity`.
 */
export const normalizedAddress = (address: string): string =>
  address.trim().normalize('NFC').toLowerCase();

/**
 * What stops the mail, or null. A complaint stops marketing, cart reminders and review requests until
 * an admin releases the address; every other mail still goes. A bounce stops every mail for half a
 * year, and for a day the codes and links somebody waits for and the mails to our own people, because
 * to miss one of those is worse than one more bounce.
 */
export function stoppingBlock(
  need: MailNeed,
  blocks: readonly OpenMailBlock[],
  now: Temporal.Instant,
): OpenMailBlock['reason'] | null {
  if (need === 'offer' && blocks.some(({ reason }) => reason === 'complaint')) return 'complaint';
  const hours = need === 'awaited' ? AWAITED_BOUNCE_BLOCK_HOURS : BOUNCE_BLOCK_DAYS * 24;
  const since = now.subtract({ hours }).epochMilliseconds;
  return blocks.some(
    ({ reason, lastEventAt }) => reason === 'bounce' && lastEventAt.epochMilliseconds > since,
  )
    ? 'bounce'
    : null;
}
