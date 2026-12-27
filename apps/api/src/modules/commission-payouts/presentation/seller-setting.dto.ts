import { ApiProperty } from '@nestjs/swagger';
import type { SellerSettingPreview } from '../application/use-cases/preview-seller-setting.use-case';
import type { SellerSettingRef } from '../application/use-cases/schedule-seller-setting.use-case';
import type { SellerPayoutTermsView } from '../application/use-cases/view-seller-payout-terms.use-case';
import { MAX_REASON_LENGTH, MIN_REASON_LENGTH } from '../domain/market-commission-change';
import { PAYOUT_SETTINGS } from '../domain/payout-settings';

// Bodies of one seller's own payout terms (ADR-0077; commission and payout settings PR 3). Each setting is one
// whole number: a weekday bitmask (bit 0 = Monday), a minute of the seller's local day, minor units of the
// Market's currency, 24-hour days, or 1 when an admin approves each payout. Instants are UTC.

const SETTING = { enum: [...PAYOUT_SETTINGS] };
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

export class SellerSettingChangeRequest {
  @ApiProperty(SETTING) setting!: string;
  @ApiProperty(OWN_NUMBER) number!: number | null;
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

export class ScheduleSellerSettingRequest extends SellerSettingChangeRequest {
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
    description: 'For the seller. `worse`: the seller is told when it is scheduled.',
  })
  direction!: string;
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

export const sellerPayoutTermsBody = (view: SellerPayoutTermsView): SellerPayoutTermsBody => ({
  sellerId: view.sellerId,
  now: view.now.toString(),
  currency: view.currency,
  timeZone: view.timeZone,
  settings: view.settings.map(({ range, since, next, marketNext, ...setting }) => ({
    ...setting,
    ...range,
    since: since?.toString() ?? null,
    next: next === null ? null : { ...next, startsAt: next.startsAt.toString() },
    marketNext:
      marketNext === null ? null : { ...marketNext, startsAt: marketNext.startsAt.toString() },
  })),
  versions: view.versions.map(({ startsAt, scheduledAt, cancelled, ...version }) => ({
    ...version,
    startsAt: startsAt.toString(),
    scheduledAt: scheduledAt.toString(),
    cancelled: cancelled === null ? null : { ...cancelled, at: cancelled.at.toString() },
  })),
});

export const sellerSettingPreviewBody = (
  preview: SellerSettingPreview,
): SellerSettingPreviewBody => ({
  setting: preview.setting,
  before: preview.before,
  after: preview.after,
  steps: preview.steps.map((step) => ({ ...step, startsAt: step.startsAt.toString() })),
  direction: preview.direction,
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
