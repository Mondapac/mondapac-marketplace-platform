import type { CallContext, Id, Temporal } from '@mondapac/shared-kernel';
import type { CheckoutsStartedQuery } from '../application/use-cases/checkouts-started.use-case';
import type { CountRepeatBuyers } from '../application/use-cases/count-repeat-buyers.use-case';
import type { DeliveriesMatchingQuery } from '../application/use-cases/deliveries-matching.use-case';
import type { DeliveriesOverCostCapQuery } from '../application/use-cases/deliveries-over-cost-cap.use-case';
import type { DeliveryRowLabelsQuery } from '../application/use-cases/delivery-row-labels.use-case';
import type { DeliveryReportFactsQuery } from '../application/use-cases/delivery-report-facts.use-case';
import type { FirstOrdersPaidBeforeQuery } from '../application/use-cases/first-orders-paid-before.use-case';
import type { OrderDiscountFactsQuery } from '../application/use-cases/order-discount-facts.use-case';
import type { OrderNetRevenueFactsQuery } from '../application/use-cases/order-net-revenue-facts.use-case';
import type { RefundReportFactsQuery } from '../application/use-cases/refund-report-facts.use-case';
import type { RefundsSucceededQuery } from '../application/use-cases/refunds-succeeded.use-case';
import type { SellerOrdersChangedQuery } from '../application/use-cases/seller-orders-changed.use-case';
import type { SellerOrderReferencesQuery } from '../application/use-cases/seller-order-references.use-case';
import type { SellerOrderReportFactsQuery } from '../application/use-cases/seller-order-report-facts.use-case';
import type {
  DeliveryMatchRequest,
  OrderingReportingFacade,
  ReportWindow,
  SellerOrderQuery,
} from '../contracts/ordering-reporting.facade';

/** Passes the caller's `CallContext` unchanged to one use case each, so the gate runs. */
export class OrderingReportingFacadeImplementation implements OrderingReportingFacade {
  constructor(
    private readonly sellerOrderFacts: SellerOrderReportFactsQuery,
    private readonly refundFacts: RefundReportFactsQuery,
    private readonly sellerOrders: SellerOrdersChangedQuery,
    private readonly refunds: RefundsSucceededQuery,
    private readonly checkouts: CheckoutsStartedQuery,
    private readonly deliveries: DeliveryReportFactsQuery,
    private readonly references: SellerOrderReferencesQuery,
    private readonly rowLabels: DeliveryRowLabelsQuery,
    private readonly matches: DeliveriesMatchingQuery,
    private readonly overCap: DeliveriesOverCostCapQuery,
    private readonly netRevenue: OrderNetRevenueFactsQuery,
    private readonly discounts: OrderDiscountFactsQuery,
    private readonly repeat: CountRepeatBuyers,
    private readonly firstOrders: FirstOrdersPaidBeforeQuery,
  ) {}

  sellerOrderReportFacts(
    context: CallContext,
    request: { readonly sellerOrders: readonly SellerOrderQuery[] },
  ) {
    return this.sellerOrderFacts.execute(context, request);
  }

  refundReportFacts(
    context: CallContext,
    request: { readonly refundIds: readonly Id<'Refund'>[] },
  ) {
    return this.refundFacts.execute(context, request);
  }

  deliveryReportFacts(
    context: CallContext,
    request: { readonly sellerOrderIds: readonly Id<'SellerOrder'>[] },
  ) {
    return this.deliveries.execute(context, request);
  }

  orderNetRevenueFacts(
    context: CallContext,
    request: { readonly orderIds: readonly Id<'Order'>[] },
  ) {
    return this.netRevenue.execute(context, request);
  }

  orderDiscountFacts(context: CallContext, request: { readonly orderIds: readonly Id<'Order'>[] }) {
    return this.discounts.execute(context, request);
  }

  repeatBuyers(
    context: CallContext,
    request: {
      readonly window: { readonly from: Temporal.Instant; readonly to: Temporal.Instant };
      readonly withinDays: number;
    },
  ) {
    return this.repeat.execute(context, request);
  }

  sellerOrderReferences(
    context: CallContext,
    request: { readonly sellerOrderIds: readonly Id<'SellerOrder'>[] },
  ) {
    return this.references.execute(context, request);
  }

  deliveryRowLabels(
    context: CallContext,
    request: { readonly sellerOrderIds: readonly Id<'SellerOrder'>[] },
  ) {
    return this.rowLabels.execute(context, request);
  }

  deliveriesMatching(context: CallContext, request: DeliveryMatchRequest) {
    return this.matches.execute(context, request);
  }

  deliveriesOverCostCap(context: CallContext) {
    return this.overCap.execute(context, {});
  }

  sellerOrdersChanged(
    context: CallContext,
    request: {
      readonly window: ReportWindow;
      readonly after: string | null;
      readonly limit: number;
    },
  ) {
    return this.sellerOrders.execute(context, request);
  }

  refundsSucceeded(
    context: CallContext,
    request: {
      readonly window: ReportWindow;
      readonly after: string | null;
      readonly limit: number;
    },
  ) {
    return this.refunds.execute(context, request);
  }

  checkoutsStarted(
    context: CallContext,
    request: {
      readonly window: { readonly from: Temporal.Instant; readonly to: Temporal.Instant };
    },
  ) {
    return this.checkouts.execute(context, request);
  }

  firstOrdersPaidBefore(
    context: CallContext,
    request: { readonly accountIds: readonly Id<'Account'>[]; readonly before: Temporal.Instant },
  ) {
    return this.firstOrders.execute(context, request);
  }
}
