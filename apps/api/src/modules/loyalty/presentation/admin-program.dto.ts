import { ApiProperty } from '@nestjs/swagger';
import type { ProgramVersions } from '../application/use-cases/list-program-versions.use-case';
import type { ProgramPreview } from '../application/use-cases/preview-program.use-case';
import type { ProgramName } from '../application/use-cases/rename-program.use-case';
import type { RedemptionSwitch } from '../application/use-cases/switch-redemption.use-case';
import type { ProgramView } from '../application/use-cases/view-program.use-case';
import type { ProgramCost } from '../domain/program-cost';
import type { ProgramLoss } from '../domain/program-losses';
import type { ProgramVersion } from '../domain/program-terms';
import { REWARD_KINDS, rewardJson } from '../domain/rewards';

// Bodies of the points program (marketing plan PR 6.2). Amounts are digit strings of minor units
// (ADR-0007); a rate is hundredths of a point for one major unit: 150 is 1.5 points.

const MINOR = 'Minor units, digits only.';
const ONLY = (kinds: string) => `Only for ${kinds}.`;
const PLAN_RATES = {
  type: 'object',
  additionalProperties: { type: 'integer' },
  description: 'The rate of each plan, by plan id. A plan that is missing has the base rate.',
} as const;

export class RateRowBody {
  @ApiProperty({ description: `The range starts here; the first one is "0". ${MINOR}` })
  fromMinor!: string;
  @ApiProperty({ description: 'Off: these orders have the rate of the range below.' })
  on!: boolean;
  @ApiProperty({ description: 'For buyers without a plan. 0 to 1000.' }) base!: number;
  @ApiProperty(PLAN_RATES) plans!: Record<string, number>;
}

export class RewardBody {
  @ApiProperty({
    nullable: true,
    type: String,
    format: 'uuid',
    description: 'Null for a new reward; keep the one that was read to change a reward.',
  })
  id!: string | null;
  @ApiProperty({ enum: [...REWARD_KINDS] }) kind!: string;
  @ApiProperty() on!: boolean;
  @ApiProperty({ minimum: 1, maximum: 1_000_000 }) points!: number;
  @ApiProperty({ nullable: true, type: Number, description: 'Times per buyer; null: no limit.' })
  perMonth!: number | null;
  @ApiProperty({ nullable: true, type: Number, description: 'Times per buyer; null: no limit.' })
  perYear!: number | null;
  @ApiProperty({ required: false, description: `${ONLY('COUPON and STORE_CREDIT')} ${MINOR}` })
  amountMinor?: string;
  @ApiProperty({ required: false, description: `${ONLY('COUPON and FREE_DELIVERY')} ${MINOR}` })
  minSpendMinor?: string;
  @ApiProperty({ required: false, description: ONLY('COUPON and FREE_DELIVERY') }) days?: number;
  @ApiProperty({ required: false, format: 'uuid', description: ONLY('PLAN') }) planId?: string;
  @ApiProperty({ required: false, description: ONLY('PLAN') }) months?: number;
  @ApiProperty({
    required: false,
    nullable: true,
    type: Number,
    description: `${ONLY('PLAN')} In place of the plan's own number; null: as the plan has it.`,
  })
  freeDeliveriesPerMonth?: number | null;
}

export class ProgramDraftRequest {
  @ApiProperty({ type: [RateRowBody], description: '1 to 20 ranges, rising.' })
  rates!: RateRowBody[];
  @ApiProperty({ type: [RewardBody], description: 'At most 30.' }) rewards!: RewardBody[];
  @ApiProperty({ minimum: 1, maximum: 60, description: 'Months without a purchase.' })
  expiryMonths!: number;
}

export class PublishProgramRequest extends ProgramDraftRequest {
  @ApiProperty({
    nullable: true,
    type: String,
    format: 'date',
    description:
      'The day of the Market it starts; null: now. A change that takes something away from buyers ' +
      'needs a day from `earliestWorseStart` on.',
  })
  startsOn!: string | null;
  @ApiProperty({ description: '`lastVersion` as it was read; 0 before the first.' })
  expectedVersion!: number;
}

export class CancelProgramChangeRequest {
  @ApiProperty({ description: 'The version that waits to start.' }) version!: number;
}

export class RenameProgramRequest {
  @ApiProperty({ maxLength: 30, description: "Letters, digits, spaces and ' & . -" })
  name!: string;
  @ApiProperty({ description: 'The version of the name as it was read; 0 before the first.' })
  expectedVersion!: number;
}

export class SwitchRedemptionRequest {
  @ApiProperty({ description: 'False stops it at once, without a two-step code.' }) on!: boolean;
  @ApiProperty({
    required: false,
    description: 'To start: the version of the switch as it was read, 0 before the first.',
  })
  expectedVersion?: number;
}

export class ProgramVersionBody extends ProgramDraftRequest {
  @ApiProperty() version!: number;
  @ApiProperty() currency!: string;
  @ApiProperty({ description: 'It takes something away from buyers.' }) worse!: boolean;
  @ApiProperty({ format: 'date-time' }) startsAt!: string;
  @ApiProperty({ format: 'date-time' }) publishedAt!: string;
  @ApiProperty({ nullable: true, type: String, format: 'date-time' }) cancelledAt!: string | null;
}

export class ProgramHistoryItemBody extends ProgramVersionBody {
  @ApiProperty({ nullable: true, type: String }) publishedByName!: string | null;
}
export class ProgramHistoryBody {
  @ApiProperty({ type: [ProgramHistoryItemBody], description: 'The newest first.' })
  items!: ProgramHistoryItemBody[];
  @ApiProperty({ nullable: true, type: Number, description: 'The `before` of the next page.' })
  next!: number | null;
}

export class ProgramLossBody {
  @ApiProperty({ enum: ['RATE', 'REWARD', 'LIFE'] }) kind!: string;
  @ApiProperty({
    required: false,
    nullable: true,
    type: String,
    description: `${ONLY('RATE')} Null: buyers without a plan.`,
  })
  planId?: string | null;
  @ApiProperty({ required: false, description: `${ONLY('RATE')} ${MINOR}` }) fromMinor?: string;
  @ApiProperty({ required: false, description: ONLY('RATE and LIFE') }) before?: number;
  @ApiProperty({ required: false, description: ONLY('RATE and LIFE') }) after?: number;
  @ApiProperty({ required: false, format: 'uuid', description: ONLY('REWARD') }) rewardId?: string;
  @ApiProperty({
    required: false,
    enum: ['REMOVED', 'DEARER', 'WORSE'],
    description: ONLY('REWARD'),
  })
  change?: string;
}

export class ScheduledProgramBody extends ProgramVersionBody {
  @ApiProperty({ type: [ProgramLossBody] }) losses!: ProgramLossBody[];
}
export class ProgramNameBody {
  @ApiProperty() version!: number;
  @ApiProperty() name!: string;
}
export class PlanColumnBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() name!: string;
  @ApiProperty() programName!: string;
  @ApiProperty({ description: 'Only a published plan can be a reward.' }) published!: boolean;
}
export class ProgramLimitsBody {
  @ApiProperty({ description: `The most money one reward may give. ${MINOR}` })
  maxRewardMinor!: string;
  @ApiProperty({ description: 'The most the points may give back, in basis points.' })
  maxReturnBps!: number;
  @ApiProperty({ description: 'The least points of a free delivery.' }) minDeliveryPoints!: number;
  @ApiProperty({ description: 'The least points of one month of a plan.' })
  minPlanMonthPoints!: number;
  @ApiProperty({
    description:
      'False: a change that takes something away is refused, as buyers are not told yet.',
  })
  lossNoticeOn!: boolean;
}

export class RedemptionSwitchBody {
  @ApiProperty() version!: number;
  @ApiProperty({ description: 'Buyers can turn points into rewards.' }) on!: boolean;
}

export class ProgramBody {
  @ApiProperty({ nullable: true, type: ProgramVersionBody }) current!: ProgramVersionBody | null;
  @ApiProperty({ nullable: true, type: ScheduledProgramBody })
  scheduled!: ScheduledProgramBody | null;
  @ApiProperty() lastVersion!: number;
  @ApiProperty({ nullable: true, type: ProgramNameBody }) name!: ProgramNameBody | null;
  @ApiProperty({ type: RedemptionSwitchBody, description: "The admins' own stop." })
  redemption!: RedemptionSwitchBody;
  @ApiProperty({ type: [PlanColumnBody] }) plans!: PlanColumnBody[];
  @ApiProperty() currency!: string;
  @ApiProperty() timeZone!: string;
  @ApiProperty({ type: ProgramLimitsBody }) limits!: ProgramLimitsBody;
  @ApiProperty({ format: 'date' }) earliestWorseStart!: string;
  @ApiProperty({ description: 'Purchases earn points: the Market has the program on.' })
  enabled!: boolean;
  @ApiProperty({ description: "The Market's tax answer is in; without it nothing is earned." })
  taxConfirmed!: boolean;
}

export class ProgramCostRowBody {
  @ApiProperty() fromMinor!: string;
  @ApiProperty() baseMinor!: string;
  @ApiProperty({ type: 'object', additionalProperties: { type: 'string' } })
  plans!: Record<string, string>;
}
export class ProgramCostBody {
  @ApiProperty({
    type: [ProgramCostRowBody],
    description: 'What 100 major units of goods cost with the best money reward, at most.',
  })
  rows!: ProgramCostRowBody[];
  @ApiProperty() lowBps!: number;
  @ApiProperty() highBps!: number;
}
export class ProgramMonthBody {
  @ApiProperty({ description: 'Goods paid in the last 30 days.' }) salesMinor!: string;
  @ApiProperty() lowMinor!: string;
  @ApiProperty() highMinor!: string;
}
export class ProgramFieldBody {
  @ApiProperty() path!: string;
  @ApiProperty() code!: string;
}
export class ProgramPreviewBody {
  @ApiProperty({ type: [ProgramFieldBody], description: 'Empty: it can be published.' })
  fields!: ProgramFieldBody[];
  @ApiProperty({ type: [ProgramLossBody] }) losses!: ProgramLossBody[];
  @ApiProperty() unchanged!: boolean;
  @ApiProperty({ nullable: true, type: String, format: 'date', description: 'Null: at once.' })
  earliestStart!: string | null;
  @ApiProperty({ nullable: true, type: ProgramCostBody }) cost!: ProgramCostBody | null;
  @ApiProperty({ nullable: true, type: ProgramMonthBody }) month!: ProgramMonthBody | null;
}

export const programVersionBody = (one: ProgramVersion): ProgramVersionBody => ({
  version: one.version,
  currency: one.currency,
  worse: one.worse,
  startsAt: one.effectiveFrom.toString(),
  publishedAt: one.publishedAt.toString(),
  cancelledAt: one.cancelledAt?.toString() ?? null,
  rates: one.rows.map(({ fromMinor, on, base, plans }) => ({
    fromMinor: String(fromMinor),
    on,
    base,
    plans: Object.fromEntries(plans),
  })),
  rewards: one.rewards.map(rewardJson),
  expiryMonths: one.expiryMonths,
});

const lossBody = (loss: ProgramLoss): ProgramLossBody =>
  loss.kind === 'RATE' ? { ...loss, fromMinor: String(loss.fromMinor) } : loss;

export const programNameBody = ({ version, name }: ProgramName): ProgramNameBody => ({
  version,
  name,
});

export const redemptionSwitchBody = ({ version, on }: RedemptionSwitch): RedemptionSwitchBody => ({
  version,
  on,
});

export const programBody = (view: ProgramView): ProgramBody => ({
  current: view.current && programVersionBody(view.current),
  scheduled: view.scheduled && {
    ...programVersionBody(view.scheduled.version),
    losses: view.scheduled.losses.map(lossBody),
  },
  lastVersion: view.lastVersion,
  name: view.name && programNameBody(view.name),
  redemption: redemptionSwitchBody(view.redemption),
  plans: view.plans.map(({ id, name, programName, published }) => ({
    id,
    name,
    programName,
    published,
  })),
  currency: view.settings.currency,
  timeZone: view.settings.timeZone,
  limits: {
    maxRewardMinor: String(view.settings.maxRewardMinor),
    maxReturnBps: view.settings.maxReturnBps,
    minDeliveryPoints: view.settings.minDeliveryPoints,
    minPlanMonthPoints: view.settings.minPlanMonthPoints,
    lossNoticeOn: view.settings.lossNoticeOn,
  },
  earliestWorseStart: view.earliestWorseStart.toString(),
  enabled: view.settings.enabled,
  taxConfirmed: view.settings.taxConfirmed,
});

export const programHistoryBody = ({ items, next }: ProgramVersions): ProgramHistoryBody => ({
  items: items.map(({ version, publishedByName }) => ({
    ...programVersionBody(version),
    publishedByName,
  })),
  next,
});

const costBody = ({ rows, lowBps, highBps }: ProgramCost): ProgramCostBody => ({
  rows: rows.map(({ fromMinor, baseMinor, plans }) => ({
    fromMinor: String(fromMinor),
    baseMinor: String(baseMinor),
    plans: Object.fromEntries([...plans].map(([id, cost]) => [id, String(cost)])),
  })),
  lowBps,
  highBps,
});

export const programPreviewBody = (preview: ProgramPreview): ProgramPreviewBody => ({
  fields: preview.fields.map(({ path, code }) => ({ path, code })),
  losses: preview.losses.map(lossBody),
  unchanged: preview.unchanged,
  earliestStart: preview.earliestStart?.toString() ?? null,
  cost: preview.cost && costBody(preview.cost),
  month: preview.month && {
    salesMinor: String(preview.month.salesMinor),
    lowMinor: String(preview.month.lowMinor),
    highMinor: String(preview.month.highMinor),
  },
});
