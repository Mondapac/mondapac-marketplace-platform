import { ApiProperty } from '@nestjs/swagger';

export class CreditConfirmationSent {
  @ApiProperty({ enum: ['credit-confirmation.sent'] })
  code!: 'credit-confirmation.sent';

  @ApiProperty({ description: 'How long the current code still works, in seconds' })
  expiresInSeconds!: number;

  @ApiProperty({ description: 'The wait before a new code can be asked for, in seconds' })
  resendAfterSeconds!: number;
}

export class CreditConfirmationVerifyRequest {
  @ApiProperty({ description: 'The six digits from the mail; spaces and dashes are ignored' })
  code!: string;
}

export class CreditConfirmed {
  @ApiProperty({ enum: ['credit-confirmed'] })
  code!: 'credit-confirmed';
}
