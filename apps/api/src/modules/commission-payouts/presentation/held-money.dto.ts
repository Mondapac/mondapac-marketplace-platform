import { ApiProperty } from '@nestjs/swagger';
import {
  PAYOUT_ACCOUNT_STATE_NAMES,
  type HeldMoneyPage,
  type HeldMoneyRow,
  type MoneyView,
} from '../application/use-cases/list-held-money.use-case';
import { BLOCKED_REASONS } from '../domain/held-money';
import { HOLD_REASONS } from '../domain/payout-hold';

// Bodies of the admin Held money routes (accounting PR 2.2). Ids, enums, minor-unit strings and
// instants only: never a hold's note, an admin, a bank or Stripe detail.

class HeldMoneyAmountBody {
  @ApiProperty({ description: 'Minor units, as a string.' }) amountMinor!: string;
  @ApiProperty({ description: 'ISO 4217.' }) currency!: string;
}

const money = (value: MoneyView): HeldMoneyAmountBody => ({
  amountMinor: value.amountMinor.toString(),
  currency: value.currency,
});

class HeldMoneyOrderBody {
  @ApiProperty({ format: 'uuid' }) orderId!: string;
  @ApiProperty({ example: 'MP-7K3D-9QXA-2' }) reference!: string;
}

class HeldMoneyAccountBody {
  @ApiProperty({ enum: PAYOUT_ACCOUNT_STATE_NAMES }) state!: string;
  @ApiProperty({
    format: 'date-time',
    nullable: true,
    type: String,
    description: 'The end of a running bank-change waiting period.',
  })
  coolingOffUntil!: string | null;
}

class HeldMoneyRowBody {
  @ApiProperty({ description: '`hold:<hold id>` or `seller:<seller id>`.' }) key!: string;
  @ApiProperty({ enum: ['held', 'blocked'] }) kind!: string;
  @ApiProperty({ format: 'uuid' }) sellerId!: string;
  @ApiProperty({ nullable: true, type: String }) storeName!: string | null;
  @ApiProperty({
    format: 'uuid',
    nullable: true,
    type: String,
    description: 'Null: the whole seller.',
  })
  sellerOrderId!: string | null;
  @ApiProperty({
    type: HeldMoneyOrderBody,
    nullable: true,
    description: 'Null without ordering.order.view, or when it cannot be read: show the id.',
  })
  order!: HeldMoneyOrderBody | null;
  @ApiProperty({ enum: [...HOLD_REASONS, ...BLOCKED_REASONS] }) reason!: string;
  @ApiProperty({
    type: HeldMoneyAmountBody,
    description: 'Worked out from the ledger. Each order is counted in one row, so rows add up.',
  })
  amount!: HeldMoneyAmountBody;
  @ApiProperty({
    format: 'date-time',
    description: 'A hold: when it was placed. A blocked seller: when its oldest money became due.',
  })
  since!: string;
  @ApiProperty({ description: 'Another hold stops the same money.' }) alsoStopped!: boolean;
  @ApiProperty({ format: 'uuid', nullable: true, type: String }) holdId!: string | null;
  @ApiProperty({ enum: ['admin', 'system'], nullable: true, type: String }) origin!: string | null;
  @ApiProperty({ format: 'uuid', nullable: true, type: String }) disputeId!: string | null;
  @ApiProperty({
    type: HeldMoneyAmountBody,
    nullable: true,
    description: 'The least a payout to this seller may be, for `below-minimum`.',
  })
  minimum!: HeldMoneyAmountBody | null;
  @ApiProperty({
    type: HeldMoneyAccountBody,
    nullable: true,
    description:
      'For `account-not-ready` and `cooling-off`; null without payments.connected-account.view.',
  })
  account!: HeldMoneyAccountBody | null;
  @ApiProperty({ enum: ['release'], isArray: true }) actions!: string[];
}

class HeldMoneyCountsBody {
  @ApiProperty() all!: number;
  @ApiProperty() held!: number;
  @ApiProperty() blocked!: number;
  @ApiProperty() 'over-14-days'!: number;
}

export class HeldMoneyPageBody {
  @ApiProperty({ type: [HeldMoneyRowBody] }) items!: HeldMoneyRowBody[];
  @ApiProperty({ type: HeldMoneyCountsBody, description: 'Under the same search and filters.' })
  counts!: HeldMoneyCountsBody;
  @ApiProperty({ type: HeldMoneyAmountBody, description: 'The money of every matching row.' })
  totalAmount!: HeldMoneyAmountBody;
  @ApiProperty({ nullable: true, type: Number, description: 'Null with Previous/Next.' })
  total!: number | null;
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty({ enum: ['pages', 'prev-next'] }) paging!: string;
  @ApiProperty() hasNext!: boolean;
  @ApiProperty({ description: 'The store search matched more stores than it can carry.' })
  searchCapped!: boolean;
  @ApiProperty({ description: 'There are more rows than one answer reads (5,000 of a kind).' })
  capped!: boolean;
}

const rowBody = (row: HeldMoneyRow): HeldMoneyRowBody => ({
  key: row.key,
  kind: row.kind,
  sellerId: row.sellerId,
  storeName: row.storeName,
  sellerOrderId: row.sellerOrderId,
  order: row.order === null ? null : { orderId: row.order.orderId, reference: row.order.reference },
  reason: row.reason,
  amount: money(row.amount),
  since: row.since.toString(),
  alsoStopped: row.alsoStopped,
  holdId: row.holdId,
  origin: row.origin,
  disputeId: row.disputeId,
  minimum: row.minimum === null ? null : money(row.minimum),
  account:
    row.account === null
      ? null
      : {
          state: row.account.state,
          coolingOffUntil: row.account.coolingOffUntil?.toString() ?? null,
        },
  actions: [...row.actions],
});

export const heldMoneyPageBody = (page: HeldMoneyPage): HeldMoneyPageBody => ({
  items: page.items.map(rowBody),
  counts: { ...page.counts },
  totalAmount: money(page.totalAmount),
  total: page.total,
  page: page.page,
  pageSize: page.pageSize,
  paging: page.paging,
  hasNext: page.hasNext,
  searchCapped: page.searchCapped,
  capped: page.capped,
});
