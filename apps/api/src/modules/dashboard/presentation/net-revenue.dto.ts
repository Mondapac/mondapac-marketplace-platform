import { ApiProperty } from '@nestjs/swagger';
import type { AdminKpisAnswer } from '../application/use-cases/view-admin-kpis.use-case';
import { NET_REVENUE_PARTS, type RangeCommission, type RangeNetRevenue } from '../../reporting';
import { DeltaBody, MoneyBody, money } from './kpi-values.dto';

const REASONS = ['history-not-loaded', 'ledger-not-ready', 'too-few-orders'];

export class NetRevenuePartsBody {
  @ApiProperty({ type: MoneyBody, description: 'After what refunds gave back.' })
  commission!: MoneyBody;
  @ApiProperty({ type: MoneyBody, description: 'Below 0 when deliveries cost more than paid.' })
  deliveryResult!: MoneyBody;
  @ApiProperty({ type: MoneyBody, description: 'A cost: take it off.' })
  platformDiscounts!: MoneyBody;
  @ApiProperty({
    type: MoneyBody,
    description: 'A cost: the cashback of the orders and the credits given without an order.',
  })
  cashbackAndCredits!: MoneyBody;
  @ApiProperty({ type: MoneyBody, description: 'A cost: take it off.' })
  platformRefunds!: MoneyBody;
  @ApiProperty({ type: MoneyBody, description: 'A cost: card and dispute fees.' }) fees!: MoneyBody;
  @ApiProperty({ type: MoneyBody, description: 'A cost: take it off.' }) lostDisputes!: MoneyBody;
}

export class NetRevenueLeftOutBody {
  @ApiProperty({ description: 'A cost or a fee is still to come.' }) waiting!: number;
  @ApiProperty({ description: 'A dispute is open.' }) disputed!: number;
  @ApiProperty({ description: 'A cost will never be known.' }) unknown!: number;
  @ApiProperty({ description: 'Paid before the costs were recorded.' }) notRecorded!: number;
}

export class NetRevenueCoverageBody {
  @ApiProperty({ description: 'The orders paid in the range.' }) orders!: number;
  @ApiProperty({ description: 'The orders in the amounts; the others are left out whole.' })
  counted!: number;
  @ApiProperty({ type: NetRevenueLeftOutBody }) leftOut!: NetRevenueLeftOutBody;
}

export class NetRevenueRangeBody {
  @ApiProperty({
    enum: ['complete', 'withheld'],
    description: '`withheld`: no amount at all; say why, never show 0.',
  })
  status!: string;
  @ApiProperty({
    required: false,
    enum: REASONS,
    description:
      'Only when withheld. `history-not-loaded`: the parts in `missing` are not read yet; ' +
      '`ledger-not-ready`: see `readiness`; `too-few-orders`: under 80% of the orders, or of ' +
      'their GMV, have all their costs.',
  })
  reason?: string;
  @ApiProperty({ required: false, isArray: true, enum: NET_REVENUE_PARTS })
  missing?: string[];
  @ApiProperty({
    required: false,
    type: MoneyBody,
    description:
      'Commission is without GST; the delivery result and the fees include it. Only when complete.',
  })
  total?: MoneyBody;
  @ApiProperty({ required: false, type: NetRevenuePartsBody, description: 'Only when complete.' })
  parts?: NetRevenuePartsBody;
  @ApiProperty({
    required: false,
    type: MoneyBody,
    description: 'The part of `cashbackAndCredits` given in the range without an order.',
  })
  creditsWithoutOrder?: MoneyBody;
  @ApiProperty({
    required: false,
    nullable: true,
    type: Number,
    description:
      'Net revenue ÷ GMV without GST of the counted orders, basis points; null with no sales.',
  })
  takeRateBp?: number | null;
  @ApiProperty({ type: NetRevenueCoverageBody, description: 'Also there while withheld.' })
  coverage!: NetRevenueCoverageBody;
}

export class NetRevenueDeltasBody {
  @ApiProperty({ type: DeltaBody, description: '`na` unless both ranges are complete.' })
  total!: DeltaBody;
  @ApiProperty({ type: DeltaBody, description: 'Basis points of difference.' })
  takeRateBp!: DeltaBody;
}

export class AccountFeesBody {
  @ApiProperty({
    type: MoneyBody,
    description: 'Below zero when Stripe gave back more than it took.',
  })
  amount!: MoneyBody;
  @ApiProperty({
    nullable: true,
    type: String,
    format: 'date',
    description: 'The last Market day that was read, when later days of the period were not yet.',
  })
  readUntil!: string | null;
}

export class NetRevenueKpiBody {
  @ApiProperty({
    enum: [
      'ready',
      'backfill-not-finished',
      'backfill-refused-rows',
      'days-not-matching',
      'insufficient-activity',
    ],
    description: 'Whether the seller ledger has matched the sales for a week, or why not.',
  })
  readiness!: string;
  @ApiProperty({ type: NetRevenueRangeBody }) current!: NetRevenueRangeBody;
  @ApiProperty({ type: NetRevenueRangeBody }) previous!: NetRevenueRangeBody;
  @ApiProperty({ type: NetRevenueDeltasBody }) deltas!: NetRevenueDeltasBody;
  @ApiProperty({
    nullable: true,
    type: Number,
    description:
      'Courier deliveries in the current delivery result whose cost is an estimate; null while ' +
      'the current range is withheld.',
  })
  estimatedDeliveries!: number | null;
  @ApiProperty({
    nullable: true,
    type: AccountFeesBody,
    description:
      'What Stripe billed in the current range besides the fees of payments and disputes. Not part ' +
      'of net revenue. Null while it is not known.',
  })
  accountFees!: AccountFeesBody | null;
}

export class NetRevenueSectionBody {
  @ApiProperty({ enum: ['ok', 'error'] }) status!: string;
  @ApiProperty({ required: false, type: NetRevenueKpiBody }) kpis?: NetRevenueKpiBody;
}

export class CommissionRangeBody {
  @ApiProperty({ enum: ['complete', 'withheld'] }) status!: string;
  @ApiProperty({ required: false, enum: REASONS, description: 'Only when withheld.' })
  reason?: string;
  @ApiProperty({
    required: false,
    type: MoneyBody,
    description: 'After what refunds gave back. Only when complete.',
  })
  amount?: MoneyBody;
  @ApiProperty({ description: 'The orders paid in the range.' }) orders!: number;
  @ApiProperty({ description: 'Of them, the orders whose commission is known.' }) known!: number;
}

export class CommissionKpiBody {
  @ApiProperty({ type: CommissionRangeBody }) current!: CommissionRangeBody;
  @ApiProperty({ type: CommissionRangeBody }) previous!: CommissionRangeBody;
  @ApiProperty({ type: DeltaBody, description: '`na` unless both ranges are complete.' })
  change!: DeltaBody;
}

export class CommissionSectionBody {
  @ApiProperty({ enum: ['ok', 'error'] }) status!: string;
  @ApiProperty({ required: false, type: CommissionKpiBody }) kpis?: CommissionKpiBody;
}

function rangeBody({ figure, coverage }: RangeNetRevenue, currency: string): NetRevenueRangeBody {
  const covered = { ...coverage, leftOut: { ...coverage.leftOut } };
  if (figure.status === 'withheld') {
    return {
      status: figure.status,
      reason: figure.reason,
      missing: [...figure.missing],
      coverage: covered,
    };
  }
  const { parts } = figure;
  return {
    status: figure.status,
    total: money(figure.total, currency),
    parts: {
      commission: money(parts.commission, currency),
      deliveryResult: money(parts.deliveryResult, currency),
      platformDiscounts: money(parts.platformDiscounts, currency),
      cashbackAndCredits: money(parts.cashbackAndCredits, currency),
      platformRefunds: money(parts.platformRefunds, currency),
      fees: money(parts.fees, currency),
      lostDisputes: money(parts.lostDisputes, currency),
    },
    creditsWithoutOrder: money(figure.creditsWithoutOrder, currency),
    takeRateBp: figure.takeRateBp,
    coverage: covered,
  };
}

export function netRevenueSection(
  section: AdminKpisAnswer['netRevenue'],
): NetRevenueSectionBody | null {
  if (section === null) return null;
  if (section.status === 'error') return { status: 'error' };
  const { value } = section;
  return {
    status: 'ok',
    kpis: {
      readiness: value.readiness.reason,
      current: rangeBody(value.current, value.currency),
      previous: rangeBody(value.previous, value.currency),
      deltas: { ...value.deltas },
      estimatedDeliveries: value.estimatedDeliveries,
      accountFees:
        value.accountFees === null
          ? null
          : {
              amount: money(value.accountFees.amount, value.currency),
              readUntil: value.accountFees.readUntil,
            },
    },
  };
}

function commissionRangeBody(range: RangeCommission, currency: string): CommissionRangeBody {
  const { figure, orders, known } = range;
  return figure.status === 'withheld'
    ? { status: figure.status, reason: figure.reason, orders, known }
    : { status: figure.status, amount: money(figure.amount, currency), orders, known };
}

export function commissionSection(
  section: AdminKpisAnswer['commission'],
): CommissionSectionBody | null {
  if (section === null) return null;
  if (section.status === 'error') return { status: 'error' };
  const { value } = section;
  return {
    status: 'ok',
    kpis: {
      current: commissionRangeBody(value.current, value.currency),
      previous: commissionRangeBody(value.previous, value.currency),
      change: value.change,
    },
  };
}
