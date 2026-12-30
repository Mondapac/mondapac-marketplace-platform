import { ApiProperty } from '@nestjs/swagger';
import type { CreditSettlementView } from '../application/use-cases/settle-credit.use-case';
import type { WaitingSettlements } from '../application/use-cases/list-waiting-settlements.use-case';
import { APPROVAL_REASONS } from '../domain/admin-credit';
import {
  REFUND_OUTCOMES,
  SETTLEMENT_KINDS,
  SETTLEMENT_REJECT_REASONS,
  SETTLEMENT_STATUSES,
  TAKE_BACK_REASONS,
} from '../domain/credit-settlement';

// Bodies of the settlement of a customer's store credit. Amounts are minor-unit strings.

export class SettleCreditRequest {
  @ApiProperty({ description: '`availablePromo` as shown; minor units, digits only.' })
  promo!: string;
  @ApiProperty({ description: '`availableRefund` as shown; minor units, digits only.' })
  refund!: string;
  @ApiProperty({ description: 'ISO 4217; must be the Market currency.' }) currency!: string;
  @ApiProperty({
    required: false,
    enum: [...REFUND_OUTCOMES],
    description: 'What became of the credit from refunds. Required when `refund` is above zero.',
  })
  refundOutcome?: string;
  @ApiProperty({
    required: false,
    description:
      'The reference of the payment made outside the wallet; required for paid-back, else not ' +
      'allowed. 3 to 64 of A-Z a-z 0-9 . _ # / - with a letter. Never a card or bank account number.',
  })
  paymentReference?: string;
  @ApiProperty({
    maxLength: 64,
    description: 'The support ticket in which the customer agreed. Not a name or an email.',
  })
  ticketRef!: string;
  @ApiProperty({ enum: [true], description: 'The customer agreed to it.' })
  customerAgreed!: boolean;
  @ApiProperty({ description: '8 to 128 of A-Z a-z 0-9 . _ : -; one per settlement.' })
  idempotencyKey!: string;
}

export class CreditSettlementBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ format: 'uuid' }) customerAccountId!: string;
  @ApiProperty() currency!: string;
  @ApiProperty({ description: 'Minor units of promotional credit given up.' }) promo!: string;
  @ApiProperty({ description: 'Minor units of credit from refunds.' }) refund!: string;
  @ApiProperty({ enum: [...REFUND_OUTCOMES], nullable: true, type: String })
  refundOutcome!: string | null;
  @ApiProperty({ nullable: true, type: String }) paymentReference!: string | null;
  @ApiProperty({ nullable: true, type: String, description: 'Null only for a take-back.' })
  ticketRef!: string | null;
  @ApiProperty({
    enum: [...SETTLEMENT_KINDS],
    description: '`settle`: all the credit of a customer. `take-back`: of one credit.',
  })
  kind!: string;
  @ApiProperty({ format: 'uuid', nullable: true, type: String })
  creditRequestId!: string | null;
  @ApiProperty({
    format: 'uuid',
    nullable: true,
    type: String,
    description: 'The grant a take-back takes from when a promotion gave the credit.',
  })
  grantJournalId!: string | null;
  @ApiProperty({ enum: [...TAKE_BACK_REASONS], nullable: true, type: String })
  takeBackReason!: string | null;
  @ApiProperty({
    enum: [...SETTLEMENT_STATUSES],
    description:
      '`settled`: done at once. `pending`: nothing moved yet, a second admin decides until ' +
      '`expiresAt`. `approved`: done after that decision.',
  })
  status!: string;
  @ApiProperty({ enum: [...APPROVAL_REASONS], nullable: true, type: String })
  approvalReason!: string | null;
  @ApiProperty({ format: 'uuid' }) requestedBy!: string;
  @ApiProperty({ format: 'date-time' }) requestedAt!: string;
  @ApiProperty({ format: 'date-time', nullable: true, type: String }) expiresAt!: string | null;
  @ApiProperty({ format: 'uuid', nullable: true, type: String }) decidedBy!: string | null;
  @ApiProperty({ format: 'date-time', nullable: true, type: String }) decidedAt!: string | null;
  @ApiProperty({ enum: [...SETTLEMENT_REJECT_REASONS], nullable: true, type: String })
  decisionReason!: string | null;
}

export class ApproveSettlementRequest {
  @ApiProperty({
    required: false,
    enum: [...SETTLEMENT_KINDS],
    description: 'The kind that was shown; `settle` when left out. Another kind is refused.',
  })
  kind?: string;
}

export class RejectSettlementRequest {
  @ApiProperty({ enum: [...SETTLEMENT_REJECT_REASONS] }) reasonCode!: string;
}

export class CreditInQuestionBody {
  @ApiProperty({ description: 'Minor units that were given.' }) given!: string;
  @ApiProperty({ description: 'Minor units taken back so far.' }) takenBack!: string;
  @ApiProperty({ description: 'Minor units that can still be taken back.' }) left!: string;
}

export class WaitingSettlementBody extends CreditSettlementBody {
  @ApiProperty({
    nullable: true,
    type: CreditInQuestionBody,
    description: 'The credit a take-back takes from, as it stands now; null for a settlement.',
  })
  credit!: CreditInQuestionBody | null;
  @ApiProperty({ nullable: true, type: String }) customerName!: string | null;
  @ApiProperty({ nullable: true, type: String }) customerEmail!: string | null;
  @ApiProperty({ nullable: true, type: String }) requestedByName!: string | null;
  @ApiProperty({ description: 'You asked for it: another admin decides.' }) own!: boolean;
  @ApiProperty({ description: 'You may approve or reject it.' }) canDecide!: boolean;
}

export class WaitingSettlementsBody {
  @ApiProperty({ type: [WaitingSettlementBody], description: 'The oldest first, at most 50.' })
  entries!: WaitingSettlementBody[];
  @ApiProperty({ description: 'More are waiting than `entries` holds.' }) more!: boolean;
  @ApiProperty({ enum: ['shown', 'hidden', 'unavailable'] }) names!: string;
}

export const creditSettlementBody = (view: CreditSettlementView): CreditSettlementBody => ({
  id: view.id,
  customerAccountId: view.customerAccountId,
  currency: view.currency,
  promo: view.promo.toString(),
  refund: view.refund.toString(),
  refundOutcome: view.refundOutcome,
  paymentReference: view.paymentReference,
  ticketRef: view.ticketRef,
  kind: view.kind,
  creditRequestId: view.creditRequestId,
  grantJournalId: view.grantJournalId,
  takeBackReason: view.takeBackReason,
  status: view.status,
  approvalReason: view.approvalReason,
  requestedBy: view.requestedBy,
  requestedAt: view.requestedAt.toString(),
  expiresAt: view.expiresAt?.toString() ?? null,
  decidedBy: view.decidedBy,
  decidedAt: view.decidedAt?.toString() ?? null,
  decisionReason: view.decisionReason,
});

export const waitingSettlementsBody = (page: WaitingSettlements): WaitingSettlementsBody => ({
  entries: page.entries.map((row) => ({
    ...creditSettlementBody(row),
    credit:
      row.credit === null
        ? null
        : {
            given: row.credit.given.toString(),
            takenBack: row.credit.takenBack.toString(),
            left: row.credit.left.toString(),
          },
    customerName: row.customerName,
    customerEmail: row.customerEmail,
    requestedByName: row.requestedByName,
    own: row.own,
    canDecide: row.canDecide,
  })),
  more: page.more,
  names: page.names,
});
