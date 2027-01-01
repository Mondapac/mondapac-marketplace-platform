import { PLATFORM_DISCOUNT_TAX_RULE } from './application/ports/platform-discount-tax-rule';
import { Module, type FactoryProvider, type InjectionToken } from '@nestjs/common';
import { SubjectRateLimits } from '../../platform/rate-limit/subject-rate-limits';
import { registerEvents } from '../../platform/events/event-catalogue';
import { registerSubscriptionsFrom } from '../../platform/events/event-subscriptions';
import { registerAuditActions } from '../../platform/audit/audit-action-catalogue';
import { registerAuditTargetNamer } from '../../platform/audit/audit-target-names';
import { orderAuditNamer } from './infrastructure/order-audit-namer';
import { AUDIT_WRITER, type AuditWriter } from '../../platform/audit/audit-writer';
import { CHANGE_TRAIL } from '../../platform/audit/change-trail';
import { OUTBOX_WRITER } from '../../platform/events/outbox-writer';
import { PersistenceModule } from '../../platform/persistence/persistence.module';
import {
  registerPermissions,
  registerStepUpActions,
  STEP_UP_CONSUMER,
  USE_CASE_GATE,
  type UseCaseGate,
} from '../../platform/authz';
import { registerJobsFrom } from '../../platform/scheduler/job-registry';
import { CLOCK } from '../../platform/clock/clock.module';
import { ID_GENERATOR } from '../../platform/ids/ids.module';
import { UNIT_OF_WORK } from '../../platform/unit-of-work/unit-of-work';
import { CART_CHECKOUT_FACADE, CartModule } from '../cart';
import { CatalogModule } from '../catalog';
import { ListsModule, registerLists } from '../lists';
import { ORDERING_LISTS } from './application/saved-views/list-definitions';
import {
  COMMISSION_PAYOUTS_FACADE,
  COMMISSION_PAYOUTS_REWARDS_FACADE,
  CommissionPayoutsModule,
} from '../commission-payouts';
import { CUSTOMERS_CHECKOUT_FACADE, CustomersModule } from '../customers';
import { changeTrailProvider, IDENTITY_FACADE, IdentityModule } from '../identity';
import { InventoryModule } from '../inventory';
import { INVENTORY_ORDERING_PORT } from '../inventory/contracts/ordering-port';
import { SellersModule } from '../sellers';
import { MarketingModule } from '../marketing';
import { PROMOTIONS_FACADE, PromotionsModule } from '../promotions';
import { SHIPPING_FACADE, ShippingModule } from '../shipping';
import { TAX_FACADE, TaxModule } from '../tax';
import { WALLET_FACADE, WalletModule } from '../wallet';
import type { OrderingDependencies } from './application/checkout-flow';
import {
  MARKET_ZONES,
  SHIP_TO_RETENTION_REPOSITORY,
} from './application/ports/ship-to-retention.repository';
import type { ShipToRetentionDependencies } from './application/ship-to-retention-flow';
import type { RefundLimitsDependencies } from './application/refund-limits-flow';
import { AdminSetPaymentWindow } from './application/use-cases/admin-set-payment-window.use-case';
import { AdminViewPaymentWindow } from './application/use-cases/admin-view-payment-window.use-case';
import { PAYMENT_WINDOW_REPOSITORY } from './application/ports/payment-window.repository';
import type { PaymentWindowDependencies } from './application/payment-window-flow';
import { AdminSetShipToRetention } from './application/use-cases/admin-set-ship-to-retention.use-case';
import { AdminViewShipToRetention } from './application/use-cases/admin-view-ship-to-retention.use-case';
import { PurgeSettledShipTo } from './application/use-cases/purge-settled-ship-to.use-case';
import { ORDERING_STEP_UP_ACTIONS } from './contracts/step-up';
import { AdminPaymentWindowController } from './presentation/admin-payment-window.controller';
import { AdminShipToRetentionController } from './presentation/admin-ship-to-retention.controller';
import { AdminShipmentsController } from './presentation/admin-shipments.controller';
import { AdminDeliveryCostsController } from './presentation/admin-delivery-costs.controller';
import { AdminListDeliveryCosts } from './application/use-cases/admin-list-delivery-costs.use-case';
import { AdminExportDeliveryCosts } from './application/use-cases/admin-export-delivery-costs.use-case';
import {
  ADMIN_DELIVERY_COST_LIST_READER,
  type AdminDeliveryCostListReader,
} from './application/ports/admin-delivery-cost-list.reader';
import {
  DELIVERY_COST_READER,
  type DeliveryCostReader,
} from './application/ports/delivery-cost.reader';
import { AdminListShipments } from './application/use-cases/admin-list-shipments.use-case';
import {
  ADMIN_SHIPMENT_LIST_READER,
  type AdminShipmentListReader,
} from './application/ports/admin-shipment-list.reader';
import { AdminDocumentsController } from './presentation/admin-documents.controller';
import { AdminListDocuments } from './application/use-cases/admin-list-documents.use-case';
import {
  ADMIN_DOCUMENT_LIST_READER,
  type AdminDocumentListReader,
} from './application/ports/admin-document-list.reader';
import { AdminRefundsController } from './presentation/admin-refunds.controller';
import { AdminListRefunds } from './application/use-cases/admin-list-refunds.use-case';
import {
  ADMIN_REFUND_LIST_READER,
  type AdminRefundListReader,
} from './application/ports/admin-refund-list.reader';
import type { OrderLabels } from './application/ports/order-labels';
import type { MarketZones } from './application/ports/ship-to-retention.repository';
import { AdminExportDocuments } from './application/use-cases/admin-export-documents.use-case';
import { AdminExportRefunds } from './application/use-cases/admin-export-refunds.use-case';
import { AdminExportOrderParts } from './application/use-cases/admin-export-order-parts.use-case';
import { AdminExportShipments } from './application/use-cases/admin-export-shipments.use-case';
import type { Clock } from '@mondapac/shared-kernel';
import type { UnitOfWork } from '../../platform/unit-of-work/unit-of-work';
import { purgeSettledShipToJob } from './presentation/jobs/purge-settled-ship-to.job';
import { CHECKOUT_GATEWAY } from './application/ports/checkout-gateway';
import { DELIVERY_METHOD_POLICY } from './application/ports/delivery-method-policy';
import { ORDER_LABELS } from './application/ports/order-labels';
import {
  CARRIER_PROGRESS_READER,
  type CarrierProgressReader,
} from './application/ports/carrier-progress.reader';
import { ORDER_TAX_CATEGORIES } from './application/ports/order-tax-categories';
import { ORDER_SOURCES } from './application/ports/order-sources';
import { ORDER_GOODS } from './application/ports/order-goods';
import { ORDER_PRODUCTS } from './application/ports/order-products';
import { ORDER_REPOSITORY, type OrderRepository } from './application/ports/order.repository';
import { PAYMENT_ATTEMPT_LIMITS } from './application/ports/payment-attempt-limits';
import { PICKUP_CODE_REPOSITORY } from './application/ports/pickup-code.repository';
import { PICKUP_CODE_VAULT } from './application/ports/pickup-code-vault';
import { ORDER_REFERENCE_SOURCE } from './application/ports/order-reference-source';
import { REFUND_REPOSITORY } from './application/ports/refund.repository';
import { ORDERING_POLICY, type OrderingPolicy } from './application/ports/ordering-policy';
import { SHIP_TO_CIPHER } from './application/ports/ship-to-cipher';
import { SAVED_FILTER_REPOSITORY } from './application/ports/saved-filter.repository';
import type { SavedViewDependencies } from './application/saved-views/saved-view-shared';
import { AdminSavedFilterCreate } from './application/use-cases/admin-saved-filter-create.use-case';
import { AdminSavedFilterDelete } from './application/use-cases/admin-saved-filter-delete.use-case';
import { AdminSavedFilterUpdate } from './application/use-cases/admin-saved-filter-update.use-case';
import { AdminSavedFiltersList } from './application/use-cases/admin-saved-filters-list.use-case';
import { OrderNoteProbe } from './application/use-cases/order-note-probe.use-case';
import { OrderRefundProbe } from './application/use-cases/order-refund-probe.use-case';
import { SellerOrderConfirmPickupProbe } from './application/use-cases/seller-order-confirm-pickup-probe.use-case';
import { SellerOrderMarkDeliveredProbe } from './application/use-cases/seller-order-mark-delivered-probe.use-case';
import { SellerOrderMarkReadyProbe } from './application/use-cases/seller-order-mark-ready-probe.use-case';
import { SellerOrderMarkUnavailableProbe } from './application/use-cases/seller-order-mark-unavailable-probe.use-case';
import { SavedFilterShareCheck } from './application/use-cases/saved-filter-share-check.use-case';
import { SellerSavedFilterCreate } from './application/use-cases/seller-saved-filter-create.use-case';
import { SellerSavedFilterDelete } from './application/use-cases/seller-saved-filter-delete.use-case';
import { SellerSavedFilterUpdate } from './application/use-cases/seller-saved-filter-update.use-case';
import { SellerSavedFiltersList } from './application/use-cases/seller-saved-filters-list.use-case';
import { AdminSavedViewsController } from './presentation/admin-saved-views.controller';
import { SellerSavedViewsController } from './presentation/seller-saved-views.controller';
import { AdminRefundOrder } from './application/use-cases/admin-refund-order.use-case';
import { AdminCancelOrder } from './application/use-cases/admin-cancel-order.use-case';
import { AdminAddOrderNote } from './application/use-cases/admin-add-order-note.use-case';
import { AdminListOrderNotes } from './application/use-cases/admin-list-order-notes.use-case';
import type { AdminNoteDependencies } from './application/admin-note-flow';
import type { SellerNoteDependencies } from './application/seller-note-flow';
import {
  SELLER_NOTE_CIPHER,
  SELLER_ORDER_NOTE_REPOSITORY,
} from './application/ports/seller-order-notes';
import { SellerAddOrderNote } from './application/use-cases/seller-add-order-note.use-case';
import { SellerListOrderNotes } from './application/use-cases/seller-list-order-notes.use-case';
import { AdminViewOrderActivity } from './application/use-cases/admin-view-order-activity.use-case';
import { SellerViewOrderActivity } from './application/use-cases/seller-view-order-activity.use-case';
import {
  ADMIN_NOTE_CIPHER,
  ADMIN_ORDER_NOTE_REPOSITORY,
} from './application/ports/admin-order-notes';
import { AdminRemoveRefundLimit } from './application/use-cases/admin-remove-refund-limit.use-case';
import { AdminMarkDeliveryChecked } from './application/use-cases/admin-mark-delivery-checked.use-case';
import type { DeliveryCheckDependencies } from './application/delivery-check-flow';
import { AdminRebookDelivery } from './application/use-cases/admin-rebook-delivery.use-case';
import type { DeliveryRebookDependencies } from './application/delivery-rebook-flow';
import { AdminReissuePickupCode } from './application/use-cases/admin-reissue-pickup-code.use-case';
import type { PickupReissueDependencies } from './application/pickup-reissue-flow';
import { AdminSetRefundLimit } from './application/use-cases/admin-set-refund-limit.use-case';
import { AdminViewRefundLimits } from './application/use-cases/admin-view-refund-limits.use-case';
import { ClaimUnconfirmedPayments } from './application/use-cases/claim-unconfirmed-payments.use-case';
import { FinishCreditOrders } from './application/use-cases/finish-credit-orders.use-case';
import { ConfirmCreditOrder } from './application/use-cases/confirm-credit-order.use-case';
import { SettleCancelledCredit } from './application/use-cases/settle-cancelled-credit.use-case';
import { SettleRefunds } from './application/use-cases/settle-refunds.use-case';
import { RemindUnansweredOrders } from './application/use-cases/remind-unanswered-orders.use-case';
import { ExpireUnansweredOrders } from './application/use-cases/expire-unanswered-orders.use-case';
import { CancelUnreadyOrders } from './application/use-cases/cancel-unready-orders.use-case';
import { CancelUncollectedPickups } from './application/use-cases/cancel-uncollected-pickups.use-case';
import { SettleStaleRedemptions } from './application/use-cases/settle-stale-redemptions.use-case';
import { AdminExportOrders } from './application/use-cases/admin-export-orders.use-case';
import { AdminListOrders } from './application/use-cases/admin-list-orders.use-case';
import { SellerExportOrders } from './application/use-cases/seller-export-orders.use-case';
import { AdminViewOrder } from './application/use-cases/admin-view-order.use-case';
import { DisputedOrderBuyerQuery } from './application/use-cases/disputed-order-buyer.use-case';
import { DisputedOrderFactsQuery } from './application/use-cases/disputed-order-facts.use-case';
import { DisputedOrderReceiptQuery } from './application/use-cases/disputed-order-receipt.use-case';
import {
  ORDERING_DISPUTE_EVIDENCE_FACADE,
  type OrderingDisputeEvidenceFacade,
} from './contracts/ordering-dispute-evidence.facade';
import { AdminViewOrderDelivery } from './application/use-cases/admin-view-order-delivery.use-case';
import {
  CARRIER_DETAIL_READER,
  type CarrierDetailReader,
} from './application/ports/carrier-detail.reader';
import { AdminViewOrderDocument } from './application/use-cases/admin-view-order-document.use-case';
import { CancelPayment } from './application/use-cases/cancel-payment.use-case';
import { ConfirmPayment } from './application/use-cases/confirm-payment.use-case';
import { OwnOpenOrdersBetween } from './application/use-cases/own-open-orders-between.use-case';
import { SellerHealthCountsQuery } from './application/use-cases/seller-health-counts.use-case';
import { OrdersPlacedIn } from './application/use-cases/orders-placed-in.use-case';
import { FirstPaidOrders } from './application/use-cases/first-paid-orders.use-case';
import { SellerOrdersPlacedIn } from './application/use-cases/seller-orders-placed-in.use-case';
import { MyDeliveredSellerOrders } from './application/use-cases/my-delivered-seller-orders.use-case';
import { SellerOrderCustomerNames } from './application/use-cases/seller-order-customer-names.use-case';
import { RefundNoticeQuery } from './application/use-cases/refund-notice.use-case';
import { ShipmentNoticeQuery } from './application/use-cases/shipment-notice.use-case';
import { RecordCarrierProgress } from './application/use-cases/record-carrier-progress.use-case';
import { RecordFallbackOverCap } from './application/use-cases/record-fallback-over-cap.use-case';
import { RecordDeliveryAnchor } from './application/use-cases/record-delivery-anchor.use-case';
import { CancelCarrierAfterRefund } from './application/use-cases/cancel-carrier-after-refund.use-case';
import { AdminOrderAccountOf } from './application/use-cases/admin-order-account-of.use-case';
import { AdminCustomerOrderIds } from './application/use-cases/admin-customer-order-ids.use-case';
import {
  AdminCustomerPayments,
  type CustomerPaymentsDependencies,
} from './application/use-cases/admin-customer-payments.use-case';
import { CUSTOMER_PAYMENTS_READER } from './application/ports/customer-payments.reader';
import { AdminCustomerRefundsExport } from './application/use-cases/admin-customer-refunds-export.use-case';
import { AdminCustomerRefundsList } from './application/use-cases/admin-customer-refunds-list.use-case';
import type {
  CustomerRefundsDependencies,
  CustomerRefundsExportDependencies,
} from './application/customer-refunds-list-flow';
import { ExceljsSheetWriter, SHEET_WRITER, type SheetWriter } from '../../platform/list-export';
import { AdminOpenObligationsOfQuery } from './application/use-cases/admin-open-obligations-of.use-case';
import { OpenObligationsOfQuery } from './application/use-cases/open-obligations-of.use-case';
import { OwnOpenObligationsQuery } from './application/use-cases/own-open-obligations.use-case';
import { CustomerOrderAccountsQuery } from './application/use-cases/customer-order-accounts.use-case';
import { CustomerOrderStatsQuery } from './application/use-cases/customer-order-stats.use-case';
import { CustomerAudienceFactsQuery } from './application/use-cases/customer-audience-facts.use-case';
import { CustomerSellerStatsQuery } from './application/use-cases/customer-seller-stats.use-case';
import { SellerCustomerOrdersQuery } from './application/use-cases/seller-customer-orders.use-case';
import { OrderNoticeQuery } from './application/use-cases/order-notice.use-case';
import { ComparablePaymentsQuery } from './application/use-cases/comparable-payments.use-case';
import { CompareOrderContact } from './application/use-cases/compare-order-contact.use-case';
import {
  CapturedPaymentsQuery,
  type CapturedPaymentsDependencies,
} from './application/use-cases/captured-payments.use-case';
import { CAPTURED_PAYMENTS_READER } from './application/ports/captured-payments.reader';
import { MONEY_CHECK_READER } from './application/ports/money-check.reader';
import { CardPaymentsOfDayQuery } from './application/use-cases/card-payments-of-day.use-case';
import { CardPaymentsQuery } from './application/use-cases/card-payments.use-case';
import { CardRefundsOfDayQuery } from './application/use-cases/card-refunds-of-day.use-case';
import { CardRefundsQuery } from './application/use-cases/card-refunds.use-case';
import type { MoneyCheckDependencies } from './application/money-check-read';
import { OrderPaymentRefQuery } from './application/use-cases/order-payment-ref.use-case';
import { DeliveredPaidGoodsQuery } from './application/use-cases/delivered-paid-goods.use-case';
import { DeliveredSellerOrderFactsQuery } from './application/use-cases/delivered-seller-order-facts.use-case';
import { OwnOrderStatuses } from './application/use-cases/own-order-statuses.use-case';
import { CountOwnOrders } from './application/use-cases/count-own-orders.use-case';
import { ListOrders } from './application/use-cases/list-orders.use-case';
import { PlanInvoices } from './application/use-cases/plan-invoices.use-case';
import { IssueInvoices } from './application/use-cases/issue-invoices.use-case';
import { PlanAdjustmentNotes } from './application/use-cases/plan-adjustment-notes.use-case';
import { IssueAdjustmentNotes } from './application/use-cases/issue-adjustment-notes.use-case';
import { ADJUSTMENT_NOTE_REPOSITORY } from './application/ports/adjustment-notes';
import { ViewOrderInvoices } from './application/use-cases/view-order-invoices.use-case';
import { AdminViewOrderInvoices } from './application/use-cases/admin-view-order-invoices.use-case';
import { SellerViewOrderInvoices } from './application/use-cases/seller-view-order-invoices.use-case';
import type { InvoicingDependencies } from './application/invoicing-flow';
import {
  INVOICE_GATE,
  INVOICE_LIMITS,
  INVOICE_PARTIES_CIPHER,
  INVOICE_PEOPLE,
  INVOICE_REPOSITORY,
} from './application/ports/invoicing';
import { issueAdjustmentNotesJob } from './presentation/jobs/issue-adjustment-notes.job';
import { issueInvoicesJob } from './presentation/jobs/issue-invoices.job';
import { invoiceSubscriptions } from './presentation/subscribers/invoice.subscriptions';
import { RecordLedger } from './application/use-cases/record-ledger.use-case';
import { RecordRefundLedger } from './application/use-cases/record-refund-ledger.use-case';
import { RecordShipments } from './application/use-cases/record-shipments.use-case';
import { RegeneratePickupCode } from './application/use-cases/regenerate-pickup-code.use-case';
import { SellerConfirmPickup } from './application/use-cases/seller-confirm-pickup.use-case';
import { SellerDeliverOrder } from './application/use-cases/seller-deliver-order.use-case';
import { SellerListOrders } from './application/use-cases/seller-list-orders.use-case';
import { SellerAcceptOrder } from './application/use-cases/seller-accept-order.use-case';
import { SellerRejectOrder } from './application/use-cases/seller-reject-order.use-case';
import { CustomerCancelSellerOrder } from './application/use-cases/customer-cancel-seller-order.use-case';
import { SellerMarkOrderReady } from './application/use-cases/seller-mark-order-ready.use-case';
import { SellerMarkUnavailable } from './application/use-cases/seller-mark-unavailable.use-case';
import { SETTINGS_FACADE, SettingsModule, type SettingsFacade } from '../settings';
import { BookAcceptedCarrierDelivery } from './application/use-cases/book-accepted-carrier-delivery.use-case';
import { BookReadyCarrierDelivery } from './application/use-cases/book-ready-carrier-delivery.use-case';
import { SellerViewOrder } from './application/use-cases/seller-view-order.use-case';
import { SellerViewOrderDocument } from './application/use-cases/seller-view-order-document.use-case';
import { SellerViewOrderDocuments } from './application/use-cases/seller-view-order-documents.use-case';
import { DeliveryQuotes } from './application/use-cases/delivery-quotes.use-case';
import { PayByCard } from './application/use-cases/pay-by-card.use-case';
import { ViewCardForm } from './application/use-cases/view-card-form.use-case';
import { CARD_FORM_KEYS, type CardFormKeys } from './application/ports/card-form-keys';
import { CardFormController } from './presentation/card-form.controller';
import { CheckoutSummaryOf } from './application/use-cases/checkout-summary.use-case';
import { ViewOrder } from './application/use-cases/view-order.use-case';
import { ViewPickupAddresses } from './application/use-cases/view-pickup-addresses.use-case';
import type { PickupAddressDependencies } from './application/pickup-address-flow';
import { PICKUP_ADDRESSES } from './application/ports/pickup-addresses';
import { ViewOrderDocument } from './application/use-cases/view-order-document.use-case';
import {
  ORDERING_FACADE,
  ORDERING_PERMISSIONS,
  ORDERING_RANKING_FACADE,
  ORDERING_WORK_QUEUE_FACADE,
  ORDERING_COURIER_INVOICE_FACADE,
  ORDERING_MONEY_CHECK_FACADE,
  ORDERING_ORDER_LABELS_FACADE,
  ORDERING_PURCHASES_FACADE,
  ORDERING_REPORTING_FACADE,
  type OrderingMoneyCheckFacade,
  type OrderingOrderLabelsFacade,
  type OrderingPurchasesFacade,
} from './contracts';
import {
  PURCHASE_IDS_READER,
  type PurchaseIdsReader,
} from './application/ports/purchase-ids.reader';
import { PurchaseQuery } from './application/use-cases/purchase.use-case';
import type { PurchaseIdsDependencies } from './application/purchase-ids-flow';
import { PurchaseIdsQuery } from './application/use-cases/purchase-ids.use-case';
import { PurchaseHistoryQuery } from './application/use-cases/purchase-history.use-case';
import { MoneyOnItsWayBackQuery } from './application/use-cases/money-on-its-way-back.use-case';
import { RefundedSellerOrderIdsQuery } from './application/use-cases/refunded-seller-order-ids.use-case';
import { CountLateDeliveries } from './application/use-cases/count-late-deliveries.use-case';
import { CountPendingRefunds } from './application/use-cases/count-pending-refunds.use-case';
import { CountFailedPayments } from './application/use-cases/count-failed-payments.use-case';
import { CountSellerLateOrders } from './application/use-cases/count-seller-late-orders.use-case';
import { CountSellerAwaitingAcceptance } from './application/use-cases/count-seller-awaiting-acceptance.use-case';
import { CountSellerPickupsUncollected } from './application/use-cases/count-seller-pickups-uncollected.use-case';
import { CountAwaitingAcceptance } from './application/use-cases/count-awaiting-acceptance.use-case';
import { CountPickupsUncollected } from './application/use-cases/count-pickups-uncollected.use-case';
import { CountDeliveryProblems } from './application/use-cases/count-delivery-problems.use-case';
import { CountCostOverCap } from './application/use-cases/count-cost-over-cap.use-case';
import { CountOrdersInProgress } from './application/use-cases/count-orders-in-progress.use-case';
import { DeliveriesMatchingQuery } from './application/use-cases/deliveries-matching.use-case';
import { DeliveriesOverCostCapQuery } from './application/use-cases/deliveries-over-cost-cap.use-case';
import { DeliveryRowLabelsQuery } from './application/use-cases/delivery-row-labels.use-case';
import { SellerOrderReferencesQuery } from './application/use-cases/seller-order-references.use-case';
import { CountSellerToShipToday } from './application/use-cases/count-seller-to-ship-today.use-case';
import { SELLER_ZONES, type SellerZones } from './application/ports/seller-zones';
import { STORE_SCHEDULES, type StoreSchedules } from './application/ports/store-schedules';
import {
  WORK_QUEUE_COUNT_READER,
  type WorkQueueCountReader,
} from './application/ports/work-queue-count.reader';
import { OrderingWorkQueueFacadeImplementation } from './presentation/ordering-work-queue.facade';
import {
  WAITING_ORDERS_READER,
  type WaitingOrdersReader,
} from './application/ports/waiting-orders.reader';
import { SellerViewCounterOrders } from './application/use-cases/seller-view-counter-orders.use-case';
import { WaitingOrderCounts } from './application/use-cases/waiting-order-counts.use-case';
import { SellerViewWaitingOrders } from './application/use-cases/seller-view-waiting-orders.use-case';
import { ORDER_LABELS_READER } from './application/ports/order-labels.reader';
import {
  OrderLabelsQuery,
  type OrderLabelsDependencies,
} from './application/use-cases/order-labels.use-case';
import { OrderOfReferenceQuery } from './application/use-cases/order-of-reference.use-case';
import { OwnOrderLabelsQuery } from './application/use-cases/own-order-labels.use-case';
import { OwnOrderOfReferenceQuery } from './application/use-cases/own-order-of-reference.use-case';
import { COURIER_DELIVERY_FACTS_READER } from './application/ports/courier-delivery-facts.reader';
import {
  CourierDeliveryFactsQuery,
  type CourierDeliveryFactsDependencies,
} from './application/use-cases/courier-delivery-facts.use-case';
import { REPORTING_CHANGES_READER } from './application/ports/reporting-changes.reader';
import {
  DELIVERY_REPORT_READER,
  type DeliveryReportReader,
} from './application/ports/delivery-report.reader';
import { NET_REVENUE_READER, type NetRevenueReader } from './application/ports/net-revenue.reader';
import {
  ORDER_DISCOUNTS_READER,
  type OrderDiscountsReader,
} from './application/ports/order-discounts.reader';
import { OWN_SAVINGS_READER } from './application/ports/own-savings.reader';
import {
  ViewOwnSavings,
  type OwnSavingsDependencies,
} from './application/use-cases/view-own-savings.use-case';
import { FirstOrdersPaidBeforeQuery } from './application/use-cases/first-orders-paid-before.use-case';
import { CountRepeatBuyers } from './application/use-cases/count-repeat-buyers.use-case';
import { OrderDiscountFactsQuery } from './application/use-cases/order-discount-facts.use-case';
import { OrderNetRevenueFactsQuery } from './application/use-cases/order-net-revenue-facts.use-case';
import { DeliveryReportFactsQuery } from './application/use-cases/delivery-report-facts.use-case';
import { RefundReportFactsQuery } from './application/use-cases/refund-report-facts.use-case';
import type { ReportingChangesDependencies } from './application/reporting-changes';
import { RefundsSucceededQuery } from './application/use-cases/refunds-succeeded.use-case';
import { CheckoutsStartedQuery } from './application/use-cases/checkouts-started.use-case';
import { SellerOrdersChangedQuery } from './application/use-cases/seller-orders-changed.use-case';
import { SellerOrderReportFactsQuery } from './application/use-cases/seller-order-report-facts.use-case';
import { OrderingCourierInvoiceFacadeImplementation } from './presentation/ordering-courier-invoice.facade';
import { OrderingReportingFacadeImplementation } from './presentation/ordering-reporting.facade';
import { OFFER_PAIR_STORE } from './application/ports/offer-pairs.store';
import {
  BoughtTogetherQuery,
  type BoughtTogetherDependencies,
} from './application/use-cases/bought-together.use-case';
import {
  RebuildOfferPairs,
  type RebuildOfferPairsDependencies,
} from './application/use-cases/rebuild-offer-pairs.use-case';
import { rebuildOfferPairsJob } from './presentation/jobs/rebuild-offer-pairs.job';
import { PRODUCT_PAIR_STORE } from './application/ports/product-pairs.store';
import {
  ProductsBoughtTogetherQuery,
  type ProductsBoughtTogetherDependencies,
} from './application/use-cases/products-bought-together.use-case';
import {
  RebuildProductPairs,
  type RebuildProductPairsDependencies,
} from './application/use-cases/rebuild-product-pairs.use-case';
import { rebuildProductPairsJob } from './presentation/jobs/rebuild-product-pairs.job';
import {
  OFFER_SALES_RANK_STORE,
  STAFF_TIES_READER,
} from './application/ports/offer-sales-ranks.store';
import {
  SellerPopularityQuery,
  type SellerPopularityDependencies,
} from './application/use-cases/seller-popularity.use-case';
import {
  RebuildOfferSalesRanks,
  type RebuildOfferSalesRanksDependencies,
} from './application/use-cases/rebuild-offer-sales-ranks.use-case';
import {
  SalesRankedOffersQuery,
  type SalesRankedOffersDependencies,
} from './application/use-cases/sales-ranked-offers.use-case';
import { rebuildOfferSalesRanksJob } from './presentation/jobs/rebuild-offer-sales-ranks.job';
import { SALES_RANKING_READER } from './application/ports/sales-ranking.reader';
import {
  BestSellingOffersQuery,
  type BestSellingOffersDependencies,
} from './application/use-cases/best-selling-offers.use-case';
import { SalesRankedOffersSystemQuery } from './application/use-cases/sales-ranked-offers-system.use-case';
import { OrderingRankingFacadeImplementation } from './presentation/ordering-ranking.facade';
import { ORDERING_AUDIT_ACTIONS } from './domain/audit';
import { ORDERING_EVENTS } from './domain/events';
import { orderingProviders } from './infrastructure/ordering-providers';
import { AdminOrdersController } from './presentation/admin-orders.controller';
import { recordLedgerJob } from './presentation/jobs/record-ledger.job';
import { recordRefundLedgerJob } from './presentation/jobs/record-refund-ledger.job';
import { recordShipmentsJob } from './presentation/jobs/record-shipments.job';
import { finishCreditOrdersJob } from './presentation/jobs/finish-credit-orders.job';
import { settleRefundsJob } from './presentation/jobs/settle-refunds.job';
import { remindUnansweredOrdersJob } from './presentation/jobs/remind-unanswered-orders.job';
import { expireUnansweredOrdersJob } from './presentation/jobs/expire-unanswered-orders.job';
import { cancelUnreadyOrdersJob } from './presentation/jobs/cancel-unready-orders.job';
import { cancelUncollectedPickupsJob } from './presentation/jobs/cancel-uncollected-pickups.job';
import { settleStaleRedemptionsJob } from './presentation/jobs/settle-stale-redemptions.job';
import { OrdersController } from './presentation/orders.controller';
import { SellerCounterOrdersController } from './presentation/seller-counter-orders.controller';
import { SellerOrdersController } from './presentation/seller-orders.controller';
import { AdminCustomerRefundsController } from './presentation/admin-customer-refunds.controller';
import { AdminCustomerRefunds } from './application/use-cases/admin-customer-refunds.use-case';
import { AdminRefundLimitsController } from './presentation/admin-refund-limits.controller';
import { OrderingFacadeImplementation } from './presentation/ordering.facade';
import { carrierSubscriptions } from './presentation/subscribers/carrier.subscriptions';
import { cancelledCreditSubscriptions } from './presentation/subscribers/cancelled-credit.subscriptions';
import { creditOrderSubscriptions } from './presentation/subscribers/credit-order.subscriptions';
import { deliverySubscriptions } from './presentation/subscribers/delivery.subscriptions';

type UseCaseClass<U> = new (gate: UseCaseGate, deps: OrderingDependencies) => U;

const PORTS: readonly [keyof OrderingDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['orders', ORDER_REPOSITORY],
  ['refunds', REFUND_REPOSITORY],
  ['gateway', CHECKOUT_GATEWAY],
  ['policy', ORDERING_POLICY],
  ['cart', CART_CHECKOUT_FACADE],
  ['customers', CUSTOMERS_CHECKOUT_FACADE],
  ['shipTo', SHIP_TO_CIPHER],
  ['inventory', INVENTORY_ORDERING_PORT],
  ['shipping', SHIPPING_FACADE],
  ['commission', COMMISSION_PAYOUTS_FACADE],
  ['commissionRewards', COMMISSION_PAYOUTS_REWARDS_FACADE],
  ['tax', TAX_FACADE],
  ['taxCategories', ORDER_TAX_CATEGORIES],
  ['platformDiscountTax', PLATFORM_DISCOUNT_TAX_RULE],
  ['products', ORDER_PRODUCTS],
  ['goods', ORDER_GOODS],
  ['promotions', PROMOTIONS_FACADE],
  ['wallet', WALLET_FACADE],
  ['identity', IDENTITY_FACADE],
  ['orderSources', ORDER_SOURCES],
  ['outbox', OUTBOX_WRITER],
  ['audit', AUDIT_WRITER],
  ['ids', ID_GENERATOR],
  ['references', ORDER_REFERENCE_SOURCE],
  ['clock', CLOCK],
  ['labels', ORDER_LABELS],
  ['deliveryMethods', DELIVERY_METHOD_POLICY],
  ['pickupCodes', PICKUP_CODE_REPOSITORY],
  ['pickupVault', PICKUP_CODE_VAULT],
  ['attempts', PAYMENT_ATTEMPT_LIMITS],
  ['sellerZones', SELLER_ZONES],
  ['storeSchedules', STORE_SCHEDULES],
];

/** What the use cases of the invoices and of the notes of refunds need (tax 3.1 and 3.2). */
const INVOICING_PORTS: readonly [keyof InvoicingDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['orders', ORDER_REPOSITORY],
  ['invoices', INVOICE_REPOSITORY],
  ['notes', ADJUSTMENT_NOTE_REPOSITORY],
  ['refunds', REFUND_REPOSITORY],
  ['gate', INVOICE_GATE],
  ['limits', INVOICE_LIMITS],
  ['people', INVOICE_PEOPLE],
  ['cipher', INVOICE_PARTIES_CIPHER],
  ['labels', ORDER_LABELS],
  ['sellerZones', SELLER_ZONES],
  ['shipTo', SHIP_TO_CIPHER],
  ['ids', ID_GENERATOR],
  ['clock', CLOCK],
];

/** What the Sales list exports need beside their list's reader. */
const EXPORT_PORTS = [ORDER_LABELS, CLOCK, SHEET_WRITER, MARKET_ZONES, AUDIT_WRITER] as const;
type ExportPorts = [OrderLabels, Clock, SheetWriter, MarketZones, AuditWriter];
const exportDeps = ([labels, clock, sheetWriter, zones, audit]: ExportPorts) => ({
  audit,
  labels,
  clock,
  sheetWriter,
  zones,
});

type ShipToRetentionUseCaseClass<U> = new (
  gate: UseCaseGate,
  deps: ShipToRetentionDependencies,
) => U;

/** The ship-to retention use cases (owner decision 2026-11-15): their own, smaller dependency set. */
function shipToRetentionProvider<U>(type: ShipToRetentionUseCaseClass<U>): FactoryProvider<U> {
  return {
    provide: type,
    inject: [
      USE_CASE_GATE,
      UNIT_OF_WORK,
      SHIP_TO_RETENTION_REPOSITORY,
      MARKET_ZONES,
      AUDIT_WRITER,
      STEP_UP_CONSUMER,
      CLOCK,
      ID_GENERATOR,
    ],
    useFactory: (
      gate: UseCaseGate,
      unitOfWork: ShipToRetentionDependencies['unitOfWork'],
      retention: ShipToRetentionDependencies['retention'],
      zones: ShipToRetentionDependencies['zones'],
      audit: ShipToRetentionDependencies['audit'],
      stepUp: ShipToRetentionDependencies['stepUp'],
      clock: ShipToRetentionDependencies['clock'],
      ids: ShipToRetentionDependencies['ids'],
    ) => new type(gate, { unitOfWork, retention, zones, audit, stepUp, clock, ids }),
  };
}

const PAYMENT_WINDOW_PORTS: readonly [keyof PaymentWindowDependencies, InjectionToken][] = [
  ['unitOfWork', UNIT_OF_WORK],
  ['windows', PAYMENT_WINDOW_REPOSITORY],
  ['policy', ORDERING_POLICY],
  ['audit', AUDIT_WRITER],
  ['trail', CHANGE_TRAIL],
  ['stepUp', STEP_UP_CONSUMER],
  ['clock', CLOCK],
];

/** The payment time limit of card orders, as an admin reads and sets it. */
function paymentWindowProvider<U>(
  type: new (gate: UseCaseGate, deps: PaymentWindowDependencies) => U,
): FactoryProvider<U> {
  return {
    provide: type,
    inject: [USE_CASE_GATE, ...PAYMENT_WINDOW_PORTS.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new type(
        gate,
        Object.fromEntries(
          PAYMENT_WINDOW_PORTS.map(([name], index) => [name, values[index]]),
        ) as unknown as PaymentWindowDependencies,
      ),
  };
}

type RefundLimitsUseCaseClass<U> = new (gate: UseCaseGate, deps: RefundLimitsDependencies) => U;

/**
 * The refund-limit changes (BUG-006): the ordering ports they read, and the admin step-up proof
 * they spend in their unit.
 */
function refundLimitsProvider<U>(type: RefundLimitsUseCaseClass<U>): FactoryProvider<U> {
  return {
    provide: type,
    inject: [
      USE_CASE_GATE,
      UNIT_OF_WORK,
      REFUND_REPOSITORY,
      ORDERING_POLICY,
      AUDIT_WRITER,
      ID_GENERATOR,
      CLOCK,
      STEP_UP_CONSUMER,
    ],
    useFactory: (
      gate: UseCaseGate,
      unitOfWork: RefundLimitsDependencies['unitOfWork'],
      refunds: RefundLimitsDependencies['refunds'],
      policy: RefundLimitsDependencies['policy'],
      audit: RefundLimitsDependencies['audit'],
      ids: RefundLimitsDependencies['ids'],
      clock: RefundLimitsDependencies['clock'],
      stepUp: RefundLimitsDependencies['stepUp'],
    ) => new type(gate, { unitOfWork, refunds, policy, audit, ids, clock, stepUp }),
  };
}

/** The admin's rebook of a courier (Fulfilment phase 6): the ports it reads and writes, and the step-up proof. */
function deliveryRebookProvider(): FactoryProvider<AdminRebookDelivery> {
  return {
    provide: AdminRebookDelivery,
    inject: [
      USE_CASE_GATE,
      UNIT_OF_WORK,
      ORDER_REPOSITORY,
      REFUND_REPOSITORY,
      SHIP_TO_CIPHER,
      SHIPPING_FACADE,
      AUDIT_WRITER,
      CLOCK,
      STEP_UP_CONSUMER,
    ],
    useFactory: (
      gate: UseCaseGate,
      unitOfWork: DeliveryRebookDependencies['unitOfWork'],
      orders: DeliveryRebookDependencies['orders'],
      refunds: DeliveryRebookDependencies['refunds'],
      shipTo: DeliveryRebookDependencies['shipTo'],
      shipping: DeliveryRebookDependencies['shipping'],
      audit: DeliveryRebookDependencies['audit'],
      clock: DeliveryRebookDependencies['clock'],
      stepUp: DeliveryRebookDependencies['stepUp'],
    ) =>
      new AdminRebookDelivery(gate, {
        unitOfWork,
        orders,
        refunds,
        shipTo,
        shipping,
        audit,
        clock,
        stepUp,
      }),
  };
}

/** The admin's check of a delivery flag (Fulfilment phase 6): the ports it reads and writes. */
function deliveryCheckProvider(): FactoryProvider<AdminMarkDeliveryChecked> {
  return {
    provide: AdminMarkDeliveryChecked,
    inject: [
      USE_CASE_GATE,
      UNIT_OF_WORK,
      ORDER_REPOSITORY,
      REFUND_REPOSITORY,
      SHIPPING_FACADE,
      AUDIT_WRITER,
    ],
    useFactory: (
      gate: UseCaseGate,
      unitOfWork: DeliveryCheckDependencies['unitOfWork'],
      orders: DeliveryCheckDependencies['orders'],
      refunds: DeliveryCheckDependencies['refunds'],
      shipping: DeliveryCheckDependencies['shipping'],
      audit: DeliveryCheckDependencies['audit'],
    ) => new AdminMarkDeliveryChecked(gate, { unitOfWork, orders, refunds, shipping, audit }),
  };
}

/** The admin's reissue of a pickup code (BUG-016): the ports it reads and writes, and the step-up proof. */
function pickupReissueProvider(): FactoryProvider<AdminReissuePickupCode> {
  return {
    provide: AdminReissuePickupCode,
    inject: [
      USE_CASE_GATE,
      UNIT_OF_WORK,
      ORDER_REPOSITORY,
      PICKUP_CODE_REPOSITORY,
      PICKUP_CODE_VAULT,
      AUDIT_WRITER,
      CLOCK,
      STEP_UP_CONSUMER,
    ],
    useFactory: (
      gate: UseCaseGate,
      unitOfWork: PickupReissueDependencies['unitOfWork'],
      orders: PickupReissueDependencies['orders'],
      pickupCodes: PickupReissueDependencies['pickupCodes'],
      pickupVault: PickupReissueDependencies['pickupVault'],
      audit: PickupReissueDependencies['audit'],
      clock: PickupReissueDependencies['clock'],
      stepUp: PickupReissueDependencies['stepUp'],
    ) =>
      new AdminReissuePickupCode(gate, {
        unitOfWork,
        orders,
        pickupCodes,
        pickupVault,
        audit,
        clock,
        stepUp,
      }),
  };
}

type SavedViewUseCaseClass<U> = new (gate: UseCaseGate, deps: SavedViewDependencies) => U;

/** The saved-filter and list-column use cases: their own, smaller dependency set. */
function savedViewProvider<U>(
  type: SavedViewUseCaseClass<U>,
  withShareCheck: boolean,
): FactoryProvider<U> {
  return {
    provide: type,
    inject: [
      USE_CASE_GATE,
      UNIT_OF_WORK,
      SAVED_FILTER_REPOSITORY,
      AUDIT_WRITER,
      CLOCK,
      ID_GENERATOR,
      SavedFilterShareCheck,
    ],
    useFactory: (
      gate: UseCaseGate,
      unitOfWork: SavedViewDependencies['unitOfWork'],
      savedFilters: SavedViewDependencies['savedFilters'],
      audit: SavedViewDependencies['audit'],
      clock: SavedViewDependencies['clock'],
      ids: SavedViewDependencies['ids'],
      shareCheck: SavedFilterShareCheck,
    ) =>
      new type(gate, {
        unitOfWork,
        savedFilters,
        audit,
        clock,
        ids,
        shareCheck: withShareCheck ? shareCheck : null,
      }),
  };
}

/** A use case with one dependency object, built from the given ports. */
const providerOf =
  <D>(ports: readonly [keyof D, InjectionToken][]) =>
  <U>(type: new (gate: UseCaseGate, deps: D) => U): FactoryProvider<U> => ({
    provide: type,
    inject: [USE_CASE_GATE, ...ports.map(([, token]) => token)],
    useFactory: (gate: UseCaseGate, ...values: unknown[]) =>
      new type(gate, Object.fromEntries(ports.map(([name], i) => [name, values[i]])) as D),
  });

/** Every ordering use case shares one dependency object, built from the same ports. */
const useCaseProvider = providerOf<OrderingDependencies>(PORTS);
const invoicingProvider = providerOf<InvoicingDependencies>(INVOICING_PORTS);

/**
 * Ordering (docs/design/domain/ordering.md, simplified for speed mode; Phase 5 package 1): the
 * customer's cart becomes an order with its seller split, paid by card on the MondaPac page (a
 * manual-capture PaymentIntent). The stock is reserved before the card is charged and committed
 * before the money is captured; the
 * payment webhook (package 2) reaches the order through `ORDERING_FACADE` only. Delivery models,
 * package 5: the delivery price of each seller order is the courier's live quote plus the Market
 * margin (from `shipping`), stored and bound to the order, and Package 4: the seller records the
 * shipment and the delivery of a paid order; a worker job tells inventory about each shipment.
 * Package 5: the commission rate (from `commission-payouts`) is frozen on each order line at
 * checkout, and a worker job writes each paid seller order into the seller ledger. Tax: the tax
 * of each line (from `tax`, ADR-0039) is frozen on it at checkout, added to the charge when the
 * price excludes it, and shown on the admin order page. Customers package 2: the customer picks
 * an address of their address book at checkout; a fixed copy, sealed under the account's key, is
 * stored on the order and shown to the customer and to each seller of the order. Storefront
 * reads: the best-selling Offers (ids only) through `ORDERING_RANKING_FACADE`. Tax step 3: an
 * admin refunds part or all of a paid seller order, with the tax reversed by `tax` and a credit
 * note, behind the Market switch `tax.refundCredit.enabled` (off), each
 * request and outcome audited; a worker job settles refunds whose Stripe answer is not final.
 * Tax step 4: the customer, the seller and an admin read the order document of a paid order,
 * built from frozen values: an order confirmation while `tax.invoice.enabled` is off.
 */
@Module({
  imports: [
    ListsModule,
    CartModule,
    CatalogModule,
    CustomersModule,
    IdentityModule,
    InventoryModule,
    SellersModule,
    ShippingModule,
    CommissionPayoutsModule,
    MarketingModule,
    PromotionsModule,
    WalletModule,
    TaxModule,
    SettingsModule,
  ],
  controllers: [
    OrdersController,
    CardFormController,
    AdminOrdersController,
    AdminRefundLimitsController,
    AdminCustomerRefundsController,
    AdminShipToRetentionController,
    AdminPaymentWindowController,
    AdminShipmentsController,
    AdminDeliveryCostsController,
    AdminDocumentsController,
    AdminRefundsController,
    // Before the shop's orders: `counter` is not an order id.
    SellerCounterOrdersController,
    SellerOrdersController,
    AdminSavedViewsController,
    SellerSavedViewsController,
  ],
  providers: [
    PersistenceModule.outboxWriterFor('ordering'),
    PersistenceModule.auditWriterFor('ordering'),
    PersistenceModule.auditTrailReaderFor('ordering'),
    changeTrailProvider(),
    registerAuditActions('ordering', ORDERING_AUDIT_ACTIONS),
    registerLists('ordering', ORDERING_LISTS),
    registerEvents('ordering', ORDERING_EVENTS),
    // SHP-02/03: the real-time carrier's booking and progress (ordering.inbox).
    registerSubscriptionsFrom(
      'ordering',
      [
        BookAcceptedCarrierDelivery,
        BookReadyCarrierDelivery,
        RecordCarrierProgress,
        CancelCarrierAfterRefund,
        RecordFallbackOverCap,
      ],
      (
        bookAccepted: BookAcceptedCarrierDelivery,
        bookReady: BookReadyCarrierDelivery,
        record: RecordCarrierProgress,
        cancel: CancelCarrierAfterRefund,
        overCap: RecordFallbackOverCap,
      ) => carrierSubscriptions(bookAccepted, bookReady, record, cancel, overCap),
    ),
    // Payout eligibility (package 6b): a delivered seller order's facts go to commission-payouts.
    registerSubscriptionsFrom('ordering', [RecordDeliveryAnchor], (record: RecordDeliveryAnchor) =>
      deliverySubscriptions(record),
    ),
    // Marketing 3.1b: the store credit of a cancelled order goes back.
    registerSubscriptionsFrom(
      'ordering',
      [SettleCancelledCredit],
      (settle: SettleCancelledCredit) => cancelledCreditSubscriptions(settle),
    ),
    // Marketing 3.1c: an order store credit pays in full is confirmed.
    registerSubscriptionsFrom('ordering', [ConfirmCreditOrder], (confirm: ConfirmCreditOrder) =>
      creditOrderSubscriptions(confirm),
    ),
    // Tax 3.1 and 3.2: a paid order gets its invoices, a refund of an invoiced sale its note.
    registerSubscriptionsFrom(
      'ordering',
      [PlanInvoices, PlanAdjustmentNotes],
      (plan: PlanInvoices, planNotes: PlanAdjustmentNotes) => invoiceSubscriptions(plan, planNotes),
    ),
    ...[
      PlanInvoices,
      IssueInvoices,
      PlanAdjustmentNotes,
      IssueAdjustmentNotes,
      ViewOrderInvoices,
      AdminViewOrderInvoices,
      SellerViewOrderInvoices,
    ].map((type) =>
      invoicingProvider(type as new (gate: UseCaseGate, deps: InvoicingDependencies) => unknown),
    ),
    registerPermissions('ordering', ORDERING_PERMISSIONS),
    registerStepUpActions('ordering', ORDERING_STEP_UP_ACTIONS),
    paymentWindowProvider(AdminViewPaymentWindow),
    paymentWindowProvider(AdminSetPaymentWindow),
    ...[AdminViewShipToRetention, AdminSetShipToRetention, PurgeSettledShipTo].map((type) =>
      shipToRetentionProvider(type as ShipToRetentionUseCaseClass<unknown>),
    ),
    SubjectRateLimits,
    ...orderingProviders,
    {
      provide: ViewCardForm,
      inject: [USE_CASE_GATE, CARD_FORM_KEYS],
      useFactory: (gate: UseCaseGate, keys: CardFormKeys) => new ViewCardForm(gate, keys),
    },
    ...[
      PayByCard,
      CheckoutSummaryOf,
      DeliveryQuotes,
      ViewOrder,
      ViewOrderDocument,
      ListOrders,
      CountOwnOrders,
      AdminViewOrder,
      DisputedOrderFactsQuery,
      DisputedOrderReceiptQuery,
      DisputedOrderBuyerQuery,
      AdminViewOrderActivity,
      AdminViewOrderDocument,
      AdminExportOrders,
      SellerExportOrders,
      ConfirmPayment,
      CancelPayment,
      SellerViewOrder,
      SellerViewOrderActivity,
      SellerViewOrderDocument,
      SellerViewOrderDocuments,
      SellerAcceptOrder,
      SellerRejectOrder,
      CustomerCancelSellerOrder,
      SellerMarkOrderReady,
      SellerMarkUnavailable,
      SellerConfirmPickup,
      RegeneratePickupCode,
      SellerDeliverOrder,
      RecordShipments,
      RecordLedger,
      RecordRefundLedger,
      OrderNoticeQuery,
      CustomerOrderStatsQuery,
      CustomerOrderAccountsQuery,
      CustomerAudienceFactsQuery,
      CustomerSellerStatsQuery,
      SellerCustomerOrdersQuery,
      OrderPaymentRefQuery,
      CompareOrderContact,
      ComparablePaymentsQuery,
      DeliveredSellerOrderFactsQuery,
      PurchaseQuery,
      DeliveredPaidGoodsQuery,
      OwnOrderStatuses,
      SellerOrderReportFactsQuery,
      RefundReportFactsQuery,
      ShipmentNoticeQuery,
      RefundNoticeQuery,
      SellerOrderCustomerNames,
      OwnOpenObligationsQuery,
      OpenObligationsOfQuery,
      AdminOpenObligationsOfQuery,
      MyDeliveredSellerOrders,
      SellerHealthCountsQuery,
      SellerOrdersPlacedIn,
      FirstPaidOrders,
      OrdersPlacedIn,
      OwnOpenOrdersBetween,
      BookAcceptedCarrierDelivery,
      BookReadyCarrierDelivery,
      RecordCarrierProgress,
      CancelCarrierAfterRefund,
      RecordFallbackOverCap,
      RecordDeliveryAnchor,
      AdminRefundOrder,
      AdminCancelOrder,
      AdminViewRefundLimits,
      AdminCustomerRefunds,
      AdminOrderAccountOf,
      FinishCreditOrders,
      ClaimUnconfirmedPayments,
      ConfirmCreditOrder,
      SettleCancelledCredit,
      SettleRefunds,
      ExpireUnansweredOrders,
      RemindUnansweredOrders,
      CancelUnreadyOrders,
      CancelUncollectedPickups,
      SettleStaleRedemptions,
    ].map((type) => useCaseProvider(type as UseCaseClass<unknown>)),
    refundLimitsProvider(AdminSetRefundLimit),
    refundLimitsProvider(AdminRemoveRefundLimit),
    pickupReissueProvider(),
    deliveryCheckProvider(),
    deliveryRebookProvider(),
    {
      provide: AdminListShipments,
      inject: [
        USE_CASE_GATE,
        UNIT_OF_WORK,
        ADMIN_SHIPMENT_LIST_READER,
        ORDER_LABELS,
        CARRIER_PROGRESS_READER,
        ORDERING_POLICY,
      ],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: UnitOfWork,
        shipments: AdminShipmentListReader,
        labels: OrderLabels,
        carrierProgress: CarrierProgressReader,
        policy: OrderingPolicy,
      ) => new AdminListShipments(gate, { unitOfWork, shipments, labels, carrierProgress, policy }),
    },
    {
      provide: AdminListDeliveryCosts,
      inject: [
        USE_CASE_GATE,
        UNIT_OF_WORK,
        ADMIN_DELIVERY_COST_LIST_READER,
        ORDER_LABELS,
        DELIVERY_COST_READER,
      ],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: UnitOfWork,
        deliveryCosts: AdminDeliveryCostListReader,
        labels: OrderLabels,
        costReader: DeliveryCostReader,
      ) => new AdminListDeliveryCosts(gate, { unitOfWork, deliveryCosts, labels, costReader }),
    },
    {
      provide: AdminExportDeliveryCosts,
      inject: [
        USE_CASE_GATE,
        UNIT_OF_WORK,
        ADMIN_DELIVERY_COST_LIST_READER,
        DELIVERY_COST_READER,
        ...EXPORT_PORTS,
      ],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: UnitOfWork,
        deliveryCosts: AdminDeliveryCostListReader,
        costReader: DeliveryCostReader,
        ...ports: ExportPorts
      ) =>
        new AdminExportDeliveryCosts(gate, {
          unitOfWork,
          deliveryCosts,
          costReader,
          ...exportDeps(ports),
        }),
    },
    {
      provide: AdminViewOrderDelivery,
      inject: [USE_CASE_GATE, UNIT_OF_WORK, ORDER_REPOSITORY, CARRIER_DETAIL_READER],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: UnitOfWork,
        orders: OrderRepository,
        carrierDetail: CarrierDetailReader,
      ) => new AdminViewOrderDelivery(gate, { unitOfWork, orders, carrierDetail }),
    },
    {
      provide: AdminListDocuments,
      inject: [USE_CASE_GATE, UNIT_OF_WORK, ADMIN_DOCUMENT_LIST_READER, ORDER_LABELS],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: UnitOfWork,
        documents: AdminDocumentListReader,
        labels: OrderLabels,
      ) => new AdminListDocuments(gate, { unitOfWork, documents, labels }),
    },
    {
      provide: AdminListRefunds,
      inject: [USE_CASE_GATE, UNIT_OF_WORK, ADMIN_REFUND_LIST_READER, ORDER_LABELS],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: UnitOfWork,
        refunds: AdminRefundListReader,
        labels: OrderLabels,
      ) => new AdminListRefunds(gate, { unitOfWork, refunds, labels }),
    },
    {
      provide: AdminExportOrderParts,
      inject: [
        USE_CASE_GATE,
        UNIT_OF_WORK,
        ADMIN_SHIPMENT_LIST_READER,
        CARRIER_PROGRESS_READER,
        ORDERING_POLICY,
        ...EXPORT_PORTS,
      ],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: UnitOfWork,
        shipments: AdminShipmentListReader,
        carrierProgress: CarrierProgressReader,
        policy: OrderingPolicy,
        ...ports: ExportPorts
      ) =>
        new AdminExportOrderParts(gate, {
          unitOfWork,
          shipments,
          carrierProgress,
          policy,
          ...exportDeps(ports),
        }),
    },
    {
      provide: AdminExportShipments,
      inject: [
        USE_CASE_GATE,
        UNIT_OF_WORK,
        ADMIN_SHIPMENT_LIST_READER,
        CARRIER_PROGRESS_READER,
        ORDERING_POLICY,
        ...EXPORT_PORTS,
      ],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: UnitOfWork,
        shipments: AdminShipmentListReader,
        carrierProgress: CarrierProgressReader,
        policy: OrderingPolicy,
        ...ports: ExportPorts
      ) =>
        new AdminExportShipments(gate, {
          unitOfWork,
          shipments,
          carrierProgress,
          policy,
          ...exportDeps(ports),
        }),
    },
    {
      provide: AdminExportRefunds,
      inject: [USE_CASE_GATE, UNIT_OF_WORK, ADMIN_REFUND_LIST_READER, ...EXPORT_PORTS],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: UnitOfWork,
        refunds: AdminRefundListReader,
        ...ports: ExportPorts
      ) => new AdminExportRefunds(gate, { unitOfWork, refunds, ...exportDeps(ports) }),
    },
    {
      provide: AdminExportDocuments,
      inject: [USE_CASE_GATE, UNIT_OF_WORK, ADMIN_DOCUMENT_LIST_READER, ...EXPORT_PORTS],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: UnitOfWork,
        documents: AdminDocumentListReader,
        ...ports: ExportPorts
      ) => new AdminExportDocuments(gate, { unitOfWork, documents, ...exportDeps(ports) }),
    },
    ...[AdminListOrderNotes, AdminAddOrderNote].map((type) => ({
      provide: type,
      inject: [
        USE_CASE_GATE,
        UNIT_OF_WORK,
        ADMIN_ORDER_NOTE_REPOSITORY,
        ADMIN_NOTE_CIPHER,
        AUDIT_WRITER,
        ID_GENERATOR,
        CLOCK,
        ORDER_LABELS,
      ],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: AdminNoteDependencies['unitOfWork'],
        notes: AdminNoteDependencies['notes'],
        cipher: AdminNoteDependencies['cipher'],
        audit: AdminNoteDependencies['audit'],
        ids: AdminNoteDependencies['ids'],
        clock: AdminNoteDependencies['clock'],
        labels: AdminNoteDependencies['labels'],
      ) => new type(gate, { unitOfWork, notes, cipher, audit, ids, clock, labels }),
    })),
    ...[SellerListOrderNotes, SellerAddOrderNote].map((type) => ({
      provide: type,
      inject: [
        USE_CASE_GATE,
        UNIT_OF_WORK,
        SELLER_ORDER_NOTE_REPOSITORY,
        SELLER_NOTE_CIPHER,
        AUDIT_WRITER,
        ID_GENERATOR,
        CLOCK,
        ORDER_LABELS,
      ],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: SellerNoteDependencies['unitOfWork'],
        notes: SellerNoteDependencies['notes'],
        cipher: SellerNoteDependencies['cipher'],
        audit: SellerNoteDependencies['audit'],
        ids: SellerNoteDependencies['ids'],
        clock: SellerNoteDependencies['clock'],
        labels: SellerNoteDependencies['labels'],
      ) => new type(gate, { unitOfWork, notes, cipher, audit, ids, clock, labels }),
    })),
    // The order lists name each row's actions from probes of the caller's keys (super list phase 1).
    ...[
      OrderRefundProbe,
      OrderNoteProbe,
      SellerOrderMarkReadyProbe,
      SellerOrderConfirmPickupProbe,
      SellerOrderMarkDeliveredProbe,
      SellerOrderMarkUnavailableProbe,
    ].map((type) => ({
      provide: type,
      inject: [USE_CASE_GATE],
      useFactory: (gate: UseCaseGate) => new type(gate),
    })),
    {
      provide: AdminListOrders,
      inject: [USE_CASE_GATE, ...PORTS.map(([, token]) => token), OrderRefundProbe, OrderNoteProbe],
      useFactory: (gate: UseCaseGate, ...values: unknown[]) => {
        const probes = values.slice(PORTS.length);
        return new AdminListOrders(
          gate,
          Object.fromEntries(
            PORTS.map(([name], index) => [name, values[index]]),
          ) as unknown as OrderingDependencies,
          { refundProbe: probes[0] as OrderRefundProbe, noteProbe: probes[1] as OrderNoteProbe },
        );
      },
    },
    {
      provide: SellerListOrders,
      inject: [
        USE_CASE_GATE,
        ...PORTS.map(([, token]) => token),
        SellerOrderMarkReadyProbe,
        SellerOrderConfirmPickupProbe,
        SellerOrderMarkDeliveredProbe,
        SellerOrderMarkUnavailableProbe,
      ],
      useFactory: (gate: UseCaseGate, ...values: unknown[]) => {
        const probes = values.slice(PORTS.length);
        return new SellerListOrders(
          gate,
          Object.fromEntries(
            PORTS.map(([name], index) => [name, values[index]]),
          ) as unknown as OrderingDependencies,
          {
            markReadyProbe: probes[0] as SellerOrderMarkReadyProbe,
            confirmPickupProbe: probes[1] as SellerOrderConfirmPickupProbe,
            markDeliveredProbe: probes[2] as SellerOrderMarkDeliveredProbe,
            markUnavailableProbe: probes[3] as SellerOrderMarkUnavailableProbe,
          },
        );
      },
    },
    {
      provide: SavedFilterShareCheck,
      inject: [USE_CASE_GATE],
      useFactory: (gate: UseCaseGate): SavedFilterShareCheck => new SavedFilterShareCheck(gate),
    },
    ...[
      AdminSavedFiltersList,
      AdminSavedFilterCreate,
      AdminSavedFilterUpdate,
      AdminSavedFilterDelete,
    ].map((type) => savedViewProvider(type as SavedViewUseCaseClass<unknown>, true)),
    ...[
      SellerSavedFiltersList,
      SellerSavedFilterCreate,
      SellerSavedFilterUpdate,
      SellerSavedFilterDelete,
    ].map((type) => savedViewProvider(type as SavedViewUseCaseClass<unknown>, false)),
    { provide: SHEET_WRITER, useFactory: (): SheetWriter => new ExceljsSheetWriter() },
    ...[AdminCustomerPayments, AdminCustomerOrderIds].map((type): FactoryProvider => ({
      provide: type,
      inject: [USE_CASE_GATE, UNIT_OF_WORK, CUSTOMER_PAYMENTS_READER],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: CustomerPaymentsDependencies['unitOfWork'],
        payments: CustomerPaymentsDependencies['payments'],
      ) => new type(gate, { unitOfWork, payments }),
    })),
    {
      provide: ViewPickupAddresses,
      inject: [USE_CASE_GATE, UNIT_OF_WORK, ORDER_REPOSITORY, PICKUP_ADDRESSES],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: PickupAddressDependencies['unitOfWork'],
        orders: PickupAddressDependencies['orders'],
        pickupAddresses: PickupAddressDependencies['pickupAddresses'],
      ) => new ViewPickupAddresses(gate, { unitOfWork, orders, pickupAddresses }),
    },
    {
      provide: AdminCustomerRefundsList,
      inject: [USE_CASE_GATE, UNIT_OF_WORK, REFUND_REPOSITORY],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: CustomerRefundsDependencies['unitOfWork'],
        refunds: CustomerRefundsDependencies['refunds'],
      ) => new AdminCustomerRefundsList(gate, { unitOfWork, refunds }),
    },
    {
      provide: AdminCustomerRefundsExport,
      inject: [
        USE_CASE_GATE,
        UNIT_OF_WORK,
        REFUND_REPOSITORY,
        AUDIT_WRITER,
        STEP_UP_CONSUMER,
        SHEET_WRITER,
        CLOCK,
      ],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: CustomerRefundsExportDependencies['unitOfWork'],
        refunds: CustomerRefundsExportDependencies['refunds'],
        audit: CustomerRefundsExportDependencies['audit'],
        stepUp: CustomerRefundsExportDependencies['stepUp'],
        sheetWriter: CustomerRefundsExportDependencies['sheetWriter'],
        clock: CustomerRefundsExportDependencies['clock'],
      ) =>
        new AdminCustomerRefundsExport(gate, {
          unitOfWork,
          refunds,
          audit,
          stepUp,
          sheetWriter,
          clock,
        }),
    },
    {
      provide: ORDERING_FACADE,
      inject: [
        ConfirmPayment,
        CancelPayment,
        OrderNoticeQuery,
        ShipmentNoticeQuery,
        SellerOrderCustomerNames,
        OwnOpenObligationsQuery,
        OpenObligationsOfQuery,
        MyDeliveredSellerOrders,
        OrderPaymentRefQuery,
        AdminOpenObligationsOfQuery,
        SellerHealthCountsQuery,
        RefundNoticeQuery,
        CustomerOrderStatsQuery,
        CustomerOrderAccountsQuery,
        AdminOrderAccountOf,
        AdminCustomerPayments,
        AdminCustomerOrderIds,
        CustomerSellerStatsQuery,
        SellerCustomerOrdersQuery,
        DeliveredSellerOrderFactsQuery,
        OwnOrderStatuses,
        WaitingOrderCounts,
        DeliveredPaidGoodsQuery,
        CapturedPaymentsQuery,
        CustomerAudienceFactsQuery,
        OwnOpenOrdersBetween,
        CompareOrderContact,
        ComparablePaymentsQuery,
        SellerOrdersPlacedIn,
        FirstPaidOrders,
        ClaimUnconfirmedPayments,
      ],
      useFactory: (
        confirm: ConfirmPayment,
        cancel: CancelPayment,
        notice: OrderNoticeQuery,
        shipment: ShipmentNoticeQuery,
        customerNames: SellerOrderCustomerNames,
        openObligations: OwnOpenObligationsQuery,
        openObligationsOfAccount: OpenObligationsOfQuery,
        delivered: MyDeliveredSellerOrders,
        paymentRef: OrderPaymentRefQuery,
        adminOpenObligations: AdminOpenObligationsOfQuery,
        healthCounts: SellerHealthCountsQuery,
        refundNotice: RefundNoticeQuery,
        customerStats: CustomerOrderStatsQuery,
        customerAccounts: CustomerOrderAccountsQuery,
        orderAccount: AdminOrderAccountOf,
        customerPayments: AdminCustomerPayments,
        customerOrderIds: AdminCustomerOrderIds,
        customerSellers: CustomerSellerStatsQuery,
        sellerCustomerOrders: SellerCustomerOrdersQuery,
        deliveredFacts: DeliveredSellerOrderFactsQuery,
        ownStatuses: OwnOrderStatuses,
        waitingCounts: WaitingOrderCounts,
        paidGoods: DeliveredPaidGoodsQuery,
        captured: CapturedPaymentsQuery,
        audienceFacts: CustomerAudienceFactsQuery,
        openBetween: OwnOpenOrdersBetween,
        contactComparison: CompareOrderContact,
        comparable: ComparablePaymentsQuery,
        placedIn: SellerOrdersPlacedIn,
        firstPaid: FirstPaidOrders,
        unconfirmed: ClaimUnconfirmedPayments,
      ) =>
        new OrderingFacadeImplementation(
          confirm,
          cancel,
          notice,
          shipment,
          customerNames,
          openObligations,
          openObligationsOfAccount,
          delivered,
          paymentRef,
          adminOpenObligations,
          healthCounts,
          refundNotice,
          customerStats,
          customerAccounts,
          orderAccount,
          customerPayments,
          customerOrderIds,
          customerSellers,
          sellerCustomerOrders,
          deliveredFacts,
          ownStatuses,
          waitingCounts,
          paidGoods,
          captured,
          audienceFacts,
          openBetween,
          contactComparison,
          comparable,
          placedIn,
          firstPaid,
          unconfirmed,
        ),
    },
    {
      provide: BestSellingOffersQuery,
      inject: [USE_CASE_GATE, UNIT_OF_WORK, SALES_RANKING_READER, CLOCK],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: BestSellingOffersDependencies['unitOfWork'],
        ranking: BestSellingOffersDependencies['ranking'],
        clock: BestSellingOffersDependencies['clock'],
      ) => new BestSellingOffersQuery(gate, { unitOfWork, ranking, clock }),
    },
    {
      provide: BoughtTogetherQuery,
      inject: [USE_CASE_GATE, UNIT_OF_WORK, OFFER_PAIR_STORE],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: BoughtTogetherDependencies['unitOfWork'],
        pairs: BoughtTogetherDependencies['pairs'],
      ) => new BoughtTogetherQuery(gate, { unitOfWork, pairs }),
    },
    {
      provide: RebuildOfferPairs,
      inject: [USE_CASE_GATE, UNIT_OF_WORK, OFFER_PAIR_STORE, CLOCK],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: RebuildOfferPairsDependencies['unitOfWork'],
        pairs: RebuildOfferPairsDependencies['pairs'],
        clock: RebuildOfferPairsDependencies['clock'],
      ) => new RebuildOfferPairs(gate, { unitOfWork, pairs, clock }),
    },
    {
      provide: ProductsBoughtTogetherQuery,
      inject: [USE_CASE_GATE, UNIT_OF_WORK, PRODUCT_PAIR_STORE],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: ProductsBoughtTogetherDependencies['unitOfWork'],
        pairs: ProductsBoughtTogetherDependencies['pairs'],
      ) => new ProductsBoughtTogetherQuery(gate, { unitOfWork, pairs }),
    },
    {
      provide: RebuildProductPairs,
      inject: [
        USE_CASE_GATE,
        UNIT_OF_WORK,
        OFFER_SALES_RANK_STORE,
        PRODUCT_PAIR_STORE,
        STAFF_TIES_READER,
        ORDER_PRODUCTS,
        CLOCK,
      ],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: RebuildProductPairsDependencies['unitOfWork'],
        orders: RebuildProductPairsDependencies['orders'],
        pairs: RebuildProductPairsDependencies['pairs'],
        staffTies: RebuildProductPairsDependencies['staffTies'],
        products: RebuildProductPairsDependencies['products'],
        clock: RebuildProductPairsDependencies['clock'],
      ) => new RebuildProductPairs(gate, { unitOfWork, orders, pairs, staffTies, products, clock }),
    },
    {
      provide: RebuildOfferSalesRanks,
      inject: [USE_CASE_GATE, UNIT_OF_WORK, OFFER_SALES_RANK_STORE, STAFF_TIES_READER, CLOCK],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: RebuildOfferSalesRanksDependencies['unitOfWork'],
        ranks: RebuildOfferSalesRanksDependencies['ranks'],
        staffTies: RebuildOfferSalesRanksDependencies['staffTies'],
        clock: RebuildOfferSalesRanksDependencies['clock'],
      ) => new RebuildOfferSalesRanks(gate, { unitOfWork, ranks, staffTies, clock }),
    },
    {
      provide: SellerPopularityQuery,
      inject: [USE_CASE_GATE, UNIT_OF_WORK, OFFER_SALES_RANK_STORE],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: SellerPopularityDependencies['unitOfWork'],
        ranks: SellerPopularityDependencies['ranks'],
      ) => new SellerPopularityQuery(gate, { unitOfWork, ranks }),
    },
    {
      provide: SalesRankedOffersQuery,
      inject: [USE_CASE_GATE, UNIT_OF_WORK, OFFER_SALES_RANK_STORE],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: SalesRankedOffersDependencies['unitOfWork'],
        ranks: SalesRankedOffersDependencies['ranks'],
      ) => new SalesRankedOffersQuery(gate, { unitOfWork, ranks }),
    },
    {
      provide: SalesRankedOffersSystemQuery,
      inject: [USE_CASE_GATE, UNIT_OF_WORK, OFFER_SALES_RANK_STORE],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: SalesRankedOffersDependencies['unitOfWork'],
        ranks: SalesRankedOffersDependencies['ranks'],
      ) => new SalesRankedOffersSystemQuery(gate, { unitOfWork, ranks }),
    },
    ...[
      CountLateDeliveries,
      CountPendingRefunds,
      CountFailedPayments,
      CountSellerLateOrders,
      CountSellerPickupsUncollected,
      CountSellerAwaitingAcceptance,
      CountAwaitingAcceptance,
      CountPickupsUncollected,
      CountDeliveryProblems,
      CountCostOverCap,
      CountOrdersInProgress,
    ].map((type) => ({
      provide: type,
      inject: [USE_CASE_GATE, UNIT_OF_WORK, WORK_QUEUE_COUNT_READER],
      useFactory: (gate: UseCaseGate, unitOfWork: UnitOfWork, counts: WorkQueueCountReader) =>
        new type(gate, { unitOfWork, counts }),
    })),
    {
      provide: CountSellerToShipToday,
      inject: [USE_CASE_GATE, UNIT_OF_WORK, WORK_QUEUE_COUNT_READER, SELLER_ZONES],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: UnitOfWork,
        counts: WorkQueueCountReader,
        zones: SellerZones,
      ) => new CountSellerToShipToday(gate, { unitOfWork, counts, zones }),
    },
    {
      provide: WaitingOrderCounts,
      inject: [USE_CASE_GATE, UNIT_OF_WORK, WAITING_ORDERS_READER, CLOCK],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: UnitOfWork,
        orders: WaitingOrdersReader,
        clock: Clock,
      ) => new WaitingOrderCounts(gate, { unitOfWork, orders, clock }),
    },
    {
      provide: SellerViewWaitingOrders,
      inject: [
        USE_CASE_GATE,
        UNIT_OF_WORK,
        WAITING_ORDERS_READER,
        ORDERING_POLICY,
        SETTINGS_FACADE,
        SELLER_ZONES,
        STORE_SCHEDULES,
        CLOCK,
      ],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: UnitOfWork,
        orders: WaitingOrdersReader,
        policy: OrderingPolicy,
        settings: SettingsFacade,
        zones: SellerZones,
        storeSchedules: StoreSchedules,
        clock: Clock,
      ) =>
        new SellerViewWaitingOrders(gate, {
          unitOfWork,
          orders,
          policy,
          settings,
          zones,
          storeSchedules,
          clock,
        }),
    },
    {
      provide: SellerViewCounterOrders,
      inject: [
        USE_CASE_GATE,
        UNIT_OF_WORK,
        WAITING_ORDERS_READER,
        ORDERING_POLICY,
        SETTINGS_FACADE,
        ORDER_LABELS,
        CLOCK,
      ],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: UnitOfWork,
        orders: WaitingOrdersReader,
        policy: OrderingPolicy,
        settings: SettingsFacade,
        labels: OrderLabels,
        clock: Clock,
      ) =>
        new SellerViewCounterOrders(gate, { unitOfWork, orders, policy, settings, labels, clock }),
    },
    {
      provide: ORDERING_WORK_QUEUE_FACADE,
      inject: [
        CountLateDeliveries,
        CountPendingRefunds,
        CountFailedPayments,
        CountSellerLateOrders,
        CountSellerToShipToday,
        CountSellerPickupsUncollected,
        CountSellerAwaitingAcceptance,
        CountAwaitingAcceptance,
        CountPickupsUncollected,
        CountDeliveryProblems,
        CountCostOverCap,
        CountOrdersInProgress,
      ],
      useFactory: (
        late: CountLateDeliveries,
        refunds: CountPendingRefunds,
        failed: CountFailedPayments,
        sellerLate: CountSellerLateOrders,
        sellerToShip: CountSellerToShipToday,
        sellerPickups: CountSellerPickupsUncollected,
        sellerAwaiting: CountSellerAwaitingAcceptance,
        awaiting: CountAwaitingAcceptance,
        pickups: CountPickupsUncollected,
        problems: CountDeliveryProblems,
        overCap: CountCostOverCap,
        inProgress: CountOrdersInProgress,
      ) =>
        new OrderingWorkQueueFacadeImplementation(
          late,
          refunds,
          failed,
          sellerLate,
          sellerToShip,
          sellerPickups,
          sellerAwaiting,
          awaiting,
          pickups,
          problems,
          overCap,
          inProgress,
        ),
    },
    // Marketing PR 6.1: what the points of a purchase read.
    ...[
      PurchaseIdsQuery,
      RefundedSellerOrderIdsQuery,
      MoneyOnItsWayBackQuery,
      PurchaseHistoryQuery,
    ].map((type) => ({
      provide: type,
      inject: [USE_CASE_GATE, UNIT_OF_WORK, PURCHASE_IDS_READER],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: PurchaseIdsDependencies['unitOfWork'],
        purchases: PurchaseIdsReader,
      ) => new type(gate, { unitOfWork, purchases }),
    })),
    {
      provide: ORDERING_PURCHASES_FACADE,
      inject: [
        PurchaseQuery,
        PurchaseIdsQuery,
        RefundedSellerOrderIdsQuery,
        MoneyOnItsWayBackQuery,
        PurchaseHistoryQuery,
      ],
      useFactory: (
        purchase: PurchaseQuery,
        ids: PurchaseIdsQuery,
        refunded: RefundedSellerOrderIdsQuery,
        returning: MoneyOnItsWayBackQuery,
        history: PurchaseHistoryQuery,
      ): OrderingPurchasesFacade => ({
        purchase: (context, request) => purchase.execute(context, request),
        purchaseHistory: (context, request) => history.execute(context, request),
        purchaseIds: (context, request) => ids.execute(context, request),
        refundedSellerOrderIds: (context, request) => refunded.execute(context, request),
        moneyOnItsWayBack: (context, request) => returning.execute(context, request),
      }),
    },
    // Net revenue PR 1.3: the captured payments whose Stripe fee payments reads.
    {
      provide: CapturedPaymentsQuery,
      inject: [USE_CASE_GATE, UNIT_OF_WORK, CAPTURED_PAYMENTS_READER],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: CapturedPaymentsDependencies['unitOfWork'],
        payments: CapturedPaymentsDependencies['payments'],
      ) => new CapturedPaymentsQuery(gate, { unitOfWork, payments }),
    },
    // Accounting 1.3: what payments compares with Stripe every night (ids and money, rule `system`).
    ...[CardPaymentsOfDayQuery, CardPaymentsQuery, CardRefundsOfDayQuery, CardRefundsQuery].map(
      (type): FactoryProvider => ({
        provide: type,
        inject: [USE_CASE_GATE, UNIT_OF_WORK, MONEY_CHECK_READER],
        useFactory: (
          gate: UseCaseGate,
          unitOfWork: MoneyCheckDependencies['unitOfWork'],
          reader: MoneyCheckDependencies['reader'],
        ) => new type(gate, { unitOfWork, reader }),
      }),
    ),
    {
      provide: ORDERING_MONEY_CHECK_FACADE,
      inject: [CardPaymentsOfDayQuery, CardPaymentsQuery, CardRefundsOfDayQuery, CardRefundsQuery],
      useFactory: (
        paymentsOfDay: CardPaymentsOfDayQuery,
        payments: CardPaymentsQuery,
        refundsOfDay: CardRefundsOfDayQuery,
        refunds: CardRefundsQuery,
      ): OrderingMoneyCheckFacade => ({
        cardPaymentsOfDay: (context, request) => paymentsOfDay.execute(context, request),
        cardPayments: (context, request) => payments.execute(context, request),
        cardRefundsOfDay: (context, request) => refundsOfDay.execute(context, request),
        cardRefunds: (context, request) => refunds.execute(context, request),
      }),
    },
    // Dashboards upgrade phase 3: what reporting reads of ordering (ids and money, rule `system`).
    ...[
      SellerOrdersChangedQuery,
      RefundsSucceededQuery,
      CheckoutsStartedQuery,
      FirstOrdersPaidBeforeQuery,
    ].map((type) => ({
      provide: type,
      inject: [USE_CASE_GATE, UNIT_OF_WORK, REPORTING_CHANGES_READER],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: ReportingChangesDependencies['unitOfWork'],
        changes: ReportingChangesDependencies['changes'],
      ) => new type(gate, { unitOfWork, changes }),
    })),
    // Accounting PRs 0.2 and 2.4: how the payouts and disputes pages name an order.
    ...[OrderLabelsQuery, OrderOfReferenceQuery, OwnOrderLabelsQuery, OwnOrderOfReferenceQuery].map(
      (type) => ({
        provide: type,
        inject: [USE_CASE_GATE, UNIT_OF_WORK, ORDER_LABELS_READER],
        useFactory: (
          gate: UseCaseGate,
          unitOfWork: OrderLabelsDependencies['unitOfWork'],
          labels: OrderLabelsDependencies['labels'],
        ) => new type(gate, { unitOfWork, labels }),
      }),
    ),
    registerAuditTargetNamer<[OrderingOrderLabelsFacade]>(
      'ordering',
      [ORDERING_ORDER_LABELS_FACADE],
      orderAuditNamer,
    ),
    {
      provide: ORDERING_ORDER_LABELS_FACADE,
      inject: [
        OrderLabelsQuery,
        OrderOfReferenceQuery,
        OwnOrderLabelsQuery,
        OwnOrderOfReferenceQuery,
      ],
      useFactory: (
        labels: OrderLabelsQuery,
        ofReference: OrderOfReferenceQuery,
        ownLabels: OwnOrderLabelsQuery,
        ownOfReference: OwnOrderOfReferenceQuery,
      ): OrderingOrderLabelsFacade => ({
        orderLabels: (context, request) => labels.execute(context, request),
        orderOfReference: (context, request) => ofReference.execute(context, request),
        ownOrderLabels: (context, request) => ownLabels.execute(context, request),
        ownOrderOfReference: (context, request) => ownOfReference.execute(context, request),
      }),
    },
    // Accounting PR 3.1: one disputed order for the dispute page and its evidence pack.
    {
      provide: ORDERING_DISPUTE_EVIDENCE_FACADE,
      inject: [DisputedOrderFactsQuery, DisputedOrderReceiptQuery, DisputedOrderBuyerQuery],
      useFactory: (
        facts: DisputedOrderFactsQuery,
        receipt: DisputedOrderReceiptQuery,
        buyer: DisputedOrderBuyerQuery,
      ): OrderingDisputeEvidenceFacade => ({
        orderFacts: (context, orderId) => facts.execute(context, { orderId }),
        receipt: (context, orderId) => receipt.execute(context, { orderId }),
        buyer: (context, orderId) => buyer.execute(context, { orderId }),
      }),
    },
    // Delivery cost report phase 3: what shipping checks a courier's invoice against.
    {
      provide: CourierDeliveryFactsQuery,
      inject: [USE_CASE_GATE, UNIT_OF_WORK, COURIER_DELIVERY_FACTS_READER],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: CourierDeliveryFactsDependencies['unitOfWork'],
        courierFacts: CourierDeliveryFactsDependencies['courierFacts'],
      ) => new CourierDeliveryFactsQuery(gate, { unitOfWork, courierFacts }),
    },
    {
      provide: ORDERING_COURIER_INVOICE_FACADE,
      inject: [CourierDeliveryFactsQuery],
      useFactory: (facts: CourierDeliveryFactsQuery) =>
        new OrderingCourierInvoiceFacadeImplementation(facts),
    },
    ...[DeliveryReportFactsQuery, SellerOrderReferencesQuery, DeliveriesOverCostCapQuery].map(
      (type) => ({
        provide: type,
        inject: [USE_CASE_GATE, UNIT_OF_WORK, DELIVERY_REPORT_READER],
        useFactory: (
          gate: UseCaseGate,
          unitOfWork: ReportingChangesDependencies['unitOfWork'],
          deliveries: DeliveryReportReader,
        ) => new type(gate, { unitOfWork, deliveries }),
      }),
    ),
    // Net revenue: what reporting reads of a paid order (ids and money, rule `system`).
    {
      provide: OrderNetRevenueFactsQuery,
      inject: [USE_CASE_GATE, UNIT_OF_WORK, NET_REVENUE_READER],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: ReportingChangesDependencies['unitOfWork'],
        netRevenue: NetRevenueReader,
      ) => new OrderNetRevenueFactsQuery(gate, { unitOfWork, netRevenue }),
    },
    // Marketing plan PR 3.9: what the buyer saved this year (the Rewards page).
    {
      provide: ViewOwnSavings,
      inject: [
        USE_CASE_GATE,
        UNIT_OF_WORK,
        OWN_SAVINGS_READER,
        WALLET_FACADE,
        ORDERING_POLICY,
        MARKET_ZONES,
        CLOCK,
      ],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: OwnSavingsDependencies['unitOfWork'],
        savings: OwnSavingsDependencies['savings'],
        wallet: OwnSavingsDependencies['wallet'],
        policy: OwnSavingsDependencies['policy'],
        zones: OwnSavingsDependencies['zones'],
        clock: OwnSavingsDependencies['clock'],
      ) => new ViewOwnSavings(gate, { unitOfWork, savings, wallet, policy, zones, clock }),
    },
    // Marketing plan PR 0.8: the goods discounts of an order, and the buyers who came back.
    ...[OrderDiscountFactsQuery, CountRepeatBuyers].map((type) => ({
      provide: type,
      inject: [USE_CASE_GATE, UNIT_OF_WORK, ORDER_DISCOUNTS_READER],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: ReportingChangesDependencies['unitOfWork'],
        discounts: OrderDiscountsReader,
      ) => new type(gate, { unitOfWork, discounts }),
    })),
    ...[DeliveryRowLabelsQuery, DeliveriesMatchingQuery].map((type) => ({
      provide: type,
      inject: [USE_CASE_GATE, UNIT_OF_WORK, DELIVERY_REPORT_READER, ORDER_LABELS],
      useFactory: (
        gate: UseCaseGate,
        unitOfWork: ReportingChangesDependencies['unitOfWork'],
        deliveries: DeliveryReportReader,
        labels: OrderLabels,
      ) => new type(gate, { unitOfWork, deliveries, labels }),
    })),
    {
      provide: ORDERING_REPORTING_FACADE,
      inject: [
        SellerOrderReportFactsQuery,
        RefundReportFactsQuery,
        SellerOrdersChangedQuery,
        RefundsSucceededQuery,
        CheckoutsStartedQuery,
        DeliveryReportFactsQuery,
        SellerOrderReferencesQuery,
        DeliveryRowLabelsQuery,
        DeliveriesMatchingQuery,
        DeliveriesOverCostCapQuery,
        OrderNetRevenueFactsQuery,
        OrderDiscountFactsQuery,
        CountRepeatBuyers,
        FirstOrdersPaidBeforeQuery,
      ],
      useFactory: (
        sellerOrderFacts: SellerOrderReportFactsQuery,
        refundFacts: RefundReportFactsQuery,
        sellerOrders: SellerOrdersChangedQuery,
        refunds: RefundsSucceededQuery,
        checkouts: CheckoutsStartedQuery,
        deliveries: DeliveryReportFactsQuery,
        references: SellerOrderReferencesQuery,
        rowLabels: DeliveryRowLabelsQuery,
        matches: DeliveriesMatchingQuery,
        overCap: DeliveriesOverCostCapQuery,
        netRevenue: OrderNetRevenueFactsQuery,
        discounts: OrderDiscountFactsQuery,
        repeatBuyers: CountRepeatBuyers,
        firstOrders: FirstOrdersPaidBeforeQuery,
      ) =>
        new OrderingReportingFacadeImplementation(
          sellerOrderFacts,
          refundFacts,
          sellerOrders,
          refunds,
          checkouts,
          deliveries,
          references,
          rowLabels,
          matches,
          overCap,
          netRevenue,
          discounts,
          repeatBuyers,
          firstOrders,
        ),
    },
    {
      provide: ORDERING_RANKING_FACADE,
      inject: [
        BestSellingOffersQuery,
        BoughtTogetherQuery,
        SalesRankedOffersQuery,
        SalesRankedOffersSystemQuery,
        ProductsBoughtTogetherQuery,
        SellerPopularityQuery,
      ],
      useFactory: (
        bestSelling: BestSellingOffersQuery,
        boughtTogether: BoughtTogetherQuery,
        salesRanked: SalesRankedOffersQuery,
        salesRankedSystem: SalesRankedOffersSystemQuery,
        productsBoughtTogether: ProductsBoughtTogetherQuery,
        sellerPopularity: SellerPopularityQuery,
      ) =>
        new OrderingRankingFacadeImplementation(
          bestSelling,
          boughtTogether,
          salesRanked,
          salesRankedSystem,
          productsBoughtTogether,
          sellerPopularity,
        ),
    },
    registerJobsFrom(
      'ordering',
      [
        RecordShipments,
        RecordLedger,
        RecordRefundLedger,
        SettleRefunds,
        RebuildOfferPairs,
        RebuildOfferSalesRanks,
        RebuildProductPairs,
        PurgeSettledShipTo,
        SettleStaleRedemptions,
        ExpireUnansweredOrders,
        RemindUnansweredOrders,
        CancelUnreadyOrders,
        CancelUncollectedPickups,
        FinishCreditOrders,
        IssueInvoices,
        IssueAdjustmentNotes,
      ],
      (
        shipments: RecordShipments,
        ledger: RecordLedger,
        refundLedger: RecordRefundLedger,
        refunds: SettleRefunds,
        pairs: RebuildOfferPairs,
        salesRanks: RebuildOfferSalesRanks,
        productPairs: RebuildProductPairs,
        purgeShipTo: PurgeSettledShipTo,
        staleRedemptions: SettleStaleRedemptions,
        expireUnanswered: ExpireUnansweredOrders,
        remindUnanswered: RemindUnansweredOrders,
        cancelUnready: CancelUnreadyOrders,
        cancelUncollected: CancelUncollectedPickups,
        finishCredit: FinishCreditOrders,
        invoices: IssueInvoices,
        notes: IssueAdjustmentNotes,
      ) => [
        recordShipmentsJob(shipments),
        recordLedgerJob(ledger),
        recordRefundLedgerJob(refundLedger),
        settleRefundsJob(refunds),
        rebuildOfferPairsJob(pairs),
        rebuildOfferSalesRanksJob(salesRanks),
        rebuildProductPairsJob(productPairs),
        purgeSettledShipToJob(purgeShipTo),
        settleStaleRedemptionsJob(staleRedemptions),
        expireUnansweredOrdersJob(expireUnanswered),
        remindUnansweredOrdersJob(remindUnanswered),
        cancelUnreadyOrdersJob(cancelUnready),
        cancelUncollectedPickupsJob(cancelUncollected),
        finishCreditOrdersJob(finishCredit),
        issueInvoicesJob(invoices),
        issueAdjustmentNotesJob(notes),
      ],
    ),
  ],
  exports: [
    ORDERING_FACADE,
    ORDERING_RANKING_FACADE,
    ORDERING_WORK_QUEUE_FACADE,
    ORDERING_COURIER_INVOICE_FACADE,
    // For payments only (test/money-check-importers.spec.ts).
    ORDERING_MONEY_CHECK_FACADE,
    ORDERING_ORDER_LABELS_FACADE,
    ORDERING_DISPUTE_EVIDENCE_FACADE,
    ORDERING_PURCHASES_FACADE,
    ORDERING_REPORTING_FACADE,
    // For `OrderingPlacedOrdersModule` only; the entry point does not export the class.
    OrdersPlacedIn,
  ],
})
export class OrderingModule {}
