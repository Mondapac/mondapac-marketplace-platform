import type { CallContext, Id, Temporal } from '@mondapac/shared-kernel';
import type { CancelPayment } from '../application/use-cases/cancel-payment.use-case';
import type { MyDeliveredSellerOrders } from '../application/use-cases/my-delivered-seller-orders.use-case';
import type { ComparablePaymentsQuery } from '../application/use-cases/comparable-payments.use-case';
import type { CompareOrderContact } from '../application/use-cases/compare-order-contact.use-case';
import type { ClaimUnconfirmedPayments } from '../application/use-cases/claim-unconfirmed-payments.use-case';
import type { CapturedPaymentsQuery } from '../application/use-cases/captured-payments.use-case';
import type { OrderPaymentRefQuery } from '../application/use-cases/order-payment-ref.use-case';
import type { DeliveredPaidGoodsQuery } from '../application/use-cases/delivered-paid-goods.use-case';
import type { DeliveredSellerOrderFactsQuery } from '../application/use-cases/delivered-seller-order-facts.use-case';
import type { OwnOrderStatuses } from '../application/use-cases/own-order-statuses.use-case';
import type { CustomerOrderAccountsQuery } from '../application/use-cases/customer-order-accounts.use-case';
import type { CustomerOrderStatsQuery } from '../application/use-cases/customer-order-stats.use-case';
import type { CustomerAudienceFactsQuery } from '../application/use-cases/customer-audience-facts.use-case';
import type { CustomerSellerStatsQuery } from '../application/use-cases/customer-seller-stats.use-case';
import type { SellerCustomerOrdersQuery } from '../application/use-cases/seller-customer-orders.use-case';
import type { OrderNoticeQuery } from '../application/use-cases/order-notice.use-case';
import type { AdminCustomerOrderIds } from '../application/use-cases/admin-customer-order-ids.use-case';
import type {
  AdminCustomerPayments,
  CustomerPaymentsRequest,
} from '../application/use-cases/admin-customer-payments.use-case';
import type { AdminOrderAccountOf } from '../application/use-cases/admin-order-account-of.use-case';
import type { AdminOpenObligationsOfQuery } from '../application/use-cases/admin-open-obligations-of.use-case';
import type { OpenObligationsOfQuery } from '../application/use-cases/open-obligations-of.use-case';
import type { OwnOpenObligationsQuery } from '../application/use-cases/own-open-obligations.use-case';
import type { SellerOrderCustomerNames } from '../application/use-cases/seller-order-customer-names.use-case';
import type { OwnOpenOrdersBetween } from '../application/use-cases/own-open-orders-between.use-case';
import type { SellerHealthCountsQuery } from '../application/use-cases/seller-health-counts.use-case';
import type { FirstPaidOrders } from '../application/use-cases/first-paid-orders.use-case';
import type { SellerOrdersPlacedIn } from '../application/use-cases/seller-orders-placed-in.use-case';
import type { RefundNoticeQuery } from '../application/use-cases/refund-notice.use-case';
import type { ShipmentNoticeQuery } from '../application/use-cases/shipment-notice.use-case';
import type { WaitingOrderCounts } from '../application/use-cases/waiting-order-counts.use-case';
import type { ConfirmPayment } from '../application/use-cases/confirm-payment.use-case';
import { err, type Result } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';
import type {
  AuthorisedPayment,
  AccountComparisonRequest,
  CapturedPaymentsRequest,
  DeliveredPaidGoodsRequest,
  OrderingFacade,
  OwnOrderStatus,
  OwnOrderStatusesFailure,
} from '../contracts';

/** Passes the caller's `CallContext` unchanged to one use case each, so the gate runs. */
export class OrderingFacadeImplementation implements OrderingFacade {
  constructor(
    private readonly confirm: ConfirmPayment,
    private readonly cancel: CancelPayment,
    private readonly notice: OrderNoticeQuery,
    private readonly shipment: ShipmentNoticeQuery,
    private readonly customerNames: SellerOrderCustomerNames,
    private readonly openObligations: OwnOpenObligationsQuery,
    private readonly openObligationsOfAccount: OpenObligationsOfQuery,
    private readonly delivered: MyDeliveredSellerOrders,
    private readonly paymentRef: OrderPaymentRefQuery,
    private readonly adminOpenObligations: AdminOpenObligationsOfQuery,
    private readonly healthCounts: SellerHealthCountsQuery,
    private readonly refundNoticeQuery: RefundNoticeQuery,
    private readonly customerStats: CustomerOrderStatsQuery,
    private readonly customerAccounts: CustomerOrderAccountsQuery,
    private readonly orderAccount: AdminOrderAccountOf,
    private readonly customerPayments: AdminCustomerPayments,
    private readonly customerOrderIds: AdminCustomerOrderIds,
    private readonly customerSellers: CustomerSellerStatsQuery,
    private readonly sellerCustomerOrdersQuery: SellerCustomerOrdersQuery,
    private readonly deliveredFacts: DeliveredSellerOrderFactsQuery,
    private readonly ownStatuses: OwnOrderStatuses,
    private readonly waitingCounts: WaitingOrderCounts,
    private readonly paidGoods: DeliveredPaidGoodsQuery,
    private readonly captured: CapturedPaymentsQuery,
    private readonly audienceFacts: CustomerAudienceFactsQuery,
    private readonly openBetween: OwnOpenOrdersBetween,
    private readonly contactComparison: CompareOrderContact,
    private readonly comparable: ComparablePaymentsQuery,
    private readonly placedIn: SellerOrdersPlacedIn,
    private readonly firstPaid: FirstPaidOrders,
    private readonly unconfirmed: ClaimUnconfirmedPayments,
  ) {}

  async ownOrderStatuses(
    context: CallContext,
    request: { readonly reference: string | null },
  ): Promise<Result<readonly OwnOrderStatus[], OwnOrderStatusesFailure>> {
    const read = await this.ownStatuses.execute(context, request);
    if (read.ok) return read;
    const code = read.error.code;
    if (code === 'validation.failed') return err({ code });
    if (code.startsWith('access.') && code !== 'access.unavailable') {
      return err(read.error as AccessDenied);
    }
    return err({ code: 'ordering.unavailable' });
  }

  deliveredSellerOrderFacts(
    context: CallContext,
    request: { readonly orderId: string; readonly sellerOrderId: string },
  ) {
    return this.deliveredFacts.execute(context, request);
  }

  deliveredPaidGoods(context: CallContext, request: DeliveredPaidGoodsRequest) {
    return this.paidGoods.execute(context, request);
  }

  adminCustomerPayments(context: CallContext, request: CustomerPaymentsRequest) {
    return this.customerPayments.execute(context, request);
  }

  adminCustomerOrderIds(
    context: CallContext,
    request: { readonly accountId: Id<'Account'>; readonly limit: number },
  ) {
    return this.customerOrderIds.execute(context, request);
  }

  adminOrderAccountOf(context: CallContext, orderId: string) {
    return this.orderAccount.execute(context, { orderId });
  }

  customerSellerStats(context: CallContext, accountId: Id<'Account'>) {
    return this.customerSellers.execute(context, { accountId });
  }

  customerAudienceFacts(context: CallContext, accountId: Id<'Account'>) {
    return this.audienceFacts.execute(context, { accountId });
  }

  sellerCustomerOrders(
    context: CallContext,
    request: {
      readonly accountId: Id<'Account'>;
      readonly page: number;
      readonly pageSize: number;
    },
  ) {
    return this.sellerCustomerOrdersQuery.execute(context, request);
  }

  customerOrderStats(context: CallContext, accountId: Id<'Account'>) {
    return this.customerStats.execute(context, { accountId });
  }

  customerOrderAccounts(
    context: CallContext,
    request: { readonly after: Id<'Account'> | null; readonly limit: number },
  ) {
    return this.customerAccounts.execute(context, request);
  }

  refundNotice(
    context: CallContext,
    request: { readonly orderId: string; readonly refundId: string },
  ) {
    return this.refundNoticeQuery.execute(context, request);
  }

  orderPaymentRef(context: CallContext, orderId: string) {
    return this.paymentRef.execute(context, { orderId });
  }

  capturedPayments(context: CallContext, request: CapturedPaymentsRequest) {
    return this.captured.execute(context, request);
  }

  compareOrderContact(context: CallContext, request: AccountComparisonRequest) {
    return this.contactComparison.execute(context, request);
  }

  comparablePayments(context: CallContext, request: AccountComparisonRequest) {
    return this.comparable.execute(context, request);
  }

  confirmPayment(context: CallContext, payment: AuthorisedPayment) {
    return this.confirm.execute(context, payment);
  }

  cancelPayment(
    context: CallContext,
    request: { readonly orderId: string; readonly cause: 'expired' | 'payment-failed' },
  ) {
    return this.cancel.execute(context, request);
  }

  claimUnconfirmedPayments(context: CallContext) {
    return this.unconfirmed.execute(context, {});
  }

  orderNotice(context: CallContext, orderId: string) {
    return this.notice.execute(context, { orderId });
  }

  waitingOrderCounts(context: CallContext, sellerIds: readonly Id<'Seller'>[]) {
    return this.waitingCounts.execute(context, { sellerIds });
  }

  shipmentNotice(
    context: CallContext,
    request: { readonly orderId: string; readonly sellerOrderId: string },
  ) {
    return this.shipment.execute(context, request);
  }

  sellerOrderCustomerNames(context: CallContext, sellerOrderIds: readonly string[]) {
    return this.customerNames.execute(context, { sellerOrderIds });
  }

  ownOpenObligations(context: CallContext) {
    return this.openObligations.execute(context, {});
  }

  openObligationsOf(context: CallContext, accountId: Id<'Account'>) {
    return this.openObligationsOfAccount.execute(context, { accountId });
  }

  adminOpenObligationsOf(context: CallContext, accountId: Id<'Account'>) {
    return this.adminOpenObligations.execute(context, { accountId });
  }

  myDeliveredSellerOrders(
    context: CallContext,
    request: { readonly deliveredSince: Temporal.Instant; readonly sellerOrderId?: string },
  ) {
    return this.delivered.execute(context, request);
  }

  ownOpenOrdersBetween(
    context: CallContext,
    span: { readonly from: Temporal.Instant; readonly to: Temporal.Instant },
  ) {
    return this.openBetween.execute(context, span);
  }

  sellerHealthCounts(
    context: CallContext,
    sellerId: Id<'Seller'>,
    windows: readonly { readonly from: Temporal.Instant; readonly to: Temporal.Instant }[],
  ) {
    return this.healthCounts.execute(context, {
      sellerId,
      windows: windows.map((w) => ({ from: w.from.toString(), to: w.to.toString() })),
    });
  }

  sellerOrdersPlacedIn(
    context: CallContext,
    sellerId: Id<'Seller'>,
    spans: readonly { readonly from: Temporal.Instant; readonly to: Temporal.Instant }[],
  ) {
    return this.placedIn.execute(context, { sellerId, spans });
  }

  firstPaidOrders(context: CallContext, sellerIds: readonly Id<'Seller'>[]) {
    return this.firstPaid.execute(context, { sellerIds });
  }
}
