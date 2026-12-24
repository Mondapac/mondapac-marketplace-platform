import { Logger } from '@nestjs/common';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import type { OrderingReportingFacade } from '../../ordering';
import { readAdminStoreNames, type SellersFacade } from '../../sellers';
import type { DeliveryReportLabels } from '../application/ports/delivery-report-labels';

const logger = new Logger('DeliveryReportLabels');

/**
 * {@link DeliveryReportLabels} on the sellers facade (the public name, or the file's name of a
 * seller not approved yet) and ordering's `sellerOrderReferences`. A failure is logged by its code
 * and answers no names.
 */
export class FacadeDeliveryReportLabels implements DeliveryReportLabels {
  constructor(
    private readonly sellers: Pick<SellersFacade, 'adminSellerNames' | 'sellerSummaries'>,
    private readonly ordering: Pick<OrderingReportingFacade, 'sellerOrderReferences'>,
  ) {}

  async storeNames(
    context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<Id<'Seller'>, string>> {
    const names = new Map<Id<'Seller'>, string>();
    if (sellerIds.length === 0) return names;
    try {
      const found = await readAdminStoreNames(this.sellers, context, sellerIds);
      if (found === 'unavailable') this.missed(context, 'store-names', 'unavailable');
      else for (const [id, name] of found) if (name !== null) names.set(id, name);
    } catch (error) {
      this.missed(context, 'store-names', nameOf(error));
    }
    return names;
  }

  async orderReferences(
    context: CallContext,
    sellerOrderIds: readonly Id<'SellerOrder'>[],
  ): Promise<ReadonlyMap<Id<'SellerOrder'>, string>> {
    if (sellerOrderIds.length === 0) return new Map();
    try {
      const found = await this.ordering.sellerOrderReferences(context, { sellerOrderIds });
      if (found.ok) return new Map(found.value.map((row) => [row.sellerOrderId, row.reference]));
      // A viewer without the orders key sees the losses without their references.
      if (found.error.code !== 'access.denied') {
        this.missed(context, 'order-references', found.error.code);
      }
    } catch (error) {
      this.missed(context, 'order-references', nameOf(error));
    }
    return new Map();
  }

  private missed(context: CallContext, labels: string, outcome: string): void {
    logger.warn({
      msg: 'reporting.delivery-report.labels',
      labels,
      outcome,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
  }
}

/** The class name of a thrown value, never its message. */
const nameOf = (error: unknown): string => {
  const name = error instanceof Error ? error.constructor.name : typeof error;
  return /^[A-Za-z0-9_]{1,64}$/.test(name) ? name : 'unknown';
};
