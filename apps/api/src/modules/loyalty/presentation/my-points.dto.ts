import { ApiProperty } from '@nestjs/swagger';
import type { Redemption } from '../application/use-cases/redeem-points.use-case';
import type { MyPoints } from '../application/use-cases/view-my-points.use-case';
import { benefitJson, REWARD_KINDS } from '../domain/rewards';

// What a buyer sees of the points and does with them (marketing PR 6.3). Amounts are digit strings of
// minor units (ADR-0007).

const MINOR = 'Minor units, digits only.';
const ONLY = (kinds: string) => `Only for ${kinds}.`;
const STANDINGS = [
  'AVAILABLE',
  'NOT_ENOUGH_POINTS',
  'MONTH_LIMIT',
  'YEAR_LIMIT',
  'NOT_AVAILABLE',
] as const;

export class BenefitBody {
  @ApiProperty({ enum: [...REWARD_KINDS] }) kind!: string;
  @ApiProperty({ required: false, description: `${ONLY('COUPON and STORE_CREDIT')} ${MINOR}` })
  amountMinor?: string;
  @ApiProperty({ required: false, description: `${ONLY('COUPON and FREE_DELIVERY')} ${MINOR}` })
  minSpendMinor?: string;
  @ApiProperty({ required: false, description: ONLY('COUPON and FREE_DELIVERY') }) days?: number;
  @ApiProperty({ required: false, format: 'uuid', description: ONLY('PLAN') }) planId?: string;
  @ApiProperty({ required: false, description: ONLY('PLAN') }) months?: number;
  @ApiProperty({ required: false, nullable: true, type: Number, description: ONLY('PLAN') })
  freeDeliveriesPerMonth?: number | null;
}

export class MyRewardBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() points!: number;
  @ApiProperty({ nullable: true, type: Number, description: 'Null: no limit.' })
  perMonth!: number | null;
  @ApiProperty({ nullable: true, type: Number, description: 'Null: no limit.' })
  perYear!: number | null;
  @ApiProperty({ type: BenefitBody }) benefit!: BenefitBody;
  @ApiProperty({ enum: [...STANDINGS] }) standing!: string;
}

export class MyPointsBody {
  @ApiProperty({ nullable: true, type: String, description: 'What the points are called.' })
  name!: string | null;
  @ApiProperty({ description: 'Points on their way, digits only.' }) pending!: string;
  @ApiProperty({ description: 'Usable points; below zero after a refund of points already used.' })
  available!: string;
  @ApiProperty({ nullable: true, type: Number, description: 'Send it with a redemption.' })
  programVersion!: number | null;
  @ApiProperty({ nullable: true, type: String }) currency!: string | null;
  @ApiProperty({ type: [MyRewardBody], description: 'The cheapest first.' })
  rewards!: MyRewardBody[];
}

export class RedeemRequestBody {
  @ApiProperty({ format: 'uuid' }) rewardId!: string;
  @ApiProperty({ description: '`programVersion` as it was read: the price the buyer saw.' })
  programVersion!: number;
  @ApiProperty({
    format: 'uuid',
    description: 'A new one per press of the button; sent again, it answers the same redemption.',
  })
  requestKey!: string;
}

export class RedemptionBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({
    enum: ['HELD', 'DONE', 'RETURNED', 'ENDED'],
    description:
      'HELD: the points are taken and the reward is being made, mostly within seconds. RETURNED: ' +
      'the points are back; see `refusal`.',
  })
  state!: string;
  @ApiProperty({
    nullable: true,
    type: String,
    enum: ['STOPPED', 'EMAIL_NOT_VERIFIED', 'ACCOUNT_CHECK', 'NOT_AVAILABLE'],
  })
  refusal!: string | null;
  @ApiProperty() points!: number;
  @ApiProperty() currency!: string;
  @ApiProperty({ type: BenefitBody }) benefit!: BenefitBody;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
}

export const myPointsBody = (view: MyPoints): MyPointsBody => ({
  name: view.name,
  pending: String(view.pending),
  available: String(view.available),
  programVersion: view.programVersion,
  currency: view.currency,
  rewards: view.rewards.map(({ reward, standing }) => ({
    id: reward.id,
    points: reward.points,
    perMonth: reward.perMonth,
    perYear: reward.perYear,
    benefit: benefitJson(reward.benefit),
    standing,
  })),
});

export const redemptionBody = (one: Redemption): RedemptionBody => ({
  id: one.id,
  state: one.state,
  refusal: one.refusal,
  points: one.points,
  currency: one.currency,
  benefit: benefitJson(one.benefit),
  createdAt: one.createdAt.toString(),
});
