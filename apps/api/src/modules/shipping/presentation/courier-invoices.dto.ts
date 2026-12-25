import { ApiProperty } from '@nestjs/swagger';

const KINDS = ['delivery', 'waiting', 'return', 'cancel', 'adjustment', 'other'];

export class ReadCourierInvoiceFileRequest {
  @ApiProperty({ description: 'The fleet code' }) fleet!: string;
  @ApiProperty({ description: 'The CSV or XLSX file, base64, at most 5 MiB' }) data!: string;
  @ApiProperty({
    required: false,
    nullable: true,
    type: Number,
    description: 'The column (from 0) whose words are asked for; default: the remembered one',
  })
  kindColumn?: number | null;
}

export class InvoiceFileColumnBody {
  @ApiProperty({ description: 'The position of the column, from 0' }) index!: number;
  @ApiProperty({ description: 'The name in the header row; may be empty' }) name!: string;
  @ApiProperty({ enum: ['empty', 'amount', 'date', 'number', 'code', 'text'] }) sample!: string;
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'An amount, or the letters before a code; null for anything else',
  })
  hint!: string | null;
}

export class InvoiceKindWordBody {
  @ApiProperty({ description: 'The word in the file, lower case; empty: a blank cell' })
  word!: string;
  @ApiProperty({ enum: KINDS }) kind!: string;
}

export class InvoiceMappingColumnsBody {
  @ApiProperty() amount!: number;
  @ApiProperty({ nullable: true, type: Number }) courierReference!: number | null;
  @ApiProperty({ nullable: true, type: Number }) orderReference!: number | null;
  @ApiProperty({ nullable: true, type: Number }) kind!: number | null;
  @ApiProperty({ nullable: true, type: Number }) date!: number | null;
  @ApiProperty({ nullable: true, type: Number }) gst!: number | null;
}

export class InvoiceMappingBody {
  @ApiProperty({ type: InvoiceMappingColumnsBody }) columns!: InvoiceMappingColumnsBody;
  @ApiProperty({ nullable: true, type: String, enum: ['ymd', 'dmy', 'mdy'] })
  dateFormat!: string | null;
  @ApiProperty({
    description:
      'With GST in the amounts, `columns.gst` is optional and says how much of them it is',
  })
  amountsIncludeGst!: boolean;
  @ApiProperty({
    required: false,
    default: false,
    description:
      'The courier charged no GST; only with `amountsIncludeGst` false and no GST column',
  })
  noGst?: boolean;
  @ApiProperty({ type: [InvoiceKindWordBody] }) kindWords!: InvoiceKindWordBody[];
}

export class InvoiceFileKindWordBody {
  @ApiProperty() word!: string;
  @ApiProperty({
    enum: KINDS,
    nullable: true,
    type: String,
    description: 'The kind it had in an earlier file of the fleet; null: never seen',
  })
  kind!: string | null;
}

export class InvoiceFileKindsBody {
  @ApiProperty() column!: number;
  @ApiProperty({ type: [InvoiceFileKindWordBody] }) words!: InvoiceFileKindWordBody[];
}

export class CourierInvoiceFileBody {
  @ApiProperty({ enum: ['csv', 'xlsx'] }) format!: string;
  @ApiProperty() rowCount!: number;
  @ApiProperty({ type: [InvoiceFileColumnBody] }) columns!: InvoiceFileColumnBody[];
  @ApiProperty({ type: InvoiceMappingBody, nullable: true }) layout!: InvoiceMappingBody | null;
  @ApiProperty({ type: InvoiceFileKindsBody, nullable: true }) kinds!: InvoiceFileKindsBody | null;
}

export class AddCourierInvoiceRequest {
  @ApiProperty({ description: 'The fleet code' }) fleet!: string;
  @ApiProperty({ maxLength: 60, description: 'The number printed on the invoice' }) number!: string;
  @ApiProperty({ description: 'The day on the invoice, YYYY-MM-DD, not in the future' })
  issuedOn!: string;
  @ApiProperty({
    description:
      "The invoice total with GST, minor units of the Market's currency as a string; '-' in front for a credit note",
  })
  totalMinor!: string;
  @ApiProperty({ description: 'The CSV or XLSX file, base64, at most 5 MiB' }) data!: string;
  @ApiProperty({ type: InvoiceMappingBody }) mapping!: InvoiceMappingBody;
}

export class InvoiceSkippedRowBody {
  @ApiProperty() rowNumber!: number;
  @ApiProperty({ enum: ['total', 'blank'] }) reason!: string;
}

export class AddedCourierInvoiceBody {
  @ApiProperty() id!: string;
  @ApiProperty() lineCount!: number;
  @ApiProperty({ description: 'Lines that need a decision' }) undecidedCount!: number;
  @ApiProperty({
    type: [InvoiceSkippedRowBody],
    description: "Rows that are not charges: the file's total row and empty rows",
  })
  skipped!: InvoiceSkippedRowBody[];
}
