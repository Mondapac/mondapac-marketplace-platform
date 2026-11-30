import { ApiProperty } from '@nestjs/swagger';
import type { CancelView } from '../application/use-cases/admin-cancel-order.use-case';
import type { RefundView } from '../application/use-cases/admin-refund-order.use-case';
import type { PartCancelView } from '../application/use-cases/seller-reject-order.use-case';
import { REJECT_REASONS } from '../domain/order';
import { LOSS_BEARERS, LOSS_REASON_CODES } from '../domain/reason-codes';
import { ADMIN_REFUND_REASONS, REFUND_REASONS } from '../domain/refund';
import { moneyBody } from './http-answers';
import { MoneyView } from './orders.dto';

// Bodies and answers of the refund routes (tax step 3). Ids, codes, minor-unit strings and
// instants only.

export class RefundLineRequest {
  @ApiProperty({ format: 'uuid' }) orderLineId!: string;
  @ApiProperty({ description: 'Units of the line to give back, 1 up to what is left.' })
  quantity!: number;
}

export class RefundRequestBody {
  @ApiProperty({ type: [RefundLineRequest], required: false, description: 'At most 200 lines.' })
  lines?: RefundLineRequest[];
  @ApiProperty({
    required: false,
    description: 'Part or all of the shipping fee to give back (tax included), minor units.',
    example: '550',
  })
  shippingAmount?: string;
  @ApiProperty({ enum: ADMIN_REFUND_REASONS }) reason!: string;
  @ApiProperty({
    enum: LOSS_BEARERS,
    required: false,
    default: 'seller',
    description:
      'Who bears the loss. seller: the refund is reversed in the seller ledger. platform: the ' +
      'seller keeps its full share and nothing is posted; lossReasonCode is then required.',
  })
  lossBearer?: string;
  @ApiProperty({
    enum: LOSS_REASON_CODES,
    required: false,
    description: 'Required when lossBearer is platform, and refused otherwise.',
  })
  lossReasonCode?: string;
}

export class RefundLineBody {
  @ApiProperty({ format: 'uuid' }) orderLineId!: string;
  @ApiProperty() quantity!: number;
  @ApiProperty({ type: MoneyView, description: 'Given back for these units, tax included.' })
  amount!: MoneyView;
  @ApiProperty({ type: MoneyView, description: 'The tax reversed, from the frozen line tax.' })
  tax!: MoneyView;
  @ApiProperty() taxRateBps!: number;
  @ApiProperty() taxInclusive!: boolean;
}

export class RefundShippingBody {
  @ApiProperty({ type: MoneyView }) amount!: MoneyView;
  @ApiProperty({ type: MoneyView }) tax!: MoneyView;
}

export class RefundBody {
  @ApiProperty({ format: 'uuid' }) refundId!: string;
  @ApiProperty({ format: 'uuid' }) orderId!: string;
  @ApiProperty({ format: 'uuid' }) sellerOrderId!: string;
  @ApiProperty({
    enum: ['pending', 'succeeded', 'failed'],
    description:
      'pending: Stripe did not answer yet; the worker retries with the same key. failed: ' +
      'Stripe refused it and nothing went back (only in lists and in a cancellation: a refund ' +
      'by hand answers 422 ordering.refund-rejected instead).',
  })
  state!: string;
  @ApiProperty({ enum: REFUND_REASONS }) reason!: string;
  @ApiProperty({ enum: LOSS_BEARERS }) lossBearer!: string;
  @ApiProperty({ enum: LOSS_REASON_CODES, nullable: true, type: String })
  lossReasonCode!: string | null;
  @ApiProperty({ type: MoneyView }) amount!: MoneyView;
  @ApiProperty({ type: MoneyView }) tax!: MoneyView;
  @ApiProperty({ type: RefundShippingBody, nullable: true }) shipping!: RefundShippingBody | null;
  @ApiProperty({ type: [RefundLineBody] }) lines!: RefundLineBody[];
  @ApiProperty({ format: 'date-time' }) requestedAt!: string;
  @ApiProperty({ format: 'date-time', nullable: true }) settledAt!: string | null;
  @ApiProperty({ format: 'uuid', nullable: true, description: 'Set once the refund succeeded.' })
  creditNoteId!: string | null;
}

export class UnavailableRequestBody {
  @ApiProperty({
    type: [RefundLineRequest],
    description:
      'The lines with the units that are unavailable (quantity 1 up to what is left), at most ' +
      '200, no line twice. No amount, shipping or reason: the units go back at their frozen ' +
      'price, and the rest of the shipping fee too once nothing is left to send.',
  })
  lines!: RefundLineRequest[];
  @ApiProperty({
    description:
      'How many refunds of the order that are not failed the page showed (its refunds list). ' +
      'If another went through since (a repeat of this request), 409 conflict.retry: read the ' +
      'order again; units are never refunded twice.',
  })
  expectedRefunds!: number;
}

export const UNAVAILABLE_BODY_KEYS = ['lines', 'expectedRefunds'] as const;

export const REFUND_BODY_KEYS = [
  'lines',
  'shippingAmount',
  'reason',
  'lossBearer',
  'lossReasonCode',
] as const;

export const refundBody = (refund: RefundView): RefundBody => ({
  refundId: refund.refundId,
  orderId: refund.orderId,
  sellerOrderId: refund.sellerOrderId,
  state: refund.state,
  reason: refund.reason,
  lossBearer: refund.lossBearer,
  lossReasonCode: refund.lossReasonCode,
  amount: moneyBody(refund.amount),
  tax: moneyBody(refund.tax),
  shipping:
    refund.shipping === null
      ? null
      : { amount: moneyBody(refund.shipping.amount), tax: moneyBody(refund.shipping.tax) },
  lines: refund.lines.map((line) => ({
    orderLineId: line.orderLineId,
    quantity: line.quantity,
    amount: moneyBody(line.amount),
    tax: moneyBody(line.tax),
    taxRateBps: line.taxRateBps,
    taxInclusive: line.taxInclusive,
  })),
  requestedAt: refund.requestedAt.toString(),
  settledAt: refund.settledAt === null ? null : refund.settledAt.toString(),
  creditNoteId: refund.creditNoteId,
});

export class CancelRequestBody {
  @ApiProperty({ enum: ADMIN_REFUND_REASONS, description: 'Why the order is cancelled.' })
  reason!: string;
  @ApiProperty({
    enum: LOSS_BEARERS,
    required: false,
    default: 'seller',
    description: 'Who bears the loss, as for a refund.',
  })
  lossBearer?: string;
  @ApiProperty({
    enum: LOSS_REASON_CODES,
    required: false,
    description: 'Required when lossBearer is platform, and refused otherwise.',
  })
  lossReasonCode?: string;
}

export class CancelBody {
  @ApiProperty({ format: 'uuid' }) orderId!: string;
  @ApiProperty({
    type: [RefundBody],
    description: 'One refund per seller order that had something left to give back.',
  })
  refunds!: RefundBody[];
}

export const CANCEL_BODY_KEYS = ['reason', 'lossBearer', 'lossReasonCode'] as const;

export const cancelBody = (view: CancelView): CancelBody => ({
  orderId: view.orderId,
  refunds: view.refunds.map(refundBody),
});

export class RejectRequestBody {
  @ApiProperty({
    enum: REJECT_REASONS,
    description:
      'Why the shop cannot take the order: unavailable (an item is out of stock), closed (the ' +
      'shop is closed), over-capacity (too many orders) or other.',
  })
  reason!: string;
}

export const REJECT_BODY_KEYS = ['reason'] as const;

export class PartCancelBody {
  @ApiProperty({ format: 'uuid' }) orderId!: string;
  @ApiProperty({ format: 'uuid' }) sellerOrderId!: string;
  @ApiProperty({ format: 'date-time' }) cancelledAt!: string;
  @ApiProperty({
    enum: ['seller-rejected', 'customer'],
    description: 'seller-rejected: the seller rejected it. customer: the buyer cancelled it.',
  })
  cancelKind!: string;
  @ApiProperty({ enum: REJECT_REASONS, nullable: true, type: String })
  rejectReason!: string | null;
  @ApiProperty({
    type: RefundBody,
    nullable: true,
    description:
      'The refund of everything left of the seller order, on the seller; null when nothing was ' +
      'left to give back.',
  })
  refund!: RefundBody | null;
}

export const partCancelBody = (view: PartCancelView): PartCancelBody => ({
  orderId: view.orderId,
  sellerOrderId: view.sellerOrderId,
  cancelledAt: view.cancelledAt.toString(),
  cancelKind: view.cancelKind,
  rejectReason: view.rejectReason,
  refund: view.refund === null ? null : refundBody(view.refund),
});
