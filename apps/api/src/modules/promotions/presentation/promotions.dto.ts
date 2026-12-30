import type { PreviewResult } from '../application/use-cases/preview-quote.use-case';
import type { PromotionFormOptions } from '../application/use-cases/view-promotion-form-options.use-case';
import type { FreeDeliveryView } from '../application/use-cases/view-free-delivery-settings.use-case';
import type { UpcomingCashbackView } from '../application/use-cases/view-my-upcoming-cashback.use-case';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type { CalculationOutput } from '../domain/calculation/types';
import type { CreditPage } from '../application/use-cases/list-promotion-credits.use-case';
import type { UsagePage } from '../application/use-cases/list-customer-promotion-usages.use-case';
import { REDEMPTION_STATUSES, RELEASE_REASONS } from '../domain/redemption';
import type { AppliedReferral } from '../application/use-cases/apply-referral-code.use-case';
import type { MyReferralView } from '../application/use-cases/view-my-referral.use-case';
import type { ReceivedInviteView } from '../application/use-cases/view-received-invite.use-case';
import type { ReferralOfferView } from '../application/use-cases/view-referral-offer.use-case';
import { REJECTION_NOTE_MAX, REJECTION_REASONS } from '../domain/review-rejection';
import { PROMOTIONS_STATUSES } from '../domain/market-status';
import { BUDGET_LEVELS, DISPLAY_STATUSES, budgetUseOf } from '../domain/display-status';
import { ACTIVITY_KINDS } from '../domain/activity-kind';
import { CREATABLE_TYPES, FUNDINGS, PROMOTION_STATUSES, SEGMENT_KINDS } from '../domain/promotion';
import { PACK_DATE_KINDS } from '../domain/pack-date';
import { clockText, isWholeDay } from '../domain/promotion-hours';
import type { CampaignMembers } from '../application/use-cases/view-campaign-members.use-case';
import type {
  PromotionsPage,
  PromotionUsageView,
} from '../application/use-cases/list-promotions.use-case';
import type { ActivityPage } from '../application/use-cases/view-promotion-activity.use-case';
import type { FirstOrderView } from '../application/use-cases/view-first-order-settings.use-case';
import type { ReviewItem } from '../application/use-cases/list-promotion-reviews.use-case';
import type { SettingsView } from '../application/use-cases/view-promotions-settings.use-case';
import type { PromotionView } from '../application/use-cases/list-promotions-full.use-case';
import type { PromotionDetailView } from '../application/use-cases/view-promotion.use-case';
import type { OwnPromotionView } from '../application/use-cases/list-own-promotions.use-case';
import type { SellerCampaignView } from '../application/use-cases/list-seller-campaigns.use-case';
import type { SellerPayoutPreviewView } from '../application/use-cases/preview-seller-payout.use-case';

// Bodies of the promotions routes. Amounts are digit strings of minor units in the Market's
// currency (ADR-0007); instants are ISO strings; ids are UUIDs. A Viewer's body carries usage
// counts only.

const iso = (instant: { toString(): string }): string => instant.toString();
const isoOrNull = (instant: { toString(): string } | null): string | null =>
  instant === null ? null : instant.toString();
const minor = (value: bigint): string => value.toString();
const minorOrNull = (value: bigint | null): string | null =>
  value === null ? null : value.toString();

export class RewardBody {
  @ApiProperty({
    enum: ['PERCENT', 'FIXED'],
  })
  kind!: string;
  @ApiProperty({
    nullable: true,
    type: Number,
    description: 'Basis points (10000 is 100 %) for PERCENT.',
  })
  bps!: number | null;
  @ApiProperty({ nullable: true, type: String, description: 'Minor units for FIXED.' })
  amountMinor!: string | null;
}

export class TierBody {
  @ApiProperty({
    type: String,
    description: 'Goods amount, minor units, from which the tier applies.',
  })
  thresholdMinor!: string;
  @ApiProperty({ type: RewardBody }) reward!: RewardBody;
}

export class BundleItemBody {
  @ApiProperty({ format: 'uuid' }) productId!: string;
  @ApiProperty({ description: 'Units of the product in one set.' }) quantity!: number;
}

export class PackDateBody {
  @ApiProperty({ enum: [...PACK_DATE_KINDS] }) kind!: string;
  @ApiProperty({ format: 'date', description: 'The day on the pack, `YYYY-MM-DD`.' }) date!: string;
}

export class FlashBody {
  @ApiProperty({ description: 'The units the sale may sell in all.' }) unitLimit!: number;
  @ApiProperty({
    description: 'The IANA zone of the owning party, in which the window was written.',
  })
  timeZone!: string;
  @ApiProperty({
    type: PackDateBody,
    nullable: true,
    description: 'A near-expiry sale: the date on the pack of its units. Null for any other sale.',
  })
  packDate!: PackDateBody | null;
}

export class HoursBody {
  @ApiProperty({ type: [Number], description: 'ISO weekdays: Monday 1 to Sunday 7.' })
  weekdays!: number[];
  @ApiProperty({ nullable: true, type: String, description: '`HH:mm`; null for the whole day.' })
  from!: string | null;
  @ApiProperty({
    nullable: true,
    type: String,
    description:
      '`HH:mm`, not itself included; `00:00` is the end of the day. Earlier than `from`: the ' +
      'hours run past midnight and belong to the weekday they start on.',
  })
  until!: string | null;
  @ApiProperty({
    description: "Whose clock it is, an IANA zone: the seller's own, or the Market's.",
  })
  timeZone!: string;
}

export class SegmentBody {
  @ApiProperty({
    enum: [...SEGMENT_KINDS],
  })
  kind!: string;
  @ApiProperty({
    nullable: true,
    type: Number,
    description: 'RETURNING_CUSTOMER, SELLER_RETURNING: whole days since the last order.',
  })
  minDaysSinceLastOrder!: number | null;
  @ApiProperty({
    nullable: true,
    type: String,
    format: 'uuid',
    description: 'MANUAL_GROUP: the manual customer group (customers module).',
  })
  groupId!: string | null;
}

class PromotionCommonBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ enum: [...CREATABLE_TYPES] }) type!: string;
  @ApiProperty({ enum: [...PROMOTION_STATUSES] }) status!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ enum: [...FUNDINGS] }) funding!: string;
  @ApiProperty({ format: 'uuid', nullable: true, type: String }) ownerSellerId!: string | null;
  @ApiProperty() combinable!: boolean;
  @ApiProperty({ nullable: true, type: String }) code!: string | null;
  @ApiProperty({ format: 'date-time' }) startsAt!: string;
  @ApiProperty({ format: 'date-time', nullable: true, type: String }) endsAt!: string | null;
  @ApiProperty({
    nullable: true,
    type: HoursBody,
    description: 'The hours and weekdays it runs in; null for any time between its dates.',
  })
  hours!: HoursBody | null;
  @ApiProperty() testMode!: boolean;
  @ApiProperty({ type: RewardBody }) reward!: RewardBody;
  @ApiProperty() currency!: string;
  @ApiProperty({ nullable: true, type: String }) minSpendMinor!: string | null;
  @ApiProperty({ nullable: true, type: Number }) maxTotalUses!: number | null;
  @ApiProperty({ nullable: true, type: Number }) maxUsesPerCustomer!: number | null;
  @ApiProperty({ type: [String], description: 'Empty is any product.' }) productIds!: string[];
  @ApiProperty({
    type: [String],
    description:
      'Categories, each with every category below it. A promotion names one kind of goods: ' +
      'products, categories, brands or collections.',
  })
  categoryIds!: string[];
  @ApiProperty({ type: [String], description: 'Brands.' }) brandIds!: string[];
  @ApiProperty({
    type: [String],
    description: 'Showcases with hand-picked products: their published list.',
  })
  collectionIds!: string[];
  @ApiProperty({ type: [String], description: 'Empty is any seller.' }) sellerIds!: string[];
  @ApiProperty({ type: [String], description: 'Empty is any delivery zone.' }) zones!: string[];
  @ApiProperty({ type: [TierBody], description: 'TIERED_CART only, lowest threshold first.' })
  tiers!: TierBody[];
  @ApiProperty({ nullable: true, type: Number, description: 'BUY_X_GET_Y: units to buy.' })
  buyQty!: number | null;
  @ApiProperty({
    nullable: true,
    type: Number,
    description: 'BUY_X_GET_Y: cheapest units rewarded. GIFT_WITH_PURCHASE: free units.',
  })
  getQty!: number | null;
  @ApiProperty({
    nullable: true,
    type: String,
    format: 'uuid',
    description:
      'GIFT_WITH_PURCHASE: the free product. `minSpendMinor` earns it and `reward.amountMinor` is ' +
      'the highest list price one gift unit may have.',
  })
  giftProductId!: string | null;
  @ApiProperty({
    nullable: true,
    type: Number,
    description: 'MULTI_BUY: units in one group; the group price is `reward.amountMinor`.',
  })
  groupQty!: number | null;
  @ApiProperty({
    type: [BundleItemBody],
    description: 'BUNDLE: the items of one set; the amount off a set is `reward.amountMinor`.',
  })
  bundleItems!: BundleItemBody[];
  @ApiProperty({ nullable: true, type: Number }) maxRepeatsPerOrder!: number | null;
  @ApiProperty({ nullable: true, type: FlashBody }) flash!: FlashBody | null;
  @ApiProperty({
    nullable: true,
    type: SegmentBody,
    description:
      'CUSTOMER_GROUP: the segment; a DELIVERY_ZONE segment uses `zones`. CART_CODE and ' +
      'BATCH_CODE: a MANUAL_GROUP whose members alone may use the code, or null for everybody.',
  })
  segment!: SegmentBody | null;
  @ApiProperty({
    nullable: true,
    type: String,
    description:
      'REFERRAL: the credit of the new customer, minor units; `reward.amountMinor` is the ' +
      "referrer's. CASHBACK: `reward` is the percent of the goods paid.",
  })
  refereeRewardMinor!: string | null;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
  @ApiProperty({ format: 'date-time' }) updatedAt!: string;
}

/** The Viewer's row: usage count, no cost, budget or share. */
export class PromotionUsageBody extends PromotionCommonBody {
  @ApiProperty() usesCount!: number;
}

export class UsageBody {
  @ApiProperty() usesCount!: number;
  @ApiProperty({ type: String }) spentMinor!: string;
  @ApiProperty({ type: String }) sellerShareMinor!: string;
  @ApiProperty({ type: String }) platformShareMinor!: string;
}

export class BudgetUseBody {
  @ApiProperty({ description: 'Whole percent of the budget spent, rounded down, at most 100.' })
  percent!: number;
  @ApiProperty({ enum: [...BUDGET_LEVELS], description: 'warning from 80 percent.' })
  level!: string;
}

export class PromotionBody extends PromotionCommonBody {
  @ApiProperty({ nullable: true, type: BudgetUseBody, description: 'Null without a budget.' })
  budgetUse!: BudgetUseBody | null;
  @ApiProperty({ nullable: true, type: Number }) platformSplitBps!: number | null;
  @ApiProperty() specialCampaign!: boolean;
  @ApiProperty() priorApproved!: boolean;
  @ApiProperty({ enum: ['ADMIN', 'SELLER'], nullable: true, type: String }) pausedBy!:
    string | null;
  @ApiProperty({ nullable: true, type: String }) capMinor!: string | null;
  @ApiProperty({ nullable: true, type: String }) maxPerOrderMinor!: string | null;
  @ApiProperty({ nullable: true, type: String }) budgetMinor!: string | null;
  @ApiProperty({ type: UsageBody }) usage!: UsageBody;
}

export class OwnPromotionBody extends PromotionCommonBody {
  @ApiProperty({ enum: ['ADMIN', 'SELLER'], nullable: true, type: String }) pausedBy!:
    string | null;
  @ApiProperty({ nullable: true, type: String }) capMinor!: string | null;
  @ApiProperty({ nullable: true, type: String }) maxPerOrderMinor!: string | null;
  @ApiProperty({ nullable: true, type: String }) budgetMinor!: string | null;
  @ApiProperty() usesCount!: number;
  @ApiProperty({ type: String }) spentMinor!: string;
  @ApiProperty({
    nullable: true,
    type: () => ReviewRejectionBody,
    description: 'Why Mondapac rejected it, with the note to the seller; null when it was not.',
  })
  rejection!: ReviewRejectionBody | null;
}

export class PromotionRowBody extends PromotionBody {
  @ApiProperty({
    enum: [...DISPLAY_STATUSES],
    description:
      'What the admin sees: the stored status, or Scheduled, Ended or Budget used up, which follow from the dates and the usage.',
  })
  displayStatus!: string;
}

export class PromotionOwnerBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ nullable: true, type: String, description: 'Null when it cannot be read.' })
  storeName!: string | null;
}

/** A platform promotion that waits for a second admin. */
export class PromotionApprovalBody {
  @ApiProperty({ format: 'uuid', description: 'Changes each time the promotion is changed.' })
  id!: string;
  @ApiProperty({ description: 'The most one buyer can get, minor units.' }) worthMinor!: string;
  @ApiProperty({ description: 'The limit of one promotion, minor units.' }) limitMinor!: string;
  @ApiProperty({
    description:
      'The most one buyer can get from it and the other promotions of the admin who made it, minor units.',
  })
  togetherMinor!: string;
  @ApiProperty({ description: 'The limit of all together, minor units.' })
  togetherLimitMinor!: string;
  @ApiProperty({
    nullable: true,
    type: String,
    description:
      'The larger budget asked for, minor units: the promotion runs on with the budget it has. Null when the promotion itself waits.',
  })
  raisedBudgetMinor!: string | null;
  @ApiProperty({ format: 'date-time' }) requestedAt!: string;
  @ApiProperty({ nullable: true, type: String, description: 'Null when it cannot be read.' })
  requestedByLabel!: string | null;
  @ApiProperty({
    description:
      'The caller asked for an approval since it was approved last: somebody else decides.',
  })
  isOwnRequest!: boolean;
}

/** The admin page of one promotion: a list row with the name of the store that owns it. */
export class PromotionDetailBody extends PromotionRowBody {
  @ApiProperty({
    nullable: true,
    type: PromotionOwnerBody,
    description: "Null: the platform's own.",
  })
  seller!: PromotionOwnerBody | null;
  @ApiProperty({
    nullable: true,
    type: String,
    format: 'uuid',
    description: 'The entry of the review queue that waits for a decision on it.',
  })
  openReviewId!: string | null;
  @ApiProperty({
    nullable: true,
    type: PromotionApprovalBody,
    description: 'What it waits for a second admin with; null when it does not.',
  })
  openApproval!: PromotionApprovalBody | null;
  @ApiProperty({
    nullable: true,
    type: () => ReviewRejectionBody,
    description: 'Why an admin rejected it; null when it was not.',
  })
  rejection!: ReviewRejectionBody | null;
}

/** What a second admin decided on a platform promotion. */
export class DecidedPromotionBody {
  @ApiProperty({ format: 'uuid' }) promotionId!: string;
  @ApiProperty({ enum: [...PROMOTION_STATUSES] }) status!: string;
}

export class PromotionUsageRowBody extends PromotionUsageBody {
  @ApiProperty({ enum: [...DISPLAY_STATUSES] }) displayStatus!: string;
}

/** How many promotions each tab of the list shows, for the search without its tab or status. */
export class PromotionCountsBody {
  @ApiProperty() ALL!: number;
  @ApiProperty() ACTIVE!: number;
  @ApiProperty() SCHEDULED!: number;
  @ApiProperty() PAUSED!: number;
  @ApiProperty({ description: 'Promotions with an open entry in the review queue.' })
  NEEDS_REVIEW!: number;
  @ApiProperty() ENDED!: number;
  @ApiProperty() PENDING_APPROVAL!: number;
  @ApiProperty() REJECTED!: number;
  @ApiProperty() BUDGET_USED_UP!: number;
}

class PromotionPageBody {
  @ApiProperty({ description: 'Matches of the whole search, not of this page.' }) total!: number;
  @ApiProperty({ description: '1-based.' }) page!: number;
  @ApiProperty() limit!: number;
  @ApiProperty({ type: PromotionCountsBody }) counts!: PromotionCountsBody;
}
export class PromotionsBody extends PromotionPageBody {
  @ApiProperty({ type: [PromotionRowBody] }) items!: PromotionRowBody[];
}
export class PromotionUsageListBody extends PromotionPageBody {
  @ApiProperty({ type: [PromotionUsageRowBody] }) items!: PromotionUsageRowBody[];
}
export class OwnPromotionsBody {
  @ApiProperty({ type: [OwnPromotionBody] }) items!: OwnPromotionBody[];
}

export class SettingsBody {
  @ApiProperty({ enum: [...PROMOTIONS_STATUSES] }) status!: string;
  @ApiProperty({ format: 'date-time', nullable: true, type: String }) updatedAt!: string | null;
}

export class SetSettingsRequest {
  @ApiProperty({ enum: [...PROMOTIONS_STATUSES] }) status!: string;
}

/** The request body of a create or an edit (an edit adds nothing: the id is in the path). */
export class PromotionRequest {
  @ApiProperty({ enum: [...CREATABLE_TYPES] }) type!: string;
  @ApiProperty({ maxLength: 120 }) name!: string;
  @ApiProperty({ enum: [...FUNDINGS] }) funding!: string;
  @ApiProperty({
    required: false,
    type: Number,
    description: 'Platform share of a CO_FUNDED campaign, basis points.',
  })
  platformSplitBps?: number;
  @ApiProperty({ required: false }) combinable?: boolean;
  @ApiProperty({ required: false, description: 'The public code of a CART_CODE promotion.' })
  code?: string;
  @ApiProperty({
    format: 'date-time',
    required: false,
    description:
      'Required, except for a flash sale written in local times (`flash`) and for a new exclusive ' +
      'perk of a seller (segment `SELLER_EXCLUSIVE`), which starts when it is made.',
  })
  startsAt?: string;
  @ApiProperty({ format: 'date-time', required: false }) endsAt?: string;
  @ApiProperty({
    required: false,
    type: Object,
    description:
      '`{ weekdays, from?, until? }`: it runs only on these ISO weekdays and between these times ' +
      "(`HH:mm`; neither is the whole day), on the clock of its owner: the seller's own zone, or " +
      "the Market's for the platform. The server sets the zone. Not for FLASH_SALE, REFERRAL and " +
      'CASHBACK. Left out in an edit, the hours are removed.',
  })
  hours?: object;
  @ApiProperty({ required: false }) testMode?: boolean;
  @ApiProperty({ required: false, description: 'Admin only; needs a fresh two-step code.' })
  specialCampaign?: boolean;
  @ApiProperty({
    type: Object,
    required: false,
    description:
      '`{ kind: "PERCENT", bps }` or `{ kind: "FIXED", amountMinor }`. Per unit for BUY_X_GET_Y ' +
      'and FLASH_SALE; FIXED (the amount off one set) for BUNDLE; FIXED (the highest list price of one ' +
      'gift unit) for GIFT_WITH_PURCHASE. Not accepted for TIERED_CART ' +
      '(its tiers) and MULTI_BUY (its group price).',
  })
  reward?: object;
  @ApiProperty({
    required: false,
    type: [Object],
    description:
      'TIERED_CART: `{ thresholdMinor, reward }` per tier (all PERCENT or all FIXED; higher ' +
      'tiers give more). The highest tier the goods amount reaches applies.',
  })
  tiers?: object[];
  @ApiProperty({ required: false, description: 'BUY_X_GET_Y: units to buy.' }) buyQty?: number;
  @ApiProperty({
    required: false,
    description:
      'BUY_X_GET_Y: the cheapest units that get the reward. GIFT_WITH_PURCHASE: the free units of ' +
      'one order (1 to 10).',
  })
  getQty?: number;
  @ApiProperty({
    required: false,
    format: 'uuid',
    description:
      'GIFT_WITH_PURCHASE: the free product, of the store that makes the offer or, for the ' +
      'platform, of the one store in `sellerIds`. The buyer adds it to the cart; from ' +
      '`minSpendMinor` of goods that count (without the gift) its price is taken off, whole or not ' +
      'at all.',
  })
  giftProductId?: string;
  @ApiProperty({ required: false, description: 'MULTI_BUY: units in one group (2 or more).' })
  groupQty?: number;
  @ApiProperty({ required: false, description: 'MULTI_BUY: the price of one group, minor units.' })
  groupPriceMinor?: string;
  @ApiProperty({
    required: false,
    type: [Object],
    description: 'BUNDLE: `{ productId, quantity }` per item of one set (2 or more items).',
  })
  bundleItems?: object[];
  @ApiProperty({
    required: false,
    description: 'BUY_X_GET_Y, MULTI_BUY, BUNDLE: the most groups or sets in one order.',
  })
  maxRepeatsPerOrder?: number;
  @ApiProperty({
    required: false,
    type: Object,
    description:
      'FLASH_SALE: `{ unitLimit, timeZone, startsLocal?, endsLocal? }`. `timeZone` is the IANA ' +
      'zone of the owning party; with `startsLocal` and `endsLocal` (wall-clock `YYYY-MM-DDTHH:mm`) ' +
      'the window is written in that zone and stored as UTC instants, and `startsAt` and `endsAt` ' +
      'are not sent. A local time that does not exist or happens twice is refused. A flash sale ' +
      "always has an end. `packDate` (a seller's, on listed products, where the Market has it): " +
      '`{ kind: "USE_BY" | "BEST_BEFORE", date: "YYYY-MM-DD" }`, the date on the pack of the units, ' +
      'shown to buyers with the price. The sale ends no later than the end of that day in ' +
      '`timeZone`, and the date never changes.',
  })
  flash?: object;
  @ApiProperty({
    required: false,
    type: Object,
    description:
      'CUSTOMER_GROUP (admin): `{ kind: "RETURNING_CUSTOMER", minDaysSinceLastOrder? }` (the ' +
      'Market\'s default days when left out), `{ kind: "DELIVERY_ZONE" }` with `zones`, or ' +
      '`{ kind: "MANUAL_GROUP", groupId }` (a manual customer group; a customer gets it only ' +
      'while the group is live and they are in it, fail closed). CUSTOMER_GROUP (seller): ' +
      '`{ kind: "SELLER_EXCLUSIVE" }`, the customers who joined through its invite link, or, where ' +
      'the Market has them, `{ kind: "SELLER_NEW" }`, a first order from this shop (always one use ' +
      'per customer), and `{ kind: "SELLER_RETURNING", minDaysSinceLastOrder? }`, no order from ' +
      'this shop for that many days. On its own items, with its own money (fail closed).',
  })
  segment?: object;
  @ApiProperty({
    required: false,
    description:
      'REFERRAL (admin): the wallet credit of the new customer, minor units. `reward` (FIXED) is ' +
      "the referrer's credit and `maxUsesPerCustomer` the most rewarded referrals of one referrer. " +
      'CASHBACK (admin): `reward` PERCENT of the goods paid, `capMinor` the most one order is credited.',
  })
  refereeRewardMinor?: string;
  @ApiProperty({ required: false, description: 'Minor units, digits only.' }) capMinor?: string;
  @ApiProperty({ required: false }) maxPerOrderMinor?: string;
  @ApiProperty({ required: false }) maxTotalUses?: number;
  @ApiProperty({ required: false }) maxUsesPerCustomer?: number;
  @ApiProperty({ required: false, description: 'Required for a platform promotion.' })
  budgetMinor?: string;
  @ApiProperty({ required: false }) minSpendMinor?: string;
  @ApiProperty({ required: false, type: [String] }) productIds?: string[];
  @ApiProperty({
    required: false,
    type: [String],
    description:
      'Categories, each with every category below it. A promotion names one kind of goods: ' +
      'products, categories, brands or collections.',
  })
  categoryIds?: string[];
  @ApiProperty({ required: false, type: [String], description: 'Brands.' }) brandIds?: string[];
  @ApiProperty({
    required: false,
    type: [String],
    description: 'Showcases with hand-picked products (admin; not for a co-funded campaign).',
  })
  collectionIds?: string[];
  @ApiProperty({ required: false, type: [String] }) sellerIds?: string[];
  @ApiProperty({ required: false, type: [String] }) zones?: string[];
}

export class PromotionEditRequest extends PromotionRequest {
  @ApiProperty({
    required: false,
    description: 'The `updatedAt` the form was filled from; a promotion changed since is refused.',
  })
  expectedUpdatedAt?: string;
}

export class GenerateBatchCodesRequest {
  @ApiProperty({ description: "How many codes to make; at most the Market's `maxPerBatch`." })
  count!: number;
  @ApiProperty({
    required: false,
    default: 1,
    maximum: 1000,
    description: 'How many orders may use each code.',
  })
  maxUses?: number;
  @ApiProperty({
    required: false,
    default: 1,
    description: 'How many of them one account may place; at most `maxUses`.',
  })
  maxUsesPerAccount?: number;
}

export class BatchCodeSummaryBody {
  @ApiProperty({ format: 'uuid' }) promotionId!: string;
  @ApiProperty() total!: number;
  @ApiProperty({ description: 'Codes that at least one order holds.' }) used!: number;
  @ApiProperty({ description: 'The uses that hold, over all the codes.' }) uses!: number;
  @ApiProperty({ description: 'The most uses all the codes together allow.' }) maxUses!: number;
  @ApiProperty({ description: 'The most codes the Market lets one promotion hold.' })
  maxPerPromotion!: number;
  @ApiProperty({ description: 'The most codes one call makes; 0 where the Market makes none.' })
  maxPerBatch!: number;
}

export class BudgetRequest {
  @ApiProperty({ description: 'Minor units, digits only.', example: '150000' })
  budgetMinor!: string;
}

export class OptInRequest {
  @ApiProperty() optIn!: boolean;
  @ApiPropertyOptional({
    format: 'date-time',
    description: 'The `updatedAt` of the campaign the seller read; required when joining.',
  })
  expectedUpdatedAt?: string;
}

export class SellerCampaignBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ format: 'date-time' }) startsAt!: string;
  @ApiProperty({ format: 'date-time', nullable: true, type: String }) endsAt!: string | null;
  @ApiProperty({
    description: 'The campaign has started; leaving it is then a matter for support.',
  })
  started!: boolean;
  @ApiProperty({ nullable: true, type: HoursBody, description: 'When it runs; null for any time.' })
  hours!: HoursBody | null;
  @ApiProperty() testMode!: boolean;
  @ApiProperty({ type: RewardBody }) reward!: RewardBody;
  @ApiProperty({ description: 'The platform part of the discount, basis points of the discount.' })
  platformShareBps!: number;
  @ApiProperty({ nullable: true, type: Number, description: 'PERCENT: basis points of the price.' })
  sellerPaysBps!: number | null;
  @ApiProperty({ nullable: true, type: Number, description: 'PERCENT: basis points of the price.' })
  platformPaysBps!: number | null;
  @ApiProperty({ nullable: true, type: String }) minSpendMinor!: string | null;
  @ApiProperty({ nullable: true, type: String }) capMinor!: string | null;
  @ApiProperty({ nullable: true, type: String }) maxPerOrderMinor!: string | null;
  @ApiProperty() combinable!: boolean;
  @ApiProperty() currency!: string;
  @ApiProperty({ format: 'date-time', description: 'The version of the terms; see the opt-in.' })
  updatedAt!: string;
  @ApiProperty() optedIn!: boolean;
  @ApiProperty({ format: 'date-time', nullable: true, type: String }) optedInAt!: string | null;
  @ApiProperty({
    format: 'date-time',
    nullable: true,
    type: String,
    description: 'When the seller left, or was taken out because the terms changed.',
  })
  leftAt!: string | null;
  @ApiProperty({
    type: Object,
    description:
      '`{ scope: "ALL" | "LISTED" | "CATEGORIES" | "BRANDS", count, productIds, groupIds }`: LISTED ' +
      'counts the campaign products the seller sells (null when unknown) and names at most 100 of ' +
      "them; CATEGORIES and BRANDS name them in `groupIds` (the seller's products there, now and " +
      'later).',
  })
  eligible!: {
    scope: 'ALL' | 'LISTED' | 'CATEGORIES' | 'BRANDS';
    count: number | null;
    productIds: readonly string[];
    groupIds: readonly string[];
  };
}

export class SellerCampaignsBody {
  @ApiProperty({ type: [SellerCampaignBody], description: 'Joined ones first, then the others.' })
  joined!: SellerCampaignBody[];
  @ApiProperty({ type: [SellerCampaignBody] }) available!: SellerCampaignBody[];
}

export class SellerPayoutPreviewBody {
  @ApiProperty() currency!: string;
  @ApiProperty({ type: String }) priceMinor!: string;
  @ApiProperty({ type: String }) discountMinor!: string;
  @ApiProperty({ type: String, description: 'The part of the discount the seller pays.' })
  sellerFundedMinor!: string;
  @ApiProperty({ type: String, description: 'The part of the discount the platform pays.' })
  platformFundedMinor!: string;
  @ApiProperty({ type: String }) shopperPaysMinor!: string;
  @ApiProperty({ description: "The seller's commission rate, basis points." })
  commissionRateBps!: number;
  @ApiProperty({
    description:
      "The line's tax rate, basis points, read on the server: the Offer's tax category under the strategy in force, or the rate of a line in no category when no Offer was named.",
  })
  taxRateBps!: number;
  @ApiProperty({
    description: 'True when no Offer was named, so `taxRateBps` is an estimate.',
  })
  taxRateEstimated!: boolean;
  @ApiProperty({
    type: String,
    description:
      "The price less the seller-funded part, less the line's tax when prices include tax.",
  })
  commissionBaseMinor!: string;
  @ApiProperty({ type: String }) commissionMinor!: string;
  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      'The tax rate on the commission in force now, basis points; null when none applies.',
  })
  commissionTaxRateBps!: number | null;
  @ApiProperty({ description: 'That tax is inside the rate of the commission, not added to it.' })
  commissionTaxIncluded!: boolean;
  @ApiProperty({ type: String, description: 'That tax on this commission; `0` without one.' })
  commissionTaxMinor!: string;
  @ApiProperty({ type: String, description: 'Before delivery and GST.' }) sellerGetsMinor!: string;
  @ApiProperty({
    type: String,
    description:
      'What the ledger credits the seller for the sale, before delivery: the price less the seller-funded part, less the commission and its tax. It includes the GST the seller owes when prices include tax.',
  })
  sellerReceivesMinor!: string;
  @ApiProperty({
    type: String,
    description: '`sellerReceivesMinor` of the same sale at the full price, without the discount.',
  })
  sellerReceivesWithoutMinor!: string;
  @ApiProperty({
    nullable: true,
    type: Object,
    description: '`{ eligible }` when an Offer was asked about, else null.',
  })
  wasPrice!: { eligible: boolean } | null;
}

export class OptInBody {
  @ApiProperty({ format: 'uuid' }) promotionId!: string;
  @ApiProperty() optedIn!: boolean;
}

export class ReviewRejectionBody {
  @ApiProperty({ enum: [...REJECTION_REASONS] }) reason!: string;
  @ApiProperty({ nullable: true, type: String, description: "The admin's words to the seller." })
  note!: string | null;
}

export class ReviewDecisionRequest {
  @ApiProperty({ enum: ['APPROVE', 'REJECT'] }) decision!: string;
  @ApiProperty({
    format: 'date-time',
    description:
      'The `updatedAt` of the promotion in the queue item the admin looked at. A promotion changed since answers promotions.invalid-state (409).',
  })
  promotionVersion!: string;
  @ApiProperty({
    required: false,
    enum: [...REJECTION_REASONS],
    description: 'Required with REJECT, refused with APPROVE.',
  })
  rejectionReason?: string;
  @ApiProperty({
    required: false,
    maxLength: REJECTION_NOTE_MAX,
    description: 'A note the seller reads; only with REJECT, and required with OTHER.',
  })
  rejectionNote?: string;
}

export class ReviewEntryBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ format: 'uuid' }) promotionId!: string;
  @ApiProperty({ format: 'uuid' }) sellerId!: string;
  @ApiProperty({ enum: ['NEW_SELLER', 'HIGH_DISCOUNT', 'POST_REVIEW'] }) reason!: string;
  @ApiProperty({ enum: ['OPEN', 'APPROVED', 'REJECTED'] }) status!: string;
  @ApiProperty({ format: 'date-time' }) openedAt!: string;
  @ApiProperty({ format: 'date-time', nullable: true, type: String }) decidedAt!: string | null;
  @ApiProperty({
    nullable: true,
    type: ReviewRejectionBody,
    description: 'Null unless it was rejected with a reason.',
  })
  rejection!: ReviewRejectionBody | null;
}

export class ReviewItemBody {
  @ApiProperty({ type: ReviewEntryBody }) review!: ReviewEntryBody;
  @ApiProperty({ type: PromotionBody }) promotion!: PromotionBody;
}

export class ReviewQueueBody {
  @ApiProperty({ type: [ReviewItemBody] }) items!: ReviewItemBody[];
}

export class FirstOrderSettingsBody {
  @ApiProperty() enabled!: boolean;
  @ApiProperty({ enum: ['PERCENT', 'FIXED'] }) kind!: string;
  @ApiProperty({ nullable: true, type: Number }) percentBps!: number | null;
  @ApiProperty({ nullable: true, type: String }) amountMinor!: string | null;
  @ApiProperty({ nullable: true, type: String }) capMinor!: string | null;
  @ApiProperty({ type: String }) minSpendMinor!: string;
  @ApiProperty({ type: String }) monthlyBudgetMinor!: string;
}

export class FirstOrderBody {
  @ApiProperty({ type: FirstOrderSettingsBody, nullable: true })
  settings!: FirstOrderSettingsBody | null;
  @ApiProperty({ enum: ['stored', 'config', 'none'] }) source!: string;
  @ApiProperty() currency!: string;
  @ApiProperty({
    enum: ['tax-ruling'],
    nullable: true,
    description: 'What keeps the discount from buyers whatever is saved here; null for nothing.',
  })
  waitingFor!: string | null;
}

export class FirstOrderRequest {
  @ApiProperty() enabled!: boolean;
  @ApiProperty({ enum: ['PERCENT', 'FIXED'] }) kind!: string;
  @ApiProperty({ required: false, type: Number }) percentBps?: number;
  @ApiProperty({ required: false, description: 'Minor units, digits only.' }) amountMinor?: string;
  @ApiProperty({ required: false }) capMinor?: string;
  @ApiProperty() minSpendMinor!: string;
  @ApiProperty() monthlyBudgetMinor!: string;
}

export class FreeDeliveryZoneBody {
  @ApiProperty() zoneCode!: string;
  @ApiProperty({ type: String }) thresholdMinor!: string;
}

export class FreeDeliverySellerBody {
  @ApiProperty({ format: 'uuid' }) sellerId!: string;
  @ApiProperty({ type: String }) thresholdMinor!: string;
}

export class FreeDeliveryAreaBody {
  @ApiProperty() code!: string;
  @ApiProperty({ type: 'object', additionalProperties: { type: 'string' } })
  names!: Record<string, string>;
  @ApiProperty({ type: String, nullable: true }) region!: string | null;
  @ApiProperty() deliveryEnabled!: boolean;
}

export class FreeDeliveryBody {
  @ApiProperty() currency!: string;
  @ApiProperty({ description: 'Sent back as expectedVersion, and the subject of a code.' })
  version!: number;
  @ApiProperty() enabled!: boolean;
  @ApiProperty({
    enum: ['tax-ruling'],
    nullable: true,
    description: 'What keeps free delivery from buyers whatever is saved here; null for nothing.',
  })
  waitingFor!: string | null;
  @ApiProperty({
    enum: ['WHOLE_CART', 'PER_SELLER'],
    description:
      "WHOLE_CART: the zone's amount against the whole order, every delivery free. PER_SELLER: " +
      "each seller's goods against its own amount, only that delivery free.",
  })
  mode!: string;
  @ApiProperty({ type: String, description: 'The amount of a zone with none of its own.' })
  defaultMinor!: string;
  @ApiProperty({ type: String, description: 'The amount of a seller with none of its own.' })
  sellerDefaultMinor!: string;
  @ApiProperty({ type: [FreeDeliveryZoneBody] }) zones!: FreeDeliveryZoneBody[];
  @ApiProperty({ type: [FreeDeliverySellerBody] }) sellers!: FreeDeliverySellerBody[];
  @ApiProperty({ type: [FreeDeliveryAreaBody], description: 'The service areas of the Market.' })
  areas!: FreeDeliveryAreaBody[];
}

export class FreeDeliveryZoneChange {
  @ApiProperty() zoneCode!: string;
  @ApiProperty({ type: String, nullable: true, description: 'Null: back to the default.' })
  thresholdMinor!: string | null;
}

export class FreeDeliverySellerChange {
  @ApiProperty({ format: 'uuid' }) sellerId!: string;
  @ApiProperty({ type: String, nullable: true, description: 'Null: back to the default.' })
  thresholdMinor!: string | null;
}

export class FreeDeliveryRequest {
  @ApiProperty({ description: 'The version the settings were read at.' }) expectedVersion!: number;
  @ApiProperty({ required: false }) enabled?: boolean;
  @ApiProperty({ required: false, enum: ['WHOLE_CART', 'PER_SELLER'] }) mode?: string;
  @ApiProperty({ required: false, description: 'Minor units, digits only, at least 1.' })
  defaultMinor?: string;
  @ApiProperty({ required: false, description: 'Minor units, digits only, at least 1.' })
  sellerDefaultMinor?: string;
  @ApiProperty({ required: false, type: [FreeDeliveryZoneChange], maxItems: 200 })
  zones?: FreeDeliveryZoneChange[];
  @ApiProperty({ required: false, type: [FreeDeliverySellerChange], maxItems: 200 })
  sellers?: FreeDeliverySellerChange[];
}

export class QuoteRequestBody {
  @ApiProperty({
    type: [Object],
    description: '`{ id, sellerId, productId, unitPriceMinor, quantity }`.',
  })
  lines!: object[];
  @ApiProperty({
    type: [Object],
    required: false,
    description: '`{ id, sellerId?, zoneCode, amountMinor }`.',
  })
  shipping?: object[];
  @ApiProperty({ required: false }) code?: string;
  @ApiProperty({ required: false }) isFirstOrder?: boolean;
  @ApiProperty({ required: false, description: 'Defaults to true for the preview.' })
  testMode?: boolean;
  @ApiProperty({ required: false }) orderCommissionMinor?: string;
  @ApiProperty({
    required: false,
    type: Object,
    description:
      'Customer facts to try a customer-group or store-follower promotion with: ' +
      '`{ daysSinceLastOrder?, followedSellerIds?, memberOfGroupIds?, exclusiveSellerId? }`. A ' +
      'field left out is ' +
      'unknown, so the ' +
      'promotions that need it do not apply.',
  })
  customer?: object;
  @ApiProperty({
    required: false,
    type: PromotionRequest,
    description:
      'An unsaved promotion (the fields of a create or an edit): the cart is priced as if it ' +
      'were live now, whatever its dates. Its code counts as entered, a co-funded campaign as ' +
      "joined by the cart's stores. The commission is the Market's standard one, so `code` and " +
      '`orderCommissionMinor` are not read. Problems are reported under `promotion.`.',
  })
  promotion?: PromotionRequest;
  @ApiProperty({
    required: false,
    type: [String],
    description:
      "Products of the cart that count as goods of the unsaved promotion's categories, brands or " +
      'collections; read only with `promotion`.',
  })
  insideProductIds?: string[];
  @ApiProperty({
    required: false,
    format: 'uuid',
    description: 'With `promotion`: the saved promotion it replaces (what it spent still counts).',
  })
  promotionId?: string;
}

export class DraftPreviewBody {
  @ApiProperty({ format: 'uuid', description: 'The id of the draft in `applied`.' })
  promotionId!: string;
  @ApiProperty({
    description: 'The discount would be larger if it were not held to the commission of the order.',
  })
  limitedByCommission!: boolean;
  @ApiProperty({ type: Number, description: 'The standard commission used, basis points.' })
  commissionRateBps!: number;
}

export class QuoteBody {
  @ApiProperty() enabled!: boolean;
  @ApiProperty() currency!: string;
  @ApiProperty({ enum: ['NONE', 'APPLIED', 'NOT_APPLIED', 'UNKNOWN'] }) code!: string;
  @ApiProperty({ type: [Object] }) lines!: object[];
  @ApiProperty({ type: [Object] }) shipping!: object[];
  @ApiProperty({ type: [Object] }) applied!: object[];
  @ApiProperty({ type: Object }) totals!: object;
  @ApiProperty({ type: DraftPreviewBody, nullable: true }) draft!: DraftPreviewBody | null;
}

export class FormBatchCodesBody {
  @ApiProperty() maxPerBatch!: number;
  @ApiProperty() maxPerPromotion!: number;
}

export class PromotionFormOptionsBody {
  @ApiProperty({ description: 'ISO 4217.' }) currency!: string;
  @ApiProperty({ description: 'IANA zone in which the form reads its dates.' }) timeZone!: string;
  @ApiProperty({
    description: 'Platform money must stay in test mode until the Market confirms its tax ruling.',
  })
  testModeOnly!: boolean;
  @ApiProperty({
    enum: CREATABLE_TYPES,
    isArray: true,
    description:
      'The types whose platform money must stay in test mode until the tax answer is in.',
  })
  testModeTypes!: string[];
  @ApiProperty({ description: 'Whether the Market has gifts with purchase.' }) gifts!: boolean;
  @ApiProperty({ type: String, description: 'Platform money above it needs a fresh code.' })
  stepUpAboveMinor!: string;
  @ApiProperty() sellerMaxDiscountBps!: number;
  @ApiProperty({ description: 'A public code above it gets a warning.' }) codeWarningBps!: number;
  @ApiProperty({ type: Number, nullable: true }) returningDays!: number | null;
  @ApiProperty({ type: FormBatchCodesBody, nullable: true }) batchCodes!: FormBatchCodesBody | null;
}

const rewardBody = (reward: PromotionUsageView['reward']): RewardBody =>
  reward.kind === 'PERCENT'
    ? { kind: 'PERCENT', bps: reward.bps, amountMinor: null }
    : { kind: 'FIXED', bps: null, amountMinor: minor(reward.amount) };

const hoursBody = (hours: PromotionUsageView['hours']): HoursBody | null => {
  if (hours === null) return null;
  const whole = isWholeDay(hours);
  return {
    weekdays: [...hours.weekdays],
    from: whole ? null : clockText(hours.fromMinute),
    until: whole ? null : clockText(hours.untilMinute),
    timeZone: hours.timeZone,
  };
};

type Common = PromotionUsageView | PromotionView | OwnPromotionView;
function common(view: Common) {
  return {
    id: view.id,
    type: view.type,
    status: view.status,
    name: view.name,
    funding: view.funding,
    ownerSellerId: view.ownerSellerId,
    combinable: view.combinable,
    code: view.code,
    startsAt: iso(view.startsAt),
    endsAt: isoOrNull(view.endsAt),
    hours: hoursBody(view.hours),
    testMode: view.testMode,
    reward: rewardBody(view.reward),
    currency: view.currency,
    minSpendMinor: minorOrNull(view.minSpendMinor),
    maxTotalUses: view.maxTotalUses,
    maxUsesPerCustomer: view.maxUsesPerCustomer,
    productIds: [...view.productIds],
    categoryIds: [...view.categoryIds],
    brandIds: [...view.brandIds],
    collectionIds: [...view.collectionIds],
    sellerIds: [...view.sellerIds],
    zones: [...view.zones],
    tiers: view.tiers.map((tier) => ({
      thresholdMinor: minor(tier.thresholdMinor),
      reward: rewardBody(tier.reward),
    })),
    buyQty: view.buyQty,
    getQty: view.getQty,
    giftProductId: view.giftProductId,
    groupQty: view.groupQty,
    bundleItems: view.bundleItems.map((item) => ({
      productId: item.productId,
      quantity: item.quantity,
    })),
    maxRepeatsPerOrder: view.maxRepeatsPerOrder,
    flash:
      view.flash === null
        ? null
        : {
            unitLimit: view.flash.unitLimit,
            timeZone: view.flash.timeZone,
            packDate: view.flash.packDate,
          },
    segment:
      view.segment === null
        ? null
        : {
            kind: view.segment.kind,
            minDaysSinceLastOrder: view.segment.minDaysSinceLastOrder,
            groupId: view.segment.groupId,
          },
    refereeRewardMinor: minorOrNull(view.refereeRewardMinor),
    createdAt: iso(view.createdAt),
    updatedAt: iso(view.updatedAt),
  };
}

export const usageBody = (view: PromotionUsageView): PromotionUsageBody => ({
  ...common(view),
  usesCount: view.usesCount,
});

export const promotionBody = (view: PromotionView): PromotionBody => ({
  ...common(view),
  budgetUse: budgetUseOf(view.budgetMinor, view.usage.spentMinor),
  platformSplitBps: view.platformSplitBps,
  specialCampaign: view.specialCampaign,
  priorApproved: view.priorApproved,
  pausedBy: view.pausedBy,
  capMinor: minorOrNull(view.capMinor),
  maxPerOrderMinor: minorOrNull(view.maxPerOrderMinor),
  budgetMinor: minorOrNull(view.budgetMinor),
  usage: {
    usesCount: view.usage.usesCount,
    spentMinor: minor(view.usage.spentMinor),
    sellerShareMinor: minor(view.usage.sellerShareMinor),
    platformShareMinor: minor(view.usage.platformShareMinor),
  },
});

export const promotionDetailBody = (view: PromotionDetailView): PromotionDetailBody => ({
  ...promotionBody(view),
  displayStatus: view.displayStatus,
  seller: view.seller,
  openReviewId: view.openReviewId,
  openApproval:
    view.openApproval === null
      ? null
      : {
          id: view.openApproval.id,
          worthMinor: minor(view.openApproval.worthMinor),
          limitMinor: minor(view.openApproval.limitMinor),
          togetherMinor: minor(view.openApproval.togetherMinor),
          togetherLimitMinor: minor(view.openApproval.togetherLimitMinor),
          raisedBudgetMinor:
            view.openApproval.raisedBudgetMinor === null
              ? null
              : minor(view.openApproval.raisedBudgetMinor),
          requestedAt: iso(view.openApproval.requestedAt),
          requestedByLabel: view.openApproval.requestedByLabel,
          isOwnRequest: view.openApproval.isOwnRequest,
        },
  rejection: view.rejection,
});

export const ownBody = (view: OwnPromotionView): OwnPromotionBody => ({
  ...common(view),
  pausedBy: view.pausedBy,
  capMinor: minorOrNull(view.capMinor),
  maxPerOrderMinor: minorOrNull(view.maxPerOrderMinor),
  budgetMinor: minorOrNull(view.budgetMinor),
  usesCount: view.usesCount,
  spentMinor: minor(view.spentMinor),
  rejection: view.rejection,
});

export const sellerCampaignBody = (view: SellerCampaignView): SellerCampaignBody => ({
  id: view.id,
  name: view.name,
  startsAt: iso(view.startsAt),
  endsAt: isoOrNull(view.endsAt),
  started: view.started,
  hours: hoursBody(view.hours),
  testMode: view.testMode,
  reward: rewardBody(view.reward),
  platformShareBps: view.platformShareBps,
  sellerPaysBps: view.sellerPaysBps,
  platformPaysBps: view.platformPaysBps,
  minSpendMinor: minorOrNull(view.minSpendMinor),
  capMinor: minorOrNull(view.capMinor),
  maxPerOrderMinor: minorOrNull(view.maxPerOrderMinor),
  combinable: view.combinable,
  currency: view.currency,
  updatedAt: iso(view.updatedAt),
  optedIn: view.optedIn,
  optedInAt: isoOrNull(view.optedInAt),
  leftAt: isoOrNull(view.leftAt),
  eligible: { ...view.eligible },
});

export const sellerPayoutPreviewBody = (
  view: SellerPayoutPreviewView,
): SellerPayoutPreviewBody => ({
  currency: view.currency,
  priceMinor: minor(view.price),
  discountMinor: minor(view.discount),
  sellerFundedMinor: minor(view.sellerFunded),
  platformFundedMinor: minor(view.platformFunded),
  shopperPaysMinor: minor(view.shopperPays),
  commissionRateBps: view.commissionRateBps,
  commissionBaseMinor: minor(view.commissionBase),
  commissionMinor: minor(view.commission),
  commissionTaxRateBps: view.commissionTaxRateBps,
  commissionTaxIncluded: view.commissionTaxIncluded,
  commissionTaxMinor: minor(view.commissionTax),
  sellerGetsMinor: minor(view.sellerGets),
  sellerReceivesMinor: minor(view.sellerReceives),
  sellerReceivesWithoutMinor: minor(view.sellerReceivesWithout),
  taxRateBps: view.taxRateBps,
  taxRateEstimated: view.taxRateEstimated,
  wasPrice: view.wasPrice === null ? null : { eligible: view.wasPrice.eligible },
});

export const settingsBody = (view: SettingsView): SettingsBody => ({
  status: view.status,
  updatedAt: isoOrNull(view.updatedAt),
});

export const reviewItemBody = (item: ReviewItem): ReviewItemBody => ({
  review: {
    id: item.review.id,
    promotionId: item.review.promotionId,
    sellerId: item.review.sellerId,
    reason: item.review.reason,
    status: item.review.status,
    openedAt: iso(item.review.openedAt),
    decidedAt: isoOrNull(item.review.decidedAt),
    rejection: item.review.rejection,
  },
  promotion: promotionBody(item.promotion),
});

export const firstOrderBody = (view: FirstOrderView): FirstOrderBody => ({
  settings:
    view.settings === null
      ? null
      : {
          enabled: view.settings.enabled,
          kind: view.settings.kind,
          percentBps: view.settings.percentBps,
          amountMinor: minorOrNull(view.settings.amountMinor),
          capMinor: minorOrNull(view.settings.capMinor),
          minSpendMinor: minor(view.settings.minSpendMinor),
          monthlyBudgetMinor: minor(view.settings.monthlyBudgetMinor),
        },
  source: view.source,
  currency: view.currency,
  waitingFor: view.waitingFor,
});

export const freeDeliveryBody = (view: FreeDeliveryView): FreeDeliveryBody => ({
  currency: view.currency,
  version: view.version,
  enabled: view.enabled,
  waitingFor: view.waitingFor,
  mode: view.mode,
  defaultMinor: minor(view.defaultMinor),
  sellerDefaultMinor: minor(view.sellerDefaultMinor),
  zones: view.zones.map((row) => ({
    zoneCode: row.zoneCode,
    thresholdMinor: minor(row.thresholdMinor),
  })),
  sellers: view.sellers.map((row) => ({
    sellerId: row.sellerId,
    thresholdMinor: minor(row.thresholdMinor),
  })),
  areas: view.areas.map(({ code, names, region, deliveryEnabled }) => ({
    code,
    names: { ...names },
    region,
    deliveryEnabled,
  })),
});

const allocationBody = (a: CalculationOutput['lines'][number]['allocations'][number]) => ({
  promotionId: a.promotionId,
  layer: a.layer,
  amountMinor: minor(a.amount),
  sellerShareMinor: minor(a.sellerShare),
  platformShareMinor: minor(a.platformShare),
});

export const formOptionsBody = (view: PromotionFormOptions): PromotionFormOptionsBody => ({
  currency: view.currency,
  timeZone: view.timeZone,
  testModeOnly: view.testModeOnly,
  testModeTypes: [...view.testModeTypes],
  gifts: view.gifts,
  stepUpAboveMinor: minor(view.stepUpAbove),
  sellerMaxDiscountBps: view.sellerMaxDiscountBps,
  codeWarningBps: view.codeWarningBps,
  returningDays: view.returningDays,
  batchCodes: view.batchCodes,
});

export const quoteBody = (result: PreviewResult): QuoteBody => ({
  enabled: result.enabled,
  currency: result.currency,
  code: result.code,
  lines: result.lines.map((line) => ({
    lineId: line.lineId,
    grossMinor: minor(line.gross),
    discountMinor: minor(line.discount),
    netMinor: minor(line.net),
    allocations: line.allocations.map(allocationBody),
  })),
  shipping: result.shipping.map((charge) => ({
    shippingId: charge.shippingId,
    grossMinor: minor(charge.gross),
    discountMinor: minor(charge.discount),
    netMinor: minor(charge.net),
    allocations: charge.allocations.map(allocationBody),
  })),
  applied: result.applied.map((a) => ({
    promotionId: a.promotionId,
    layer: a.layer,
    amountMinor: minor(a.amount),
    sellerShareMinor: minor(a.sellerShare),
    platformShareMinor: minor(a.platformShare),
  })),
  totals: {
    goodsGrossMinor: minor(result.totals.goodsGross),
    goodsDiscountMinor: minor(result.totals.goodsDiscount),
    goodsNetMinor: minor(result.totals.goodsNet),
    sellerShareMinor: minor(result.totals.sellerShare),
    platformShareMinor: minor(result.totals.platformShare),
    shippingGrossMinor: minor(result.totals.shippingGross),
    shippingDiscountMinor: minor(result.totals.shippingDiscount),
    shippingNetMinor: minor(result.totals.shippingNet),
    payableMinor: minor(result.totals.payable),
  },
  draft: result.draft,
});

const POINTS_NAME = {
  nullable: true,
  type: String,
  description: 'What the points are called; null when it is not known.',
} as const;

export class MyReferralRewardBody {
  @ApiProperty({ nullable: true, type: String, description: 'Minor units, digits only.' })
  creditMinor!: string | null;
  @ApiProperty({ nullable: true, type: String, description: 'Minor units, digits only.' })
  couponMinor!: string | null;
  @ApiProperty({ nullable: true, type: Number, description: 'Null: as long as its promotion.' })
  couponDays!: number | null;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'The least an order needs for the coupon, minor units; null: any order.',
  })
  couponMinSpendMinor!: string | null;
  @ApiProperty({ nullable: true, type: Number, description: 'Points of the points program.' })
  points!: number | null;
}

const myReferralRewardBody = ({
  creditMinor,
  coupon,
  points,
}: MyReferralView['referrer']): MyReferralRewardBody => ({
  creditMinor: creditMinor === null ? null : minor(creditMinor),
  couponMinor: coupon === null ? null : minor(coupon.amountMinor),
  couponDays: coupon?.days ?? null,
  couponMinSpendMinor:
    coupon === null || coupon.minSpendMinor === null ? null : minor(coupon.minSpendMinor),
  points,
});

export class MyReferralBody {
  @ApiProperty({
    nullable: true,
    type: String,
    description:
      "The customer's own referral code (made on the first ask). Null until their own first order is paid: only then may they invite.",
  })
  code!: string | null;
  @ApiProperty({ description: 'Store credit and coupon together, 0 for points only. Minor units.' })
  referrerRewardMinor!: string;
  @ApiProperty({ description: 'Store credit and coupon together, 0 for points only. Minor units.' })
  refereeRewardMinor!: string;
  @ApiProperty({ type: MyReferralRewardBody }) referrer!: MyReferralRewardBody;
  @ApiProperty({ type: MyReferralRewardBody }) referee!: MyReferralRewardBody;
  @ApiProperty({ description: "The least the friend's first order must keep; 0: any order." })
  minFirstOrderMinor!: string;
  @ApiProperty({ description: 'The days after joining in which that order must be delivered.' })
  qualifyWithinDays!: number;
  @ApiProperty({ description: 'Nothing is really given: never offer it.' })
  testMode!: boolean;
  @ApiProperty({ description: 'ISO 4217.' }) currency!: string;
  @ApiProperty() maxRewarded!: number;
  @ApiProperty() pending!: number;
  @ApiProperty() qualified!: number;
  @ApiProperty({
    description: 'What the customer really got for friends, credit and coupons. Minor units.',
  })
  earnedMinor!: string;
  @ApiProperty({ description: 'The points the customer earned with friends.' })
  earnedPoints!: number;
  @ApiProperty(POINTS_NAME) pointsName!: string | null;
}

export function myReferralBody(view: MyReferralView): MyReferralBody {
  return {
    code: view.code,
    referrerRewardMinor: minor(view.referrerRewardMinor),
    refereeRewardMinor: minor(view.refereeRewardMinor),
    referrer: myReferralRewardBody(view.referrer),
    referee: myReferralRewardBody(view.referee),
    minFirstOrderMinor: minor(view.minFirstOrderMinor),
    qualifyWithinDays: view.qualifyWithinDays,
    testMode: view.testMode,
    currency: view.currency,
    maxRewarded: view.maxRewarded,
    pending: view.pending,
    qualified: view.qualified,
    earnedMinor: minor(view.earnedMinor),
    earnedPoints: view.earnedPoints,
    pointsName: view.pointsName,
  };
}

export class ReferralOfferBody {
  @ApiProperty({ description: 'Store credit and coupon together, 0 for points only. Minor units.' })
  refereeRewardMinor!: string;
  @ApiProperty({ type: MyReferralRewardBody }) referee!: MyReferralRewardBody;
  @ApiProperty(POINTS_NAME) pointsName!: string | null;
  @ApiProperty({ description: 'ISO 4217.' }) currency!: string;
  @ApiProperty({ description: 'The least the first order must keep, in goods; 0: any order.' })
  minFirstOrderMinor!: string;
  @ApiProperty({ description: 'The days after joining in which that order must be delivered.' })
  qualifyWithinDays!: number;
}

export function referralOfferBody(view: ReferralOfferView): ReferralOfferBody {
  return {
    refereeRewardMinor: minor(view.refereeRewardMinor),
    referee: myReferralRewardBody(view.referee),
    pointsName: view.pointsName,
    currency: view.currency,
    minFirstOrderMinor: minor(view.minFirstOrderMinor),
    qualifyWithinDays: view.qualifyWithinDays,
  };
}

export class ReceivedInviteItem {
  @ApiProperty({ enum: ['waiting', 'rewarded', 'ended'] }) state!: string;
  @ApiProperty({ description: 'Store credit and coupon together, 0 for points only. Minor units.' })
  refereeRewardMinor!: string;
  @ApiProperty({ type: MyReferralRewardBody }) referee!: MyReferralRewardBody;
  @ApiProperty(POINTS_NAME) pointsName!: string | null;
  @ApiProperty({ description: 'ISO 4217.' }) currency!: string;
  @ApiProperty({ description: 'The least the first order must keep, in goods; 0: any order.' })
  minFirstOrderMinor!: string;
  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'The instant by which that order must be delivered; null once there is no order left to place.',
  })
  expiresAt!: string | null;
}

export class ReceivedInviteBody {
  @ApiProperty({ description: "The customer may still try a friend's code." }) canJoin!: boolean;
  @ApiProperty({ type: ReceivedInviteItem, nullable: true }) invite!: ReceivedInviteItem | null;
}

export function receivedInviteBody({ canJoin, invite }: ReceivedInviteView): ReceivedInviteBody {
  return {
    canJoin,
    invite:
      invite === null
        ? null
        : {
            state: invite.state,
            refereeRewardMinor: minor(invite.refereeRewardMinor),
            referee: myReferralRewardBody(invite.referee),
            pointsName: invite.pointsName,
            currency: invite.currency,
            minFirstOrderMinor: minor(invite.minFirstOrderMinor),
            expiresAt: invite.expiresAt === null ? null : iso(invite.expiresAt),
          },
  };
}

export class UpcomingCashbackItem {
  @ApiProperty({ format: 'uuid' }) orderId!: string;
  @ApiProperty({ description: 'Minor units, digits only.' }) amountMinor!: string;
  @ApiProperty({ description: 'ISO 4217.' }) currency!: string;
  @ApiProperty({
    nullable: true,
    type: String,
    description:
      'The instant it is expected in the wallet (the payout release); null once that has passed ' +
      'and it is on its way.',
  })
  creditOn!: string | null;
}

export class UpcomingCashbackBody {
  @ApiProperty({ type: [UpcomingCashbackItem] }) cashback!: UpcomingCashbackItem[];
}

export function upcomingCashbackBody(view: {
  readonly cashback: readonly UpcomingCashbackView[];
}): UpcomingCashbackBody {
  return {
    cashback: view.cashback.map((c) => ({
      orderId: c.orderId,
      amountMinor: minor(c.amountMinor),
      currency: c.currency,
      creditOn: c.creditOn === null ? null : c.creditOn.toString(),
    })),
  };
}

export class ApplyReferralRequest {
  @ApiProperty({ description: "The referrer's code." }) code!: string;
}

export class AppliedReferralBody {
  @ApiProperty({ enum: ['PENDING'] }) status!: 'PENDING';
  @ApiProperty({ description: 'The instant by which the qualifying order must be delivered.' })
  expiresAt!: string;
}

export function appliedReferralBody(applied: AppliedReferral): AppliedReferralBody {
  return { status: applied.status, expiresAt: iso(applied.expiresAt) };
}

export class CreditBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ format: 'uuid' }) promotionId!: string;
  @ApiProperty({ enum: ['CASHBACK', 'REFERRER_REWARD', 'REFEREE_REWARD'] }) kind!: string;
  @ApiProperty({ format: 'uuid' }) recipientAccountId!: string;
  @ApiProperty({ format: 'uuid', nullable: true }) orderId!: string | null;
  @ApiProperty({ description: 'Minor units, digits only.' }) amountMinor!: string;
  @ApiProperty() currency!: string;
  @ApiProperty({ description: 'Minor units taken back since, after a refund or by an admin.' })
  takenBackMinor!: string;
  @ApiProperty({
    format: 'uuid',
    nullable: true,
    type: String,
    description:
      'The wallet grant that holds a GRANTED credit: an admin takes the credit back by it.',
  })
  walletGrantId!: string | null;
  @ApiProperty({ enum: ['PENDING', 'GRANTED', 'RECORDED', 'FAILED'] }) status!: string;
  @ApiProperty({ nullable: true }) failureCode!: string | null;
  @ApiProperty() createdAt!: string;
  @ApiProperty({ nullable: true }) settledAt!: string | null;
}

export class CreditsBody {
  @ApiProperty({ type: [CreditBody] }) items!: CreditBody[];
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Pass as `cursor` for the next page; null on the last page.',
  })
  nextCursor!: string | null;
}

export function creditsBody(page: CreditPage): CreditsBody {
  return {
    nextCursor: page.nextCursor,
    items: page.items.map((credit) => ({
      id: credit.id,
      promotionId: credit.promotionId,
      kind: credit.kind,
      recipientAccountId: credit.recipientAccountId,
      orderId: credit.orderId,
      amountMinor: minor(credit.amountMinor),
      currency: credit.currency,
      takenBackMinor: minor(credit.takenBackMinor),
      walletGrantId: credit.walletJournalId,
      status: credit.status,
      failureCode: credit.failureCode,
      createdAt: iso(credit.createdAt),
      settledAt: credit.settledAt === null ? null : iso(credit.settledAt),
    })),
  };
}

export class CustomerUsageBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ format: 'uuid' }) orderId!: string;
  @ApiProperty({
    enum: ['PROMOTION', 'FIRST_ORDER', 'FREE_SHIPPING'],
    description: 'A stored promotion, the first-order offer or a zone free-delivery offer.',
  })
  kind!: string;
  @ApiProperty({ format: 'uuid', nullable: true, type: String }) promotionId!: string | null;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'The stored promotion name; null for a settings-based offer.',
  })
  promotionName!: string | null;
  @ApiProperty({ description: 'The discount, minor units, digits only.' }) amountMinor!: string;
  @ApiProperty({ nullable: true, type: String, description: 'ISO 4217.' }) currency!: string | null;
  @ApiProperty({
    description: 'True when the order redeemed a generated code (the code itself is not kept).',
  })
  usedCode!: boolean;
  @ApiProperty({
    enum: REDEMPTION_STATUSES,
    description: 'RESERVED can still be released; CONFIRMED counts as used.',
  })
  status!: string;
  @ApiProperty({ enum: RELEASE_REASONS, nullable: true, type: String }) releaseReason!:
    string | null;
  @ApiProperty({ description: 'When the order took the discount.' }) usedAt!: string;
  @ApiProperty({ nullable: true, type: String }) confirmedAt!: string | null;
  @ApiProperty({ nullable: true, type: String }) releasedAt!: string | null;
}

export class CustomerUsagesBody {
  @ApiProperty({ type: [CustomerUsageBody] }) items!: CustomerUsageBody[];
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Pass as `cursor` for the next page; null on the last page.',
  })
  nextCursor!: string | null;
}

export function customerUsagesBody(page: UsagePage): CustomerUsagesBody {
  return {
    nextCursor: page.nextCursor,
    items: page.items.map(({ record, promotionName }) => ({
      id: record.id,
      orderId: record.orderId,
      kind: record.kind,
      promotionId: record.promotionId,
      promotionName,
      amountMinor: minor(record.amount),
      currency: record.currency,
      usedCode: record.codeHash !== null,
      status: record.status,
      releaseReason: record.releaseReason,
      usedAt: iso(record.reservedAt),
      confirmedAt: record.confirmedAt === null ? null : iso(record.confirmedAt),
      releasedAt: record.releasedAt === null ? null : iso(record.releasedAt),
    })),
  };
}

const pageBody = <V, B>(page: PromotionsPage<V>, row: (item: V) => B) => ({
  items: page.items.map((item) => ({ ...row(item), displayStatus: item.displayStatus })),
  total: page.total,
  page: page.page,
  limit: page.limit,
  counts: { ...page.counts },
});

export const usagePageBody = (page: PromotionsPage<PromotionUsageView>) =>
  pageBody(page, usageBody);
export const promotionsPageBody = (page: PromotionsPage<PromotionView>) =>
  pageBody(page, promotionBody);

export class ReviewCountBody {
  @ApiProperty({ description: 'Entries of the review queue that are open.' }) open!: number;
}

export class CampaignMemberBody {
  @ApiProperty({ format: 'uuid' }) sellerId!: string;
  @ApiProperty({ format: 'date-time' }) optedInAt!: string;
  @ApiProperty({ format: 'date-time', nullable: true, type: String }) withdrawnAt!: string | null;
}
export class CampaignMembersBody {
  @ApiProperty({ format: 'uuid' }) promotionId!: string;
  @ApiProperty({
    nullable: true,
    type: Number,
    description: 'The platform share of each use, in basis points; the sellers pay the rest.',
  })
  platformSplitBps!: number | null;
  @ApiProperty() liveCount!: number;
  @ApiProperty({ type: [CampaignMemberBody] }) members!: CampaignMemberBody[];
}
export const campaignMembersBody = (view: CampaignMembers): CampaignMembersBody => ({
  promotionId: view.promotionId,
  platformSplitBps: view.platformSplitBps,
  liveCount: view.liveCount,
  members: view.members.map((member) => ({
    sellerId: member.sellerId,
    optedInAt: iso(member.optedInAt),
    withdrawnAt: isoOrNull(member.withdrawnAt),
  })),
});

export class ActivityChangeBody {
  @ApiProperty({ description: 'The name of the term that changed.' })
  field!: string;
  @ApiProperty({
    nullable: true,
    description: 'A scalar, or { amount (minor units as a string), currency }.',
  })
  before!: unknown;
  @ApiProperty({ nullable: true }) after!: unknown;
}
export class ActivityItemBody {
  @ApiProperty({ format: 'uuid', description: 'Also the cursor of the next page.' }) id!: string;
  @ApiProperty({ format: 'date-time' }) at!: string;
  @ApiProperty({ enum: [...ACTIVITY_KINDS] }) kind!: string;
  @ApiProperty({ nullable: true, type: String }) byDisplayName!: string | null;
  @ApiProperty({ enum: ['member', 'platform', 'system'] }) byKind!: string;
  @ApiProperty({ type: [ActivityChangeBody] }) changes!: ActivityChangeBody[];
}
export class ActivityPageBody {
  @ApiProperty({ type: [ActivityItemBody] }) items!: ActivityItemBody[];
  @ApiProperty({ format: 'uuid', nullable: true, type: String }) next!: string | null;
}
export const activityBody = (page: ActivityPage): ActivityPageBody => ({
  items: page.items.map((item) => ({
    id: item.id,
    at: iso(item.at),
    kind: item.kind,
    byDisplayName: item.byDisplayName,
    byKind: item.byKind,
    changes: item.changes.map((change) => ({ ...change })),
  })),
  next: page.next,
});
