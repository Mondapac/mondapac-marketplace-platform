import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import type { EventDelivery } from '../../../../platform/events/event-delivery';
import {
  ADMIN_NOTICES_PER_MARKET,
  ADMIN_DELIVERY_FALLBACK_OVER_CAP,
  ADMIN_PLATFORM_IMPORT_FINISHED,
  ADMIN_PRICE_HOLD_OPENED,
  ADMIN_PRODUCT_REVISION_SUBMITTED,
  ADMIN_REVIEW_HELD,
  ADMIN_SELLER_REVIEW_ALERT,
  type SELLER_REVIEW_ALERT_KINDS,
  ADMIN_REVIEW_REPORTED,
  ADMIN_SELLER_CERTIFICATE_SUBMITTED,
  ADMIN_SELLER_FILE_SUBMITTED,
  ADMIN_SELLER_REINSTATED_HOLD_REMAINS,
  ADMIN_SELLER_REFUND_LIMIT_REACHED,
  ADMIN_ASSISTANT_SPEND_CAP_REACHED,
  ADMIN_AI_IN_HOUSE_ROLLED_BACK,
  ADMIN_LANGUAGE_TURNED_OFF,
  ADMIN_LAW_RULE_RISK,
  type LAW_RULE_CODES,
  type LAW_RULE_DECISIONS,
  ADMIN_PAGE_SCHEDULE_ALERT,
  ADMIN_SLIDER_ALERT,
  ADMIN_CAMPAIGN_BUDGET_ALERT,
  ADMIN_MAIL_TEXT_CHANGED,
  ADMIN_CONNECTION_CHANGED,
  type CONNECTION_ACTION_CODES,
  type CONNECTION_SERVICE_CODES,
  ADMIN_COMMISSION_CHANGE,
  ADMIN_SELLER_RATE_CHANGE,
  ADMIN_SELLER_SETTING_CHANGE,
  type PAYOUT_SETTING_CODES,
  type COMMISSION_DECISION_CODES,
  type COMMISSION_SETTING_CODES,
  ADMIN_ORDER_CREDIT_STUCK,
  ADMIN_WALLET_BOOKS_MISMATCH,
  ADMIN_WALLET_LIMIT_CHANGED,
  type WALLET_LIMIT_NEWS_CODES,
  type WALLET_LIMIT_SETTING_CODES,
  ADMIN_EMAIL_CODE_CAP,
  ADMIN_CANCELS_HELD,
  ADMIN_PAYOUT_ACCOUNT_REPORTED,
  type PAYOUT_ACCOUNT_REPORT_NEWS_CODES,
  type CANCELS_HELD_CAUSE_CODES,
  type CAMPAIGN_BUDGET_ALERT_CODES,
  type EMAIL_CODE_CAP_LEVEL_CODES,
  type EMAIL_CODE_CAP_SHARE_CODES,
  type PAGE_SCHEDULE_ALERT_CODES,
  type SLIDER_ALERT_CODES,
  type LANGUAGE_CODES,
  type AI_IN_HOUSE_ROLLBACK_REASON_CODES,
  type AI_IN_HOUSE_ROLLBACK_STAGE_CODES,
  type AI_IN_HOUSE_ROLLBACK_TASK_CODES,
  type ASSISTANT_SPEND_CAPS,
  type AdminSystemRequestOverdueKind,
  type CERTIFICATE_SUBMISSIONS,
  type ORDER_CREDIT_STEP_CODES,
  type REFUND_LIMIT_KINDS,
  type HOLD_DIRECTIONS,
  type PLATFORM_IMPORT_OUTCOMES,
  type SELLER_FILE_KINDS,
} from '../../domain/in-app-notice';
import type { MailTextAction } from '../../domain/mail-text';
import type { InAppNoticeDependencies } from '../in-app-notice-flow';

/** What waits for review, as each event's payload says it (ids and enums only). */
export type AdminReviewItem =
  | {
      readonly kind: typeof ADMIN_SELLER_CERTIFICATE_SUBMITTED;
      readonly sellerId: string;
      readonly sellerCertificationId: string;
      readonly submission: (typeof CERTIFICATE_SUBMISSIONS)[number];
    }
  | {
      readonly kind: typeof ADMIN_PRODUCT_REVISION_SUBMITTED;
      readonly productId: string;
      readonly revisionId: string;
      readonly scope: 'platform' | 'seller';
    }
  | {
      readonly kind: typeof ADMIN_SELLER_FILE_SUBMITTED;
      readonly sellerId: string;
      readonly fileKind: (typeof SELLER_FILE_KINDS)[number];
    }
  | {
      readonly kind: typeof ADMIN_PRICE_HOLD_OPENED;
      readonly recordId: string;
      readonly offerId: string;
      readonly direction: (typeof HOLD_DIRECTIONS)[number];
    }
  | {
      readonly kind: typeof ADMIN_SELLER_REINSTATED_HOLD_REMAINS;
      readonly sellerId: string;
    }
  | {
      readonly kind: typeof ADMIN_DELIVERY_FALLBACK_OVER_CAP;
      readonly sellerOrderId: string;
      readonly sellerId: string;
    }
  | {
      readonly kind: typeof ADMIN_PLATFORM_IMPORT_FINISHED;
      readonly importId: string;
      readonly outcome: (typeof PLATFORM_IMPORT_OUTCOMES)[number];
    }
  | {
      readonly kind: typeof ADMIN_SELLER_REFUND_LIMIT_REACHED;
      readonly sellerId: string;
      readonly limit: (typeof REFUND_LIMIT_KINDS)[number];
    }
  | {
      readonly kind: typeof ADMIN_ASSISTANT_SPEND_CAP_REACHED;
      readonly cap: (typeof ASSISTANT_SPEND_CAPS)[number];
    }
  | {
      readonly kind: typeof ADMIN_AI_IN_HOUSE_ROLLED_BACK;
      readonly task: (typeof AI_IN_HOUSE_ROLLBACK_TASK_CODES)[number];
      readonly stage: (typeof AI_IN_HOUSE_ROLLBACK_STAGE_CODES)[number];
      readonly reason: (typeof AI_IN_HOUSE_ROLLBACK_REASON_CODES)[number];
    }
  | {
      readonly kind: typeof ADMIN_CONNECTION_CHANGED;
      readonly service: (typeof CONNECTION_SERVICE_CODES)[number];
      readonly action: (typeof CONNECTION_ACTION_CODES)[number];
    }
  | {
      readonly kind: typeof ADMIN_LANGUAGE_TURNED_OFF;
      readonly language: (typeof LANGUAGE_CODES)[number];
    }
  | {
      readonly kind: typeof ADMIN_LAW_RULE_RISK;
      readonly rule: (typeof LAW_RULE_CODES)[number];
      readonly decision: (typeof LAW_RULE_DECISIONS)[number];
    }
  | {
      readonly kind: typeof ADMIN_PAGE_SCHEDULE_ALERT;
      readonly pageId: string;
      readonly alert: (typeof PAGE_SCHEDULE_ALERT_CODES)[number];
    }
  | {
      readonly kind: typeof ADMIN_SLIDER_ALERT;
      readonly sliderId: string;
      readonly alert: (typeof SLIDER_ALERT_CODES)[number];
    }
  | {
      readonly kind: typeof ADMIN_CAMPAIGN_BUDGET_ALERT;
      readonly campaignId: string;
      readonly alert: (typeof CAMPAIGN_BUDGET_ALERT_CODES)[number];
    }
  | {
      readonly kind: typeof ADMIN_MAIL_TEXT_CHANGED;
      readonly textId: Id<'MailText'>;
      readonly action: MailTextAction;
    }
  | {
      readonly kind: typeof ADMIN_COMMISSION_CHANGE;
      readonly setting: (typeof COMMISSION_SETTING_CODES)[number];
      readonly decision: (typeof COMMISSION_DECISION_CODES)[number];
    }
  | {
      readonly kind: typeof ADMIN_SELLER_SETTING_CHANGE;
      readonly sellerId: string;
      readonly setting: (typeof PAYOUT_SETTING_CODES)[number];
      readonly decision: (typeof COMMISSION_DECISION_CODES)[number];
    }
  | {
      readonly kind: typeof ADMIN_SELLER_RATE_CHANGE;
      readonly sellerId: string;
      readonly decision: (typeof COMMISSION_DECISION_CODES)[number];
    }
  | {
      readonly kind: typeof ADMIN_WALLET_BOOKS_MISMATCH;
      readonly mismatches: number;
    }
  | {
      readonly kind: typeof ADMIN_WALLET_LIMIT_CHANGED;
      readonly setting: (typeof WALLET_LIMIT_SETTING_CODES)[number];
      readonly news: (typeof WALLET_LIMIT_NEWS_CODES)[number];
    }
  | {
      readonly kind: typeof ADMIN_EMAIL_CODE_CAP;
      readonly share: (typeof EMAIL_CODE_CAP_SHARE_CODES)[number];
      readonly level: (typeof EMAIL_CODE_CAP_LEVEL_CODES)[number];
    }
  | {
      readonly kind: typeof ADMIN_PAYOUT_ACCOUNT_REPORTED;
      readonly sellerId: string;
      readonly news: (typeof PAYOUT_ACCOUNT_REPORT_NEWS_CODES)[number];
    }
  | {
      readonly kind: typeof ADMIN_CANCELS_HELD;
      readonly sellerId: string;
      readonly cause: (typeof CANCELS_HELD_CAUSE_CODES)[number];
    }
  | {
      readonly kind: typeof ADMIN_ORDER_CREDIT_STUCK;
      readonly orderId: string;
      readonly step: (typeof ORDER_CREDIT_STEP_CODES)[number];
    }
  | {
      readonly kind: typeof ADMIN_REVIEW_HELD | typeof ADMIN_REVIEW_REPORTED;
      readonly reviewId: string;
    }
  | {
      readonly kind: typeof ADMIN_SELLER_REVIEW_ALERT;
      readonly sellerId: string;
      readonly alert: (typeof SELLER_REVIEW_ALERT_KINDS)[number];
    }
  | {
      readonly kind: AdminSystemRequestOverdueKind;
      readonly requestId: string;
      readonly number: number;
      readonly ageDays: number;
    };

export interface RecordAdminReviewNoticeInput {
  readonly delivery: EventDelivery;
  readonly item: AdminReviewItem;
}

export type RecordAdminReviewNoticeOutput =
  | { readonly code: 'notices.recorded'; readonly notices: number }
  | { readonly code: 'notices.skipped'; readonly reason: 'revision.not-pending' }
  | { readonly code: 'notices.already-handled' };

export type RecordAdminReviewNoticeFailure = { readonly code: 'access.denied' };

/** The stored params of an item: its ids and enums, never a name. */
function paramsOf(item: AdminReviewItem): Readonly<Record<string, string | number>> {
  switch (item.kind) {
    case ADMIN_SELLER_CERTIFICATE_SUBMITTED:
      return {
        sellerId: item.sellerId,
        sellerCertificationId: item.sellerCertificationId,
        submission: item.submission,
      };
    case ADMIN_PRODUCT_REVISION_SUBMITTED:
      return { productId: item.productId, revisionId: item.revisionId };
    case ADMIN_SELLER_FILE_SUBMITTED:
      return { sellerId: item.sellerId, fileKind: item.fileKind };
    case ADMIN_PRICE_HOLD_OPENED:
      return { recordId: item.recordId, offerId: item.offerId, direction: item.direction };
    case ADMIN_SELLER_REINSTATED_HOLD_REMAINS:
      return { sellerId: item.sellerId };
    case ADMIN_DELIVERY_FALLBACK_OVER_CAP:
      return { sellerOrderId: item.sellerOrderId, sellerId: item.sellerId };
    case ADMIN_PLATFORM_IMPORT_FINISHED:
      return { importId: item.importId, outcome: item.outcome };
    case ADMIN_SELLER_REFUND_LIMIT_REACHED:
      return { sellerId: item.sellerId, limit: item.limit };
    case ADMIN_ASSISTANT_SPEND_CAP_REACHED:
      return { cap: item.cap };
    case ADMIN_AI_IN_HOUSE_ROLLED_BACK:
      return { task: item.task, stage: item.stage, reason: item.reason };
    case ADMIN_LANGUAGE_TURNED_OFF:
      return { language: item.language };
    case ADMIN_LAW_RULE_RISK:
      return { rule: item.rule, decision: item.decision };
    case ADMIN_PAGE_SCHEDULE_ALERT:
      return { pageId: item.pageId, alert: item.alert };
    case ADMIN_SLIDER_ALERT:
      return { sliderId: item.sliderId, alert: item.alert };
    case ADMIN_CAMPAIGN_BUDGET_ALERT:
      return { campaignId: item.campaignId, alert: item.alert };
    case ADMIN_CONNECTION_CHANGED:
      return { service: item.service, action: item.action };
    case ADMIN_MAIL_TEXT_CHANGED:
      return { textId: item.textId, action: item.action };
    case ADMIN_COMMISSION_CHANGE:
      return { setting: item.setting, decision: item.decision };
    case ADMIN_SELLER_SETTING_CHANGE:
      return { sellerId: item.sellerId, setting: item.setting, decision: item.decision };
    case ADMIN_SELLER_RATE_CHANGE:
      return { sellerId: item.sellerId, decision: item.decision };
    case ADMIN_WALLET_BOOKS_MISMATCH:
      return { mismatches: item.mismatches };
    case ADMIN_WALLET_LIMIT_CHANGED:
      return { setting: item.setting, news: item.news };
    case ADMIN_EMAIL_CODE_CAP:
      return { share: item.share, level: item.level };
    case ADMIN_PAYOUT_ACCOUNT_REPORTED:
      return { sellerId: item.sellerId, news: item.news };
    case ADMIN_CANCELS_HELD:
      return { sellerId: item.sellerId, cause: item.cause };
    case ADMIN_ORDER_CREDIT_STUCK:
      return { orderId: item.orderId, step: item.step };
    case ADMIN_REVIEW_HELD:
    case ADMIN_REVIEW_REPORTED:
      return { reviewId: item.reviewId };
    case ADMIN_SELLER_REVIEW_ALERT:
      return { sellerId: item.sellerId, alert: item.alert };
    default:
      // A system request reminder: the request's id, SR number and age; never its note or values.
      return { requestId: item.requestId, number: item.number, ageDays: item.ageDays };
  }
}

/**
 * The admins' review notice (in-app notifications package 3): something now waits in a review
 * queue of the Market, so one admin notice is written, shown to each admin who holds the kind's
 * permission when they read. From the subscriptions on `certification.seller-certification-
 * submitted.v1`, `catalog.product-revision-submitted.v1`, `sellers.business-file-submitted.v1` and
 * `pricing.price-hold-opened.v1`, `commission-payouts.seller-reinstated-hold-remains.v1` and
 * `shipping.delivery-fallback-over-cap.v1`, `ordering.seller-refund-limit-reached.v1`,
 * `assistant.spend-cap-reached.v1`, `settings.ai-in-house-rolled-back.v1`,
 * `settings.connection-changed.v1`,
 * `settings.law-rule-risk-decided.v1`,
 * `languages.language-turned-off.v1`, `storefront.page-schedule-alert.v1`, `storefront.slider-alert.v1`,
 * `marketing.campaign-budget-alert.v1`, `wallet.books-mismatched.v1`,
 * `wallet.limit-changed.v1`,
 * `identity.email-code-cap-alerted.v1` and
 * `payments.payout-account-change-reported.v1`, `payments.payout-account-report-noted.v1`,
 * `ordering.automatic-cancels-held.v1`, `ordering.order-credit-stuck.v1`,
 * `commission-payouts.market-commission-decided.v1`, `commission-payouts.seller-setting-decided.v1`. A product revision makes a notice only while it is still
 * pending (a seller revision may publish at once, and a platform one is the admins' own); this is
 * read through catalog before the unit. Written in the inbox unit, so a repeated delivery adds
 * nothing; the Market's oldest admin notices of the same kind beyond the cap leave in the same
 * unit (a cap per kind, so a flood of one queue never pushes another queue's notices out). Rule `system`.
 */
export class RecordAdminReviewNotice extends UseCase<
  RecordAdminReviewNoticeInput,
  RecordAdminReviewNoticeOutput,
  RecordAdminReviewNoticeFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'notifications.record-admin-review-notice',
    rule: { kind: 'system' },
  };

  readonly #logger = new Logger('RecordAdminReviewNotice');

  constructor(
    gate: UseCaseGate,
    private readonly deps: InAppNoticeDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: RecordAdminReviewNoticeInput,
  ): Promise<Result<RecordAdminReviewNoticeOutput, RecordAdminReviewNoticeFailure>> {
    const { item } = input;
    let pending = true;
    if (item.kind === ADMIN_PRODUCT_REVISION_SUBMITTED) {
      if (item.scope === 'platform') pending = false;
      else {
        // Read before the unit (P 3.1 row 5): the product is catalog's, through its facade.
        const revisionId = item.revisionId as Id<'ProductRevision'>;
        const answer = await this.deps.catalog.pendingProductRevisions(context, [
          { productId: item.productId as Id<'Product'>, revisionId },
        ]);
        if (!answer.ok) {
          if (answer.error.code === 'access.denied') return err({ code: 'access.denied' });
          throw new Error(
            `admin-review-notice: the revision could not be read: ${answer.error.code}`,
          );
        }
        pending = answer.value.has(revisionId);
      }
    }
    let output: RecordAdminReviewNoticeOutput;
    if (!pending) {
      const marked = await this.deps.unitOfWork.runOnce(context.market, input.delivery, () =>
        Promise.resolve(ok(undefined)),
      );
      if (!marked.ok) throw new Error('admin-review-notice: the inbox unit failed');
      output = marked.value.handled
        ? { code: 'notices.skipped', reason: 'revision.not-pending' }
        : { code: 'notices.already-handled' };
    } else {
      const notice = {
        id: this.deps.ids.next<'InAppNotice'>(),
        owner: { audience: 'admin' as const },
        kind: item.kind,
        params: paramsOf(item),
        createdAt: this.deps.clock.now(),
      };
      const written = await this.deps.unitOfWork.runOnce(
        context.market,
        input.delivery,
        async () => {
          await this.deps.notices.add(context.market, [notice]);
          await this.deps.notices.trim(
            context.market,
            { audience: 'admin' },
            ADMIN_NOTICES_PER_MARKET,
            notice.kind,
          );
          return ok(1);
        },
      );
      if (!written.ok) throw new Error('admin-review-notice: the inbox unit failed');
      output = written.value.handled
        ? { code: 'notices.recorded', notices: written.value.value }
        : { code: 'notices.already-handled' };
    }
    // Ids and codes only.
    this.#logger.log({
      msg: `notifications.${output.code}`,
      kind: item.kind,
      ...('notices' in output ? { notices: output.notices } : {}),
      ...('reason' in output ? { reason: output.reason } : {}),
      eventId: input.delivery.eventId,
      attempt: input.delivery.attempt,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
    return ok(output);
  }
}
