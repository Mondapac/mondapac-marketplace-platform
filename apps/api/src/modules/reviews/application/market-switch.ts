import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import {
  REVIEWS_BODY_MAX_CODE,
  REVIEWS_CHECKS,
  REVIEWS_DAILY_CAP_CODE,
  REVIEWS_EDIT_WINDOW_CODE,
  REVIEWS_EMERGENCY_STOP_CODE,
  REVIEWS_PRODUCT_REVIEWS_CODE,
  REVIEWS_PUBLISH_MODE_CODE,
  REVIEWS_PUBLISH_MODE_VALUES,
  REVIEWS_REPEATED_CHAR_RUN_CODE,
  REVIEWS_REPEATED_WORD_SHARE_CODE,
  REVIEWS_REPLY_EDIT_WINDOW_CODE,
  REVIEWS_REPLY_MAX_CODE,
  REVIEWS_REVIEW_WINDOW_CODE,
  REVIEWS_SELLER_RATINGS_CODE,
  REVIEWS_SELLER_REPLY_CODE,
  REVIEWS_SELLER_REPORT_CODE,
  REVIEWS_HIDE_DISPUTED_ILLNESS_CODE,
  REVIEWS_DISPUTED_ILLNESS_HOURS_CODE,
  REVIEWS_STATUS_CODE,
  REVIEWS_TITLE_MAX_CODE,
  REVIEWS_ANONYMOUS_CODE,
  REVIEWS_ARRIVED_REASONS,
  REVIEWS_BODY_MIN_CODE,
  REVIEWS_PICKUP_ORDERS_CODE,
  REVIEWS_QUESTION_ARRIVED_OK_CODE,
  REVIEWS_QUESTION_AS_DESCRIBED_CODE,
  REVIEWS_REFUNDED_ORDERS_CODE,
  REVIEWS_TEAM_GROUP_CODE,
  REVIEWS_TEAM_GROUP_NONE,
  REVIEWS_TEXT_MODE_CODE,
  REVIEWS_TEXT_MODE_VALUES,
  REVIEWS_TITLE_MIN_CODE,
  REVIEWS_TITLE_MODE_CODE,
  REVIEWS_TITLE_MODE_VALUES,
  reviewsArrivedReasonCode,
  reviewsCheckCode,
  REVIEWS_BUYER_REPORT_CODE,
  REVIEWS_BUYER_REPORT_REASONS,
  REVIEWS_BUYER_REPORT_THRESHOLD_CODE,
  reviewsBuyerReportReasonCode,
  REVIEWS_QUICK_TAGS,
  REVIEWS_QUICK_TAGS_CODE,
  REVIEWS_QUICK_TAGS_MAX_CODE,
  reviewsQuickTagCode,
  REVIEWS_PHOTOS_CODE,
  REVIEWS_PHOTOS_MAX_CODE,
} from '../../settings';
import { adminAccountId, buyerAccountId } from './caller';
import type { PublishMode, ReviewsSettings } from './ports/reviews-policy';
import type { ReviewsDependencies } from './reviews-dependencies';

// The Market's live review settings (reviews v2 phase 0), kept by the settings module and read
// through its facade: the status, the emergency stop, the windows and lengths, the publish mode,
// the automatic checks and the seller tools, laid over Market config (the initial values). This is
// the one place every read and write of reviews asks whether it may run.

/** A read shows what exists; a write adds or changes a review, rating, reply, report or vote. */
export type ReviewsPurpose = 'read' | 'write';

type SwitchFailure =
  { readonly code: 'reviews.disabled' } | { readonly code: 'reviews.unavailable' };

const DISABLED = err({ code: 'reviews.disabled' } as const);

function oneOf<T extends string>(stored: string | undefined, values: readonly T[], initial: T): T {
  return stored !== undefined && (values as readonly string[]).includes(stored)
    ? (stored as T)
    : initial;
}

function whole(stored: string | undefined, initial: number): number {
  if (stored === undefined) return initial;
  const value = Number(stored);
  return Number.isSafeInteger(value) ? value : initial;
}

/** Config with the stored live values laid over it (a stored value is one its definition allows). */
export function liveSettings(
  base: ReviewsSettings,
  stored: Readonly<Record<string, string>>,
): ReviewsSettings {
  const on = (code: string, initial: boolean) =>
    stored[code] === undefined ? initial : stored[code] === 'on';
  const mode = stored[REVIEWS_PUBLISH_MODE_CODE];
  const checks = REVIEWS_CHECKS.filter((check) => stored[reviewsCheckCode(check)] !== 'off');
  const share = stored[REVIEWS_REPEATED_WORD_SHARE_CODE];
  return {
    ...base,
    status: stored[REVIEWS_STATUS_CODE] === 'read-only' ? 'read-only' : base.status,
    productReviews: on(REVIEWS_PRODUCT_REVIEWS_CODE, base.productReviews),
    sellerRatings: on(REVIEWS_SELLER_RATINGS_CODE, base.sellerRatings),
    publishMode:
      mode !== undefined && (REVIEWS_PUBLISH_MODE_VALUES as readonly string[]).includes(mode)
        ? (mode as PublishMode)
        : base.publishMode,
    sellerReply: on(REVIEWS_SELLER_REPLY_CODE, base.sellerReply),
    sellerReport: on(REVIEWS_SELLER_REPORT_CODE, base.sellerReport),
    hideDisputedIllness: on(REVIEWS_HIDE_DISPUTED_ILLNESS_CODE, base.hideDisputedIllness),
    disputedIllnessCheckHours: whole(
      stored[REVIEWS_DISPUTED_ILLNESS_HOURS_CODE],
      base.disputedIllnessCheckHours,
    ),
    buyerReport: on(REVIEWS_BUYER_REPORT_CODE, base.buyerReport),
    buyerReportThreshold: whole(
      stored[REVIEWS_BUYER_REPORT_THRESHOLD_CODE],
      base.buyerReportThreshold,
    ),
    buyerReportReasons: REVIEWS_BUYER_REPORT_REASONS.filter((reason) =>
      on(reviewsBuyerReportReasonCode(reason), base.buyerReportReasons.includes(reason)),
    ),
    // Quick tags off offers none; on, each tag that is not switched off.
    quickTags: on(REVIEWS_QUICK_TAGS_CODE, base.quickTags.length > 0)
      ? REVIEWS_QUICK_TAGS.filter((tag) =>
          on(reviewsQuickTagCode(tag), base.quickTags.includes(tag)),
        )
      : [],
    quickTagsMax: whole(stored[REVIEWS_QUICK_TAGS_MAX_CODE], base.quickTagsMax),
    photos: on(REVIEWS_PHOTOS_CODE, base.photos),
    photosMax: whole(stored[REVIEWS_PHOTOS_MAX_CODE], base.photosMax),
    reviewWindowDays: whole(stored[REVIEWS_REVIEW_WINDOW_CODE], base.reviewWindowDays),
    editWindowDays: whole(stored[REVIEWS_EDIT_WINDOW_CODE], base.editWindowDays),
    maxSubmissionsPerAccountPerDay: whole(
      stored[REVIEWS_DAILY_CAP_CODE],
      base.maxSubmissionsPerAccountPerDay,
    ),
    titleMaxLength: whole(stored[REVIEWS_TITLE_MAX_CODE], base.titleMaxLength),
    bodyMaxLength: whole(stored[REVIEWS_BODY_MAX_CODE], base.bodyMaxLength),
    replyEditWindowDays: whole(stored[REVIEWS_REPLY_EDIT_WINDOW_CODE], base.replyEditWindowDays),
    replyMaxLength: whole(stored[REVIEWS_REPLY_MAX_CODE], base.replyMaxLength),
    titleMode: oneOf(stored[REVIEWS_TITLE_MODE_CODE], REVIEWS_TITLE_MODE_VALUES, base.titleMode),
    textMode: oneOf(stored[REVIEWS_TEXT_MODE_CODE], REVIEWS_TEXT_MODE_VALUES, base.textMode),
    titleMinLength: whole(stored[REVIEWS_TITLE_MIN_CODE], base.titleMinLength),
    bodyMinLength: whole(stored[REVIEWS_BODY_MIN_CODE], base.bodyMinLength),
    refundedOrders: on(REVIEWS_REFUNDED_ORDERS_CODE, base.refundedOrders),
    pickupOrders: on(REVIEWS_PICKUP_ORDERS_CODE, base.pickupOrders),
    anonymous: on(REVIEWS_ANONYMOUS_CODE, base.anonymous),
    askAsDescribed: on(REVIEWS_QUESTION_AS_DESCRIBED_CODE, base.askAsDescribed),
    askArrivedOk: on(REVIEWS_QUESTION_ARRIVED_OK_CODE, base.askArrivedOk),
    arrivedReasons: REVIEWS_ARRIVED_REASONS.filter((reason) =>
      on(reviewsArrivedReasonCode(reason), base.arrivedReasons.includes(reason)),
    ),
    textRules: {
      ...base.textRules,
      // The check codes are the text signals, one for one.
      checks,
      repeatedCharRun: whole(
        stored[REVIEWS_REPEATED_CHAR_RUN_CODE],
        base.textRules.repeatedCharRun,
      ),
      // The setting is a whole percent; the rule is basis points.
      repeatedWordShareBps:
        share === undefined ? base.textRules.repeatedWordShareBps : whole(share, 0) * 100,
    },
  };
}

/**
 * Who meets reviews while the status is `internal`: a platform admin (not acting as anyone), the
 * Market's system actor (jobs), and a buyer in the team customer group (`reviews-team-group`; none
 * set: no buyer). A store, a guest and any other buyer meet `off`.
 */
async function isTeamCaller(
  deps: Pick<ReviewsDependencies, 'team'>,
  context: CallContext,
  stored: Readonly<Record<string, string>>,
): Promise<boolean> {
  if (context.actor.kind === 'system' || adminAccountId(context) !== null) return true;
  if (buyerAccountId(context) === null) return false;
  const group = stored[REVIEWS_TEAM_GROUP_CODE] ?? REVIEWS_TEAM_GROUP_NONE;
  if (group === REVIEWS_TEAM_GROUP_NONE) return false;
  try {
    return await deps.team.isTeam(context, group);
  } catch {
    return false;
  }
}

/**
 * The Market's review settings when the caller may go on. No settings in Market config, or live
 * settings that cannot be read, is `reviews.unavailable` (fail closed: an outage is not the
 * Market's choice). `reviews.disabled` while the emergency stop is on, the status is `off` (the
 * default, no row), the status is `internal` and the caller is not a team account, or the status
 * is `read-only` and this is a write. Reads the live settings through the settings facade in its
 * own unit, so call it before a read-write unit of the use case opens, never inside one.
 */
export async function activeSettings(
  deps: Pick<ReviewsDependencies, 'policy' | 'settings' | 'team'>,
  context: CallContext,
  purpose: ReviewsPurpose = 'read',
): Promise<Result<ReviewsSettings, SwitchFailure>> {
  const base = deps.policy.settings(context.market);
  if (base === null) return err({ code: 'reviews.unavailable' });
  const stored = await deps.settings.read(context);
  if (stored === null) return err({ code: 'reviews.unavailable' });
  if (stored[REVIEWS_EMERGENCY_STOP_CODE] === 'on') return DISABLED;
  const status = stored[REVIEWS_STATUS_CODE] ?? 'off';
  if (status === 'off') return DISABLED;
  if (status === 'internal') {
    if (!(await isTeamCaller(deps, context, stored))) return DISABLED;
  } else if (status !== 'on' && status !== 'read-only') {
    return DISABLED;
  }
  const settings = liveSettings(base, stored);
  if (purpose === 'write' && settings.status === 'read-only') return DISABLED;
  return ok(settings);
}
