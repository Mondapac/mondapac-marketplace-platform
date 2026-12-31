// Answers of the admin notice routes (apps/api, in-app notifications package 3). Notices carry
// ids only: no seller, store or product names.

import type { RingGroup } from '@mondapac/ui';
import type { PlatformLanguageCode } from '@mondapac/ui/languages';
import type { PushService } from '../alerts-settings/push-delivery-types.ts';
import type { LawRuleCode } from '../tax/law-rules-types.ts';
import type { ConnectionServiceCode } from '../connections/services.ts';
import { ALERT_KINDS, type AdminAlertsInForce, type AlertKind } from '../alerts-settings/types.ts';

export const CERTIFICATE_SUBMITTED = 'admin.seller-certificate-submitted';
export const PRODUCT_REVISION_SUBMITTED = 'admin.product-revision-submitted';
export const SELLER_FILE_SUBMITTED = 'admin.seller-file-submitted';
export const PRICE_HOLD_OPENED = 'admin.price-hold-opened';
export const SELLER_REINSTATED_HOLD_REMAINS = 'admin.seller-reinstated-hold-remains';
export const DELIVERY_FALLBACK_OVER_CAP = 'admin.delivery-fallback-over-cap';
export const PLATFORM_IMPORT_FINISHED = 'admin.platform-import-finished';
export const REVIEW_HELD = 'admin.review-held';
export const REVIEW_REPORTED = 'admin.review-reported';
export const SELLER_REVIEW_ALERT = 'admin.seller-review-alert';
export const SELLER_REFUND_LIMIT_REACHED = 'admin.seller-refund-limit-reached';
export const ASSISTANT_SPEND_CAP_REACHED = 'admin.assistant-spend-cap-reached';
export const OFFER_QUEUE_BACKLOG = 'admin.offer-queue-backlog';
export const AI_IN_HOUSE_ROLLED_BACK = 'admin.ai-in-house-rolled-back';
export const LAW_RULE_RISK = 'admin.law-rule-risk';
export const LANGUAGE_TURNED_OFF = 'admin.language-turned-off';
export const PAGE_SCHEDULE_ALERT = 'admin.page-schedule-alert';
export const SLIDER_ALERT = 'admin.slider-alert';
export const CAMPAIGN_BUDGET_ALERT = 'admin.campaign-budget-alert';
export const WALLET_BOOKS_MISMATCH = 'admin.wallet-books-mismatch';
export const MAIL_TEXT_CHANGED = 'admin.mail-text-changed';
export const CONNECTION_CHANGED = 'admin.connection-changed';
export const COMMISSION_CHANGE = 'admin.commission-change';
export const SELLER_SETTING_CHANGE = 'admin.seller-setting-change';
export const SELLER_RATE_CHANGE = 'admin.seller-rate-change';
export const WALLET_LIMIT_CHANGED = 'admin.wallet-limit-changed';
export const EMAIL_CODE_CAP = 'admin.email-code-cap';
export const PAYOUT_ACCOUNT_REPORTED = 'admin.payout-account-reported';
export const CANCELS_HELD = 'admin.cancels-held';
export const ORDER_CREDIT_STUCK = 'admin.order-credit-stuck';
export const MAIL_DELIVERY_PROBLEM = 'admin.mail-delivery-problem';
export const PUSH_DELIVERY_FAILING = 'admin.push-delivery-failing';

/** The areas of a system request; one overdue-reminder kind per area. */
export const SYSTEM_REQUEST_AREAS = [
  'people',
  'money',
  'delivery',
  'catalogue',
  'certification',
  'marketplace',
  'content',
  'review-policy',
] as const;
export const SYSTEM_REQUEST_OVERDUE_KINDS: ReadonlySet<string> = new Set(
  SYSTEM_REQUEST_AREAS.map((area) => `admin.system-request-overdue-${area}`),
);

/** The switches of this panel's sound: the urgent kinds, and the review queues. */
export const URGENT_ALERTS = 'urgent';
export const OTHER_NOTICES = 'sound';

/** At launch, and while the settings cannot be read: something stopped or passed a limit. */
export const LAUNCH_ALERTS: AdminAlertsInForce = {
  urgent: ALERT_KINDS.slice(0, ALERT_KINDS.indexOf('system-request-overdue') + 1),
  rings: 3,
};

/** The notice kinds behind an alert of the Admin alerts settings; an overdue request has one per area. */
const noticeKinds = (kind: AlertKind): readonly string[] =>
  kind === 'system-request-overdue' ? [...SYSTEM_REQUEST_OVERDUE_KINDS] : [`admin.${kind}`];

/**
 * What plays a sound (panel sound design, section 6), by the Admin alerts settings. The urgent
 * ones wait for an admin: on by default, at the device's full volume, a few times a minute apart
 * until they are seen. The rest are off by default and ring once, at half the volume.
 */
export function ringsOf({ urgent, rings }: AdminAlertsInForce): readonly RingGroup[] {
  const kindsWhere = (isUrgent: boolean) =>
    new Set(ALERT_KINDS.filter((kind) => urgent.includes(kind) === isUrgent).flatMap(noticeKinds));
  return [
    {
      id: URGENT_ALERTS,
      kinds: kindsWhere(true),
      onByDefault: true,
      repeat: { times: rings, everyMilliseconds: 60_000 },
    },
    { id: OTHER_NOTICES, kinds: kindsWhere(false), onByDefault: false, softer: true },
  ];
}

/**
 * The permission behind each kind: the API lists a notice only to an admin who holds it, and
 * the bell is shown to an admin who holds at least one. test/notice-bell-permissions.spec.ts compares
 * this list with the API.
 */
export const NOTICES_PERMISSIONS: readonly string[] = [
  'certification.seller-certificate.review',
  'catalog.product.approve',
  'sellers.seller-file.review',
  'pricing.price-hold.decide',
  'shipping.delivery-settings.view',
  'catalog.platform-import.run',
  'reviews.moderation.queue',
  'ordering.refund-limits.view',
  'ordering.order.refund',
  'assistant.settings.view',
  'settings.ai-models.manage',
  'settings.connections.view',
  'settings.law-rules.manage',
  'languages.language.manage',
  'storefront.page.publish',
  'marketing.campaign.view',
  'wallet.settings.view',
  'commission-payouts.market-commission.manage',
  'commission-payouts.payout-terms.edit',
  'commission-payouts.commission-rate.edit',
  'commission-payouts.payout-hold.release',
  'notifications.mail-text.publish',
  'settings.sign-in-methods.view',
  'storefront.slide.edit',
  'settings.order-alerts.view',
  'settings.order-acceptance.view',
  'payments.payout-account-report.manage',
  'system-requests.people.review',
  'system-requests.money.review',
  'system-requests.delivery.review',
  'system-requests.catalogue.review',
  'system-requests.certification.review',
  'system-requests.marketplace.review',
  'system-requests.content.review',
];

/** Whether the admin holds a permission behind at least one notice kind (shows the bell). */
export function showsNoticeBell(permissionKeys: readonly string[]): boolean {
  return NOTICES_PERMISSIONS.some((key) => permissionKeys.includes(key));
}

export interface AdminNoticeParams {
  /** admin.seller-certificate-submitted and admin.seller-file-submitted. */
  readonly sellerId?: string;
  readonly sellerCertificationId?: string;
  readonly submission?: 'initial' | 'resubmission' | 'renewal';
  /** admin.product-revision-submitted. */
  readonly productId?: string;
  readonly revisionId?: string;
  /** admin.seller-file-submitted. */
  readonly fileKind?: 'onboarding' | 'identity-change';
  /** admin.price-hold-opened. */
  readonly recordId?: string;
  readonly offerId?: string;
  readonly direction?: 'up' | 'down';
  /** admin.delivery-fallback-over-cap (sellerId above too). */
  readonly sellerOrderId?: string;
  /** admin.platform-import-finished. */
  readonly importId?: string;
  readonly outcome?: 'completed' | 'stopped';
  /** admin.review-held and admin.review-reported (the report adds nothing else). */
  readonly reviewId?: string;
  /** admin.seller-refund-limit-reached (sellerId above too): which cap stopped the refund. */
  readonly limit?: 'count' | 'amount' | 'unset';
  /** admin.assistant-spend-cap-reached: which spend cap switched the assistant off. */
  readonly cap?: 'daily' | 'monthly';
  /** admin.ai-in-house-rolled-back: the task type, the live stage rolled back and (as `reason`) the limit passed. */
  readonly task?: 'chat' | 'extract' | 'write' | 'vision';
  readonly stage?: 'percent' | 'default';
  /** admin.offer-queue-backlog: why it was raised, how many Offers wait, the oldest wait in business hours. */
  readonly reason?: 'age' | 'size' | 'both' | 'errors' | 'guard' | 'refused' | 'no-answer';
  readonly count?: number;
  readonly hours?: number;
  /** admin.system-request-overdue-<area>: the request, its SR number and its age in days. */
  readonly requestId?: string;
  readonly number?: number;
  readonly ageDays?: number;
  /**
   * admin.seller-review-alert (sellerId above too): a wave of first-time reviewers, or many arrival
   * problems. admin.page-schedule-alert (with `pageId`): what about the page's schedule needs you.
   */
  readonly alert?:
    | 'burst'
    | 'arrival-problems'
    | 'late'
    | 'publish-failed'
    | 'return-time-passed'
    | 'revert-skipped'
    | 'revert-failed'
    | 'no-live-slide'
    | 'link-broken'
    | 'ending-soon'
    | 'no-phone-picture'
    | 'near-limit'
    | 'used-up';
  /**
   * admin.push-delivery-failing (with `reason`): the push service that takes no notifications;
   * admin.connection-changed (with `action`): the outside service.
   */
  readonly service?: PushService | ConnectionServiceCode;
  /** admin.mail-delivery-problem: what went wrong with email through Amazon SES. */
  readonly problem?: 'staff-address' | 'account-list' | 'events-stopped';
  /** admin.page-schedule-alert: the page (its editor's address). */
  readonly pageId?: string;
  /** admin.slider-alert (with `alert`): the slider that needs you (its editor's address). */
  readonly sliderId?: string;
  /** admin.campaign-budget-alert (with `alert`): the marketing campaign (its page). */
  readonly campaignId?: string;
  /** admin.wallet-books-mismatch: how many places disagree (at most 100). */
  readonly mismatches?: number;
  /** admin.mail-text-changed: the row of the email's text, and what happened to it. */
  readonly textId?: string;
  readonly action?:
    | 'published'
    | 'reset'
    | 'all-reset'
    | 'saved'
    | 'replaced'
    | 'restored'
    | 'removed'
    | 'leaked'
    | 'confirmed';
  /** admin.wallet-limit-changed: the number of the wallet; the commission kinds: the setting. */
  readonly setting?: string;
  /** admin.wallet-limit-changed: what happened to the number. */
  readonly news?: string;
  /** admin.email-code-cap: the whole hourly number of codes or the popup's share, and how full. */
  readonly share?: 'market' | 'popup';
  readonly level?: 'half' | 'most' | 'reached';
  /** admin.cancels-held (sellerId above too): what cannot be read. */
  readonly cause?: 'store-hours' | 'acceptance-rules';
  /** admin.order-credit-stuck: the order, and what waits (the credit of a refund, or the payment). */
  readonly orderId?: string;
  readonly step?: 'refund' | 'payment';
  /** admin.law-rule-risk: the rule whose risky change was scheduled. */
  readonly rule?: LawRuleCode;
  /** The commission kinds and admin.law-rule-risk: what was decided; only a Market value has `started`. */
  readonly decision?: 'scheduled' | 'cancelled' | 'started';
  /** admin.language-turned-off: the buyer language a senior admin turned off. */
  readonly language?: PlatformLanguageCode;
}

export interface AdminNotice {
  readonly id: string;
  readonly kind: string;
  readonly params: AdminNoticeParams;
  readonly createdAt: string;
  readonly read: boolean;
  /** Always null on the admin routes: kept for the shape the seller routes share. */
  readonly customerShortName?: null;
}
