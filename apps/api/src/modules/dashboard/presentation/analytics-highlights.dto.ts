import { ApiProperty } from '@nestjs/swagger';
import type { AnalyticsHighlights } from '../application/use-cases/view-admin-kpis.use-case';
import type { OwnTaxAnswer } from '../../reporting';
import type { KpiSection } from '../application/use-cases/view-admin-kpis.use-case';
import { DeliveryCostsHistoryBody, DeltaBody, MoneyBody, money } from './kpi-values.dto';

const STATUS = { enum: ['ok', 'error'] };
const RATE = { type: Number, nullable: true, description: 'Basis points; null: none to show.' };

export class SalesHighlightBody {
  @ApiProperty({
    enum: ['available', 'not-enough-data'],
    description: '`not-enough-data`: fewer than `minimum` orders; show no share.',
  })
  status!: string;
  @ApiProperty({ required: false }) orders?: number;
  @ApiProperty({ required: false }) minimum?: number;
  @ApiProperty({ required: false }) categoryId?: string;
  @ApiProperty({ required: false, type: String, nullable: true, description: 'Null: not known.' })
  name?: string | null;
  @ApiProperty({ required: false, type: MoneyBody, description: 'With GST, before refunds.' })
  salesWithTax?: MoneyBody;
  @ApiProperty({ required: false, description: 'Of the sales of every category, basis points.' })
  shareBp?: number;
  @ApiProperty({
    ...RATE,
    required: false,
    description: 'The share the same category had in the period before.',
  })
  previousShareBp?: number | null;
  @ApiProperty({ required: false, type: DeltaBody }) change?: DeltaBody;
}

export class OrdersHighlightBody {
  @ApiProperty({ description: 'Seller orders shipped in the period.' }) shipped!: number;
  @ApiProperty(RATE) onTimeRateBp!: number | null;
  @ApiProperty(RATE) previousOnTimeRateBp!: number | null;
  @ApiProperty({ type: DeltaBody }) change!: DeltaBody;
}

export class DeliveryCostsHighlightBody {
  @ApiProperty({ type: MoneyBody, description: 'Negative is a loss.' }) result!: MoneyBody;
  @ApiProperty() deliveries!: number;
  @ApiProperty({ type: MoneyBody }) previousResult!: MoneyBody;
  @ApiProperty({ description: '0: show "n/a" for the previous result.' })
  previousDeliveries!: number;
  @ApiProperty({ type: DeliveryCostsHistoryBody }) history!: DeliveryCostsHistoryBody;
}

export class SellersHighlightBody {
  @ApiProperty({ description: 'Sellers with a paid seller order in the period.' })
  sellersWithOrders!: number;
  @ApiProperty() previousSellersWithOrders!: number;
  @ApiProperty({ type: DeltaBody }) change!: DeltaBody;
}

export class CatalogueHighlightBody {
  @ApiProperty({ description: 'Live listings, now, whatever the period.' }) active!: number;
  @ApiProperty() outOfStock!: number;
  @ApiProperty(RATE) outOfStockRateBp!: number | null;
}

export class CustomersHighlightBody {
  @ApiProperty({
    enum: ['available', 'not-enough-data'],
    description: '`not-enough-data`: fewer than `minimum` viewers; show no rate.',
  })
  status!: string;
  @ApiProperty({ required: false }) minimum?: number;
  @ApiProperty({
    ...RATE,
    required: false,
    description: 'Paid ÷ viewed (customer-days), basis points; null when fewer than 5 paid.',
  })
  paidRateBp?: number | null;
  @ApiProperty({ ...RATE, required: false }) previousPaidRateBp?: number | null;
  @ApiProperty({ required: false, type: DeltaBody }) change?: DeltaBody;
}

export class MarketingHighlightBody {
  @ApiProperty({
    enum: ['available', 'not-enough-data'],
    description:
      '`not-enough-data`: fewer than `minimum` discounted orders; when there are none, fewer than ' +
      '`minimum` orders with a shop referral reward; when there are none of those either, fewer ' +
      'than `minimum` store credits given for points; show no amounts.',
  })
  status!: string;
  @ApiProperty({ required: false }) orders?: number;
  @ApiProperty({ required: false }) minimum?: number;
  @ApiProperty({ required: false, type: MoneyBody, description: 'Discount cost, with GST.' })
  amount?: MoneyBody;
  @ApiProperty({ required: false, type: MoneyBody }) previousAmount?: MoneyBody;
  @ApiProperty({ required: false, type: DeltaBody }) change?: DeltaBody;
}

export class FinanceHighlightBody {
  @ApiProperty() disputes!: number;
  @ApiProperty() paidSellerOrders!: number;
  @ApiProperty(RATE) disputeRateBp!: number | null;
  @ApiProperty(RATE) previousDisputeRateBp!: number | null;
  @ApiProperty({ type: DeltaBody }) change!: DeltaBody;
}

/** Mondapac's own tax: an amount only where Analytics > Tax shows one, else why there is none. */
export class TaxHighlightBody {
  @ApiProperty({ enum: ['registered', 'not-registered', 'unknown'] }) status!: string;
  @ApiProperty({
    enum: ['complete', 'running', 'failed'],
    nullable: true,
    description: 'No amount while not `complete`; null with an `unknown` status.',
  })
  history!: string | null;
  @ApiProperty({
    type: MoneyBody,
    nullable: true,
    description:
      'While registered; negative: a refund is due. Null when Analytics > Tax has no total.',
  })
  toPay!: MoneyBody | null;
  @ApiProperty({
    type: MoneyBody,
    nullable: true,
    description: 'The tax on what Mondapac sells, after refunds. Null: nothing of it is known.',
  })
  collected!: MoneyBody | null;
  @ApiProperty({
    type: MoneyBody,
    nullable: true,
    description: 'The tax on its costs that is claimed back. Null: nothing of it is known.',
  })
  paid!: MoneyBody | null;
  @ApiProperty({ description: 'Something is left out: every amount is so far.' })
  incomplete!: boolean;
  @ApiProperty({
    description: 'Rows that wait for the tax adviser; with 0 a tax is not on record.',
  })
  waiting!: number;
  @ApiProperty({
    isArray: true,
    enum: ['collected', 'paid'],
    description: 'The amounts such a row belongs to; another null amount has no tax on record.',
  })
  waitingSides!: string[];
  @ApiProperty({
    type: MoneyBody,
    nullable: true,
    description: 'While not registered: the income of the last 12 months, whatever the period.',
  })
  income!: MoneyBody | null;
  @ApiProperty({ type: MoneyBody, nullable: true }) limit!: MoneyBody | null;
  @ApiProperty({ enum: ['below', 'near', 'over'], nullable: true }) limitState!: string | null;
}

export class SalesHighlightSectionBody {
  @ApiProperty(STATUS) status!: string;
  @ApiProperty({ required: false, type: SalesHighlightBody }) kpis?: SalesHighlightBody;
}
export class OrdersHighlightSectionBody {
  @ApiProperty(STATUS) status!: string;
  @ApiProperty({ required: false, type: OrdersHighlightBody }) kpis?: OrdersHighlightBody;
}
export class DeliveryCostsHighlightSectionBody {
  @ApiProperty(STATUS) status!: string;
  @ApiProperty({ required: false, type: DeliveryCostsHighlightBody })
  kpis?: DeliveryCostsHighlightBody;
}
export class SellersHighlightSectionBody {
  @ApiProperty(STATUS) status!: string;
  @ApiProperty({ required: false, type: SellersHighlightBody }) kpis?: SellersHighlightBody;
}
export class CatalogueHighlightSectionBody {
  @ApiProperty(STATUS) status!: string;
  @ApiProperty({ required: false, type: CatalogueHighlightBody }) kpis?: CatalogueHighlightBody;
}
export class CustomersHighlightSectionBody {
  @ApiProperty(STATUS) status!: string;
  @ApiProperty({ required: false, type: CustomersHighlightBody }) kpis?: CustomersHighlightBody;
}
export class MarketingHighlightSectionBody {
  @ApiProperty(STATUS) status!: string;
  @ApiProperty({ required: false, type: MarketingHighlightBody }) kpis?: MarketingHighlightBody;
}
export class FinanceHighlightSectionBody {
  @ApiProperty(STATUS) status!: string;
  @ApiProperty({ required: false, type: FinanceHighlightBody }) kpis?: FinanceHighlightBody;
}
export class TaxHighlightSectionBody {
  @ApiProperty(STATUS) status!: string;
  @ApiProperty({ required: false, type: TaxHighlightBody }) kpis?: TaxHighlightBody;
}

/** One figure of each Analytics page; one the admin may not see, or did not ask for, is null. */
export class AnalyticsHighlightsBody {
  @ApiProperty({ type: SalesHighlightSectionBody, nullable: true })
  sales!: SalesHighlightSectionBody | null;
  @ApiProperty({ type: OrdersHighlightSectionBody, nullable: true })
  orders!: OrdersHighlightSectionBody | null;
  @ApiProperty({ type: DeliveryCostsHighlightSectionBody, nullable: true })
  deliveryCosts!: DeliveryCostsHighlightSectionBody | null;
  @ApiProperty({ type: SellersHighlightSectionBody, nullable: true })
  sellers!: SellersHighlightSectionBody | null;
  @ApiProperty({ type: CatalogueHighlightSectionBody, nullable: true })
  catalogue!: CatalogueHighlightSectionBody | null;
  @ApiProperty({ type: CustomersHighlightSectionBody, nullable: true })
  customers!: CustomersHighlightSectionBody | null;
  @ApiProperty({ type: MarketingHighlightSectionBody, nullable: true })
  marketing!: MarketingHighlightSectionBody | null;
  @ApiProperty({ type: FinanceHighlightSectionBody, nullable: true })
  finance!: FinanceHighlightSectionBody | null;
  @ApiProperty({ type: TaxHighlightSectionBody, nullable: true })
  tax!: TaxHighlightSectionBody | null;
}

const sectionBody = <T, B>(
  section: KpiSection<T> | null,
  kpis: (value: T) => B,
): { status: string; kpis?: B } | null => {
  if (section === null) return null;
  return section.status === 'ok'
    ? { status: 'ok', kpis: kpis(section.value) }
    : { status: 'error' };
};

function taxBody({ highlight, currency }: OwnTaxAnswer): TaxHighlightBody {
  const body: TaxHighlightBody = {
    status: highlight.status,
    history: highlight.status === 'unknown' ? null : highlight.history,
    ...{ toPay: null, collected: null, paid: null },
    incomplete: false,
    waiting: 0,
    waitingSides: [],
    income: null,
    limit: null,
    limitState: null,
  };
  if (highlight.status === 'unknown' || highlight.history !== 'complete') return body;
  if (highlight.status === 'registered') {
    const { totals, incomplete, waiting, waitingSides } = highlight.figures;
    const amount = (value: bigint | null | undefined) =>
      value === null || value === undefined ? null : money(value, currency);
    return {
      ...body,
      ...{ incomplete, waiting, waitingSides: [...waitingSides] },
      toPay: amount(totals?.toPay),
      collected: amount(totals?.collected),
      paid: amount(totals?.paid),
    };
  }
  const { income, limit, state } = highlight.income;
  return {
    ...body,
    income: money(income, currency),
    limit: limit === null ? null : money(limit, currency),
    limitState: state,
  };
}

export function analyticsHighlightsBody(
  highlights: AnalyticsHighlights | null,
): AnalyticsHighlightsBody | null {
  if (highlights === null) return null;
  return {
    sales: sectionBody(highlights.sales, ({ highlight, currency, categoryName }) =>
      highlight.status === 'not-enough-data'
        ? { ...highlight }
        : {
            status: highlight.status,
            categoryId: highlight.categoryId,
            name: categoryName,
            salesWithTax: money(highlight.salesWithTax, currency),
            shareBp: highlight.shareBp,
            previousShareBp: highlight.previousShareBp,
            change: { ...highlight.change },
          },
    ),
    orders: sectionBody(highlights.orders, ({ highlight }) => ({
      shipped: highlight.shipped,
      onTimeRateBp: highlight.rateBp,
      previousOnTimeRateBp: highlight.previousRateBp,
      change: { ...highlight.change },
    })),
    deliveryCosts: sectionBody(highlights.deliveryCosts, ({ highlight, currency }) => ({
      result: money(highlight.result, currency),
      deliveries: highlight.deliveries,
      previousResult: money(highlight.previousResult, currency),
      previousDeliveries: highlight.previousDeliveries,
      history: { ...highlight.history },
    })),
    sellers: sectionBody(highlights.sellers, ({ highlight }) => ({
      sellersWithOrders: highlight.sellers,
      previousSellersWithOrders: highlight.previousSellers,
      change: { ...highlight.change },
    })),
    catalogue: sectionBody(highlights.catalogue, (value) => ({ ...value })),
    customers: sectionBody(highlights.customers, ({ highlight }) =>
      highlight.status === 'not-enough-data'
        ? { ...highlight }
        : {
            status: highlight.status,
            paidRateBp: highlight.rateBp,
            previousPaidRateBp: highlight.previousRateBp,
            change: { ...highlight.change },
          },
    ),
    marketing: sectionBody(highlights.marketing, ({ cost, currency }) =>
      cost.status === 'not-enough-data'
        ? { ...cost }
        : {
            status: cost.status,
            orders: cost.orders,
            amount: money(cost.amount, currency),
            ...(cost.previousAmount === null
              ? {}
              : { previousAmount: money(cost.previousAmount, currency) }),
            change: { ...cost.change },
          },
    ),
    finance: sectionBody(highlights.finance, (value) => ({
      disputes: value.disputes,
      paidSellerOrders: value.paidSellerOrders,
      disputeRateBp: value.rateBp,
      previousDisputeRateBp: value.previousRateBp,
      change: { ...value.change },
    })),
    tax: sectionBody(highlights.tax, taxBody),
  };
}
