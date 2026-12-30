import { ApiProperty } from '@nestjs/swagger';
import type { OpenDisputesView } from '../application/use-cases/view-open-disputes.use-case';
import type { OwedToSellersView } from '../application/use-cases/view-owed-to-sellers.use-case';

// Bodies of the accounting Overview's own routes (accounting PR 2.1): totals, never a seller.

class OverviewMoneyBody {
  @ApiProperty({ description: 'Minor units, as a string.' }) amountMinor!: string;
  @ApiProperty({ description: 'ISO 4217.' }) currency!: string;
}

class NextPayoutRunBody {
  @ApiProperty({ format: 'date-time' }) at!: string;
  @ApiProperty({ format: 'date', description: "The run's day in the Market's zone." }) day!: string;
  @ApiProperty({
    type: OverviewMoneyBody,
    description:
      'An estimate: what is due by the end of that day, and the payouts ready to be sent. ' +
      'Payouts that wait for approval are left out.',
  })
  needed!: OverviewMoneyBody;
}

export class OwedToSellersBody {
  @ApiProperty({ format: 'date-time', description: 'Counted at most a minute ago.' })
  countedAt!: string;
  @ApiProperty({
    type: OverviewMoneyBody,
    description: 'Ready, waiting, in payouts, held and blocked together.',
  })
  total!: OverviewMoneyBody;
  @ApiProperty({ type: OverviewMoneyBody, description: "Goes out in each seller's next payout." })
  ready!: OverviewMoneyBody;
  @ApiProperty({ type: OverviewMoneyBody, description: 'Not due by then, or not delivered.' })
  waiting!: OverviewMoneyBody;
  @ApiProperty({ type: OverviewMoneyBody, description: 'In payouts that are not sent yet.' })
  inPayouts!: OverviewMoneyBody;
  @ApiProperty({ type: OverviewMoneyBody, description: 'Stopped by a payout hold.' })
  held!: OverviewMoneyBody;
  @ApiProperty({ type: OverviewMoneyBody, description: 'Due, but the last run could not pay it.' })
  blocked!: OverviewMoneyBody;
  @ApiProperty({
    type: OverviewMoneyBody,
    description: 'What sellers owe the platform beyond their own money. Not part of the total.',
  })
  sellersOwe!: OverviewMoneyBody;
  @ApiProperty({
    type: OverviewMoneyBody,
    description:
      'Owed to sellers on paid orders that are worth more now and have a hold. It goes out in the ' +
      'first payout after the release. Not part of the total.',
  })
  notScheduled!: OverviewMoneyBody;
  @ApiProperty({
    type: NextPayoutRunBody,
    nullable: true,
    description: 'Null while no seller has a payout ahead.',
  })
  nextRun!: NextPayoutRunBody | null;
}

export function owedToSellersBody(view: OwedToSellersView): OwedToSellersBody {
  const money = (amount: bigint): OverviewMoneyBody => ({
    amountMinor: amount.toString(),
    currency: view.currency,
  });
  return {
    countedAt: view.countedAt.toString(),
    total: money(view.total),
    ready: money(view.ready),
    waiting: money(view.waiting),
    inPayouts: money(view.inPayouts),
    held: money(view.held),
    blocked: money(view.blocked),
    sellersOwe: money(view.sellersOwe),
    notScheduled: money(view.notScheduled),
    nextRun: view.nextRun && {
      at: view.nextRun.at.toString(),
      day: view.nextRun.day.toString(),
      needed: money(view.nextRun.needed),
    },
  };
}

export class OpenDisputesBody {
  @ApiProperty() count!: number;
  @ApiProperty({
    type: [OverviewMoneyBody],
    description: 'The money in dispute, per currency; at least one entry.',
  })
  amounts!: OverviewMoneyBody[];
}

export const openDisputesBody = (view: OpenDisputesView): OpenDisputesBody => ({
  count: view.count,
  amounts: view.amounts.map(({ amount, currency }) => ({
    amountMinor: amount.toString(),
    currency,
  })),
});
