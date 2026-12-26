import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class SellerSignUpCodeRequest {
  @ApiProperty({
    description:
      "The person's display name: 1 to 100 characters after trimming. Personal data: never logged.",
    maxLength: 100,
    example: 'Amina Rahman',
  })
  displayName!: string;

  @ApiProperty({
    description: 'The address to send the code to',
    maxLength: 254,
    example: 'owner@example.com',
  })
  email!: string;
}

/** The one answer for every address (ADR-0071 decision 6). */
export class SellerSignUpCodeSent {
  @ApiProperty({ enum: ['seller-sign-up.code-sent'] })
  code!: 'seller-sign-up.code-sent';

  @ApiProperty({
    description:
      "For the URL fragment of the seller panel's code page only. It works once, until the code ends.",
  })
  reference!: string;

  @ApiProperty({ description: 'How long the code and the reference work, in seconds' })
  expiresInSeconds!: number;

  @ApiProperty({ description: 'The shortest wait before a new code, in seconds' })
  resendAfterSeconds!: number;
}

export class SellerSignUpOpenRequest {
  @ApiProperty({ description: 'The reference from the URL fragment' })
  reference!: string;
}

export class SellerSignUpOpened {
  @ApiProperty({ enum: ['seller-sign-up.opened'] })
  code!: 'seller-sign-up.opened';

  @ApiProperty({ description: 'The address the code was sent to, as typed' })
  email!: string;

  @ApiProperty({ description: 'Seconds the code still works' })
  expiresInSeconds!: number;

  @ApiProperty({ description: 'Seconds until a new code may be asked for; 0 when it may now' })
  resendAfterSeconds!: number;
}

export class SellerSignUpCodeResent {
  @ApiProperty({ enum: ['seller-sign-up.code-sent'] })
  code!: 'seller-sign-up.code-sent';

  @ApiProperty({ description: 'How long the code works, in seconds' })
  expiresInSeconds!: number;

  @ApiProperty({ description: 'The shortest wait before a new code, in seconds' })
  resendAfterSeconds!: number;
}

export class SellerSignUpCodeVerifyRequest {
  @ApiProperty({ description: 'The six digits from the mail; spaces and dashes are ignored' })
  code!: string;
}

/**
 * The correct code. `password-required`: show the password step and call `sign-up/code/password`
 * within `windowSeconds`. `account-exists`: the address has a confirmed seller account, which is not
 * changed; show the way to sign in.
 */
export class SellerSignUpCodeVerified {
  @ApiProperty({ enum: ['password-required', 'account-exists'] })
  code!: 'password-required' | 'account-exists';

  @ApiPropertyOptional({ description: 'password-required only: the address as typed' })
  email?: string;

  @ApiPropertyOptional({ description: 'password-required only: seconds left for the password' })
  windowSeconds?: number;
}

export class SellerSignUpPasswordRequest {
  @ApiProperty({
    description:
      "The new password, within the Market's rules (GET identity/seller/sign-up); containing " +
      'neither the email nor the name; not a common password. Never trimmed, logged or echoed.',
    format: 'password',
  })
  password!: string;
}
