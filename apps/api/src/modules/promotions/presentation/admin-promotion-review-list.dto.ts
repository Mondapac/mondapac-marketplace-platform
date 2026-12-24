import { ApiProperty } from '@nestjs/swagger';
import { REVIEW_STATUSES } from '../application/use-cases/list-review-queue.use-case';
import {
  REVIEW_LIST_VIEWS,
  type ReviewListPage,
  type ReviewListRow,
} from '../application/use-cases/list-review-queue.use-case';
import type { ReviewDetailView } from '../application/use-cases/view-promotion-review.use-case';
import { DISPLAY_STATUSES } from '../domain/display-status';
import { REJECTION_REASONS } from '../domain/review-rejection';
import { PromotionOwnerBody, ReviewItemBody, reviewItemBody } from './promotions.dto';

// Bodies of the review queue of seller promotions: the super list and one entry.

export class ReviewListRowBody extends ReviewItemBody {
  @ApiProperty({
    enum: [...DISPLAY_STATUSES],
    description: 'What the state of the promotion reads as now.',
  })
  displayStatus!: string;
  @ApiProperty({ type: PromotionOwnerBody }) seller!: PromotionOwnerBody;
}

export class ReviewListPageBody {
  @ApiProperty({ enum: [...REVIEW_LIST_VIEWS] }) view!: string;
  @ApiProperty({ type: [ReviewListRowBody] }) items!: ReviewListRowBody[];
  @ApiProperty({
    type: [PromotionOwnerBody],
    description: 'The stores with an entry in the queue, whatever the filters (at most 200).',
  })
  sellers!: readonly PromotionOwnerBody[];
  @ApiProperty({ nullable: true, type: Number, description: 'Null with paging=prev-next.' })
  total!: number | null;
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty({ enum: ['pages', 'prev-next'] }) paging!: string;
  @ApiProperty() hasNext!: boolean;
}

export class ReviewListCountsBody {
  @ApiProperty({ type: Object, description: 'The count of each tab.' })
  counts!: Readonly<Record<string, number>>;
}

export class ReviewProductBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ nullable: true, type: String, description: 'Null without a published name.' })
  name!: string | null;
}

export class ReviewHistoryEntryBody {
  @ApiProperty({ format: 'uuid' }) promotionId!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ enum: [...REVIEW_STATUSES] }) status!: string;
  @ApiProperty({ format: 'date-time' }) openedAt!: string;
  @ApiProperty({ nullable: true, enum: [...REJECTION_REASONS] }) rejectionReason!: string | null;
}

export class ReviewHistoryBody {
  @ApiProperty({ description: "The seller's other entries that were approved." }) approved!: number;
  @ApiProperty({ description: "The seller's other entries that were rejected." }) rejected!: number;
  @ApiProperty({ type: [ReviewHistoryEntryBody], description: 'The latest five other entries.' })
  latest!: ReviewHistoryEntryBody[];
}

/** One entry with what an admin needs to decide it. */
export class ReviewDetailBody extends ReviewListRowBody {
  @ApiProperty({
    type: [ReviewProductBody],
    description: 'The products it names, bundle items too. Empty: every product of the store.',
  })
  products!: readonly ReviewProductBody[];
  @ApiProperty({ type: ReviewHistoryBody }) history!: ReviewHistoryBody;
  @ApiProperty({
    nullable: true,
    type: String,
    format: 'date-time',
    description: 'Since when the seller sells here; null when it is not known.',
  })
  sellerActiveSince!: string | null;
}

const rowBody = (row: ReviewListRow): ReviewListRowBody => ({
  ...reviewItemBody(row),
  displayStatus: row.displayStatus,
  seller: row.seller,
});

export const reviewListPageBody = (page: ReviewListPage): ReviewListPageBody => ({
  view: page.view,
  items: page.items.map(rowBody),
  sellers: page.sellers,
  total: page.total,
  page: page.page,
  pageSize: page.pageSize,
  paging: page.paging,
  hasNext: page.hasNext,
});

export const reviewDetailBody = (view: ReviewDetailView): ReviewDetailBody => ({
  ...rowBody(view),
  products: view.products,
  history: {
    approved: view.history.approved,
    rejected: view.history.rejected,
    latest: view.history.latest.map((entry) => ({
      promotionId: entry.promotionId,
      name: entry.name,
      status: entry.status,
      openedAt: entry.openedAt.toString(),
      rejectionReason: entry.rejectionReason,
    })),
  },
  sellerActiveSince: view.sellerActiveSince?.toString() ?? null,
});
