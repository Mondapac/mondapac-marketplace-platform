import type { ParsedOrderReference } from '../domain/order-reference';

/**
 * The WHERE on a seller order for an order reference typed in a search box: its order's reference
 * and, when the seller part was typed (`MP-7K3D-9QXA-2`), its position. Read through the order's
 * unique (market, reference) index.
 */
export const sellerOrderReferenceWhere = (reference: ParsedOrderReference) => ({
  ...(reference.position === null ? {} : { position: reference.position }),
  order: { reference: reference.code },
});
