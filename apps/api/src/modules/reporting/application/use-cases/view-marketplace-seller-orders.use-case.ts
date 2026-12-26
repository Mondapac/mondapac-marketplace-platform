import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { ORDERING_ORDER_VIEW } from '../../../ordering';
import type { AdminKpiDependencies, KpiFailure, KpiInput } from '../admin-kpi-flow';
import { readHighlight, type HighlightAnswer } from '../highlight-flow';

/** Paid orders per seller in the period. */
export interface SellerOrders {
  /** Only sellers with at least one paid order. */
  readonly ordersPaid: ReadonlyMap<string, number>;
  /** False until the Market's first paid order ever: "no order" then says nothing about a seller. */
  readonly marketHasSold: boolean;
}

export type SellerOrdersAnswer = HighlightAnswer<SellerOrders>;

/**
 * `reporting.view-marketplace-seller-orders` (seller map PR 2, ADR-0074 decision 6): the paid orders
 * of every seller in a period, for the counts `dashboard` groups by place. Key
 * `ordering.order.view`; platform admin only. Seller ids and counts, no money. Not over HTTP.
 */
export class ViewMarketplaceSellerOrders extends UseCase<KpiInput, SellerOrdersAnswer, KpiFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'reporting.view-marketplace-seller-orders',
    rule: { kind: 'permissions', allOf: [ORDERING_ORDER_VIEW.key] },
  };

  constructor(
    gate: UseCaseGate,
    private readonly deps: AdminKpiDependencies,
  ) {
    super(gate);
  }

  protected handle(
    context: CallContext,
    input: KpiInput,
  ): Promise<Result<SellerOrdersAnswer, KpiFailure>> {
    const { market } = context;
    const { reader } = this.deps;
    return readHighlight('seller-orders', this.deps, context, input, async (period, currency) => {
      const sales = await reader.salesBySeller(market, currency, period.current);
      const ordersPaid = new Map(
        sales.flatMap(({ sellerId, ordersPaid: orders }): [string, number][] =>
          orders > 0 ? [[sellerId, orders]] : [],
        ),
      );
      const marketHasSold = ordersPaid.size > 0 || (await reader.hasPaidOrder(market, currency));
      return { ordersPaid, marketHasSold };
    });
  }
}
