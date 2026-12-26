import { ApiProperty } from '@nestjs/swagger';
import type { ReferralPreview } from '../application/use-cases/preview-referral-program.use-case';
import type { ReferralProgramView } from '../application/use-cases/view-referral-program.use-case';
import type { ReferralVersions } from '../application/use-cases/list-referral-versions.use-case';
import {
  REFERRAL_COST_KINDS,
  REFERRAL_SIDES,
  type ReferralReward,
  type ReferralTermsRecord,
} from '../domain/referral-terms';

// Bodies of the buyer referral reward (marketing plan PR 3.3). Amounts are digit strings of minor
// units (ADR-0007).

const MINOR = 'Minor units, digits only.';

export class ReferralCouponBody {
  @ApiProperty({
    format: 'uuid',
    description: "A running BATCH_CODE promotion of the platform's money with a fixed amount.",
  })
  promotionId!: string;
  @ApiProperty({ description: `At most the promotion's own amount. ${MINOR}` })
  amountMinor!: string;
  @ApiProperty({
    nullable: true,
    type: Number,
    description: '1 to 365 days the coupon is good for; null: as long as its promotion.',
  })
  days!: number | null;
}

export class ReferralRewardBody {
  @ApiProperty({ nullable: true, type: String, description: `Store credit. ${MINOR}` })
  creditMinor!: string | null;
  @ApiProperty({ nullable: true, type: ReferralCouponBody })
  coupon!: ReferralCouponBody | null;
  @ApiProperty({
    nullable: true,
    type: Number,
    description:
      'Points of the points program, 1 to 1000000. They count with what they are worth when the version is published.',
  })
  points!: number | null;
}

export class ReferralTermsRequest {
  @ApiProperty({ description: 'New invites are taken. Friends who joined before finish anyway.' })
  enabled!: boolean;
  @ApiProperty({ description: 'Rewards are only noted, never given.' }) testMode!: boolean;
  @ApiProperty({ description: `The least the friend's first order must keep; 0: any. ${MINOR}` })
  minFirstOrderMinor!: string;
  @ApiProperty({ description: 'The days a friend has for that order.' }) qualifyWithinDays!: number;
  @ApiProperty({ description: 'The most rewarded friends of one referrer.' })
  maxRewardedPerReferrer!: number;
  @ApiProperty({
    description: `What the rewards of one calendar month can cost in all. ${MINOR}`,
  })
  monthlyBudgetMinor!: string;
  @ApiProperty({ type: ReferralRewardBody, description: 'What the buyer who invites gets.' })
  referrer!: ReferralRewardBody;
  @ApiProperty({ type: ReferralRewardBody, description: 'What the friend gets.' })
  referee!: ReferralRewardBody;
}

export class PublishReferralTermsRequest extends ReferralTermsRequest {
  @ApiProperty({ description: 'The version the form was filled from; 0: none was published.' })
  expectedVersion!: number;
}

export class ReferralTermsBody extends ReferralTermsRequest {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() version!: number;
  @ApiProperty() currency!: string;
  @ApiProperty({ format: 'date-time' }) publishedAt!: string;
}

export class ReferralLimitsBody {
  @ApiProperty({
    description: `The most one side may get, credit, coupon and points together. ${MINOR}`,
  })
  maxRewardMinor!: string;
  @ApiProperty() maxRewardedPerReferrer!: number;
  @ApiProperty() qualifyWithinDays!: number;
}

export class ReferralProgramBody {
  @ApiProperty({
    nullable: true,
    type: ReferralTermsBody,
    description: 'The version published last; null: none yet.',
  })
  current!: ReferralTermsBody | null;
  @ApiProperty() currency!: string;
  @ApiProperty({ description: "The Market's IANA zone: the month of the budget." })
  timeZone!: string;
  @ApiProperty({ type: ReferralLimitsBody }) limits!: ReferralLimitsBody;
  @ApiProperty({
    description: "The Market's tax ruling is open: only test mode can be switched on.",
  })
  testModeOnly!: boolean;
  @ApiProperty({ description: `What this month's rewarded friends can cost. ${MINOR}` })
  usedInMonthMinor!: string;
}

export class ReferralVersionBody extends ReferralTermsBody {
  @ApiProperty({ nullable: true, type: String, description: 'Null: cannot be named any more.' })
  publishedByName!: string | null;
}

export class ReferralVersionsBody {
  @ApiProperty({ type: [ReferralVersionBody], description: 'The newest first.' })
  items!: ReferralVersionBody[];
  @ApiProperty({ nullable: true, type: Number, description: 'The `before` of the next page.' })
  next!: number | null;
}

export class ReferralIssueBody {
  @ApiProperty() path!: string;
  @ApiProperty() code!: string;
}

export class ReferralCostLineBody {
  @ApiProperty({ enum: REFERRAL_COST_KINDS }) kind!: string;
  @ApiProperty({ description: MINOR }) amountMinor!: string;
}

export class ReferralPaybackBody {
  @ApiProperty({ description: `The example order. ${MINOR}` }) orderMinor!: string;
  @ApiProperty({ description: `The commission of it less the card fee. ${MINOR}` })
  keptMinor!: string;
  @ApiProperty({ description: 'How many such orders pay one friend back.' }) orders!: number;
}

export class ReferralCostBody {
  @ApiProperty({ type: [ReferralCostLineBody] }) lines!: ReferralCostLineBody[];
  @ApiProperty({ description: `The most one rewarded friend can cost. ${MINOR}` })
  totalMinor!: string;
  @ApiProperty({ description: "How many friends a month's budget rewards." })
  friendsAMonth!: number;
  @ApiProperty({
    nullable: true,
    type: ReferralPaybackBody,
    description: 'Null when the Market does not say what an order leaves.',
  })
  payback!: ReferralPaybackBody | null;
}

export class ReferralPreviewBody {
  @ApiProperty({ type: [ReferralIssueBody], description: 'What stops it from being published.' })
  fields!: ReferralIssueBody[];
  @ApiProperty({ description: 'A program can leave test mode only after the tax ruling.' })
  taxRulingPending!: boolean;
  @ApiProperty({
    nullable: true,
    type: ReferralCostBody,
    description: 'Null while the terms are not valid.',
  })
  cost!: ReferralCostBody | null;
  @ApiProperty({ description: `What this month's rewarded friends can cost. ${MINOR}` })
  usedInMonthMinor!: string;
  @ApiProperty({
    enum: REFERRAL_SIDES,
    isArray: true,
    description: 'The sides whose coupon promotion ends within 30 days.',
  })
  couponEndsSoon!: string[];
}

export const referralRewardBody = ({
  creditMinor,
  coupon,
  points,
}: ReferralReward): ReferralRewardBody => ({
  creditMinor: creditMinor === null ? null : String(creditMinor),
  coupon:
    coupon === null
      ? null
      : {
          promotionId: coupon.promotionId,
          amountMinor: String(coupon.amountMinor),
          days: coupon.days,
        },
  points: points?.count ?? null,
});

export const referralTermsBody = (terms: ReferralTermsRecord): ReferralTermsBody => ({
  id: terms.id,
  version: terms.version,
  enabled: terms.enabled,
  testMode: terms.testMode,
  currency: terms.currency,
  minFirstOrderMinor: String(terms.minFirstOrderMinor),
  qualifyWithinDays: terms.qualifyWithinDays,
  maxRewardedPerReferrer: terms.maxRewardedPerReferrer,
  monthlyBudgetMinor: String(terms.monthlyBudgetMinor),
  referrer: referralRewardBody(terms.referrer),
  referee: referralRewardBody(terms.referee),
  publishedAt: terms.publishedAt.toString(),
});

export const referralProgramBody = (view: ReferralProgramView): ReferralProgramBody => ({
  current: view.current === null ? null : referralTermsBody(view.current),
  currency: view.currency,
  timeZone: view.timeZone,
  limits: { ...view.limits, maxRewardMinor: String(view.limits.maxRewardMinor) },
  testModeOnly: view.testModeOnly,
  usedInMonthMinor: String(view.usedInMonthMinor),
});

export const referralVersionsBody = (view: ReferralVersions): ReferralVersionsBody => ({
  items: view.items.map(({ terms, publishedByName }) => ({
    ...referralTermsBody(terms),
    publishedByName,
  })),
  next: view.next,
});

export const referralPreviewBody = (view: ReferralPreview): ReferralPreviewBody => ({
  fields: view.fields.map(({ path, code }) => ({ path, code })),
  taxRulingPending: view.taxRulingPending,
  cost:
    view.cost === null
      ? null
      : {
          lines: view.cost.lines.map((line) => ({
            kind: line.kind,
            amountMinor: String(line.amountMinor),
          })),
          totalMinor: String(view.cost.totalMinor),
          friendsAMonth: Number(view.cost.friendsAMonth),
          payback:
            view.cost.payback === null
              ? null
              : {
                  orderMinor: String(view.cost.payback.orderMinor),
                  keptMinor: String(view.cost.payback.keptMinor),
                  orders: Number(view.cost.payback.orders),
                },
        },
  usedInMonthMinor: String(view.usedInMonthMinor),
  couponEndsSoon: [...view.couponEndsSoon],
});
