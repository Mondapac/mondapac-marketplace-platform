import type { CallContext, Id, Money, Result } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';

/** The most references, and the most seller orders, one call answers: the lines of one file. */
export const MAX_COURIER_FACTS = 5_000;

/** What a courier's invoice is checked against, for one seller order. No name, no address. */
export interface CourierDeliveryFacts {
  /** The reference people see: `MP-XXXX-XXXX-1`. */
  readonly reference: string;
  /**
   * The fleet and the price it quoted at checkout, frozen at placement: what the platform expected
   * to pay it. Null for a pickup and for an order placed before quotes were kept.
   */
  readonly quote: { readonly fleet: string; readonly price: Money } | null;
}

export interface CourierDeliveryFactsAnswer {
  /**
   * The seller orders each typed reference may mean: one for a seller order's id or a reference with
   * its seller part; every seller order of the order for a reference without one. A reference that
   * matches nothing, or is not one, is absent.
   */
  readonly byReference: ReadonlyMap<string, readonly Id<'SellerOrder'>[]>;
  /** The facts of every seller order asked for or found; an unknown one is absent. */
  readonly facts: ReadonlyMap<Id<'SellerOrder'>, CourierDeliveryFacts>;
}

/**
 * What shipping reads of ordering to check a courier's invoice (delivery cost report, phase 3).
 * Its own facade: shipping cannot import ordering (ordering imports shipping), so a binding module
 * hands it over at start.
 */
export interface OrderingCourierInvoiceFacade {
  /** Rule `permissions [shipping.courier-invoice.view]`, under the admin's own context. */
  courierDeliveryFacts(
    context: CallContext,
    input: {
      readonly references: readonly string[];
      readonly sellerOrderIds: readonly Id<'SellerOrder'>[];
    },
  ): Promise<
    Result<CourierDeliveryFactsAnswer, AccessDenied | { readonly code: 'validation.failed' }>
  >;
}

export const ORDERING_COURIER_INVOICE_FACADE = Symbol('ORDERING_COURIER_INVOICE_FACADE');
