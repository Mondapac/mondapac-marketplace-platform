import { SetMetadata } from '@nestjs/common';

/** The request header by which a panel says a read is its own poll from a hidden tab (`1`). */
export const BACKGROUND_POLL_HEADER = 'x-background-poll';

/** The metadata key of {@link MayPollInBackground}. */
export const MAY_POLL_IN_BACKGROUND = 'mondapac:may-poll-in-background';

/**
 * Marks a read that a panel polls while its tab is hidden. Such a request, when it carries
 * {@link BACKGROUND_POLL_HEADER}, authenticates as usual but does not refresh the session's
 * last-seen time, so the poll never extends the idle timeout. The header can only shorten a
 * session, never lengthen it. Of an admin inside a seller's panel (ADR-0088) it is not recorded as a
 * page they opened either. It is ignored on every route without this mark, so the only activity
 * it can keep out of the session list is reading the marked routes: mark only harmless reads.
 */
export function MayPollInBackground(): MethodDecorator {
  return SetMetadata(MAY_POLL_IN_BACKGROUND, true);
}
