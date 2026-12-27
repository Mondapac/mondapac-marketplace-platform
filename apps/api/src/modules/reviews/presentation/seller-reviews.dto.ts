import { ApiProperty } from '@nestjs/swagger';
import { SELLER_RATING_REASONS } from '../domain/rules';
import { SELLER_REPORT_REASONS } from '../domain/seller-reply';
import type { ReplyTemplateView } from '../application/use-cases/list-reply-templates.use-case';
import type { SellerStats } from '../domain/seller-stats';
import type { SellerReviewListPage } from '../application/use-cases/query-seller-reviews.use-case';
import type {
  SellerReplyView,
  SellerReviewsPage,
  SellerReviewView,
} from '../application/use-cases/list-seller-reviews.use-case';

export class SellerReplyBody {
  @ApiProperty() body!: string;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
  @ApiProperty({ format: 'date-time', nullable: true, type: String }) editedAt!: string | null;
  @ApiProperty({ format: 'date-time', description: 'After this instant the reply cannot change.' })
  editableUntil!: string;
}

export class SellerReviewBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ format: 'uuid' }) productId!: string;
  @ApiProperty({ format: 'uuid' }) offerId!: string;
  @ApiProperty({
    format: 'uuid',
    nullable: true,
    type: String,
    description: 'The seller order of the purchase: the only thing that names the buyer.',
  })
  orderRef!: string | null;
  @ApiProperty({ minimum: 1, maximum: 5 }) rating!: number;
  @ApiProperty({ nullable: true, type: String }) title!: string | null;
  @ApiProperty({ nullable: true, type: String }) body!: string | null;
  @ApiProperty() locale!: string;
  @ApiProperty({ format: 'date-time', nullable: true, type: String }) publishedAt!: string | null;
  @ApiProperty({ type: SellerReplyBody, nullable: true }) reply!: SellerReplyBody | null;
}

export class SellerReviewsBody {
  @ApiProperty({ type: [SellerReviewBody] }) items!: SellerReviewBody[];
  @ApiProperty({ nullable: true, type: String }) nextCursor!: string | null;
}

export class ReplyRequest {
  @ApiProperty({ description: 'Plain text, at most the Market reply length.' }) body!: string;
}

export class ReportRequest {
  @ApiProperty({ enum: [...SELLER_REPORT_REASONS] }) reasonCode!: string;
}

export class ReportedBody {
  @ApiProperty({ enum: [true] }) reported!: true;
  @ApiProperty({
    description: 'Whether the review is hidden now, until a person at Mondapac has checked it.',
  })
  hidden!: boolean;
}

const replyBody = (reply: SellerReplyView): SellerReplyBody => ({
  body: reply.body,
  createdAt: reply.createdAt.toString(),
  editedAt: reply.editedAt?.toString() ?? null,
  editableUntil: reply.editableUntil.toString(),
});

export const sellerReviewBody = (view: SellerReviewView): SellerReviewBody => ({
  id: view.id,
  productId: view.productId,
  offerId: view.offerId,
  orderRef: view.orderRef,
  rating: view.rating,
  title: view.title,
  body: view.body,
  locale: view.locale,
  publishedAt: view.publishedAt?.toString() ?? null,
  reply: view.reply === null ? null : replyBody(view.reply),
});

export const sellerReviewsBody = (page: SellerReviewsPage): SellerReviewsBody => ({
  items: page.items.map(sellerReviewBody),
  nextCursor: page.nextCursor,
});

export class SellerReviewRowBody extends SellerReviewBody {
  @ApiProperty({ enum: ['open', 'reply', 'edit-reply', 'report'], isArray: true })
  actions!: string[];
}

export class SellerReviewCountsBody {
  @ApiProperty() all!: number;
  @ApiProperty() unanswered!: number;
  @ApiProperty() answered!: number;
  @ApiProperty() low!: number;
}

export class SellerReviewListBody {
  @ApiProperty({ type: [SellerReviewRowBody] }) items!: SellerReviewRowBody[];
  @ApiProperty({ type: SellerReviewCountsBody }) counts!: SellerReviewCountsBody;
  @ApiProperty({ nullable: true, type: Number }) total!: number | null;
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty({ enum: ['pages', 'prev-next'] }) paging!: string;
  @ApiProperty() hasNext!: boolean;
}

export const sellerReviewListBody = (page: SellerReviewListPage): SellerReviewListBody => ({
  items: page.items.map((row) => ({ ...sellerReviewBody(row), actions: [...row.actions] })),
  counts: { ...page.counts },
  total: page.total,
  page: page.page,
  pageSize: page.pageSize,
  paging: page.paging,
  hasNext: page.hasNext,
});

export class SellerStatsWindowBody {
  @ApiProperty() days!: number;
  @ApiProperty() reviews!: number;
  @ApiProperty({ nullable: true, type: Number, description: 'Hundredths of a star.' })
  averageHundredths!: number | null;
}

export class SellerStatsAnswersBody {
  @ApiProperty() days!: number;
  @ApiProperty() reviews!: number;
  @ApiProperty() answered!: number;
  @ApiProperty({ nullable: true, type: Number }) answeredBasisPoints!: number | null;
  @ApiProperty({ nullable: true, type: Number }) averageReplySeconds!: number | null;
}

export class SellerStatsReasonBody {
  @ApiProperty({ enum: [...SELLER_RATING_REASONS] }) code!: string;
  @ApiProperty() count!: number;
}

export class SellerStatsArrivalBody {
  @ApiProperty() days!: number;
  @ApiProperty() answers!: number;
  @ApiProperty() minimumAnswers!: number;
  @ApiProperty({
    description: 'False below the Market minimum: the share and reasons are then empty.',
  })
  shown!: boolean;
  @ApiProperty({ nullable: true, type: Number }) okBasisPoints!: number | null;
  @ApiProperty({ type: [SellerStatsReasonBody] }) reasons!: SellerStatsReasonBody[];
}

export class SellerStatsBody {
  @ApiProperty({ type: [SellerStatsWindowBody] }) windows!: SellerStatsWindowBody[];
  @ApiProperty({ type: SellerStatsAnswersBody }) answers!: SellerStatsAnswersBody;
  @ApiProperty({ type: SellerStatsArrivalBody }) arrival!: SellerStatsArrivalBody;
}

export const sellerStatsBody = (stats: SellerStats): SellerStatsBody => ({
  windows: stats.windows.map((w) => ({ ...w })),
  answers: { ...stats.answers },
  arrival: { ...stats.arrival, reasons: stats.arrival.reasons.map((r) => ({ ...r })) },
});

export class ReplyTemplateRequest {
  @ApiProperty({ description: 'A short name, at most 60 characters.' }) name!: string;
  @ApiProperty({ description: 'Plain text, at most the Market reply length.' }) body!: string;
}

export class ReplyTemplateBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() name!: string;
  @ApiProperty() body!: string;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
  @ApiProperty({ format: 'date-time' }) updatedAt!: string;
}

export class ReplyTemplatesBody {
  @ApiProperty({ type: [ReplyTemplateBody] }) items!: ReplyTemplateBody[];
  @ApiProperty({ description: 'How many saved texts a shop may keep.' }) max!: number;
}

export class DeletedBody {
  @ApiProperty({ enum: [true] }) deleted!: true;
}

export const replyTemplateBody = (view: ReplyTemplateView): ReplyTemplateBody => ({
  id: view.id,
  name: view.name,
  body: view.body,
  createdAt: view.createdAt.toString(),
  updatedAt: view.updatedAt.toString(),
});
