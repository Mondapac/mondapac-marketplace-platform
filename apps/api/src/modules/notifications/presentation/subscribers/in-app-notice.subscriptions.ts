import {
  subscription,
  type RegisteredSubscription,
} from '../../../../platform/events/event-subscriptions';
import {
  BrandProposalDecided,
  BrandProposalReopened,
  FoodFactsConfirmationDue,
  OfferChangesRequested,
  OfferPublished,
  OfferTagRemoved,
  OfferTagRestored,
  OfferTagSuspended,
  PlatformImportFinished,
  ProductImageTakenDown,
  SellerImportFinished,
  ProductRevisionChangesRequested,
  ProductRevisionChangesRequestedV2,
  ProductRevisionPublished,
  ProductRevisionSubmitted,
} from '../../../catalog';
import {
  IssuerRequestAnswered,
  SellerCertificationApproved,
  SellerCertificationChangesRequested,
  SellerCertificationDeclined,
  SellerCertificationExpired,
  SellerCertificationExpiryWarningDue,
  SellerCertificationRevoked,
  SellerCertificationSubmitted,
} from '../../../certification';
import {
  EmailCodeCapAlerted,
  SellerAccessApproved,
  SellerAccessReinstated,
} from '../../../identity';
import { LowStockReached } from '../../../inventory';
import {
  AutomaticCancelsHeld,
  OrderCreditStuck,
  OrderPaid,
  OrderPaymentStuck,
  SellerRefundLimitReached,
} from '../../../ordering';
import { AssistantSpendCapReached } from '../../../assistant/contracts/admin-notice.contract';
import { LanguageTurnedOff } from '../../../languages';
import { StorefrontPageScheduleAlertEvent, StorefrontSliderAlertEvent } from '../../../storefront';
import { CampaignBudgetAlerted } from '../../../marketing';
import { WalletBooksMismatched, WalletLimitChanged } from '../../../wallet';
import { AiInHouseRolledBack, ConnectionChangedEvent, LawRuleRiskDecided } from '../../../settings';
import { PriceHoldDecided, PriceHoldOpened } from '../../../pricing';
import { DeliveryChargedOverCap, DeliveryFallbackOverCap } from '../../../shipping';
import { BusinessFileSubmitted, SellerActivityChangeRequestDecided } from '../../../sellers';
import {
  ADMIN_DELIVERY_FALLBACK_OVER_CAP,
  ADMIN_SELLER_REFUND_LIMIT_REACHED,
  ADMIN_ASSISTANT_SPEND_CAP_REACHED,
  ADMIN_AI_IN_HOUSE_ROLLED_BACK,
  ADMIN_CONNECTION_CHANGED,
  ADMIN_LANGUAGE_TURNED_OFF,
  ADMIN_LAW_RULE_RISK,
  ADMIN_PAGE_SCHEDULE_ALERT,
  ADMIN_CAMPAIGN_BUDGET_ALERT,
  ADMIN_ORDER_CREDIT_STUCK,
  ADMIN_WALLET_BOOKS_MISMATCH,
  ADMIN_WALLET_LIMIT_CHANGED,
  ADMIN_EMAIL_CODE_CAP,
  ADMIN_CANCELS_HELD,
  ADMIN_SLIDER_ALERT,
  ADMIN_PLATFORM_IMPORT_FINISHED,
  ADMIN_PRICE_HOLD_OPENED,
  ADMIN_PRODUCT_REVISION_SUBMITTED,
  ADMIN_SELLER_CERTIFICATE_SUBMITTED,
  ADMIN_SELLER_FILE_SUBMITTED,
  SELLER_ACCESS_CHANGED,
  SELLER_ACTIVITY_REQUEST_DECIDED,
  SELLER_BRAND_PROPOSAL_DECIDED,
  SELLER_BRAND_PROPOSAL_REOPENED,
  SELLER_CERTIFICATE_DECIDED,
  SELLER_CERTIFICATE_ENDED,
  SELLER_CERTIFICATE_EXPIRING,
  SELLER_FOOD_FACTS_CONFIRMATION_DUE,
  SELLER_IMAGE_TAKEN_DOWN,
  SELLER_ISSUER_REQUEST_ANSWERED,
  SELLER_LOW_STOCK,
  SELLER_OFFER_CHANGES_REQUESTED,
  SELLER_OFFER_PUBLISHED,
  SELLER_OFFER_TAG_CHANGED,
  SELLER_PRICE_HOLD_DECIDED,
  SELLER_PRODUCT_CHANGES_REQUESTED,
  SELLER_IMPORT_FINISHED,
  SELLER_PRODUCT_PUBLISHED,
} from '../../domain/in-app-notice';
import type {
  AdminReviewItem,
  RecordAdminReviewNotice,
} from '../../application/use-cases/record-admin-review-notice.use-case';
import type {
  RecordSellerNotice,
  SellerNoticeItem,
} from '../../application/use-cases/record-seller-notice.use-case';
import type { RecordSellerOrderNotices } from '../../application/use-cases/record-seller-order-notices.use-case';
import {
  deliveredWithoutInbox,
  type EventDelivery,
} from '../../../../platform/events/event-delivery';
import type { CallContext } from '@mondapac/shared-kernel';

/** The subscriber name: also the `handler` of `notifications.inbox`. */
export const SELLER_ORDER_NOTICE_SUBSCRIBER = 'notifications.seller-order-notice';

/** The admin review notice subscribers (package 3), one per queue; each is an inbox handler. */
export const ADMIN_CERTIFICATE_NOTICE_SUBSCRIBER = 'notifications.admin-certificate-notice';
export const ADMIN_PRODUCT_REVISION_NOTICE_SUBSCRIBER =
  'notifications.admin-product-revision-notice';
export const ADMIN_SELLER_FILE_NOTICE_SUBSCRIBER = 'notifications.admin-seller-file-notice';
export const ADMIN_PRICE_HOLD_NOTICE_SUBSCRIBER = 'notifications.admin-price-hold-notice';
export const ADMIN_DELIVERY_FALLBACK_NOTICE_SUBSCRIBER =
  'notifications.admin-delivery-fallback-notice';
export const ADMIN_DELIVERY_CHARGED_NOTICE_SUBSCRIBER =
  'notifications.admin-delivery-charged-over-cap';
export const ADMIN_PLATFORM_IMPORT_NOTICE_SUBSCRIBER = 'notifications.admin-platform-import-notice';
export const ADMIN_SELLER_REFUND_LIMIT_NOTICE_SUBSCRIBER =
  'notifications.admin-seller-refund-limit-notice';
export const ADMIN_ASSISTANT_SPEND_CAP_NOTICE_SUBSCRIBER =
  'notifications.admin-assistant-spend-cap-notice';
export const ADMIN_AI_IN_HOUSE_ROLLBACK_NOTICE_SUBSCRIBER =
  'notifications.admin-ai-in-house-rollback-notice';
export const ADMIN_CONNECTION_CHANGED_NOTICE_SUBSCRIBER =
  'notifications.admin-connection-changed-notice';
export const ADMIN_LANGUAGE_TURNED_OFF_NOTICE_SUBSCRIBER =
  'notifications.admin-language-turned-off-notice';
export const ADMIN_LAW_RULE_RISK_NOTICE_SUBSCRIBER = 'notifications.admin-law-rule-risk-notice';
export const ADMIN_PAGE_SCHEDULE_NOTICE_SUBSCRIBER = 'notifications.admin-page-schedule-notice';
export const ADMIN_SLIDER_ALERT_NOTICE_SUBSCRIBER = 'notifications.admin-slider-alert-notice';
export const ADMIN_CAMPAIGN_BUDGET_NOTICE_SUBSCRIBER = 'notifications.admin-campaign-budget-notice';
export const ADMIN_WALLET_BOOKS_NOTICE_SUBSCRIBER = 'notifications.admin-wallet-books-notice';
export const ADMIN_WALLET_LIMIT_NOTICE_SUBSCRIBER = 'notifications.admin-wallet-limit-notice';
export const ADMIN_EMAIL_CODE_CAP_NOTICE_SUBSCRIBER = 'notifications.admin-email-code-cap-notice';
export const ADMIN_CANCELS_HELD_NOTICE_SUBSCRIBER = 'notifications.admin-cancels-held-notice';
export const ADMIN_ORDER_CREDIT_NOTICE_SUBSCRIBER = 'notifications.admin-order-credit-notice';
export const ADMIN_ORDER_PAYMENT_NOTICE_SUBSCRIBER = 'notifications.admin-order-payment-notice';

/** The seller notice subscribers (package 4), one per event; each is an inbox handler. */
export const SELLER_NOTICE_SUBSCRIBERS = {
  lowStock: 'notifications.seller-low-stock-notice',
  certificateApproved: 'notifications.seller-certificate-approved-notice',
  certificateChangesRequested: 'notifications.seller-certificate-changes-notice',
  certificateDeclined: 'notifications.seller-certificate-declined-notice',
  certificateExpiring: 'notifications.seller-certificate-expiring-notice',
  certificateExpired: 'notifications.seller-certificate-expired-notice',
  certificateRevoked: 'notifications.seller-certificate-revoked-notice',
  issuerRequestAnswered: 'notifications.seller-issuer-request-notice',
  offerPublished: 'notifications.seller-offer-published-notice',
  offerChangesRequested: 'notifications.seller-offer-changes-notice',
  productPublished: 'notifications.seller-product-published-notice',
  productChangesRequested: 'notifications.seller-product-changes-notice',
  productChangesRequestedV2: 'notifications.seller-product-changes-v2-notice',
  tagSuspended: 'notifications.seller-tag-suspended-notice',
  tagRemoved: 'notifications.seller-tag-removed-notice',
  tagRestored: 'notifications.seller-tag-restored-notice',
  imageTakenDown: 'notifications.seller-image-notice',
  brandProposalDecided: 'notifications.seller-brand-proposal-notice',
  brandProposalReopened: 'notifications.seller-brand-proposal-reopened-notice',
  priceHoldDecided: 'notifications.seller-price-hold-notice',
  accessApproved: 'notifications.seller-access-approved-notice',
  accessReinstated: 'notifications.seller-access-reinstated-notice',
  importFinished: 'notifications.seller-import-finished-notice',
  activityRequestDecided: 'notifications.seller-activity-request-notice',
  foodFactsConfirmationDue: 'notifications.seller-food-facts-confirmation-notice',
} as const;

/**
 * Notifications' in-app subscriptions. `ordering.order-paid.v1` becomes one "New order" notice
 * per seller order; each review queue's "submitted" or "opened" event becomes one admin notice
 * (package 3); the seller's stock, certificate, catalog, price and access events become one
 * notice for that seller (package 4). A refusal throws, so the delivery is retried and, after its
 * last attempt, dead-lettered with an alert.
 */
export function inAppNoticeSubscriptions(
  sellerOrders: RecordSellerOrderNotices,
  adminReviews: RecordAdminReviewNotice,
  sellerNotices: RecordSellerNotice,
): RegisteredSubscription[] {
  const review =
    (name: string) =>
    async (item: AdminReviewItem, delivery: EventDelivery, context: CallContext) => {
      const result = await adminReviews.execute(context, { delivery, item });
      if (!result.ok) throw new Error(`${name} refused: ${result.error.code}`);
    };
  const certificate = review(ADMIN_CERTIFICATE_NOTICE_SUBSCRIBER);
  const revision = review(ADMIN_PRODUCT_REVISION_NOTICE_SUBSCRIBER);
  const sellerFile = review(ADMIN_SELLER_FILE_NOTICE_SUBSCRIBER);
  const priceHold = review(ADMIN_PRICE_HOLD_NOTICE_SUBSCRIBER);
  const deliveryFallback = review(ADMIN_DELIVERY_FALLBACK_NOTICE_SUBSCRIBER);
  const deliveryCharged = review(ADMIN_DELIVERY_CHARGED_NOTICE_SUBSCRIBER);
  const platformImport = review(ADMIN_PLATFORM_IMPORT_NOTICE_SUBSCRIBER);
  const refundLimit = review(ADMIN_SELLER_REFUND_LIMIT_NOTICE_SUBSCRIBER);
  const spendCap = review(ADMIN_ASSISTANT_SPEND_CAP_NOTICE_SUBSCRIBER);
  const inHouseRollback = review(ADMIN_AI_IN_HOUSE_ROLLBACK_NOTICE_SUBSCRIBER);
  const connectionChanged = review(ADMIN_CONNECTION_CHANGED_NOTICE_SUBSCRIBER);
  const languageTurnedOff = review(ADMIN_LANGUAGE_TURNED_OFF_NOTICE_SUBSCRIBER);
  const lawRuleRisk = review(ADMIN_LAW_RULE_RISK_NOTICE_SUBSCRIBER);
  const pageSchedule = review(ADMIN_PAGE_SCHEDULE_NOTICE_SUBSCRIBER);
  const sliderAlert = review(ADMIN_SLIDER_ALERT_NOTICE_SUBSCRIBER);
  const campaignBudget = review(ADMIN_CAMPAIGN_BUDGET_NOTICE_SUBSCRIBER);
  const walletBooks = review(ADMIN_WALLET_BOOKS_NOTICE_SUBSCRIBER);
  const walletLimit = review(ADMIN_WALLET_LIMIT_NOTICE_SUBSCRIBER);
  const emailCodeCap = review(ADMIN_EMAIL_CODE_CAP_NOTICE_SUBSCRIBER);
  const cancelsHeld = review(ADMIN_CANCELS_HELD_NOTICE_SUBSCRIBER);
  const orderCredit = review(ADMIN_ORDER_CREDIT_NOTICE_SUBSCRIBER);
  const orderPayment = review(ADMIN_ORDER_PAYMENT_NOTICE_SUBSCRIBER);
  const seller =
    (name: string) =>
    async (item: SellerNoticeItem, delivery: EventDelivery, context: CallContext) => {
      const result = await sellerNotices.execute(context, { delivery, item });
      if (!result.ok) throw new Error(`${name} refused: ${result.error.code}`);
    };
  const names = SELLER_NOTICE_SUBSCRIBERS;
  const bySeller = (sellerId: string) => ({ by: 'seller' as const, sellerId });
  const byOffer = (offerId: string) => ({ by: 'offer' as const, offerId });
  const byProduct = (productId: string) => ({ by: 'product' as const, productId });
  const tagChange =
    (name: string, change: 'suspended' | 'removed' | 'restored') =>
    (
      event: { readonly payload: { readonly offerId: string; readonly tagId: string } },
      delivery: EventDelivery,
      context: CallContext,
    ) =>
      seller(name)(
        {
          kind: SELLER_OFFER_TAG_CHANGED,
          owner: byOffer(event.payload.offerId),
          params: { offerId: event.payload.offerId, tagId: event.payload.tagId, change },
        },
        delivery,
        context,
      );
  const sellerSubscriptions: RegisteredSubscription[] = [
    subscription({
      name: names.lowStock,
      event: LowStockReached,
      handle: (event, delivery, context) =>
        seller(names.lowStock)(
          {
            kind: SELLER_LOW_STOCK,
            owner: bySeller(event.payload.sellerId),
            params: {
              offerId: event.payload.offerId,
              variantId: event.payload.variantId,
              onlyLeft: event.payload.onlyLeft,
            },
          },
          delivery,
          context,
        ),
    }),
    subscription({
      name: names.importFinished,
      event: SellerImportFinished,
      handle: (event, delivery, context) =>
        seller(names.importFinished)(
          {
            kind: SELLER_IMPORT_FINISHED,
            owner: bySeller(event.payload.sellerId),
            params: {
              importId: event.payload.importId,
              sellerId: event.payload.sellerId,
              outcome: event.payload.outcome,
              created: event.payload.created,
              updated: event.payload.updated,
              failed: event.payload.failed,
            },
          },
          delivery,
          context,
        ),
    }),
    ...(
      [
        [names.certificateApproved, SellerCertificationApproved, 'approved'],
        [
          names.certificateChangesRequested,
          SellerCertificationChangesRequested,
          'changes-requested',
        ],
        [names.certificateDeclined, SellerCertificationDeclined, 'declined'],
      ] as const
    ).map(([name, event, outcome]) =>
      subscription({
        name,
        event,
        handle: (received, delivery, context) =>
          seller(name)(
            {
              kind: SELLER_CERTIFICATE_DECIDED,
              owner: bySeller(received.payload.sellerId),
              params: { sellerCertificationId: received.payload.sellerCertificationId, outcome },
            },
            delivery,
            context,
          ),
      }),
    ),
    subscription({
      name: names.certificateExpiring,
      event: SellerCertificationExpiryWarningDue,
      handle: (event, delivery, context) =>
        seller(names.certificateExpiring)(
          {
            kind: SELLER_CERTIFICATE_EXPIRING,
            owner: bySeller(event.payload.sellerId),
            params: {
              sellerCertificationId: event.payload.sellerCertificationId,
              days: event.payload.thresholdDays,
            },
          },
          delivery,
          context,
        ),
    }),
    ...(
      [
        [names.certificateExpired, SellerCertificationExpired, 'expired'],
        [names.certificateRevoked, SellerCertificationRevoked, 'revoked'],
      ] as const
    ).map(([name, event, cause]) =>
      subscription({
        name,
        event,
        handle: (received, delivery, context) =>
          seller(name)(
            {
              kind: SELLER_CERTIFICATE_ENDED,
              owner: bySeller(received.payload.sellerId),
              params: { sellerCertificationId: received.payload.sellerCertificationId, cause },
            },
            delivery,
            context,
          ),
      }),
    ),
    subscription({
      name: names.activityRequestDecided,
      event: SellerActivityChangeRequestDecided,
      handle: (event, delivery, context) =>
        seller(names.activityRequestDecided)(
          {
            kind: SELLER_ACTIVITY_REQUEST_DECIDED,
            owner: bySeller(event.payload.sellerId),
            params: { requestId: event.payload.requestId, outcome: event.payload.outcome },
          },
          delivery,
          context,
        ),
    }),
    subscription({
      name: names.issuerRequestAnswered,
      event: IssuerRequestAnswered,
      handle: (event, delivery, context) =>
        seller(names.issuerRequestAnswered)(
          {
            kind: SELLER_ISSUER_REQUEST_ANSWERED,
            owner: bySeller(event.payload.sellerId),
            params: {
              issuerRequestId: event.payload.issuerRequestId,
              outcome: event.payload.outcome,
            },
          },
          delivery,
          context,
        ),
    }),
    subscription({
      name: names.offerPublished,
      event: OfferPublished,
      handle: (event, delivery, context) =>
        seller(names.offerPublished)(
          {
            kind: SELLER_OFFER_PUBLISHED,
            owner: bySeller(event.payload.sellerId),
            params: { offerId: event.payload.offerId, productId: event.payload.productId },
          },
          delivery,
          context,
        ),
    }),
    subscription({
      name: names.offerChangesRequested,
      event: OfferChangesRequested,
      handle: (event, delivery, context) =>
        seller(names.offerChangesRequested)(
          {
            kind: SELLER_OFFER_CHANGES_REQUESTED,
            owner: bySeller(event.payload.sellerId),
            params: {
              offerId: event.payload.offerId,
              productId: event.payload.productId,
              reason: event.payload.reasonCode,
            },
          },
          delivery,
          context,
        ),
    }),
    subscription({
      name: names.productPublished,
      event: ProductRevisionPublished,
      handle: async (event, delivery, context) => {
        // A PLATFORM product is the admins' own: no seller to tell.
        if (event.payload.scope !== 'seller') {
          deliveredWithoutInbox(delivery);
          return;
        }
        await seller(names.productPublished)(
          {
            kind: SELLER_PRODUCT_PUBLISHED,
            owner: byProduct(event.payload.productId),
            params: { productId: event.payload.productId, revisionId: event.payload.revisionId },
          },
          delivery,
          context,
        );
      },
    }),
    // v1 (the Offer reasons) stays subscribed for an event still in an outbox; v2 carries the
    // product reasons (D2). Both make the same notice.
    ...(
      [
        [names.productChangesRequested, ProductRevisionChangesRequested],
        [names.productChangesRequestedV2, ProductRevisionChangesRequestedV2],
      ] as const
    ).map(([name, event]) =>
      subscription({
        name,
        event,
        handle: async (received, delivery, context) => {
          if (received.payload.scope !== 'seller') {
            deliveredWithoutInbox(delivery);
            return;
          }
          await seller(name)(
            {
              kind: SELLER_PRODUCT_CHANGES_REQUESTED,
              owner: byProduct(received.payload.productId),
              params: {
                productId: received.payload.productId,
                revisionId: received.payload.revisionId,
                reason: received.payload.reasonCode,
              },
            },
            delivery,
            context,
          );
        },
      }),
    ),
    subscription({
      name: names.tagSuspended,
      event: OfferTagSuspended,
      handle: tagChange(names.tagSuspended, 'suspended'),
    }),
    subscription({
      name: names.tagRemoved,
      event: OfferTagRemoved,
      handle: tagChange(names.tagRemoved, 'removed'),
    }),
    subscription({
      name: names.tagRestored,
      event: OfferTagRestored,
      handle: tagChange(names.tagRestored, 'restored'),
    }),
    subscription({
      name: names.imageTakenDown,
      event: ProductImageTakenDown,
      handle: (event, delivery, context) =>
        seller(names.imageTakenDown)(
          {
            kind: SELLER_IMAGE_TAKEN_DOWN,
            owner: byProduct(event.payload.productId),
            params: {
              productId: event.payload.productId,
              imageId: event.payload.imageId,
              reason: event.payload.reasonCode,
            },
          },
          delivery,
          context,
        ),
    }),
    subscription({
      name: names.brandProposalDecided,
      event: BrandProposalDecided,
      handle: (event, delivery, context) =>
        seller(names.brandProposalDecided)(
          {
            kind: SELLER_BRAND_PROPOSAL_DECIDED,
            owner: bySeller(event.payload.sellerId),
            params: { brandId: event.payload.brandId, outcome: event.payload.outcome },
          },
          delivery,
          context,
        ),
    }),
    subscription({
      name: names.brandProposalReopened,
      event: BrandProposalReopened,
      handle: (event, delivery, context) =>
        seller(names.brandProposalReopened)(
          {
            kind: SELLER_BRAND_PROPOSAL_REOPENED,
            owner: bySeller(event.payload.sellerId),
            params: { brandId: event.payload.brandId },
          },
          delivery,
          context,
        ),
    }),
    subscription({
      name: names.foodFactsConfirmationDue,
      event: FoodFactsConfirmationDue,
      handle: (event, delivery, context) =>
        seller(names.foodFactsConfirmationDue)(
          {
            kind: SELLER_FOOD_FACTS_CONFIRMATION_DUE,
            owner: bySeller(event.payload.sellerId),
            params: { productId: event.payload.productId },
          },
          delivery,
          context,
        ),
    }),
    subscription({
      name: names.priceHoldDecided,
      event: PriceHoldDecided,
      handle: async (event, delivery, context) => {
        // Superseded: the seller's own new price, a cancel or a retired series ended the hold.
        if (event.payload.outcome === 'superseded') {
          deliveredWithoutInbox(delivery);
          return;
        }
        await seller(names.priceHoldDecided)(
          {
            kind: SELLER_PRICE_HOLD_DECIDED,
            owner: byOffer(event.payload.offerId),
            params: {
              offerId: event.payload.offerId,
              variantId: event.payload.variantId,
              recordId: event.payload.recordId,
              outcome: event.payload.outcome,
              priceKind: event.payload.kind,
            },
          },
          delivery,
          context,
        );
      },
    }),
    ...(
      [
        [names.accessApproved, SellerAccessApproved, 'approved'],
        [names.accessReinstated, SellerAccessReinstated, 'reinstated'],
      ] as const
    ).map(([name, event, change]) =>
      subscription({
        name,
        event,
        handle: (received, delivery, context) =>
          seller(name)(
            {
              kind: SELLER_ACCESS_CHANGED,
              owner: bySeller(received.payload.sellerId),
              params: { change },
            },
            delivery,
            context,
          ),
      }),
    ),
  ];
  return [
    subscription({
      name: SELLER_ORDER_NOTICE_SUBSCRIBER,
      event: OrderPaid,
      handle: async (event, delivery, context) => {
        const result = await sellerOrders.execute(context, {
          delivery,
          orderId: event.payload.orderId,
        });
        if (!result.ok) {
          throw new Error(`${SELLER_ORDER_NOTICE_SUBSCRIBER} refused: ${result.error.code}`);
        }
      },
    }),
    subscription({
      name: ADMIN_CERTIFICATE_NOTICE_SUBSCRIBER,
      event: SellerCertificationSubmitted,
      handle: (event, delivery, context) =>
        certificate(
          {
            kind: ADMIN_SELLER_CERTIFICATE_SUBMITTED,
            sellerId: event.payload.sellerId,
            sellerCertificationId: event.payload.sellerCertificationId,
            submission: event.payload.kind,
          },
          delivery,
          context,
        ),
    }),
    subscription({
      name: ADMIN_PRODUCT_REVISION_NOTICE_SUBSCRIBER,
      event: ProductRevisionSubmitted,
      handle: (event, delivery, context) =>
        revision(
          {
            kind: ADMIN_PRODUCT_REVISION_SUBMITTED,
            productId: event.payload.productId,
            revisionId: event.payload.revisionId,
            scope: event.payload.scope,
          },
          delivery,
          context,
        ),
    }),
    subscription({
      name: ADMIN_SELLER_FILE_NOTICE_SUBSCRIBER,
      event: BusinessFileSubmitted,
      handle: (event, delivery, context) =>
        sellerFile(
          {
            kind: ADMIN_SELLER_FILE_SUBMITTED,
            sellerId: event.payload.sellerId,
            fileKind: event.payload.kind,
          },
          delivery,
          context,
        ),
    }),
    subscription({
      name: ADMIN_PRICE_HOLD_NOTICE_SUBSCRIBER,
      event: PriceHoldOpened,
      handle: (event, delivery, context) =>
        priceHold(
          {
            kind: ADMIN_PRICE_HOLD_OPENED,
            recordId: event.payload.recordId,
            offerId: event.payload.offerId,
            direction: event.payload.direction,
          },
          delivery,
          context,
        ),
    }),
    subscription({
      name: ADMIN_DELIVERY_FALLBACK_NOTICE_SUBSCRIBER,
      event: DeliveryFallbackOverCap,
      handle: (event, delivery, context) =>
        deliveryFallback(
          {
            kind: ADMIN_DELIVERY_FALLBACK_OVER_CAP,
            sellerOrderId: event.payload.sellerOrderId,
            sellerId: event.payload.sellerId,
          },
          delivery,
          context,
        ),
    }),
    subscription({
      name: ADMIN_DELIVERY_CHARGED_NOTICE_SUBSCRIBER,
      event: DeliveryChargedOverCap,
      handle: (event, delivery, context) =>
        deliveryCharged(
          {
            kind: ADMIN_DELIVERY_FALLBACK_OVER_CAP,
            sellerOrderId: event.payload.sellerOrderId,
            sellerId: event.payload.sellerId,
          },
          delivery,
          context,
        ),
    }),
    subscription({
      name: ADMIN_ASSISTANT_SPEND_CAP_NOTICE_SUBSCRIBER,
      event: AssistantSpendCapReached,
      handle: (event, delivery, context) =>
        spendCap(
          { kind: ADMIN_ASSISTANT_SPEND_CAP_REACHED, cap: event.payload.cap },
          delivery,
          context,
        ),
    }),
    subscription({
      name: ADMIN_AI_IN_HOUSE_ROLLBACK_NOTICE_SUBSCRIBER,
      event: AiInHouseRolledBack,
      handle: (event, delivery, context) =>
        inHouseRollback(
          {
            kind: ADMIN_AI_IN_HOUSE_ROLLED_BACK,
            task: event.payload.task,
            stage: event.payload.stage,
            reason: event.payload.reason,
          },
          delivery,
          context,
        ),
    }),
    subscription({
      name: ADMIN_CONNECTION_CHANGED_NOTICE_SUBSCRIBER,
      event: ConnectionChangedEvent,
      handle: (event, delivery, context) =>
        connectionChanged(
          {
            kind: ADMIN_CONNECTION_CHANGED,
            service: event.payload.service,
            action: event.payload.action,
          },
          delivery,
          context,
        ),
    }),
    subscription({
      name: ADMIN_LANGUAGE_TURNED_OFF_NOTICE_SUBSCRIBER,
      event: LanguageTurnedOff,
      handle: (event, delivery, context) =>
        languageTurnedOff(
          { kind: ADMIN_LANGUAGE_TURNED_OFF, language: event.payload.language },
          delivery,
          context,
        ),
    }),
    subscription({
      name: ADMIN_LAW_RULE_RISK_NOTICE_SUBSCRIBER,
      event: LawRuleRiskDecided,
      handle: (event, delivery, context) =>
        lawRuleRisk({ kind: ADMIN_LAW_RULE_RISK, ...event.payload }, delivery, context),
    }),
    subscription({
      name: ADMIN_PAGE_SCHEDULE_NOTICE_SUBSCRIBER,
      event: StorefrontPageScheduleAlertEvent,
      handle: (event, delivery, context) =>
        pageSchedule(
          {
            kind: ADMIN_PAGE_SCHEDULE_ALERT,
            pageId: event.aggregateId,
            alert: event.payload.alert,
          },
          delivery,
          context,
        ),
    }),
    subscription({
      name: ADMIN_SLIDER_ALERT_NOTICE_SUBSCRIBER,
      event: StorefrontSliderAlertEvent,
      handle: (event, delivery, context) =>
        sliderAlert(
          {
            kind: ADMIN_SLIDER_ALERT,
            sliderId: event.payload.sliderId,
            alert: event.payload.alert,
          },
          delivery,
          context,
        ),
    }),
    subscription({
      name: ADMIN_CAMPAIGN_BUDGET_NOTICE_SUBSCRIBER,
      event: CampaignBudgetAlerted,
      handle: (event, delivery, context) =>
        campaignBudget(
          {
            kind: ADMIN_CAMPAIGN_BUDGET_ALERT,
            campaignId: event.payload.campaignId,
            alert: event.payload.alert,
          },
          delivery,
          context,
        ),
    }),
    subscription({
      name: ADMIN_ORDER_CREDIT_NOTICE_SUBSCRIBER,
      event: OrderCreditStuck,
      handle: (event, delivery, context) =>
        orderCredit(
          {
            kind: ADMIN_ORDER_CREDIT_STUCK,
            orderId: event.payload.orderId,
            step: event.payload.step,
          },
          delivery,
          context,
        ),
    }),
    subscription({
      name: ADMIN_ORDER_PAYMENT_NOTICE_SUBSCRIBER,
      event: OrderPaymentStuck,
      handle: (event, delivery, context) =>
        orderPayment(
          { kind: ADMIN_ORDER_CREDIT_STUCK, orderId: event.payload.orderId, step: 'payment' },
          delivery,
          context,
        ),
    }),
    subscription({
      name: ADMIN_WALLET_BOOKS_NOTICE_SUBSCRIBER,
      event: WalletBooksMismatched,
      handle: (event, delivery, context) =>
        walletBooks(
          { kind: ADMIN_WALLET_BOOKS_MISMATCH, mismatches: event.payload.mismatches },
          delivery,
          context,
        ),
    }),
    subscription({
      name: ADMIN_WALLET_LIMIT_NOTICE_SUBSCRIBER,
      event: WalletLimitChanged,
      handle: (event, delivery, context) =>
        walletLimit({ kind: ADMIN_WALLET_LIMIT_CHANGED, ...event.payload }, delivery, context),
    }),
    subscription({
      name: ADMIN_EMAIL_CODE_CAP_NOTICE_SUBSCRIBER,
      event: EmailCodeCapAlerted,
      handle: (event, delivery, context) =>
        emailCodeCap({ kind: ADMIN_EMAIL_CODE_CAP, ...event.payload }, delivery, context),
    }),
    subscription({
      name: ADMIN_CANCELS_HELD_NOTICE_SUBSCRIBER,
      event: AutomaticCancelsHeld,
      handle: (event, delivery, context) =>
        cancelsHeld({ kind: ADMIN_CANCELS_HELD, ...event.payload }, delivery, context),
    }),
    subscription({
      name: ADMIN_SELLER_REFUND_LIMIT_NOTICE_SUBSCRIBER,
      event: SellerRefundLimitReached,
      handle: (event, delivery, context) =>
        refundLimit(
          {
            kind: ADMIN_SELLER_REFUND_LIMIT_REACHED,
            sellerId: event.payload.sellerId,
            limit: event.payload.limit,
          },
          delivery,
          context,
        ),
    }),
    subscription({
      name: ADMIN_PLATFORM_IMPORT_NOTICE_SUBSCRIBER,
      event: PlatformImportFinished,
      handle: (event, delivery, context) =>
        platformImport(
          {
            kind: ADMIN_PLATFORM_IMPORT_FINISHED,
            importId: event.payload.importId,
            outcome: event.payload.outcome,
          },
          delivery,
          context,
        ),
    }),
    ...sellerSubscriptions,
  ];
}
