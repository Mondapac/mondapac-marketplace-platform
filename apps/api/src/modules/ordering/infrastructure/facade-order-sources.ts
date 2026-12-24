import { Logger } from '@nestjs/common';
import type { CallContext } from '@mondapac/shared-kernel';
import type { MarketingOrderSourceFacade } from '../../marketing';
import type { OrderSources } from '../application/ports/order-sources';

/** {@link OrderSources} over marketing's facade: a refusal or a failure is logged, never thrown. */
export class FacadeOrderSources implements OrderSources {
  readonly #logger = new Logger('OrderSources');

  constructor(private readonly marketing: MarketingOrderSourceFacade) {}

  async record(context: CallContext, order: Parameters<OrderSources['record']>[1]): Promise<void> {
    // Most orders come from neither, and marketing would keep nothing of them.
    if (order.promotionIds.length === 0 && order.campaignLink === null) return;
    let code: string | null;
    try {
      const recorded = await this.marketing.recordOrderSource(context, order);
      code = recorded.ok ? null : recorded.error.code;
    } catch {
      code = 'failed';
    }
    if (code === null) return;
    const { marketId } = context.market;
    const { correlationId } = context;
    this.#logger.warn({ msg: 'ordering.order-source-lost', code, marketId, correlationId });
  }
}
