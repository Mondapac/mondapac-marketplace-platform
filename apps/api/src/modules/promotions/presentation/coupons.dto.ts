import { ApiProperty } from '@nestjs/swagger';
import type { CouponView } from '../application/use-cases/grant-coupon.use-case';
import type { CouponPage } from '../application/use-cases/list-customer-coupons.use-case';
import type { MyCoupon } from '../application/use-cases/list-my-coupons.use-case';
import {
  COUPON_CANCEL_REASONS,
  COUPON_SOURCES,
  COUPON_STATES,
  couponEndsAt,
  withCouponAmount,
} from '../domain/coupon';
import { RewardBody } from './promotions.dto';

const MINOR = 'Minor units, digits only.';
const STATE =
  'ready; held: every use left is in an unpaid checkout; used: every use is in a paid order; ' +
  'ended; cancelled.';

export class GrantCouponRequest {
  @ApiProperty({ format: 'uuid', description: 'An active customer of the Market.' })
  customerAccountId!: string;
  @ApiProperty({
    required: false,
    default: 1,
    maximum: 1000,
    description: 'How many orders may use the coupon.',
  })
  maxUses?: number;
  @ApiProperty({
    required: false,
    description: `Takes this much off instead of the promotion's fixed amount, and at most that. ${MINOR}`,
    example: '1500',
  })
  amountMinor?: string;
  @ApiProperty({
    required: false,
    format: 'date-time',
    description: "The coupon's own end, not after its promotion's.",
  })
  endsAt?: string;
  @ApiProperty({
    minLength: 8,
    maxLength: 100,
    description:
      'A key the caller makes for this one coupon (letters, digits, `:`, `_`, `-`): the same key ' +
      'again answers the same coupon and gives no second one.',
  })
  issueKey!: string;
}

export class CouponBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ format: 'uuid' }) customerAccountId!: string;
  @ApiProperty({ format: 'uuid' }) promotionId!: string;
  @ApiProperty() promotionName!: string;
  @ApiProperty({ enum: COUPON_SOURCES }) source!: string;
  @ApiProperty({ nullable: true, type: String, description: 'The order or pack it came from.' })
  sourceRef!: string | null;
  @ApiProperty({ enum: COUPON_STATES, description: STATE }) state!: string;
  @ApiProperty({ type: RewardBody }) reward!: RewardBody;
  @ApiProperty() currency!: string;
  @ApiProperty() maxUses!: number;
  @ApiProperty({ description: 'The uses orders hold now, paid or not.' }) uses!: number;
  @ApiProperty({ nullable: true, type: String, description: "Never after the promotion's end." })
  endsAt!: string | null;
  @ApiProperty({ description: 'Given while the promotion was in test mode: test orders only.' })
  testMode!: boolean;
  @ApiProperty() grantedAt!: string;
  @ApiProperty({ nullable: true, type: String, description: 'The admin; null for the system.' })
  grantedByAccountId!: string | null;
  @ApiProperty({ nullable: true, type: String }) cancelledAt!: string | null;
  @ApiProperty({ nullable: true, enum: COUPON_CANCEL_REASONS }) cancelReason!: string | null;
}

export class CustomerCouponsBody {
  @ApiProperty({ type: [CouponBody] }) items!: CouponBody[];
  @ApiProperty({ nullable: true, type: String, description: 'Pass as `after`; null at the end.' })
  next!: string | null;
}

export class MyCouponBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({
    description:
      "What the cart sends as its `code` to use the coupon. It works for the coupon's owner only.",
  })
  use!: string;
  @ApiProperty({ enum: COUPON_STATES, description: STATE }) state!: string;
  @ApiProperty({ type: RewardBody }) reward!: RewardBody;
  @ApiProperty({ description: 'ISO 4217.' }) currency!: string;
  @ApiProperty({ nullable: true, type: String, description: `The most it takes off. ${MINOR}` })
  capMinor!: string | null;
  @ApiProperty({ nullable: true, type: String, description: MINOR }) minSpendMinor!: string | null;
  @ApiProperty({ nullable: true, type: String }) endsAt!: string | null;
  @ApiProperty() maxUses!: number;
  @ApiProperty({ description: 'The uses taken, paid or not.' }) uses!: number;
  @ApiProperty({ description: 'Good for some products or shops only.' }) limitedItems!: boolean;
}

export class MyCouponsBody {
  @ApiProperty({ type: [MyCouponBody] }) coupons!: MyCouponBody[];
}

const minor = (amount: bigint | null): string | null => (amount === null ? null : String(amount));
const rewardBody = (reward: MyCoupon['reward']): RewardBody =>
  reward.kind === 'PERCENT'
    ? { kind: 'PERCENT', bps: reward.bps, amountMinor: null }
    : { kind: 'FIXED', bps: null, amountMinor: minor(reward.amount) };

export const couponBody = ({ coupon, promotion, state }: CouponView): CouponBody => ({
  id: coupon.id,
  customerAccountId: coupon.customerAccountId,
  promotionId: promotion.id,
  promotionName: promotion.name,
  source: coupon.source,
  sourceRef: coupon.sourceRef,
  state,
  reward: rewardBody(withCouponAmount(promotion, coupon.amountMinor).reward),
  currency: promotion.currency,
  maxUses: coupon.maxUses,
  uses: coupon.uses,
  endsAt: couponEndsAt(coupon, promotion)?.toString() ?? null,
  testMode: coupon.testMode,
  grantedAt: coupon.grantedAt.toString(),
  grantedByAccountId: coupon.grantedByAccountId,
  cancelledAt: coupon.cancelledAt?.toString() ?? null,
  cancelReason: coupon.cancelReason,
});

export const customerCouponsBody = (page: CouponPage): CustomerCouponsBody => ({
  items: page.items.map(couponBody),
  next: page.next,
});

export const myCouponsBody = (view: { readonly coupons: readonly MyCoupon[] }): MyCouponsBody => ({
  coupons: view.coupons.map((coupon) => ({
    id: coupon.id,
    use: coupon.use,
    state: coupon.state,
    reward: rewardBody(coupon.reward),
    currency: coupon.currency,
    capMinor: minor(coupon.capMinor),
    minSpendMinor: minor(coupon.minSpendMinor),
    endsAt: coupon.endsAt?.toString() ?? null,
    maxUses: coupon.maxUses,
    uses: coupon.uses,
    limitedItems: coupon.limitedItems,
  })),
});
