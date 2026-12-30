import { ApiProperty } from '@nestjs/swagger';
import type { Money } from '@mondapac/shared-kernel';
import type { MarketCommissionPreview } from '../application/use-cases/preview-market-commission.use-case';
import type { MarketCommissionView } from '../application/use-cases/view-market-commission.use-case';
import {
  MARKET_COMMISSION_SETTINGS,
  MAX_REASON_LENGTH,
  MIN_REASON_LENGTH,
  type CommissionSum,
} from '../domain/market-commission-change';

// Bodies of the Market commission routes (ADR-0077). Rates are basis points, amounts minor units of the
// Market's currency as text, instants UTC, days in the Market's time zone.

const SETTING = { enum: [...MARKET_COMMISSION_SETTINGS] };
const VALUE = {
  type: Object,
  additionalProperties: { type: 'number' },
  example: { rateBps: 1600 },
  description:
    'Every number of the setting: `rateBps`; `reductionBps`, `floorBps` and `months`; `leadDays`; or ' +
    "`number` of a `payout-*` setting (a weekday bitmask with bit 0 = Monday, a minute of the seller's " +
    'local day, minor units, 24-hour days, or 1 when an admin approves each payout).',
} as const;
const NULLABLE_VALUE = {
  ...VALUE,
  nullable: true,
  description: 'Null: no lower commission.',
} as const;
const NULLABLE_ID = { format: 'uuid', type: String, nullable: true } as const;
const NULLABLE_TIME = { format: 'date-time', type: String, nullable: true } as const;
const NAME = { type: String, nullable: true, description: 'The name of the admin.' } as const;
const REASON = {
  minLength: MIN_REASON_LENGTH,
  maxLength: MAX_REASON_LENGTH,
  description: 'Why; always required, never shown to sellers.',
};
const MINOR = { description: 'Minor units.' };

type Numbers = Record<string, number>;
const numbers = (value: object | null): Numbers | null =>
  value === null ? null : { ...(value as Numbers) };

export class CommissionFieldBody {
  @ApiProperty({
    enum: ['rateBps', 'reductionBps', 'floorBps', 'months', 'number', 'leadDays'],
  })
  name!: string;
  @ApiProperty() min!: number;
  @ApiProperty() max!: number;
  @ApiProperty({
    type: Boolean,
    nullable: true,
    description:
      'Whether a higher number is worse for sellers; null: neither way costs them money.',
  })
  higherIsWorse!: boolean | null;
}

export class NextMarketCommissionBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty(NULLABLE_VALUE) value!: Numbers | null;
  @ApiProperty({ format: 'date-time' }) startsAt!: string;
  @ApiProperty({ description: 'False from two minutes before its start.' }) cancellable!: boolean;
  @ApiProperty({ description: 'Sellers were told of it, so are told when it is cancelled.' })
  sellersTold!: boolean;
}

export class MarketCommissionSettingBody {
  @ApiProperty(SETTING) setting!: string;
  @ApiProperty({ type: [CommissionFieldBody] }) fields!: CommissionFieldBody[];
  @ApiProperty(NULLABLE_VALUE) value!: Numbers | null;
  @ApiProperty({ ...NULLABLE_TIME, description: 'Null: never changed in the panel.' })
  since!: string | null;
  @ApiProperty({ ...NULLABLE_ID, description: 'What a change follows; send it back.' })
  versionId!: string | null;
  @ApiProperty({ type: NextMarketCommissionBody, nullable: true })
  next!: NextMarketCommissionBody | null;
}

export class MarketCommissionCancelledBody {
  @ApiProperty({ format: 'date-time' }) at!: string;
  @ApiProperty(NAME) by!: string | null;
  @ApiProperty() reason!: string;
}

export class MarketCommissionVersionBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty(SETTING) setting!: string;
  @ApiProperty(NULLABLE_VALUE) value!: Numbers | null;
  @ApiProperty({ format: 'date-time' }) startsAt!: string;
  @ApiProperty({ enum: ['scheduled', 'in-force', 'ended', 'cancelled'] }) state!: string;
  @ApiProperty() reason!: string;
  @ApiProperty({ format: 'date-time' }) scheduledAt!: string;
  @ApiProperty(NAME) scheduledBy!: string | null;
  @ApiProperty({ type: MarketCommissionCancelledBody, nullable: true })
  cancelled!: MarketCommissionCancelledBody | null;
}

export class SafetyAmountBody {
  @ApiProperty(MINOR) amount!: string;
  @ApiProperty({ description: 'ISO 4217.' }) currency!: string;
}

export class SafetyLimitsBody {
  @ApiProperty({ type: SafetyAmountBody, nullable: true })
  largestTransfer!: SafetyAmountBody | null;
  @ApiProperty({ type: SafetyAmountBody, nullable: true }) dailyAlert!: SafetyAmountBody | null;
  @ApiProperty({ type: Number, nullable: true }) bankChangeWaitHours!: number | null;
  @ApiProperty({ type: Boolean, nullable: true }) firstPayoutByAdmin!: boolean | null;
}

export class MarketCommissionBody {
  @ApiProperty({ format: 'date-time' }) now!: string;
  @ApiProperty({ description: 'ISO 4217.' }) currency!: string;
  @ApiProperty({ description: 'IANA, the zone every start is a midnight of.' }) timeZone!: string;
  @ApiProperty({ type: [MarketCommissionSettingBody] }) settings!: MarketCommissionSettingBody[];
  @ApiProperty({
    type: [MarketCommissionVersionBody],
    description: 'The latest 200 decisions, newest first.',
  })
  versions!: MarketCommissionVersionBody[];
  @ApiProperty() sellersWithOwnRate!: number;
  @ApiProperty({ description: 'With a commission difference of their own in force.' })
  categoriesWithDifference!: number;
  @ApiProperty({ description: 'Whether commission rewards may be given and used.' })
  rewardsAllowed!: boolean;
  @ApiProperty({ type: SafetyLimitsBody, description: 'Limits that change with a release only.' })
  safety!: SafetyLimitsBody;
}

export class MarketCommissionChangeRequest {
  @ApiProperty(SETTING) setting!: string;
  @ApiProperty(VALUE) value!: Numbers;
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

export class ScheduleMarketCommissionRequest extends MarketCommissionChangeRequest {
  @ApiProperty(REASON) reason!: string;
}

export class CancelMarketCommissionRequest {
  @ApiProperty(REASON) reason!: string;
}

export class CommissionDirectionBody {
  @ApiProperty() field!: string;
  @ApiProperty({ enum: ['worse', 'better', 'neutral', 'same'], description: 'For sellers.' })
  direction!: string;
}

export class CommissionSumBody {
  @ApiProperty() lines!: number;
  @ApiProperty({ ...MINOR, description: 'Sales without tax, before refunds.' }) base!: string;
  @ApiProperty({ ...MINOR, description: 'The commission with the value in force.' }) now!: string;
  @ApiProperty({ ...MINOR, description: 'The commission with the new value.' }) after!: string;
}

export class RewardedSalesBody {
  @ApiProperty() lines!: number;
  @ApiProperty(MINOR) base!: string;
}

export class SalesPreviewBody {
  @ApiProperty() days!: number;
  @ApiProperty({
    type: CommissionSumBody,
    nullable: true,
    description: 'Null: the setting does not touch ordinary sales.',
  })
  standard!: CommissionSumBody | null;
  @ApiProperty({ type: CommissionSumBody, description: "Sales to sellers' exclusive customers." })
  exclusive!: CommissionSumBody;
  @ApiProperty({ type: RewardedSalesBody, description: 'With a reward: not in the sums.' })
  rewarded!: RewardedSalesBody;
}

export class TouchedSellersBody {
  @ApiProperty() touched!: number;
  @ApiProperty() all!: number;
}

export class MarketCommissionPreviewBody {
  @ApiProperty(SETTING) setting!: string;
  @ApiProperty(NULLABLE_VALUE) before!: Numbers | null;
  @ApiProperty(VALUE) after!: Numbers;
  @ApiProperty({ type: [CommissionDirectionBody] }) directions!: CommissionDirectionBody[];
  @ApiProperty({ description: 'One number got worse: sellers are told when it is scheduled.' })
  worseForSellers!: boolean;
  @ApiProperty() noticeHours!: number;
  @ApiProperty({ format: 'date-time' }) startsAt!: string;
  @ApiProperty({ example: '2027-03-01' }) earliestDay!: string;
  @ApiProperty({ description: 'It would start before `earliestDay` and cannot be scheduled.' })
  tooEarly!: boolean;
  @ApiProperty({ description: 'It may also start at once (`startsOn` null).' }) atOnce!: boolean;
  @ApiProperty({ description: 'What the two-step code is asked for.' }) subject!: string;
  @ApiProperty() currency!: string;
  @ApiProperty() timeZone!: string;
  @ApiProperty({
    type: TouchedSellersBody,
    nullable: true,
    description: 'Approved sellers; null: they cannot be counted now.',
  })
  sellers!: TouchedSellersBody | null;
  @ApiProperty({
    type: SalesPreviewBody,
    nullable: true,
    description: 'Null: the setting does not touch the commission of a sale.',
  })
  sales!: SalesPreviewBody | null;
}

export class MarketCommissionRefBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
}

const money = (value: Money | null): SafetyAmountBody | null =>
  value === null ? null : { amount: value.amount.toString(), currency: value.currency };

export const marketCommissionBody = (view: MarketCommissionView): MarketCommissionBody => ({
  now: view.now.toString(),
  currency: view.currency,
  timeZone: view.timeZone,
  settings: view.settings.map(({ setting, fields, value, since, versionId, next }) => ({
    setting,
    fields: fields.map((field) => ({ ...field })),
    value: numbers(value),
    since: since?.toString() ?? null,
    versionId,
    next:
      next === null
        ? null
        : { ...next, value: numbers(next.value), startsAt: next.startsAt.toString() },
  })),
  versions: view.versions.map(({ value, startsAt, scheduledAt, cancelled, ...version }) => ({
    ...version,
    value: numbers(value),
    startsAt: startsAt.toString(),
    scheduledAt: scheduledAt.toString(),
    cancelled: cancelled === null ? null : { ...cancelled, at: cancelled.at.toString() },
  })),
  sellersWithOwnRate: view.sellersWithOwnRate,
  categoriesWithDifference: view.categoriesWithDifference,
  rewardsAllowed: view.rewardsAllowed,
  safety: {
    ...view.safety,
    largestTransfer: money(view.safety.largestTransfer),
    dailyAlert: money(view.safety.dailyAlert),
  },
});

const sum = ({ lines, base, now, after }: CommissionSum): CommissionSumBody => ({
  lines,
  base: base.toString(),
  now: now.toString(),
  after: after.toString(),
});

const salesBody = (sales: NonNullable<MarketCommissionPreview['sales']>): SalesPreviewBody => ({
  days: sales.days,
  standard: sales.standard === null ? null : sum(sales.standard),
  exclusive: sum(sales.exclusive),
  rewarded: { lines: sales.rewarded.lines, base: sales.rewarded.base.toString() },
});

export const marketCommissionPreviewBody = (
  preview: MarketCommissionPreview,
): MarketCommissionPreviewBody => ({
  setting: preview.setting,
  before: numbers(preview.before),
  after: numbers(preview.after)!,
  directions: preview.directions.map((row) => ({ ...row })),
  worseForSellers: preview.worseForSellers,
  noticeHours: preview.noticeHours,
  startsAt: preview.startsAt.toString(),
  earliestDay: preview.earliestDay,
  tooEarly: preview.tooEarly,
  atOnce: preview.atOnce,
  subject: preview.subject,
  currency: preview.currency,
  timeZone: preview.timeZone,
  sellers: preview.sellers === null ? null : { ...preview.sellers },
  sales: preview.sales === null ? null : salesBody(preview.sales),
});
