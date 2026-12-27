import type { CallContext, MarketContext } from '@mondapac/shared-kernel';
import {
  topicsAreOpen,
  type AdviserTopicsFacade,
} from '../../tax/contracts/adviser-topics.contract';
import type { InvoiceGate } from '../application/ports/invoicing';
import type { OrderingPolicy } from '../application/ports/ordering-policy';

/** {@link InvoiceGate}: `tax.invoice.enabled` of the Market settings and the topic `tax-invoice`. */
export class TopicsInvoiceGate implements InvoiceGate {
  constructor(
    private readonly policy: Pick<OrderingPolicy, 'invoicesEnabled'>,
    private readonly tax: AdviserTopicsFacade,
  ) {}

  isSwitchedOn(market: MarketContext): boolean {
    return this.policy.invoicesEnabled(market);
  }

  async isOpen(context: CallContext): Promise<boolean> {
    return (
      this.isSwitchedOn(context.market) && (await topicsAreOpen(this.tax, context, ['tax-invoice']))
    );
  }
}
