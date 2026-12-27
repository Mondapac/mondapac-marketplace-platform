import { ApiProperty } from '@nestjs/swagger';
import type { CreditSettlementView } from '../application/use-cases/settle-credit.use-case';
import { REFUND_OUTCOMES } from '../domain/credit-settlement';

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
  @ApiProperty() ticketRef!: string;
  @ApiProperty({ format: 'uuid' }) settledBy!: string;
  @ApiProperty({ format: 'date-time' }) settledAt!: string;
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
  settledBy: view.settledBy,
  settledAt: view.settledAt.toString(),
});
