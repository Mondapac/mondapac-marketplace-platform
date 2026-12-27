import { Logger } from '@nestjs/common';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { OrderingReportingFacade } from '../../ordering';
import { readAdminStoreNames, type SellersFacade } from '../../sellers';
import type {
  DeliveryMatches,
  DeliveryListLabels,
  DeliveryRowLabel,
} from '../application/ports/delivery-report-labels';

const logger = new Logger('DeliveryReportLabels');

/**
 * {@link DeliveryListLabels} on the sellers facade (the public name, or the file's name of a
 * seller not approved yet) and ordering's reporting facade. A failure is logged by its code, never
 * with the text searched for.
 */
export class FacadeDeliveryReportLabels implements DeliveryListLabels {
  constructor(
    private readonly sellers: Pick<
      SellersFacade,
      'adminSellerNames' | 'sellerSummaries' | 'searchStoreNames' | 'approvedStoreNames'
    >,
    private readonly ordering: Pick<
      OrderingReportingFacade,
      'sellerOrderReferences' | 'deliveryRowLabels' | 'deliveriesMatching' | 'deliveriesOverCostCap'
    >,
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

  async deliveryRows(context: CallContext, sellerOrderIds: readonly Id<'SellerOrder'>[]) {
    const rows = new Map<Id<'SellerOrder'>, DeliveryRowLabel>();
    if (sellerOrderIds.length === 0) return { rows, complete: true };
    const found = await this.ask(context, 'delivery-rows', () =>
      this.ordering.deliveryRowLabels(context, { sellerOrderIds }),
    );
    if (!found.ok) return { rows, complete: false };
    for (const { sellerOrderId, ...label } of found.value.rows) rows.set(sellerOrderId, label);
    return { rows, complete: !found.value.customersFailed };
  }

  async deliveriesOf(
    context: CallContext,
    by: { readonly reference: string } | { readonly customerName: string },
  ): Promise<DeliveryMatches | 'invalid' | 'unavailable'> {
    const found = await this.ask(context, 'delivery-search', () =>
      this.ordering.deliveriesMatching(context, by),
    );
    if (found.ok) return found.value;
    return found.code === 'validation.failed' ? 'invalid' : 'unavailable';
  }

  async storesMatching(context: CallContext, term: string) {
    const found = await this.ask(context, 'store-search', () =>
      this.sellers.searchStoreNames(context, term),
    );
    return found.ok ? found.value : null;
  }

  async everyStoreName(context: CallContext, sellerIds: readonly Id<'Seller'>[]) {
    const approved = await this.ask(context, 'approved-store-names', () =>
      this.sellers.approvedStoreNames(context),
    );
    if (!approved.ok) return null;
    const names = new Map(approved.value);
    const others = sellerIds.filter((id) => !names.has(id));
    if (others.length === 0) return names;
    // Not approved yet: shown, so also found, by the name on the seller's file.
    try {
      const found = await readAdminStoreNames(this.sellers, context, others);
      if (found !== 'unavailable') {
        for (const [id, name] of found) if (name !== null) names.set(id, name);
        return names;
      }
      this.missed(context, 'every-store-name', found);
    } catch (error) {
      this.missed(context, 'every-store-name', nameOf(error));
    }
    return null;
  }

  async overCostCap(context: CallContext): Promise<readonly Id<'SellerOrder'>[] | null> {
    const found = await this.ask(context, 'over-cost-cap', () =>
      this.ordering.deliveriesOverCostCap(context),
    );
    return found.ok ? found.value.sellerOrderIds : null;
  }

  /** The owner's answer, or the code of its refusal or failure, logged. */
  private async ask<T>(
    context: CallContext,
    labels: string,
    call: () => Promise<Result<T, { readonly code: string }>>,
  ): Promise<
    { readonly ok: true; readonly value: T } | { readonly ok: false; readonly code: string }
  > {
    try {
      const answer = await call();
      if (answer.ok) return answer;
      // Text that is not a reference is the viewer's typing, not a failure.
      if (answer.error.code !== 'validation.failed') {
        this.missed(context, labels, answer.error.code);
      }
      return { ok: false, code: answer.error.code };
    } catch (error) {
      const code = nameOf(error);
      this.missed(context, labels, code);
      return { ok: false, code };
    }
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
