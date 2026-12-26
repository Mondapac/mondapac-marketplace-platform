import { ApiProperty } from '@nestjs/swagger';
import { IN_PROGRESS_STAGES } from '../../ordering';
import type { TodayFigure, TodayWindow } from '../../reporting';
import type { AdminNowAnswer } from '../application/use-cases/view-admin-now.use-case';
import { DeltaBody, money, MoneyBody } from './kpi-values.dto';

// `GET dashboard/admin/now` (dashboard v3, PR 2). A part without its key is null; one that failed is
// `{ status: 'error' }` with nothing else, never zeros.

const STATUS = { enum: ['ok', 'error'] };

const NA_REASON = {
  type: String,
  enum: ['too-few-orders', 'small-base'],
  nullable: true,
  description:
    'Why `change` is `na`: under 5 paid seller orders on a side, or a last week too small to compare ' +
    'with. Null with a percentage.',
};

export class TodayWindowBody {
  @ApiProperty({ description: "The Market's IANA zone: show `until` on this clock." })
  timezone!: string;
  @ApiProperty({ description: "The Market's day, YYYY-MM-DD." }) day!: string;
  @ApiProperty({ description: 'When it was read: what "so far" means.' }) until!: string;
  @ApiProperty({ description: 'The same weekday last week, YYYY-MM-DD.' }) comparedDay!: string;
  @ApiProperty({ description: 'The same local time on that day, excluded.' })
  comparedUntil!: string;
}

export class TodayMoneyBody {
  @ApiProperty({ type: MoneyBody }) value!: MoneyBody;
  @ApiProperty({ type: MoneyBody }) previous!: MoneyBody;
  @ApiProperty({ type: DeltaBody }) change!: DeltaBody;
  @ApiProperty(NA_REASON) naReason!: TodayFigure<number>['naReason'];
}

export class TodayCountBody {
  @ApiProperty() value!: number;
  @ApiProperty() previous!: number;
  @ApiProperty({ type: DeltaBody }) change!: DeltaBody;
  @ApiProperty(NA_REASON) naReason!: TodayFigure<number>['naReason'];
}

export class TodaySalesBody {
  @ApiProperty(STATUS) status!: string;
  @ApiProperty({ required: false, type: TodayWindowBody }) window?: TodayWindowBody;
  @ApiProperty({
    required: false,
    type: TodayMoneyBody,
    description: 'Goods of the seller orders paid, with GST, before refunds.',
  })
  sales?: TodayMoneyBody;
}

export class TodayOrdersBody {
  @ApiProperty(STATUS) status!: string;
  @ApiProperty({ required: false, type: TodayWindowBody }) window?: TodayWindowBody;
  @ApiProperty({ required: false, type: TodayCountBody, description: 'Seller orders paid.' })
  orders?: TodayCountBody;
  @ApiProperty({
    required: false,
    type: TodayCountBody,
    description: "Orders known to be their buyer's first; an unknown one is not counted.",
  })
  firstTimeBuyers?: TodayCountBody;
}

export class StageOrdersBody {
  @ApiProperty({
    enum: IN_PROGRESS_STAGES,
    description: 'The `tab` of the Orders list it opens.',
  })
  stage!: string;
  @ApiProperty({ description: 'Orders, not seller orders.' }) orders!: number;
}

export class OrdersInProgressBody {
  @ApiProperty(STATUS) status!: string;
  @ApiProperty({ required: false }) countedAt?: string;
  @ApiProperty({
    required: false,
    type: [StageOrdersBody],
    description:
      'Every stage, in order. An order can be at several (a ready pickup is at `ready` and ' +
      '`pickup-waiting`), so they do not add up to a total.',
  })
  stages?: StageOrdersBody[];
}

export class AdminNowBody {
  @ApiProperty() generatedAt!: string;
  @ApiProperty({ type: TodaySalesBody, nullable: true }) todaySales!: TodaySalesBody | null;
  @ApiProperty({ type: TodayOrdersBody, nullable: true }) todayOrders!: TodayOrdersBody | null;
  @ApiProperty({ type: OrdersInProgressBody, nullable: true })
  ordersInProgress!: OrdersInProgressBody | null;
}

const windowBody = (window: TodayWindow): TodayWindowBody => ({
  timezone: window.timezone,
  day: window.today.day,
  until: window.until.toString(),
  comparedDay: window.lastWeek.day,
  comparedUntil: window.lastWeek.before.toString(),
});

const countBody = ({ value, previous, change, naReason }: TodayFigure<number>): TodayCountBody => ({
  value,
  previous,
  change: { ...change },
  naReason,
});

/** The body of one part: null without its key, only the status when it failed. */
function partBody<T, Body extends object>(
  section: { readonly status: 'ok'; readonly value: T } | { readonly status: 'error' } | null,
  body: (value: T) => Body,
): (Body & { status: string }) | { status: string } | null {
  if (section === null) return null;
  return section.status === 'ok'
    ? { status: 'ok', ...body(section.value) }
    : { status: section.status };
}

export function adminNowBody(answer: AdminNowAnswer): AdminNowBody {
  return {
    generatedAt: answer.generatedAt.toString(),
    todaySales: partBody(answer.todaySales, ({ window, currency, sales }) => ({
      window: windowBody(window),
      sales: {
        value: money(sales.value, currency),
        previous: money(sales.previous, currency),
        change: { ...sales.change },
        naReason: sales.naReason,
      },
    })),
    todayOrders: partBody(answer.todayOrders, ({ window, orders, firstTimeBuyers }) => ({
      window: windowBody(window),
      orders: countBody(orders),
      firstTimeBuyers: countBody(firstTimeBuyers),
    })),
    ordersInProgress: partBody(answer.ordersInProgress, ({ countedAt, stages }) => ({
      countedAt: countedAt.toString(),
      stages: IN_PROGRESS_STAGES.map((stage) => ({ stage, orders: stages[stage] })),
    })),
  };
}
