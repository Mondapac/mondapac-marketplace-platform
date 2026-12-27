import type { CallContext, Id } from '@mondapac/shared-kernel';

/** What only ordering knows of a row of the Deliveries list. The customer is PERSONAL DATA. */
export interface DeliveryRowLabel {
  readonly reference: string;
  readonly accountId: Id<'Account'>;
  readonly customer: { readonly displayName: string | null; readonly email: string } | null;
  readonly costOverCap: 'open' | 'closed' | null;
}

/** The deliveries (or stores) a search means; `capped`: more matched than the owner answers. */
export interface DeliveryMatches {
  readonly sellerOrderIds: readonly Id<'SellerOrder'>[];
  readonly capped: boolean;
  /** False when the viewer may not search customer names. */
  readonly searched: boolean;
}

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

/** The report's names, and what the Deliveries list also asks of the owners. */
export interface DeliveryListLabels extends DeliveryReportLabels {
  /**
   * The labels of a page of the Deliveries list. `complete` is false when ordering or identity did
   * not answer: a missing name then says nothing about what the viewer may see.
   */
  deliveryRows(
    context: CallContext,
    sellerOrderIds: readonly Id<'SellerOrder'>[],
  ): Promise<{
    readonly rows: ReadonlyMap<Id<'SellerOrder'>, DeliveryRowLabel>;
    readonly complete: boolean;
  }>;
  /** `invalid`: the text cannot be an order reference. `unavailable`: the owner did not answer. */
  deliveriesOf(
    context: CallContext,
    by: { readonly reference: string } | { readonly customerName: string },
  ): Promise<DeliveryMatches | 'invalid' | 'unavailable'>;
  /**
   * The names of these stores as `storeNames` gives them, for a search or an order by name: null when
   * any part of them could not be read, as a store without its name would be missed.
   */
  everyStoreName(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<Id<'Seller'>, string> | null>;
  /** The stores whose public name contains `term`; null when sellers did not answer. */
  storesMatching(
    context: CallContext,
    term: string,
  ): Promise<{ readonly sellerIds: readonly Id<'Seller'>[]; readonly capped: boolean } | null>;
  /** The open deliveries over the courier cost cap; null when ordering did not answer. */
  overCostCap(context: CallContext): Promise<readonly Id<'SellerOrder'>[] | null>;
}

export const DELIVERY_REPORT_LABELS = Symbol('reporting.DeliveryReportLabels');
