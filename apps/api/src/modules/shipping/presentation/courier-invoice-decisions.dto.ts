import { ApiProperty } from '@nestjs/swagger';
import { INVOICE_LINE_ACTIONS, REASSIGNABLE_KINDS } from '../domain/courier-invoice-decision';

export class InvoiceLineSelectorBody {
  @ApiProperty({ description: 'The tab of the check page; required' }) view!: string;
  @ApiProperty({ required: false }) q?: string;
  @ApiProperty({ required: false }) kind?: string;
  @ApiProperty({ required: false }) decision?: string;
}

export class DecideCourierInvoiceLinesRequest {
  @ApiProperty({ enum: INVOICE_LINE_ACTIONS }) action!: string;
  @ApiProperty({ enum: REASSIGNABLE_KINDS, required: false, description: 'With set-kind only' })
  kind?: string;
  @ApiProperty({ type: [String], required: false, description: 'At most 200 lines, or `filter`' })
  ids?: string[];
  @ApiProperty({
    type: InvoiceLineSelectorBody,
    required: false,
    description: 'Every line of the tab, search and filters of the list, instead of `ids`',
  })
  filter?: InvoiceLineSelectorBody;
}

export class ConfirmCourierInvoiceRequest {
  @ApiProperty({ description: 'The version the admin saw' }) version!: number;
}

export class VoidCourierInvoiceRequest {
  @ApiProperty({ description: 'The version the admin saw' }) version!: number;
  @ApiProperty({ maxLength: 500 }) reason!: string;
}

export class EnterCourierInvoiceGstRequest {
  @ApiProperty({ description: 'The version the admin saw' }) version!: number;
  @ApiProperty({
    description:
      "The GST printed on the invoice, minor units of its currency as a string; '-' in front for a credit note; zero, or less than the total",
  })
  gstMinor!: string;
  @ApiProperty({ maxLength: 500 }) reason!: string;
}

export class CourierInvoiceStateBody {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: ['open', 'confirmed', 'voided'] }) status!: string;
  @ApiProperty({ description: 'Lines that wait for a decision' }) undecidedCount!: number;
  @ApiProperty() version!: number;
}

export class SkippedInvoiceLinesBody {
  @ApiProperty({
    description:
      'matched, already-decided, not-decided, not-acceptable, not-already-billed or charge-taken',
  })
  code!: string;
  @ApiProperty() count!: number;
}

export class DecidedCourierInvoiceLinesBody extends CourierInvoiceStateBody {
  @ApiProperty() changedCount!: number;
  @ApiProperty({
    type: [SkippedInvoiceLinesBody],
    description: 'Lines the action does not fit, by reason; they stay as they were',
  })
  skipped!: SkippedInvoiceLinesBody[];
}
