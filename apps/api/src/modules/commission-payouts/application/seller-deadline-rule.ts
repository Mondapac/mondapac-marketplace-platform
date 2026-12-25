import type { CallContext, Id } from '@mondapac/shared-kernel';
import { isKnownZone } from '../domain/payout-schedule';
import type { SellerDeadlineRule } from '../domain/seller-dispute';
import type { CommissionPolicy } from './ports/commission-policy';
import type { SellerPayoutAccess } from './ports/payout-gateways';

export interface SellerDeadlineDependencies {
  readonly policy: CommissionPolicy;
  readonly access: Pick<SellerPayoutAccess, 'zones'>;
}

/**
 * The seller's dispute deadline rule: the Market's lead days in the seller's own zone. Asked
 * outside a unit (the zone comes from `sellers`). Null when the Market has no commission settings:
 * no deadline is told. A zone that is missing or cannot be read is UTC, which is also what the
 * panel then labels its times with: the deadline stays earlier than the bank's in any zone.
 */
export async function sellerDeadlineRule(
  deps: SellerDeadlineDependencies,
  context: CallContext,
  sellerId: Id<'Seller'>,
): Promise<SellerDeadlineRule | null> {
  const settings = deps.policy.settings(context.market);
  if (settings === null) return null;
  const zones = await deps.access.zones(context, [sellerId]).catch(() => 'unavailable' as const);
  const found = zones === 'unavailable' ? undefined : zones.get(sellerId);
  return {
    leadDays: settings.sellerDisputeLeadDays,
    zone: found === undefined || found.provisional || !isKnownZone(found.zone) ? 'UTC' : found.zone,
  };
}
