import { ApiProperty } from '@nestjs/swagger';
import {
  PROMOTION_LIST_VIEWS,
  type PromotionListPage,
  type PromotionListRow,
} from '../application/use-cases/list-admin-promotions.use-case';
import type { PromotionListCounts } from '../application/use-cases/count-admin-promotions.use-case';
import { DISPLAY_STATUSES } from '../domain/display-status';
import { CREATABLE_TYPES, FUNDINGS, PAUSED_BY } from '../domain/promotion';
import { BudgetUseBody } from './promotions.dto';

// Bodies of the admin Promotions super list. Amounts are digit strings of minor units (ADR-0007).
// `money` is null for a caller without promotions.promotion.manage.

export class PromotionListSellerBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ nullable: true, type: String, description: 'Null when it cannot be read.' })
  storeName!: string | null;
}

export class PromotionListMoneyBody {
  @ApiProperty({ enum: [...FUNDINGS] }) funding!: string;
  @ApiProperty() currency!: string;
  @ApiProperty({ nullable: true, type: String }) budgetMinor!: string | null;
  @ApiProperty({ type: String }) spentMinor!: string;
  @ApiProperty({ nullable: true, type: BudgetUseBody, description: 'Null without a budget.' })
  budgetUse!: BudgetUseBody | null;
}

export class PromotionListRowBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ nullable: true, type: String }) code!: string | null;
  @ApiProperty({ enum: [...CREATABLE_TYPES] }) type!: string;
  @ApiProperty({
    enum: [...DISPLAY_STATUSES],
    description: 'BUDGET_USED_UP is ACTIVE for a caller without promotions.promotion.manage.',
  })
  status!: string;
  @ApiProperty({ nullable: true, enum: [...PAUSED_BY] }) pausedBy!: string | null;
  @ApiProperty() testMode!: boolean;
  @ApiProperty({
    nullable: true,
    type: PromotionListSellerBody,
    description: "Null: the platform's own.",
  })
  seller!: PromotionListSellerBody | null;
  @ApiProperty({ format: 'date-time' }) startsAt!: string;
  @ApiProperty({ nullable: true, type: String, format: 'date-time' }) endsAt!: string | null;
  @ApiProperty() usesCount!: number;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
  @ApiProperty({
    nullable: true,
    type: String,
    format: 'uuid',
    description:
      'The entry of the review queue that waits for a decision; null for a caller without ' +
      'promotions.promotion.manage.',
  })
  openReviewId!: string | null;
  @ApiProperty({
    nullable: true,
    type: PromotionListMoneyBody,
    description: 'Null for a caller without promotions.promotion.manage.',
  })
  money!: PromotionListMoneyBody | null;
}

export class PromotionListPageBody {
  @ApiProperty({ enum: [...PROMOTION_LIST_VIEWS] }) view!: string;
  @ApiProperty({ type: [PromotionListRowBody] }) items!: PromotionListRowBody[];
  @ApiProperty({ nullable: true, type: Number, description: 'Null with paging=prev-next.' })
  total!: number | null;
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty({ enum: ['pages', 'prev-next'] }) paging!: string;
  @ApiProperty() hasNext!: boolean;
}

export class PromotionListCountsBody {
  @ApiProperty({ type: Object, description: 'The count of each tab the caller may see.' })
  counts!: Readonly<Record<string, number>>;
  @ApiProperty({
    nullable: true,
    type: Number,
    description:
      'Running promotions of the Market that have used 80 percent of their budget or more, ' +
      'whatever the filters; null for a caller without promotions.promotion.manage.',
  })
  budgetWarnings!: number | null;
  @ApiProperty({
    description: 'Platform-funded promotions run in test mode in this Market (no GST ruling yet).',
  })
  testMode!: boolean;
}

const rowBody = (row: PromotionListRow): PromotionListRowBody => ({
  id: row.id,
  name: row.name,
  code: row.code,
  type: row.type,
  status: row.status,
  pausedBy: row.pausedBy,
  testMode: row.testMode,
  seller: row.seller,
  startsAt: row.startsAt.toString(),
  endsAt: row.endsAt?.toString() ?? null,
  usesCount: row.usesCount,
  createdAt: row.createdAt.toString(),
  openReviewId: row.openReviewId,
  money:
    row.money === null
      ? null
      : {
          funding: row.money.funding,
          currency: row.money.currency,
          budgetMinor: row.money.budgetMinor?.toString() ?? null,
          spentMinor: row.money.spentMinor.toString(),
          budgetUse: row.money.budgetUse,
        },
});

export const promotionListPageBody = (page: PromotionListPage): PromotionListPageBody => ({
  view: page.view,
  items: page.items.map(rowBody),
  total: page.total,
  page: page.page,
  pageSize: page.pageSize,
  paging: page.paging,
  hasNext: page.hasNext,
});

export const promotionListCountsBody = (counts: PromotionListCounts): PromotionListCountsBody => ({
  counts: counts.counts,
  budgetWarnings: counts.budgetWarnings,
  testMode: counts.testMode,
});
