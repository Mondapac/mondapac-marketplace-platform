import { ApiProperty } from '@nestjs/swagger';
import type { ApologyView } from '../application/use-cases/give-apology-coupon.use-case';
import type { PendingApologies } from '../application/use-cases/list-pending-apology-coupons.use-case';
import type { ApologyOptions } from '../application/use-cases/view-apology-coupon-options.use-case';
import type { CouponOptions } from '../application/use-cases/view-apology-coupon-options.use-case';
import {
  APOLOGY_DECLINE_REASONS,
  APOLOGY_LIMITS,
  APOLOGY_REASONS,
  APOLOGY_STATUSES,
  type ApologyRecord,
} from '../domain/apology';
import { CouponBody, couponBody, rewardBody } from './coupons.dto';
import { RewardBody } from './promotions.dto';

// Bodies of the apology coupon routes and of the two forms that give a coupon. Amounts are digit
// strings of minor units (ADR-0007).

const MINOR = 'Minor units, digits only.';

export class GiveApologyCouponRequest {
  @ApiProperty({ format: 'uuid' }) customerAccountId!: string;
  @ApiProperty({ format: 'uuid', description: 'A paid order of this customer.' }) orderId!: string;
  @ApiProperty({ format: 'uuid', description: 'One of the options: it says what the coupon is.' })
  promotionId!: string;
  @ApiProperty({ description: `At most the promotion's fixed amount. ${MINOR}`, example: '1500' })
  amountMinor!: string;
  @ApiProperty({ enum: APOLOGY_REASONS }) reason!: string;
  @ApiProperty({
    required: false,
    maxLength: 500,
    description: 'For the admins only, never shown to the customer. Needed for OTHER.',
  })
  note?: string;
  @ApiProperty({ required: false, format: 'date-time' }) endsAt?: string;
  @ApiProperty({
    minLength: 8,
    maxLength: 100,
    description: 'A key the caller makes for this one apology: again is the same answer.',
  })
  issueKey!: string;
}

export class DeclineApologyCouponRequest {
  @ApiProperty({ enum: APOLOGY_DECLINE_REASONS }) reason!: string;
}

export class ApologyCouponBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({
    enum: APOLOGY_STATUSES,
    description:
      'GIVEN: within the limits. PENDING: waits for a second admin, no coupon yet. APPROVED, ' +
      "DECLINED: by a second admin. CLOSED: the customer's account was deleted.",
  })
  status!: string;
  @ApiProperty({ nullable: true, enum: APOLOGY_LIMITS, description: 'The limit it passed.' })
  overLimit!: string | null;
  @ApiProperty({
    nullable: true,
    type: String,
    format: 'uuid',
    description:
      'Null without customers.customers.view among those that wait, and in the answer to a decision.',
  })
  customerAccountId!: string | null;
  @ApiProperty({ format: 'uuid' }) orderId!: string;
  @ApiProperty({ format: 'uuid' }) promotionId!: string;
  @ApiProperty({ description: MINOR }) amountMinor!: string;
  @ApiProperty() currency!: string;
  @ApiProperty({ enum: APOLOGY_REASONS }) reason!: string;
  @ApiProperty({ nullable: true, type: String }) note!: string | null;
  @ApiProperty({ nullable: true, type: String }) endsAt!: string | null;
  @ApiProperty() requestedAt!: string;
  @ApiProperty({ nullable: true, type: String }) decidedAt!: string | null;
  @ApiProperty({ nullable: true, enum: APOLOGY_DECLINE_REASONS }) declineReason!: string | null;
}

export class ApologyCouponAnswerBody extends ApologyCouponBody {
  @ApiProperty({ nullable: true, type: CouponBody, description: 'Null while there is no coupon.' })
  coupon!: CouponBody | null;
}

export class PendingApologyCouponBody extends ApologyCouponBody {
  @ApiProperty({ nullable: true, type: String }) promotionName!: string | null;
  @ApiProperty({ nullable: true, type: String, description: 'Null when it cannot be read.' })
  requestedByName!: string | null;
  @ApiProperty({ description: 'The caller asked for it: somebody else has to decide.' })
  isOwnRequest!: boolean;
}

export class PendingApologyCouponsBody {
  @ApiProperty({
    type: [PendingApologyCouponBody],
    description: 'At most 100, longest wait first.',
  })
  items!: PendingApologyCouponBody[];
  @ApiProperty() total!: number;
}

export class CouponPromotionOptionBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ type: RewardBody }) reward!: RewardBody;
  @ApiProperty({
    nullable: true,
    type: String,
    description: `The most one use can take off. Null when nothing bounds it. ${MINOR}`,
  })
  perUseMinor!: string | null;
  @ApiProperty() currency!: string;
  @ApiProperty({ nullable: true, type: String }) endsAt!: string | null;
  @ApiProperty({ description: 'Its coupons are good for test orders only.' }) testMode!: boolean;
}

export class CouponOptionsBody {
  @ApiProperty() currency!: string;
  @ApiProperty({ description: "The Market's IANA zone." }) timeZone!: string;
  @ApiProperty({
    description: "The Market's tax ruling is open: only promotions in test mode are offered.",
  })
  testModeOnly!: boolean;
  @ApiProperty({ type: [CouponPromotionOptionBody], description: 'The newest first.' })
  promotions!: CouponPromotionOptionBody[];
}

export class ApologyCouponOptionsBody extends CouponOptionsBody {
  @ApiProperty({ description: `What one order may be given in all. ${MINOR}` })
  perOrderMinor!: string;
  @ApiProperty({
    description: `What one admin may give in a calendar month, gifts included. ${MINOR}`,
  })
  monthlyMinor!: string;
  @ApiProperty({
    description: `What the caller has given this month already, gifts included. ${MINOR}`,
  })
  usedInMonthMinor!: string;
}

const apologyBody = (apology: ApologyRecord): ApologyCouponBody => ({
  id: apology.id,
  status: apology.status,
  overLimit: apology.overLimit,
  customerAccountId: apology.customerAccountId,
  orderId: apology.orderId,
  promotionId: apology.promotionId,
  amountMinor: String(apology.amountMinor),
  currency: apology.currency,
  reason: apology.reason,
  note: apology.note,
  endsAt: apology.endsAt?.toString() ?? null,
  requestedAt: apology.requestedAt.toString(),
  decidedAt: apology.decidedAt?.toString() ?? null,
  declineReason: apology.declineReason,
});

export const apologyAnswerBody = (view: ApologyView): ApologyCouponAnswerBody => ({
  ...apologyBody(view.apology),
  coupon: view.coupon === null ? null : couponBody(view.coupon),
});

/** The answer to a decision: whoever decides may not be allowed to see whose it is. */
export const decidedApologyBody = (view: ApologyView): ApologyCouponBody => ({
  ...apologyBody(view.apology),
  customerAccountId: null,
});

export const pendingApologiesBody = (view: PendingApologies): PendingApologyCouponsBody => ({
  items: view.items.map((one) => ({
    ...apologyBody(one.apology),
    customerAccountId: view.seesCustomers ? one.apology.customerAccountId : null,
    promotionName: one.promotionName,
    requestedByName: one.requestedByLabel,
    isOwnRequest: one.isOwnRequest,
  })),
  total: view.total,
});

export const couponOptionsBody = (view: CouponOptions): CouponOptionsBody => ({
  currency: view.currency,
  timeZone: view.timeZone,
  testModeOnly: view.testModeOnly,
  promotions: view.promotions.map((one) => ({
    id: one.id,
    name: one.name,
    reward: rewardBody(one.reward),
    perUseMinor: one.perUseMinor === null ? null : String(one.perUseMinor),
    currency: one.currency,
    endsAt: one.endsAt?.toString() ?? null,
    testMode: one.testMode,
  })),
});

export const apologyOptionsBody = (view: ApologyOptions): ApologyCouponOptionsBody => ({
  ...couponOptionsBody(view),
  perOrderMinor: String(view.limits.perOrderMinor),
  monthlyMinor: String(view.limits.monthlyPerStaffMinor),
  usedInMonthMinor: String(view.usedInMonthMinor),
});
