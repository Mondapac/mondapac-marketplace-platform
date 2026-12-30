// Bounded-context modules of the core (ADR-0008 decision 3), each imported through its
// public entry point only.
import { IdentityModule } from './identity';
import { LanguagesModule } from './languages';
import { LegalModule } from './legal';
import { CustomersModule } from './customers';
import { CustomersAccountDeletionModule } from './customers/account-deletion.module';
import { CustomersReadModelsModule } from './customers/customers-read-models.module';
import { CustomersSectionsModule } from './customers/customers-sections.module';
import { SellersModule } from './sellers';
import { CourierInvoiceOrdersModule } from './shipping/courier-invoice-orders.module';
import { SellerDraftWorkModule } from './sellers/seller-draft-work.module';
import { SellerPayoutAccountModule } from './sellers/seller-payout-account.module';
import { SellerPurgeMarkBindingModule } from './sellers/seller-purge-mark-binding.module';
import { SellerHealthModule } from './sellers/seller-health.module';
import { SellerTaxRegistrationModule } from './sellers/seller-tax-registration.module';
import { SellerTaxTopicsModule } from './sellers/seller-tax-topics.module';
import { SellerOwnRatesModule } from './sellers/seller-own-rates.module';
import { SellerStoreStatusModule } from './sellers/seller-store-status.module';
import { LanguagesGateBindingModule } from './languages/languages-gate-binding.module';
import { SellerStoreProfileModule } from './sellers/store-profile.module';
import { CertificationModule } from './certification';
import { CatalogModule } from './catalog';
import { InventoryModule } from './inventory';
import { PricingModule } from './pricing';
import { CartModule } from './cart';
import { OrderingModule } from './ordering';
import { PaymentsModule } from './payments';
import { CommissionPayoutsModule } from './commission-payouts';
import { CommissionPayoutsDisputesModule } from './commission-payouts/disputes-binding.module';
import { OrderingPlacedOrdersModule } from './ordering/placed-orders-binding.module';
import { DisputeEvidenceModule } from './commission-payouts/dispute-evidence.module';
import { CommissionPayoutsUsualCommissionModule } from './commission-payouts/usual-commission-binding.module';
import { MarketingPaymentsModule } from './marketing/payments-binding.module';
import { MembershipsOrderEventsModule } from './memberships/memberships-order-events.module';
import { PromotionsOrderEventsModule } from './promotions/promotions-order-events.module';
import { TaxModule } from './tax';
import { ShippingModule } from './shipping';
import { ReturnsModule } from './returns';
import { NotificationsModule } from './notifications';
import { SearchModule } from './search';
import { StorefrontModule } from './storefront';
import { BlogModule } from './blog';
import { EngagementModule } from './engagement';
import { AssistantModule } from './assistant';
import { WalletModule } from './wallet';
import { ReviewsModule } from './reviews';
import { SettingsModule } from './settings';
import { SignInSwitchesBindingModule } from './settings/sign-in-switches-binding.module';
import { ListsModule } from './lists';
import { MembershipsModule } from './memberships';
import { AgentsModule } from './agents';
import { LoyaltyModule } from './loyalty';
import { LoyaltyOrderEventsModule } from './loyalty/loyalty-order-events.module';
import { LoyaltyProgramModule } from './loyalty/loyalty-program.module';
import { LoyaltyRedemptionModule } from './loyalty/loyalty-redemption.module';
import { LoyaltyInvitePointsModule } from './loyalty/loyalty-invite-points.module';
import { LoyaltyCouponRewardModule } from './loyalty/loyalty-coupon-reward.module';
import { LoyaltyCreditRewardModule } from './loyalty/loyalty-credit-reward.module';
import { LoyaltyPlanRewardModule } from './loyalty/loyalty-plan-reward.module';
import { MarketingModule } from './marketing';
import { PromotionsModule } from './promotions';
import { ReportingModule } from './reporting';
import { SecurityModule } from './security';
import { SystemRequestsModule } from './system-requests';
import { DashboardModule } from './dashboard';
import { LegalTopicsModule } from '../platform/market-config/legal-topics';

export const CORE_MODULES = [
  IdentityModule,
  CustomersModule,
  LanguagesModule,
  LegalModule,
  SellersModule,
  CertificationModule,
  CatalogModule,
  InventoryModule,
  PricingModule,
  CartModule,
  OrderingModule,
  PaymentsModule,
  CommissionPayoutsModule,
  WalletModule,
  TaxModule,
  ShippingModule,
  ReturnsModule,
  NotificationsModule,
  SearchModule,
  StorefrontModule,
  BlogModule,
  EngagementModule,
  AssistantModule,
  ReviewsModule,
  PromotionsModule,
  MarketingModule,
  SettingsModule,
  ListsModule,
  MembershipsModule,
  LoyaltyModule,
  AgentsModule,
  SecurityModule,
  SystemRequestsModule,
  DashboardModule,
  ReportingModule,
];

/**
 * Modules that only bind one core module to another and are not a bounded context of their own
 * (so they are not in {@link CORE_MODULES}, one per folder). `SellerStoreProfileModule` binds
 * certification's claim-term matching to the sellers store profile texts; sellers cannot import
 * certification without a module cycle. `CustomersAccountDeletionModule` runs the buyer's account
 * deletion flow, which asks ordering, wallet, identity and engagement (ordering imports customers).
 * `CustomersReadModelsModule` keeps the customers read models from identity's and ordering's events.
 * `CustomersSectionsModule` binds the customer page's sections to the modules that own their data.
 * `SellerHealthModule` binds the three health feeds (ordering, reviews, commission-payouts) to the
 * sellers nightly run. `SellerOwnRatesModule` binds the own commission rates of the admin's Sellers
 * list to commission-payouts. `SellerStoreStatusModule` binds the open orders a store confirms before it
 * closes for days to ordering, and what it offers for a later order to shipping.
 * `CommissionPayoutsDisputesModule` binds the dispute consumer of commission-payouts to payments
 * and ordering, which reach commission-payouts. `DisputeEvidenceModule` binds the work on a
 * dispute and its evidence pack to ordering, shipping, notifications and customers. `MarketingPaymentsModule` binds the bank account
 * comparison of the shop referral to payments (payments reaches marketing through ordering).
 * `PromotionsOrderEventsModule` subscribes promotions to ordering's events (ordering imports
 * promotions). `MembershipsOrderEventsModule` feeds the buyer club's order counting from ordering
 * the same way. `LanguagesGateBindingModule` binds catalog's and certification's fixed-list counts
 * to the languages publish gate (catalog reaches languages). `CourierInvoiceOrdersModule` binds
 * ordering's references and frozen quotes to the check of a courier's invoice in shipping (ordering
 * imports shipping). `LoyaltyOrderEventsModule` gives the points of a purchase from ordering's events
 * (ordering imports customers, which imports loyalty). `LoyaltyProgramModule` binds the club's plans, the
 * sales and the admins' names to the admin side of the points program the same way.
 * `LoyaltyCreditRewardModule` and `LoyaltyPlanRewardModule` bind the maker of a reward for points:
 * customers' wallet and memberships.
 * `SignInSwitchesBindingModule` binds the buyer sign-in provider switches kept by settings to identity
 * (settings imports identity). `SellerPurgeMarkBindingModule` binds the mark of a purged seller application to
 * identity (sellers imports identity).
 * `SellerPayoutAccountModule` tells sellers who has no payout account and when its first order was paid
 * (payments and ordering import sellers).
 * `LegalTopicsModule` gives the lawyer's topics kept by tax to every module (tax imports identity).
 */
export const BINDING_MODULES = [
  LegalTopicsModule.register(TaxModule),
  SellerStoreProfileModule,
  SellerDraftWorkModule,
  SellerPurgeMarkBindingModule,
  SellerHealthModule,
  SellerPayoutAccountModule,
  SellerTaxRegistrationModule,
  SellerTaxTopicsModule,
  SellerOwnRatesModule,
  SellerStoreStatusModule,
  CustomersAccountDeletionModule,
  CustomersReadModelsModule,
  CustomersSectionsModule,
  CommissionPayoutsDisputesModule,
  DisputeEvidenceModule,
  CommissionPayoutsUsualCommissionModule,
  OrderingPlacedOrdersModule,
  MarketingPaymentsModule,
  PromotionsOrderEventsModule,
  MembershipsOrderEventsModule,
  LanguagesGateBindingModule,
  CourierInvoiceOrdersModule,
  LoyaltyOrderEventsModule,
  LoyaltyProgramModule,
  LoyaltyRedemptionModule,
  LoyaltyCreditRewardModule,
  LoyaltyCouponRewardModule,
  LoyaltyInvitePointsModule,
  LoyaltyPlanRewardModule,
  SignInSwitchesBindingModule,
];
