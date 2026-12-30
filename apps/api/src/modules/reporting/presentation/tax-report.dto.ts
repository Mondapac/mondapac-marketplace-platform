import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { LIST_PAGING_MODES } from '../../../platform/list-query';
import type { SellerTaxPage } from '../application/use-cases/list-seller-tax.use-case';
import type { TaxReportAnswer } from '../application/use-cases/view-tax-report.use-case';
import { OWN_TAX_ROWS, type OwnTaxFigures, type OwnTaxReport } from '../domain/own-tax-report';
import type { DayRange } from '../domain/period';
import { SELLER_TAX_STATUSES } from '../domain/seller-tax';
import {
  SELLER_TAX_RECORDS,
  SELLER_TAX_SORTS,
  SELLER_TAX_VIEWS,
  type SellerTaxFigures,
} from '../domain/seller-tax-list';
import { TAX_PERIOD_IDS } from '../domain/tax-period';

// The bodies of `reporting/admin/tax-report`. Every amount is a decimal string of minor units of the
// body's `currency` (an integer may not fit a JSON number).

const PERIOD_IDS = [...TAX_PERIOD_IDS, 'custom'];
const HISTORY = ['complete', 'running', 'failed'];

export class TaxReportRangeBody {
  @ApiProperty({ example: '2026-10-01' }) from!: string;
  @ApiProperty({ example: '2026-12-27', description: 'Inclusive.' }) to!: string;
}

export class TaxReportPeriodBody extends TaxReportRangeBody {
  @ApiProperty({ enum: PERIOD_IDS }) id!: string;
}

export class OwnTaxRowBody {
  @ApiProperty({ enum: OWN_TAX_ROWS }) id!: string;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Without tax, after refunds; a cost is negative. Null whenever `tax` is.',
  })
  net!: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'Null: it waits for the tax adviser, or no document has a tax on record.',
  })
  tax!: string | null;
  @ApiProperty() waitsForAdviser!: boolean;
  @ApiProperty({ description: 'Documents without a tax on record: in neither amount.' })
  missing!: number;
  @ApiProperty({ description: 'Of the row in all, with those in `missing`.' }) documents!: number;
  @ApiProperty({
    description: 'Costs whose tax is not claimed back: in `net` in full, and in `tax` as 0.',
  })
  notClaimed!: number;
}

export class OwnTaxTotalsBody {
  @ApiProperty({ type: String, nullable: true, description: 'Null: nothing of it is known.' })
  collected!: string | null;
  @ApiProperty({ type: String, nullable: true, description: 'Null: nothing of it is known.' })
  paid!: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'Negative: a refund is due. Null while a side is not known, or while a refund would come out with a row still unknown or a sale without its tax.',
  })
  toPay!: string | null;
}

export class OwnTaxFiguresBody {
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The day the first counted registration started; null while not registered.',
  })
  since!: string | null;
  @ApiProperty({
    type: [TaxReportRangeBody],
    nullable: true,
    description: 'The days that count, when they are not the whole period.',
  })
  counted!: TaxReportRangeBody[] | null;
  @ApiProperty({ type: [OwnTaxRowBody] }) rows!: OwnTaxRowBody[];
  @ApiProperty({ type: OwnTaxTotalsBody, nullable: true }) totals!: OwnTaxTotalsBody | null;
  @ApiProperty({ description: 'Something is left out: the totals are "so far".' })
  incomplete!: boolean;
  @ApiProperty({ description: 'Rows that wait for the tax adviser.' }) waiting!: number;
  @ApiProperty({
    isArray: true,
    enum: ['collected', 'paid'],
    description: 'Sides with such a row.',
  })
  waitingSides!: string[];
  @ApiProperty() ordersWithUnknownFees!: number;
  @ApiProperty() feesInOtherCurrencies!: number;
  @ApiProperty({
    description:
      'Costs in another currency whose tax is not claimed back: in no amount, and `incomplete` does not count them.',
  })
  notClaimedInOtherCurrencies!: number;
  @ApiProperty({
    description:
      'Tax saved on deliveries of orders placed while Mondapac was not registered, or nobody knows it, less refunds: in no total.',
  })
  deliveryTaxWhileNotRegistered!: string;
}

export class OwnIncomeBody {
  @ApiProperty({ type: TaxReportRangeBody, description: 'The 12 months until today.' })
  days!: TaxReportRangeBody;
  @ApiProperty({ description: 'Commission and delivery, without a tax owed on it.' })
  income!: string;
  @ApiProperty() refunded!: string;
  @ApiProperty({ description: '`refunded` is off `income` already.' }) refundsTakenOff!: boolean;
  @ApiProperty({ type: String, nullable: true }) limit!: string | null;
  @ApiProperty({ enum: ['below', 'near', 'over'], nullable: true }) state!: string | null;
}

export class OwnTaxReportBody {
  @ApiProperty({
    enum: ['registered', 'not-registered', 'unknown'],
    description: 'Registered on any day of the period, else the status at its end.',
  })
  status!: string;
  @ApiProperty({
    enum: HISTORY,
    nullable: true,
    description: 'No figure while not `complete`; null with an `unknown` status.',
  })
  history!: string | null;
  @ApiProperty({
    type: OwnTaxFiguresBody,
    nullable: true,
    description:
      'While registered; else only when the period holds refunds of registered orders, or a tax charged on deliveries.',
  })
  figures!: OwnTaxFiguresBody | null;
  @ApiProperty({ type: OwnIncomeBody, nullable: true, description: 'While not registered.' })
  income!: OwnIncomeBody | null;
}

export class SellerTaxFiguresBody {
  @ApiProperty({ description: 'Tax included; what the seller was paid for the goods.' })
  sales!: string;
  @ApiProperty() taxable!: string;
  @ApiProperty() taxFree!: string;
  @ApiProperty({ description: 'Sold while the seller was not registered.' }) unregistered!: string;
  @ApiProperty({ description: 'Of documents without a saved tax.' }) unrecorded!: string;
  @ApiProperty() tax!: string;
  @ApiProperty({ description: 'Refunded goods, tax included, positive.' }) refunds!: string;
  @ApiProperty() refundedTax!: string;
  @ApiProperty({ description: 'Negative when more was refunded than sold.' }) netTax!: string;
  @ApiProperty({ description: 'Orders and refunds.' }) documents!: number;
  @ApiProperty() withoutTax!: number;
  @ApiProperty({
    enum: ['complete', 'partial', 'unknown', 'not-registered'],
    description: '`unknown`: no document has a saved tax, so the tax amounts say nothing.',
  })
  known!: string;
}

export class SellerTaxTotalsBody {
  @ApiProperty({ enum: HISTORY }) history!: string;
  @ApiProperty({ type: SellerTaxFiguresBody, nullable: true })
  totals!: SellerTaxFiguresBody | null;
}

export class TaxReportBody {
  @ApiProperty({ type: TaxReportPeriodBody }) period!: TaxReportPeriodBody;
  @ApiProperty({ description: 'ISO 4217 code of every amount.' }) currency!: string;
  @ApiProperty({ example: '2026-12-27', description: "The Market's day of the figures." })
  today!: string;
  @ApiProperty() generatedAt!: string;
  @ApiProperty({ type: OwnTaxReportBody, description: 'What Mondapac owes.' })
  own!: OwnTaxReportBody;
  @ApiProperty({
    type: SellerTaxTotalsBody,
    description: 'What the sellers owe, each for itself. Never to be added to `own`.',
  })
  sellers!: SellerTaxTotalsBody;
}

export class SellerTaxSelectionRequest {
  @ApiPropertyOptional({ enum: PERIOD_IDS, description: 'Absent: as in the Tax settings.' })
  period?: string;
  @ApiPropertyOptional({ description: 'First day of a custom range (YYYY-MM-DD).' }) from?: string;
  @ApiPropertyOptional({ description: 'Last day, inclusive; at most 13 months.' }) to?: string;
  @ApiPropertyOptional({ enum: SELLER_TAX_VIEWS }) view?: string;
  @ApiPropertyOptional({ maxLength: 100, description: "A part of the store's name." }) q?: string;
  @ApiPropertyOptional({ enum: SELLER_TAX_RECORDS }) taxRecord?: string;
  @ApiPropertyOptional({ enum: SELLER_TAX_SORTS }) sort?: string;
  @ApiPropertyOptional({ enum: ['asc', 'desc'] }) direction?: string;
}

export class SellerTaxListRequest extends SellerTaxSelectionRequest {
  @ApiPropertyOptional({ minimum: 1 }) page?: number;
  @ApiPropertyOptional({ minimum: 1, maximum: 100 }) pageSize?: number;
  @ApiPropertyOptional({ enum: LIST_PAGING_MODES }) paging?: string;
}

export class SellerTaxExportRequest extends SellerTaxSelectionRequest {
  @ApiPropertyOptional({ enum: ['csv', 'xlsx'] }) format?: string;
  @ApiPropertyOptional({
    type: [String],
    maxItems: 200,
    description: 'The rows ticked one by one; absent: every one of the filter.',
  })
  ids?: string[];
}

export class SellerTaxRowBody extends SellerTaxFiguresBody {
  @ApiProperty({ description: '`<seller>:<status>`' }) id!: string;
  @ApiProperty() sellerId!: string;
  @ApiProperty({ type: String, nullable: true, description: 'Null: not known.' })
  name!: string | null;
  @ApiProperty({
    enum: SELLER_TAX_STATUSES,
    description: 'As frozen on the orders; a seller whose status changed has two rows.',
  })
  status!: string;
}

export class SellerTaxListBody {
  @ApiProperty({ type: [SellerTaxRowBody] }) items!: SellerTaxRowBody[];
  @ApiProperty({ type: Number, nullable: true }) total!: number | null;
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty({ enum: LIST_PAGING_MODES }) paging!: string;
  @ApiProperty() hasNext!: boolean;
  @ApiProperty({ type: TaxReportPeriodBody }) period!: TaxReportPeriodBody;
  @ApiProperty() currency!: string;
  @ApiProperty({ enum: HISTORY, description: 'No rows while not `complete`.' }) history!: string;
}

const periodBody = ({ id, range }: TaxReportAnswer['period']): TaxReportPeriodBody => ({
  id,
  from: range.from,
  to: range.to,
});

const ownFiguresBody = (
  figures: OwnTaxFigures,
  since: string | null,
  counted: readonly DayRange[] | null,
): OwnTaxFiguresBody => {
  const { rows, totals, waitingSides, deliveryTaxWhileNotRegistered, ...counts } = figures;
  return {
    ...counts,
    waitingSides: [...waitingSides],
    since,
    counted: counted?.map((range) => ({ ...range })) ?? null,
    rows: rows.map((row) => ({
      ...row,
      net: row.net?.toString() ?? null,
      tax: row.tax?.toString() ?? null,
    })),
    totals:
      totals === null
        ? null
        : {
            collected: totals.collected?.toString() ?? null,
            paid: totals.paid?.toString() ?? null,
            toPay: totals.toPay?.toString() ?? null,
          },
    deliveryTaxWhileNotRegistered: deliveryTaxWhileNotRegistered.toString(),
  };
};

function ownBody(own: OwnTaxReport): OwnTaxReportBody {
  const none = { history: null, figures: null, income: null };
  if (own.status === 'unknown') return { ...none, status: own.status };
  const { status, history } = own;
  if (history !== 'complete') return { ...none, status, history };
  if (status === 'registered') {
    const { figures, since, counted } = own;
    return { status, history, income: null, figures: ownFiguresBody(figures, since, counted) };
  }
  const { income, days, figures } = own;
  return {
    status,
    history,
    figures: figures === null ? null : ownFiguresBody(figures, null, null),
    income: {
      days: { ...days },
      income: income.income.toString(),
      refunded: income.refunded.toString(),
      refundsTakenOff: income.refundsTakenOff,
      limit: income.limit?.toString() ?? null,
      state: income.state,
    },
  };
}

const figuresBody = (figures: SellerTaxFigures): SellerTaxFiguresBody => ({
  sales: figures.sales.toString(),
  taxable: figures.taxable.toString(),
  taxFree: figures.taxFree.toString(),
  unregistered: figures.unregistered.toString(),
  unrecorded: figures.unrecorded.toString(),
  tax: figures.tax.toString(),
  refunds: figures.refunds.toString(),
  refundedTax: figures.refundedTax.toString(),
  netTax: figures.netTax.toString(),
  documents: figures.documents,
  withoutTax: figures.withoutTax,
  known: figures.known,
});

export const taxReportBody = (answer: TaxReportAnswer): TaxReportBody => ({
  period: periodBody(answer.period),
  currency: answer.currency,
  today: answer.today,
  generatedAt: answer.generatedAt.toString(),
  own: ownBody(answer.own),
  sellers: {
    history: answer.sellers.history,
    totals: answer.sellers.history === 'complete' ? figuresBody(answer.sellers.totals) : null,
  },
});

export const sellerTaxListBody = (answer: SellerTaxPage): SellerTaxListBody => ({
  ...answer.page,
  items: answer.page.items.map((row) => ({
    id: row.id,
    sellerId: row.sellerId,
    name: row.name,
    status: row.status,
    ...figuresBody(row),
  })),
  period: periodBody(answer.period),
  currency: answer.currency,
  history: answer.history,
});
