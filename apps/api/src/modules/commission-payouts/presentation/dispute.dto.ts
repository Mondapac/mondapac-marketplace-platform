import { ApiProperty } from '@nestjs/swagger';
import { PROVIDER_MODES } from '../domain/provider-mode';
import type { DisputeDecisionView } from '../application/use-cases/decide-dispute.use-case';
import type {
  AdminDisputeListPage,
  AdminDisputeRow,
  MoneyView,
} from '../application/use-cases/list-disputes.use-case';
import { SELLER_DISPUTE_REASONS } from '../domain/seller-dispute';
import type { OwnDisputeView } from '../application/use-cases/list-own-disputes.use-case';
import type {
  DecisionView,
  DisputeDetailView,
  DisputeSellerOrderView,
  TimelineView,
} from '../application/use-cases/view-dispute.use-case';
import { DISPUTE_ROW_ACTIONS } from '../domain/admin-dispute-list';
import {
  DECISION_BEARERS,
  DECISION_REASON_CODES,
  DISPUTE_BUCKETS,
  DISPUTE_STATUSES,
} from '../domain/dispute';

// Bodies of the dispute routes (package 8b). Ids, enums, minor-unit strings and instants only: a
// seller's body carries at most a reason category of our own and the seller's own deadline: never
// the bank's reason code or date, a provider id or buyer data (R20, seller panel upgrade 0.4).

const MONEY_STATES = ['withdrawn', 'inquiry', 'reinstated', 'none'] as const;

class MoneyBody {
  @ApiProperty({ description: 'Minor units, as a string.' }) amountMinor!: string;
  @ApiProperty({ description: 'ISO 4217.' }) currency!: string;
}

const money = (value: MoneyView): MoneyBody => ({
  amountMinor: value.amountMinor.toString(),
  currency: value.currency,
});

class DisputeSellerBody {
  @ApiProperty({ format: 'uuid' }) sellerId!: string;
  @ApiProperty({ nullable: true, type: String, description: 'The public store name, if known.' })
  storeName!: string | null;
}

class DisputeRowOwnerBody {
  @ApiProperty({ format: 'uuid' }) accountId!: string;
  @ApiProperty({ nullable: true, type: String, description: 'Null when it cannot be read.' })
  name!: string | null;
}

class DisputeRowBody {
  @ApiProperty({ format: 'uuid' }) disputeId!: string;
  @ApiProperty({ format: 'uuid' }) orderId!: string;
  @ApiProperty({
    nullable: true,
    type: String,
    example: 'MP-7K3D-9QXA',
    description: 'Null without ordering.order.view, or when it cannot be read: show the id.',
  })
  orderReference!: string | null;
  @ApiProperty({ type: [DisputeSellerBody] }) sellers!: DisputeSellerBody[];
  @ApiProperty({ description: "Stripe's reason code (admin only)." }) reason!: string;
  @ApiProperty({ enum: MONEY_STATES }) moneyState!: string;
  @ApiProperty({ enum: DISPUTE_STATUSES }) status!: string;
  @ApiProperty({ enum: DISPUTE_BUCKETS }) bucket!: string;
  @ApiProperty({ format: 'date-time', nullable: true, type: String }) evidenceDueBy!: string | null;
  @ApiProperty({ type: MoneyBody }) amount!: MoneyBody;
  @ApiProperty({ format: 'date-time' }) openedAt!: string;
  @ApiProperty({ format: 'date-time' }) updatedAt!: string;
  @ApiProperty({ type: DisputeRowOwnerBody, nullable: true, description: 'Null: nobody.' })
  owner!: DisputeRowOwnerBody | null;
  @ApiProperty({
    enum: DISPUTE_ROW_ACTIONS,
    isArray: true,
    description:
      'The row Actions menu: open always; decide on a case that waits for a decision when the ' +
      'caller holds commission-payouts.dispute.attribute (the decision checks it again).',
  })
  actions!: string[];
}

class DisputeCountsBody {
  @ApiProperty() all!: number;
  @ApiProperty() 'needs-response'!: number;
  @ApiProperty() 'decision-needed'!: number;
  @ApiProperty() 'under-review'!: number;
  @ApiProperty() won!: number;
  @ApiProperty() closed!: number;
}

export class DisputeListBody {
  @ApiProperty({
    type: DisputeCountsBody,
    description: 'The number of cases per view for the Market, whatever the filter.',
  })
  counts!: DisputeCountsBody;
  @ApiProperty({ type: [DisputeRowBody], description: "In the list's sort (newest opened first)." })
  disputes!: DisputeRowBody[];
  @ApiProperty({
    nullable: true,
    type: Number,
    description: 'Page numbers: the cases that match. Previous/Next: null.',
  })
  total!: number | null;
  @ApiProperty({ nullable: true, type: Number, description: 'Page numbers: the page; else null.' })
  page!: number | null;
  @ApiProperty() pageSize!: number;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'Previous/Next: the cursor of the next page, or null on the last one.',
  })
  nextCursor!: string | null;
  @ApiProperty({ description: 'The store search matched more stores than it can carry.' })
  searchCapped!: boolean;
}

class DecidedBody {
  @ApiProperty({ enum: DECISION_BEARERS }) bearer!: string;
  @ApiProperty({ type: MoneyBody, nullable: true }) amount!: MoneyBody | null;
  @ApiProperty({ enum: DECISION_REASON_CODES }) reasonCode!: string;
  @ApiProperty({ format: 'uuid' }) decidedBy!: string;
  @ApiProperty({
    nullable: true,
    type: String,
    description: "The admin's display name; null when it cannot be read: show the id.",
  })
  decidedByName!: string | null;
  @ApiProperty({ format: 'date-time' }) decidedAt!: string;
  @ApiProperty({
    nullable: true,
    description:
      'Set when the platform reversed a seller decision after the bank returned the money.',
  })
  reversal!: {
    reasonCode: string;
    decidedBy: string;
    decidedByName: string | null;
    decidedAt: string;
  } | null;
}

class DisputeSellerOrderBody {
  @ApiProperty({ format: 'uuid' }) sellerOrderId!: string;
  @ApiProperty({
    nullable: true,
    type: String,
    example: 'MP-7K3D-9QXA-2',
    description: 'Null without ordering.order.view, or when it cannot be read: show the id.',
  })
  reference!: string | null;
  @ApiProperty({ format: 'uuid' }) sellerId!: string;
  @ApiProperty({ nullable: true, type: String }) storeName!: string | null;
  @ApiProperty({
    type: MoneyBody,
    description: "The seller's unreversed share of this seller order.",
  })
  sellerShare!: MoneyBody;
  @ApiProperty({
    type: MoneyBody,
    description: 'The most that may be recovered now: the share less what disputes already took.',
  })
  recoverableCap!: MoneyBody;
  @ApiProperty({ description: 'The dispute still holds this seller order.' }) holdActive!: boolean;
  @ApiProperty({
    enum: ['allowed', 'reversal-allowed', 'not-allowed'],
    description: 'Whether a decision may be recorded now.',
  })
  decision!: string;
  @ApiProperty({ type: DecidedBody, nullable: true }) decided!: DecidedBody | null;
}

class TimelineBody {
  @ApiProperty({
    enum: [
      'opened',
      'funds-withdrawn',
      'funds-reinstated',
      'closed',
      'decided',
      'decision-reversed',
    ],
  })
  kind!: string;
  @ApiProperty({ format: 'date-time' }) at!: string;
  @ApiProperty({ format: 'uuid', nullable: true, type: String }) sellerOrderId!: string | null;
}

export class DisputeDetailBody {
  @ApiProperty({ format: 'uuid' }) disputeId!: string;
  @ApiProperty({ format: 'uuid' }) orderId!: string;
  @ApiProperty({
    nullable: true,
    type: String,
    example: 'MP-7K3D-9QXA',
    description: 'Null without ordering.order.view, or when it cannot be read: show the id.',
  })
  orderReference!: string | null;
  @ApiProperty({ description: "Stripe's dispute id; the panel builds the Dashboard link." })
  providerDisputeId!: string;
  @ApiProperty({
    enum: PROVIDER_MODES,
    description: 'The mode of Stripe this platform runs in: which Dashboard holds the case.',
  })
  providerMode!: string;
  @ApiProperty({ type: MoneyBody }) amount!: MoneyBody;
  @ApiProperty({ enum: DISPUTE_STATUSES }) status!: string;
  @ApiProperty() inquiry!: boolean;
  @ApiProperty() closed!: boolean;
  @ApiProperty({ enum: ['won', 'lost'], nullable: true, type: String }) outcome!: string | null;
  @ApiProperty() reason!: string;
  @ApiProperty({ format: 'date-time', nullable: true, type: String }) evidenceDueBy!: string | null;
  @ApiProperty({ enum: MONEY_STATES }) moneyState!: string;
  @ApiProperty({ enum: DISPUTE_BUCKETS }) bucket!: string;
  @ApiProperty({ description: 'Lost, and the bank later returned the money: an admin case.' })
  needsReview!: boolean;
  @ApiProperty({ format: 'date-time' }) openedAt!: string;
  @ApiProperty({ type: [DisputeSellerOrderBody] }) sellerOrders!: DisputeSellerOrderBody[];
  @ApiProperty({ type: [TimelineBody], description: 'Oldest first.' }) timeline!: TimelineBody[];
}

export class DisputeDecisionRequest {
  @ApiProperty({ enum: DECISION_BEARERS }) bearer!: string;
  @ApiProperty({
    required: false,
    description:
      'Minor units as a string; required when the seller bears it (more than 0 and at most the seller order recoverableCap), absent for the platform.',
    example: '2500',
  })
  amountMinor?: string;
  @ApiProperty({ enum: DECISION_REASON_CODES }) reasonCode!: string;
}

export class DisputeDecisionBody {
  @ApiProperty({ format: 'uuid' }) disputeId!: string;
  @ApiProperty({ format: 'uuid' }) sellerOrderId!: string;
  @ApiProperty({ format: 'uuid' }) sellerId!: string;
  @ApiProperty({ enum: DECISION_BEARERS }) bearer!: string;
  @ApiProperty({ type: MoneyBody, nullable: true }) amount!: MoneyBody | null;
  @ApiProperty({ enum: DECISION_REASON_CODES }) reasonCode!: string;
  @ApiProperty({ description: 'True for the reversal of a seller decision.' }) reversal!: boolean;
  @ApiProperty({ format: 'uuid' }) decidedBy!: string;
  @ApiProperty({ format: 'date-time' }) decidedAt!: string;
  @ApiProperty({ description: 'This decision completed the case and released its holds.' })
  holdsReleased!: boolean;
  @ApiProperty({ enum: DISPUTE_BUCKETS }) bucket!: string;
}

class OwnDisputeBody {
  @ApiProperty({ format: 'uuid' }) sellerOrderId!: string;
  @ApiProperty({ format: 'uuid' }) orderId!: string;
  @ApiProperty({
    format: 'date-time',
    description: 'When the dispute began to hold this seller order.',
  })
  since!: string;
  @ApiProperty({ description: 'The dispute still holds the money of this seller order.' })
  open!: boolean;
  @ApiProperty({
    type: MoneyBody,
    nullable: true,
    description: 'What the seller repaid after the decision; absent of a reason by design.',
  })
  recoveredAmount!: MoneyBody | null;
  @ApiProperty({
    enum: SELLER_DISPUTE_REASONS,
    nullable: true,
    type: String,
    description:
      "Why the customer disputed, as a category of our own (never the bank's code). Null once " +
      'closed, and without commission-payouts.earnings.view.',
  })
  reasonCategory!: string | null;
  @ApiProperty({
    format: 'date-time',
    nullable: true,
    type: String,
    description:
      "The seller's own deadline, earlier than the bank's (never told). Null unless the dispute " +
      'waits for a response with a date, and without commission-payouts.earnings.view.',
  })
  sellerDeadline!: string | null;
}

export class OwnDisputesBody {
  @ApiProperty({ type: [OwnDisputeBody], description: 'Open ones first, newest first.' })
  disputes!: OwnDisputeBody[];
}

const rowBody = (row: AdminDisputeRow): DisputeRowBody => ({
  disputeId: row.disputeId,
  orderId: row.orderId,
  orderReference: row.orderReference,
  sellers: row.sellers.map((s) => ({ sellerId: s.sellerId, storeName: s.storeName })),
  reason: row.reason,
  moneyState: row.moneyState,
  status: row.status,
  bucket: row.bucket,
  evidenceDueBy: row.evidenceDueBy === null ? null : row.evidenceDueBy.toString(),
  amount: money(row.amount),
  openedAt: row.openedAt.toString(),
  updatedAt: row.updatedAt.toString(),
  owner: row.owner === null ? null : { accountId: row.owner.accountId, name: row.owner.name },
  actions: [...row.actions],
});

export const disputeListBody = (view: AdminDisputeListPage): DisputeListBody => ({
  counts: { ...view.counts },
  disputes: view.disputes.map(rowBody),
  total: view.total,
  page: view.page,
  pageSize: view.pageSize,
  nextCursor: view.nextCursor,
  searchCapped: view.searchCapped,
});

const decidedBody = (view: DecisionView): DecidedBody => ({
  bearer: view.bearer,
  amount: view.amount === null ? null : money(view.amount),
  reasonCode: view.reasonCode,
  decidedBy: view.decidedBy,
  decidedByName: view.decidedByName,
  decidedAt: view.decidedAt.toString(),
  reversal:
    view.reversal === null
      ? null
      : {
          reasonCode: view.reversal.reasonCode,
          decidedBy: view.reversal.decidedBy,
          decidedByName: view.reversal.decidedByName,
          decidedAt: view.reversal.decidedAt.toString(),
        },
});

const sellerOrderBody = (view: DisputeSellerOrderView): DisputeSellerOrderBody => ({
  sellerOrderId: view.sellerOrderId,
  reference: view.reference,
  sellerId: view.sellerId,
  storeName: view.storeName,
  sellerShare: money(view.sellerShare),
  recoverableCap: money(view.recoverableCap),
  holdActive: view.holdActive,
  decision: view.decision,
  decided: view.decided === null ? null : decidedBody(view.decided),
});

const timelineBody = (view: TimelineView): TimelineBody => ({
  kind: view.kind,
  at: view.at.toString(),
  sellerOrderId: view.sellerOrderId,
});

export const disputeDetailBody = (view: DisputeDetailView): DisputeDetailBody => ({
  disputeId: view.disputeId,
  orderId: view.orderId,
  orderReference: view.orderReference,
  providerDisputeId: view.providerDisputeId,
  providerMode: view.providerMode,
  amount: money(view.amount),
  status: view.status,
  inquiry: view.inquiry,
  closed: view.closed,
  outcome: view.outcome,
  reason: view.reason,
  evidenceDueBy: view.evidenceDueBy === null ? null : view.evidenceDueBy.toString(),
  moneyState: view.moneyState,
  bucket: view.bucket,
  needsReview: view.needsReview,
  openedAt: view.openedAt.toString(),
  sellerOrders: view.sellerOrders.map(sellerOrderBody),
  timeline: view.timeline.map(timelineBody),
});

export const disputeDecisionBody = (view: DisputeDecisionView): DisputeDecisionBody => ({
  disputeId: view.disputeId,
  sellerOrderId: view.sellerOrderId,
  sellerId: view.sellerId,
  bearer: view.bearer,
  amount: view.amount === null ? null : money(view.amount),
  reasonCode: view.reasonCode,
  reversal: view.reversal,
  decidedBy: view.decidedBy,
  decidedAt: view.decidedAt.toString(),
  holdsReleased: view.holdsReleased,
  bucket: view.bucket,
});

export const ownDisputesBody = (views: readonly OwnDisputeView[]): OwnDisputesBody => ({
  disputes: [...views]
    .sort(
      (a, b) =>
        Number(b.open) - Number(a.open) || b.since.epochMilliseconds - a.since.epochMilliseconds,
    )
    .map((view) => ({
      sellerOrderId: view.sellerOrderId,
      orderId: view.orderId,
      since: view.since.toString(),
      open: view.open,
      recoveredAmount: view.recoveredAmount === null ? null : money(view.recoveredAmount),
      reasonCategory: view.reasonCategory,
      sellerDeadline: view.sellerDeadline === null ? null : view.sellerDeadline.toString(),
    })),
});
