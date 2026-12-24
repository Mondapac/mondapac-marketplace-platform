import { ApiProperty } from '@nestjs/swagger';

export class DeltaBody {
  @ApiProperty({ description: 'Change against the previous period, basis points.' }) value!: number;
  @ApiProperty({ enum: ['up', 'down', 'flat'] }) direction!: string;
  @ApiProperty({
    enum: ['ok', 'na'],
    description: '`na`: the base is zero or too small; show "n/a", never 0%.',
  })
  state!: string;
}

export class MoneyBody {
  @ApiProperty({ description: 'Minor units, as a string.' }) amountMinor!: string;
  @ApiProperty({ description: 'ISO 4217.' }) currency!: string;
}

export class DeliveryCostsHistoryBody {
  @ApiProperty({ description: 'False while older deliveries are still being added.' })
  finished!: boolean;
  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'While not finished, the first Market day the figures are complete from; null when not started.',
  })
  completeFrom!: string | null;
}

export const money = (amount: bigint, currency: string): MoneyBody => ({
  amountMinor: amount.toString(),
  currency,
});
