import { Logger } from '@nestjs/common';
import type { CallContext } from '@mondapac/shared-kernel';
import type { MarketingOrderSourceFacade } from '../../marketing';
import type { OrderSources } from '../application/ports/order-sources';

/** The buyer has paid and waits for the answer: a count is not worth more than this. */
export const ORDER_SOURCE_WAIT_MS = 1_000;

/**
 * {@link OrderSources} over marketing's facade: a refusal or a failure is logged, never thrown, and
 * a slow one is not waited for (it may still be stored after the answer).
 */
export class FacadeOrderSources implements OrderSources {
  readonly #logger = new Logger('OrderSources');

  constructor(private readonly marketing: MarketingOrderSourceFacade) {}

  async record(context: CallContext, order: Parameters<OrderSources['record']>[1]): Promise<void> {
    // Most orders come from neither, and marketing would keep nothing of them.
    if (order.promotionIds.length === 0 && order.campaignLink === null) return;
    const work = this.marketing.recordOrderSource(context, order).then(
      (recorded) => (recorded.ok ? null : recorded.error.code),
      () => 'failed',
    );
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<string>((resolve) => {
      timer = setTimeout(() => resolve('slow'), ORDER_SOURCE_WAIT_MS);
    });
    const code = await Promise.race([work, late]);
    clearTimeout(timer);
    if (code === null) return;
    const { marketId } = context.market;
    const { correlationId } = context;
    this.#logger.warn({ msg: 'ordering.order-source-lost', code, marketId, correlationId });
  }
}
