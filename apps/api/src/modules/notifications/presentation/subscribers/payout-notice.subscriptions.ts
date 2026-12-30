import {
  subscription,
  type RegisteredSubscription,
} from '../../../../platform/events/event-subscriptions';
import {
  CategoryDifferenceDecided,
  MarketCommissionDecided,
  PayoutTermsChanged,
  SELLER_RATE_SETTING,
  SellerReinstatedHoldRemains,
  SellerSettingDecided,
} from '../../../commission-payouts';
import type { RecordAdminReviewNotice } from '../../application/use-cases/record-admin-review-notice.use-case';
import type { RecordSellerNotice } from '../../application/use-cases/record-seller-notice.use-case';
import {
  ADMIN_COMMISSION_CHANGE,
  ADMIN_SELLER_REINSTATED_HOLD_REMAINS,
  ADMIN_SELLER_RATE_CHANGE,
  ADMIN_SELLER_SETTING_CHANGE,
  SELLER_PAYOUT_TERMS_CHANGED,
} from '../../domain/in-app-notice';

/** The subscriber names: also the `handler` of `notifications.inbox`. */
export const SELLER_PAYOUT_TERMS_NOTICE_SUBSCRIBER = 'notifications.seller-payout-terms-notice';
export const ADMIN_REINSTATED_HOLD_NOTICE_SUBSCRIBER = 'notifications.admin-reinstated-hold-notice';
export const ADMIN_COMMISSION_CHANGE_NOTICE_SUBSCRIBER =
  'notifications.admin-commission-change-notice';
export const ADMIN_CATEGORY_DIFFERENCE_NOTICE_SUBSCRIBER =
  'notifications.admin-category-difference-notice';
export const ADMIN_SELLER_SETTING_NOTICE_SUBSCRIBER = 'notifications.admin-seller-setting-notice';

/**
 * Notifications' subscriptions for the payout run (package 6d). `payout-terms-changed`
 * is not published any more: its subscription serves the events still waiting at a release; a reinstated seller whose payouts stay on hold
 * becomes one admin notice (it replaces the log line `note-seller-reinstated` wrote before); a decision
 * about the Market's commission, a category's difference or one seller's terms, and its start, become one admin notice (ADR-0077);
 * what sellers are told is the job `notifications.commission-change-notices`. Ids and codes
 * only: no amounts, no reasons. A refusal throws, so the delivery is retried and, after its last
 * attempt, dead-lettered with an alert.
 */
export function payoutNoticeSubscriptions(
  sellerNotice: RecordSellerNotice,
  adminNotice: RecordAdminReviewNotice,
): RegisteredSubscription[] {
  return [
    subscription({
      name: SELLER_PAYOUT_TERMS_NOTICE_SUBSCRIBER,
      event: PayoutTermsChanged,
      handle: async (event, delivery, context) => {
        const result = await sellerNotice.execute(context, {
          delivery,
          item: {
            kind: SELLER_PAYOUT_TERMS_CHANGED,
            owner: { by: 'seller', sellerId: event.payload.sellerId },
            params: {},
          },
        });
        if (!result.ok) {
          throw new Error(`${SELLER_PAYOUT_TERMS_NOTICE_SUBSCRIBER} refused: ${result.error.code}`);
        }
      },
    }),
    subscription({
      name: ADMIN_REINSTATED_HOLD_NOTICE_SUBSCRIBER,
      event: SellerReinstatedHoldRemains,
      handle: async (event, delivery, context) => {
        const result = await adminNotice.execute(context, {
          delivery,
          item: { kind: ADMIN_SELLER_REINSTATED_HOLD_REMAINS, sellerId: event.payload.sellerId },
        });
        if (!result.ok) {
          throw new Error(
            `${ADMIN_REINSTATED_HOLD_NOTICE_SUBSCRIBER} refused: ${result.error.code}`,
          );
        }
      },
    }),
    subscription({
      name: ADMIN_COMMISSION_CHANGE_NOTICE_SUBSCRIBER,
      event: MarketCommissionDecided,
      handle: async (event, delivery, context) => {
        const { setting, decision } = event.payload;
        const result = await adminNotice.execute(context, {
          delivery,
          item: { kind: ADMIN_COMMISSION_CHANGE, setting, decision },
        });
        if (!result.ok) {
          throw new Error(
            `${ADMIN_COMMISSION_CHANGE_NOTICE_SUBSCRIBER} refused: ${result.error.code}`,
          );
        }
      },
    }),
    subscription({
      name: ADMIN_CATEGORY_DIFFERENCE_NOTICE_SUBSCRIBER,
      event: CategoryDifferenceDecided,
      handle: async (event, delivery, context) => {
        const { decision } = event.payload;
        const result = await adminNotice.execute(context, {
          delivery,
          item: { kind: ADMIN_COMMISSION_CHANGE, setting: 'category-difference', decision },
        });
        if (!result.ok) {
          throw new Error(
            `${ADMIN_CATEGORY_DIFFERENCE_NOTICE_SUBSCRIBER} refused: ${result.error.code}`,
          );
        }
      },
    }),
    subscription({
      name: ADMIN_SELLER_SETTING_NOTICE_SUBSCRIBER,
      event: SellerSettingDecided,
      handle: async (event, delivery, context) => {
        const { sellerId, setting, decision } = event.payload;
        const result = await adminNotice.execute(context, {
          delivery,
          item:
            setting === SELLER_RATE_SETTING
              ? { kind: ADMIN_SELLER_RATE_CHANGE, sellerId, decision }
              : { kind: ADMIN_SELLER_SETTING_CHANGE, sellerId, setting, decision },
        });
        if (!result.ok) {
          throw new Error(
            `${ADMIN_SELLER_SETTING_NOTICE_SUBSCRIBER} refused: ${result.error.code}`,
          );
        }
      },
    }),
  ];
}
