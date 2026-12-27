import { ApiProperty } from '@nestjs/swagger';
import { MAX_LIMIT_REASON, MIN_LIMIT_REASON } from './limit';

// Swagger bodies of the limits of a module (limit-answers.ts builds the answers). Amounts are digit
// strings: minor units of `currency` for the unit `money`, whole numbers otherwise. Instants are UTC.

const NAME = {
  type: String,
  nullable: true,
  description: 'The name of the admin; null when it cannot be read.',
} as const;
const INSTANT = { format: 'date-time' } as const;
const MAYBE_INSTANT = { format: 'date-time', type: String, nullable: true } as const;
const REASON = { minLength: MIN_LIMIT_REASON, maxLength: MAX_LIMIT_REASON } as const;

export class LimitPendingDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() amount!: string;
  @ApiProperty() reason!: string;
  @ApiProperty(INSTANT) requestedAt!: string;
  @ApiProperty(NAME) requestedBy!: string | null;
  @ApiProperty(NAME) approvedBy!: string | null;
  @ApiProperty({ ...MAYBE_INSTANT, description: 'Null: it waits for a second admin.' })
  startsAt!: string | null;
  @ApiProperty({ description: 'False from a minute before its start.' }) cancellable!: boolean;
  @ApiProperty({
    enum: [
      'limit.second-admin-required',
      'limit.second-admin-waiting',
      'limit.second-admin-missing',
      'access.unavailable',
    ],
    nullable: true,
    description:
      'What stops you from approving it; null: nothing. access.unavailable: who counts as a second ' +
      'admin could not be read.',
  })
  blockedBy!: string | null;
}

export class LimitDto {
  @ApiProperty() setting!: string;
  @ApiProperty({ enum: ['money', 'days', 'months', 'points', 'bps', 'count'] }) unit!: string;
  @ApiProperty({ description: 'The amount in force.' }) amount!: string;
  @ApiProperty({ description: 'The lowest amount the platform allows.' }) min!: string;
  @ApiProperty({ description: 'The highest amount the platform allows.' }) max!: string;
  @ApiProperty({
    enum: ['raise', 'lower', 'any', 'none'],
    description: 'The changes that start 72 hours after the decision; any other starts at once.',
  })
  waits!: string;
  @ApiProperty({ description: 'A change that waits also needs a second admin.' })
  secondAdmin!: boolean;
  @ApiProperty({ ...MAYBE_INSTANT, description: 'Null: the starting value of the Market.' })
  since!: string | null;
  @ApiProperty({
    format: 'uuid',
    type: String,
    nullable: true,
    description: 'The change in force; send it back as followsId.',
  })
  followsId!: string | null;
  @ApiProperty({ type: LimitPendingDto, nullable: true }) pending!: LimitPendingDto | null;
}

export class LimitsDto {
  @ApiProperty({ description: 'The Market currency (ISO 4217).' }) currency!: string;
  @ApiProperty({ type: [LimitDto] }) limits!: LimitDto[];
}

export class LimitChangeDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty() setting!: string;
  @ApiProperty({ description: 'The amount in force when the change was asked for.' })
  before!: string;
  @ApiProperty() amount!: string;
  @ApiProperty() reason!: string;
  @ApiProperty(INSTANT) requestedAt!: string;
  @ApiProperty(NAME) requestedBy!: string | null;
  @ApiProperty() needsApproval!: boolean;
  @ApiProperty(MAYBE_INSTANT) approvedAt!: string | null;
  @ApiProperty(NAME) approvedBy!: string | null;
  @ApiProperty(MAYBE_INSTANT) startsAt!: string | null;
  @ApiProperty(MAYBE_INSTANT) cancelledAt!: string | null;
  @ApiProperty(NAME) cancelledBy!: string | null;
  @ApiProperty({ type: String, nullable: true }) cancelReason!: string | null;
}

export class LimitHistoryDto {
  @ApiProperty({ type: [LimitChangeDto], description: 'The latest 100 changes, newest first.' })
  changes!: LimitChangeDto[];
}

export class LimitChangeRequest {
  @ApiProperty() setting!: string;
  @ApiProperty({ example: '1500', description: 'Digits only, within the limit of the setting.' })
  amount!: string;
  @ApiProperty({
    format: 'uuid',
    type: String,
    nullable: true,
    description: 'The change you saw in force; null for the starting value.',
  })
  followsId!: string | null;
  @ApiProperty(REASON) reason!: string;
}

export class LimitCancelRequest {
  @ApiProperty(REASON) reason!: string;
}

export class LimitDecidedDto {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ ...MAYBE_INSTANT, description: 'Null: it waits for a second admin.' })
  startsAt!: string | null;
}
