import { ApiProperty } from '@nestjs/swagger';
import { CHANGE_SET_KINDS, CHANGE_SET_TARGET_KINDS } from '../domain/change-set';

// The HTTP shapes of the seller assistant's change sets (phase 1), for OpenAPI only.

export class ChangeSetTargetBody {
  @ApiProperty({ enum: CHANGE_SET_TARGET_KINDS })
  kind!: string;
  @ApiProperty({ required: false, description: 'offer-price and offer-stock rows.' })
  offerId?: string;
  @ApiProperty({ required: false, description: 'draft-price and draft-stock rows.' })
  productId?: string;
  @ApiProperty()
  variantId!: string;
  @ApiProperty({ required: false, description: 'offer-stock rows: the stock location.' })
  sourceId?: string;
}

export class ChangeSetValueBody {
  @ApiProperty({ required: false, description: 'Prices: minor units as a string.' })
  amount?: string;
  @ApiProperty({ required: false, description: 'Prices: the Market currency.' })
  currency?: string;
  @ApiProperty({ required: false, description: 'Stock: a count.' })
  count?: number;
}

export class ChangeSetRowBody {
  @ApiProperty() rowNo!: number;
  @ApiProperty({ type: ChangeSetTargetBody }) target!: ChangeSetTargetBody;
  @ApiProperty({ type: ChangeSetValueBody, nullable: true, description: 'The value now, if any.' })
  before!: ChangeSetValueBody | null;
  @ApiProperty({ type: ChangeSetValueBody, description: 'The suggested value.' })
  after!: ChangeSetValueBody;
  @ApiProperty({
    nullable: true,
    description: 'The row version read with before: send it as expectedVersion when saving.',
  })
  baseVersion!: number | null;
  @ApiProperty({ nullable: true, description: 'The price list line it came from.' })
  sourceLine!: number | null;
  @ApiProperty({ description: 'A save already used this suggestion.' })
  used!: boolean;
}

export class SellerChangeSetBody {
  @ApiProperty() id!: string;
  @ApiProperty({ enum: CHANGE_SET_KINDS }) kind!: string;
  @ApiProperty({ enum: ['live', 'expired', 'discarded', 'used'] }) state!: string;
  @ApiProperty({ description: 'ISO instant.' }) createdAt!: string;
  @ApiProperty({ description: 'ISO instant: 30 minutes after createdAt.' }) expiresAt!: string;
  @ApiProperty({ type: ChangeSetRowBody, isArray: true }) rows!: ChangeSetRowBody[];
}

export class SellerChangeSetDiscardedBody {
  @ApiProperty({ enum: [true] }) discarded!: true;
}
