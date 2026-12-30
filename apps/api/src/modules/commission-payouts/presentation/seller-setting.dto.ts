import { ApiProperty } from '@nestjs/swagger';
import type { SellerSettingPreview } from '../application/use-cases/preview-seller-setting.use-case';
import type { SellerSettingRef } from '../application/use-cases/schedule-seller-setting.use-case';
import type { SellerRateView } from '../application/use-cases/view-commission-rate.use-case';
import type { SellerSettingsView } from '../application/use-cases/view-seller-payout-terms.use-case';
import { MAX_REASON_LENGTH, MIN_REASON_LENGTH } from '../domain/market-commission-change';
import { MAX_RATE_BPS } from '../domain/commission';
import { PAYOUT_SETTINGS } from '../domain/payout-settings';
import { SELLER_SETTINGS } from '../domain/seller-setting';

// Bodies of one seller's own payout terms and commission rate (ADR-0077; commission and payout
// settings PR 3 and 5). Each setting is one whole number: a weekday bitmask (bit 0 = Monday), a
// minute of the seller's local day, minor units of the Market's currency, 24-hour days, 1 when an
// admin approves each payout, or basis points of a commission. Instants are UTC.

const SETTING = { enum: [...SELLER_SETTINGS] };
const OWN_NUMBER = {
  type: Number,
  nullable: true,
  description: "The seller's own number; null: the Market's value.",
} as const;
const NULLABLE_ID = { format: 'uuid', type: String, nullable: true } as const;
const NULLABLE_TIME = { format: 'date-time', type: String, nullable: true } as const;
const NAME = { type: String, nullable: true, description: 'The name of the admin.' } as const;
const REASON = {
  minLength: MIN_REASON_LENGTH,
  maxLength: MAX_REASON_LENGTH,
  description: 'Why; always required, never shown to the seller. Also the note of the review.',
};

export class NextSellerSettingBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty(OWN_NUMBER) number!: number | null;
  @ApiProperty({ format: 'date-time' }) startsAt!: string;
  @ApiProperty({ description: 'False from two minutes before its start.' }) cancellable!: boolean;
  @ApiProperty({ description: 'The seller was told of it, so is told when it is cancelled.' })
  sellerTold!: boolean;
}

export class NextMarketNumberBody {
  @ApiProperty() number!: number;
  @ApiProperty({ format: 'date-time' }) startsAt!: string;
}

export class SellerSettingBody {
  @ApiProperty(SETTING) setting!: string;
  @ApiProperty() min!: number;
  @ApiProperty() max!: number;
  @ApiProperty(OWN_NUMBER) own!: number | null;
  @ApiProperty({ description: "The Market's value in force." }) market!: number;
  @ApiProperty({ ...NULLABLE_TIME, description: 'Null: never changed for this seller here.' })
  since!: string | null;
  @ApiProperty({ ...NULLABLE_ID, description: 'What a change follows; send it back.' })
  versionId!: string | null;
  @ApiProperty({ type: NextSellerSettingBody, nullable: true }) next!: NextSellerSettingBody | null;
  @ApiProperty({
    type: NextMarketNumberBody,
    nullable: true,
    description: "The waiting change of the Market's value.",
  })
  marketNext!: NextMarketNumberBody | null;
  @ApiProperty({
    description:
      'Categories have a commission difference, which counts only without a rate of its own. Never for a payout term.',
  })
  categoriesDiffer!: boolean;
}

export class SellerSettingCancelledBody {
  @ApiProperty({ format: 'date-time' }) at!: string;
  @ApiProperty(NAME) by!: string | null;
  @ApiProperty() reason!: string;
}

export class SellerSettingVersionBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty(SETTING) setting!: string;
  @ApiProperty(OWN_NUMBER) number!: number | null;
  @ApiProperty({ format: 'date-time' }) startsAt!: string;
  @ApiProperty({ enum: ['scheduled', 'in-force', 'ended', 'cancelled'] }) state!: string;
  @ApiProperty() reason!: string;
  @ApiProperty({ format: 'date-time' }) scheduledAt!: string;
  @ApiProperty(NAME) scheduledBy!: string | null;
  @ApiProperty({ type: SellerSettingCancelledBody, nullable: true })
  cancelled!: SellerSettingCancelledBody | null;
}

export class SellerPayoutTermsBody {
  @ApiProperty({ format: 'uuid' }) sellerId!: string;
  @ApiProperty({ format: 'date-time' }) now!: string;
  @ApiProperty({ description: 'ISO 4217.' }) currency!: string;
  @ApiProperty({ description: 'IANA, the zone every start is a midnight of.' }) timeZone!: string;
  @ApiProperty({ type: [SellerSettingBody] }) settings!: SellerSettingBody[];
  @ApiProperty({
    type: [SellerSettingVersionBody],
    description: 'The latest 100 decisions about this seller, newest first.',
  })
  versions!: SellerSettingVersionBody[];
}

export class ExclusiveRateBody {
  @ApiProperty({ description: 'Basis points.' }) rateBps!: number;
  @ApiProperty({ description: 'Basis points of the rate itself taken off.' }) reductionBps!: number;
  @ApiProperty({ description: 'Basis points it never goes below.' }) floorBps!: number;
  @ApiProperty() months!: number;
}

export class SellerRateBody {
  @ApiProperty({ format: 'uuid' }) sellerId!: string;
  @ApiProperty({ format: 'date-time' }) now!: string;
  @ApiProperty({ description: 'IANA, the zone every start is a midnight of.' }) timeZone!: string;
  @ApiProperty({ description: 'The rate in force, in basis points (1500 = 15 %).' })
  rateBps!: number;
  @ApiProperty({
    enum: ['seller', 'market'],
    description: "The seller's own rate or the general one.",
  })
  source!: string;
  @ApiProperty({ description: 'The general rate in force, in basis points.' })
  marketRateBps!: number;
  @ApiProperty({
    type: ExclusiveRateBody,
    nullable: true,
    description:
      'What the seller pays for a customer who becomes its exclusive one now; null: no lower commission.',
  })
  exclusive!: ExclusiveRateBody | null;
  @ApiProperty({ type: SellerSettingBody }) setting!: SellerSettingBody;
  @ApiProperty({
    type: [SellerSettingVersionBody],
    description: 'The latest 100 decisions about this seller, newest first.',
  })
  versions!: SellerSettingVersionBody[];
}

class SellerChangeRequest {
  @ApiProperty({
    type: String,
    nullable: true,
    example: '2027-03-01',
    description:
      "Midnight in the Market's time zone; null: at once, only for a change that waits for nothing.",
  })
  startsOn!: string | null;
  @ApiProperty({ ...NULLABLE_ID, description: 'The `versionId` the admin saw.' })
  followsId!: string | null;
}

export class SellerSettingChangeRequest extends SellerChangeRequest {
  @ApiProperty({ enum: [...PAYOUT_SETTINGS] }) setting!: string;
  @ApiProperty(OWN_NUMBER) number!: number | null;
}

export class ScheduleSellerSettingRequest extends SellerSettingChangeRequest {
  @ApiProperty(REASON) reason!: string;
}

export class SellerRateChangeRequest extends SellerChangeRequest {
  @ApiProperty({
    ...{ type: Number, nullable: true, minimum: 0, maximum: MAX_RATE_BPS, example: 1200 },
    description: 'Basis points; null: back to the general rate.',
  })
  number!: number | null;
}

export class ScheduleSellerRateRequest extends SellerRateChangeRequest {
  @ApiProperty(REASON) reason!: string;
}

export class CancelSellerSettingRequest {
  @ApiProperty(REASON) reason!: string;
}

export class SellerSettingStepBody {
  @ApiProperty({ format: 'date-time' }) startsAt!: string;
  @ApiProperty() before!: number;
  @ApiProperty() after!: number;
}

export class SellerSettingPreviewBody {
  @ApiProperty(SETTING) setting!: string;
  @ApiProperty(OWN_NUMBER) before!: number | null;
  @ApiProperty(OWN_NUMBER) after!: number | null;
  @ApiProperty({
    type: [SellerSettingStepBody],
    description:
      "What the seller really has before and after: at the start, and at each planned change of the Market's value.",
  })
  steps!: SellerSettingStepBody[];
  @ApiProperty({
    enum: ['worse', 'better', 'neutral', 'same'],
    description:
      'For the seller, at worst over the general rate and every category with a difference. `worse`: the seller is told when it is scheduled.',
  })
  direction!: string;
  @ApiProperty({
    description:
      'Categories have a commission difference, which counts only without a rate of its own. Never for a payout term.',
  })
  categoriesDiffer!: boolean;
  @ApiProperty() noticeHours!: number;
  @ApiProperty({ format: 'date-time' }) startsAt!: string;
  @ApiProperty({ example: '2027-03-01' }) earliestDay!: string;
  @ApiProperty({ description: 'It would start before `earliestDay` and cannot be scheduled.' })
  tooEarly!: boolean;
  @ApiProperty({ description: 'It may also start at once (`startsOn` null).' }) atOnce!: boolean;
  @ApiProperty({ description: 'What the two-step code is asked for.' }) subject!: string;
  @ApiProperty() currency!: string;
  @ApiProperty() timeZone!: string;
}

class SellerSettingReviewBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ description: 'Shown as SR-<number>.' }) number!: number;
}

export class SellerSettingRefBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
}

export class SellerSettingScheduledBody extends SellerSettingRefBody {
  @ApiProperty({
    type: SellerSettingReviewBody,
    nullable: true,
    description: 'The review it opened in System requests; null when the area is not reviewed.',
  })
  request!: SellerSettingReviewBody | null;
}

const settingBody = ({
  range,
  since,
  next,
  marketNext,
  ...setting
}: SellerSettingsView['settings'][number]): SellerSettingBody => ({
  ...setting,
  ...range,
  since: since?.toString() ?? null,
  next: next === null ? null : { ...next, startsAt: next.startsAt.toString() },
  marketNext:
    marketNext === null ? null : { ...marketNext, startsAt: marketNext.startsAt.toString() },
});

const versionBody = ({
  startsAt,
  scheduledAt,
  cancelled,
  ...version
}: SellerSettingsView['versions'][number]): SellerSettingVersionBody => ({
  ...version,
  startsAt: startsAt.toString(),
  scheduledAt: scheduledAt.toString(),
  cancelled: cancelled === null ? null : { ...cancelled, at: cancelled.at.toString() },
});

export const sellerPayoutTermsBody = (view: SellerSettingsView): SellerPayoutTermsBody => ({
  sellerId: view.sellerId,
  now: view.now.toString(),
  currency: view.currency,
  timeZone: view.timeZone,
  settings: view.settings.map(settingBody),
  versions: view.versions.map(versionBody),
});

export const sellerRateBody = (view: SellerRateView): SellerRateBody => ({
  sellerId: view.sellerId,
  now: view.now.toString(),
  timeZone: view.timeZone,
  rateBps: view.rateBps,
  source: view.source,
  marketRateBps: view.marketRateBps,
  exclusive: view.exclusive === null ? null : { ...view.exclusive },
  setting: settingBody(view.setting),
  versions: view.versions.map(versionBody),
});

export const sellerSettingPreviewBody = (
  preview: SellerSettingPreview,
): SellerSettingPreviewBody => ({
  setting: preview.setting,
  before: preview.before,
  after: preview.after,
  steps: preview.steps.map((step) => ({ ...step, startsAt: step.startsAt.toString() })),
  direction: preview.direction,
  categoriesDiffer: preview.categoriesDiffer,
  noticeHours: preview.noticeHours,
  startsAt: preview.startsAt.toString(),
  earliestDay: preview.earliestDay,
  tooEarly: preview.tooEarly,
  atOnce: preview.atOnce,
  subject: preview.subject,
  currency: preview.currency,
  timeZone: preview.timeZone,
});

export const sellerSettingScheduledBody = ({
  id,
  request,
}: SellerSettingRef): SellerSettingScheduledBody => ({
  id,
  request: request === null ? null : { ...request },
});
