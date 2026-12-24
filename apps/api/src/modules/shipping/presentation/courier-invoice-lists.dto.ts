import { ApiProperty } from '@nestjs/swagger';
import type { CourierInvoiceDetail } from '../application/use-cases/view-courier-invoice.use-case';
import type { CourierInvoice, CourierInvoiceLine } from '../domain/courier-invoice';

const MINOR = "Minor units of `currency` as a string, GST included; '-' in front when negative";
const nullable = (description: string) => ({ type: String, nullable: true, description }) as const;

export class CourierInvoiceBody {
  @ApiProperty() id!: string;
  @ApiProperty() fleet!: string;
  @ApiProperty() number!: string;
  @ApiProperty({ description: 'YYYY-MM-DD' }) issuedOn!: string;
  @ApiProperty({ enum: ['open', 'confirmed', 'voided'] }) status!: string;
  @ApiProperty() currency!: string;
  @ApiProperty({ description: `The total an admin typed. ${MINOR}` }) totalMinor!: string;
  @ApiProperty({ description: `The sum of the lines. ${MINOR}` }) fileTotalMinor!: string;
  @ApiProperty({ description: `What the platform expected. ${MINOR}` }) estimateMinor!: string;
  @ApiProperty({ description: `Total less estimate. ${MINOR}` }) differenceMinor!: string;
  @ApiProperty({ description: 'Deliveries the estimate covers' }) estimatedCount!: number;
  @ApiProperty({ description: 'Deliveries billed with no estimate: never counted as zero' })
  unknownEstimateCount!: number;
  @ApiProperty() lineCount!: number;
  @ApiProperty({ description: 'Lines that wait for a decision' }) undecidedCount!: number;
  @ApiProperty(nullable('The first day of its deliveries, YYYY-MM-DD')) periodFrom!: string | null;
  @ApiProperty(nullable('The last day of its deliveries, YYYY-MM-DD')) periodTo!: string | null;
  @ApiProperty() amountsIncludedGst!: boolean;
  @ApiProperty() version!: number;
  @ApiProperty() createdAt!: string;
  @ApiProperty() createdBy!: string;
}

export const invoiceBody = (invoice: CourierInvoice): CourierInvoiceBody => ({
  id: invoice.id,
  fleet: invoice.fleet,
  number: invoice.number,
  issuedOn: invoice.issuedOn,
  status: invoice.status,
  currency: invoice.currency,
  totalMinor: invoice.totalMinor.toString(),
  fileTotalMinor: invoice.fileTotalMinor.toString(),
  estimateMinor: invoice.estimateMinor.toString(),
  differenceMinor: (invoice.totalMinor - invoice.estimateMinor).toString(),
  estimatedCount: invoice.estimatedCount,
  unknownEstimateCount: invoice.unknownEstimateCount,
  lineCount: invoice.lineCount,
  undecidedCount: invoice.undecidedCount,
  periodFrom: invoice.periodFrom,
  periodTo: invoice.periodTo,
  amountsIncludedGst: invoice.amountsIncludedGst,
  version: invoice.version,
  createdAt: invoice.createdAt.toString(),
  createdBy: invoice.createdBy,
});

export class CourierInvoiceLineBody {
  @ApiProperty() id!: string;
  @ApiProperty({ description: 'The row of the file' }) rowNumber!: number;
  @ApiProperty(nullable("The courier's own reference")) courierReference!: string | null;
  @ApiProperty(nullable('The order reference as the file wrote it')) orderReference!: string | null;
  @ApiProperty({ enum: ['delivery', 'waiting', 'return', 'cancel', 'adjustment', 'other'] })
  kind!: string;
  @ApiProperty({ description: MINOR }) billedMinor!: string;
  @ApiProperty(nullable('The GST in it, when the file had it')) gstMinor!: string | null;
  @ApiProperty(nullable('YYYY-MM-DD')) chargedOn!: string | null;
  @ApiProperty({
    enum: ['matched', 'price-different', 'extra-charge', 'not-found', 'already-billed'],
  })
  result!: string;
  @ApiProperty(nullable('The seller order it was matched to')) sellerOrderId!: string | null;
  @ApiProperty(nullable('MP-XXXX-XXXX-1')) sellerOrderReference!: string | null;
  @ApiProperty(nullable('Null when nothing was expected or it is not known'))
  estimateMinor!: string | null;
  @ApiProperty({ enum: ['accepted', 'disputed'], nullable: true, type: String })
  decision!: string | null;
}

export const lineBody = (line: CourierInvoiceLine): CourierInvoiceLineBody => ({
  id: line.id,
  rowNumber: line.rowNumber,
  courierReference: line.courierReference,
  orderReference: line.orderReference,
  kind: line.kind,
  billedMinor: line.billedMinor.toString(),
  gstMinor: line.gstMinor?.toString() ?? null,
  chargedOn: line.chargedOn,
  result: line.result,
  sellerOrderId: line.sellerOrderId,
  sellerOrderReference: line.sellerOrderReference,
  estimateMinor: line.estimateMinor?.toString() ?? null,
  decision: line.decision,
});

const COUNTS = { type: Object, description: 'The rows of each tab, whatever the filter' };

class ListPageBody {
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty({ enum: ['pages', 'prev-next'] }) paging!: string;
  @ApiProperty({ type: Number, nullable: true }) total!: number | null;
  @ApiProperty() hasNext!: boolean;
}

export class CourierInvoiceListBody extends ListPageBody {
  @ApiProperty({ type: [CourierInvoiceBody] }) items!: CourierInvoiceBody[];
  @ApiProperty(COUNTS) counts!: Readonly<Record<string, number>>;
}

export class CourierInvoiceLineListBody extends ListPageBody {
  @ApiProperty() currency!: string;
  @ApiProperty({ type: [CourierInvoiceLineBody] }) items!: CourierInvoiceLineBody[];
  @ApiProperty(COUNTS) counts!: Readonly<Record<string, number>>;
}

export class CourierInvoiceDetailBody extends CourierInvoiceBody {
  @ApiProperty({ type: Object, description: 'The lines of each tab' })
  counts!: Readonly<Record<string, number>>;
  @ApiProperty({ description: 'Problem lines with a decision' }) decidedCount!: number;
  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      'Live deliveries of this courier in the days of the invoice that no invoice bills; null ' +
      'when the days are not known or the invoice is voided',
  })
  notOnInvoiceCount!: number | null;
}

export const detailBody = (detail: CourierInvoiceDetail): CourierInvoiceDetailBody => ({
  ...invoiceBody(detail.invoice),
  counts: detail.counts,
  decidedCount: detail.decidedCount,
  notOnInvoiceCount: detail.notOnInvoiceCount,
});
