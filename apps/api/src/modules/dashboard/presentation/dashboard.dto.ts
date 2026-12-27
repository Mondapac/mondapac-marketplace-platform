import { ApiProperty } from '@nestjs/swagger';
import type { Temporal } from '@mondapac/shared-kernel';
import { AnalyticsHighlightsBody, analyticsHighlightsBody } from './analytics-highlights.dto';
import { DeliveryCostsHistoryBody, DeltaBody, MoneyBody, money } from './kpi-values.dto';
import {
  CommissionSectionBody,
  NetRevenueSectionBody,
  commissionSection,
  netRevenueSection,
} from './net-revenue.dto';
import type { WorkQueueAnswer } from '../application/use-cases/view-admin-work-queue.use-case';
import type { AdminKpisAnswer } from '../application/use-cases/view-admin-kpis.use-case';
import { SELLER_SIGN_UP_STAGES } from '../../reporting';
import type {
  FinanceAnswer,
  FinanceKpis,
  FunnelStep,
  RewardsGiven,
  SameDayShare,
} from '../../reporting';

export class WorkQueueItemBody {
  @ApiProperty({ description: '`<module>.<queue>`; the panel maps it to its label and link.' })
  key!: string;
  @ApiProperty({ enum: ['critical', 'today', 'review'] }) level!: string;
  @ApiProperty({
    enum: ['ok', 'error'],
    description:
      '`error`: the queue failed or took longer than 1.5 s; show "Couldn\'t load", never 0.',
  })
  status!: string;
  @ApiProperty({ required: false, description: 'Only when status is ok.' }) count?: number;
  @ApiProperty({ required: false, description: 'Part of count. Only when status is ok.' })
  overdue?: number;
  @ApiProperty({
    required: false,
    nullable: true,
    type: String,
    format: 'date-time',
    description: 'When the item that has waited longest came in; null when unknown or empty.',
  })
  oldestAt?: string | null;
  @ApiProperty({
    required: false,
    description:
      'Minutes after which an item of this queue is overdue. Only when status is ok; the panel shows "Overdue by" the time past it.',
  })
  limitMinutes?: number;
  @ApiProperty({
    required: false,
    format: 'date-time',
    description: 'When this count was made (a count may be up to 60 s old; live queues never are).',
  })
  countedAt?: string;
}

export class WorkQueueBody {
  @ApiProperty({ enum: ['admin', 'seller'] }) panel!: string;
  @ApiProperty({ format: 'date-time' }) generatedAt!: string;
  @ApiProperty({
    type: [WorkQueueItemBody],
    description:
      'Critical first, then today, then review; within a level in a fixed order. A queue the ' +
      'viewer holds no key for is absent.',
  })
  queues!: WorkQueueItemBody[];
}

export function workQueueBody(answer: WorkQueueAnswer): WorkQueueBody {
  return {
    panel: answer.panel,
    generatedAt: answer.generatedAt.toString(),
    queues: answer.queues.map((item) =>
      item.status === 'ok'
        ? {
            key: item.key,
            level: item.level,
            status: item.status,
            count: item.count,
            overdue: item.overdue,
            oldestAt: item.oldestAt === null ? null : item.oldestAt.toString(),
            limitMinutes: item.limitMinutes,
            countedAt: item.countedAt.toString(),
          }
        : { key: item.key, level: item.level, status: item.status },
    ),
  };
}

// The admin KPIs (dashboards upgrade, phase 5). Money is minor units as a string with its
// currency; rates are basis points (1250 is 12.5%); a rate or average with nothing to divide is null.

export class KpiRangeBody {
  @ApiProperty({ description: 'First Market day, YYYY-MM-DD.' }) from!: string;
  @ApiProperty({ description: 'Last Market day (inclusive), YYYY-MM-DD.' }) to!: string;
}

export class KpiPeriodBody {
  @ApiProperty({ enum: ['today', '7d', '30d', 'month', 'custom'] }) id!: string;
  @ApiProperty({ type: KpiRangeBody }) current!: KpiRangeBody;
  @ApiProperty({ type: KpiRangeBody }) previous!: KpiRangeBody;
}

export class OperationsKpiValuesBody {
  @ApiProperty() ordersPaid!: number;
  @ApiProperty() ordersCancelled!: number;
  @ApiProperty({ nullable: true, type: Number }) cancelRateBp!: number | null;
  @ApiProperty() ordersShipped!: number;
  @ApiProperty({ nullable: true, type: Number }) onTimeRateBp!: number | null;
  @ApiProperty({ description: 'Seller orders delivered in the period.' })
  ordersDelivered!: number;
  @ApiProperty() refunds!: number;
}

export class OperationsPointBody {
  @ApiProperty() day!: string;
  @ApiProperty() ordersPaid!: number;
  @ApiProperty() ordersCancelled!: number;
  @ApiProperty() refunds!: number;
}

export class OperationsKpiBody {
  @ApiProperty({
    nullable: true,
    type: Number,
    description:
      'Sellers with at least one paid order in the period. Null when this one count could not be read.',
  })
  sellersWithOrders!: number | null;
  @ApiProperty({ type: OperationsKpiValuesBody }) current!: OperationsKpiValuesBody;
  @ApiProperty({ type: OperationsKpiValuesBody }) previous!: OperationsKpiValuesBody;
  @ApiProperty({
    description:
      "Per number: change against the previous period. Whether up is good is the panel's call.",
  })
  deltas!: Record<string, DeltaBody>;
  @ApiProperty({ type: [OperationsPointBody] }) series!: OperationsPointBody[];
  @ApiProperty({ type: [OperationsPointBody], description: 'The previous period, day by day.' })
  previousSeries!: OperationsPointBody[];
}

export class FinanceKpiValuesBody {
  @ApiProperty({ type: MoneyBody }) gmvWithTax!: MoneyBody;
  @ApiProperty({ type: MoneyBody }) gmvWithoutTax!: MoneyBody;
  @ApiProperty({ type: MoneyBody, description: 'Goods refunded on their refund day.' })
  refundedWithTax!: MoneyBody;
  @ApiProperty({ nullable: true, type: Number }) refundRateBp!: number | null;
  @ApiProperty({ type: MoneyBody }) netSalesWithTax!: MoneyBody;
  @ApiProperty({ nullable: true, type: MoneyBody }) averageOrderWithTax!: MoneyBody | null;
}

export class FinancePointBody {
  @ApiProperty() day!: string;
  @ApiProperty() gmvWithTax!: string;
  @ApiProperty() gmvWithoutTax!: string;
  @ApiProperty() refundedWithTax!: string;
}

export class FinanceKpiBody {
  @ApiProperty() currency!: string;
  @ApiProperty({ type: FinanceKpiValuesBody }) current!: FinanceKpiValuesBody;
  @ApiProperty({ type: FinanceKpiValuesBody }) previous!: FinanceKpiValuesBody;
  @ApiProperty({ description: 'Per number: change against the previous period.' })
  deltas!: Record<string, DeltaBody>;
  @ApiProperty({ type: [FinancePointBody], description: 'Minor units as strings.' })
  series!: FinancePointBody[];
  @ApiProperty({ type: [FinancePointBody] }) previousSeries!: FinancePointBody[];
}

export class OperationsSectionBody {
  @ApiProperty({ enum: ['ok', 'error'] }) status!: string;
  @ApiProperty({ required: false, format: 'date-time', nullable: true, type: String })
  refreshedAt?: string | null;
  @ApiProperty({ required: false, type: OperationsKpiBody }) kpis?: OperationsKpiBody;
}

export class FinanceSectionBody {
  @ApiProperty({ enum: ['ok', 'error'] }) status!: string;
  @ApiProperty({ required: false, format: 'date-time', nullable: true, type: String })
  refreshedAt?: string | null;
  @ApiProperty({ required: false, type: FinanceKpiBody }) kpis?: FinanceKpiBody;
}

export class SameDayShareBody {
  @ApiProperty({
    enum: ['available', 'not-enough-data', 'not-available'],
    description:
      'Seller orders paid on a Market day of the period whose buyer chose the same-day delivery ' +
      'method, of all seller orders paid in it (cancelled and refunded included). ' +
      '`not-enough-data`: fewer than `minimum` paid, show "Not enough data", never a percentage. ' +
      '`not-available` (`method-unknown`): some paid seller orders have no delivery method ' +
      'recorded yet; never show 0.',
  })
  status!: string;
  @ApiProperty({
    required: false,
    enum: ['method-unknown'],
    description: 'Only when not-available.',
  })
  reason?: string;
  @ApiProperty({ required: false, type: Number, description: 'Only when available.' })
  sameDay?: number;
  @ApiProperty({
    required: false,
    type: Number,
    description: 'Seller orders paid in the period. When available or not-enough-data.',
  })
  paid?: number;
  @ApiProperty({
    required: false,
    type: Number,
    description: 'sameDay ÷ paid in basis points. Only when available.',
  })
  rateBp?: number;
  @ApiProperty({
    required: false,
    type: Number,
    description: 'The smallest paid count that gets a share (5). Only when not-enough-data.',
  })
  minimum?: number;
  @ApiProperty({
    required: false,
    type: Number,
    description: 'Paid seller orders with no delivery method yet. Only when not-available.',
  })
  unknownMethod?: number;
}

export class OrdersByStatusKpiBody {
  @ApiProperty({ description: 'Seller orders paid on a Market day of the period.' }) paid!: number;
  @ApiProperty({ description: 'Not shipped yet (not cancelled, no refund).' }) toShip!: number;
  @ApiProperty({ description: 'Shipped, not delivered (not cancelled, no refund).' })
  shipped!: number;
  @ApiProperty({ description: 'Delivered (not cancelled, no refund).' }) delivered!: number;
  @ApiProperty({ description: 'Cancelled after payment.' }) cancelled!: number;
  @ApiProperty({ description: 'Not cancelled, with at least one succeeded refund.' })
  refunded!: number;
  @ApiProperty({ nullable: true, type: Number }) cancelledRateBp!: number | null;
  @ApiProperty({ nullable: true, type: Number }) refundedRateBp!: number | null;
  @ApiProperty({ type: SameDayShareBody }) sameDayShare!: SameDayShareBody;
}

export class OrdersByStatusSectionBody {
  @ApiProperty({ enum: ['ok', 'error'] }) status!: string;
  @ApiProperty({ required: false, type: OrdersByStatusKpiBody }) kpis?: OrdersByStatusKpiBody;
}

export class StateShareBody {
  @ApiProperty({ description: 'Region code of the delivery address (pickup: the store).' })
  state!: string;
  @ApiProperty() orders!: number;
  @ApiProperty({ description: 'orders ÷ paid in basis points.' }) shareBp!: number;
}

export class OtherShareBody {
  @ApiProperty() orders!: number;
  @ApiProperty() shareBp!: number;
}

export class OrdersByStateKpiBody {
  @ApiProperty({
    enum: ['available', 'not-enough-data'],
    description: '`not-enough-data`: fewer than `minimum` paid, show no shares.',
  })
  status!: string;
  @ApiProperty({ description: 'Seller orders paid on a Market day of the period.' }) paid!: number;
  @ApiProperty({ required: false, type: Number, description: 'Only when not-enough-data.' })
  minimum?: number;
  @ApiProperty({
    required: false,
    type: [StateShareBody],
    description: 'Only when available: biggest first, at most eight.',
  })
  states?: StateShareBody[];
  @ApiProperty({
    required: false,
    type: OtherShareBody,
    nullable: true,
    description: 'Paid orders of the states beyond the listed ones.',
  })
  other?: OtherShareBody | null;
  @ApiProperty({
    required: false,
    type: OtherShareBody,
    nullable: true,
    description: 'Paid orders with no state recorded yet; never fold them into a state.',
  })
  unknown?: OtherShareBody | null;
}

export class OrdersByStateSectionBody {
  @ApiProperty({ enum: ['ok', 'error'] }) status!: string;
  @ApiProperty({ required: false, type: OrdersByStateKpiBody }) kpis?: OrdersByStateKpiBody;
}

export class MarketTargetForecastBody {
  @ApiProperty({
    enum: ['estimate', 'not-enough-data'],
    description:
      '`estimate`: GMV to date ÷ time elapsed × length of the month; label it an estimate. ' +
      '`not-enough-data`: fewer than `minimumDays` whole days of the month behind today.',
  })
  status!: string;
  @ApiProperty({ required: false, type: String, description: 'Only with `estimate`.' })
  amount?: string;
  @ApiProperty({ required: false, type: Number }) daysElapsed?: number;
  @ApiProperty({ required: false, type: Number }) minimumDays?: number;
}

export class MarketTargetKpiBody {
  @ApiProperty({ example: '2026-11', description: "The calendar month of the Market's zone." })
  month!: string;
  @ApiProperty({ example: '2026-10' }) lastMonth!: string;
  @ApiProperty() timezone!: string;
  @ApiProperty({ description: 'ISO 4217; every amount is in it.' }) currency!: string;
  @ApiProperty() daysInMonth!: number;
  @ApiProperty() dayOfMonth!: number;
  @ApiProperty({ description: 'Days still to sell in, today included.' }) daysLeft!: number;
  @ApiProperty({ description: 'GMV with GST of the 1st through now (the KPI GMV), minor units.' })
  monthToDate!: string;
  @ApiProperty({ description: 'GMV with GST of the whole month before.' }) lastMonthTotal!: string;
  @ApiProperty({ type: MarketTargetForecastBody }) forecast!: MarketTargetForecastBody;
  @ApiProperty({ nullable: true, type: String, description: 'Null while no target is set.' })
  target!: string | null;
  @ApiProperty({ nullable: true, type: Number, description: 'GMV to date ÷ target, bp.' })
  progressBp!: number | null;
  @ApiProperty({ nullable: true, type: Number, description: 'Forecast ÷ target, bp.' })
  paceBp!: number | null;
  @ApiProperty({ nullable: true, type: String }) toGo!: string | null;
  @ApiProperty({ nullable: true, type: String }) perDayToGo!: string | null;
  @ApiProperty({ nullable: true, type: String, format: 'date-time' }) refreshedAt!: string | null;
}

export class MarketTargetSectionBody {
  @ApiProperty({ enum: ['ok', 'error'] }) status!: string;
  @ApiProperty({ required: false, type: MarketTargetKpiBody }) kpis?: MarketTargetKpiBody;
}

export class FunnelStepBody {
  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      'Customer-days of the period (each day counts distinct customers; one who comes back on ' +
      'another day counts again). Null: fewer than five, hidden; never show 0.',
  })
  count!: number | null;
  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'This step ÷ the step before, basis points; null for the first step or hidden.',
  })
  rateBp!: number | null;
  @ApiProperty({ type: DeltaBody, description: 'The count against the period before.' })
  change!: DeltaBody;
  @ApiProperty({
    type: DeltaBody,
    description: 'The rate against the period before, in basis points of difference.',
  })
  rateChange!: DeltaBody;
}

export class ShoppingFunnelKpiBody {
  @ApiProperty({
    enum: ['available', 'not-enough-data'],
    description: '`not-enough-data`: fewer than `minimum` viewers in the period; show no step.',
  })
  status!: string;
  @ApiProperty({ required: false, type: Number, description: 'Only when not-enough-data.' })
  minimum?: number;
  @ApiProperty({ required: false, type: FunnelStepBody, description: 'Viewed a product.' })
  viewed?: FunnelStepBody;
  @ApiProperty({ required: false, type: FunnelStepBody, description: '... and added to the cart.' })
  carted?: FunnelStepBody;
  @ApiProperty({
    required: false,
    type: FunnelStepBody,
    description: '... and placed an order (started checkout).',
  })
  checkedOut?: FunnelStepBody;
  @ApiProperty({ required: false, type: FunnelStepBody, description: '... and paid.' })
  paid?: FunnelStepBody;
  @ApiProperty({
    description: 'Days of the period with a nightly count (today has none until tomorrow).',
  })
  recordedDays!: number;
  @ApiProperty() periodDays!: number;
}

export class ShoppingFunnelSectionBody {
  @ApiProperty({ enum: ['ok', 'error'] }) status!: string;
  @ApiProperty({ required: false, type: ShoppingFunnelKpiBody }) kpis?: ShoppingFunnelKpiBody;
}

export class SellerSignUpStageBody {
  @ApiProperty({ enum: SELLER_SIGN_UP_STAGES }) stage!: string;
  @ApiProperty({
    description: 'Sign-ups of the period that reached this stage and every stage before it.',
  })
  count!: number;
  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'Of all that started, basis points; null with fewer than five started.',
  })
  ofStartedBp!: number | null;
  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      'Of the stage before, basis points; null for `started` and with fewer than five there.',
  })
  ofPreviousBp!: number | null;
  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      'Median seconds from the stage before; null for `started` and with fewer than five here.',
  })
  medianSeconds!: number | null;
}

export class SellerSignUpsKpiBody {
  @ApiProperty({ type: [SellerSignUpStageBody], description: 'All nine stages, in order.' })
  stages!: SellerSignUpStageBody[];
  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      'Median seconds from the start to the details sent for review; null with fewer than five.',
  })
  startToSubmittedSeconds!: number | null;
}

export class SellerSignUpsSectionBody {
  @ApiProperty({ enum: ['ok', 'error'] }) status!: string;
  @ApiProperty({ required: false, type: SellerSignUpsKpiBody }) kpis?: SellerSignUpsKpiBody;
}

export class ZeroResultQueryBody {
  @ApiProperty({
    description:
      'The text as searched, folded (lower case, white space collapsed, at most 50 characters). ' +
      'Data, never markup: render it as a plain text node, never HTML and never a link.',
  })
  query!: string;
  @ApiProperty({
    description:
      'All searches of the text by signed-in customers with personalization on, on each kept day ' +
      'of the period (a day it found nothing at least once and ten or more customers searched ' +
      'it), including that day’s searches of it that did find something.',
  })
  searches!: number;
  @ApiProperty({
    description:
      "Each kept day's distinct signed-in customers who searched it, summed (one who searched on " +
      'two days counts twice); at least 10 per day.',
  })
  searcherDays!: number;
  @ApiProperty({ description: 'The days of the period it was kept for.' }) days!: number;
}

export class ZeroResultSearchesKpiBody {
  @ApiProperty({
    enum: ['available', 'not-enough-data'],
    description:
      '`not-enough-data`: no text was searched by at least `minimumSearchers` distinct ' +
      'customers on a day of the period it found nothing; show no query.',
  })
  status!: string;
  @ApiProperty({ required: false, type: Number, description: 'Only when not-enough-data.' })
  minimumSearchers?: number;
  @ApiProperty({
    required: false,
    type: [ZeroResultQueryBody],
    description: 'At most 10, most searches first, then by text. Only when available.',
  })
  queries?: ZeroResultQueryBody[];
  @ApiProperty({
    description: 'Days of the period with a nightly snapshot (today has none until tomorrow).',
  })
  recordedDays!: number;
  @ApiProperty() periodDays!: number;
}

export class ZeroResultSearchesSectionBody {
  @ApiProperty({ enum: ['ok', 'error'] }) status!: string;
  @ApiProperty({ required: false, type: ZeroResultSearchesKpiBody })
  kpis?: ZeroResultSearchesKpiBody;
}

export class DiscountKindCostBody {
  @ApiProperty({
    enum: [
      'promotion',
      'first-order',
      'free-shipping',
      'coupon',
      'points-reward',
      'seller-referral',
    ],
    description:
      '`coupon`: every discount that came with a code or a coupon. `promotion`: the other ' +
      'promotions, so each cent is in one kind. `points-reward`: rewards buyers took with points, ' +
      'coupons when used (never in `coupon`) and store credit when given. `seller-referral`: commission not taken from shops ' +
      'that brought a shop or were brought; uses are seller orders, less what refunds gave back.',
  })
  kind!: string;
  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      'Redemptions (an order may use several promotions), and store credits given for points. Null: 1 to 4 uses, every figure of ' +
      'the kind held back; show "fewer than 5", never 0.',
  })
  uses!: number | null;
  @ApiProperty({ type: MoneyBody, nullable: true }) amount!: MoneyBody | null;
  @ApiProperty({ type: MoneyBody, nullable: true, description: 'What Mondapac funded of it.' })
  platformShare!: MoneyBody | null;
  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      'Share of the whole cost, basis points; the kinds add up to 10000. Null when the ' +
      'whole is 0 or the kind is held back.',
  })
  shareBp!: number | null;
}

export class DiscountReleasedBody {
  @ApiProperty({ description: 'Orders of the period that gave a discount back.' })
  orders!: number;
  @ApiProperty({ type: MoneyBody, description: 'The discount they gave back (not in `amount`).' })
  amount!: MoneyBody;
}

export class DiscountCostKpiBody {
  @ApiProperty({
    enum: ['available', 'not-enough-data'],
    description:
      '`not-enough-data`: fewer than `minimum` discounted orders; when there are none, fewer than ' +
      '`minimum` orders with a shop referral reward; when there are none of those either, fewer ' +
      'than `minimum` store credits given for points; show no amounts.',
  })
  status!: string;
  @ApiProperty({
    description:
      'Orders paid in the period with at least one discount that still stands; 0 when only shop ' +
      'referrals or points credits had a cost. When not-enough-data: the count that ' +
      'decided, in the order of `status`.',
  })
  orders!: number;
  @ApiProperty({ required: false, type: Number, description: 'Only when not-enough-data.' })
  minimum?: number;
  @ApiProperty({
    required: false,
    type: MoneyBody,
    description:
      'The discounts that still stand, with GST, the store credit given for points and the ' +
      'commission not taken for shop referrals; ' +
      'only when available.',
  })
  amount?: MoneyBody;
  @ApiProperty({ required: false, type: MoneyBody, description: 'Mondapac funded.' })
  platformShare?: MoneyBody;
  @ApiProperty({ required: false, type: MoneyBody, description: 'Sellers funded.' })
  sellerShare?: MoneyBody;
  @ApiProperty({
    required: false,
    type: Number,
    nullable: true,
    description: 'platformShare ÷ amount, basis points.',
  })
  platformShareBp?: number | null;
  @ApiProperty({
    required: false,
    type: Number,
    nullable: true,
    description: 'amount ÷ the GMV of the period, basis points. Null without sales.',
  })
  gmvShareBp?: number | null;
  @ApiProperty({
    required: false,
    type: DeltaBody,
    description: '`amount` against the period before.',
  })
  change?: DeltaBody;
  @ApiProperty({
    required: false,
    type: MoneyBody,
    description:
      'Left out, with `change` `na`, when 1 to 4 orders of the period before had a cost.',
  })
  previousAmount?: MoneyBody;
  @ApiProperty({
    required: false,
    type: [DiscountKindCostBody],
    description:
      'Every kind, zeros included; `seller-referral` only where the Market gives such rewards or ' +
      'the period has some, `points-reward` only when the period has some.',
  })
  byKind?: DiscountKindCostBody[];
  @ApiProperty({
    required: false,
    type: DiscountReleasedBody,
    nullable: true,
    description:
      'By orders cancelled after their payment. Null when 1 to 4 orders did (held back).',
  })
  released?: DiscountReleasedBody | null;
  @ApiProperty({
    required: false,
    type: DiscountReleasedBody,
    nullable: true,
    description:
      'By refunds the seller bears. Null when 1 to 4 orders did (held back) and while ' +
      '`refundsCounted` is false.',
  })
  returned?: DiscountReleasedBody | null;
  @ApiProperty({
    required: false,
    description:
      'False for a short time after the first deploy, while the older orders are read: a ' +
      'discount given back with a refund is then still in `amount`.',
  })
  refundsCounted?: boolean;
}

export class DiscountCostSectionBody {
  @ApiProperty({ enum: ['ok', 'error'] }) status!: string;
  @ApiProperty({ required: false, type: DiscountCostKpiBody }) kpis?: DiscountCostKpiBody;
}

export class NewBuyerOrdersBody {
  @ApiProperty({ description: 'Seller orders of a first order.' }) first!: number;
  @ApiProperty({ description: 'Seller orders of a buyer who had bought before.' }) repeat!: number;
  @ApiProperty({
    description: 'Not known: paid before it was recorded. Leave them out of a bar and say so.',
  })
  unknown!: number;
}

export class BoughtAgainBody {
  @ApiProperty({
    enum: ['available', 'not-enough-data', 'unavailable'],
    description:
      '`not-enough-data`: fewer than `minimum` buyers in the group. `unavailable`: it could not ' +
      'be read now, the rest of the section stands.',
  })
  status!: string;
  @ApiProperty({ description: 'Days after the first order a second one counts in.' })
  withinDays!: number;
  @ApiProperty({
    type: KpiRangeBody,
    description:
      'The group: the new buyers of these Market days, as many as the period has, ending ' +
      '`withinDays` before its last complete day. Always here.',
  })
  group!: KpiRangeBody;
  @ApiProperty({ required: false, type: Number, description: 'Only when not-enough-data.' })
  minimum?: number;
  @ApiProperty({ required: false, type: Number, description: 'Buyers in the group.' })
  buyers?: number;
  @ApiProperty({ required: false, type: Number, description: 'Of them, who paid again.' })
  boughtAgain?: number;
  @ApiProperty({
    required: false,
    type: Number,
    description: 'boughtAgain ÷ buyers, basis points.',
  })
  rateBp?: number;
}

export class FirstOrderEffectBody {
  @ApiProperty({
    enum: ['available', 'not-enough-data', 'preparing'],
    description:
      '`preparing`: the older orders are still being read. `not-enough-data`: fewer than ' +
      '`minimum` new buyers.',
  })
  status!: string;
  @ApiProperty({ required: false, type: Number, description: 'Only when not-enough-data.' })
  minimum?: number;
  @ApiProperty({
    required: false,
    type: MoneyBody,
    description: 'The cost of the first-order discount ÷ the new buyers.',
  })
  costPerNewBuyer?: MoneyBody;
  @ApiProperty({
    required: false,
    type: Number,
    description: 'New buyers whose first order used the first-order discount.',
  })
  orders?: number;
  @ApiProperty({ required: false, type: Number, description: 'Their share, basis points.' })
  shareBp?: number;
}

export class FriendInvitesBody {
  @ApiProperty({
    enum: ['available', 'not-enough-data', 'unavailable'],
    description:
      '`not-enough-data`: 1 to `minimum` - 1 buyers, held back. `unavailable`: it could not be ' +
      'read now, the rest of the section stands.',
  })
  status!: string;
  @ApiProperty({ required: false, type: Number, description: 'Only when not-enough-data.' })
  minimum?: number;
  @ApiProperty({
    required: false,
    type: Number,
    description: "New buyers whose first order a friend's invite brought.",
  })
  buyers?: number;
  @ApiProperty({ required: false, type: Number, description: 'Their share, basis points.' })
  shareBp?: number;
}

export class NewBuyersKpiBody {
  @ApiProperty({
    description: 'Buyers whose first order was paid in the period, each checkout once.',
  })
  newBuyers!: number;
  @ApiProperty() previousNewBuyers!: number;
  @ApiProperty({
    type: DeltaBody,
    description: 'Against the period before; `na` below five new buyers in it.',
  })
  change!: DeltaBody;
  @ApiProperty({ type: NewBuyerOrdersBody, description: 'The paid seller orders of the period.' })
  orders!: NewBuyerOrdersBody;
  @ApiProperty({ type: BoughtAgainBody }) boughtAgain!: BoughtAgainBody;
  @ApiProperty({
    type: FirstOrderEffectBody,
    nullable: true,
    description:
      'Null when the first-order discount is off and nobody used it in the period: leave its ' +
      'two figures out.',
  })
  firstOrderDiscount!: FirstOrderEffectBody | null;
  @ApiProperty({
    type: FriendInvitesBody,
    nullable: true,
    description:
      'Null when no invite brought a new buyer, without `marketing.campaign.view`, or in a Market ' +
      'without marketing: leave the line out.',
  })
  friendInvites!: FriendInvitesBody | null;
}

export class NewBuyersSectionBody {
  @ApiProperty({ enum: ['ok', 'error'] }) status!: string;
  @ApiProperty({ required: false, type: NewBuyersKpiBody }) kpis?: NewBuyersKpiBody;
}

export class ApologyCouponsBody {
  @ApiProperty({ description: 'Uses of apology coupons, part of `uses`.' }) uses!: number;
  @ApiProperty({
    type: MoneyBody,
    nullable: true,
    description: 'What they took off, part of `amount`. Null: 1 to 4 uses, held back.',
  })
  amount!: MoneyBody | null;
}

export class CouponsNowBody {
  @ApiProperty({ description: 'Generated codes and personal coupons that can be used now.' })
  ready!: number;
  @ApiProperty({ description: 'Of them, those that end within `endsSoonDays` days.' })
  endingSoon!: number;
}

export class CouponsKpiBody {
  @ApiProperty({
    enum: ['available', 'off'],
    description:
      '`off`: coupons are off in the Market and nothing of them is left to tell; show no card.',
  })
  status!: string;
  @ApiProperty({
    required: false,
    type: Number,
    description:
      'Uses of codes and coupons in the orders paid in the period that still stand: the ' +
      '`coupon` kind of `discountCost`. 1 to 4 are too few to show.',
  })
  uses?: number;
  @ApiProperty({
    required: false,
    type: Number,
    description: 'Of them, uses of a code anybody may type; the rest are coupons.',
  })
  publicUses?: number;
  @ApiProperty({ required: false, type: Number }) previousUses?: number;
  @ApiProperty({
    required: false,
    type: DeltaBody,
    description: '`uses` against the period before; `na` below five in it.',
  })
  change?: DeltaBody;
  @ApiProperty({
    required: false,
    type: MoneyBody,
    nullable: true,
    description: 'What they took off, with GST. Null: 1 to 4 uses, held back.',
  })
  amount?: MoneyBody | null;
  @ApiProperty({
    required: false,
    type: Number,
    description:
      'Generated codes and personal coupons that ended in the period without one use; a ' +
      'cancelled one is not among them.',
  })
  endedUnused?: number;
  @ApiProperty({
    required: false,
    type: ApologyCouponsBody,
    nullable: true,
    description: 'Null without `promotions.promotion.view`.',
  })
  apology?: ApologyCouponsBody | null;
  @ApiProperty({
    required: false,
    type: CouponsNowBody,
    nullable: true,
    description: 'Now, whatever the period. Null while coupons are off in the Market.',
  })
  now?: CouponsNowBody | null;
  @ApiProperty({ required: false, type: Number }) endsSoonDays?: number;
  @ApiProperty({
    required: false,
    description: 'As in `discountCost`: false while refunded discounts are still in `amount`.',
  })
  refundsCounted?: boolean;
}

export class CouponsSectionBody {
  @ApiProperty({ enum: ['ok', 'error'] }) status!: string;
  @ApiProperty({ required: false, type: CouponsKpiBody }) kpis?: CouponsKpiBody;
}

export class CampaignLinkNameBody {
  @ApiProperty() id!: string;
  @ApiProperty() label!: string;
  @ApiProperty() campaignId!: string;
  @ApiProperty() campaignName!: string;
}

export class LinkSalesRowBody {
  @ApiProperty({
    enum: ['link', 'other-links', 'partner-codes', 'friend-invites'],
    description: '`other-links`: every link that is not named, those of 1 to 4 orders among them.',
  })
  source!: string;
  @ApiProperty({
    type: CampaignLinkNameBody,
    nullable: true,
    description: 'The link of a `link` row; null for the others.',
  })
  link!: CampaignLinkNameBody | null;
  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'Null, with `sales`: 1 to 4 orders, or a number that would tell such a one.',
  })
  orders!: number | null;
  @ApiProperty({ type: MoneyBody, nullable: true }) sales!: MoneyBody | null;
}

export class CampaignLinkSalesKpiBody {
  @ApiProperty({
    enum: ['available', 'not-enough-data', 'too-many-orders', 'off'],
    description: '`off`: the Market has no marketing; show no card.',
  })
  status!: string;
  @ApiProperty({
    required: false,
    description: 'False: the Market counts no links now, so only older orders can have one.',
  })
  countsLinks?: boolean;
  @ApiProperty({
    required: false,
    type: Number,
    description: 'Orders paid in the period with a source, cancelled and refunded ones left out.',
  })
  orders?: number;
  @ApiProperty({
    required: false,
    description: 'With `not-enough-data`: no order at all; else there are 1 to 4.',
  })
  none?: boolean;
  @ApiProperty({ required: false, type: Number }) minimum?: number;
  @ApiProperty({
    required: false,
    type: MoneyBody,
    description: 'Their goods with GST, less refunded goods. The rows add up to it.',
  })
  sales?: MoneyBody;
  @ApiProperty({
    required: false,
    type: Number,
    nullable: true,
    description: "`sales` of the period's GMV, basis points; null without sales.",
  })
  gmvShareBp?: number | null;
  @ApiProperty({
    required: false,
    type: [LinkSalesRowBody],
    description:
      'Every order in one row, under its one source: a partner code, then the invite of a friend ' +
      'for a first order, then the last campaign link. The five links that sold the most come first.',
  })
  rows?: LinkSalesRowBody[];
}

export class CampaignLinkSalesSectionBody {
  @ApiProperty({ enum: ['ok', 'error'] }) status!: string;
  @ApiProperty({ required: false, type: CampaignLinkSalesKpiBody })
  kpis?: CampaignLinkSalesKpiBody;
}

export class RewardsGivenBody {
  @ApiProperty({ type: Number }) count!: number;
  @ApiProperty({ type: MoneyBody, nullable: true, description: 'Null: 1 to 4, held back.' })
  amount!: MoneyBody | null;
}

const HELD = 'Waiting for an admin now, whatever the period.';
const OFF = '`off`: not running and nothing to tell; show no card.';

export class FriendReferralsKpiBody {
  @ApiProperty({ enum: ['available', 'off'], description: OFF }) status!: string;
  @ApiProperty({
    required: false,
    type: Number,
    description: "Friends who joined by a buyer's invite in the period; none in test mode.",
  })
  invites?: number;
  @ApiProperty({
    required: false,
    type: Number,
    description:
      'Of `invites`, those with a delivered first order large enough for the reward by now.',
  })
  firstOrders?: number;
  @ApiProperty({
    required: false,
    type: Number,
    nullable: true,
    description: '`firstOrders` of `invites`, basis points; null below 5 invites.',
  })
  firstOrdersBp?: number | null;
  @ApiProperty({
    required: false,
    type: RewardsGivenBody,
    nullable: true,
    description:
      'Store credits given in the period and invite coupons used in its paid orders, to both ' +
      'sides. Null: none, and none can be given now.',
  })
  rewards?: RewardsGivenBody | null;
  @ApiProperty({
    required: false,
    type: Number,
    nullable: true,
    description: `${HELD} Null while promotions are off.`,
  })
  held?: number | null;
  @ApiProperty({
    required: false,
    description: 'False: older uses are still being read, so refunded coupons are in `rewards`.',
  })
  refundsCounted?: boolean;
}

export class FriendReferralsSectionBody {
  @ApiProperty({ enum: ['ok', 'error'] }) status!: string;
  @ApiProperty({ required: false, type: FriendReferralsKpiBody }) kpis?: FriendReferralsKpiBody;
}

export class ReferralGoalBody {
  @ApiProperty({ type: MoneyBody }) amount!: MoneyBody;
  @ApiProperty({ type: Number, description: 'Days after the approval of the shop.' }) days!: number;
}

export class ShopReferralsKpiBody {
  @ApiProperty({ enum: ['available', 'off'], description: OFF }) status!: string;
  @ApiProperty({ required: false, type: Number, description: 'Shops that joined in the period.' })
  joined?: number;
  @ApiProperty({
    required: false,
    type: Number,
    description: 'Shops that reached the goal in the period, whenever they joined; none rejected.',
  })
  reached?: number;
  @ApiProperty({
    required: false,
    type: ReferralGoalBody,
    nullable: true,
    description: 'The goal of the terms in force; a shop keeps the one of the day it joined.',
  })
  goal?: ReferralGoalBody | null;
  @ApiProperty({
    required: false,
    type: RewardsGivenBody,
    nullable: true,
    description:
      'Commission not taken, `count` in seller orders: the row `seller-referral` of ' +
      '`discountCost`. Null: none, and none can be given now.',
  })
  rewards?: RewardsGivenBody | null;
  @ApiProperty({ required: false, type: Number, description: HELD }) held?: number;
}

export class ShopReferralsSectionBody {
  @ApiProperty({ enum: ['ok', 'error'] }) status!: string;
  @ApiProperty({ required: false, type: ShopReferralsKpiBody }) kpis?: ShopReferralsKpiBody;
}

const POINTS_NOW =
  'Points now, whatever the period, as a string. Null: held back, of 1 to 4 buyers.';

export class PointsOwedBody {
  @ApiProperty({ description: 'Points not used yet, those of rewards being made too; as a string' })
  points!: string;
  @ApiProperty({
    type: MoneyBody,
    nullable: true,
    description: 'At the best reward in force; null while none gives money.',
  })
  amount!: MoneyBody | null;
  @ApiProperty({
    type: Boolean,
    nullable: true,
    description: 'At the warning level or above; null without a level or an amount.',
  })
  passed!: boolean | null;
}

export class PointsEndingBody {
  @ApiProperty({ type: Number }) days!: number;
  @ApiProperty({ type: Number, description: 'Members whose points end within the days.' })
  members!: number;
  @ApiProperty({ type: String, nullable: true, description: POINTS_NOW }) points!: string | null;
}

export class PointsLevelBody {
  @ApiProperty({ description: "The buyers' club; only clubs that are on" }) programId!: string;
  @ApiProperty() programName!: string;
  @ApiProperty({ description: 'The plan of the club' }) name!: string;
  @ApiProperty({ type: Number }) members!: number;
}

export class PointsProgramKpiBody {
  @ApiProperty({
    enum: ['available', 'not-enough-data', 'off'],
    description: '`off`: closed, without members, and no points moved in the period.',
  })
  status!: string;
  @ApiProperty({
    required: false,
    type: String,
    nullable: true,
    description: 'What buyers call the points; null before they have a name.',
  })
  name?: string | null;
  @ApiProperty({ required: false, type: Boolean, description: 'No member at all.' }) none?: boolean;
  @ApiProperty({ required: false, type: Number }) minimum?: number;
  @ApiProperty({
    required: false,
    type: Boolean,
    description: 'False: closed; the figures of before.',
  })
  open?: boolean;
  @ApiProperty({
    required: false,
    type: String,
    nullable: true,
    description: 'Points earned in the period, as a string. Null: held back, of 1 to 4 buyers.',
  })
  given?: string | null;
  @ApiProperty({
    required: false,
    type: String,
    nullable: true,
    description: 'Points used for rewards in the period, as `given`.',
  })
  used?: string | null;
  @ApiProperty({
    required: false,
    type: Number,
    nullable: true,
    description: '`used` as a share of `given`, in hundredths of a percent; may be over 10000.',
  })
  usedBp?: number | null;
  @ApiProperty({
    required: false,
    type: PointsOwedBody,
    nullable: true,
    description: 'Now, as in the points report. Null: held back.',
  })
  owed?: PointsOwedBody | null;
  @ApiProperty({ required: false, type: String, nullable: true, description: POINTS_NOW })
  pending?: string | null;
  @ApiProperty({
    required: false,
    type: PointsEndingBody,
    nullable: true,
    description: 'Now; null while no points end.',
  })
  ending?: PointsEndingBody | null;
  @ApiProperty({ required: false, type: Number, description: 'Now: buyers with a points ledger.' })
  members?: number;
  @ApiProperty({
    required: false,
    type: [PointsLevelBody],
    nullable: true,
    description:
      'Now: the members by plan. Null without `memberships.member.view`, above 20,000 members, and ' +
      'when it cannot be read.',
  })
  levels?: PointsLevelBody[] | null;
  @ApiProperty({ required: false, type: Number, nullable: true, description: 'On no plan.' })
  withoutLevel?: number | null;
}

export class PointsProgramSectionBody {
  @ApiProperty({ enum: ['ok', 'error'] }) status!: string;
  @ApiProperty({ required: false, type: PointsProgramKpiBody }) kpis?: PointsProgramKpiBody;
}

export class RunningDiscountSellerBody {
  @ApiProperty() id!: string;
  @ApiProperty({ type: String, nullable: true, description: 'Null: it cannot be read now.' })
  storeName!: string | null;
}

export class RunningDiscountBudgetBody {
  @ApiProperty({
    enum: ['total', 'month'],
    description: '`month`: the budget of the current calendar month (the first-order discount).',
  })
  period!: string;
  @ApiProperty({ type: MoneyBody }) amount!: MoneyBody;
  @ApiProperty({ type: MoneyBody }) spent!: MoneyBody;
  @ApiProperty({ description: 'Whole percent, rounded down, at most 100.' }) percent!: number;
  @ApiProperty({
    enum: ['ok', 'warning', 'used-up'],
    description: '`warning`: 80% or more, "Near limit".',
  })
  level!: string;
}

export class RunningDiscountFiguresBody {
  @ApiProperty({
    enum: ['available', 'not-enough-data', 'preparing'],
    description:
      '`not-enough-data`: used in 1 to 4 orders, held back. `preparing`: the older orders are ' +
      'still being read.',
  })
  status!: string;
  @ApiProperty({ required: false, type: Number, description: 'Only when not-enough-data.' })
  minimum?: number;
  @ApiProperty({
    required: false,
    type: Number,
    description: 'Seller orders that used it, cancelled ones left out.',
  })
  orders?: number;
  @ApiProperty({
    required: false,
    type: MoneyBody,
    nullable: true,
    description: 'The goods of those seller orders, with GST. Null: not known for any of them.',
  })
  sales?: MoneyBody | null;
  @ApiProperty({
    required: false,
    description:
      'Some orders are missing from `sales`: they are older than the record of which seller a ' +
      'discount was for.',
  })
  salesIncomplete?: boolean;
  @ApiProperty({
    required: false,
    type: MoneyBody,
    description: 'What it cost, after what refunds gave back.',
  })
  cost?: MoneyBody;
}

export class RunningDiscountBody {
  @ApiProperty({ description: 'The promotion id, `first-order` or `free-shipping`.' })
  key!: string;
  @ApiProperty({
    enum: ['promotion', 'market-setting'],
    description: '`market-setting`: edited on Settings > Promotions, it has no promotion page.',
  })
  source!: string;
  @ApiProperty({ description: 'The promotion type, or `FIRST_ORDER`.' }) type!: string;
  @ApiProperty({ type: String, nullable: true, description: 'Null for a Market setting.' })
  name!: string | null;
  @ApiProperty({
    type: RunningDiscountSellerBody,
    nullable: true,
    description: 'The seller whose discount it is; null for one of the platform.',
  })
  seller!: RunningDiscountSellerBody | null;
  @ApiProperty({ enum: ['SELLER', 'PLATFORM', 'CO_FUNDED'], description: 'Who pays.' })
  payer!: string;
  @ApiProperty({ type: String, nullable: true, description: 'ISO 8601; null: no end.' })
  endsAt!: string | null;
  @ApiProperty({ type: RunningDiscountBudgetBody, nullable: true, description: 'Null: no limit.' })
  budget!: RunningDiscountBudgetBody | null;
  @ApiProperty({ type: RunningDiscountFiguresBody, description: 'What it did in the period.' })
  figures!: RunningDiscountFiguresBody;
}

export class RunningDiscountsKpiBody {
  @ApiProperty({ description: 'Every discount running now, also those not in `rows`.' })
  running!: number;
  @ApiProperty({
    type: [RunningDiscountBody],
    description:
      'At most five, by their sales of the period, the largest first. An order with two ' +
      'discounts counts in both, so the rows do not add up.',
  })
  rows!: RunningDiscountBody[];
}

export class RunningDiscountsSectionBody {
  @ApiProperty({ enum: ['ok', 'error'] }) status!: string;
  @ApiProperty({ required: false, type: RunningDiscountsKpiBody }) kpis?: RunningDiscountsKpiBody;
}

export class GuestSignUpGroupBody {
  @ApiProperty({
    type: Number,
    description: 'Browsers that joined the group. Reported by browsers, so approximate.',
  })
  guests!: number;
  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'Accounts they made, wherever on the site. Null: hidden, a group under five.',
  })
  accounts!: number | null;
  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'Accounts ÷ guests, in basis points. Null when hidden or not to be worked out.',
  })
  accountRateBp!: number | null;
  @ApiProperty({
    type: Number,
    nullable: true,
    description:
      'Accounts whose first order was paid within 30 days. Null: hidden, for it or what it leaves of the accounts is under five.',
  })
  ordered!: number | null;
  @ApiProperty({
    type: Number,
    nullable: true,
    description: 'Ordered ÷ guests, in basis points: only the guests of the two groups are alike.',
  })
  orderRateBp!: number | null;
}

export class GuestSignUpsKpiBody {
  @ApiProperty({
    enum: ['available', 'no-data'],
    description: '`no-data`: nothing was counted in these weeks.',
  })
  status!: string;
  @ApiProperty({ description: 'First UTC day of the 12 weeks, whatever the period.' })
  from!: string;
  @ApiProperty({ description: 'Last UTC day of the 12 weeks, included.' })
  to!: string;
  @ApiProperty({ required: false, type: GuestSignUpGroupBody })
  withForm?: GuestSignUpGroupBody;
  @ApiProperty({
    required: false,
    type: GuestSignUpGroupBody,
    description: 'The comparison group, which is never shown the form.',
  })
  withoutForm?: GuestSignUpGroupBody;
  @ApiProperty({
    required: false,
    type: Boolean,
    description:
      'Whether both groups have `minimumGuests`, sized for the accounts. It is no verdict: a person compares the groups.',
  })
  enoughGuests?: boolean;
  @ApiProperty({ required: false, type: Number })
  minimumGuests?: number;
}

export class GuestSignUpsSectionBody {
  @ApiProperty({ enum: ['ok', 'error'] }) status!: string;
  @ApiProperty({ required: false, type: GuestSignUpsKpiBody }) kpis?: GuestSignUpsKpiBody;
}

export class ReviewsKpiBody {
  @ApiProperty({
    enum: ['available', 'not-enough-data', 'off'],
    description:
      '`off`: reviews are switched off in the Market. `not-enough-data`: fewer than `minimum` reviews in the 30 days; show no number.',
  })
  status!: string;
  @ApiProperty({ required: false, type: Number, description: 'Only when not-enough-data.' })
  minimum?: number;
  @ApiProperty({ required: false, type: Number, description: 'Reviews published in the 30 days.' })
  reviews?: number;
  @ApiProperty({
    required: false,
    type: DeltaBody,
    description: 'The count against the 30 days before.',
  })
  reviewsChange?: DeltaBody;
  @ApiProperty({
    required: false,
    type: Number,
    description: 'Hundredths of a star (433 is 4.33).',
  })
  averageTimes100?: number;
  @ApiProperty({
    required: false,
    type: DeltaBody,
    description: 'The average against the 30 days before, in hundredths of a star.',
  })
  averageChangeTimes100?: DeltaBody;
  @ApiProperty({
    required: false,
    type: [Number],
    description: 'Reviews of 1, 2, 3, 4 and 5 stars.',
  })
  histogram?: number[];
  @ApiProperty({
    required: false,
    type: Number,
    description: 'Reviews of 1 or 2 stars ÷ reviews, in basis points (10000 is all).',
  })
  lowStarShareBp?: number;
  @ApiProperty({
    required: false,
    type: DeltaBody,
    description: 'The share against the 30 days before, in basis points of difference.',
  })
  lowStarShareChange?: DeltaBody;
}

export class ReviewsSectionBody {
  @ApiProperty({ enum: ['ok', 'error'] }) status!: string;
  @ApiProperty({ required: false, type: ReviewsKpiBody }) kpis?: ReviewsKpiBody;
  @ApiProperty({
    required: false,
    type: Object,
    description: 'The 30 days the numbers cover (Market days, both ends included).',
  })
  period?: {
    current: { from: string; to: string };
    previous: { from: string; to: string };
  };
}

export class AbandonedCartsKpiBody {
  @ApiProperty({
    enum: ['available', 'not-enough-data'],
    description:
      '`not-enough-data`: no nightly snapshot in the period, or fewer than `minimum` carts on its ' +
      'latest day; show no count and no value.',
  })
  status!: string;
  @ApiProperty({ required: false, type: Number, description: 'Only when not-enough-data.' })
  minimum?: number;
  @ApiProperty({
    required: false,
    type: Number,
    description:
      'Active carts (guest or signed-in) with lines, not left by a paid order, untouched for at ' +
      'least 24 hours at the end of `asOfDay`. A level, not a sum over the period.',
  })
  carts?: number;
  @ApiProperty({
    required: false,
    type: MoneyBody,
    nullable: true,
    description:
      'Approximate: the lines at the price when each was added or last changed, not the price ' +
      'now ("about"). Null when a line was in another currency.',
  })
  approximateValue?: MoneyBody | null;
  @ApiProperty({
    required: false,
    type: String,
    format: 'date',
    description: 'The latest Market day of the period with a snapshot.',
  })
  asOfDay?: string;
  @ApiProperty({
    required: false,
    type: DeltaBody,
    description:
      'The count against the latest snapshot day of the period before; `na` below 5 carts there.',
  })
  change?: DeltaBody;
  @ApiProperty({
    description: 'Days of the period with a nightly snapshot (today has none until tomorrow).',
  })
  recordedDays!: number;
  @ApiProperty() periodDays!: number;
}

export class AbandonedCartsSectionBody {
  @ApiProperty({ enum: ['ok', 'error'] }) status!: string;
  @ApiProperty({ required: false, type: AbandonedCartsKpiBody }) kpis?: AbandonedCartsKpiBody;
}

export class TopSellerBody {
  @ApiProperty({ format: 'uuid' }) sellerId!: string;
  @ApiProperty({ nullable: true, type: String, description: 'The public store name.' })
  storeName!: string | null;
  @ApiProperty({ type: MoneyBody, description: 'Goods sold with GST.' }) gmvWithTax!: MoneyBody;
  @ApiProperty() ordersPaid!: number;
  @ApiProperty({ nullable: true, type: Number }) onTimeRateBp!: number | null;
  @ApiProperty({ nullable: true, type: Number }) refundRateBp!: number | null;
}

export class TopSellersKpiBody {
  @ApiProperty({ type: [TopSellerBody], description: 'Biggest GMV first, at most five.' })
  rows!: TopSellerBody[];
}

export class TopSellersSectionBody {
  @ApiProperty({ enum: ['ok', 'error'] }) status!: string;
  @ApiProperty({ required: false, type: TopSellersKpiBody }) kpis?: TopSellersKpiBody;
}

export class TopCategoryBody {
  @ApiProperty({ format: 'uuid' }) categoryId!: string;
  @ApiProperty({ nullable: true, type: String, description: 'Null when the category is gone.' })
  name!: string | null;
  @ApiProperty({ type: MoneyBody, description: 'Goods sold with GST (gross of refunds).' })
  salesWithTax!: MoneyBody;
  @ApiProperty({
    type: MoneyBody,
    description: 'The same category in the period before, wherever it ranked then; 0 with no sale.',
  })
  previousSalesWithTax!: MoneyBody;
  @ApiProperty({ description: 'Seller orders with goods of the category.' }) orders!: number;
}

export class OtherCategoriesBody {
  @ApiProperty({ type: MoneyBody, description: 'Goods sold with GST (gross of refunds).' })
  salesWithTax!: MoneyBody;
  @ApiProperty({ type: MoneyBody, description: 'The same in the period before.' })
  previousSalesWithTax!: MoneyBody;
}

export class TopCategoriesKpiBody {
  @ApiProperty({ type: [TopCategoryBody], description: 'Biggest sales first, at most five.' })
  rows!: TopCategoryBody[];
  @ApiProperty({
    type: OtherCategoriesBody,
    nullable: true,
    description:
      'Every category that is not in `rows`, together. Null when neither period sold any of them.',
  })
  other!: OtherCategoriesBody | null;
}

export class TopCategoriesSectionBody {
  @ApiProperty({ enum: ['ok', 'error'] }) status!: string;
  @ApiProperty({ required: false, type: TopCategoriesKpiBody }) kpis?: TopCategoriesKpiBody;
}

export class HealthCountBody {
  @ApiProperty({ enum: ['ok', 'error'] }) status!: string;
  @ApiProperty({ required: false, type: Number }) count?: number;
}

export class MarketHealthBody {
  @ApiProperty({
    type: HealthCountBody,
    nullable: true,
    description:
      'Offers whose certification tag outlived the certificate (an incident). Null without `catalog.product.view`.',
  })
  uncertifiedListings!: HealthCountBody | null;
  @ApiProperty({
    type: HealthCountBody,
    nullable: true,
    description: 'Sellers in the health queue. Null without `sellers.seller.view`.',
  })
  sellersAtRisk!: HealthCountBody | null;
  @ApiProperty({
    type: () => ListingsHealthBody,
    nullable: true,
    description: 'Live listings and out of stock. Null without `catalog.product.view`.',
  })
  listings!: ListingsHealthBody | null;
  @ApiProperty({
    type: () => CertificatesExpiringBody,
    nullable: true,
    description:
      'Approved seller certificates expiring in the next 30 Market days. Null without ' +
      '`certification.seller-certificate.view`.',
  })
  certificatesExpiring!: CertificatesExpiringBody | null;
  @ApiProperty({
    type: () => PayoutsOnHoldBody,
    nullable: true,
    description: 'Active payout holds. Null without `commission-payouts.settlement.view`.',
  })
  payoutsOnHold!: PayoutsOnHoldBody | null;
  @ApiProperty({
    type: () => DisputeRateBody,
    nullable: true,
    description:
      'Chargebacks opened in the period ÷ seller orders paid in it. Null without both ' +
      '`commission-payouts.dispute.view` and `ordering.order.view`.',
  })
  disputeRate!: DisputeRateBody | null;
}

export class ListingsHealthBody {
  @ApiProperty({ enum: ['ok', 'error'] }) status!: string;
  @ApiProperty({ required: false, type: Number }) active?: number;
  @ApiProperty({ required: false, type: Number }) outOfStock?: number;
  @ApiProperty({ required: false, nullable: true, type: Number, description: 'Of active.' })
  outOfStockRateBp?: number | null;
}

export class CertificatesExpiringBody {
  @ApiProperty({ enum: ['ok', 'error'] }) status!: string;
  @ApiProperty({ required: false, type: Number }) count?: number;
  @ApiProperty({ required: false, type: Number, example: 30 }) withinDays?: number;
}

export class NotAvailableBody {
  @ApiProperty({ enum: ['not-available'] }) status!: string;
  @ApiProperty({ enum: ['not-reported', 'not-recorded'] }) reason!: string;
}

export class PayoutsOnHoldBody {
  @ApiProperty({ enum: ['ok', 'error'] }) status!: string;
  @ApiProperty({ required: false, type: Number }) count?: number;
  @ApiProperty({
    required: false,
    type: NotAvailableBody,
    description: 'The money the holds keep is not recorded per hold yet: never show 0.',
  })
  amount?: NotAvailableBody;
}

export class DisputeRateBody {
  @ApiProperty({ enum: ['ok', 'error'] }) status!: string;
  @ApiProperty({ required: false, type: Number }) disputes?: number;
  @ApiProperty({ required: false, type: Number }) paidSellerOrders?: number;
  @ApiProperty({ required: false, nullable: true, type: Number }) rateBp?: number | null;
}

export class DeliveriesLeftOutBody {
  @ApiProperty({ description: 'No courier has it yet.' }) waiting!: number;
  @ApiProperty({ description: "The courier's price could not be read, or it never answered." })
  unknown!: number;
  @ApiProperty({ description: 'Ordered before courier prices were recorded.' })
  notRecorded!: number;
  @ApiProperty({ description: 'Closed before a courier was booked: there was no delivery.' })
  notCounted!: number;
}

export class DeliveryCostsKpiBody {
  @ApiProperty({
    description: 'Courier deliveries whose cost can be told: the only ones in the amounts.',
  })
  deliveries!: number;
  @ApiProperty({
    type: MoneyBody,
    description: 'What buyers paid less what couriers cost, before tax; negative is a loss.',
  })
  result!: MoneyBody;
  @ApiProperty({ type: MoneyBody }) previousResult!: MoneyBody;
  @ApiProperty({ description: '0: show "n/a" for the previous result.' })
  previousDeliveries!: number;
  @ApiProperty({ type: MoneyBody, description: 'After free delivery and refunds.' })
  buyersPaid!: MoneyBody;
  @ApiProperty({ type: MoneyBody }) courierCost!: MoneyBody;
  @ApiProperty({ type: MoneyBody, description: 'Delivery discounts, paid by Mondapac.' })
  freeDelivery!: MoneyBody;
  @ApiProperty() freeDeliveries!: number;
  @ApiProperty({ type: MoneyBody, nullable: true, description: 'Null with no delivery.' })
  averageCost!: MoneyBody | null;
  @ApiProperty({ type: DeliveriesLeftOutBody }) notInResult!: DeliveriesLeftOutBody;
  @ApiProperty({ type: DeliveryCostsHistoryBody }) history!: DeliveryCostsHistoryBody;
  @ApiProperty({
    type: HealthCountBody,
    nullable: true,
    description:
      'Open deliveries whose replacement courier costs more than the cap, now, whatever the ' +
      'period. Null without `ordering.order.view`.',
  })
  costsToCheck!: HealthCountBody | null;
}

export class DeliveryCostsSectionBody {
  @ApiProperty({ enum: ['ok', 'error'] }) status!: string;
  @ApiProperty({ required: false, type: DeliveryCostsKpiBody }) kpis?: DeliveryCostsKpiBody;
}

export class AdminKpisBody {
  @ApiProperty({ format: 'date-time' }) generatedAt!: string;
  @ApiProperty({
    enum: ['today', '7d', '30d', 'month', 'custom'],
    description: 'The period asked for (`custom`: a from/to range).',
  })
  periodId!: string;
  @ApiProperty({
    type: KpiPeriodBody,
    nullable: true,
    description:
      'The Market days of the period and of the one before; null when no section answered.',
  })
  period!: KpiPeriodBody | null;
  @ApiProperty({
    type: OperationsSectionBody,
    nullable: true,
    description: 'Null without `ordering.order.view`: leave the cards out.',
  })
  operations!: OperationsSectionBody | null;
  @ApiProperty({
    type: FinanceSectionBody,
    nullable: true,
    description: 'Null without `commission-payouts.settlement.view`: leave the cards out.',
  })
  finance!: FinanceSectionBody | null;
  @ApiProperty({
    type: OrdersByStatusSectionBody,
    nullable: true,
    description: 'Null without `ordering.order.view`: leave the card out.',
  })
  ordersByStatus!: OrdersByStatusSectionBody | null;
  @ApiProperty({
    type: OrdersByStateSectionBody,
    nullable: true,
    description: 'Null without `ordering.order.view`: leave the card out.',
  })
  ordersByState!: OrdersByStateSectionBody | null;
  @ApiProperty({
    type: MarketTargetSectionBody,
    nullable: true,
    description:
      'The current month against the monthly revenue target, whatever the period. Null without ' +
      '`commission-payouts.settlement.view` and `settings.monthly-revenue-target.view`.',
  })
  marketTarget!: MarketTargetSectionBody | null;
  @ApiProperty({
    type: ShoppingFunnelSectionBody,
    nullable: true,
    description: 'Null without `ordering.order.view`: leave the card out.',
  })
  shoppingFunnel!: ShoppingFunnelSectionBody | null;
  @ApiProperty({
    type: ZeroResultSearchesSectionBody,
    nullable: true,
    description: 'Null without `catalog.product.view`: leave the card out.',
  })
  zeroResultSearches!: ZeroResultSearchesSectionBody | null;
  @ApiProperty({
    type: DiscountCostSectionBody,
    nullable: true,
    description:
      'Null without both `commission-payouts.settlement.view` and `promotions.promotion.manage`: ' +
      'leave the card out.',
  })
  discountCost!: DiscountCostSectionBody | null;
  @ApiProperty({
    type: NewBuyersSectionBody,
    nullable: true,
    description: 'Null without the keys of `discountCost`: leave the card out.',
  })
  newBuyers!: NewBuyersSectionBody | null;
  @ApiProperty({
    type: RunningDiscountsSectionBody,
    nullable: true,
    description: 'Null without the keys of `discountCost`: leave the card out.',
  })
  runningDiscounts!: RunningDiscountsSectionBody | null;
  @ApiProperty({
    type: CouponsSectionBody,
    nullable: true,
    description: 'Null without the keys of `discountCost`: leave the card out.',
  })
  coupons!: CouponsSectionBody | null;
  @ApiProperty({
    type: CampaignLinkSalesSectionBody,
    nullable: true,
    description:
      'Null without the keys of `discountCost` and `marketing.campaign.view`: leave the card out.',
  })
  campaignLinkSales!: CampaignLinkSalesSectionBody | null;
  @ApiProperty({
    type: FriendReferralsSectionBody,
    nullable: true,
    description: 'Null without the keys of `discountCost` and `promotions.referral.view`.',
  })
  friendReferrals!: FriendReferralsSectionBody | null;
  @ApiProperty({
    type: ShopReferralsSectionBody,
    nullable: true,
    description: 'Null without the keys of `discountCost` and `marketing.seller-referral.view`.',
  })
  shopReferrals!: ShopReferralsSectionBody | null;
  @ApiProperty({
    type: PointsProgramSectionBody,
    nullable: true,
    description:
      'Null unless asked for by name, and without the keys of `discountCost` and ' +
      '`loyalty.program.view`.',
  })
  pointsProgram!: PointsProgramSectionBody | null;
  @ApiProperty({
    type: DeliveryCostsSectionBody,
    nullable: true,
    description: 'Null without `reporting.delivery-report.view`: leave the card out.',
  })
  deliveryCosts!: DeliveryCostsSectionBody | null;
  @ApiProperty({
    type: NetRevenueSectionBody,
    nullable: true,
    description:
      'Null unless `sections` names `net-revenue`, and without all three of ' +
      '`commission-payouts.settlement.view`, `reporting.delivery-report.view` and ' +
      '`promotions.promotion.manage`: ask for `commission` instead.',
  })
  netRevenue!: NetRevenueSectionBody | null;
  @ApiProperty({
    type: CommissionSectionBody,
    nullable: true,
    description:
      'Null unless `sections` names `commission`, and without `commission-payouts.settlement.view`.',
  })
  commission!: CommissionSectionBody | null;
  @ApiProperty({
    type: SellerSignUpsSectionBody,
    nullable: true,
    description:
      'Null unless `sections` names `seller-sign-ups`, and without `sellers.seller.view` and ' +
      '`identity.seller-access.view`.',
  })
  sellerSignUps!: SellerSignUpsSectionBody | null;
  @ApiProperty({
    type: AbandonedCartsSectionBody,
    nullable: true,
    description: 'Null without `ordering.order.view`: leave the card out.',
  })
  abandonedCarts!: AbandonedCartsSectionBody | null;
  @ApiProperty({
    type: ReviewsSectionBody,
    nullable: true,
    description:
      'Reviews of the last 30 days, whatever the period. Null without `reviews.settings.view`: leave the card out.',
  })
  reviews!: ReviewsSectionBody | null;
  @ApiProperty({
    type: GuestSignUpsSectionBody,
    nullable: true,
    description:
      'The comparison test of the guest sign-up form over its own 12 weeks. Null unless `sections` names `guest-sign-ups`, and without both `ordering.order.view` and `storefront.popup.read`.',
  })
  guestSignUps!: GuestSignUpsSectionBody | null;
  @ApiProperty({
    type: TopSellersSectionBody,
    nullable: true,
    description: 'Null without `commission-payouts.settlement.view`: leave the card out.',
  })
  topSellers!: TopSellersSectionBody | null;
  @ApiProperty({
    type: TopCategoriesSectionBody,
    nullable: true,
    description: 'Null without `commission-payouts.settlement.view`: leave the card out.',
  })
  topCategories!: TopCategoriesSectionBody | null;
  @ApiProperty({
    type: MarketHealthBody,
    nullable: true,
    description: 'Null when the viewer holds none of the keys of its numbers.',
  })
  health!: MarketHealthBody | null;
  @ApiProperty({
    type: AnalyticsHighlightsBody,
    nullable: true,
    description:
      'Null unless `sections` names a highlight whose keys the admin holds: never read otherwise.',
  })
  highlights!: AnalyticsHighlightsBody | null;
}

const instantOf = (at: Temporal.Instant | null): string | null =>
  at === null ? null : at.toString();

function financeValues(values: FinanceKpis, currency: string): FinanceKpiValuesBody {
  return {
    gmvWithTax: money(values.gmvWithTax, currency),
    gmvWithoutTax: money(values.gmvWithoutTax, currency),
    refundedWithTax: money(values.refundedWithTax, currency),
    refundRateBp: values.refundRateBp,
    netSalesWithTax: money(values.netSalesWithTax, currency),
    averageOrderWithTax:
      values.averageOrderWithTax === null ? null : money(values.averageOrderWithTax, currency),
  };
}

const financePoint = (point: FinanceAnswer['series'][number]): FinancePointBody => ({
  day: point.day,
  gmvWithTax: point.gmvWithTax.toString(),
  gmvWithoutTax: point.gmvWithoutTax.toString(),
  refundedWithTax: point.refundedWithTax.toString(),
});

function operationsSection(section: AdminKpisAnswer['operations']): OperationsSectionBody | null {
  if (section === null) return null;
  if (section.status === 'error') return { status: 'error' };
  const { value } = section;
  return {
    status: 'ok',
    refreshedAt: instantOf(value.refreshedAt),
    kpis: {
      sellersWithOrders: value.sellersWithOrders,
      current: { ...value.current },
      previous: { ...value.previous },
      deltas: { ...value.deltas },
      series: value.series.map((point) => ({ ...point })),
      previousSeries: value.previousSeries.map((point) => ({ ...point })),
    },
  };
}

function sameDayShareBody(share: SameDayShare): SameDayShareBody {
  switch (share.status) {
    case 'available':
      return {
        status: 'available',
        sameDay: share.sameDay,
        paid: share.paid,
        rateBp: share.rateBp,
      };
    case 'not-enough-data':
      return { status: 'not-enough-data', paid: share.paid, minimum: share.minimum };
    case 'not-available':
      return { status: 'not-available', reason: share.reason, unknownMethod: share.unknownMethod };
  }
}

function ordersByStatusSection(
  section: AdminKpisAnswer['ordersByStatus'],
): OrdersByStatusSectionBody | null {
  if (section === null) return null;
  if (section.status === 'error') return { status: 'error' };
  const { counts, sameDayShare } = section.value;
  return { status: 'ok', kpis: { ...counts, sameDayShare: sameDayShareBody(sameDayShare) } };
}

function ordersByStateSection(
  section: AdminKpisAnswer['ordersByState'],
): OrdersByStateSectionBody | null {
  if (section === null) return null;
  if (section.status === 'error') return { status: 'error' };
  const { byState } = section.value;
  if (byState.status === 'not-enough-data') {
    return {
      status: 'ok',
      kpis: { status: byState.status, paid: byState.paid, minimum: byState.minimum },
    };
  }
  return {
    status: 'ok',
    kpis: {
      status: byState.status,
      paid: byState.paid,
      states: byState.states.map((row) => ({ ...row })),
      other: byState.other === null ? null : { ...byState.other },
      unknown: byState.unknown === null ? null : { ...byState.unknown },
    },
  };
}

function marketTargetSection(
  section: AdminKpisAnswer['marketTarget'],
): MarketTargetSectionBody | null {
  if (section === null) return null;
  if (section.status === 'error') return { status: 'error' };
  const { figures, timezone, currency, refreshedAt } = section.value;
  const { forecast } = figures;
  return {
    status: 'ok',
    kpis: {
      month: figures.month,
      lastMonth: figures.lastMonth,
      timezone,
      currency,
      daysInMonth: figures.daysInMonth,
      dayOfMonth: figures.dayOfMonth,
      daysLeft: figures.daysLeft,
      monthToDate: figures.monthToDate.toString(),
      lastMonthTotal: figures.lastMonthTotal.toString(),
      forecast:
        forecast.status === 'estimate'
          ? { status: forecast.status, amount: forecast.amount.toString() }
          : {
              status: forecast.status,
              daysElapsed: forecast.daysElapsed,
              minimumDays: forecast.minimumDays,
            },
      target: minorText(figures.target),
      progressBp: figures.progressBp,
      paceBp: figures.paceBp,
      toGo: minorText(figures.toGo),
      perDayToGo: minorText(figures.perDayToGo),
      refreshedAt: refreshedAt === null ? null : refreshedAt.toString(),
    },
  };
}

function sellerSignUpsSection(
  section: AdminKpisAnswer['sellerSignUps'],
): SellerSignUpsSectionBody | null {
  if (section === null) return null;
  if (section.status === 'error') return { status: 'error' };
  const { stages, startToSubmittedSeconds } = section.value.funnel;
  return {
    status: 'ok',
    kpis: { stages: stages.map((stage) => ({ ...stage })), startToSubmittedSeconds },
  };
}

function shoppingFunnelSection(
  section: AdminKpisAnswer['shoppingFunnel'],
): ShoppingFunnelSectionBody | null {
  if (section === null) return null;
  if (section.status === 'error') return { status: 'error' };
  const { funnel } = section.value;
  if (funnel.status === 'not-enough-data') return { status: 'ok', kpis: { ...funnel } };
  const step = (value: FunnelStep): FunnelStepBody => ({
    count: value.count,
    rateBp: value.rateBp,
    change: { ...value.change },
    rateChange: { ...value.rateChange },
  });
  return {
    status: 'ok',
    kpis: {
      status: funnel.status,
      viewed: step(funnel.viewed),
      carted: step(funnel.carted),
      checkedOut: step(funnel.checkedOut),
      paid: step(funnel.paid),
      recordedDays: funnel.recordedDays,
      periodDays: funnel.periodDays,
    },
  };
}

function zeroResultSearchesSection(
  section: AdminKpisAnswer['zeroResultSearches'],
): ZeroResultSearchesSectionBody | null {
  if (section === null) return null;
  if (section.status === 'error') return { status: 'error' };
  const { searches } = section.value;
  if (searches.status === 'not-enough-data') return { status: 'ok', kpis: { ...searches } };
  return {
    status: 'ok',
    kpis: {
      status: searches.status,
      queries: searches.queries.map((row) => ({
        query: row.query,
        searches: row.searches,
        searcherDays: row.searcherDays,
        days: row.days,
      })),
      recordedDays: searches.recordedDays,
      periodDays: searches.periodDays,
    },
  };
}

function discountCostSection(
  section: AdminKpisAnswer['discountCost'],
): DiscountCostSectionBody | null {
  if (section === null) return null;
  if (section.status === 'error') return { status: 'error' };
  const { cost, currency } = section.value;
  if (cost.status === 'not-enough-data') return { status: 'ok', kpis: { ...cost } };
  return {
    status: 'ok',
    kpis: {
      status: cost.status,
      orders: cost.orders,
      amount: money(cost.amount, currency),
      platformShare: money(cost.platformShare, currency),
      sellerShare: money(cost.sellerShare, currency),
      platformShareBp: cost.platformShareBp,
      gmvShareBp: cost.gmvShareBp,
      change: { ...cost.change },
      ...(cost.previousAmount === null
        ? {}
        : { previousAmount: money(cost.previousAmount, currency) }),
      byKind: cost.byKind.map((row) => ({
        kind: row.kind,
        uses: row.uses,
        amount: row.amount === null ? null : money(row.amount, currency),
        platformShare: row.platformShare === null ? null : money(row.platformShare, currency),
        shareBp: row.shareBp,
      })),
      released:
        cost.released === null
          ? null
          : { orders: cost.released.orders, amount: money(cost.released.amount, currency) },
      returned:
        cost.returned === null
          ? null
          : { orders: cost.returned.orders, amount: money(cost.returned.amount, currency) },
      refundsCounted: cost.refundsCounted,
    },
  };
}

function newBuyersSection(section: AdminKpisAnswer['newBuyers']): NewBuyersSectionBody | null {
  if (section === null) return null;
  if (section.status === 'error') return { status: 'error' };
  const { buyers, currency } = section.value;
  const effect = buyers.firstOrderDiscount;
  return {
    status: 'ok',
    kpis: {
      newBuyers: buyers.newBuyers,
      previousNewBuyers: buyers.previousNewBuyers,
      change: { ...buyers.change },
      orders: { ...buyers.orders },
      boughtAgain: { ...buyers.boughtAgain, group: { ...buyers.boughtAgain.group } },
      firstOrderDiscount:
        effect?.status === 'available'
          ? { ...effect, costPerNewBuyer: money(effect.costPerNewBuyer, currency) }
          : effect,
      friendInvites: buyers.friendInvites,
    },
  };
}

function campaignLinkSalesSection(
  section: AdminKpisAnswer['campaignLinkSales'],
): CampaignLinkSalesSectionBody | null {
  if (section === null) return null;
  if (section.status === 'error') return { status: 'error' };
  const { linkSales, currency } = section.value;
  if (linkSales.status !== 'available') {
    if (linkSales.status !== 'not-enough-data') return { status: 'ok', kpis: { ...linkSales } };
    const { status, countsLinks, none, minimum } = linkSales;
    return { status: 'ok', kpis: { status, countsLinks, none, minimum } };
  }
  const { links, rows, sales, ...rest } = linkSales;
  const nameOf = new Map<string, CampaignLinkNameBody>(links.map((link) => [link.id, link]));
  return {
    status: 'ok',
    kpis: {
      ...rest,
      sales: money(sales, currency),
      rows: rows.map((row) => ({
        source: row.source.kind,
        link: row.source.kind === 'link' ? (nameOf.get(row.source.id) ?? null) : null,
        orders: row.orders,
        sales: row.sales === null ? null : money(row.sales, currency),
      })),
    },
  };
}

const rewardsBody = (rewards: RewardsGiven | null, currency: string): RewardsGivenBody | null =>
  rewards && {
    count: rewards.count,
    amount: rewards.amount === null ? null : money(rewards.amount, currency),
  };

function friendReferralsSection(
  section: AdminKpisAnswer['friendReferrals'],
): FriendReferralsSectionBody | null {
  if (section === null) return null;
  if (section.status === 'error') return { status: 'error' };
  const { friends, currency } = section.value;
  if (friends.status === 'off') return { status: 'ok', kpis: { status: 'off' } };
  return {
    status: 'ok',
    kpis: { ...friends, rewards: rewardsBody(friends.rewards, currency) },
  };
}

function shopReferralsSection(
  section: AdminKpisAnswer['shopReferrals'],
): ShopReferralsSectionBody | null {
  if (section === null) return null;
  if (section.status === 'error') return { status: 'error' };
  const { shops, currency } = section.value;
  if (shops.status === 'off') return { status: 'ok', kpis: { status: 'off' } };
  const { goal } = shops;
  return {
    status: 'ok',
    kpis: {
      ...shops,
      goal: goal && { amount: money(goal.amount, goal.currency), days: goal.days },
      rewards: rewardsBody(shops.rewards, currency),
    },
  };
}

function pointsProgramSection(
  section: AdminKpisAnswer['pointsProgram'],
): PointsProgramSectionBody | null {
  if (section === null) return null;
  if (section.status === 'error') return { status: 'error' };
  const { points, currency } = section.value;
  if (points.status !== 'available') return { status: 'ok', kpis: { ...points } };
  const { given, used, owed, pending, ending, levels, ...rest } = points;
  const text = (value: bigint | null) => value?.toString() ?? null;
  return {
    status: 'ok',
    kpis: {
      ...rest,
      given: text(given),
      used: text(used),
      owed: owed && {
        points: owed.points.toString(),
        amount: owed.amount === null ? null : money(owed.amount, currency),
        passed: owed.passed,
      },
      pending: text(pending),
      ending: ending && { ...ending, points: text(ending.points) },
      levels: levels && levels.map((level) => ({ ...level })),
    },
  };
}

function couponsSection(section: AdminKpisAnswer['coupons']): CouponsSectionBody | null {
  if (section === null) return null;
  if (section.status === 'error') return { status: 'error' };
  const { coupons, currency, endsSoonDays } = section.value;
  if (coupons.status === 'off') return { status: 'ok', kpis: { status: 'off' } };
  const cost = (amount: bigint | null) => (amount === null ? null : money(amount, currency));
  return {
    status: 'ok',
    kpis: {
      ...coupons,
      change: { ...coupons.change },
      amount: cost(coupons.amount),
      apology:
        coupons.apology === null
          ? null
          : { uses: coupons.apology.uses, amount: cost(coupons.apology.amount) },
      now: coupons.now === null ? null : { ...coupons.now },
      endsSoonDays,
    },
  };
}

function runningDiscountsSection(
  section: AdminKpisAnswer['runningDiscounts'],
): RunningDiscountsSectionBody | null {
  if (section === null) return null;
  if (section.status === 'error') return { status: 'error' };
  const { running, rows, currency } = section.value;
  return {
    status: 'ok',
    kpis: {
      running,
      rows: rows.map(({ discount, figures }) => ({
        key: discount.key,
        source: discount.source,
        type: discount.type,
        name: discount.name,
        seller: discount.seller === null ? null : { ...discount.seller },
        payer: discount.payer,
        endsAt: discount.endsAt === null ? null : discount.endsAt.toString(),
        budget:
          discount.budget === null
            ? null
            : {
                ...discount.budget,
                amount: money(discount.budget.amount, currency),
                spent: money(discount.budget.spent, currency),
              },
        figures:
          figures.status === 'available'
            ? {
                ...figures,
                sales: figures.sales === null ? null : money(figures.sales, currency),
                cost: money(figures.cost, currency),
              }
            : { ...figures },
      })),
    },
  };
}

function deliveryCostsSection(
  section: AdminKpisAnswer['deliveryCosts'],
  costsToCheck: AdminKpisAnswer['deliveryCostsToCheck'],
): DeliveryCostsSectionBody | null {
  if (section === null) return null;
  if (section.status === 'error') return { status: 'error' };
  const { summary, currency } = section.value;
  const { figures, notInResult } = summary.tally;
  return {
    status: 'ok',
    kpis: {
      deliveries: figures.deliveries,
      result: money(figures.result, currency),
      previousResult: money(summary.previous.result, currency),
      previousDeliveries: summary.previous.deliveries,
      buyersPaid: money(figures.buyersPaid, currency),
      courierCost: money(figures.courierCost, currency),
      freeDelivery: money(figures.freeDelivery, currency),
      freeDeliveries: summary.freeDeliveries,
      averageCost: summary.averageCost === null ? null : money(summary.averageCost, currency),
      notInResult: { ...notInResult },
      history: { finished: summary.history.finished, completeFrom: summary.history.completeFrom },
      costsToCheck: costsToCheck === null ? null : { ...costsToCheck },
    },
  };
}

function guestSignUpsSection(
  section: AdminKpisAnswer['guestSignUps'],
): GuestSignUpsSectionBody | null {
  if (section === null) return null;
  if (section.status === 'error') return { status: 'error' };
  const { from, to, result } = section.value;
  const window = { from: from.toString(), to: to.toString() };
  if (result.status === 'no-data') return { status: 'ok', kpis: { status: 'no-data', ...window } };
  const { status, withForm, withoutForm, enoughGuests, minimumGuests } = result;
  return {
    status: 'ok',
    kpis: {
      status,
      ...window,
      withForm: { ...withForm },
      withoutForm: { ...withoutForm },
      enoughGuests,
      minimumGuests,
    },
  };
}

function reviewsSection(section: AdminKpisAnswer['reviews']): ReviewsSectionBody | null {
  if (section === null) return null;
  if (section.status === 'error') return { status: 'error' };
  const { reviews, period } = section.value;
  const window = {
    current: { ...period.current },
    previous: { ...period.previous },
  };
  if (reviews.status === 'off') return { status: 'ok', kpis: { status: 'off' }, period: window };
  if (reviews.status === 'not-enough-data') {
    return {
      status: 'ok',
      kpis: { status: reviews.status, minimum: reviews.minimum },
      period: window,
    };
  }
  return {
    status: 'ok',
    kpis: {
      status: reviews.status,
      reviews: reviews.reviews,
      reviewsChange: { ...reviews.reviewsChange },
      averageTimes100: reviews.averageTimes100,
      averageChangeTimes100: { ...reviews.averageChangeTimes100 },
      histogram: [...reviews.histogram],
      lowStarShareBp: reviews.lowStarShareBp,
      lowStarShareChange: { ...reviews.lowStarShareChange },
    },
    period: window,
  };
}

const minorText = (value: bigint | null): string | null =>
  value === null ? null : value.toString();
function abandonedCartsSection(
  section: AdminKpisAnswer['abandonedCarts'],
): AbandonedCartsSectionBody | null {
  if (section === null) return null;
  if (section.status === 'error') return { status: 'error' };
  const carts = section.value.abandonedCarts;
  if (carts.status === 'not-enough-data') return { status: 'ok', kpis: { ...carts } };
  return {
    status: 'ok',
    kpis: {
      status: carts.status,
      carts: carts.carts,
      approximateValue:
        carts.approximateValue === null
          ? null
          : money(carts.approximateValue.amount, carts.approximateValue.currency),
      asOfDay: carts.asOfDay,
      change: { ...carts.change },
      recordedDays: carts.recordedDays,
      periodDays: carts.periodDays,
    },
  };
}

function financeSection(section: AdminKpisAnswer['finance']): FinanceSectionBody | null {
  if (section === null) return null;
  if (section.status === 'error') return { status: 'error' };
  const { value } = section;
  return {
    status: 'ok',
    refreshedAt: instantOf(value.refreshedAt),
    kpis: {
      currency: value.currency,
      current: financeValues(value.current, value.currency),
      previous: financeValues(value.previous, value.currency),
      deltas: { ...value.deltas },
      series: value.series.map(financePoint),
      previousSeries: value.previousSeries.map(financePoint),
    },
  };
}

function topSellersSection(section: AdminKpisAnswer['topSellers']): TopSellersSectionBody | null {
  if (section === null) return null;
  if (section.status === 'error') return { status: 'error' };
  const { value } = section;
  return {
    status: 'ok',
    kpis: {
      rows: value.rows.map((row) => ({
        sellerId: row.sellerId,
        storeName: row.storeName,
        gmvWithTax: money(row.gmvWithTax, value.currency),
        ordersPaid: row.ordersPaid,
        onTimeRateBp: row.onTimeRateBp,
        refundRateBp: row.refundRateBp,
      })),
    },
  };
}

function topCategoriesSection(
  section: AdminKpisAnswer['topCategories'],
): TopCategoriesSectionBody | null {
  if (section === null) return null;
  if (section.status === 'error') return { status: 'error' };
  const { value } = section;
  return {
    status: 'ok',
    kpis: {
      rows: value.rows.map((row) => ({
        categoryId: row.categoryId,
        name: row.name,
        salesWithTax: money(row.salesWithTax, value.currency),
        previousSalesWithTax: money(row.previousSalesWithTax, value.currency),
        orders: row.orders,
      })),
      other:
        value.other === null
          ? null
          : {
              salesWithTax: money(value.other.salesWithTax, value.currency),
              previousSalesWithTax: money(value.other.previousSalesWithTax, value.currency),
            },
    },
  };
}

export function adminKpisBody(answer: AdminKpisAnswer): AdminKpisBody {
  // The period is the same in both sections; the first one that answered names it.
  const resolved = [
    answer.operations,
    answer.finance,
    answer.ordersByStatus,
    answer.ordersByState,
    answer.shoppingFunnel,
    answer.zeroResultSearches,
    answer.discountCost,
    answer.newBuyers,
    answer.runningDiscounts,
    answer.coupons,
    answer.campaignLinkSales,
    answer.friendReferrals,
    answer.shopReferrals,
    answer.pointsProgram,
    answer.deliveryCosts,
    answer.netRevenue,
    answer.commission,
    answer.sellerSignUps,
    answer.abandonedCarts,
    answer.topSellers,
    answer.topCategories,
    // `catalogue` is now, whatever the period.
    answer.highlights?.sales ?? null,
    answer.highlights?.orders ?? null,
    answer.highlights?.deliveryCosts ?? null,
    answer.highlights?.sellers ?? null,
    answer.highlights?.customers ?? null,
    answer.highlights?.marketing ?? null,
    answer.highlights?.finance ?? null,
  ].find((section) => section !== null && section.status === 'ok');
  const period = resolved && resolved.status === 'ok' ? resolved.value.period : null;
  return {
    generatedAt: answer.generatedAt.toString(),
    periodId: answer.period,
    period: period
      ? { id: period.id, current: { ...period.current }, previous: { ...period.previous } }
      : null,
    operations: operationsSection(answer.operations),
    finance: financeSection(answer.finance),
    ordersByStatus: ordersByStatusSection(answer.ordersByStatus),
    ordersByState: ordersByStateSection(answer.ordersByState),
    marketTarget: marketTargetSection(answer.marketTarget),
    shoppingFunnel: shoppingFunnelSection(answer.shoppingFunnel),
    zeroResultSearches: zeroResultSearchesSection(answer.zeroResultSearches),
    discountCost: discountCostSection(answer.discountCost),
    newBuyers: newBuyersSection(answer.newBuyers),
    runningDiscounts: runningDiscountsSection(answer.runningDiscounts),
    coupons: couponsSection(answer.coupons),
    campaignLinkSales: campaignLinkSalesSection(answer.campaignLinkSales),
    friendReferrals: friendReferralsSection(answer.friendReferrals),
    shopReferrals: shopReferralsSection(answer.shopReferrals),
    pointsProgram: pointsProgramSection(answer.pointsProgram),
    deliveryCosts: deliveryCostsSection(answer.deliveryCosts, answer.deliveryCostsToCheck),
    netRevenue: netRevenueSection(answer.netRevenue),
    commission: commissionSection(answer.commission),
    sellerSignUps: sellerSignUpsSection(answer.sellerSignUps),
    abandonedCarts: abandonedCartsSection(answer.abandonedCarts),
    reviews: reviewsSection(answer.reviews),
    guestSignUps: guestSignUpsSection(answer.guestSignUps),
    topSellers: topSellersSection(answer.topSellers),
    topCategories: topCategoriesSection(answer.topCategories),
    health:
      answer.health === null
        ? null
        : {
            uncertifiedListings: answer.health.uncertifiedListings,
            sellersAtRisk: answer.health.sellersAtRisk,
            listings: answer.health.listings,
            certificatesExpiring: answer.health.certificatesExpiring,
            payoutsOnHold:
              answer.health.payoutsOnHold === null ? null : { ...answer.health.payoutsOnHold },
            disputeRate: answer.health.disputeRate,
          },
    highlights: analyticsHighlightsBody(answer.highlights),
  };
}
