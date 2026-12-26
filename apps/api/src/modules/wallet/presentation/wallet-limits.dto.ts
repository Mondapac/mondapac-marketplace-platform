import { ApiProperty } from '@nestjs/swagger';
import { MAX_LIMIT_REASON, MIN_LIMIT_REASON } from '../../../platform/dated-limits';
import { WALLET_LIMIT_SETTINGS } from '../domain/wallet-limits';

// Bodies of the routes of the wallet's numbers. Amounts are digit strings: minor units of the Market
// currency, days or months, by `unit`. Instants are UTC. The answers are built by platform/dated-limits.

const SETTING = { enum: [...WALLET_LIMIT_SETTINGS] };
const AMOUNT = { example: '50000' };
const INSTANT = { format: 'date-time' };
const MAYBE_INSTANT = { ...INSTANT, type: String, nullable: true };
const MAYBE_NAME = {
  type: String,
  nullable: true,
  description: 'The name of the admin; null: none, or not to be named.',
};

export class WalletLimitPendingBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty(AMOUNT) amount!: string;
  @ApiProperty() reason!: string;
  @ApiProperty(INSTANT) requestedAt!: string;
  @ApiProperty(MAYBE_NAME) requestedBy!: string | null;
  @ApiProperty(MAYBE_NAME) approvedBy!: string | null;
  @ApiProperty({ ...MAYBE_INSTANT, description: 'Null: it waits for a second admin.' })
  startsAt!: string | null;
  @ApiProperty({ description: 'False in the last minute before the start.' }) cancellable!: boolean;
  @ApiProperty({
    enum: [
      'limit.second-admin-required',
      'limit.second-admin-waiting',
      'limit.second-admin-missing',
    ],
    nullable: true,
    description: 'What stops the reader from approving it; null: nothing.',
  })
  blockedBy!: string | null;
}

export class WalletLimitBody {
  @ApiProperty(SETTING) setting!: string;
  @ApiProperty({ enum: ['money', 'days', 'months'] }) unit!: string;
  @ApiProperty({ ...AMOUNT, description: 'The amount in force.' }) amount!: string;
  @ApiProperty({ description: 'The lowest amount.' }) min!: string;
  @ApiProperty({ description: 'The highest amount.' }) max!: string;
  @ApiProperty({ enum: ['raise', 'lower', 'any', 'none'], description: 'The change that waits.' })
  waits!: string;
  @ApiProperty({ description: 'A change that waits also needs a second admin.' })
  secondAdmin!: boolean;
  @ApiProperty({ ...MAYBE_INSTANT, description: 'Null: the starting value of the Market.' })
  since!: string | null;
  @ApiProperty({
    format: 'uuid',
    type: String,
    nullable: true,
    description: 'The change in force; send it back as `followsId`.',
  })
  followsId!: string | null;
  @ApiProperty({ type: WalletLimitPendingBody, nullable: true })
  pending!: WalletLimitPendingBody | null;
}

export class WalletLimitsBody {
  @ApiProperty({ example: 'AUD' }) currency!: string;
  @ApiProperty({ type: [WalletLimitBody] }) limits!: WalletLimitBody[];
}

export class WalletLimitChangeBody {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty(SETTING) setting!: string;
  @ApiProperty({
    ...AMOUNT,
    type: String,
    nullable: true,
    description: 'The amount in force when it was asked for; null: not known any more.',
  })
  before!: string | null;
  @ApiProperty(AMOUNT) amount!: string;
  @ApiProperty() reason!: string;
  @ApiProperty(INSTANT) requestedAt!: string;
  @ApiProperty(MAYBE_NAME) requestedBy!: string | null;
  @ApiProperty() needsApproval!: boolean;
  @ApiProperty(MAYBE_INSTANT) approvedAt!: string | null;
  @ApiProperty(MAYBE_NAME) approvedBy!: string | null;
  @ApiProperty(MAYBE_INSTANT) startsAt!: string | null;
  @ApiProperty(MAYBE_INSTANT) cancelledAt!: string | null;
  @ApiProperty(MAYBE_NAME) cancelledBy!: string | null;
  @ApiProperty({ type: String, nullable: true }) cancelReason!: string | null;
}

export class WalletLimitHistoryBody {
  @ApiProperty({ type: [WalletLimitChangeBody] }) changes!: WalletLimitChangeBody[];
}

const REASON = { minLength: MIN_LIMIT_REASON, maxLength: MAX_LIMIT_REASON };

export class ChangeWalletLimitRequest {
  @ApiProperty(SETTING) setting!: string;
  @ApiProperty(AMOUNT) amount!: string;
  @ApiProperty({
    format: 'uuid',
    type: String,
    nullable: true,
    description: 'The change the admin saw in force; null: the starting value.',
  })
  followsId!: string | null;
  @ApiProperty(REASON) reason!: string;
}

export class CancelWalletLimitRequest {
  @ApiProperty(REASON) reason!: string;
}
