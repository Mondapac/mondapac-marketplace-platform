import type { PayoutAnchors } from './ports/payout-anchors';
import type { SellerCashbackLedger } from './ports/seller-cashback-ledger';
import type { Clock, IdGenerator } from '@mondapac/shared-kernel';
import type { AuditTrailReader } from '../../../platform/audit/audit-trail-reader';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import type { ChangeActorSource } from '../../../platform/audit/change-trail';
import type { StepUpProofConsumer } from '../../../platform/authz';
import type { OutboxWriter } from '../../../platform/events/outbox-writer';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import type { AccountSources } from '../../customers';
import type { BatchCodeCrypto } from './ports/batch-code-crypto';
import type { ApologyOrders } from './ports/apology-orders';
import type { ApologyRepository } from './ports/apology.repository';
import type { GiftCouponRepository } from './ports/gift-coupon.repository';
import type { PromotionApprovalRepository } from './ports/promotion-approval.repository';
import type { CouponListReader } from './ports/coupon-list.reader';
import type { CouponRepository } from './ports/coupon.repository';
import type { CreditRepository, ReferralRepository } from './ports/credit.repository';
import type { ReferralListReader } from './ports/referral-list.reader';
import type { InvitePoints } from './ports/invite-points';
import type { ReferralPointsRepository } from './ports/referral-points.repository';
import type { ReferralTermsRepository } from './ports/referral-terms.repository';
import type {
  CustomerGroupMembership,
  ExclusiveCustomers,
  CustomerOrderHistory,
  StoreFollows,
} from './ports/customer-facts';
import type { CodeTryCounters } from '../contracts/code-tries';
import type { SavedCodeRepository } from './ports/saved-code.repository';
import type { CustomerAccounts } from './ports/customer-accounts';
import type { SettledAdmins } from './ports/settled-admins';
import type { GoodsGroups } from './ports/goods-groups';
import type { NameClaimCheck } from './ports/name-claim-check';
import type { DeliveredOrderFacts } from './ports/order-facts';
import type { ReferralSignals } from './ports/referral-signals';
import type { WalletCredit } from './ports/wallet-credit';
import type { BatchCodeRepository } from './ports/batch-code.repository';
import type { FlashSales } from './ports/flash-sales';
import type { MarketSettingRepository } from './ports/market-setting.repository';
import type { OptInRepository } from './ports/opt-in.repository';
import type { PriceHistory } from './ports/price-history';
import type { WasPriceRules } from './ports/was-price-rules';
import type { PromotionRepository } from './ports/promotion.repository';
import type { RedemptionRepository } from './ports/redemption.repository';
import type { PromotionsPolicy } from './ports/promotions-policy';
import type { ReviewQueueRepository } from './ports/review-queue.repository';
import type { SellerActivity } from './ports/seller-activity';
import type { SellerCatalogue } from './ports/seller-catalogue';
import type { ProductNames } from './ports/product-names';
import type { SellerNames } from './ports/seller-names';
import type { SheetWriter } from '../../../platform/list-export';
import type { PermissionProbe } from '../../../platform/list-query';
import type { GeneralCommission } from './ports/general-commission';
import type { SellerCommission } from './ports/seller-commission';
import type {
  FirstOrderSettingsRepository,
  FreeShippingModeRepository,
  ShippingThresholdRepository,
} from './ports/settings.repository';

/** What every promotions use case may need; one object built from the same ports. */
export interface PromotionsDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly promotions: PromotionRepository;
  readonly optIns: OptInRepository;
  readonly reviews: ReviewQueueRepository;
  readonly settings: MarketSettingRepository;
  readonly firstOrder: FirstOrderSettingsRepository;
  readonly thresholds: ShippingThresholdRepository;
  /** The free-delivery mode and the per-seller thresholds (per-seller mode). */
  readonly freeShipping: FreeShippingModeRepository;
  readonly policy: PromotionsPolicy;
  readonly batchCodes: BatchCodeRepository;
  readonly codeCrypto: BatchCodeCrypto;
  /** Personal coupons (marketing plan PR 1.2) and whose they may be. */
  readonly coupons: CouponRepository;
  readonly customerAccounts: CustomerAccounts;
  /** Who counts as the two admins of a coupon above a limit. */
  readonly settledAdmins: SettledAdmins;
  /** The codes customers added to their accounts, and the limit on trying codes. */
  readonly savedCodes: SavedCodeRepository;
  readonly codeTries: CodeTryCounters;
  /** Apology coupons (marketing plan PR 1.4) and the orders they are for. */
  readonly apologies: ApologyRepository;
  readonly apologyOrders: ApologyOrders;
  /** The gift coupons of the admins, with their limits. */
  readonly gifts: GiftCouponRepository;
  /** The platform's promotions that wait for a second admin. */
  readonly promotionApprovals: PromotionApprovalRepository;
  readonly flashSales: FlashSales;
  /** What orders took from the promotions, with the usage counters and the codes (package T2). */
  readonly redemptions: RedemptionRepository;
  readonly sellerActivity: SellerActivity;
  readonly priceHistory: PriceHistory;
  readonly wasPriceRules: WasPriceRules;
  /** Seller campaigns (package PB2): the commission rate and the seller's catalogue. */
  readonly sellerCommission: SellerCommission;
  readonly generalCommission: GeneralCommission;
  readonly sellerCatalogue: SellerCatalogue;
  /** Which goods a category, a brand or a collection stands for (marketing plan PR 2.1). */
  readonly goodsGroups: GoodsGroups;
  /** Whether a name that buyers read holds a certification term. */
  readonly nameClaims: NameClaimCheck;
  /** The published names of products: those a promotion under review covers, and a buyer's gift. */
  readonly productNames: ProductNames;
  // Phase 3.
  /** When a customer last ordered (customer-group segment; "new customer" of a referral). */
  readonly orderHistory: CustomerOrderHistory;
  readonly storeFollows: StoreFollows;
  /** Whether a customer is in a manual customer group (customer-group segment MANUAL_GROUP). */
  readonly groupMembership: CustomerGroupMembership;
  /** Whose exclusive customer the customer is (customer-group segment SELLER_EXCLUSIVE). */
  readonly exclusiveCustomers: ExclusiveCustomers;
  readonly orderFacts: DeliveredOrderFacts;
  /** The seller ledger, for a seller's cashback (customers phase 4c). */
  readonly sellerCashbackLedger: SellerCashbackLedger;
  /** When a delivered seller order's payout is released: a real cashback waits for it. */
  readonly payoutAnchors: PayoutAnchors;
  /** The one source of a buyer account, owned by marketing (ADR-0065). */
  readonly accountSources: AccountSources;
  readonly referralSignals: ReferralSignals;
  readonly walletCredit: WalletCredit;
  readonly credits: CreditRepository;
  readonly referrals: ReferralRepository;
  /** The published versions of the buyer referral reward (marketing plan PR 3.3). */
  readonly referralTerms: ReferralTermsRepository;
  /** The points rewarded referrals were promised, and what loyalty says of points (PR 6.7). */
  readonly referralPoints: ReferralPointsRepository;
  readonly invitePoints: InvitePoints;
  /** Spends an admin's fresh two-step proof inside the use case's own unit. */
  readonly stepUp: StepUpProofConsumer;
  readonly audit: AuditWriter;
  /** This module's outbox: the changes of its wallet credits (Net revenue PR 1.2). */
  readonly outbox: OutboxWriter;
  /** The promotions' own audit rows, for the activity of a promotion (reads only). */
  readonly auditTrail: AuditTrailReader;
  /** Names the accounts of those rows (identity's view of who may be named). */
  readonly actors: ChangeActorSource;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}

/** What the admin super list needs beside the shared ports. */
export interface PromotionListDependencies extends PromotionsDependencies {
  /** The store names of the sellers that own a promotion. */
  readonly sellerNames: SellerNames;
  /** Whether the caller holds `promotions.promotion.manage`: without it no money and no queue. */
  readonly manageProbe: PermissionProbe;
  readonly sheetWriter: SheetWriter;
}

/** What the admin list of referrals needs beside the shared ports. */
export interface ReferralListDependencies extends PromotionsDependencies {
  readonly referralList: ReferralListReader;
  /** Whether the caller may see customers: without it a referral does not say whose it is. */
  readonly customerDataProbe: PermissionProbe;
  readonly sheetWriter: SheetWriter;
}

/** What the admin list of coupons needs beside the shared ports. */
export interface CouponListDependencies extends PromotionsDependencies {
  readonly couponList: CouponListReader;
  /** Whether the caller holds `promotions.promotion.manage`: without it no cost. */
  readonly manageProbe: PermissionProbe;
  /** Whether the caller may see customers: without it a coupon does not say whose it is. */
  readonly customerDataProbe: PermissionProbe;
  readonly sheetWriter: SheetWriter;
}
