import { ApiProperty, OmitType } from '@nestjs/swagger';
import type { CouponView } from '../application/use-cases/cancel-coupon.use-case';
import type { CouponPage } from '../application/use-cases/list-customer-coupons.use-case';
import type { MyCoupon, MyRewards } from '../application/use-cases/list-my-coupons.use-case';
import type { SaveCodeAnswer } from '../application/use-cases/save-code.use-case';
import { CODE_REFUSAL_REASONS } from '../contracts/promotions.facade';
import {
  COUPON_CANCEL_REASONS,
  COUPON_SOURCES,
  COUPON_STATES,
  couponEndsAt,
  shownReward,
  withCouponTerms,
} from '../domain/coupon';
import { RewardBody } from './promotions.dto';

/** What a coupon gives: as a promotion, or one free delivery. */
export class CouponRewardBody extends OmitType(RewardBody, ['kind']) {
  @ApiProperty({
    enum: ['PERCENT', 'FIXED', 'FREE_DELIVERY'],
    description:
      'FREE_DELIVERY: one delivery charge of the order; only a personal coupon gives it.',
  })
  kind!: string;
}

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
    required: false,
    maxLength: 500,
    description:
      'For the admins only, never shown to the customer. Needed when the gift is above a limit: ' +
      'validation.failed with note required otherwise.',
  })
  note?: string;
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
  @ApiProperty({ type: CouponRewardBody }) reward!: CouponRewardBody;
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

export class SaveCodeRequest {
  @ApiProperty({ minLength: 1, maxLength: 64, description: 'The code as it was typed.' })
  code!: string;
}

export class MyCouponBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ enum: ['coupon', 'code'], description: 'code: one the customer added.' })
  kind!: string;
  @ApiProperty({
    description:
      'What the cart sends as its `code` to use it. For a coupon and an added single-use code it ' +
      'works for their owner only.',
  })
  use!: string;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'The text of an added public code; the text of a generated one is not kept.',
  })
  code!: string | null;
  @ApiProperty({ enum: COUPON_STATES, description: STATE }) state!: string;
  @ApiProperty({ type: CouponRewardBody }) reward!: CouponRewardBody;
  @ApiProperty({ description: 'ISO 4217.' }) currency!: string;
  @ApiProperty({ nullable: true, type: String, description: `The most it takes off. ${MINOR}` })
  capMinor!: string | null;
  @ApiProperty({ nullable: true, type: String, description: MINOR }) minSpendMinor!: string | null;
  @ApiProperty({ nullable: true, type: String }) endsAt!: string | null;
  @ApiProperty({
    nullable: true,
    type: Number,
    description: "How many of this customer's orders may use it; null for no limit of their own.",
  })
  maxUses!: number | null;
  @ApiProperty({ description: 'The uses this customer has taken, paid or not.' }) uses!: number;
  @ApiProperty({ description: 'Good for some products or shops only.' }) limitedItems!: boolean;
}

export class CouponStoreBody {
  @ApiProperty() name!: string;
  @ApiProperty() slug!: string;
}

export class ListedCouponBody extends MyCouponBody {
  @ApiProperty({
    nullable: true,
    type: CouponStoreBody,
    description: 'The one shop it is good at; null for all shops, for several, or when not known.',
  })
  store!: CouponStoreBody | null;
}

export class MyFirstOrderBody {
  @ApiProperty({ type: CouponRewardBody }) reward!: CouponRewardBody;
  @ApiProperty({ description: 'ISO 4217.' }) currency!: string;
  @ApiProperty({ nullable: true, type: String, description: `The most it takes off. ${MINOR}` })
  capMinor!: string | null;
  @ApiProperty({ nullable: true, type: String, description: MINOR }) minSpendMinor!: string | null;
}

export class MyCouponsBody {
  @ApiProperty({ type: [ListedCouponBody] }) coupons!: ListedCouponBody[];
  @ApiProperty({ description: 'False while promotions are off: no code can be added.' })
  canAddCode!: boolean;
  @ApiProperty({
    nullable: true,
    type: MyFirstOrderBody,
    description:
      'The first-order discount, only while it is on, has budget left and the customer never ordered.',
  })
  firstOrder!: MyFirstOrderBody | null;
}

export class SaveCodeBody {
  @ApiProperty({ nullable: true, type: MyCouponBody, description: 'Null when it was refused.' })
  coupon!: MyCouponBody | null;
  @ApiProperty({
    nullable: true,
    enum: CODE_REFUSAL_REASONS,
    description:
      'not-usable: one answer for a code that does not exist and for one this customer may not have.',
  })
  refusal!: string | null;
}

const minor = (amount: bigint | null): string | null => (amount === null ? null : String(amount));
export const rewardBody = (reward: MyCoupon['reward']): CouponRewardBody =>
  reward.kind === 'FREE_DELIVERY'
    ? { kind: 'FREE_DELIVERY', bps: null, amountMinor: null }
    : reward.kind === 'PERCENT'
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
  reward: rewardBody(shownReward(withCouponTerms(promotion, coupon))),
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

const myCouponBody = (coupon: MyCoupon): MyCouponBody => ({
  id: coupon.id,
  kind: coupon.kind,
  use: coupon.use,
  code: coupon.code,
  state: coupon.state,
  reward: rewardBody(coupon.reward),
  currency: coupon.currency,
  capMinor: minor(coupon.capMinor),
  minSpendMinor: minor(coupon.minSpendMinor),
  endsAt: coupon.endsAt?.toString() ?? null,
  maxUses: coupon.maxUses,
  uses: coupon.uses,
  limitedItems: coupon.limitedItems,
});

const firstOrderBody = ({
  reward,
  cap,
  minSpend,
  currency,
}: NonNullable<MyRewards['firstOrder']>): MyFirstOrderBody => ({
  reward:
    reward.kind === 'percent'
      ? { kind: 'PERCENT', bps: reward.bps, amountMinor: null }
      : { kind: 'FIXED', bps: null, amountMinor: minor(reward.amount.amount) },
  currency,
  capMinor: minor(cap?.amount ?? null),
  minSpendMinor: minor(minSpend?.amount ?? null),
});

export const myCouponsBody = (view: MyRewards): MyCouponsBody => ({
  coupons: view.coupons.map(({ store, ...coupon }) => ({
    ...myCouponBody(coupon),
    store: store === null ? null : { name: store.name, slug: store.slug },
  })),
  canAddCode: view.canAddCode,
  firstOrder: view.firstOrder === null ? null : firstOrderBody(view.firstOrder),
});

export const saveCodeBody = ({ coupon, refusal }: SaveCodeAnswer): SaveCodeBody => ({
  coupon: coupon === null ? null : myCouponBody(coupon),
  refusal,
});
