import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import {
  adminCarrierDetailView,
  type AdminCarrierDetailView,
} from '../domain/admin-carrier-detail';
import { carrierChargesView } from '../domain/carrier-charge';
import { deliveryZones } from './delivery-zones';
import type { ShippingDependencies } from './shipping-dependencies';

export type AdminCarrierDetailFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'validation.failed' }
  | { readonly code: 'shipping.unavailable' };

/**
 * `admin-carrier-detail`: the courier and the fleet cost of one seller order, for the delivery
 * section of the admin order page. One read-only unit reads the booking, its fallback, the fees
 * fleets reported and what the courier says it charged. A seller order without a booking answers null. The keys are the use
 * case's rule.
 */
export async function readAdminCarrierDetail(
  deps: Pick<ShippingDependencies, 'unitOfWork' | 'bookings' | 'ledger' | 'pickups' | 'policy'>,
  context: CallContext,
  input: { readonly sellerOrderId: unknown },
): Promise<Result<AdminCarrierDetailView | null, AdminCarrierDetailFailure>> {
  const parsed =
    typeof input?.sellerOrderId === 'string' ? parseId<'SellerOrder'>(input.sellerOrderId) : null;
  if (parsed === null || !parsed.ok) return err({ code: 'validation.failed' });
  const sellerOrderId = parsed.value;
  const { market } = context;
  const read = await deps.unitOfWork.run(
    market,
    async () => {
      const booking = await deps.bookings.findBySellerOrder(market, sellerOrderId);
      if (booking === null) return ok(null);
      const [fallback, fees, charges] = await Promise.all([
        deps.ledger.findFallback(market, sellerOrderId),
        deps.ledger.feesTotalOf(market, sellerOrderId),
        deps.ledger.chargesOf(market, [sellerOrderId]),
      ]);
      return ok({ booking, fallback, fees, charges: charges.get(sellerOrderId) ?? [] });
    },
    { readOnly: true },
  );
  if (!read.ok) return err({ code: 'shipping.unavailable' });
  if (read.value === null) return ok(null);
  const { booking, fallback, fees, charges } = read.value;
  const late = booking.delay === null ? [] : [booking.sellerId];
  const zoneOf = await deliveryZones(deps, context, late);
  const told = carrierChargesView(charges, booking.chargedQuote, booking.chargesOverCapAt !== null);
  return ok(adminCarrierDetailView(booking, fallback, fees, zoneOf(booking.sellerId), told));
}
