import type { CallContext, Id, Money } from '@mondapac/shared-kernel';

/** What ordering knows of a seller order a courier charges for: no name, no address. */
export interface InvoiceOrderFact {
  /** `MP-XXXX-XXXX-1`. */
  readonly reference: string;
  /** The fleet and price quoted at checkout, frozen; null when none was kept. */
  readonly quote: { readonly fleet: string; readonly price: Money } | null;
}

export interface InvoiceOrderFactsAnswer {
  /** The seller orders each order reference of the file may mean. */
  readonly byReference: ReadonlyMap<string, readonly Id<'SellerOrder'>[]>;
  readonly facts: ReadonlyMap<Id<'SellerOrder'>, InvoiceOrderFact>;
}

/**
 * The seller orders a courier's invoice names, answered by ordering under the admin's own context.
 * Any failure throws: an invoice is never checked against half of its orders.
 */
export interface InvoiceOrderFacts {
  read(
    context: CallContext,
    references: readonly string[],
    sellerOrderIds: readonly Id<'SellerOrder'>[],
  ): Promise<InvoiceOrderFactsAnswer>;
}

export const INVOICE_ORDER_FACTS = Symbol('INVOICE_ORDER_FACTS');
