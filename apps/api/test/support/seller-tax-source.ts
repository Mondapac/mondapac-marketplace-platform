import type { RefundFact, SellerOrderFact } from '../../src/modules/reporting/domain/facts';
import type { SellerTaxSource } from '../../src/modules/reporting/domain/seller-tax';

/**
 * The tax the owners would report with a sale or refund fact whose test is not about tax: every goods
 * amount on one line at a rate, from a seller without a recorded registration.
 */
export function sellerTaxSourceOf(fact: SellerOrderFact | RefundFact): SellerTaxSource {
  const goods =
    'goods' in fact
      ? fact.goods
      : {
          amount: fact.total.amount - fact.shipping.amount,
          tax: fact.total.tax - fact.shipping.tax,
        };
  return {
    sellerRegistered: null,
    sellerZone: null,
    lines: [{ goods, rateBps: 1000, platformDiscount: 0n }],
  };
}
