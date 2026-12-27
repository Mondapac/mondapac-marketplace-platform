import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { EMAIL_CODE_SOURCES, type EmailCodeSource } from '../domain/email-sign-in-code';
import { SIGN_UP_ARMS, type SignUpArm } from '../domain/sign-up-source';
import { PAGE_LANGUAGES, type PageLanguage } from '../domain/page-language';
import { PAGE_LANGUAGE_DESCRIPTION } from './page-language.request';

export class EmailCodeStartRequest {
  @ApiProperty({ description: 'The address to send the code to', example: 'sam@example.com' })
  email!: string;

  @ApiPropertyOptional({
    enum: EMAIL_CODE_SOURCES,
    description:
      'Where on the buyer site the code is asked for; absent means other. Codes asked for in the ' +
      "sign-up popup are also counted on the popup's share of the Market's hourly cap",
  })
  source?: EmailCodeSource;

  @ApiPropertyOptional({ enum: PAGE_LANGUAGES, description: PAGE_LANGUAGE_DESCRIPTION })
  language?: PageLanguage;
}

/** The one answer for every address (design v3 section 8). */
export class EmailCodeSent {
  @ApiProperty({ enum: ['email-code.sent'] })
  code!: 'email-code.sent';

  @ApiProperty({ description: 'How long the code works, in seconds' })
  expiresInSeconds!: number;

  @ApiProperty({ description: 'The shortest wait before "Send a new code", in seconds' })
  resendAfterSeconds!: number;
}

export class EmailCodeVerifyRequest {
  @ApiProperty({ description: 'The six digits from the mail; spaces and dashes are ignored' })
  code!: string;
}

/**
 * The correct code. `signed-in`: the session cookie is set and `csrfToken` is present.
 * `welcome-required`: the address has no account yet; show the "Welcome" step and call
 * `email-code/sign-up` within `windowSeconds`.
 */
export class EmailCodeVerified {
  @ApiProperty({ enum: ['signed-in', 'welcome-required'] })
  code!: 'signed-in' | 'welcome-required';

  @ApiPropertyOptional({ description: 'signed-in only: send as x-csrf-token on unsafe requests' })
  csrfToken?: string;

  @ApiPropertyOptional({ description: 'welcome-required only: the address as typed' })
  email?: string;

  @ApiPropertyOptional({ description: 'welcome-required only: seconds left for the Welcome step' })
  windowSeconds?: number;
}

export class EmailCodeSignUpRequest {
  @ApiPropertyOptional({
    description: 'The optional first name of the Welcome step; empty or absent means none',
    nullable: true,
    type: String,
  })
  firstName?: string | null;

  @ApiPropertyOptional({
    enum: EMAIL_CODE_SOURCES,
    description: 'Where on the buyer site the account is created; needed when arm is sent',
  })
  source?: EmailCodeSource;

  @ApiPropertyOptional({
    enum: SIGN_UP_ARMS,
    description: 'The browser’s group of the sign-up popup’s comparison test; absent when in none',
  })
  arm?: SignUpArm;
}

export class EmailCodeSignedUp {
  @ApiProperty({ enum: ['signed-in'] })
  code!: 'signed-in';

  @ApiProperty({ description: 'Whether this call created the account' })
  created!: boolean;

  @ApiProperty({ description: 'Send as x-csrf-token on every POST, PUT, PATCH and DELETE.' })
  csrfToken!: string;
}
