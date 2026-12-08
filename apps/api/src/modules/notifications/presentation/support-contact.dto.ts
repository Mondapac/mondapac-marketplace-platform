import { ApiProperty } from '@nestjs/swagger';
import { LastChangedDto } from '../../../platform/audit/change-trail.dto';

// Bodies of the support contact routes.

export class SupportContactBody {
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'The support email address in force; null when none was ever set.',
  })
  email!: string | null;
  @ApiProperty({
    description: '0 while the Market default is in force, then 1, 2, ... per change.',
  })
  version!: number;
  @ApiProperty({
    type: LastChangedDto,
    nullable: true,
    description:
      'Who changed the address last and when; null while the Market default is in force.',
  })
  lastChanged!: LastChangedDto | null;
}

export class PublicSupportContactBody {
  @ApiProperty({
    nullable: true,
    type: String,
    description: 'The support email address in force; null when none is set.',
  })
  email!: string | null;
}

export class SetSupportContactRequest {
  @ApiProperty({ example: 'support@example.com', maxLength: 254 })
  email!: string;
  @ApiProperty({ description: 'The version the caller last read (0 for the Market default).' })
  expectedVersion!: number;
}

export class SendSupportMessageRequest {
  @ApiProperty({ maxLength: 100 })
  name!: string;
  @ApiProperty({ maxLength: 254, description: 'The address the support team replies to.' })
  email!: string;
  @ApiProperty({
    required: false,
    nullable: true,
    maxLength: 40,
    description: 'The order number, when the message is about an order (letters, digits, -).',
  })
  orderReference?: string | null;
  @ApiProperty({
    enum: ['order-problem', 'delivery', 'refund', 'account', 'certificates', 'selling', 'other'],
  })
  topic!: string;
  @ApiProperty({ minLength: 10, maxLength: 3000 })
  message!: string;
}

export class SupportMessageAccepted {
  @ApiProperty({ enum: [true] })
  sent!: true;
}
