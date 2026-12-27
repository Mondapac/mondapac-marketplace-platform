import { Logger } from '@nestjs/common';
import type { CallContext, Id, Temporal } from '@mondapac/shared-kernel';
import { valueAt } from '../domain/market-commission';
import { isKnownZone } from '../domain/payout-schedule';
import type { MarketCommissionReader } from './market-commission-reader';
import type { SellerPayoutAccess } from './ports/payout-gateways';

const logger = new Logger('SellerDisputeDeadline');

export interface SellerDeadlineDependencies {
  readonly marketCommission: Pick<MarketCommissionReader, 'disputeLeadDays'>;
  readonly access: Pick<SellerPayoutAccess, 'zones'>;
}

/**
 * The zone a seller's dispute deadlines are days of. Asked outside a unit (it comes from `sellers`). A
 * zone that is missing or cannot be read is UTC, which is also what the panel then labels its times
 * with: the deadline stays earlier than the bank's in any zone.
 */
export async function sellerDeadlineZone(
  { access }: Pick<SellerDeadlineDependencies, 'access'>,
  context: CallContext,
  sellerId: Id<'Seller'>,
): Promise<string> {
  const zones = await access.zones(context, [sellerId]).catch(() => 'unavailable' as const);
  const found = zones === 'unavailable' ? undefined : zones.get(sellerId);
  return found === undefined || found.provisional || !isKnownZone(found.zone) ? 'UTC' : found.zone;
}

/** The dated lead days; null when the Market has none, or, with a line in the log, when they are damaged. */
async function readable(
  { marketCommission }: Pick<SellerDeadlineDependencies, 'marketCommission'>,
  { market, correlationId }: CallContext,
): ReturnType<MarketCommissionReader['disputeLeadDays']> {
  try {
    return await marketCommission.disputeLeadDays(market);
  } catch (error) {
    logger.error({
      msg: 'commission-payouts.dispute-lead-days-unreadable',
      error: error instanceof Error ? error.name : 'unknown',
      marketId: market.marketId,
      correlationId,
    });
    return null;
  }
}

/**
 * The lead days a new dispute keeps for good: those in force when it was opened (ADR-0077). In the open
 * unit that stores the case. Null when the Market has none, and when a stored value is damaged: the case
 * must still hold the money. A database that fails fails the unit all the same, and it runs again.
 */
export async function leadDaysOfNewDispute(
  deps: Pick<SellerDeadlineDependencies, 'marketCommission'>,
  context: CallContext,
  openedAt: Temporal.Instant,
): Promise<number | null> {
  const versions = await readable(deps, context);
  return versions === null ? null : valueAt(versions, openedAt);
}

/**
 * What a case without lead days of its own has: the Market's first value. Such a case was stored by the
 * release before this one, when the value could not be changed yet, or while the setting was damaged.
 * Null while it still is: the dispute is shown without a deadline. The last read of an open unit.
 */
export async function firstLeadDays(
  deps: Pick<SellerDeadlineDependencies, 'marketCommission'>,
  context: CallContext,
): Promise<number | null> {
  const versions = await readable(deps, context);
  return versions?.find(({ startsAt }) => startsAt === null)?.value ?? null;
}
