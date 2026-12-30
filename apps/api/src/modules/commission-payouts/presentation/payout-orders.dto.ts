import { ApiProperty } from '@nestjs/swagger';
import { LIST_PAGING_MODES } from '../../../platform/list-query';
import type { PayoutOrdersPage } from '../application/use-cases/list-payout-orders.use-case';
import type { OwnPayoutDetailView } from '../application/use-cases/view-own-payout.use-case';
import { PAYOUT_ORDER_ROW_ACTIONS } from '../domain/payout-breakdown';
import { OwnPayoutBody, ownPayoutBody } from './payout.dto';

// Bodies of the orders of one payout (accounting PR 2.4), the same for an admin and the seller:
// ids, references, minor-unit strings in the page's one currency, and instants. No buyer data.

class BreakdownBody {
  @ApiProperty({ description: 'Minor units, as a string.' }) sales!: string;
  @ApiProperty() delivery!: string;
  @ApiProperty({ description: 'Zero or below.' }) commission!: string;
  @ApiProperty({
    description: 'Goods and delivery refunded, less the commission returned. Zero or below.',
  })
  refunds!: string;
  @ApiProperty({ description: 'Disputes, cashback the seller funded, tax on the commission.' })
  other!: string;
}

class CommissionRateBody {
  @ApiProperty({ description: 'The lowest rate stored with the lines, basis points.' })
  minBps!: number;
  @ApiProperty({ description: 'The highest; equal to minBps for one rate.' }) maxBps!: number;
}

class PayoutOrderBody {
  @ApiProperty({ format: 'uuid' }) sellerOrderId!: string;
  @ApiProperty({ format: 'uuid', nullable: true, type: String }) orderId!: string | null;
  @ApiProperty({
    nullable: true,
    type: String,
    example: 'MP-7K3D-9QXA-2',
    description: 'Null when the reader may not see orders or it cannot be read: show the id.',
  })
  reference!: string | null;
  @ApiProperty({
    format: 'date-time',
    nullable: true,
    type: String,
    description: 'When the order was paid; null when the ledger has no row of the order.',
  })
  paidAt!: string | null;
  @ApiProperty({
    type: BreakdownBody,
    nullable: true,
    description:
      'The parts of net as they stood when the payout was made; null when the ledger does not ' +
      'give them (net is still what was taken).',
  })
  parts!: BreakdownBody | null;
  @ApiProperty({ description: 'What the payout took for the order.' }) net!: string;
  @ApiProperty({
    type: CommissionRateBody,
    nullable: true,
    description:
      "The rate stored with the order's lines when it was paid, never the rate of today.",
  })
  commissionRate!: CommissionRateBody | null;
  @ApiProperty({ enum: PAYOUT_ORDER_ROW_ACTIONS, isArray: true }) actions!: string[];
}

class PayoutOrderTotalsBody extends BreakdownBody {
  @ApiProperty({ description: 'The payout amount before what is kept.' }) net!: string;
  @ApiProperty({ description: 'Orders that count in net only: their parts are not known.' })
  withoutParts!: number;
}

class PayoutOrderCountsBody {
  @ApiProperty() all!: number;
  @ApiProperty() refunded!: number;
  @ApiProperty() other!: number;
}

export class PayoutOrdersBody {
  @ApiProperty({ description: 'ISO 4217, of every amount here.' }) currency!: string;
  @ApiProperty({ type: [PayoutOrderBody], description: 'In the order of the sort.' })
  items!: PayoutOrderBody[];
  @ApiProperty({
    type: PayoutOrderTotalsBody,
    description: 'Over every order of the payout, whatever the filter.',
  })
  totals!: PayoutOrderTotalsBody;
  @ApiProperty({
    description:
      'Kept against what the seller owed. Below zero: added, because the platform owed the seller.',
  })
  netted!: string;
  @ApiProperty({ description: 'What is transferred: totals.net less netted.' }) transfer!: string;
  @ApiProperty({
    type: PayoutOrderCountsBody,
    description: 'Orders per view that the date and amount filters match, whatever the search.',
  })
  counts!: PayoutOrderCountsBody;
  @ApiProperty({ type: PayoutOrderCountsBody, description: 'The same with no filter.' })
  wholeCounts!: PayoutOrderCountsBody;
  @ApiProperty({ nullable: true, type: Number, description: 'Null with Previous and Next.' })
  total!: number | null;
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty({ enum: LIST_PAGING_MODES }) paging!: string;
  @ApiProperty({ description: 'Whether a page after this one exists.' }) hasNext!: boolean;
}

interface Parts {
  readonly sales: bigint;
  readonly delivery: bigint;
  readonly commission: bigint;
  readonly refunds: bigint;
  readonly other: bigint;
}
const partsBody = (parts: Parts): BreakdownBody => ({
  sales: parts.sales.toString(),
  delivery: parts.delivery.toString(),
  commission: parts.commission.toString(),
  refunds: parts.refunds.toString(),
  other: parts.other.toString(),
});

export const payoutOrdersBody = (view: PayoutOrdersPage): PayoutOrdersBody => ({
  currency: view.currency,
  items: view.items.map((order) => ({
    sellerOrderId: order.sellerOrderId,
    orderId: order.orderId,
    reference: order.reference,
    paidAt: order.paidAt?.toString() ?? null,
    parts: order.sums === null ? null : partsBody(order.sums),
    net: order.net.toString(),
    commissionRate: order.rate === null ? null : { ...order.rate },
    actions: [...order.actions],
  })),
  totals: {
    ...partsBody(view.totals),
    net: view.totals.net.toString(),
    withoutParts: view.totals.withoutParts,
  },
  netted: view.netted.toString(),
  transfer: view.transfer.toString(),
  counts: { ...view.counts },
  wholeCounts: { ...view.wholeCounts },
  total: view.total,
  page: view.page,
  pageSize: view.pageSize,
  paging: view.paging,
  hasNext: view.hasNext,
});

export class OwnPayoutDetailBody extends OwnPayoutBody {
  @ApiProperty({ description: 'The orders in the payout.' }) orderCount!: number;
  @ApiProperty({ description: "The platform's tax invoice for the commission can be opened." })
  hasTaxInvoice!: boolean;
}

export const ownPayoutDetailBody = (view: OwnPayoutDetailView): OwnPayoutDetailBody => ({
  ...ownPayoutBody(view),
  orderCount: view.orderCount,
  hasTaxInvoice: view.hasTaxInvoice,
});
