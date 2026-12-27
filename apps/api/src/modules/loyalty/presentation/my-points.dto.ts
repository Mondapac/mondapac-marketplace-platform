import { ApiProperty } from '@nestjs/swagger';
import type { Redemption } from '../application/use-cases/redeem-points.use-case';
import type { MyEarning } from '../application/use-cases/view-my-earning.use-case';
import type { MyPoints } from '../application/use-cases/view-my-points.use-case';
import { ACTIVITY_KINDS } from '../domain/activities';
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

class RewardPlanBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'string' },
    description: 'By language code.',
  })
  names!: Record<string, string>;
  @ApiProperty({ description: 'neutral, bronze, silver, gold or brand' }) tone!: string;
}

export class MyWayBody {
  @ApiProperty({ enum: [...ACTIVITY_KINDS] }) kind!: string;
  @ApiProperty({ description: 'Less than usual when the buyer is near the most of the month.' })
  points!: number;
  @ApiProperty({ nullable: true, type: Number, description: 'Times a month; null: once.' })
  perMonth!: number | null;
  @ApiProperty({ nullable: true, type: Number, description: ONLY('SHOPS_IN_MONTH') })
  shops!: number | null;
  @ApiProperty({ description: 'Times this month; for SHOPS_IN_MONTH the shops so far.' })
  done!: number;
  @ApiProperty({
    enum: ['OPEN', 'DONE', 'LIMIT', 'PAUSED'],
    description:
      'LIMIT: the buyer has the most a month gives. PAUSED: the budget of the month is used; ' +
      'purchases go on earning.',
  })
  standing!: string;
}
class MyActivitiesBody {
  @ApiProperty({ format: 'date', description: 'The first day of the month in the Market.' })
  month!: string;
  @ApiProperty({ description: 'Points the buyer can still get this month from all of them.' })
  left!: number;
  @ApiProperty({ type: [MyWayBody] }) ways!: MyWayBody[];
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
  @ApiProperty({
    nullable: true,
    type: Number,
    description: 'Points end after so many months without a purchase.',
  })
  expiryMonths!: number | null;
  @ApiProperty({
    nullable: true,
    type: String,
    format: 'date',
    description:
      'The last day the usable points can be used, in the Market. Null until about 30 days before.',
  })
  endsOn!: string | null;
  @ApiProperty({
    description:
      'That day has passed. The points go within two days, unless an order of before comes in.',
  })
  endIsOver!: boolean;
  @ApiProperty({
    nullable: true,
    type: MyActivitiesBody,
    description: 'Ways to earn beside purchases; null: none is on.',
  })
  activities!: MyActivitiesBody | null;
  @ApiProperty({ type: () => [RedemptionBody], description: 'The newest five, newest first.' })
  redemptions!: RedemptionBody[];
  @ApiProperty({
    type: [RewardPlanBody],
    description: 'The plans named by `planId` above; one that is absent cannot be named.',
  })
  plans!: RewardPlanBody[];
}

class EarningRateBody {
  @ApiProperty({ description: `Orders from this amount of goods. ${MINOR}` }) fromMinor!: string;
  @ApiProperty() rate!: number;
}

class ShopEarningBody {
  @ApiProperty({ format: 'uuid' }) sellerId!: string;
  @ApiProperty({ description: 'Extra points for each major unit of its goods.' }) perMajor!: number;
  @ApiProperty({
    type: [String],
    format: 'uuid',
    nullable: true,
    description: 'On these products only; null: on all it sells.',
  })
  productIds!: string[] | null;
}

export class MyEarningBody {
  @ApiProperty({ description: 'What the points are called.' }) name!: string;
  @ApiProperty() currency!: string;
  @ApiProperty({
    description:
      'Points of an order: goods after discounts (minor units) x `rate` / `divisor`, rounded down. ' +
      'Digits only.',
  })
  divisor!: string;
  @ApiProperty({
    type: [EarningRateBody],
    description: 'Rising; the last row not above the goods of the whole order is its rate.',
  })
  rates!: EarningRateBody[];
  @ApiProperty({
    type: [ShopEarningBody],
    description: 'Of the shops in `shops`, those that give extra points now.',
  })
  shops!: ShopEarningBody[];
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
  expiryMonths: view.expiryMonths,
  endsOn: view.endsOn,
  endIsOver: view.endIsOver,
  activities: view.activities && {
    ...view.activities,
    ways: view.activities.ways.map((way) => ({ ...way })),
  },
  redemptions: view.redemptions.map(redemptionBody),
  plans: view.plans.map(({ id, names, tone }) => ({ id, names: { ...names }, tone })),
});

export const myEarningBody = ({
  name,
  currency,
  divisor,
  rates,
  shops,
}: MyEarning): MyEarningBody => ({
  name,
  currency,
  divisor: String(divisor),
  rates: rates.map(({ fromMinor, rate }) => ({ fromMinor: String(fromMinor), rate })),
  shops: shops.map(({ sellerId, perMajor, productIds }) => ({
    sellerId,
    perMajor,
    productIds: productIds && [...productIds],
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
