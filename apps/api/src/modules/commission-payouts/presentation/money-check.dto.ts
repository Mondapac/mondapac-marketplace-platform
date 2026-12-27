import { ApiProperty } from '@nestjs/swagger';
import type { MoneyDifferenceClosedView } from '../application/use-cases/close-money-difference.use-case';
import type {
  MoneyDifferencePage,
  MoneyDifferenceRow,
} from '../application/use-cases/list-money-differences.use-case';
import type { MoneyCheckView } from '../application/use-cases/view-money-checks.use-case';
import type { MoneyDifferenceDetail } from '../application/use-cases/view-money-difference.use-case';
import { MONEY_DIFFERENCE_STATUSES } from '../domain/admin-money-check-list';
import {
  CLOSE_REASONS,
  MONEY_CHECKS,
  MONEY_DIFFERENCE_KINDS,
  type MoneySide,
} from '../domain/money-check';

// Bodies of the money check routes (accounting 1.4). Ids, enums, minor-unit strings, store names
// and instants only: never a customer, a card or an answer of Stripe.

class CheckMoneyBody {
  @ApiProperty({ description: 'Minor units, as a string.' }) amountMinor!: string;
  @ApiProperty({ description: 'ISO 4217.' }) currency!: string;
}

const money = (value: { readonly amountMinor: bigint; readonly currency: string }) => ({
  amountMinor: value.amountMinor.toString(),
  currency: value.currency,
});

class CheckSideBody extends CheckMoneyBody {
  @ApiProperty({ nullable: true, type: String, description: 'The state on that side, if any.' })
  state!: string | null;
}

const side = (value: MoneySide | null): CheckSideBody | null =>
  value === null ? null : { ...money(value), state: value.state };

class MoneyCheckBody {
  @ApiProperty({ enum: MONEY_CHECKS }) check!: string;
  @ApiProperty({
    enum: ['ran', 'days-missing', 'not-run'],
    description:
      'ran: last night has an answer. days-missing: it has, but older days have none. ' +
      ' not-run: last night has none; never read it as agreement.',
  })
  state!: string;
  @ApiProperty({ nullable: true, type: String, description: 'Why it has no answer; else null.' })
  reason!: string | null;
  @ApiProperty({ nullable: true, type: String, format: 'date-time' }) lastRunAt!: string | null;
  @ApiProperty() daysMissing!: number;
  @ApiProperty({ description: 'Of daysMissing: too old to be compared by the checks any more.' })
  daysLost!: number;
  @ApiProperty({ description: 'An answer that counts named more differences than are stored.' })
  truncated!: boolean;
  @ApiProperty() openCount!: number;
  @ApiProperty({
    nullable: true,
    type: [CheckMoneyBody],
    description: 'The money the open differences are about, per currency; null when too many.',
  })
  openAmounts!: CheckMoneyBody[] | null;
}

export class MoneyChecksBody {
  @ApiProperty({ type: [MoneyCheckBody] }) checks!: MoneyCheckBody[];
}

export const moneyChecksBody = (checks: readonly MoneyCheckView[]): MoneyChecksBody => ({
  checks: checks.map((check) => ({
    ...check,
    lastRunAt: check.lastRunAt?.toString() ?? null,
    openAmounts: check.openAmounts?.map(money) ?? null,
  })),
});

class DifferenceSellerBody {
  @ApiProperty({ format: 'uuid' }) sellerId!: string;
  @ApiProperty({ nullable: true, type: String, description: 'The public store name, if known.' })
  storeName!: string | null;
}

class MoneyDifferenceBody {
  @ApiProperty({ format: 'uuid' }) differenceId!: string;
  @ApiProperty({ enum: MONEY_CHECKS }) check!: string;
  @ApiProperty({ enum: MONEY_DIFFERENCE_KINDS }) kind!: string;
  @ApiProperty({ enum: MONEY_DIFFERENCE_STATUSES }) status!: string;
  @ApiProperty({ description: 'What it is about, for example `payout`.' }) subjectType!: string;
  @ApiProperty({ description: 'Its id.' }) subjectRef!: string;
  @ApiProperty({ nullable: true, type: String, description: "Stripe's object, if any." })
  providerRef!: string | null;
  @ApiProperty({ nullable: true, type: String, format: 'uuid' }) orderId!: string | null;
  @ApiProperty({ nullable: true, type: DifferenceSellerBody }) seller!: DifferenceSellerBody | null;
  @ApiProperty({
    nullable: true,
    type: CheckSideBody,
    description: 'The record the check names first (ours); null when it is not there.',
  })
  ours!: CheckSideBody | null;
  @ApiProperty({
    nullable: true,
    type: CheckSideBody,
    description: "The record it is compared with: Stripe's, or the other book of ours.",
  })
  other!: CheckSideBody | null;
  @ApiProperty({ nullable: true, type: CheckMoneyBody, description: 'What it is about in money.' })
  amount!: CheckMoneyBody | null;
  @ApiProperty({ format: 'date' }) firstDay!: string;
  @ApiProperty({ format: 'date' }) lastDay!: string;
  @ApiProperty({ format: 'date-time' }) foundAt!: string;
  @ApiProperty({ format: 'date-time' }) lastFoundAt!: string;
  @ApiProperty({ nullable: true, type: String, format: 'date-time' }) clearedAt!: string | null;
  @ApiProperty({ nullable: true, type: String, format: 'date-time' }) closedAt!: string | null;
  @ApiProperty({ nullable: true, type: String, enum: CLOSE_REASONS }) closeReason!: string | null;
  @ApiProperty({
    enum: ['open', 'close'],
    isArray: true,
    description:
      'The row Actions menu: close on an open difference when the caller holds ' +
      'commission-payouts.money-check.close (closing checks it again).',
  })
  actions!: string[];
}

const difference = (row: MoneyDifferenceRow): MoneyDifferenceBody => ({
  differenceId: row.id,
  check: row.check,
  kind: row.kind,
  status: row.status,
  subjectType: row.subjectType,
  subjectRef: row.subjectRef,
  providerRef: row.providerRef,
  orderId: row.orderId,
  seller: row.seller,
  ours: side(row.ours),
  other: side(row.stripe),
  amount: row.amount === null ? null : money(row.amount),
  firstDay: row.firstDay.toString(),
  lastDay: row.lastDay.toString(),
  foundAt: row.foundAt.toString(),
  lastFoundAt: row.lastFoundAt.toString(),
  clearedAt: row.goneAt?.toString() ?? null,
  closedAt: row.closedAt?.toString() ?? null,
  closeReason: row.closeReason,
  actions: [...row.actions],
});

class DifferenceCountsBody {
  @ApiProperty() open!: number;
  @ApiProperty() closed!: number;
  @ApiProperty() cleared!: number;
  @ApiProperty() all!: number;
}

export class MoneyDifferenceListBody {
  @ApiProperty({
    type: DifferenceCountsBody,
    description: 'The number per view for the Market, whatever the filter.',
  })
  counts!: DifferenceCountsBody;
  @ApiProperty({ type: [MoneyDifferenceBody] }) differences!: MoneyDifferenceBody[];
  @ApiProperty({
    nullable: true,
    type: Number,
    description: 'Page numbers: the differences that match. Previous/Next: null.',
  })
  total!: number | null;
  @ApiProperty({ nullable: true, type: Number, description: 'Page numbers: the page; else null.' })
  page!: number | null;
  @ApiProperty() pageSize!: number;
  @ApiProperty({ nullable: true, type: String }) nextCursor!: string | null;
  @ApiProperty({ description: 'The store search matched more stores than it can carry.' })
  searchCapped!: boolean;
}

export const moneyDifferenceListBody = (page: MoneyDifferencePage): MoneyDifferenceListBody => ({
  ...page,
  counts: { ...page.counts },
  differences: page.differences.map(difference),
});

class DifferenceHoldBody extends DifferenceSellerBody {
  @ApiProperty({ format: 'uuid' }) holdId!: string;
  @ApiProperty({
    nullable: true,
    type: String,
    format: 'date-time',
    description: 'Null while the payouts of this seller are on hold.',
  })
  releasedAt!: string | null;
}

export class MoneyDifferenceDetailBody extends MoneyDifferenceBody {
  @ApiProperty({ nullable: true, type: String, format: 'uuid' }) closedBy!: string | null;
  @ApiProperty({ nullable: true, type: String, description: 'Null when it cannot be read.' })
  closedByName!: string | null;
  @ApiProperty({ type: [DifferenceHoldBody], description: 'The payout holds it placed.' })
  holds!: DifferenceHoldBody[];
}

export const moneyDifferenceDetailBody = (
  detail: MoneyDifferenceDetail,
): MoneyDifferenceDetailBody => ({
  ...difference(detail),
  closedBy: detail.closedBy,
  closedByName: detail.closedByName,
  holds: detail.holds.map((hold) => ({
    ...hold,
    releasedAt: hold.releasedAt?.toString() ?? null,
  })),
});

export class CloseMoneyDifferenceRequest {
  @ApiProperty({ enum: CLOSE_REASONS }) reason!: string;
}

export class MoneyDifferenceClosedBody {
  @ApiProperty({ format: 'uuid' }) differenceId!: string;
  @ApiProperty({ enum: CLOSE_REASONS }) reason!: string;
  @ApiProperty({ format: 'date-time' }) closedAt!: string;
}

export const moneyDifferenceClosedBody = (
  closed: MoneyDifferenceClosedView,
): MoneyDifferenceClosedBody => ({ ...closed, closedAt: closed.closedAt.toString() });
