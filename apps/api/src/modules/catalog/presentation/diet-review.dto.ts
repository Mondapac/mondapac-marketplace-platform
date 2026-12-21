import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { QueueSellerDto } from './offer-review.dto';
import {
  BulkDecideCountsBody,
  BulkDecideItemRequest,
  BulkDecideResultBody,
} from './queue-bulk.dto';
import {
  DIET_REVIEW_REASONS,
  DIET_REVIEW_REJECT_REASONS,
  DIET_REVIEW_STATUSES,
} from '../domain/diet-review';
import { DIET_REPORT_REASONS } from '../domain/diet-report';

// Bodies and answers of the Diet review queue (diet and allergen DA2). Ids, codes and the
// product's name in lists; the food facts and (for a decider) the note only in the single read.

export class DietReviewRowDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ description: 'The row version; a decision names it.' }) version!: number;
  @ApiProperty({ enum: DIET_REVIEW_STATUSES }) status!: string;
  @ApiProperty({ enum: DIET_REVIEW_REASONS, isArray: true, description: 'Never empty.' })
  reasons!: string[];
  @ApiProperty({ format: 'uuid' }) productId!: string;
  @ApiProperty({ nullable: true, type: String }) productCode!: string | null;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'The published name in the Market default locale.',
  })
  productName!: string | null;
  @ApiProperty({ enum: ['platform', 'seller'] }) scope!: string;
  @ApiProperty({ format: 'uuid', nullable: true, type: String }) sellerId!: string | null;
  @ApiProperty({ nullable: true, type: String }) storeName!: string | null;
  @ApiProperty({ format: 'date-time' }) openedAt!: string;
  @ApiProperty({ format: 'date-time', nullable: true, type: String }) decidedAt!: string | null;
  @ApiProperty({ enum: DIET_REVIEW_REJECT_REASONS, nullable: true, type: String })
  rejectReason!: string | null;
}

export class DietReviewsListDto {
  @ApiProperty({ type: [DietReviewRowDto] }) items!: DietReviewRowDto[];
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty({ enum: ['pages', 'prev-next'] }) paging!: string;
  @ApiProperty() hasNext!: boolean;
  @ApiProperty({ nullable: true, type: Number, description: 'Pages mode only.' })
  total!: number | null;
  @ApiProperty({ description: 'Every open row of the Market (the tab count).' })
  totalOpen!: number;
  @ApiProperty({
    description: 'The store-name part of `q` matched more stores than can be searched.',
  })
  searchCapped!: boolean;
  @ApiProperty({
    type: [QueueSellerDto],
    description: 'The stores with a row in the status view (the seller filter), at most 100.',
  })
  sellers!: QueueSellerDto[];
  @ApiProperty() sellersCapped!: boolean;
}

class DietReviewFactsDto {
  @ApiProperty({ type: [String] }) diet!: string[];
  @ApiProperty({ type: [String] }) contains!: string[];
  @ApiProperty({ type: [String] }) mayContain!: string[];
  @ApiProperty() statementComplete!: boolean;
  @ApiProperty({ enum: ['per-100g', 'per-100ml'], nullable: true, type: String })
  basis!: string | null;
  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'number' },
    description:
      'Per 100 g or 100 mL: energy (kJ), protein, fatTotal, fatSaturated, carbohydrate, sugars (g), sodium (mg).',
  })
  nutrition!: Record<string, number>;
  @ApiProperty({ nullable: true, type: String }) ingredients!: string | null;
  @ApiProperty() energyMismatch!: boolean;
}

export class DietReportSummaryDto {
  @ApiProperty({ description: 'How many buyers reported a mistake on this row.' }) count!: number;
  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'number' },
    description: `Reports per reason code (${DIET_REPORT_REASONS.join(', ')}); absent codes are 0.`,
  })
  reasons!: Record<string, number>;
  @ApiProperty({
    description: 'A report of this row reopened food facts an admin had approved before.',
  })
  reopenedApproval!: boolean;
  @ApiProperty({
    description:
      'How many of the reports came from accounts with at least 10 reports in the last 7 days (no account is named).',
  })
  frequentReporters!: number;
}

export class DietReviewViewDto extends DietReviewRowDto {
  @ApiProperty({ type: DietReviewFactsDto, nullable: true }) facts!: DietReviewFactsDto | null;
  @ApiProperty({ type: DietReportSummaryDto }) buyerReports!: DietReportSummaryDto;
  @ApiPropertyOptional({
    nullable: true,
    type: String,
    description: 'Only for a caller holding catalog.product.approve.',
  })
  note?: string | null;
}

export class DietReviewApproveRequest {
  @ApiProperty() version!: number;
  @ApiPropertyOptional({ description: '1 to 2000 characters; never shown to the seller.' })
  note?: string;
}

export class DietReviewRejectRequest {
  @ApiProperty() version!: number;
  @ApiProperty({ enum: DIET_REVIEW_REJECT_REASONS }) reason!: string;
  @ApiPropertyOptional({ description: '1 to 2000 characters; never shown to the seller.' })
  note?: string;
}

export class DietReviewDecidedDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ format: 'uuid' }) productId!: string;
  @ApiProperty({ enum: ['approved', 'rejected'] }) status!: string;
  @ApiProperty() version!: number;
}

export class DietReviewsBulkApproveRequest {
  @ApiProperty({ type: [BulkDecideItemRequest], description: '1 to 50 rows, no id twice.' })
  items!: BulkDecideItemRequest[];
}

export class DietReviewsBulkApproveDto {
  @ApiProperty({ type: BulkDecideCountsBody, description: '`done` is the approved rows.' })
  counts!: BulkDecideCountsBody;
  @ApiProperty({
    type: [BulkDecideResultBody],
    description: 'Every row, in the order given; `name` is the product name.',
  })
  results!: BulkDecideResultBody[];
}

export class DietReportRequest {
  @ApiProperty({ format: 'uuid', description: 'The product id the food facts read answered.' })
  productId!: string;
  @ApiProperty({ enum: DIET_REPORT_REASONS }) reason!: string;
}

export class DietReportedDto {
  @ApiProperty({ enum: [true] }) reported!: true;
}
