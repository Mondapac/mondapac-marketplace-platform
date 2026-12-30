import { ApiProperty } from '@nestjs/swagger';
import type { CategoryDifferencePreview } from '../application/use-cases/preview-category-difference.use-case';
import type { CategoryDifferencesView } from '../application/use-cases/view-category-differences.use-case';
import { MAX_REASON_LENGTH, MIN_REASON_LENGTH } from '../domain/market-commission-change';
import { MarketCommissionCancelledBody, TouchedSellersBody } from './market-commission.dto';

// Bodies of the routes of the categories' commission differences (ADR-0077). Differences and rates are
// basis points (100 is 1 point), instants UTC, days in the Market's time zone.

const OWN = {
  type: Number,
  nullable: true,
  example: -300,
  description: 'Points on the general rate; null: none of its own, it follows the category above.',
} as const;
const EFFECT = { description: "The points the category's products carry." };
const PATH = { example: 'Pantry > Dates', description: 'The names from the root to the category.' };
const NULLABLE_TIME = { format: 'date-time', type: String, nullable: true } as const;
const REASON = {
  minLength: MIN_REASON_LENGTH,
  maxLength: MAX_REASON_LENGTH,
  description: 'Why; always required, never shown to sellers.',
};

export class NextCategoryDifferenceBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty(OWN) differenceBps!: number | null;
  @ApiProperty({ format: 'date-time' }) startsAt!: string;
  @ApiProperty({ description: 'False from two minutes before its start.' }) cancellable!: boolean;
  @ApiProperty({ description: 'Sellers were told of it, so are told when it is cancelled.' })
  sellersTold!: boolean;
}

export class CategoryDifferenceBody {
  @ApiProperty({ format: 'uuid' }) categoryId!: string;
  @ApiProperty(PATH) path!: string;
  @ApiProperty({ description: 'False: archived or merged, no product counts in it any more.' })
  inUse!: boolean;
  @ApiProperty(OWN) differenceBps!: number | null;
  @ApiProperty({ ...NULLABLE_TIME, description: 'Null: it never had one in force.' })
  since!: string | null;
  @ApiProperty({ format: 'uuid', description: 'What a change follows; send it back.' })
  versionId!: string;
  @ApiProperty({ type: NextCategoryDifferenceBody, nullable: true })
  next!: NextCategoryDifferenceBody | null;
}

export class CommissionCategoryBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty(PATH) path!: string;
  @ApiProperty(EFFECT) effectiveBps!: number;
}

export class CategoryDifferenceVersionBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ format: 'uuid' }) categoryId!: string;
  @ApiProperty({ ...PATH, description: 'As it was named at the decision.' }) categoryPath!: string;
  @ApiProperty(OWN) differenceBps!: number | null;
  @ApiProperty(EFFECT) beforeBps!: number;
  @ApiProperty(EFFECT) afterBps!: number;
  @ApiProperty({ format: 'date-time' }) startsAt!: string;
  @ApiProperty({ enum: ['scheduled', 'in-force', 'ended', 'cancelled'] }) state!: string;
  @ApiProperty() reason!: string;
  @ApiProperty({ format: 'date-time' }) scheduledAt!: string;
  @ApiProperty({ type: String, nullable: true, description: 'The name of the admin.' })
  scheduledBy!: string | null;
  @ApiProperty({ type: MarketCommissionCancelledBody, nullable: true })
  cancelled!: MarketCommissionCancelledBody | null;
}

export class NextGeneralRateBody {
  @ApiProperty() rateBps!: number;
  @ApiProperty({ format: 'date-time' }) startsAt!: string;
}

export class CategoryDifferencesBody {
  @ApiProperty({ format: 'date-time' }) now!: string;
  @ApiProperty({ description: 'IANA, the zone every start is a midnight of.' }) timeZone!: string;
  @ApiProperty({ description: 'The most a difference may add or take off.' })
  maxDifferenceBps!: number;
  @ApiProperty() generalRateBps!: number;
  @ApiProperty({ type: NextGeneralRateBody, nullable: true })
  generalNext!: NextGeneralRateBody | null;
  @ApiProperty({
    type: [CategoryDifferenceBody],
    description: 'Every category that ever had a difference, in the order of the tree.',
  })
  differences!: CategoryDifferenceBody[];
  @ApiProperty({
    type: [CommissionCategoryBody],
    description: 'Every category one can be given to.',
  })
  categories!: CommissionCategoryBody[];
  @ApiProperty({
    type: [CategoryDifferenceVersionBody],
    description: 'The latest 200 decisions, newest first.',
  })
  versions!: CategoryDifferenceVersionBody[];
  @ApiProperty({ description: 'No difference counts for these.' }) sellersWithOwnRate!: number;
}

export class CategoryDifferenceChangeRequest {
  @ApiProperty({ format: 'uuid' }) categoryId!: string;
  @ApiProperty(OWN) differenceBps!: number | null;
  @ApiProperty({
    type: String,
    nullable: true,
    example: '2027-03-01',
    description:
      "Midnight in the Market's time zone; null: at once, only for a change that waits for nothing.",
  })
  startsOn!: string | null;
  @ApiProperty({
    format: 'uuid',
    type: String,
    nullable: true,
    description: 'The `versionId` the admin saw; null: it never had a difference.',
  })
  followsId!: string | null;
}

export class ScheduleCategoryDifferenceRequest extends CategoryDifferenceChangeRequest {
  @ApiProperty(REASON) reason!: string;
}

export class CancelCategoryDifferenceRequest {
  @ApiProperty(REASON) reason!: string;
}

export class CategoryDifferencePreviewBody {
  @ApiProperty({ format: 'uuid' }) categoryId!: string;
  @ApiProperty(PATH) categoryPath!: string;
  @ApiProperty(OWN) before!: number | null;
  @ApiProperty(OWN) after!: number | null;
  @ApiProperty(EFFECT) beforeBps!: number;
  @ApiProperty(EFFECT) afterBps!: number;
  @ApiProperty({ description: 'With the general rate that holds at the start.' })
  rateBefore!: number;
  @ApiProperty() rateAfter!: number;
  @ApiProperty({ description: 'The categories below it that change with it.' })
  categoriesBelow!: number;
  @ApiProperty({ enum: ['worse', 'better', 'neutral', 'same'], description: 'For sellers.' })
  direction!: string;
  @ApiProperty() noticeHours!: number;
  @ApiProperty({ format: 'date-time' }) startsAt!: string;
  @ApiProperty({ example: '2027-03-01' }) earliestDay!: string;
  @ApiProperty({ description: 'It would start before `earliestDay` and cannot be scheduled.' })
  tooEarly!: boolean;
  @ApiProperty({ description: 'It may also start at once (`startsOn` null).' }) atOnce!: boolean;
  @ApiProperty({ description: 'What the two-step code is asked for.' }) subject!: string;
  @ApiProperty() timeZone!: string;
  @ApiProperty({
    type: TouchedSellersBody,
    nullable: true,
    description: 'Approved sellers without a rate of their own; null: they cannot be counted now.',
  })
  sellers!: TouchedSellersBody | null;
}

export class CategoryDifferenceRefBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
}

export const categoryDifferencesBody = (
  view: CategoryDifferencesView,
): CategoryDifferencesBody => ({
  now: view.now.toString(),
  timeZone: view.timeZone,
  maxDifferenceBps: view.maxDifferenceBps,
  generalRateBps: view.generalRateBps,
  generalNext:
    view.generalNext === null
      ? null
      : { ...view.generalNext, startsAt: view.generalNext.startsAt.toString() },
  differences: view.differences.map(({ since, next, ...difference }) => ({
    ...difference,
    since: since?.toString() ?? null,
    next: next === null ? null : { ...next, startsAt: next.startsAt.toString() },
  })),
  categories: view.categories.map((category) => ({ ...category })),
  versions: view.versions.map(({ startsAt, scheduledAt, cancelled, ...version }) => ({
    ...version,
    startsAt: startsAt.toString(),
    scheduledAt: scheduledAt.toString(),
    cancelled: cancelled === null ? null : { ...cancelled, at: cancelled.at.toString() },
  })),
  sellersWithOwnRate: view.sellersWithOwnRate,
});

export const categoryDifferencePreviewBody = ({
  startsAt,
  sellers,
  ...preview
}: CategoryDifferencePreview): CategoryDifferencePreviewBody => ({
  ...preview,
  startsAt: startsAt.toString(),
  sellers: sellers === null ? null : { ...sellers },
});
