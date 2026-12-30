import { ApiProperty } from '@nestjs/swagger';
import type { InvoiceView } from '../domain/invoice-view';
import { INVOICE_KINDS } from '../domain/invoice';
import { moneyBody } from './http-answers';
import { MoneyView } from './orders.dto';

class InvoiceTaxNumberBody {
  @ApiProperty({ description: "The Market's scheme (`abn`): it names the number." })
  scheme!: string;
  @ApiProperty() number!: string;
}

class InvoiceSellerBody {
  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'As approved when the invoice was issued (escape it). Null, with `taxNumber`, for an admin ' +
      'without sellers.business-details.view.',
  })
  legalName!: string | null;
  @ApiProperty() storeName!: string;
  @ApiProperty({ type: InvoiceTaxNumberBody, nullable: true })
  taxNumber!: InvoiceTaxNumberBody | null;
}

class InvoiceBuyerBody {
  @ApiProperty({
    enum: ['named', 'not-needed', 'withheld', 'removed'],
    description:
      'named: `name` is set. not-needed: the whole order is below the limit from which the law asks ' +
      'who bought. withheld: the invoice names the buyer, but not to this reader. removed: the legal ' +
      'retention ended.',
  })
  state!: string;
  @ApiProperty({ type: String, nullable: true }) name!: string | null;
}

class InvoiceLineBody {
  @ApiProperty() position!: number;
  @ApiProperty({ description: 'As it was when the invoice was issued (seller text; escape it).' })
  productName!: string;
  @ApiProperty({ type: String, nullable: true }) variantLabel!: string | null;
  @ApiProperty() quantity!: number;
  @ApiProperty({ type: MoneyView }) unitPrice!: MoneyView;
  @ApiProperty({ type: MoneyView, description: 'The unit price times the quantity.' })
  amount!: MoneyView;
  @ApiProperty({ type: MoneyView }) discount!: MoneyView;
  @ApiProperty() taxInclusive!: boolean;
  @ApiProperty({ description: 'Basis points; 0 marks a line without tax.' }) taxRateBps!: number;
  @ApiProperty({ type: MoneyView, nullable: true }) tax!: MoneyView | null;
  @ApiProperty({ type: MoneyView, description: 'The line less its discount, tax included.' })
  total!: MoneyView;
}

class AdjustmentNoteLineBody {
  @ApiProperty({ description: 'The place of the line on the invoice.' }) position!: number;
  @ApiProperty({ description: 'As it is on the invoice (seller text; escape it).' })
  productName!: string;
  @ApiProperty({ type: String, nullable: true }) variantLabel!: string | null;
  @ApiProperty({ description: 'The units that were refunded.' }) quantity!: number;
  @ApiProperty() taxRateBps!: number;
  @ApiProperty({ type: MoneyView, nullable: true }) tax!: MoneyView | null;
  @ApiProperty({ type: MoneyView, description: 'How much the sale is lowered, tax included.' })
  total!: MoneyView;
}

class AdjustmentNoteBody {
  @ApiProperty({ format: 'uuid' }) noteId!: string;
  @ApiProperty({ format: 'uuid' }) refundId!: string;
  @ApiProperty({ description: "The number in the seller's series of notes (`ADJ-000003`)." })
  documentNumber!: string;
  @ApiProperty({ format: 'date-time' }) issuedAt!: string;
  @ApiProperty({ format: 'date', description: "The day on the note, on the seller's clock." })
  issuedOn!: string;
  @ApiProperty({ type: [AdjustmentNoteLineBody] }) lines!: AdjustmentNoteLineBody[];
  @ApiProperty({ type: MoneyView, description: 'The sum of the lines, tax included.' })
  total!: MoneyView;
  @ApiProperty({ type: MoneyView, nullable: true, description: 'Null beside a plain invoice.' })
  tax!: MoneyView | null;
  @ApiProperty({
    type: MoneyView,
    description: 'The part of `total` that the platform had paid for the buyer; zero without one.',
  })
  platformPaid!: MoneyView;
  @ApiProperty({ type: MoneyView, description: 'What the buyer got back for the goods.' })
  buyerRefunded!: MoneyView;
  @ApiProperty({
    type: MoneyView,
    description:
      'The delivery that the same refund gave back. The platform supplies the delivery, so it is not ' +
      'on this note.',
  })
  delivery!: MoneyView;
}

export class InvoiceBody {
  @ApiProperty({ format: 'uuid' }) invoiceId!: string;
  @ApiProperty({
    enum: INVOICE_KINDS,
    description:
      'tax-document: a tax invoice. plain-document: the seller was not registered when the order was ' +
      'placed, so it is an invoice without tax, never called a tax invoice.',
  })
  kind!: string;
  @ApiProperty({ description: "The number in the seller's own series (`INV-000012`)." })
  documentNumber!: string;
  @ApiProperty({ format: 'uuid' }) orderId!: string;
  @ApiProperty({ format: 'uuid' }) sellerOrderId!: string;
  @ApiProperty({ format: 'uuid' }) sellerId!: string;
  @ApiProperty() reference!: string;
  @ApiProperty({ format: 'date-time' }) issuedAt!: string;
  @ApiProperty({ format: 'date', description: "The day on the invoice, on the seller's clock." })
  issuedOn!: string;
  @ApiProperty({
    type: InvoiceSellerBody,
    nullable: true,
    description: 'Null once the legal retention ended.',
  })
  seller!: InvoiceSellerBody | null;
  @ApiProperty({ type: InvoiceBuyerBody }) buyer!: InvoiceBuyerBody;
  @ApiProperty({ type: [InvoiceLineBody] }) lines!: InvoiceLineBody[];
  @ApiProperty({ type: MoneyView, description: 'The sum of the lines, tax included.' })
  total!: MoneyView;
  @ApiProperty({ type: MoneyView, nullable: true, description: 'Null on a plain invoice.' })
  tax!: MoneyView | null;
  @ApiProperty({
    type: MoneyView,
    description: 'The part of `total` that the platform paid for the buyer; zero without one.',
  })
  platformPaid!: MoneyView;
  @ApiProperty({ type: MoneyView }) buyerPaid!: MoneyView;
  @ApiProperty({
    type: MoneyView,
    description:
      "What the buyer paid for this shop's delivery. The platform supplies the delivery, so it is not " +
      'on this invoice.',
  })
  delivery!: MoneyView;
  @ApiProperty({
    type: [AdjustmentNoteBody],
    description:
      'The documents of the refunds of this invoice: an adjustment note each to a tax-document, a ' +
      'refund note without tax to a plain-document.',
  })
  notes!: AdjustmentNoteBody[];
}

export class InvoicesBody {
  @ApiProperty({ type: [InvoiceBody] }) invoices!: InvoiceBody[];
}

export const invoicesBody = (invoices: readonly InvoiceView[]): InvoicesBody => ({
  invoices: invoices.map((invoice) => ({
    invoiceId: invoice.invoiceId,
    kind: invoice.kind,
    documentNumber: invoice.documentNumber,
    orderId: invoice.orderId,
    sellerOrderId: invoice.sellerOrderId,
    sellerId: invoice.sellerId,
    reference: invoice.reference,
    issuedAt: invoice.issuedAt.toString(),
    issuedOn: invoice.issuedOn.toString(),
    seller: invoice.seller,
    buyer: { state: invoice.buyer.state, name: invoice.buyer.name },
    lines: invoice.lines.map((line) => ({
      position: line.position,
      productName: line.productName,
      variantLabel: line.variantLabel,
      quantity: line.quantity,
      unitPrice: moneyBody(line.unitPrice),
      amount: moneyBody(line.amount),
      discount: moneyBody(line.discount),
      taxInclusive: line.taxInclusive,
      taxRateBps: line.taxRateBps,
      tax: line.tax === null ? null : moneyBody(line.tax),
      total: moneyBody(line.total),
    })),
    total: moneyBody(invoice.total),
    tax: invoice.tax === null ? null : moneyBody(invoice.tax),
    platformPaid: moneyBody(invoice.platformPaid),
    buyerPaid: moneyBody(invoice.buyerPaid),
    delivery: moneyBody(invoice.delivery),
    notes: invoice.notes.map((note) => ({
      noteId: note.noteId,
      refundId: note.refundId,
      documentNumber: note.documentNumber,
      issuedAt: note.issuedAt.toString(),
      issuedOn: note.issuedOn.toString(),
      lines: note.lines.map((line) => ({
        position: line.position,
        productName: line.productName,
        variantLabel: line.variantLabel,
        quantity: line.quantity,
        taxRateBps: line.taxRateBps,
        tax: line.tax === null ? null : moneyBody(line.tax),
        total: moneyBody(line.total),
      })),
      total: moneyBody(note.total),
      tax: note.tax === null ? null : moneyBody(note.tax),
      platformPaid: moneyBody(note.platformPaid),
      buyerRefunded: moneyBody(note.buyerRefunded),
      delivery: moneyBody(note.delivery),
    })),
  })),
});
