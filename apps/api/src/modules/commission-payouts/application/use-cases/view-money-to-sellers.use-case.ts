import { Temporal } from '@mondapac/shared-kernel';
import type { CallContext, MarketContext, Result } from '@mondapac/shared-kernel';
import {
  UseCase,
  type AccessDeclaration,
  type AccessDenied,
  type UseCaseGate,
} from '../../../../platform/authz';
import {
  countAdminWorkQueue,
  type WorkQueueCountDependencies,
} from '../../../../platform/work-queue/count-work-queue';
import {
  PAID_WITHIN_DAYS,
  type MoneyToSellers,
  type MoneyToSellersQuery,
} from '../../contracts/commission-payouts-work-queue.facade';
import { COMMISSION_PAYOUTS_PAYOUT_VIEW } from '../../contracts/permissions';
import { RETRY_AFTER } from '../payout-run-flow';
import type { MoneyToSellersReader } from '../ports/money-to-sellers.reader';

export interface ViewMoneyToSellersDependencies extends WorkQueueCountDependencies<MoneyToSellersReader> {
  /** The Market's own currency and IANA zone (Market configuration). */
  readonly marketOf: (market: MarketContext) => {
    readonly defaultCurrency: string;
    readonly timezone: string;
  };
}

/**
 * `commission-payouts.view-money-to-sellers` (dashboard plan PR 3): what is on its way to the
 * sellers' banks, the next payout run and what was paid in the last {@link PAID_WITHIN_DAYS} days,
 * for the admin dashboard. Totals only: no seller, payout or order. The key of the Payouts page its
 * rows open, `commission-payouts.payout.view`, platform admins acting as themselves only.
 */
export class ViewMoneyToSellers extends UseCase<MoneyToSellersQuery, MoneyToSellers, AccessDenied> {
  static override readonly access: AccessDeclaration = {
    name: 'commission-payouts.view-money-to-sellers',
    rule: { kind: 'permissions', allOf: [COMMISSION_PAYOUTS_PAYOUT_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: ViewMoneyToSellersDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    query: MoneyToSellersQuery,
  ): Promise<Result<MoneyToSellers, AccessDenied>> {
    const { market } = context;
    return countAdminWorkQueue(this.deps, context, query, async (reader) => {
      const { defaultCurrency: currency, timezone } = this.deps.marketOf(market);
      const paidSince = query.now.subtract({ hours: PAID_WITHIN_DAYS * 24 });
      const [onItsWay, paid, nextRun] = await Promise.all([
        reader.onItsWay(market, currency),
        reader.paidSince(market, currency, paidSince),
        nextPayoutRun(reader, market, timezone, query),
      ]);
      return { currency, onItsWay, paid, paidSince, nextRun };
    });
  }
}

/** A retry written after our `now`, or by a worker whose clock is ahead, is still told apart. */
const CLOCK_MARGIN = Temporal.Duration.from({ minutes: 5 });

/**
 * The next payout slot of any shop and the shops with one on the rest of its Market day. The run
 * also looks again at a shop it holds back (payouts paused, account not ready, a payout still
 * open), {@link RETRY_AFTER} later: that is no payout run, and such a shop is not counted. A retry
 * is never further ahead than that, so only the looks up to then are told apart. A real slot worked
 * out less than that before it falls due looks the same and is left out until it is run.
 */
async function nextPayoutRun(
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
