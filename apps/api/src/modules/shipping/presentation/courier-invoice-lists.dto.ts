import { ApiProperty } from '@nestjs/swagger';
import type { CourierInvoiceDetail } from '../application/use-cases/view-courier-invoice.use-case';
import {
  gstRangeOf,
  type CourierInvoice,
  type CourierInvoiceLine,
} from '../domain/courier-invoice';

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
  @ApiProperty(nullable('When it was confirmed; kept by a later void')) confirmedAt!: string | null;
  @ApiProperty(nullable('The admin who confirmed it')) confirmedBy!: string | null;
  @ApiProperty(nullable('When it was voided')) voidedAt!: string | null;
  @ApiProperty(nullable('The admin who voided it')) voidedBy!: string | null;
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
  confirmedAt: invoice.confirmedAt?.toString() ?? null,
  confirmedBy: invoice.confirmedBy,
  voidedAt: invoice.voidedAt?.toString() ?? null,
  voidedBy: invoice.voidedBy,
});

export class CourierInvoiceLineBody {
  @ApiProperty() id!: string;
  @ApiProperty({ description: 'The row of the file' }) rowNumber!: number;
  @ApiProperty(nullable("The courier's own reference")) courierReference!: string | null;
  @ApiProperty(nullable('The order reference as the file wrote it')) orderReference!: string | null;
  @ApiProperty({ enum: ['delivery', 'waiting', 'return', 'cancel', 'adjustment', 'other'] })
  kind!: string;
  @ApiProperty({ description: MINOR }) billedMinor!: string;
  @ApiProperty(nullable('The GST in it; null when the file did not state it, never worked out'))
  gstMinor!: string | null;
  @ApiProperty(nullable('YYYY-MM-DD')) chargedOn!: string | null;
  @ApiProperty({
    enum: ['matched', 'price-different', 'extra-charge', 'not-found', 'already-billed'],
  })
  result!: string;
  @ApiProperty(nullable('The seller order it was matched to')) sellerOrderId!: string | null;
  @ApiProperty(nullable('MP-XXXX-XXXX-1')) sellerOrderReference!: string | null;
  @ApiProperty(nullable('Null when nothing was expected or it is not known'))
  estimateMinor!: string | null;
  @ApiProperty({ enum: ['accepted', 'disputed', 'closed'], nullable: true, type: String })
  decision!: string | null;
  @ApiProperty(nullable('When it was decided')) decidedAt!: string | null;
  @ApiProperty(nullable('The admin who decided it')) decidedBy!: string | null;
  @ApiProperty(nullable('The kind the file gave, once an admin named another one'))
  fileKind!: string | null;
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
  decidedAt: line.decidedAt?.toString() ?? null,
  decidedBy: line.decidedBy,
  fileKind: line.fileKind,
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
  @ApiProperty({ description: "The Market's currency" }) currency!: string;
  @ApiProperty({ type: [String], description: 'The fleets an invoice can be added for' })
  fleets!: readonly string[];
  @ApiProperty({ type: [CourierInvoiceBody] }) items!: CourierInvoiceBody[];
  @ApiProperty(COUNTS) counts!: Readonly<Record<string, number>>;
}

export class CourierInvoiceLineListBody extends ListPageBody {
  @ApiProperty() currency!: string;
  @ApiProperty({ type: [CourierInvoiceLineBody] }) items!: CourierInvoiceLineBody[];
  @ApiProperty(COUNTS) counts!: Readonly<Record<string, number>>;
}

export class CourierInvoiceEnteredGstBody {
  @ApiProperty({ description: 'Minor units of `currency` as a string' }) minor!: string;
  @ApiProperty() at!: string;
  @ApiProperty({ description: 'The admin who entered it' }) by!: string;
  @ApiProperty({ description: 'What the admin wrote' }) reason!: string;
}

export class CourierInvoiceGstBody {
  @ApiProperty({ description: 'The courier charged no GST, as an admin said when adding it' })
  none!: boolean;
  @ApiProperty({ description: 'The sum of the lines that state it, minor units as a string' })
  knownMinor!: string;
  @ApiProperty({ description: 'Lines whose GST the file did not state: never counted as zero' })
  unknownCount!: number;
  @ApiProperty({ description: 'An entered GST is knownMinor, or above this' }) fromMinor!: string;
  @ApiProperty({ description: 'An entered GST is knownMinor, or below this' }) toMinor!: string;
  @ApiProperty({
    type: CourierInvoiceEnteredGstBody,
    nullable: true,
    description: 'The GST of the whole invoice, entered from the paper',
  })
  entered!: CourierInvoiceEnteredGstBody | null;
}

export class CourierInvoiceDetailBody extends CourierInvoiceBody {
  @ApiProperty({ type: CourierInvoiceGstBody }) gst!: CourierInvoiceGstBody;
  @ApiProperty({ type: Object, description: 'The lines of each tab' })
  counts!: Readonly<Record<string, number>>;
  @ApiProperty({ description: 'Problem lines with a decision' }) decidedCount!: number;
  @ApiProperty({ description: 'Disputed lines nobody settled yet' }) disputedCount!: number;
  @ApiProperty(nullable('What the admin wrote when voiding it')) voidReason!: string | null;
  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      'Live deliveries of this courier in the days of the invoice that no invoice bills; null ' +
      'when the days are not known or the invoice is voided',
  })
  notOnInvoiceCount!: number | null;
}

const gstBody = ({ invoice, lineGst }: CourierInvoiceDetail): CourierInvoiceGstBody => ({
  none: invoice.noGst,
  knownMinor: lineGst.knownMinor.toString(),
  unknownCount: lineGst.unknownCount,
  fromMinor: gstRangeOf(lineGst).fromMinor.toString(),
  toMinor: gstRangeOf(lineGst).toMinor.toString(),
  entered:
    invoice.enteredGst === null
      ? null
      : {
          minor: invoice.enteredGst.minor.toString(),
          at: invoice.enteredGst.at.toString(),
          by: invoice.enteredGst.by,
          reason: invoice.enteredGst.reason,
        },
});

export const detailBody = (detail: CourierInvoiceDetail): CourierInvoiceDetailBody => ({
  ...invoiceBody(detail.invoice),
  gst: gstBody(detail),
  counts: detail.counts,
  decidedCount: detail.decidedCount,
  disputedCount: detail.disputedCount,
  voidReason: detail.invoice.voidReason,
  notOnInvoiceCount: detail.notOnInvoiceCount,
});
