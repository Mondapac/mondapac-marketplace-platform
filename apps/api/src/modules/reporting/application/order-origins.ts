import type { InstantWindow } from '../domain/period';

/** How long before its payment an order of the period can have been placed. */
const DAYS_TO_PAY = 7;
/** The source is stored after the payment step, so maybe just after the day the order was paid. */
const HOURS_TO_STORE = 1;

/** When the orders paid in `paid` can have been placed: what to ask marketing for their sources. */
export const placedWindowOf = ({ from, to }: InstantWindow): InstantWindow => ({
  from: from.subtract({ hours: 24 * DAYS_TO_PAY }),
  to: to.add({ hours: HOURS_TO_STORE }),
});
