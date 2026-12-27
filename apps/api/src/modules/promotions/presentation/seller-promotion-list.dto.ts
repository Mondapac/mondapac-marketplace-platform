import { ApiProperty } from '@nestjs/swagger';
import {
  OWN_PROMOTION_VIEWS,
  type OwnPromotionListPage,
  type OwnPromotionListRow,
} from '../application/use-cases/list-own-promotion-page.use-case';
import type { OwnPromotionListCounts } from '../application/use-cases/count-own-promotions.use-case';
import type { OwnPromotionSample } from '../application/use-cases/preview-own-promotion.use-case';
import type { OwnPromotionDetailView } from '../application/use-cases/view-own-promotion.use-case';
import type { OwnPromotionFormOptions } from '../application/use-cases/view-own-promotion-form-options.use-case';
import { DISPLAY_STATUSES, budgetUseOf } from '../domain/display-status';
import { PAUSED_BY, SEGMENT_KINDS, SELLER_TYPES } from '../domain/promotion';
import {
  BudgetUseBody,
  OwnPromotionBody,
  PackDateBody,
  PromotionRequest,
  ownBody,
} from './promotions.dto';

// Bodies of the seller's own promotions: the super list, one promotion and the form. Amounts are
// digit strings of minor units (ADR-0007); every one is the seller's own money.

export class OwnPromotionListRowBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ nullable: true, type: String }) code!: string | null;
  @ApiProperty({ enum: [...SELLER_TYPES] }) type!: string;
  @ApiProperty({
    enum: [...SEGMENT_KINDS],
    nullable: true,
    description: 'Which customers a CUSTOMER_GROUP or CASHBACK is for; null for any other type.',
  })
  segmentKind!: string | null;
  @ApiProperty({
    type: PackDateBody,
    nullable: true,
    description: 'The date on the pack of a near-expiry sale.',
  })
  packDate!: PackDateBody | null;
  @ApiProperty({ enum: [...DISPLAY_STATUSES] }) status!: string;
  @ApiProperty({ nullable: true, enum: [...PAUSED_BY] }) pausedBy!: string | null;
  @ApiProperty({ format: 'date-time' }) startsAt!: string;
  @ApiProperty({ nullable: true, type: String, format: 'date-time' }) endsAt!: string | null;
  @ApiProperty() usesCount!: number;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
  @ApiProperty() currency!: string;
  @ApiProperty({ nullable: true, type: String }) budgetMinor!: string | null;
  @ApiProperty({ type: String }) spentMinor!: string;
  @ApiProperty({ nullable: true, type: BudgetUseBody, description: 'Null without a budget.' })
  budgetUse!: BudgetUseBody | null;
}

export class OwnPromotionListPageBody {
  @ApiProperty({ enum: [...OWN_PROMOTION_VIEWS] }) view!: string;
  @ApiProperty({ type: [OwnPromotionListRowBody] }) items!: OwnPromotionListRowBody[];
  @ApiProperty({ nullable: true, type: Number, description: 'Null with paging=prev-next.' })
  total!: number | null;
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty({ enum: ['pages', 'prev-next'] }) paging!: string;
  @ApiProperty() hasNext!: boolean;
}

export class OwnPromotionListCountsBody {
  @ApiProperty({ type: Object, description: 'The count of each tab.' })
  counts!: Readonly<Record<string, number>>;
  @ApiProperty({
    description:
      'Running promotions of the seller that have used 80 percent of their budget or more, ' +
      'whatever the filters.',
  })
  budgetWarnings!: number;
}

export class OwnPromotionDetailBody extends OwnPromotionBody {
  @ApiProperty({
    enum: [...DISPLAY_STATUSES],
    description:
      'The stored status, or Scheduled, Ended or Budget used up, which follow from the dates and the usage.',
  })
  displayStatus!: string;
  @ApiProperty({ nullable: true, type: BudgetUseBody, description: 'Null without a budget.' })
  budgetUse!: BudgetUseBody | null;
}

export class OwnPromotionFormOptionsBody {
  @ApiProperty() currency!: string;
  @ApiProperty() timeZone!: string;
  @ApiProperty({
    nullable: true,
    type: String,
    description:
      'Whose clock the hours of a discount are on: an IANA zone. Null when it cannot be read now; ' +
      'a discount with hours is then refused.',
  })
  hoursTimeZone!: string | null;
  @ApiProperty() sellerMaxDiscountBps!: number;
  @ApiProperty({ description: 'A percent discount above this waits for approval.' })
  approvalAboveBps!: number;
  @ApiProperty({ description: 'Everything this seller starts waits for approval.' })
  newSeller!: boolean;
  @ApiProperty() newSellerDays!: number;
  @ApiProperty({ description: 'Promotions that are live or wait for approval.' })
  activeCount!: number;
  @ApiProperty() maxActive!: number;
  @ApiProperty({ description: 'Whether the Market has gifts with purchase.' }) gifts!: boolean;
  @ApiProperty({
    description: "Whether it has discounts for a shop's new and returning customers.",
  })
  shopCustomerGroups!: boolean;
  @ApiProperty({
    nullable: true,
    type: Number,
    description: 'The days of a returning customer when the seller names none; null: name them.',
  })
  returningDays!: number | null;
  @ApiProperty({ description: 'Whether it has flash sales with a use-by or best-before date.' })
  nearExpirySale!: boolean;
}

export class OwnPromotionSampleLine {
  @ApiProperty({
    required: false,
    format: 'uuid',
    description: 'Left out: a product the promotion covers.',
  })
  productId?: string;
  @ApiProperty({ type: String }) unitPriceMinor!: string;
  @ApiProperty() quantity!: number;
}

export class OwnPromotionSampleRequest {
  @ApiProperty({ type: PromotionRequest }) promotion!: PromotionRequest;
  @ApiProperty({ type: [OwnPromotionSampleLine] }) lines!: OwnPromotionSampleLine[];
}

export class OwnPromotionSampleBody {
  @ApiProperty() currency!: string;
  @ApiProperty({ type: String }) goodsMinor!: string;
  @ApiProperty({ type: String }) discountMinor!: string;
  @ApiProperty({ type: String }) buyerPaysMinor!: string;
  @ApiProperty() commissionRateBps!: number;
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
  @ApiProperty({ type: String, description: 'What the seller is credited, before payout.' })
  sellerReceivesMinor!: string;
  @ApiProperty({ description: 'The commission is worked out on a general tax rate.' })
  taxRateEstimated!: boolean;
  @ApiProperty({
    nullable: true,
    enum: ['NEW_SELLER', 'HIGH_DISCOUNT'],
    description: 'Why the promotion would wait for approval; null when it goes live at once.',
  })
  approval!: string | null;
  @ApiProperty({
    description: 'The discount is held to the approval threshold until an admin has reviewed it.',
  })
  heldUntilReviewed!: boolean;
}

const rowBody = (row: OwnPromotionListRow): OwnPromotionListRowBody => ({
  id: row.id,
  name: row.name,
  code: row.code,
  type: row.type,
  segmentKind: row.segmentKind,
  packDate: row.packDate,
  status: row.status,
  pausedBy: row.pausedBy,
  startsAt: row.startsAt.toString(),
  endsAt: row.endsAt?.toString() ?? null,
  usesCount: row.usesCount,
  createdAt: row.createdAt.toString(),
  currency: row.currency,
  budgetMinor: row.budgetMinor?.toString() ?? null,
  spentMinor: row.spentMinor.toString(),
  budgetUse: row.budgetUse,
});

export const ownPromotionListPageBody = (page: OwnPromotionListPage): OwnPromotionListPageBody => ({
  view: page.view,
  items: page.items.map(rowBody),
  total: page.total,
  page: page.page,
  pageSize: page.pageSize,
  paging: page.paging,
  hasNext: page.hasNext,
});

export const ownPromotionListCountsBody = (
  counts: OwnPromotionListCounts,
): OwnPromotionListCountsBody => ({
  counts: counts.counts,
  budgetWarnings: counts.budgetWarnings,
});

export const ownDetailBody = (view: OwnPromotionDetailView): OwnPromotionDetailBody => ({
  ...ownBody(view),
  displayStatus: view.displayStatus,
  budgetUse: budgetUseOf(view.budgetMinor, view.spentMinor),
});

export const ownFormOptionsBody = (
  options: OwnPromotionFormOptions,
): OwnPromotionFormOptionsBody => ({ ...options });

export const ownSampleBody = (sample: OwnPromotionSample): OwnPromotionSampleBody => ({
  currency: sample.currency,
  goodsMinor: sample.goods.toString(),
  discountMinor: sample.discount.toString(),
  buyerPaysMinor: sample.buyerPays.toString(),
  commissionRateBps: sample.commissionRateBps,
  commissionMinor: sample.commission.toString(),
  commissionTaxRateBps: sample.commissionTaxRateBps,
  commissionTaxIncluded: sample.commissionTaxIncluded,
  commissionTaxMinor: sample.commissionTax.toString(),
  sellerReceivesMinor: sample.sellerReceives.toString(),
  taxRateEstimated: sample.taxRateEstimated,
  approval: sample.approval,
  heldUntilReviewed: sample.heldUntilReviewed,
});
