import { ApiProperty } from '@nestjs/swagger';
import type { ApprovedPayoutView } from '../application/use-cases/approve-payout.use-case';
import type {
  AdminPayoutListPage,
  AdminPayoutRow,
  PayoutRowView,
} from '../application/use-cases/list-payouts.use-case';
import { PAYOUT_LIST_VIEWS, PAYOUT_ROW_ACTIONS } from '../domain/admin-payout-list';
import type { OwnHeldView } from '../application/use-cases/list-own-payout-holds.use-case';
import type { OwnPayoutView } from '../application/use-cases/list-own-payouts.use-case';
import type { NextPayoutView } from '../application/use-cases/view-next-payout.use-case';
import type { PayoutFundingView } from '../application/use-cases/view-payout-funding.use-case';
import type { PayoutDetailView } from '../application/use-cases/view-payout.use-case';
import {
  ABOVE_LIMIT_REASONS,
  APPROVAL_REASONS,
  BLOCK_REASONS,
  FUNDING_OUTCOMES,
  PAYOUT_STATES,
} from '../domain/payout';
import { OWN_PAYOUT_ROW_ACTIONS } from '../domain/own-payout-list';
import type { OwnPayoutListPage } from '../application/use-cases/list-own-payouts.use-case';

// Bodies of the payout routes (package 6d). Ids, enums, minor-unit strings and instants only. A
// seller's body never carries an admin, a note, a hold id, a transfer id or an internal code.

interface MoneyShape {
  readonly amountMinor: bigint;
  readonly currency: string;
}

export class MoneyBody {
  @ApiProperty({ description: 'Minor units, as a string.' }) amountMinor!: string;
  @ApiProperty({ description: 'ISO 4217.' }) currency!: string;
}

const money = (value: MoneyShape): MoneyBody => ({
  amountMinor: value.amountMinor.toString(),
  currency: value.currency,
});
const instant = (value: { toString(): string }): string => value.toString();

// ---------------------------------------------------------------------------------------------
// Admin

class PayoutSplitBody {
  @ApiProperty({ description: 'Which part this payout is, from 1.' }) partNo!: number;
  @ApiProperty({ description: 'How many parts there are.' }) partCount!: number;
  @ApiProperty({ type: MoneyBody, description: 'What all parts transfer: the amount to approve.' })
  total!: MoneyBody;
}

const NETTED =
  'Kept against what the seller owes. Below zero: added, because the platform owed the seller.';

class PayoutRowBody {
  @ApiProperty({ format: 'uuid' }) payoutId!: string;
  @ApiProperty({ format: 'uuid' }) sellerId!: string;
  @ApiProperty({ nullable: true, type: String }) storeName!: string | null;
  @ApiProperty({ enum: PAYOUT_STATES }) state!: string;
  @ApiProperty({ type: MoneyBody, description: 'The seller orders taken.' }) gross!: MoneyBody;
  @ApiProperty({ type: MoneyBody, description: NETTED })
  netted!: MoneyBody;
  @ApiProperty({ type: MoneyBody, description: 'What is transferred: gross less netted.' })
  transfer!: MoneyBody;
  @ApiProperty({ enum: ['AUTO', 'MANUAL'] }) approvalMode!: string;
  @ApiProperty({ enum: APPROVAL_REASONS, nullable: true, type: String })
  approvalReason!: string | null;
  @ApiProperty({ format: 'date-time' }) slotAt!: string;
  @ApiProperty({ nullable: true, type: String }) outcomeCode!: string | null;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
  @ApiProperty({ format: 'date-time' }) stateChangedAt!: string;
  @ApiProperty({
    type: PayoutSplitBody,
    nullable: true,
    description: 'Set when the seller is owed more than one transfer may carry.',
  })
  split!: PayoutSplitBody | null;
}

class PayoutListRowBody extends PayoutRowBody {
  @ApiProperty({
    nullable: true,
    type: String,
    format: 'uuid',
    description: "The seller's active admin hold over the whole seller (Release), or null.",
  })
  activeHoldId!: string | null;
  @ApiProperty({
    enum: PAYOUT_ROW_ACTIONS,
    isArray: true,
    description: 'The row Actions menu: what the caller may run on this payout now.',
  })
  actions!: string[];
}

class PayoutViewCountsBody {
  @ApiProperty() all!: number;
  @ApiProperty({ name: 'awaiting-approval' }) 'awaiting-approval'!: number;
  @ApiProperty() sending!: number;
  @ApiProperty() paid!: number;
  @ApiProperty() failed!: number;
  @ApiProperty({ name: 'not-sent' }) 'not-sent'!: number;
}

export class PayoutListBody {
  @ApiProperty({ type: [PayoutListRowBody], description: 'In the sort asked for.' })
  payouts!: PayoutListRowBody[];
  @ApiProperty({
    type: PayoutViewCountsBody,
    description: `The Market's payouts per view (${PAYOUT_LIST_VIEWS.join(', ')}), whatever the filter.`,
  })
  counts!: PayoutViewCountsBody;
  @ApiProperty({
    nullable: true,
    type: Number,
    description: 'Page numbers only; null in Previous/Next.',
  })
  total!: number | null;
  @ApiProperty({ nullable: true, type: Number, description: 'Page numbers only.' })
  page!: number | null;
  @ApiProperty() pageSize!: number;
  @ApiProperty({ nullable: true, type: String, description: 'Pass back as `cursor`.' })
  nextCursor!: string | null;
  @ApiProperty({ description: 'The store search matched too many stores: narrow it.' })
  searchCapped!: boolean;
}

class PayoutItemBody {
  @ApiProperty({ format: 'uuid' }) sellerOrderId!: string;
  @ApiProperty({
    format: 'uuid',
    nullable: true,
    type: String,
    description: 'The order of the seller order; null with the reference.',
  })
  orderId!: string | null;
  @ApiProperty({
    nullable: true,
    type: String,
    example: 'MP-7K3D-9QXA-2',
    description: 'Null without ordering.order.view, or when it cannot be read: show the id.',
  })
  reference!: string | null;
  @ApiProperty({ type: MoneyBody }) amount!: MoneyBody;
}

class PayoutPartBody {
  @ApiProperty({ format: 'uuid' }) payoutId!: string;
  @ApiProperty() partNo!: number;
  @ApiProperty({ enum: PAYOUT_STATES }) state!: string;
  @ApiProperty({ type: MoneyBody, description: NETTED }) netted!: MoneyBody;
  @ApiProperty({ type: MoneyBody }) transfer!: MoneyBody;
  @ApiProperty({ description: 'The seller orders in this part.' }) orderCount!: number;
  @ApiProperty({
    description: 'One seller order above the limit per transfer: approving needs aboveLimitReason.',
  })
  aboveLimit!: boolean;
  @ApiProperty({ enum: ABOVE_LIMIT_REASONS, nullable: true, type: String })
  aboveLimitReason!: string | null;
}

class PayoutApprovalBody {
  @ApiProperty({ format: 'uuid' }) approvedBy!: string;
  @ApiProperty({
    nullable: true,
    type: String,
    description: "The admin's display name; null when it cannot be read: show the id.",
  })
  approvedByName!: string | null;
  @ApiProperty({ format: 'date-time' }) approvedAt!: string;
  @ApiProperty({ type: MoneyBody, description: "This payout's own part of the approved amount." })
  approvedTransfer!: MoneyBody;
}

class PayoutLimitsBody {
  @ApiProperty({ type: MoneyBody, description: 'The most one transfer may be (Market config).' })
  perTransfer!: MoneyBody;
  @ApiProperty({ type: MoneyBody, description: "What went to payments today in the Market's day." })
  todayTotal!: MoneyBody;
  @ApiProperty({ type: MoneyBody, description: 'Above this daily total the platform alerts.' })
  dailyAlertLevel!: MoneyBody;
  @ApiProperty({
    description: "Today's total with this transfer (or all parts) would be above the alert level.",
  })
  overDailyAlertLevel!: boolean;
  @ApiProperty({
    description: 'This transfer is above the per-transfer limit: it goes only with a reason.',
  })
  transferAboveLimit!: boolean;
}

export class LateTransferBody {
  @ApiProperty({ type: MoneyBody }) amount!: MoneyBody;
  @ApiProperty({ format: 'date-time' }) postedAt!: string;
  @ApiProperty({ type: MoneyBody, description: 'What Stripe took back of it so far.' })
  returned!: MoneyBody;
  @ApiProperty({
    type: MoneyBody,
    description:
      'What the platform owes this seller in total, beside orders not paid yet; the next payout ' +
      'gives it back. One figure for the seller, not for this transfer.',
  })
  sellerCredit!: MoneyBody;
  @ApiProperty({
    description:
      'The payout account changed after this transfer was asked for, and the hold for that is ' +
      'still active.',
  })
  accountUnderReview!: boolean;
}

export class PayoutStepBody {
  @ApiProperty({ enum: PAYOUT_STATES }) state!: string;
  @ApiProperty({ format: 'date-time' }) at!: string;
  @ApiProperty({
    format: 'uuid',
    nullable: true,
    type: String,
    description: 'The admin who approved; null for a step of the system.',
  })
  adminId!: string | null;
  @ApiProperty({ nullable: true, type: String }) adminName!: string | null;
  @ApiProperty({ nullable: true, type: String, description: 'Why the payout ended unpaid.' })
  outcomeCode!: string | null;
}

export class PayoutDetailBody extends PayoutRowBody {
  @ApiProperty({ type: PayoutApprovalBody, nullable: true }) approval!: PayoutApprovalBody | null;
  @ApiProperty({ description: 'The seller orders in the payout.' }) orderCount!: number;
  @ApiProperty({ description: "The platform's tax invoice for the commission can be opened." })
  hasTaxInvoice!: boolean;
  @ApiProperty({
    type: [PayoutItemBody],
    deprecated: true,
    description: 'The first 100 seller orders. Use GET payouts/{payoutId}/orders for all of them.',
  })
  items!: PayoutItemBody[];
  @ApiProperty({
    enum: ['ready', 'not-ready', 'unknown'],
    description: "From the seller's last payout evaluation.",
  })
  accountReadiness!: string;
  @ApiProperty({
    format: 'date-time',
    nullable: true,
    type: String,
    description: 'When the payout account last changed; null when never, or see bankChangeKnown.',
  })
  lastBankChangeAt!: string | null;
  @ApiProperty({
    description: 'False when it is not known now, or the caller may not see payout accounts.',
  })
  bankChangeKnown!: boolean;
  @ApiProperty({ type: [PayoutPartBody], description: 'Empty for a payout of one transfer.' })
  parts!: PayoutPartBody[];
  @ApiProperty({
    type: [PayoutStepBody],
    description: 'Every state the payout went through, the first one first.',
  })
  history!: PayoutStepBody[];
  @ApiProperty({
    type: LateTransferBody,
    nullable: true,
    description:
      'The transfer that reached the seller after this payout was given up as not sent. The seller ' +
      'owes it, and the next payouts keep it back.',
  })
  lateTransfer!: LateTransferBody | null;
  @ApiProperty({ type: PayoutLimitsBody, nullable: true }) limits!: PayoutLimitsBody | null;
}

export class ApprovePayoutRequest {
  @ApiProperty({
    description:
      'The amount the admin saw, in minor units as a string: the transfer, or the total of all ' +
      'parts. Must equal it.',
    example: '12500',
  })
  amountMinor!: string;
  @ApiProperty({
    enum: ABOVE_LIMIT_REASONS,
    required: false,
    description: 'What was checked; only, and always, when a part is above the limit.',
  })
  aboveLimitReason?: string;
}

export class ApprovedPayoutBody {
  @ApiProperty({ format: 'uuid' }) payoutId!: string;
  @ApiProperty({ enum: ['approved'] }) state!: string;
  @ApiProperty({ type: MoneyBody }) transfer!: MoneyBody;
  @ApiProperty({ format: 'uuid' }) approvedBy!: string;
  @ApiProperty({ format: 'date-time' }) approvedAt!: string;
}

const rowBody = (row: PayoutRowView): PayoutRowBody => ({
  payoutId: row.payoutId,
  sellerId: row.sellerId,
  storeName: row.storeName,
  state: row.state,
  gross: money(row.gross),
  netted: money(row.netted),
  transfer: money(row.transfer),
  approvalMode: row.approvalMode,
  approvalReason: row.approvalReason,
  slotAt: instant(row.slotAt),
  outcomeCode: row.outcomeCode,
  createdAt: instant(row.createdAt),
  stateChangedAt: instant(row.stateChangedAt),
  split:
    row.split === null
      ? null
      : {
          partNo: row.split.partNo,
          partCount: row.split.partCount,
          total: money(row.split.total),
        },
});

const listRowBody = (row: AdminPayoutRow): PayoutListRowBody => ({
  ...rowBody(row),
  activeHoldId: row.activeHoldId,
  actions: [...row.actions],
});

export const payoutListBody = (view: AdminPayoutListPage): PayoutListBody => ({
  payouts: view.payouts.map(listRowBody),
  counts: { ...view.counts },
  total: view.total,
  page: view.page,
  pageSize: view.pageSize,
  nextCursor: view.nextCursor,
  searchCapped: view.searchCapped,
});

export const payoutDetailBody = (view: PayoutDetailView): PayoutDetailBody => ({
  ...rowBody(view),
  approval:
    view.approval === null
      ? null
      : {
          approvedBy: view.approval.approvedBy,
          approvedByName: view.approval.approvedByName,
          approvedAt: instant(view.approval.approvedAt),
          approvedTransfer: money(view.approval.approvedTransfer),
        },
  orderCount: view.orderCount,
  hasTaxInvoice: view.hasTaxInvoice,
  items: view.items.map((item) => ({
    sellerOrderId: item.sellerOrderId,
    orderId: item.orderId,
    reference: item.reference,
    amount: money(item.amount),
  })),
  accountReadiness: view.accountReadiness,
  lastBankChangeAt: view.lastBankChangeAt === null ? null : instant(view.lastBankChangeAt),
  bankChangeKnown: view.bankChangeKnown,
  parts: view.parts.map((part) => ({
    ...part,
    transfer: money(part.transfer),
    netted: money(part.netted),
  })),
  history: view.history.map((step) => ({
    state: step.state,
    at: instant(step.at),
    adminId: step.admin?.accountId ?? null,
    adminName: step.admin?.name ?? null,
    outcomeCode: step.outcomeCode,
  })),
  lateTransfer:
    view.lateTransfer === null
      ? null
      : {
          amount: money(view.lateTransfer.amount),
          postedAt: instant(view.lateTransfer.postedAt),
          returned: money(view.lateTransfer.returned),
          sellerCredit: money(view.lateTransfer.sellerCredit),
          accountUnderReview: view.lateTransfer.accountUnderReview,
        },
  limits:
    view.limits === null
      ? null
      : {
          perTransfer: money(view.limits.perTransfer),
          todayTotal: money(view.limits.todayTotal),
          dailyAlertLevel: money(view.limits.dailyAlertLevel),
          overDailyAlertLevel: view.limits.overDailyAlertLevel,
          transferAboveLimit: view.limits.transferAboveLimit,
        },
});

export const approvedPayoutBody = (view: ApprovedPayoutView): ApprovedPayoutBody => ({
  payoutId: view.payoutId,
  state: view.state,
  transfer: money(view.transfer),
  approvedBy: view.approvedBy,
  approvedAt: instant(view.approvedAt),
});

// ---------------------------------------------------------------------------------------------
// Seller

export class NextPayoutBody {
  @ApiProperty({
    format: 'date-time',
    nullable: true,
    type: String,
    description: 'When the next payout is looked at; null while the seller has no operating zone.',
  })
  slotAt!: string | null;
  @ApiProperty({ nullable: true, type: String, description: "The seller's IANA zone." })
  zone!: string | null;
  @ApiProperty({
    type: MoneyBody,
    nullable: true,
    description: 'An estimate of what would be transferred; null when nothing would.',
  })
  estimatedAmount!: MoneyBody | null;
  @ApiProperty({ enum: BLOCK_REASONS, nullable: true, type: String })
  blockReason!: string | null;
}

export class OwnPayoutBody {
  @ApiProperty({ format: 'uuid' }) payoutId!: string;
  @ApiProperty({
    enum: ['scheduled', 'awaiting-approval', 'on-its-way', 'paid', 'not-sent', 'failed', 'settled'],
  })
  status!: string;
  @ApiProperty({ type: MoneyBody }) gross!: MoneyBody;
  @ApiProperty({ type: MoneyBody, description: NETTED })
  netted!: MoneyBody;
  @ApiProperty({ type: MoneyBody }) transfer!: MoneyBody;
  @ApiProperty({
    format: 'date-time',
    description: 'The payout day ("Payout on"): the list sorts and filters on it.',
  })
  slotAt!: string;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
  @ApiProperty({ format: 'date-time' }) updatedAt!: string;
  @ApiProperty({ enum: BLOCK_REASONS, nullable: true, type: String }) reason!: string | null;
}

class OwnHeldBody {
  @ApiProperty({ format: 'uuid', nullable: true, type: String }) sellerOrderId!: string | null;
  @ApiProperty({ type: MoneyBody, nullable: true }) amount!: MoneyBody | null;
  @ApiProperty({
    enum: ['on-hold', 'refund-pending', 'holding-period', 'awaiting-delivery'],
    description: 'A hold is shown only as on-hold (contact support) or refund-pending.',
  })
  reason!: string;
  @ApiProperty({ format: 'date-time', nullable: true, type: String })
  availableFrom!: string | null;
}

export class OwnPayoutHoldsBody {
  @ApiProperty({ type: [OwnHeldBody] }) holds!: OwnHeldBody[];
}

export const nextPayoutBody = (view: NextPayoutView): NextPayoutBody => ({
  slotAt: view.slotAt === null ? null : instant(view.slotAt),
  zone: view.zone,
  estimatedAmount: view.estimatedAmount === null ? null : money(view.estimatedAmount),
  blockReason: view.blockReason,
});

export const ownPayoutBody = (view: OwnPayoutView): OwnPayoutBody => ({
  payoutId: view.payoutId,
  status: view.status,
  gross: money(view.gross),
  netted: money(view.netted),
  transfer: money(view.transfer),
  slotAt: instant(view.slotAt),
  createdAt: instant(view.createdAt),
  updatedAt: instant(view.updatedAt),
  reason: view.reason,
});

class OwnPayoutRowBody extends OwnPayoutBody {
  @ApiProperty({
    enum: OWN_PAYOUT_ROW_ACTIONS,
    isArray: true,
    description: 'The row Actions menu: open shows the payout.',
  })
  actions!: string[];
}

class OwnPayoutCountsBody {
  @ApiProperty() all!: number;
  @ApiProperty() scheduled!: number;
  @ApiProperty({ name: 'awaiting-approval' }) 'awaiting-approval'!: number;
  @ApiProperty({ name: 'on-its-way' }) 'on-its-way'!: number;
  @ApiProperty() paid!: number;
  @ApiProperty({ name: 'not-sent' }) 'not-sent'!: number;
  @ApiProperty() failed!: number;
  @ApiProperty() settled!: number;
}

export class OwnPayoutListBody {
  @ApiProperty({ type: [OwnPayoutRowBody], description: 'In the order of the sort.' })
  payouts!: OwnPayoutRowBody[];
  @ApiProperty({ type: OwnPayoutCountsBody, description: "The seller's payouts per status." })
  counts!: OwnPayoutCountsBody;
  @ApiProperty({
    nullable: true,
    type: Number,
    description: 'Page numbers only; null with Previous/Next.',
  })
  total!: number | null;
  @ApiProperty({ nullable: true, type: Number }) page!: number | null;
  @ApiProperty() pageSize!: number;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Previous/Next only; names its sort (slot or created).',
    example: 'slot.1793998800000.01990000-0000-7000-8000-000000001001',
  })
  nextCursor!: string | null;
}

export const ownPayoutListBody = (view: OwnPayoutListPage): OwnPayoutListBody => ({
  payouts: view.payouts.map((row) => ({ ...ownPayoutBody(row), actions: [...row.actions] })),
  counts: { ...view.counts },
  total: view.total,
  page: view.page,
  pageSize: view.pageSize,
  nextCursor: view.nextCursor,
});

export const ownPayoutHoldsBody = (views: readonly OwnHeldView[]): OwnPayoutHoldsBody => ({
  holds: views.map((view) => ({
    sellerOrderId: view.sellerOrderId,
    amount: view.amount === null ? null : money(view.amount),
    reason: view.reason,
    availableFrom: view.availableFrom === null ? null : instant(view.availableFrom),
  })),
});

class PayoutFundingAboveLimitBody {
  @ApiProperty({ format: 'uuid', description: 'The one that has waited longest.' })
  payoutId!: string;
  @ApiProperty({ type: MoneyBody, description: 'Its transfer.' }) amount!: MoneyBody;
  @ApiProperty({ description: 'How many of them wait, this one included.' }) count!: number;
}

class PayoutFundingCheckBody {
  @ApiProperty({ format: 'date-time', description: 'When the balance was read, or tried.' })
  checkedAt!: string;
  @ApiProperty({ description: 'False when no run has checked for 30 minutes.' }) current!: boolean;
  @ApiProperty({ enum: FUNDING_OUTCOMES }) outcome!: string;
  @ApiProperty({
    type: MoneyBody,
    nullable: true,
    description: 'What transfers could use. Null when it could not be read; may be below zero.',
  })
  available!: MoneyBody | null;
  @ApiProperty({
    type: MoneyBody,
    nullable: true,
    description: 'What Stripe had not made available yet. Null when it could not be read.',
  })
  pending!: MoneyBody | null;
  @ApiProperty({ type: MoneyBody, description: 'What the run sent or wanted to send.' })
  needed!: MoneyBody;
  @ApiProperty({ type: MoneyBody, description: 'Of that, what waits for money.' })
  waiting!: MoneyBody;
  @ApiProperty() waitingCount!: number;
  @ApiProperty({
    type: MoneyBody,
    nullable: true,
    description:
      'What must be added before all that wait can go. Null when nothing waits or it is not known.',
  })
  missing!: MoneyBody | null;
  @ApiProperty({
    type: PayoutFundingAboveLimitBody,
    nullable: true,
    description:
      'Transfers an admin permitted above the limit that wait for money. Smaller payouts may go before them.',
  })
  aboveLimit!: PayoutFundingAboveLimitBody | null;
}

export class PayoutFundingBody {
  @ApiProperty({
    type: PayoutFundingCheckBody,
    nullable: true,
    description: 'The last check; null before the first payout run.',
  })
  check!: PayoutFundingCheckBody | null;
}

export const payoutFundingBody = (view: PayoutFundingView | null): PayoutFundingBody => ({
  check:
    view === null
      ? null
      : {
          checkedAt: view.checkedAt.toString(),
          current: view.current,
          outcome: view.outcome,
          available: view.available === null ? null : money(view.available),
          pending: view.pending === null ? null : money(view.pending),
          needed: money(view.needed),
          waiting: money(view.waiting),
          waitingCount: view.waitingCount,
          missing: view.missing === null ? null : money(view.missing),
          aboveLimit:
            view.aboveLimit === null
              ? null
              : {
                  payoutId: view.aboveLimit.payoutId,
                  amount: money(view.aboveLimit.amount),
                  count: view.aboveLimit.count,
                },
        },
});
