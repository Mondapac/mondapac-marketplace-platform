import { Temporal } from '@mondapac/shared-kernel';
import type { MarketContext } from '@mondapac/shared-kernel';
import type {
  MoneyToSellers,
  MoneyToSellersQuery,
} from '../contracts/commission-payouts-work-queue.facade';
import { RETRY_AFTER } from './payout-run-flow';
import type { MoneyToSellersReader } from './ports/money-to-sellers.reader';

/** A retry written after our `now`, or by a worker whose clock is ahead, is still told apart. */
const CLOCK_MARGIN = Temporal.Duration.from({ minutes: 5 });

/**
 * The next payout slot of any shop and the shops with one on the rest of its Market day. The run
 * also looks again at a shop it holds back (payouts paused, account not ready, a payout still
 * open), {@link RETRY_AFTER} later: that is no payout run, and such a shop is not counted. A retry
 * is never further ahead than that, so only the looks up to then are told apart. A real slot worked
 * out less than that before it falls due looks the same and is left out until it is run.
 */
export async function nextPayoutRun(
  reader: MoneyToSellersReader,
  market: MarketContext,
  timezone: string,
  { now, signal }: MoneyToSellersQuery,
): Promise<MoneyToSellers['nextRun']> {
  const retriesUntil = now.add(RETRY_AFTER).add(CLOCK_MARGIN);
  const soon = (await reader.looksBetween(market, now, retriesUntil)).filter(
    ({ at, evaluatedAt }) =>
      evaluatedAt === null || Temporal.Instant.compare(at, evaluatedAt.add(RETRY_AFTER)) > 0,
  );
  signal.throwIfAborted();
  const at = soon[0]?.at ?? (await reader.firstLookAfter(market, retriesUntil));
  if (at === null) return null;
  const day = at.toZonedDateTimeISO(timezone).toPlainDate();
  const dayEnd = day.add({ days: 1 }).toZonedDateTime(timezone).toInstant();
  const isThatDay = (instant: Temporal.Instant) => Temporal.Instant.compare(instant, dayEnd) < 0;
  signal.throwIfAborted();
  const later = isThatDay(retriesUntil)
    ? await reader.sellersLookedAt(market, retriesUntil, dayEnd)
    : 0;
  const shops = soon
    .filter((look) => isThatDay(look.at))
    .reduce((sum, look) => sum + look.sellers, later);
  // The shop of `at` itself, also when a run moved its cursor between the two reads.
  return { at, day, shops: Math.max(1, shops) };
}
