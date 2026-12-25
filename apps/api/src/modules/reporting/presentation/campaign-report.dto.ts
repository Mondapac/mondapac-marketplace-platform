import { ApiProperty } from '@nestjs/swagger';
import type { CampaignMarginAnswer } from '../application/use-cases/view-campaign-margin.use-case';
import type {
  CampaignResultsAnswer,
  NoCampaignOrders,
} from '../application/use-cases/view-campaign-results.use-case';
import type { CampaignMargin, CampaignResults } from '../domain/campaign-report';

// Body of the campaign report (marketing plan PR 4.4). Money is a decimal string of minor units in
// `currency`, with tax unless a field says otherwise. A count that is held back is null.

const NONE = ['not-started', 'preparing', 'too-many-orders'] as const satisfies NoCampaignOrders[];
const FEW = {
  nullable: true,
  type: Number,
  description: 'Null: held back; it is 1 to 4, or would tell one that is.',
} as const;

export class CampaignReportLeftOutBody {
  @ApiProperty() cancelled!: number;
  @ApiProperty({ description: 'All their goods were refunded.' }) refunded!: number;
  @ApiProperty({ description: 'Not paid, or paid and not read yet.' }) waiting!: number;
}

export class CampaignReportBySourceBody {
  @ApiProperty(FEW) links!: number | null;
  @ApiProperty(FEW) partners!: number | null;
  @ApiProperty({
    ...FEW,
    description: 'Took a discount of the campaign, from no link or code of it. Null: held back.',
  })
  discountOnly!: number | null;
}

export class CampaignReportSourceBody {
  @ApiProperty({ enum: ['link', 'partner'] }) kind!: 'link' | 'partner';
  @ApiProperty({ format: 'uuid', description: 'The link or the partner of the campaign.' })
  id!: string;
  @ApiProperty(FEW) orders!: number | null;
  @ApiProperty({ nullable: true, type: String }) sales!: string | null;
}

export class CampaignReportBuyersBody {
  @ApiProperty() newBuyers!: number;
  @ApiProperty() repeatOrders!: number;
  @ApiProperty({ description: 'Not recorded whether the order was the first.' })
  unknownOrders!: number;
}

export class CampaignReportFiguresBody {
  @ApiProperty({ description: 'Goods as paid, less refunded goods.' }) sales!: string;
  @ApiProperty({ description: 'Some goods are missing: the store of a discount is not known.' })
  salesIncomplete!: boolean;
  @ApiProperty() averageOrder!: string;
  @ApiProperty({
    nullable: true,
    type: CampaignReportBuyersBody,
    description: 'Null: 1 to 4 new buyers or repeat orders, held back.',
  })
  buyers!: CampaignReportBuyersBody | null;
  @ApiProperty({ description: "The platform's part of the campaign's discounts." })
  platformCost!: string;
  @ApiProperty({ description: "The sellers' part of them." }) sellersCost!: string;
}

export class CampaignReportResultsBody {
  @ApiProperty({
    enum: ['ready', 'not-enough-data', ...NONE],
    description: 'Only `ready` has figures; `not-enough-data` is under `minimum` orders.',
  })
  status!: 'ready' | 'not-enough-data' | NoCampaignOrders;
  @ApiProperty() minimum!: number;
  @ApiProperty({ nullable: true, type: Number, description: 'The kept orders; null: 1 to 4.' })
  orders!: number | null;
  @ApiProperty({ nullable: true, type: CampaignReportLeftOutBody })
  leftOut!: CampaignReportLeftOutBody | null;
  @ApiProperty({ nullable: true, type: CampaignReportBySourceBody })
  bySource!: CampaignReportBySourceBody | null;
  @ApiProperty({
    type: [CampaignReportSourceBody],
    description: 'The links and partner codes that brought an order; at most the campaign has.',
  })
  sources!: CampaignReportSourceBody[];
  @ApiProperty({ nullable: true, type: CampaignReportFiguresBody })
  figures!: CampaignReportFiguresBody | null;
}

export class CampaignReportMarginBody {
  @ApiProperty({
    enum: ['complete', 'withheld', 'not-enough-data', 'unavailable', ...NONE],
    description: '`unavailable`: this part alone could not be read.',
  })
  status!: CampaignMargin['status'] | 'unavailable' | NoCampaignOrders;
  @ApiProperty({
    nullable: true,
    type: String,
    enum: ['history-not-loaded', 'ledger-not-ready', 'too-few-orders'],
    description: 'Why it is withheld.',
  })
  reason!: string | null;
  @ApiProperty({ nullable: true, type: String, description: 'Before GST; below 0 on a loss.' })
  net!: string | null;
  @ApiProperty({ nullable: true, type: String }) perOrder!: string | null;
  @ApiProperty({ nullable: true, type: Number, description: 'The orders behind `net`.' })
  counted!: number | null;
  @ApiProperty({ nullable: true, type: Number, description: 'All paid orders of the campaign.' })
  orders!: number | null;
}

export class CampaignReportBody {
  @ApiProperty({ enum: ['DRAFT', 'SCHEDULED', 'RUNNING', 'ENDED'] }) state!: string;
  @ApiProperty({ description: 'False: the Market counts no links.' }) countsLinks!: boolean;
  @ApiProperty() currency!: string;
  @ApiProperty({ format: 'date-time' }) generatedAt!: string;
  @ApiProperty({ type: CampaignReportResultsBody }) results!: CampaignReportResultsBody;
  @ApiProperty({
    nullable: true,
    type: CampaignReportMarginBody,
    description: 'Null: the caller misses reporting.delivery-report.view.',
  })
  margin!: CampaignReportMarginBody | null;
}

const NO_RESULTS = { orders: null, leftOut: null, bySource: null, sources: [], figures: null };

function resultsBody(answer: CampaignResults | NoCampaignOrders): CampaignReportResultsBody {
  if (typeof answer === 'string') return { status: answer, minimum: 0, ...NO_RESULTS };
  const { figures, orders } = answer;
  const sources = answer.sources.map((one) => ({ ...one, sales: one.sales?.toString() ?? null }));
  const base = { leftOut: answer.leftOut, bySource: answer.bySource, sources };
  if (figures.status === 'not-enough-data') {
    const { status, minimum } = figures;
    return { ...base, status, minimum, orders: orders === 0 ? 0 : null, figures: null };
  }
  const { buyers, cost } = figures;
  return {
    ...base,
    status: 'ready',
    minimum: 0,
    orders,
    figures: {
      sales: figures.sales.toString(),
      salesIncomplete: figures.salesIncomplete,
      averageOrder: figures.averageOrder.toString(),
      buyers:
        buyers.status === 'available'
          ? {
              newBuyers: buyers.newBuyers,
              repeatOrders: buyers.repeatOrders,
              unknownOrders: buyers.unknownOrders,
            }
          : null,
      platformCost: cost.platform.toString(),
      sellersCost: cost.sellers.toString(),
    },
  };
}

const NO_MARGIN = { reason: null, net: null, perOrder: null, counted: null, orders: null };

function marginBody(
  answer: CampaignMargin | NoCampaignOrders | 'unavailable',
): CampaignReportMarginBody {
  if (typeof answer === 'string') return { status: answer, ...NO_MARGIN };
  if (answer.status === 'not-enough-data') return { status: answer.status, ...NO_MARGIN };
  const { status, coverage } = answer;
  const base = { ...NO_MARGIN, status, counted: coverage.counted, orders: coverage.orders };
  return answer.status === 'withheld'
    ? { ...base, reason: answer.reason }
    : { ...base, net: answer.net.toString(), perOrder: answer.perOrder.toString() };
}

/**
 * The margin counts the paid orders with the cancelled and refunded ones, which are told apart, so
 * under the minimum it would tell how many were kept.
 */
const marginOf = (
  { answer: results }: CampaignResultsAnswer,
  { answer }: CampaignMarginAnswer,
): CampaignReportMarginBody =>
  typeof results !== 'string' && results.figures.status === 'not-enough-data'
    ? { status: 'not-enough-data', ...NO_MARGIN }
    : marginBody(answer);

export const campaignReportBody = (
  results: CampaignResultsAnswer,
  margin: CampaignMarginAnswer | 'denied' | 'unavailable',
): CampaignReportBody => ({
  state: results.campaign.state,
  countsLinks: results.campaign.countsLinks,
  currency: results.currency,
  generatedAt: results.generatedAt.toString(),
  results: resultsBody(results.answer),
  margin:
    margin === 'denied'
      ? null
      : margin === 'unavailable'
        ? marginBody(margin)
        : marginOf(results, margin),
});
