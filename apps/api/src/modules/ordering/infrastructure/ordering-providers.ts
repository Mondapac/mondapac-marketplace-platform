import {
  PLATFORM_DISCOUNT_TAX_RULE,
  type PlatformDiscountTaxRule,
} from '../application/ports/platform-discount-tax-rule';
import {
  COURIER_DELIVERY_FACTS_READER,
  type CourierDeliveryFactsReader,
} from '../application/ports/courier-delivery-facts.reader';
import {
  ORDER_LABELS_READER,
  type OrderLabelsReader,
} from '../application/ports/order-labels.reader';
import { PrismaOrderLabelsReader } from './prisma-order-labels.reader';
import { PrismaCourierDeliveryFactsReader } from './prisma-courier-delivery-facts.reader';
import {
  REPORTING_CHANGES_READER,
  type ReportingChangesReader,
} from '../application/ports/reporting-changes.reader';
import {
  DELIVERY_REPORT_READER,
  type DeliveryReportReader,
} from '../application/ports/delivery-report.reader';
import { NET_REVENUE_READER, type NetRevenueReader } from '../application/ports/net-revenue.reader';
import {
  ORDER_DISCOUNTS_READER,
  type OrderDiscountsReader,
} from '../application/ports/order-discounts.reader';
import { OWN_SAVINGS_READER, type OwnSavingsReader } from '../application/ports/own-savings.reader';
import { PrismaOwnSavingsReader } from './prisma-own-savings.reader';
import { PrismaOrderDiscountsReader } from './prisma-order-discounts.reader';
import { PrismaNetRevenueReader } from './prisma-net-revenue.reader';
import { PrismaDeliveryReportReader } from './prisma-delivery-report.reader';
import {
  CAPTURED_PAYMENTS_READER,
  type CapturedPaymentsReader,
} from '../application/ports/captured-payments.reader';
import {
  PURCHASE_IDS_READER,
  type PurchaseIdsReader,
} from '../application/ports/purchase-ids.reader';
import { PrismaPurchaseIdsReader } from './prisma-purchase-ids.reader';
import { MONEY_CHECK_READER, type MoneyCheckReader } from '../application/ports/money-check.reader';
import { PrismaCapturedPaymentsReader } from './prisma-captured-payments.reader';
import { PrismaMoneyCheckReader } from './prisma-money-check.reader';
import { PrismaReportingChangesReader } from './prisma-reporting-changes.reader';
import { Logger, type FactoryProvider } from '@nestjs/common';
import { CATALOG_FACADE, type CatalogFacade } from '../../catalog';
import { CUSTOMERS_READ_FACADE, type CustomersReadFacade } from '../../customers';
import { IDENTITY_FACADE, type IdentityFacade } from '../../identity';
import { SELLERS_FACADE, type SellersFacade } from '../../sellers';
import { SHIPPING_FACADE, type ShippingFacade } from '../../shipping';
import { APP_CONFIG } from '../../../platform/config/config.module';
import type { AppConfig } from '../../../platform/config/app-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import {
  SERVICE_AREA_READER,
  type ServiceAreaReader,
} from '../../../platform/market-config/service-area-reader';
import { PrismaService } from '../../../platform/persistence/prisma.service';
import { UNIT_OF_WORK, type UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import {
  CUSTOMER_PAYMENTS_READER,
  type CustomerPaymentsReader,
} from '../application/ports/customer-payments.reader';
import { PrismaCustomerPaymentsReader } from './prisma-customer-payments.reader';
import {
  SUBJECT_KEY_SERVICE,
  type SubjectKeyService,
} from '../../../platform/subject-keys/subject-key-service';
import { SubjectRateLimits } from '../../../platform/rate-limit/subject-rate-limits';
import {
  PAYMENT_ATTEMPT_LIMITS,
  type PaymentAttemptLimits,
} from '../application/ports/payment-attempt-limits';
import { SubjectPaymentAttemptLimits } from './subject-payment-attempt-limits';
import { CHECKOUT_GATEWAY, type CheckoutGateway } from '../application/ports/checkout-gateway';
import { ORDER_LABELS, type OrderLabels } from '../application/ports/order-labels';
import {
  ORDER_TAX_CATEGORIES,
  type OrderTaxCategories,
} from '../application/ports/order-tax-categories';
import { ORDER_REPOSITORY, type OrderRepository } from '../application/ports/order.repository';
import { ORDERING_POLICY, type OrderingPolicy } from '../application/ports/ordering-policy';
import { REFUND_REPOSITORY, type RefundRepository } from '../application/ports/refund.repository';
import {
  ADMIN_SHIPMENT_LIST_READER,
  type AdminShipmentListReader,
} from '../application/ports/admin-shipment-list.reader';
import {
  ADMIN_DOCUMENT_LIST_READER,
  type AdminDocumentListReader,
} from '../application/ports/admin-document-list.reader';
import {
  ADMIN_REFUND_LIST_READER,
  type AdminRefundListReader,
} from '../application/ports/admin-refund-list.reader';
import {
  ADMIN_NOTE_CIPHER,
  ADMIN_ORDER_NOTE_REPOSITORY,
  type AdminNoteCipher,
  type AdminOrderNoteRepository,
} from '../application/ports/admin-order-notes';
import {
  SELLER_NOTE_CIPHER,
  SELLER_ORDER_NOTE_REPOSITORY,
  type SellerNoteCipher,
  type SellerOrderNoteRepository,
} from '../application/ports/seller-order-notes';
import { PrismaAdminOrderNoteRepository } from './prisma-admin-order-notes';
import { PrismaSellerOrderNoteRepository } from './prisma-seller-order-notes';
import { SubjectKeySellerNoteCipher } from './subject-key-seller-note-cipher';
import { SubjectKeyAdminNoteCipher } from './subject-key-admin-note-cipher';
import { SHIP_TO_CIPHER, type ShipToCipher } from '../application/ports/ship-to-cipher';
import {
  DELIVERY_METHOD_POLICY,
  type DeliveryMethodPolicy,
} from '../application/ports/delivery-method-policy';
import {
  PICKUP_CODE_REPOSITORY,
  type PickupCodeRepository,
} from '../application/ports/pickup-code.repository';
import { PICKUP_CODE_VAULT, type PickupCodeVault } from '../application/ports/pickup-code-vault';
import {
  ORDER_REFERENCE_SOURCE,
  type OrderReferenceSource,
} from '../application/ports/order-reference-source';
import { CryptoOrderReferenceSource } from './crypto-order-reference-source';
import { ConfigOrderingPolicy } from './config-ordering-policy';
import { FacadeAcceptanceRules } from './facade-acceptance-rules';
import { SETTINGS_FACADE, type SettingsFacade } from '../../settings';
import { FacadeOrderLabels } from './facade-order-labels';
import { FacadePlatformDiscountTaxRule } from './facade-platform-discount-tax-rule';
import {
  ADVISER_TOPICS_FACADE,
  type AdviserTopicsFacade,
} from '../../tax/contracts/adviser-topics.contract';
import {
  INVOICE_GATE,
  INVOICE_LIMITS,
  INVOICE_PARTIES_CIPHER,
  INVOICE_PEOPLE,
  INVOICE_REPOSITORY,
  type InvoiceGate,
  type InvoiceLimits,
  type InvoicePartiesCipher,
  type InvoicePeople,
  type InvoiceRepository,
} from '../application/ports/invoicing';
import { FacadeInvoiceLimits, FacadeInvoicePeople } from './facade-invoice-facts';
import type { IdGenerator } from '@mondapac/shared-kernel';
import { ID_GENERATOR } from '../../../platform/ids/ids.module';
import {
  ADJUSTMENT_NOTE_REPOSITORY,
  type AdjustmentNoteRepository,
} from '../application/ports/adjustment-notes';
import { PrismaAdjustmentNoteRepository } from './prisma-adjustment-note.repository';
import { PrismaInvoiceRepository } from './prisma-invoice.repository';
import { SubjectKeyInvoicePartiesCipher } from './subject-key-invoice-parties-cipher';
import { TopicsInvoiceGate } from './topics-invoice-gate';
import { FacadeCarrierProgressReader } from './facade-carrier-progress.reader';
import { FacadeDeliveryCostReader } from './facade-delivery-cost.reader';
import { PrismaAdminDeliveryCostListReader } from './prisma-admin-delivery-cost-list.reader';
import {
  ADMIN_DELIVERY_COST_LIST_READER,
  type AdminDeliveryCostListReader,
} from '../application/ports/admin-delivery-cost-list.reader';
import {
  DELIVERY_COST_READER,
  type DeliveryCostReader,
} from '../application/ports/delivery-cost.reader';
import { FacadeCarrierDetailReader } from './facade-carrier-detail.reader';
import {
  CARRIER_DETAIL_READER,
  type CarrierDetailReader,
} from '../application/ports/carrier-detail.reader';
import {
  CARRIER_PROGRESS_READER,
  type CarrierProgressReader,
} from '../application/ports/carrier-progress.reader';
import { FacadeOrderTaxCategories } from './facade-order-tax-categories';
import { MARKETING_ORDER_SOURCE_FACADE, type MarketingOrderSourceFacade } from '../../marketing';
import { FacadeOrderSources } from './facade-order-sources';
import { ORDER_SOURCES, type OrderSources } from '../application/ports/order-sources';
import { ORDER_GOODS, type OrderGoods } from '../application/ports/order-goods';
import { FacadeOrderGoods } from './facade-order-goods';
import { FacadeOrderProducts } from './facade-order-products';
import { ORDER_PRODUCTS, type OrderProducts } from '../application/ports/order-products';
import { ShippingDeliveryMethodPolicy } from './shipping-delivery-method-policy';
import { PrismaOrderRepository } from './prisma-order.repository';
import { PrismaPickupCodeRepository } from './prisma-pickup-code.repository';
import { SAVED_FILTER_STORE, type SavedFilterStore } from '../../lists';
import { PrismaSavedFilterRepository } from './prisma-saved-filter.repository';
import {
  SAVED_FILTER_REPOSITORY,
  type SavedFilterRepository,
} from '../application/ports/saved-filter.repository';
import { PrismaRefundRepository } from './prisma-refund.repository';
import { PrismaAdminShipmentListReader } from './prisma-admin-shipment-list.reader';
import {
  WAITING_ORDERS_READER,
  type WaitingOrdersReader,
} from '../application/ports/waiting-orders.reader';
import { PrismaWaitingOrdersReader } from './prisma-waiting-orders.reader';
import { PrismaWorkQueueCountReader } from './prisma-work-queue-count.reader';
import { FacadePickupAddresses } from './facade-pickup-addresses';
import { PICKUP_ADDRESSES, type PickupAddresses } from '../application/ports/pickup-addresses';
import { FacadeSellerZones } from './facade-seller-zones';
import { SELLER_ZONES, type SellerZones } from '../application/ports/seller-zones';
import { FacadeStoreSchedules } from './facade-store-schedules';
import { STORE_SCHEDULES, type StoreSchedules } from '../application/ports/store-schedules';
import {
  WORK_QUEUE_COUNT_READER,
  type WorkQueueCountReader,
} from '../application/ports/work-queue-count.reader';
import { PrismaAdminDocumentListReader } from './prisma-admin-document-list.reader';
import { PrismaAdminRefundListReader } from './prisma-admin-refund-list.reader';
import {
  PAYMENT_WINDOW_REPOSITORY,
  type PaymentWindowRepository,
} from '../application/ports/payment-window.repository';
import { PrismaPaymentWindowRepository } from './prisma-payment-window.repository';
import { StoredPaymentWindow } from './stored-payment-window.reader';
import {
  MARKET_ZONES,
  SHIP_TO_RETENTION_REPOSITORY,
  type MarketZones,
  type ShipToRetentionRepository,
} from '../application/ports/ship-to-retention.repository';
import {
  PrismaShipToRetentionRepository,
  RegistryMarketZones,
} from './prisma-ship-to-retention.repository';
import {
  SALES_RANKING_READER,
  type SalesRankingReader,
} from '../application/ports/sales-ranking.reader';
import { OFFER_PAIR_STORE, type OfferPairStore } from '../application/ports/offer-pairs.store';
import { PrismaOfferPairStore } from './prisma-offer-pairs.store';
import {
  PRODUCT_PAIR_STORE,
  type ProductPairStore,
} from '../application/ports/product-pairs.store';
import { PrismaProductPairStore } from './prisma-product-pairs.store';
import {
  OFFER_SALES_RANK_STORE,
  STAFF_TIES_READER,
  type OfferSalesRankStore,
  type StaffTiesReader,
} from '../application/ports/offer-sales-ranks.store';
import { PrismaOfferSalesRankStore } from './prisma-offer-sales-ranks.store';
import { IdentityStaffTiesReader } from './identity-staff-ties.reader';
import { PrismaSalesRankingReader } from './prisma-sales-ranking.reader';
import { CONNECTIONS, type Connections } from '../../../platform/connections/connections';
import { stripeKeysFrom } from '../../../platform/stripe/stripe-keys';
import { CARD_FORM_KEYS, type CardFormKeys } from '../application/ports/card-form-keys';
import { StripeCheckoutGateway } from './stripe-checkout-gateway';
import { SubjectKeyPickupCodeVault } from './subject-key-pickup-code-vault';
import { SubjectKeyShipToCipher } from './subject-key-ship-to-cipher';

/**
 * Binds the ports of ordering. Only this layer may reach `PrismaService`, subject keys and the
 * Stripe key.
 */
export const orderingProviders: readonly FactoryProvider[] = [
  {
    provide: ORDER_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): OrderRepository => new PrismaOrderRepository(prisma),
  },
  {
    provide: ADMIN_ORDER_NOTE_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): AdminOrderNoteRepository =>
      new PrismaAdminOrderNoteRepository(prisma),
  },
  {
    provide: SELLER_ORDER_NOTE_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): SellerOrderNoteRepository =>
      new PrismaSellerOrderNoteRepository(prisma),
  },
  // Dashboards upgrade phase 3: which seller orders and refunds changed, for reporting.
  {
    provide: NET_REVENUE_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): NetRevenueReader => new PrismaNetRevenueReader(prisma),
  },
  {
    provide: OWN_SAVINGS_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): OwnSavingsReader => new PrismaOwnSavingsReader(prisma),
  },
  {
    provide: ORDER_DISCOUNTS_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): OrderDiscountsReader =>
      new PrismaOrderDiscountsReader(prisma),
  },
  {
    provide: DELIVERY_REPORT_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): DeliveryReportReader =>
      new PrismaDeliveryReportReader(prisma),
  },
  {
    provide: ORDER_LABELS_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): OrderLabelsReader => new PrismaOrderLabelsReader(prisma),
  },
  {
    provide: COURIER_DELIVERY_FACTS_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): CourierDeliveryFactsReader =>
      new PrismaCourierDeliveryFactsReader(prisma),
  },
  {
    provide: CAPTURED_PAYMENTS_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): CapturedPaymentsReader =>
      new PrismaCapturedPaymentsReader(prisma),
  },
  {
    provide: MONEY_CHECK_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): MoneyCheckReader => new PrismaMoneyCheckReader(prisma),
  },
  {
    provide: PURCHASE_IDS_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): PurchaseIdsReader => new PrismaPurchaseIdsReader(prisma),
  },
  {
    provide: REPORTING_CHANGES_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): ReportingChangesReader =>
      new PrismaReportingChangesReader(prisma),
  },
  {
    provide: REFUND_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): RefundRepository => new PrismaRefundRepository(prisma),
  },
  {
    provide: ADMIN_SHIPMENT_LIST_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): AdminShipmentListReader =>
      new PrismaAdminShipmentListReader(prisma),
  },
  {
    provide: ADMIN_DELIVERY_COST_LIST_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): AdminDeliveryCostListReader =>
      new PrismaAdminDeliveryCostListReader(prisma),
  },
  {
    provide: WORK_QUEUE_COUNT_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): WorkQueueCountReader =>
      new PrismaWorkQueueCountReader(prisma),
  },
  {
    provide: WAITING_ORDERS_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): WaitingOrdersReader =>
      new PrismaWaitingOrdersReader(prisma),
  },
  {
    provide: ADMIN_DOCUMENT_LIST_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): AdminDocumentListReader =>
      new PrismaAdminDocumentListReader(prisma),
  },
  {
    provide: ADMIN_REFUND_LIST_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): AdminRefundListReader =>
      new PrismaAdminRefundListReader(prisma),
  },
  {
    provide: SHIP_TO_RETENTION_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): ShipToRetentionRepository =>
      new PrismaShipToRetentionRepository(prisma),
  },
  {
    provide: PAYMENT_WINDOW_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): PaymentWindowRepository =>
      new PrismaPaymentWindowRepository(prisma),
  },
  {
    provide: MARKET_ZONES,
    inject: [MarketRegistry],
    useFactory: (markets: MarketRegistry): MarketZones => new RegistryMarketZones(markets),
  },
  /** The seller's own zone for the seller tasks' local day (Market zone as the fallback). */
  {
    provide: SELLER_ZONES,
    inject: [SELLERS_FACADE, MARKET_ZONES],
    useFactory: (sellers: SellersFacade, zones: MarketZones): SellerZones =>
      new FacadeSellerZones(sellers, zones),
  },
  /** The stores' own opening hours at checkout (ADR-0064), behind the Market's switch. */
  {
    provide: STORE_SCHEDULES,
    inject: [SELLERS_FACADE],
    useFactory: (sellers: SellersFacade): StoreSchedules => new FacadeStoreSchedules(sellers),
  },
  /** Where the buyer collects a paid pickup part (read from sellers, never kept here). */
  {
    provide: PICKUP_ADDRESSES,
    inject: [SELLERS_FACADE, MarketRegistry],
    useFactory: (sellers: SellersFacade, markets: MarketRegistry): PickupAddresses =>
      new FacadePickupAddresses(sellers, markets),
  },
  /** The XLSX writer of the Sales list exports (the shared list-export kit). */
  {
    provide: SAVED_FILTER_REPOSITORY,
    inject: [SAVED_FILTER_STORE],
    useFactory: (store: SavedFilterStore): SavedFilterRepository =>
      new PrismaSavedFilterRepository(store),
  },
  {
    provide: PICKUP_CODE_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): PickupCodeRepository =>
      new PrismaPickupCodeRepository(prisma),
  },
  {
    provide: ORDER_REFERENCE_SOURCE,
    useFactory: (): OrderReferenceSource => new CryptoOrderReferenceSource(),
  },
  {
    provide: PICKUP_CODE_VAULT,
    inject: [SUBJECT_KEY_SERVICE],
    useFactory: (keys: SubjectKeyService): PickupCodeVault => new SubjectKeyPickupCodeVault(keys),
  },
  {
    provide: ADMIN_NOTE_CIPHER,
    inject: [SUBJECT_KEY_SERVICE],
    useFactory: (keys: SubjectKeyService): AdminNoteCipher => new SubjectKeyAdminNoteCipher(keys),
  },
  {
    provide: SELLER_NOTE_CIPHER,
    inject: [SUBJECT_KEY_SERVICE],
    useFactory: (keys: SubjectKeyService): SellerNoteCipher => new SubjectKeySellerNoteCipher(keys),
  },
  {
    provide: SHIP_TO_CIPHER,
    inject: [SUBJECT_KEY_SERVICE],
    useFactory: (keys: SubjectKeyService): ShipToCipher => new SubjectKeyShipToCipher(keys),
  },
  {
    provide: SALES_RANKING_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): SalesRankingReader => new PrismaSalesRankingReader(prisma),
  },
  {
    provide: OFFER_PAIR_STORE,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): OfferPairStore => new PrismaOfferPairStore(prisma),
  },
  {
    provide: PRODUCT_PAIR_STORE,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): ProductPairStore => new PrismaProductPairStore(prisma),
  },
  {
    provide: OFFER_SALES_RANK_STORE,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): OfferSalesRankStore =>
      new PrismaOfferSalesRankStore(prisma),
  },
  {
    provide: STAFF_TIES_READER,
    inject: [IDENTITY_FACADE],
    useFactory: (identity: IdentityFacade): StaffTiesReader =>
      new IdentityStaffTiesReader(identity),
  },
  {
    provide: CHECKOUT_GATEWAY,
    inject: [CONNECTIONS, APP_CONFIG],
    useFactory: (connections: Connections, config: AppConfig): CheckoutGateway => {
      // A key without the card-only configuration starts no card payment (the gateway fails
      // closed); said once at boot so the cause is not a silent "unavailable" at checkout. A set
      // saved in the panel always has both.
      if (config.stripeSecretKey !== null && config.stripePaymentMethodConfiguration === null) {
        new Logger('OrderingProviders').warn(
          'STRIPE_SECRET_KEY is set without STRIPE_PAYMENT_METHOD_CONFIGURATION: checkout answers unavailable',
        );
      }
      const keys = stripeKeysFrom(connections, config);
      return new StripeCheckoutGateway(keys.secretKey, keys.paymentMethodConfiguration);
    },
  },
  {
    provide: CARD_FORM_KEYS,
    inject: [CONNECTIONS, APP_CONFIG],
    useFactory: (connections: Connections, config: AppConfig): CardFormKeys => ({
      now: stripeKeysFrom(connections, config).browserKeys,
    }),
  },
  {
    provide: PAYMENT_ATTEMPT_LIMITS,
    inject: [SubjectRateLimits],
    useFactory: (counters: SubjectRateLimits): PaymentAttemptLimits =>
      new SubjectPaymentAttemptLimits(counters),
  },
  {
    provide: ORDERING_POLICY,
    inject: [
      MarketRegistry,
      SERVICE_AREA_READER,
      SETTINGS_FACADE,
      UNIT_OF_WORK,
      PAYMENT_WINDOW_REPOSITORY,
    ],
    useFactory: (
      markets: MarketRegistry,
      areas: ServiceAreaReader,
      settings: SettingsFacade,
      unitOfWork: UnitOfWork,
      windows: PaymentWindowRepository,
    ): OrderingPolicy =>
      new ConfigOrderingPolicy(
        markets,
        areas,
        new FacadeAcceptanceRules(settings),
        {
          read: async (context) =>
            (await settings.storeHoursLimits(context))?.pickupDaysAheadMax ?? null,
        },
        new StoredPaymentWindow(unitOfWork, windows),
      ),
  },
  {
    provide: DELIVERY_METHOD_POLICY,
    inject: [SHIPPING_FACADE],
    useFactory: (shipping: ShippingFacade): DeliveryMethodPolicy =>
      new ShippingDeliveryMethodPolicy(shipping),
  },
  {
    provide: PLATFORM_DISCOUNT_TAX_RULE,
    inject: [SETTINGS_FACADE],
    useFactory: (settings: SettingsFacade): PlatformDiscountTaxRule =>
      new FacadePlatformDiscountTaxRule(settings),
  },
  // Tax 3.1: the invoices of paid orders.
  {
    provide: INVOICE_REPOSITORY,
    inject: [PrismaService, ID_GENERATOR],
    useFactory: (prisma: PrismaService, ids: IdGenerator): InvoiceRepository =>
      new PrismaInvoiceRepository(prisma, ids),
  },
  // Tax 3.2: the notes of refunds of invoiced sales.
  {
    provide: ADJUSTMENT_NOTE_REPOSITORY,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): AdjustmentNoteRepository =>
      new PrismaAdjustmentNoteRepository(prisma),
  },
  {
    provide: INVOICE_GATE,
    inject: [ORDERING_POLICY, ADVISER_TOPICS_FACADE],
    useFactory: (policy: OrderingPolicy, tax: AdviserTopicsFacade): InvoiceGate =>
      new TopicsInvoiceGate(policy, tax),
  },
  {
    provide: INVOICE_LIMITS,
    inject: [SETTINGS_FACADE],
    useFactory: (settings: SettingsFacade): InvoiceLimits => new FacadeInvoiceLimits(settings),
  },
  {
    provide: INVOICE_PEOPLE,
    inject: [SELLERS_FACADE, IDENTITY_FACADE],
    useFactory: (sellers: SellersFacade, identity: IdentityFacade): InvoicePeople =>
      new FacadeInvoicePeople(sellers, identity),
  },
  {
    provide: INVOICE_PARTIES_CIPHER,
    inject: [SUBJECT_KEY_SERVICE],
    useFactory: (keys: SubjectKeyService): InvoicePartiesCipher =>
      new SubjectKeyInvoicePartiesCipher(keys),
  },
  {
    provide: ORDER_TAX_CATEGORIES,
    inject: [CATALOG_FACADE],
    useFactory: (catalog: CatalogFacade): OrderTaxCategories =>
      new FacadeOrderTaxCategories(catalog),
  },
  {
    provide: ORDER_PRODUCTS,
    inject: [CATALOG_FACADE],
    useFactory: (catalog: CatalogFacade): OrderProducts => new FacadeOrderProducts(catalog),
  },
  {
    provide: ORDER_GOODS,
    inject: [CATALOG_FACADE],
    useFactory: (catalog: CatalogFacade): OrderGoods => new FacadeOrderGoods(catalog),
  },
  {
    provide: ORDER_SOURCES,
    inject: [MARKETING_ORDER_SOURCE_FACADE],
    useFactory: (marketing: MarketingOrderSourceFacade): OrderSources =>
      new FacadeOrderSources(marketing),
  },
  {
    provide: ORDER_LABELS,
    inject: [
      CATALOG_FACADE,
      SELLERS_FACADE,
      IDENTITY_FACADE,
      MarketRegistry,
      CUSTOMERS_READ_FACADE,
    ],
    useFactory: (
      catalog: CatalogFacade,
      sellers: SellersFacade,
      identity: IdentityFacade,
      markets: MarketRegistry,
      customers: CustomersReadFacade,
    ): OrderLabels => new FacadeOrderLabels(catalog, sellers, identity, markets, customers),
  },
  {
    provide: CARRIER_PROGRESS_READER,
    inject: [SHIPPING_FACADE],
    useFactory: (shipping: ShippingFacade): CarrierProgressReader =>
      new FacadeCarrierProgressReader(shipping),
  },
  {
    provide: DELIVERY_COST_READER,
    inject: [SHIPPING_FACADE],
    useFactory: (shipping: ShippingFacade): DeliveryCostReader =>
      new FacadeDeliveryCostReader(shipping),
  },
  {
    provide: CARRIER_DETAIL_READER,
    inject: [SHIPPING_FACADE],
    useFactory: (shipping: ShippingFacade): CarrierDetailReader =>
      new FacadeCarrierDetailReader(shipping),
  },
  {
    provide: CUSTOMER_PAYMENTS_READER,
    inject: [PrismaService],
    useFactory: (prisma: PrismaService): CustomerPaymentsReader =>
      new PrismaCustomerPaymentsReader(prisma),
  },
];
