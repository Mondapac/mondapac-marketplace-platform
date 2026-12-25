import { ApiProperty } from '@nestjs/swagger';
import type { AdminOrderDetailView } from '../application/use-cases/admin-view-order.use-case';
import { moneyBody } from './http-answers';
import { AdminOrderBody, adminOrderBody, MoneyView } from './orders.dto';
import { RefundBody, refundBody } from './refunds.dto';

/** A refund as the admin order page shows it: also how much of it goes back as store credit. */
export class AdminOrderRefundBody extends RefundBody {
  @ApiProperty({
    type: MoneyView,
    description:
      'The part of the amount that goes back as store credit; the card gets the rest. Zero for ' +
      'an order paid by card alone.',
  })
  storeCredit!: MoneyView;
}

/** The admin order page's answer: the order, its refunds and the refund switch. */
export class AdminOrderDetailBody extends AdminOrderBody {
  @ApiProperty({
    type: [AdminOrderRefundBody],
    description:
      'Every refund of the order, oldest first, in any state (pending, succeeded, failed).',
  })
  refunds!: AdminOrderRefundBody[];
  @ApiProperty({
    description:
      'The Market switch tax.refundCredit.enabled. Off, refunds and the cancellation answer 409 ' +
      'ordering.refund-disabled.',
  })
  refundsEnabled!: boolean;
}

export const adminOrderDetailBody = (order: AdminOrderDetailView): AdminOrderDetailBody => ({
  ...adminOrderBody(order),
  refunds: order.refunds.map((refund) => ({
    ...refundBody(refund),
    storeCredit: moneyBody(refund.storeCredit),
  })),
  refundsEnabled: order.refundsEnabled,
});
