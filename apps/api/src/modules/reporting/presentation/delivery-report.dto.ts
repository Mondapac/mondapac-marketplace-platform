import { ApiProperty } from '@nestjs/swagger';
import type { DeliveryReportAnswer } from '../application/use-cases/view-delivery-report.use-case';
import {
  averageOf,
  BRIDGE_ROWS,
  FREE_DELIVERY_REASONS,
  LOSS_REASONS,
  type BreakdownRow,
  type DeliveryFigures,
} from '../domain/delivery-report';
import type { DayRange, Delta } from '../domain/period';

// The body of `GET reporting/admin/delivery-report`. Every amount is a decimal string of minor
// units of the body's `currency`, tax included.

export class DeliveryReportRangeBody {
  @ApiProperty({ example: '2026-11-24', description: 'First Market day.' }) from!: string;
  @ApiProperty({ example: '2026-12-23', description: 'Last Market day (inclusive).' }) to!: string;
}

export class DeliveryReportPeriodBody {
  @ApiProperty({ enum: ['today', '7d', '30d', 'month', 'custom'] }) id!: string;
  @ApiProperty({ type: DeliveryReportRangeBody }) current!: DeliveryReportRangeBody;
  @ApiProperty({ type: DeliveryReportRangeBody, description: 'The days it is compared with.' })
  previous!: DeliveryReportRangeBody;
  @ApiProperty() days!: number;
}

export class DeliveryReportDeltaBody {
  @ApiProperty({ description: 'Change against the previous period, basis points.' }) value!: number;
  @ApiProperty({ enum: ['up', 'down', 'flat'] }) direction!: string;
  @ApiProperty({
    enum: ['ok', 'na'],
    description: '`na`: the previous period had none; show "n/a", never 0%.',
  })
  state!: string;
}

/** The figures of one breakdown row. */
export class DeliveryRowFiguresBody {
  @ApiProperty() deliveries!: number;
  @ApiProperty({ description: 'After free delivery and refunds.' }) buyersPaid!: string;
  @ApiProperty() freeDelivery!: string;
  @ApiProperty({ description: 'Courier prices, fees and other invoice charges.' })
  courierCost!: string;
  @ApiProperty({ type: String, nullable: true, description: 'Null with no delivery.' })
  averageCost!: string | null;
  @ApiProperty({ description: 'Negative when Mondapac lost money.' }) result!: string;
}

export class DeliveryTotalsBody extends DeliveryRowFiguresBody {
  @ApiProperty({ description: 'The delivery price before free delivery and refunds.' })
  price!: string;
  @ApiProperty() refunded!: string;
  @ApiProperty({ description: 'Billed on a confirmed courier invoice, else the estimate.' })
  courierPrice!: string;
  @ApiProperty({ description: 'Waiting, return and cancel fees.' }) fees!: string;
  @ApiProperty({
    description: 'Adjustments and a replaced courier on confirmed invoices; negative: money back.',
  })
  otherInvoiceCharges!: string;
  @ApiProperty({ description: 'Deliveries whose cost a confirmed courier invoice settles.' })
  confirmedDeliveries!: number;
  @ApiProperty({ description: 'The other deliveries: their cost is an estimate.' })
  estimatedDeliveries!: number;
  @ApiProperty({ description: 'Delivery money old orders credited to stores by mistake.' })
  creditedByMistake!: string;
  @ApiProperty({ description: 'Deliveries with a delivery discount.' }) freeDeliveries!: number;
  @ApiProperty({ description: 'The result with free delivery added back.' })
  resultWithoutFreeDelivery!: string;
}

export class DeliveryChangesBody {
  @ApiProperty({ type: DeliveryReportDeltaBody }) deliveries!: DeliveryReportDeltaBody;
  @ApiProperty({ type: DeliveryReportDeltaBody }) buyersPaid!: DeliveryReportDeltaBody;
  @ApiProperty({ type: DeliveryReportDeltaBody }) courierCost!: DeliveryReportDeltaBody;
  @ApiProperty({ type: DeliveryReportDeltaBody }) freeDelivery!: DeliveryReportDeltaBody;
}

export class DeliveriesNotInResultBody {
  @ApiProperty({ description: 'No courier has it yet.' }) waiting!: number;
  @ApiProperty({ description: "The courier's price could not be read, or it never answered." })
  unknown!: number;
  @ApiProperty({ description: 'Ordered before courier prices were recorded.' })
  notRecorded!: number;
  @ApiProperty({ description: 'Closed before a courier was booked: there was no delivery.' })
  notCounted!: number;
}

export class BilledNotCountedBody {
  @ApiProperty({ description: 'How many charges are in dispute.' }) charges!: number;
  @ApiProperty() amount!: string;
}

export class DeliveryHistoryBody {
  @ApiProperty({ description: 'False while older deliveries are still being added.' })
  finished!: boolean;
  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'While not finished, the first Market day the report is complete from; null when not started.',
  })
  completeFrom!: string | null;
}

export class DeliveryDayBody {
  @ApiProperty({ example: '2026-12-01', description: 'A Market day.' }) day!: string;
  @ApiProperty() deliveries!: number;
  @ApiProperty() buyersPaid!: string;
  @ApiProperty() courierCost!: string;
  @ApiProperty() result!: string;
}

export class DeliveryBridgeRowBody {
  @ApiProperty({ enum: BRIDGE_ROWS }) row!: string;
  @ApiProperty({ description: 'Signed: a cost is negative.' }) amount!: string;
}

export class DeliveryBreakdownRowBody extends DeliveryRowFiguresBody {
  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The fleet code, region code or delivery method; null when it is not known.',
  })
  key!: string | null;
}

export class DeliveryStoreRowBody extends DeliveryRowFiguresBody {
  @ApiProperty({ format: 'uuid' }) sellerId!: string;
  @ApiProperty({ type: String, nullable: true, description: 'Null when no name is known.' })
  storeName!: string | null;
}

export class DeliveryOtherStoresBody extends DeliveryRowFiguresBody {
  @ApiProperty({ description: 'How many stores the row adds up.' }) stores!: number;
}

export class DeliveryBreakdownsBody {
  @ApiProperty({ type: [DeliveryBreakdownRowBody] }) courier!: DeliveryBreakdownRowBody[];
  @ApiProperty({ type: [DeliveryBreakdownRowBody] }) state!: DeliveryBreakdownRowBody[];
  @ApiProperty({ type: [DeliveryBreakdownRowBody] }) method!: DeliveryBreakdownRowBody[];
  @ApiProperty({ type: [DeliveryStoreRowBody], description: 'The ten with the highest cost.' })
  stores!: DeliveryStoreRowBody[];
  @ApiProperty({ type: DeliveryOtherStoresBody, nullable: true, description: 'The rest.' })
  otherStores!: DeliveryOtherStoresBody | null;
}

export class FreeDeliveryReasonBody {
  @ApiProperty({
    enum: FREE_DELIVERY_REASONS,
    description:
      '`threshold`: the order was over the free delivery amount. `offer`: a code or an offer. ' +
      '`not-recorded`: ordered before the reason was kept.',
  })
  reason!: string;
  @ApiProperty() deliveries!: number;
  @ApiProperty() amount!: string;
}

export class DeliveryLossBody {
  @ApiProperty({ format: 'uuid' }) orderId!: string;
  @ApiProperty({ format: 'uuid' }) sellerOrderId!: string;
  @ApiProperty({
    type: String,
    nullable: true,
    example: 'MP-7K3D-9QXA-1',
    description: 'Null without `ordering.order.view`, or when it could not be read.',
  })
  reference!: string | null;
  @ApiProperty({ format: 'uuid' }) sellerId!: string;
  @ApiProperty({ type: String, nullable: true }) storeName!: string | null;
  @ApiProperty({ description: 'The Market day the order was paid.' }) paidDay!: string;
  @ApiProperty({ enum: LOSS_REASONS, isArray: true, description: 'The largest amount first.' })
  reasons!: string[];
  @ApiProperty() buyerPaid!: string;
  @ApiProperty() courierCost!: string;
  @ApiProperty() result!: string;
}

export class DeliveryReportBody {
  @ApiProperty({ format: 'date-time' }) generatedAt!: string;
  @ApiProperty({ type: DeliveryReportPeriodBody }) period!: DeliveryReportPeriodBody;
  @ApiProperty({ description: 'ISO 4217; every amount is in it.' }) currency!: string;
  @ApiProperty({ type: DeliveryTotalsBody }) totals!: DeliveryTotalsBody;
  @ApiProperty({ type: DeliveryRowFiguresBody, description: 'The period before.' })
  previous!: DeliveryRowFiguresBody;
  @ApiProperty({ type: DeliveryChangesBody }) changes!: DeliveryChangesBody;
  @ApiProperty({ type: DeliveriesNotInResultBody, description: 'Left out of every amount.' })
  notInResult!: DeliveriesNotInResultBody;
  @ApiProperty({
    type: BilledNotCountedBody,
    description:
      'Charges in dispute on confirmed courier invoices, left out of every amount. One that belongs ' +
      'to no known delivery counts on the day of its invoice.',
  })
  billedNotCounted!: BilledNotCountedBody;
  @ApiProperty({ type: DeliveryHistoryBody }) history!: DeliveryHistoryBody;
  @ApiProperty({ type: [DeliveryDayBody], description: 'One per Market day, oldest first.' })
  daily!: DeliveryDayBody[];
  @ApiProperty({
    type: [DeliveryBridgeRowBody],
    description: 'Where the result comes from: the rows add up to it exactly; zero rows are out.',
  })
  bridge!: DeliveryBridgeRowBody[];
  @ApiProperty({ type: DeliveryBreakdownsBody }) breakdowns!: DeliveryBreakdownsBody;
  @ApiProperty({ type: [FreeDeliveryReasonBody] }) freeDelivery!: FreeDeliveryReasonBody[];
  @ApiProperty({ type: [DeliveryLossBody], description: 'At most ten, the largest loss first.' })
  biggestLosses!: DeliveryLossBody[];
}

const rowFigures = (figures: DeliveryFigures): DeliveryRowFiguresBody => ({
  deliveries: figures.deliveries,
  buyersPaid: figures.buyersPaid.toString(),
  freeDelivery: figures.freeDelivery.toString(),
  courierCost: figures.courierCost.toString(),
  averageCost: averageOf(figures.courierCost, figures.deliveries)?.toString() ?? null,
  result: figures.result.toString(),
});

const range = ({ from, to }: DayRange): DeliveryReportRangeBody => ({ from, to });
const change = ({ value, direction, state }: Delta): DeliveryReportDeltaBody => ({
  value,
  direction,
  state,
});
const breakdown = (rows: readonly BreakdownRow<string | null>[]): DeliveryBreakdownRowBody[] =>
  rows.map(({ key, tally }) => ({ key, ...rowFigures(tally.figures) }));

export function deliveryReportBody(answer: DeliveryReportAnswer): DeliveryReportBody {
  const { period, summary, otherStores } = answer;
  const { figures, confirmed, notInResult, billedNotCounted } = summary.tally;
  const { changes, history } = summary;
  return {
    generatedAt: answer.generatedAt.toString(),
    period: {
      id: period.id,
      current: range(period.current),
      previous: range(period.previous),
      days: period.days,
    },
    currency: answer.currency,
    totals: {
      ...rowFigures(figures),
      price: figures.price.toString(),
      refunded: figures.refunded.toString(),
      courierPrice: figures.courierPrice.toString(),
      fees: figures.fees.toString(),
      otherInvoiceCharges: figures.invoiceOther.toString(),
      confirmedDeliveries: confirmed,
      estimatedDeliveries: figures.deliveries - confirmed,
      creditedByMistake: figures.creditedByMistake.toString(),
      freeDeliveries: summary.freeDeliveries,
      resultWithoutFreeDelivery: summary.resultWithoutFreeDelivery.toString(),
    },
    previous: rowFigures(summary.previous),
    changes: {
      deliveries: change(changes.deliveries),
      buyersPaid: change(changes.buyersPaid),
      courierCost: change(changes.courierCost),
      freeDelivery: change(changes.freeDelivery),
    },
    notInResult: { ...notInResult },
    billedNotCounted: {
      charges: billedNotCounted.charges,
      amount: billedNotCounted.amount.toString(),
    },
    history: { finished: history.finished, completeFrom: history.completeFrom },
    daily: answer.days.map(({ day, tally }) => ({
      day,
      deliveries: tally.figures.deliveries,
      buyersPaid: tally.figures.buyersPaid.toString(),
      courierCost: tally.figures.courierCost.toString(),
      result: tally.figures.result.toString(),
    })),
    bridge: answer.bridge.map(({ row, amount }) => ({ row, amount: amount.toString() })),
    breakdowns: {
      courier: breakdown(answer.byCourier),
      state: breakdown(answer.byState),
      method: breakdown(answer.byMethod),
      stores: answer.topStores.map((row) => ({
        sellerId: row.sellerId,
        storeName: row.storeName,
        ...rowFigures(row.figures),
      })),
      otherStores:
        otherStores === null
          ? null
          : { stores: otherStores.stores, ...rowFigures(otherStores.figures) },
    },
    freeDelivery: answer.freeDelivery.map((row) => ({
      reason: row.reason,
      deliveries: row.deliveries,
      amount: row.amount.toString(),
    })),
    biggestLosses: answer.biggestLosses.map(({ loss, storeName, reference, reasons }) => ({
      orderId: loss.orderId,
      sellerOrderId: loss.sellerOrderId,
      reference,
      sellerId: loss.sellerId,
      storeName,
      paidDay: loss.paidDay,
      reasons: [...reasons],
      buyerPaid: loss.buyerPaid.toString(),
      courierCost: loss.courierCost.toString(),
      result: loss.result.toString(),
    })),
  };
}
