import type { CallContext, Id } from '@mondapac/shared-kernel';

/**
 * The names the delivery cost report shows beside its ids, read from their owners at request time:
 * reporting stores neither. The owners check their own keys, and a name that is refused, unknown or
 * cannot be read is absent: the figures never wait for one. Call these outside a unit.
 */
export interface DeliveryReportLabels {
  storeNames(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<Id<'Seller'>, string>>;
  /** The reference of one seller's part of an order (`MP-7K3D-9QXA-1`), without those the viewer may not see. */
  orderReferences(
    context: CallContext,
    sellerOrderIds: readonly Id<'SellerOrder'>[],
  ): Promise<ReadonlyMap<Id<'SellerOrder'>, string>>;
}

export const DELIVERY_REPORT_LABELS = Symbol('reporting.DeliveryReportLabels');
