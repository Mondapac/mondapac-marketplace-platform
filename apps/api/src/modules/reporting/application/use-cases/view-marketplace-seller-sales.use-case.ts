import type { CallContext, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { COMMISSION_PAYOUTS_SETTLEMENT_VIEW } from '../../../commission-payouts';
import type { AdminKpiDependencies, KpiFailure, KpiInput } from '../admin-kpi-flow';
import { readHighlight, type HighlightAnswer } from '../highlight-flow';

/** What one seller sold in the period. */
export interface SellerSales {
  /** Goods with GST, before refunds: the GMV of the Sales page. */
  readonly goodsAmount: bigint;
  /** At least one paid order. */
  readonly sold: boolean;
}

export type SellerSalesAnswer = HighlightAnswer<ReadonlyMap<string, SellerSales>>;

/**
 * `reporting.view-marketplace-seller-sales` (seller map PR 2, ADR-0074 decision 6): the GMV of every
 * seller in a period, suspended ones included, so that the sum is the GMV of the Sales page. Key
 * `commission-payouts.settlement.view`; platform admin only. One seller's money: `dashboard` answers
 * sums only, under the small-group rule of decision 7. Not over HTTP.
 */
export class ViewMarketplaceSellerSales extends UseCase<KpiInput, SellerSalesAnswer, KpiFailure> {
  static override readonly access: AccessDeclaration = {
    name: 'reporting.view-marketplace-seller-sales',
    rule: { kind: 'permissions', allOf: [COMMISSION_PAYOUTS_SETTLEMENT_VIEW.key] },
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
  ): Promise<Result<SellerSalesAnswer, KpiFailure>> {
    const { market } = context;
    return readHighlight('seller-sales', this.deps, context, input, async (period, currency) => {
      const sales = await this.deps.reader.salesBySeller(market, currency, period.current);
      return new Map(
        sales.map(({ sellerId, ordersPaid, goodsAmount }): [string, SellerSales] => [
          sellerId,
          { goodsAmount, sold: ordersPaid > 0 },
        ]),
      );
    });
  }
}
