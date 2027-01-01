import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { ZoneOf } from '../domain/delivery-delay';
import type { ShippingDependencies } from './shipping-dependencies';

/**
 * The zone each seller's deliveries are read in: the seller's operating zone (a real-time courier
 * delivers in the seller's own area), else the Market's. Nothing is read without a seller, and a
 * failed read falls back to the Market's zone: the time shown is the same instant.
 */
export async function deliveryZones(
  deps: Pick<ShippingDependencies, 'pickups' | 'policy'>,
  context: CallContext,
  sellerIds: readonly Id<'Seller'>[],
): Promise<ZoneOf> {
  const fallback = () => deps.policy.timeZone(context.market);
  if (sellerIds.length === 0) return fallback;
  const read = await deps.pickups.zonesOf(context, [...new Set(sellerIds)]).catch(() => null);
  const zones = read !== null && read.ok ? read.value : null;
  return (sellerId) => zones?.get(sellerId) ?? fallback();
}
