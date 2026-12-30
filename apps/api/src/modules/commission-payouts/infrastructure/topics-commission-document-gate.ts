import type { CallContext } from '@mondapac/shared-kernel';
import type { MarketRegistry } from '../../../platform/market-config/market-registry';
import {
  topicsAreOpen,
  type AdviserTopicsFacade,
} from '../../tax/contracts/adviser-topics.contract';
import type { CommissionDocumentGate } from '../application/ports/commission-documents';

const INVOICE_TOPICS = ['own-registration', 'commission'] as const;

/**
 * {@link CommissionDocumentGate}: `tax.commissionInvoice.enabled` of the Market settings and the topics of
 * the tax on the commission; a note also needs `adjustment-document`.
 */
export class TopicsCommissionDocumentGate implements CommissionDocumentGate {
  constructor(
    private readonly markets: Pick<MarketRegistry, 'get'>,
    private readonly tax: AdviserTopicsFacade,
  ) {}

  invoicesAreOpen(context: CallContext): Promise<boolean> {
    return this.isOpen(context, INVOICE_TOPICS);
  }

  notesAreOpen(context: CallContext): Promise<boolean> {
    return this.isOpen(context, [...INVOICE_TOPICS, 'adjustment-document']);
  }

  private async isOpen(
    context: CallContext,
    topics: Parameters<typeof topicsAreOpen>[2],
  ): Promise<boolean> {
    const { tax } = this.markets.get(context.market.marketId);
    return (
      tax?.commissionInvoice?.enabled === true && (await topicsAreOpen(this.tax, context, topics))
    );
  }
}
