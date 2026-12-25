import { ApiProperty } from '@nestjs/swagger';
import type { GiftCouponView } from '../application/use-cases/grant-coupon.use-case';
import type { PendingGiftCoupons } from '../application/use-cases/list-pending-gift-coupons.use-case';
import type { GiftCouponOptions } from '../application/use-cases/view-coupon-options.use-case';
import { APOLOGY_STATUSES } from '../domain/apology';
import { GIFT_DECLINE_REASONS, GIFT_LIMITS, type GiftCouponRecord } from '../domain/gift-coupon';
import { CouponOptionsBody, couponOptionsBody } from './admin-apology-coupons.dto';
import { CouponBody, couponBody } from './coupons.dto';

// Bodies of the gift coupons and their limits. Amounts are digit strings of minor units (ADR-0007).

const MINOR = 'Minor units, digits only.';

export class DeclineGiftCouponRequest {
  @ApiProperty({ enum: GIFT_DECLINE_REASONS }) reason!: string;
}

export class GiftCouponBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({
    enum: APOLOGY_STATUSES,
    description:
      'GIVEN: within the limits. PENDING: waits for a second admin, no coupon yet. APPROVED, ' +
      "DECLINED: by a second admin. CLOSED: the customer's account was deleted.",
  })
  status!: string;
  @ApiProperty({ nullable: true, enum: GIFT_LIMITS, description: 'The limit it passed.' })
  overLimit!: string | null;
  @ApiProperty({
    nullable: true,
    type: String,
    format: 'uuid',
    description:
      'Null without customers.customers.view among those that wait, and in the answer to a decision.',
  })
  customerAccountId!: string | null;
  @ApiProperty({ format: 'uuid' }) promotionId!: string;
  @ApiProperty({
    description: `The most it can cost, every use at its full value: what the limits count. ${MINOR}`,
  })
  valueMinor!: string;
  @ApiProperty() currency!: string;
  @ApiProperty() maxUses!: number;
  @ApiProperty({ nullable: true, type: String }) note!: string | null;
  @ApiProperty({ nullable: true, type: String }) endsAt!: string | null;
  @ApiProperty() requestedAt!: string;
  @ApiProperty({ nullable: true, type: String }) decidedAt!: string | null;
  @ApiProperty({ nullable: true, enum: GIFT_DECLINE_REASONS }) declineReason!: string | null;
}

export class GiftCouponAnswerBody extends GiftCouponBody {
  @ApiProperty({ nullable: true, type: CouponBody, description: 'Null while there is no coupon.' })
  coupon!: CouponBody | null;
}

export class PendingGiftCouponBody extends GiftCouponBody {
  @ApiProperty({ nullable: true, type: String }) promotionName!: string | null;
  @ApiProperty({ nullable: true, type: String, description: 'Null when it cannot be read.' })
  requestedByName!: string | null;
  @ApiProperty({ description: 'The caller asked for it: somebody else has to decide.' })
  isOwnRequest!: boolean;
}

export class PendingGiftCouponsBody {
  @ApiProperty({ type: [PendingGiftCouponBody], description: 'At most 100, longest wait first.' })
  items!: PendingGiftCouponBody[];
  @ApiProperty() total!: number;
}

export class GiftCouponOptionsBody extends CouponOptionsBody {
  @ApiProperty({
    description: `What one customer may be given in a calendar month, whoever gives it. ${MINOR}`,
  })
  perCustomerMonthlyMinor!: string;
  @ApiProperty({
    description: `What one admin may give in a calendar month, apologies included. ${MINOR}`,
  })
  monthlyMinor!: string;
  @ApiProperty({
    description: `What the caller has given this month already, apologies included. ${MINOR}`,
  })
  usedInMonthMinor!: string;
}

const giftBody = (gift: GiftCouponRecord): GiftCouponBody => ({
  id: gift.id,
  status: gift.status,
  overLimit: gift.overLimit,
  customerAccountId: gift.customerAccountId,
  promotionId: gift.promotionId,
  valueMinor: String(gift.valueMinor),
  currency: gift.currency,
  maxUses: gift.maxUses,
  note: gift.note,
  endsAt: gift.endsAt?.toString() ?? null,
  requestedAt: gift.requestedAt.toString(),
  decidedAt: gift.decidedAt?.toString() ?? null,
  declineReason: gift.declineReason,
});

export const giftAnswerBody = (view: GiftCouponView): GiftCouponAnswerBody => ({
  ...giftBody(view.gift),
  coupon: view.coupon === null ? null : couponBody(view.coupon),
});

/** The answer to a decision: whoever decides may not be allowed to see whose it is. */
export const decidedGiftBody = (view: GiftCouponView): GiftCouponBody => ({
  ...giftBody(view.gift),
  customerAccountId: null,
});

export const pendingGiftsBody = (view: PendingGiftCoupons): PendingGiftCouponsBody => ({
  items: view.items.map((one) => ({
    ...giftBody(one.gift),
    customerAccountId: view.seesCustomers ? one.gift.customerAccountId : null,
    promotionName: one.promotionName,
    requestedByName: one.requestedByLabel,
    isOwnRequest: one.isOwnRequest,
  })),
  total: view.total,
});

export const giftCouponOptionsBody = (view: GiftCouponOptions): GiftCouponOptionsBody => ({
  ...couponOptionsBody(view),
  perCustomerMonthlyMinor: String(view.limits.perCustomerMonthlyMinor),
  monthlyMinor: String(view.limits.monthlyPerStaffMinor),
  usedInMonthMinor: String(view.usedInMonthMinor),
});
