import type { Id, Temporal } from '@mondapac/shared-kernel';
import type { Reward } from '../domain/calculation/types';
import type { DisplayStatus } from '../domain/display-status';
import type { GoodsTargets } from '../domain/goods-target';
import type { PackDate } from '../domain/pack-date';
import type { PromotionHours } from '../domain/promotion-hours';
import type {
  BundleItemDraft,
  Funding,
  PausedBy,
  PromotionRecord,
  PromotionStatus,
  CreatableType,
  SegmentKind,
  TierDraft,
} from '../domain/promotion';
import type { ReviewRejection } from '../domain/review-rejection';
import type { UsageRecord } from './ports/promotion.repository';

// What the use cases answer. Amounts stay bigint here; the presentation layer writes them as digit
// strings (ADR-0007). A Viewer's view carries usage counts only.

interface Common extends GoodsTargets {
  readonly id: Id<'Promotion'>;
  readonly type: CreatableType;
  readonly status: PromotionStatus;
  readonly name: string;
  readonly funding: Funding;
  readonly ownerSellerId: Id<'Seller'> | null;
  readonly combinable: boolean;
  readonly code: string | null;
  readonly startsAt: Temporal.Instant;
  readonly endsAt: Temporal.Instant | null;
  /** The hours and weekdays it runs in, and whose clock they are on; null for any time. */
  readonly hours: PromotionHours | null;
  readonly testMode: boolean;
  readonly reward: Reward;
  readonly currency: string;
  readonly minSpendMinor: bigint | null;
  readonly maxTotalUses: number | null;
  readonly maxUsesPerCustomer: number | null;
  readonly sellerIds: readonly Id<'Seller'>[];
  readonly zones: readonly string[];
  /** TIERED_CART: lowest threshold first; empty for any other type. */
  readonly tiers: readonly TierDraft[];
  readonly buyQty: number | null;
  readonly getQty: number | null;
  /** GIFT_WITH_PURCHASE: the free product (`getQty` units; `reward` is their highest price). */
  readonly giftProductId: Id<'Product'> | null;
  readonly groupQty: number | null;
  readonly bundleItems: readonly BundleItemDraft[];
  readonly maxRepeatsPerOrder: number | null;
  /** FLASH_SALE: the limit of units, the zone the window was written in, and the date on the pack. */
  readonly flash: {
    readonly unitLimit: number;
    readonly timeZone: string;
    readonly packDate: PackDate | null;
  } | null;
  /** CUSTOMER_GROUP: the segment (DELIVERY_ZONE uses `zones`). */
  readonly segment: {
    readonly kind: SegmentKind;
    readonly minDaysSinceLastOrder: number | null;
    /** MANUAL_GROUP: the manual customer group. */
    readonly groupId: string | null;
  } | null;
  /** REFERRAL: the credit of the new customer (`reward.amount` is the referrer's). */
  readonly refereeRewardMinor: bigint | null;
  readonly createdAt: Temporal.Instant;
  readonly updatedAt: Temporal.Instant;
}

/** The Viewer's list row: how often a promotion was used, and no cost, budget or share. */
export interface PromotionUsageView extends Common {
  readonly usesCount: number;
}

/** The full view for `promotions.promotion.manage`: terms, budget and the money used. */
export interface PromotionView extends Common {
  readonly platformSplitBps: number | null;
  readonly specialCampaign: boolean;
  readonly priorApproved: boolean;
  readonly pausedBy: PausedBy | null;
  readonly capMinor: bigint | null;
  readonly maxPerOrderMinor: bigint | null;
  readonly budgetMinor: bigint | null;
  readonly usage: UsageRecord;
}

/** A platform promotion's wait for a second admin, as the caller sees it. */
export interface PromotionApprovalView {
  readonly id: Id<'PromotionApproval'>;
  /** The most one buyer can get from it, and the limit of one promotion. */
  readonly worthMinor: bigint;
  readonly limitMinor: bigint;
  /** The same with the other promotions of the admin who made it, and the limit of all together. */
  readonly togetherMinor: bigint;
  readonly togetherLimitMinor: bigint;
  /** The larger budget that waits while the promotion runs on; null when the promotion waits. */
  readonly raisedBudgetMinor: bigint | null;
  readonly requestedAt: Temporal.Instant;
  /** Who asked, as identity lets the caller see it; null when it cannot be read. */
  readonly requestedByLabel: string | null;
  /** The caller made or changed it since it was approved last, so somebody else has to decide. */
  readonly isOwnRequest: boolean;
}

/** One promotion as the admin page shows it: what its state reads as now, and whose it is. */
export interface PromotionDetailView extends PromotionView {
  readonly displayStatus: DisplayStatus;
  /** Null: the platform's own. The store name is null when it cannot be read. */
  readonly seller: { readonly id: Id<'Seller'>; readonly storeName: string | null } | null;
  /** The entry of the review queue that waits for a decision on it, if there is one. */
  readonly openReviewId: Id<'PromotionReview'> | null;
  /** What it waits for a second admin with, if it does. */
  readonly openApproval: PromotionApprovalView | null;
  /** Why an admin rejected it; null when it was not, or before reasons were kept. */
  readonly rejection: ReviewRejection | null;
}

/** A seller's view of its own promotion: its own money, never the platform's share. */
export interface OwnPromotionView extends Common {
  readonly pausedBy: PausedBy | null;
  readonly capMinor: bigint | null;
  readonly maxPerOrderMinor: bigint | null;
  readonly budgetMinor: bigint | null;
  readonly usesCount: number;
  readonly spentMinor: bigint;
  /** Why an admin rejected it, in the admin's words too; null when it was not. */
  readonly rejection: ReviewRejection | null;
}

/** One of the seller's own promotions as its page shows it: what its state reads as now. */
export interface OwnPromotionDetailView extends OwnPromotionView {
  readonly displayStatus: DisplayStatus;
}

const ZERO_USAGE: UsageRecord = {
  usesCount: 0,
  spentMinor: 0n,
  sellerShareMinor: 0n,
  platformShareMinor: 0n,
};

function common(record: PromotionRecord): Common {
  return {
    id: record.id,
    type: record.type,
    status: record.status,
    name: record.name,
    funding: record.funding,
    ownerSellerId: record.ownerSellerId,
    combinable: record.combinable,
    code: record.code,
    startsAt: record.startsAt,
    endsAt: record.endsAt,
    hours: record.hours,
    testMode: record.testMode,
    reward: record.reward,
    currency: record.currency,
    minSpendMinor: record.minSpendMinor,
    maxTotalUses: record.maxTotalUses,
    maxUsesPerCustomer: record.maxUsesPerCustomer,
    productIds: record.productIds,
    categoryIds: record.categoryIds,
    brandIds: record.brandIds,
    collectionIds: record.collectionIds,
    sellerIds: record.sellerIds,
    zones: record.zones,
    tiers: record.tiers,
    buyQty: record.buyQty,
    getQty: record.getQty,
    giftProductId: record.giftProductId,
    groupQty: record.groupQty,
    bundleItems: record.bundleItems,
    maxRepeatsPerOrder: record.maxRepeatsPerOrder,
    flash:
      record.flashUnitLimit === null || record.flashTimeZone === null
        ? null
        : {
            unitLimit: record.flashUnitLimit,
            timeZone: record.flashTimeZone,
            packDate: record.packDate,
          },
    segment:
      record.segmentKind === null
        ? null
        : {
            kind: record.segmentKind,
            minDaysSinceLastOrder: record.segmentMinDays,
            groupId: record.segmentGroupId,
          },
    refereeRewardMinor: record.refereeRewardMinor,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

export const usageViewOf = (
  record: PromotionRecord,
  usage: UsageRecord | undefined,
): PromotionUsageView => ({ ...common(record), usesCount: (usage ?? ZERO_USAGE).usesCount });

export const promotionViewOf = (
  record: PromotionRecord,
  usage: UsageRecord | undefined,
): PromotionView => ({
  ...common(record),
  platformSplitBps: record.platformSplitBps,
  specialCampaign: record.specialCampaign,
  priorApproved: record.priorApproved,
  pausedBy: record.pausedBy,
  capMinor: record.capMinor,
  maxPerOrderMinor: record.maxPerOrderMinor,
  budgetMinor: record.budgetMinor,
  usage: usage ?? ZERO_USAGE,
});

export const ownViewOf = (
  record: PromotionRecord,
  usage: UsageRecord | undefined,
  rejection: ReviewRejection | null = null,
): OwnPromotionView => ({
  ...common(record),
  pausedBy: record.pausedBy,
  capMinor: record.capMinor,
  maxPerOrderMinor: record.maxPerOrderMinor,
  budgetMinor: record.budgetMinor,
  usesCount: (usage ?? ZERO_USAGE).usesCount,
  // A seller-funded promotion's spend is the seller's own money.
  spentMinor: (usage ?? ZERO_USAGE).spentMinor,
  rejection,
});
