import { ApiProperty } from '@nestjs/swagger';
import type { KpiSection } from '../application/use-cases/view-admin-kpis.use-case';
import {
  AHEAD_KINDS,
  type AdminAhead,
  type NextDays,
} from '../application/use-cases/view-admin-ahead.use-case';
import { PAID_WITHIN_DAYS, type MoneyToSellers } from '../../commission-payouts';
import { money, MoneyBody } from './kpi-values.dto';

export class PayoutSumBody {
  @ApiProperty({ type: MoneyBody }) amount!: MoneyBody;
  @ApiProperty({ description: 'How many payouts.' }) payouts!: number;
}

export class NextPayoutRunBody {
  @ApiProperty({ format: 'date-time' }) at!: string;
  @ApiProperty({ format: 'date', description: 'Its Market day.' }) day!: string;
  @ApiProperty({
    description:
      'Shops with a payout slot on the rest of that day. A shop with nothing to be paid is ' +
      'counted; one held back now is not.',
  })
  shops!: number;
}

export class MoneyToSellersBody {
  @ApiProperty({ enum: ['ok', 'error'], description: '`error` carries no other field.' })
  status!: string;
  @ApiProperty({
    required: false,
    type: PayoutSumBody,
    description: "The payouts of the Payouts list's Sending view.",
  })
  onItsWay?: PayoutSumBody;
  @ApiProperty({
    required: false,
    nullable: true,
    type: NextPayoutRunBody,
    description: 'Null when no payout slot is known.',
  })
  nextRun?: NextPayoutRunBody | null;
  @ApiProperty({
    required: false,
    type: PayoutSumBody,
    description: `The payouts that arrived in the ${PAID_WITHIN_DAYS} days (of 24 hours) before now.`,
  })
  paid?: PayoutSumBody;
  @ApiProperty({ required: false, format: 'date-time' }) paidSince?: string;
}

export class AheadItemBody {
  @ApiProperty({ enum: AHEAD_KINDS }) kind!: string;
  @ApiProperty({ format: 'date-time', description: 'When it starts, goes out or ends.' })
  at!: string;
  @ApiProperty({
    format: 'date',
    description:
      'The Market day it stands under: what ends at midnight stands under the day before.',
  })
  day!: string;
  @ApiProperty({
    nullable: true,
    type: String,
    description:
      "The campaign's or promotion's name as the admins wrote it; null for `certificates-end`.",
  })
  name!: string | null;
  @ApiProperty({
    nullable: true,
    type: String,
    description:
      'The campaign (also for its email or notification) or promotion to open; null for ' +
      '`certificates-end`.',
  })
  targetId!: string | null;
  @ApiProperty({
    nullable: true,
    type: Number,
    description: 'How many seller certificates end that day; null for the other kinds.',
  })
  count!: number | null;
}

export class NextDaysBody {
  @ApiProperty({ enum: ['ok', 'error'], description: '`error` carries no other field.' })
  status!: string;
  @ApiProperty({ required: false, format: 'date', description: "The Market's today." })
  from?: string;
  @ApiProperty({ required: false, format: 'date', description: 'The last day, included.' })
  to?: string;
  @ApiProperty({ required: false, type: [AheadItemBody], description: 'Earliest first.' })
  items?: AheadItemBody[];
  @ApiProperty({ required: false, description: 'How many more there are after `items`.' })
  more?: number;
  @ApiProperty({
    required: false,
    description: 'True when a part could not be read: its items are missing here.',
  })
  incomplete?: boolean;
}

export class AdminAheadBody {
  @ApiProperty({ format: 'date-time' }) generatedAt!: string;
  @ApiProperty({
    nullable: true,
    type: MoneyToSellersBody,
    description: 'Null without the key `commission-payouts.payout.view`.',
  })
  moneyToSellers!: MoneyToSellersBody | null;
  @ApiProperty({
    nullable: true,
    type: NextDaysBody,
    description: 'Null without any of its three keys.',
  })
  nextDays!: NextDaysBody | null;
}

const sectionBody = <T, Body>(
  section: KpiSection<T> | null,
  body: (value: T) => Body,
): (Body & { status: string }) | { status: string } | null =>
  section === null || section.status === 'error'
    ? section
    : { status: 'ok', ...body(section.value) };

const moneyBody = ({ currency, onItsWay, nextRun, paid, paidSince }: MoneyToSellers) => ({
  onItsWay: { amount: money(onItsWay.amount, currency), payouts: onItsWay.payouts },
  nextRun: nextRun && {
    at: nextRun.at.toString(),
    day: nextRun.day.toString(),
    shops: nextRun.shops,
  },
  paid: { amount: money(paid.amount, currency), payouts: paid.payouts },
  paidSince: paidSince.toString(),
});

const nextDaysBody = ({ from, to, items, more, incomplete }: NextDays) => ({
  from: from.toString(),
  to: to.toString(),
  items: items.map((item) => ({ ...item, at: item.at.toString(), day: item.day.toString() })),
  more,
  incomplete,
});

export const adminAheadBody = (ahead: AdminAhead): AdminAheadBody => ({
  generatedAt: ahead.generatedAt.toString(),
  moneyToSellers: sectionBody(ahead.moneyToSellers, moneyBody),
  nextDays: sectionBody(ahead.nextDays, nextDaysBody),
});
