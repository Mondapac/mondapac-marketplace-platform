import { ApiProperty } from '@nestjs/swagger';
import type { CommissionInvoiceView } from '../application/use-cases/view-commission-invoice.use-case';
import { totalOf, type CommissionAmounts } from '../domain/commission-document';

// The body of Mondapac's tax invoice for the commission of one payout (tax 3.5), the same for an admin and
// the seller: minor-unit strings in the document's one currency. No buyer data.

class CommissionInvoiceNumberBody {
  @ApiProperty({ description: "The Market's scheme (`abn`): it names the number." })
  scheme!: string;
  @ApiProperty() number!: string;
}

class CommissionInvoicePartyBody {
  @ApiProperty() legalName!: string;
  @ApiProperty({ type: CommissionInvoiceNumberBody, nullable: true })
  businessNumber!: CommissionInvoiceNumberBody | null;
}

class CommissionInvoicePartiesBody {
  @ApiProperty({ type: CommissionInvoicePartyBody, description: 'The platform.' })
  issuer!: CommissionInvoicePartyBody;
  @ApiProperty({
    type: CommissionInvoicePartyBody,
    nullable: true,
    description:
      'The seller (escape the name). Null for an admin without sellers.business-details.view.',
  })
  recipient!: CommissionInvoicePartyBody | null;
}

class CommissionInvoiceAmountsBody {
  @ApiProperty({ description: 'The commission without its tax.' }) commission!: string;
  @ApiProperty({ description: 'The tax on it.' }) tax!: string;
  @ApiProperty({ description: 'Both together.' }) total!: string;
}

class CommissionInvoiceLineBody {
  @ApiProperty({
    enum: ['charge', 'return'],
    description: 'return: commission a refund gave back, to take off.',
  })
  kind!: string;
  @ApiProperty({
    enum: ['payout', 'outside', 'earlier'],
    description:
      'payout: orders of this payout. outside: orders that brought no money, so no payout has them. ' +
      'earlier: refunds of orders on an earlier invoice.',
  })
  basis!: string;
  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'Basis points; null for orders with several rates.',
  })
  commissionRateBps!: number | null;
  @ApiProperty({ description: 'Basis points.' }) taxRateBps!: number;
  @ApiProperty({ description: 'How many orders, or refunds, are in the row.' }) count!: number;
  @ApiProperty({ description: 'The goods the commission is worked out on.' }) base!: string;
  @ApiProperty() commission!: string;
  @ApiProperty() tax!: string;
}

class CommissionNoteBody {
  @ApiProperty({ format: 'uuid' }) noteId!: string;
  @ApiProperty({ example: 'CMA-7KQ4M-000001' }) documentNumber!: string;
  @ApiProperty({ format: 'date-time' }) issuedAt!: string;
  @ApiProperty({ format: 'date' }) issuedOn!: string;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The refunded order; null when it cannot be read.',
  })
  orderReference!: string | null;
  @ApiProperty({
    type: CommissionInvoicePartiesBody,
    nullable: true,
    description: 'As they were when the note was issued. Null once the legal retention ended.',
  })
  parties!: CommissionInvoicePartiesBody | null;
  @ApiProperty({
    type: CommissionInvoiceAmountsBody,
    description: 'What the note takes off the invoice.',
  })
  returned!: CommissionInvoiceAmountsBody;
}

export class CommissionInvoiceBody {
  @ApiProperty({ format: 'uuid' }) payoutId!: string;
  @ApiProperty({
    example: 'COM-7KQ4M-000001',
    description: 'In the series of this seller, without gaps.',
  })
  documentNumber!: string;
  @ApiProperty({ format: 'date-time' }) issuedAt!: string;
  @ApiProperty({ format: 'date', description: "The day on the invoice, on the seller's clock." })
  issuedOn!: string;
  @ApiProperty({ description: 'ISO 4217, of every amount here.' }) currency!: string;
  @ApiProperty({
    type: CommissionInvoicePartiesBody,
    nullable: true,
    description: 'Null once the legal retention ended.',
  })
  parties!: CommissionInvoicePartiesBody | null;
  @ApiProperty({ type: [CommissionInvoiceLineBody] }) lines!: CommissionInvoiceLineBody[];
  @ApiProperty({ type: CommissionInvoiceAmountsBody, description: 'What was charged.' })
  charged!: CommissionInvoiceAmountsBody;
  @ApiProperty({ type: CommissionInvoiceAmountsBody, description: 'What was given back.' })
  returned!: CommissionInvoiceAmountsBody;
  @ApiProperty({ type: CommissionInvoiceAmountsBody, description: 'charged less returned.' })
  total!: CommissionInvoiceAmountsBody;
  @ApiProperty({ type: [CommissionNoteBody], description: 'The newest 50, newest first.' })
  notes!: CommissionNoteBody[];
  @ApiProperty({ description: 'All notes on this invoice.' }) noteCount!: number;
}

const amountsBody = ({ commission, tax }: CommissionAmounts): CommissionInvoiceAmountsBody => ({
  commission: commission.toString(),
  tax: tax.toString(),
  total: (commission + tax).toString(),
});

export const commissionInvoiceBody = (view: CommissionInvoiceView): CommissionInvoiceBody => ({
  payoutId: view.payoutId,
  documentNumber: view.documentNumber,
  issuedAt: view.issuedAt.toString(),
  issuedOn: view.issuedOn.toString(),
  currency: view.currency,
  parties: view.parties,
  lines: view.lines.map((line) => ({
    kind: line.kind,
    basis: line.basis,
    commissionRateBps: line.commissionRateBps,
    taxRateBps: line.taxRateBps,
    count: line.postings,
    base: line.base.toString(),
    commission: line.commission.toString(),
    tax: line.tax.toString(),
  })),
  charged: amountsBody(view.charged),
  returned: amountsBody(view.returned),
  total: amountsBody(
    totalOf([view.charged, { commission: -view.returned.commission, tax: -view.returned.tax }]),
  ),
  notes: view.notes.map((note) => ({
    noteId: note.documentId,
    documentNumber: note.documentNumber,
    issuedAt: note.issuedAt.toString(),
    issuedOn: note.issuedOn.toString(),
    orderReference: note.orderReference,
    parties: note.parties,
    returned: amountsBody(note.returned),
  })),
  noteCount: view.noteCount,
});
