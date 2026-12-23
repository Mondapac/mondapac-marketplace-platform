import { checkNoticesNow } from '@mondapac/ui';

/**
 * Names this panel's browser state: the newest notice already rung, the sound's settings and the
 * order ring (shared by the panel's tabs), and the channel on which tabs tell each other a notice
 * rang, so their badges follow at once (and do not ring again).
 */
export const NOTICES_STORAGE = 'mp.seller.notices';

/** How many of the shop's paid orders wait for an answer, and until when (apps/api ordering). */
export const WAITING_ORDERS_PATH = 'ordering/seller/orders/waiting';

/**
 * Call after an order was accepted, rejected or cancelled here: the ring stops at once in every tab,
 * not at the next poll.
 */
export const ordersAnswered = (): void => checkNoticesNow(NOTICES_STORAGE);
