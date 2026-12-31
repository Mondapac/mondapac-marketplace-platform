import { NOTIFICATIONS_MAIL_TEXT_PUBLISH } from '../contracts/permissions';
import { Logger } from '@nestjs/common';
import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, IdGenerator, Result } from '@mondapac/shared-kernel';
import type { AccessDeclaration, AuthorisationCheck, PermissionKey } from '../../../platform/authz';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';
import { MARKETING_CAMPAIGN_VIEW } from '../../marketing';
import { WALLET_SETTINGS_VIEW } from '../../wallet';
import {
  CATALOG_OWN_PRODUCT_VIEW,
  CATALOG_PLATFORM_IMPORT_RUN,
  CATALOG_PRODUCT_APPROVE,
  type CatalogFacade,
} from '../../catalog';
import {
  CERTIFICATION_OWN_CERTIFICATE_VIEW,
  CERTIFICATION_SELLER_CERTIFICATE_REVIEW,
} from '../../certification';
import { TEAM_MEMBER_INVITE } from '../../identity';
import { INVENTORY_STOCK_VIEW } from '../../inventory';
import {
  ORDERING_ORDER_REFUND,
  ORDERING_REFUND_LIMITS_VIEW,
  ORDERING_SELLER_ORDER_VIEW,
  type OrderingFacade,
} from '../../ordering';
import {
  COMMISSION_PAYOUTS_EARNINGS_VIEW,
  COMMISSION_PAYOUTS_MARKET_COMMISSION_MANAGE,
  COMMISSION_PAYOUTS_PAYOUT_HOLD_RELEASE,
  COMMISSION_PAYOUTS_PAYOUT_TERMS_EDIT,
  COMMISSION_PAYOUTS_RATE_EDIT,
} from '../../commission-payouts';
import { PAYMENTS_PAYOUT_ACCOUNT_REPORT_MANAGE } from '../../payments';
import { REVIEWS_MODERATION_QUEUE, REVIEWS_SELLER_VIEW } from '../../reviews';
import { PRICING_PRICE_HOLD_DECIDE, PRICING_PRICE_VIEW } from '../../pricing';
import {
  SYSTEM_REQUESTS_CATALOGUE_REVIEW,
  SYSTEM_REQUESTS_CERTIFICATION_REVIEW,
  SYSTEM_REQUESTS_CONTENT_REVIEW,
  SYSTEM_REQUESTS_DELIVERY_REVIEW,
  SYSTEM_REQUESTS_MARKETPLACE_REVIEW,
  SYSTEM_REQUESTS_MONEY_REVIEW,
  SYSTEM_REQUESTS_PEOPLE_REVIEW,
} from '../../system-requests';
import { SHIPPING_DELIVERY_SETTINGS_VIEW } from '../../shipping';
import { SELLERS_BUSINESS_IDENTITY_EDIT, SELLERS_SELLER_FILE_REVIEW } from '../../sellers';
import { ASSISTANT_SETTINGS_VIEW } from '../../assistant/contracts/admin-notice.contract';
import { LANGUAGES_LANGUAGE_MANAGE } from '../../languages';
import { STOREFRONT_PAGE_PUBLISH, STOREFRONT_SLIDE_EDIT } from '../../storefront';
import {
  SETTINGS_AI_MODELS_MANAGE,
  SETTINGS_CONNECTIONS_VIEW,
  SETTINGS_LAW_RULES_MANAGE,
  SETTINGS_ORDER_ACCEPTANCE_VIEW,
  SETTINGS_ORDER_ALERTS_VIEW,
  SETTINGS_SIGN_IN_METHODS_VIEW,
} from '../../settings';
import {
  ADMIN_NOTICE_KINDS,
  ADMIN_SYSTEM_REQUEST_OVERDUE_KINDS,
  CUSTOMER_NOTICE_KINDS,
  ADMIN_PLATFORM_IMPORT_FINISHED,
  ADMIN_REVIEW_HELD,
  ADMIN_SELLER_REVIEW_ALERT,
  ADMIN_REVIEW_REPORTED,
  ADMIN_DELIVERY_FALLBACK_OVER_CAP,
  ADMIN_SELLER_REFUND_LIMIT_REACHED,
  ADMIN_ASSISTANT_SPEND_CAP_REACHED,
  ADMIN_AI_IN_HOUSE_ROLLED_BACK,
  ADMIN_LANGUAGE_TURNED_OFF,
  ADMIN_LAW_RULE_RISK,
  ADMIN_PAGE_SCHEDULE_ALERT,
  ADMIN_CAMPAIGN_BUDGET_ALERT,
  ADMIN_MAIL_TEXT_CHANGED,
  ADMIN_CONNECTION_CHANGED,
  ADMIN_ORDER_CREDIT_STUCK,
  ADMIN_WALLET_BOOKS_MISMATCH,
  ADMIN_WALLET_LIMIT_CHANGED,
  ADMIN_EMAIL_CODE_CAP,
  ADMIN_CANCELS_HELD,
  ADMIN_PAYOUT_ACCOUNT_REPORTED,
  ADMIN_SLIDER_ALERT,
  ADMIN_OFFER_QUEUE_BACKLOG,
  ADMIN_MAIL_DELIVERY_PROBLEM,
  ADMIN_PUSH_DELIVERY_FAILING,
  ADMIN_PRICE_HOLD_OPENED,
  ADMIN_SELLER_REINSTATED_HOLD_REMAINS,
  ADMIN_PRODUCT_REVISION_SUBMITTED,
  ADMIN_SELLER_CERTIFICATE_SUBMITTED,
  ADMIN_SELLER_FILE_SUBMITTED,
  NOTICE_RETENTION_DAYS,
  type AdminNoticeKind,
  parseNoticeParams,
  SELLER_ACCESS_CHANGED,
  SELLER_CERTIFICATE_DECIDED,
  SELLER_CERTIFICATE_ENDED,
  SELLER_CERTIFICATE_EXPIRING,
  SELLER_IMAGE_TAKEN_DOWN,
  SELLER_ISSUER_REQUEST_ANSWERED,
  SELLER_ACTIVITY_REQUEST_DECIDED,
  SELLER_LOW_STOCK,
  SELLER_NOTICE_KINDS,
  SELLER_OFFER_CHANGES_REQUESTED,
  SELLER_OFFER_PUBLISHED,
  SELLER_OFFER_TAG_CHANGED,
  SELLER_ORDER_ANSWER_SOON,
  SELLER_ORDER_DISPUTED,
  SELLER_ORDER_DISPUTE_REMINDER,
  SELLER_ORDER_PAID,
  SELLER_PAYOUT_TERMS_CHANGED,
  SELLER_COMMISSION_RATE_CHANGED,
  SELLER_CATEGORY_COMMISSION_CHANGED,
  SELLER_MOVED_PRODUCTS_COMMISSION_CHANGED,
  SELLER_EXCLUSIVE_COMMISSION_CHANGED,
  SELLER_PAYOUT_SETTING_CHANGED,
  SELLER_DISPUTE_DEADLINE_CHANGED,
  ADMIN_COMMISSION_CHANGE,
  ADMIN_SELLER_RATE_CHANGE,
  ADMIN_SELLER_SETTING_CHANGE,
  SELLER_REVIEW_POSTED,
  SELLER_REVIEW_HIDDEN,
  SELLER_REVIEW_RESTORED,
  SELLER_DELIVERY_PROBLEM,
  SELLER_FOOD_FACTS_CONFIRMATION_DUE,
  SELLER_PRICE_HOLD_DECIDED,
  SELLER_BRAND_PROPOSAL_DECIDED,
  SELLER_BRAND_PROPOSAL_REOPENED,
  SELLER_PRODUCT_CHANGES_REQUESTED,
  SELLER_IMPORT_FINISHED,
  SELLER_PRODUCT_PUBLISHED,
  SELLER_RINGING_KINDS,
  type NoticeParams,
  type SellerNoticeKind,
  type SellerOrderPaidParams,
} from '../domain/in-app-notice';
import type {
  InAppNoticeRepository,
  NoticeScope,
  StoredNotice,
} from './ports/in-app-notice.repository';

export interface InAppNoticeDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly notices: InAppNoticeRepository;
  readonly ordering: OrderingFacade;
  readonly catalog: CatalogFacade;
  readonly authorisation: AuthorisationCheck;
  readonly ids: IdGenerator;
  readonly clock: Clock;
}

/** One notice as a panel receives it: the panel renders the text and the link from these. */
export interface NoticeView {
  readonly id: Id<'InAppNotice'>;
  readonly kind: string;
  readonly params: NoticeParams;
  /** ISO 8601 instant (UTC). */
  readonly createdAt: string;
  readonly read: boolean;
}

/**
 * One notice of the list: the view and, for a seller order notice, the customer's short name
 * ("Maryam", the first name), read at list time through ordering and identity, never stored on the notice.
 * Null when the member lacks `identity.customer-short-name.view`, the customer gave no name or
 * the lookup failed. PERSONAL DATA: never logged.
 */
export interface ListedNoticeView extends NoticeView {
  readonly customerShortName: string | null;
}

export type OwnNoticesFailure =
  | { readonly code: 'access.denied' }
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { readonly path: string; readonly code: string }[];
    };

/**
 * The permission a reader must hold to see each seller kind. Checked on every read, so a member
 * who loses the permission stops seeing those notices at once, and a member who gains it sees the
 * ones already there. These declarations are never executed as use cases; they are only asked of
 * the AuthorisationCheck, as `sellers.list-status` is.
 */
const SELLER_KIND_ACCESS: Readonly<Record<SellerNoticeKind, AccessDeclaration>> = (() => {
  const seeing = (name: string, key: PermissionKey): AccessDeclaration => ({
    name: `notifications.see-seller-${name}-notices`,
    rule: { kind: 'permissions', allOf: [key] },
  });
  const order = seeing('order', ORDERING_SELLER_ORDER_VIEW.key);
  const stock = seeing('stock', INVENTORY_STOCK_VIEW.key);
  const certificate = seeing('certificate', CERTIFICATION_OWN_CERTIFICATE_VIEW.key);
  const catalog = seeing('catalog', CATALOG_OWN_PRODUCT_VIEW.key);
  const reviews = seeing('review', REVIEWS_SELLER_VIEW.key);
  const earnings = seeing('earnings', COMMISSION_PAYOUTS_EARNINGS_VIEW.key);
  return {
    [SELLER_ORDER_PAID]: order,
    [SELLER_ORDER_ANSWER_SOON]: order,
    [SELLER_ORDER_DISPUTED]: order,
    [SELLER_ORDER_DISPUTE_REMINDER]: order,
    [SELLER_PAYOUT_TERMS_CHANGED]: earnings,
    [SELLER_COMMISSION_RATE_CHANGED]: earnings,
    [SELLER_CATEGORY_COMMISSION_CHANGED]: earnings,
    [SELLER_MOVED_PRODUCTS_COMMISSION_CHANGED]: earnings,
    [SELLER_EXCLUSIVE_COMMISSION_CHANGED]: earnings,
    [SELLER_PAYOUT_SETTING_CHANGED]: earnings,
    [SELLER_DISPUTE_DEADLINE_CHANGED]: earnings,
    [SELLER_REVIEW_POSTED]: reviews,
    [SELLER_REVIEW_HIDDEN]: reviews,
    [SELLER_REVIEW_RESTORED]: reviews,
    [SELLER_DELIVERY_PROBLEM]: reviews,
    [SELLER_LOW_STOCK]: stock,
    [SELLER_CERTIFICATE_DECIDED]: certificate,
    [SELLER_CERTIFICATE_EXPIRING]: certificate,
    [SELLER_CERTIFICATE_ENDED]: certificate,
    [SELLER_ISSUER_REQUEST_ANSWERED]: certificate,
    [SELLER_OFFER_PUBLISHED]: catalog,
    [SELLER_OFFER_CHANGES_REQUESTED]: catalog,
    [SELLER_PRODUCT_PUBLISHED]: catalog,
    [SELLER_IMPORT_FINISHED]: catalog,
    [SELLER_PRODUCT_CHANGES_REQUESTED]: catalog,
    [SELLER_OFFER_TAG_CHANGED]: catalog,
    [SELLER_IMAGE_TAKEN_DOWN]: catalog,
    [SELLER_BRAND_PROPOSAL_DECIDED]: catalog,
    [SELLER_BRAND_PROPOSAL_REOPENED]: catalog,
    [SELLER_FOOD_FACTS_CONFIRMATION_DUE]: catalog,
    [SELLER_PRICE_HOLD_DECIDED]: seeing('price', PRICING_PRICE_VIEW.key),
    // The plan's "owner of the seller account": in Phase 2 only the Seller Owner holds this
    // protected key (no default role may list one), so it stands for the owner.
    [SELLER_ACCESS_CHANGED]: seeing('access', TEAM_MEMBER_INVITE.key),
    // Business activities v2 phase 3: the members who may ask for a change see its result.
    [SELLER_ACTIVITY_REQUEST_DECIDED]: seeing(
      'business-activity',
      SELLERS_BUSINESS_IDENTITY_EDIT.key,
    ),
  };
})();

/**
 * The permission an admin must hold to see each admin kind (package 3): the one that works the
 * queue the notice points at. Checked on every read, as {@link SELLER_KIND_ACCESS}.
 */
const ADMIN_REVIEW_QUEUE_ACCESS: AccessDeclaration = {
  name: 'notifications.see-admin-review-notices',
  rule: { kind: 'permissions', allOf: [REVIEWS_MODERATION_QUEUE.key] },
};

/**
 * A reminder for an overdue system request is shown to the admins who hold the request's area
 * review key (the review policy's own requests go to the people reviewers, as their decision does).
 */
const overdueAccess = (area: string, key: PermissionKey): AccessDeclaration => ({
  name: `notifications.see-admin-system-request-overdue-${area}-notices`,
  rule: { kind: 'permissions', allOf: [key] },
});

const ADMIN_KIND_ACCESS: Readonly<Record<AdminNoticeKind, AccessDeclaration>> = {
  [ADMIN_SYSTEM_REQUEST_OVERDUE_KINDS.people]: overdueAccess(
    'people',
    SYSTEM_REQUESTS_PEOPLE_REVIEW.key,
  ),
  [ADMIN_SYSTEM_REQUEST_OVERDUE_KINDS.money]: overdueAccess(
    'money',
    SYSTEM_REQUESTS_MONEY_REVIEW.key,
  ),
  [ADMIN_SYSTEM_REQUEST_OVERDUE_KINDS.delivery]: overdueAccess(
    'delivery',
    SYSTEM_REQUESTS_DELIVERY_REVIEW.key,
  ),
  [ADMIN_SYSTEM_REQUEST_OVERDUE_KINDS.catalogue]: overdueAccess(
    'catalogue',
    SYSTEM_REQUESTS_CATALOGUE_REVIEW.key,
  ),
  [ADMIN_SYSTEM_REQUEST_OVERDUE_KINDS.certification]: overdueAccess(
    'certification',
    SYSTEM_REQUESTS_CERTIFICATION_REVIEW.key,
  ),
  [ADMIN_SYSTEM_REQUEST_OVERDUE_KINDS.marketplace]: overdueAccess(
    'marketplace',
    SYSTEM_REQUESTS_MARKETPLACE_REVIEW.key,
  ),
  [ADMIN_SYSTEM_REQUEST_OVERDUE_KINDS.content]: overdueAccess(
    'content',
    SYSTEM_REQUESTS_CONTENT_REVIEW.key,
  ),
  [ADMIN_SYSTEM_REQUEST_OVERDUE_KINDS['review-policy']]: overdueAccess(
    'review-policy',
    SYSTEM_REQUESTS_PEOPLE_REVIEW.key,
  ),
  [ADMIN_COMMISSION_CHANGE]: {
    name: 'notifications.see-admin-commission-change-notices',
    rule: { kind: 'permissions', allOf: [COMMISSION_PAYOUTS_MARKET_COMMISSION_MANAGE.key] },
  },
  [ADMIN_SELLER_SETTING_CHANGE]: {
    name: 'notifications.see-admin-seller-setting-notices',
    rule: { kind: 'permissions', allOf: [COMMISSION_PAYOUTS_PAYOUT_TERMS_EDIT.key] },
  },
  [ADMIN_SELLER_RATE_CHANGE]: {
    name: 'notifications.see-admin-seller-rate-notices',
    rule: { kind: 'permissions', allOf: [COMMISSION_PAYOUTS_RATE_EDIT.key] },
  },
  [ADMIN_SELLER_CERTIFICATE_SUBMITTED]: {
    name: 'notifications.see-admin-certificate-notices',
    rule: { kind: 'permissions', allOf: [CERTIFICATION_SELLER_CERTIFICATE_REVIEW.key] },
  },
  [ADMIN_PRODUCT_REVISION_SUBMITTED]: {
    name: 'notifications.see-admin-product-revision-notices',
    rule: { kind: 'permissions', allOf: [CATALOG_PRODUCT_APPROVE.key] },
  },
  [ADMIN_SELLER_FILE_SUBMITTED]: {
    name: 'notifications.see-admin-seller-file-notices',
    rule: { kind: 'permissions', allOf: [SELLERS_SELLER_FILE_REVIEW.key] },
  },
  // Only the platform admin approves a held price (decision of 2026-10-17).
  [ADMIN_PRICE_HOLD_OPENED]: {
    name: 'notifications.see-admin-price-hold-notices',
    rule: { kind: 'permissions', allOf: [PRICING_PRICE_HOLD_DECIDE.key] },
  },
  // The admin who can release a payout hold works this: the seller is back, a hold remains.
  [ADMIN_SELLER_REINSTATED_HOLD_REMAINS]: {
    name: 'notifications.see-admin-reinstated-hold-notices',
    rule: { kind: 'permissions', allOf: [COMMISSION_PAYOUTS_PAYOUT_HOLD_RELEASE.key] },
  },
  // The admin who works the delivery settings follows up a booking the platform paid more for.
  [ADMIN_DELIVERY_FALLBACK_OVER_CAP]: {
    name: 'notifications.see-admin-delivery-fallback-notices',
    rule: { kind: 'permissions', allOf: [SHIPPING_DELIVERY_SETTINGS_VIEW.key] },
  },
  // The admins who may start an import see that one finished (not only the one who started it:
  // a notice is Market-wide, shown to everyone who holds the kind's permission).
  [ADMIN_PLATFORM_IMPORT_FINISHED]: {
    name: 'notifications.see-admin-platform-import-notices',
    rule: { kind: 'permissions', allOf: [CATALOG_PLATFORM_IMPORT_RUN.key] },
  },
  // The admins who see the assistant's settings and spend see that a cap switched it off.
  [ADMIN_ASSISTANT_SPEND_CAP_REACHED]: {
    name: 'notifications.see-admin-assistant-spend-cap-notices',
    rule: { kind: 'permissions', allOf: [ASSISTANT_SETTINGS_VIEW.key] },
  },
  // The admins who may change the in-house model's settings, and so resume a rolled-back stage
  // (AI Gateway G6e2; the change needs a fresh two-step code), see that a stage was rolled back.
  [ADMIN_AI_IN_HOUSE_ROLLED_BACK]: {
    name: 'notifications.see-admin-ai-in-house-rollback-notices',
    rule: { kind: 'permissions', allOf: [SETTINGS_AI_MODELS_MANAGE.key] },
  },
  // The admins who see the Connections page see that a key was changed (ADR-0080).
  [ADMIN_CONNECTION_CHANGED]: {
    name: 'notifications.see-admin-connection-notices',
    rule: { kind: 'permissions', allOf: [SETTINGS_CONNECTIONS_VIEW.key] },
  },
  // The admins who manage the Market's buyer languages see at once that one was turned off
  // (ADR-0057 decision 7: the alert to senior admins; the key is protected).
  [ADMIN_LANGUAGE_TURNED_OFF]: {
    name: 'notifications.see-admin-language-turned-off-notices',
    rule: { kind: 'permissions', allOf: [LANGUAGES_LANGUAGE_MANAGE.key] },
  },
  // The admins who may cancel a change of a law and tax rule see at once that a risky one waits.
  [ADMIN_LAW_RULE_RISK]: {
    name: 'notifications.see-admin-law-rule-risk-notices',
    rule: { kind: 'permissions', allOf: [SETTINGS_LAW_RULES_MANAGE.key] },
  },
  // The admins who edit slides see that a slider buyers see needs them (slider PR 4.2).
  [ADMIN_SLIDER_ALERT]: {
    name: 'notifications.see-admin-slider-alert-notices',
    rule: { kind: 'permissions', allOf: [STOREFRONT_SLIDE_EDIT.key] },
  },
  // The admins who see campaigns and their budgets see that one is near its budget or stopped.
  [ADMIN_MAIL_TEXT_CHANGED]: {
    name: 'notifications.see-admin-mail-text-notices',
    rule: { kind: 'permissions', allOf: [NOTIFICATIONS_MAIL_TEXT_PUBLISH.key] },
  },
  [ADMIN_CAMPAIGN_BUDGET_ALERT]: {
    name: 'notifications.see-admin-campaign-budget-notices',
    rule: { kind: 'permissions', allOf: [MARKETING_CAMPAIGN_VIEW.key] },
  },
  // The admins who see the wallet switch of the Market see that its books disagree.
  [ADMIN_WALLET_BOOKS_MISMATCH]: {
    name: 'notifications.see-admin-wallet-books-notices',
    rule: { kind: 'permissions', allOf: [WALLET_SETTINGS_VIEW.key] },
  },
  // The admins who see the wallet's numbers see that one changes (commission and money settings, PR 6).
  [ADMIN_WALLET_LIMIT_CHANGED]: {
    name: 'notifications.see-admin-wallet-limit-notices',
    rule: { kind: 'permissions', allOf: [WALLET_SETTINGS_VIEW.key] },
  },
  // The admins who see how buyers log in see that the emailed codes run out.
  [ADMIN_EMAIL_CODE_CAP]: {
    name: 'notifications.see-admin-email-code-cap-notices',
    rule: { kind: 'permissions', allOf: [SETTINGS_SIGN_IN_METHODS_VIEW.key] },
  },
  // The admins who see the acceptance rules and the store hours switch see that sellers cannot answer.
  // The admin who can settle the report.
  [ADMIN_PAYOUT_ACCOUNT_REPORTED]: {
    name: 'notifications.see-admin-payout-account-report-notices',
    rule: { kind: 'permissions', allOf: [PAYMENTS_PAYOUT_ACCOUNT_REPORT_MANAGE.key] },
  },
  [ADMIN_CANCELS_HELD]: {
    name: 'notifications.see-admin-cancels-held-notices',
    rule: { kind: 'permissions', allOf: [SETTINGS_ORDER_ACCEPTANCE_VIEW.key] },
  },
  // The admins who may refund an order see that a refund's store credit is stuck.
  [ADMIN_ORDER_CREDIT_STUCK]: {
    name: 'notifications.see-admin-order-credit-notices',
    rule: { kind: 'permissions', allOf: [ORDERING_ORDER_REFUND.key] },
  },
  // The admins who may publish pages (and so schedule them) see that a schedule needs them.
  [ADMIN_PAGE_SCHEDULE_ALERT]: {
    name: 'notifications.see-admin-page-schedule-notices',
    rule: { kind: 'permissions', allOf: [STOREFRONT_PAGE_PUBLISH.key] },
  },
  // The admins who work the Offer review queue see that it is past a limit (the same key as the
  // product and Offer approval: the queue admin and the manager hold it).
  [ADMIN_OFFER_QUEUE_BACKLOG]: {
    name: 'notifications.see-admin-offer-queue-backlog-notices',
    rule: { kind: 'permissions', allOf: [CATALOG_PRODUCT_APPROVE.key] },
  },
  // The admins who see the Order alerts settings, where the platform's switch and the delivery
  // counts of the phone notifications are.
  [ADMIN_PUSH_DELIVERY_FAILING]: {
    name: 'notifications.see-admin-push-delivery-notices',
    rule: { kind: 'permissions', allOf: [SETTINGS_ORDER_ALERTS_VIEW.key] },
  },
  // The admins who see the Connections page, where the key of the email service is.
  [ADMIN_MAIL_DELIVERY_PROBLEM]: {
    name: 'notifications.see-admin-mail-delivery-notices',
    rule: { kind: 'permissions', allOf: [SETTINGS_CONNECTIONS_VIEW.key] },
  },
  // The admins who see the caps on seller refunds follow up a seller that reached one.
  [ADMIN_SELLER_REFUND_LIMIT_REACHED]: {
    name: 'notifications.see-admin-seller-refund-limit-notices',
    rule: { kind: 'permissions', allOf: [ORDERING_REFUND_LIMITS_VIEW.key] },
  },
  // The admins who work the moderation queue see what waits in its held and reported tabs.
  [ADMIN_REVIEW_HELD]: ADMIN_REVIEW_QUEUE_ACCESS,
  [ADMIN_REVIEW_REPORTED]: ADMIN_REVIEW_QUEUE_ACCESS,
  [ADMIN_SELLER_REVIEW_ALERT]: ADMIN_REVIEW_QUEUE_ACCESS,
};

const logger = new Logger('InAppNotices');

/** Whether the actor is an acting-as session: the reserved marker on the actor. */
export function isActingAs(context: CallContext): boolean {
  const actor = context.actor;
  if (!Object.hasOwn(actor, 'actingAs')) return false;
  const marker = (actor as { readonly actingAs?: unknown }).actingAs;
  return marker !== null && marker !== undefined;
}

/** The kinds, among `kinds`, whose permission the actor holds now. Fails closed per kind. */
async function permittedKinds<K extends string>(
  deps: InAppNoticeDependencies,
  context: CallContext,
  kinds: readonly K[],
  access: Readonly<Record<K, AccessDeclaration>>,
): Promise<K[]> {
  const permitted: K[] = [];
  // Kinds that share a declaration share its answer: one check per permission.
  const answers = new Map<AccessDeclaration, boolean>();
  for (const kind of kinds) {
    try {
      const declaration = access[kind];
      let allowed = answers.get(declaration);
      if (allowed === undefined) {
        allowed = (await deps.authorisation.check(context, declaration)).allowed;
        answers.set(declaration, allowed);
      }
      if (allowed) permitted.push(kind);
    } catch (error) {
      // Fail closed: a kind whose permission cannot be checked is not shown.
      logger.error({
        msg: 'notifications.notice-kind-check-failed',
        kind,
        error: error instanceof Error ? error.name : 'unknown',
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
    }
  }
  return permitted;
}

/**
 * The scope of a reader: a seller-side member sees their own seller's notices, an admin the
 * Market's admin notices, each only of the kinds whose permission they hold now, a buyer their own
 * account's notices. Refused for anyone else (the system actor, an anonymous caller).
 */
export async function readerScope(
  deps: InAppNoticeDependencies,
  context: CallContext,
): Promise<Result<NoticeScope, { readonly code: 'access.denied' }>> {
  const { actor } = context;
  if (actor.kind !== 'authenticated') return err({ code: 'access.denied' });
  const since = retentionEdge(deps.clock);
  if (actor.population === 'seller' && actor.sellerId !== null) {
    return ok({
      owner: { audience: 'seller', sellerId: actor.sellerId },
      accountId: actor.accountId,
      kinds: await permittedKinds(deps, context, SELLER_NOTICE_KINDS, SELLER_KIND_ACCESS),
      since,
    });
  }
  if (actor.population === 'admin') {
    return ok({
      owner: { audience: 'admin' },
      accountId: actor.accountId,
      kinds: await permittedKinds(deps, context, ADMIN_NOTICE_KINDS, ADMIN_KIND_ACCESS),
      since,
    });
  }
  // A buyer (reviews v2 phase 5) sees the notices addressed to their own account, every customer
  // kind: they are about the buyer's own reviews, so no permission is asked. Never in an acting-as
  // session (support never reads a buyer's notices as the buyer).
  if (actor.population === 'customer' && !isActingAs(context)) {
    return ok({
      owner: { audience: 'customer', accountId: actor.accountId },
      accountId: actor.accountId,
      kinds: CUSTOMER_NOTICE_KINDS,
      since,
    });
  }
  return err({ code: 'access.denied' });
}

/**
 * The kinds of a scope whose newest unread notice the bell's count carries (to ring): a seller's
 * orders only (plan 6b), every admin kind.
 */
export function ringingKinds(scope: NoticeScope): readonly string[] {
  if (scope.owner.audience === 'admin') return scope.kinds;
  // A buyer's account shows a count only; nothing rings on the storefront.
  if (scope.owner.audience === 'customer') return [];
  return scope.kinds.filter((kind) => (SELLER_RINGING_KINDS as readonly string[]).includes(kind));
}

/** The oldest instant still shown and kept. */
export function retentionEdge(clock: Clock): Temporal.Instant {
  return clock.now().subtract(Temporal.Duration.from({ hours: NOTICE_RETENTION_DAYS * 24 }));
}

/** A stored row as a panel sees it; a row whose params do not fit its kind is left out. */
export function viewOf(row: StoredNotice): NoticeView | null {
  const params = parseNoticeParams(row.kind, row.params);
  if (params === null) return null;
  return {
    id: row.id,
    kind: row.kind,
    params,
    createdAt: row.createdAt.toString(),
    read: row.read,
  };
}

/**
 * Adds the customer's short name to each seller order notice of a page, with ONE ordering call
 * for the page, after the read unit has closed. Advisory: a refusal or a failure is logged
 * (counts and codes only, never a name) and leaves every name null; it never fails the list.
 */
export async function withCustomerNames(
  deps: InAppNoticeDependencies,
  context: CallContext,
  views: readonly NoticeView[],
): Promise<readonly ListedNoticeView[]> {
  const sellerOrderIds = [
    ...new Set(
      views
        .filter((view) => view.kind === SELLER_ORDER_PAID)
        .map((view) => (view.params as SellerOrderPaidParams).sellerOrderId),
    ),
  ];
  let names: ReadonlyMap<string, string> = new Map();
  if (sellerOrderIds.length > 0) {
    try {
      const answer = await deps.ordering.sellerOrderCustomerNames(context, sellerOrderIds);
      if (answer.ok) {
        names = new Map(answer.value.map((row) => [row.sellerOrderId, row.customerShortName]));
      } else {
        logger.warn({
          msg: 'notifications.customer-names-refused',
          code: answer.error.code,
          marketId: context.market.marketId,
          correlationId: context.correlationId,
        });
      }
    } catch (error) {
      logger.error({
        msg: 'notifications.customer-names-failed',
        error: error instanceof Error ? error.name : 'unknown',
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
    }
  }
  return views.map((view) => ({
    ...view,
    customerShortName:
      view.kind === SELLER_ORDER_PAID
        ? (names.get((view.params as SellerOrderPaidParams).sellerOrderId) ?? null)
        : null,
  }));
}
