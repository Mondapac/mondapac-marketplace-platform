import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { PAGE_LANGUAGES, type PageLanguage } from '../domain/page-language';
import { PAGE_LANGUAGE_DESCRIPTION } from './page-language.request';

/**
 * The body that confirms a customer's email (identity design 3.2, 6.3, 6.7 option B): the token
 * from the link's fragment and the account's password. A correct password confirms the email
 * and signs in.
 */
export class CustomerConfirmEmailRequest {
  @ApiProperty({
    description:
      "The token from the fragment of the mail's link (never in a URL the server sees). Never " +
      'logged or echoed.',
    example: 'ml1_…',
  })
  token!: string;

  @ApiProperty({
    description:
      'The password of the account, at most 1024 bytes. Never trimmed, logged or echoed.',
    format: 'password',
  })
  password!: string;
}

/** The body that asks for a new verification mail (`ux.md` A3 "Send it again", A4). */
export class CustomerVerificationEmailRequest {
  @ApiProperty({ description: 'The sign-in email of the customer account.', maxLength: 254 })
  email!: string;

  @ApiPropertyOptional({ enum: PAGE_LANGUAGES, description: PAGE_LANGUAGE_DESCRIPTION })
  language?: PageLanguage;
}

/** The answer for every address, whether or not a mail goes (AC 21). */
export class CustomerVerificationEmailAccepted {
  @ApiProperty({ enum: ['verification-resend.accepted'] })
  code!: 'verification-resend.accepted';
}

/**
 * The body that confirms a sign-in email an admin changed (customers admin email change): the
 * token from the fragment of the link mailed to the new address and the account's password.
 */
export class CustomerConfirmEmailChangeRequest {
  @ApiProperty({
    description:
      "The token from the fragment of the mail's link (never in a URL the server sees). Never " +
      'logged or echoed.',
    example: 'ml1_…',
  })
  token!: string;

  @ApiProperty({
    description:
      'The password of the account, at most 1024 bytes. Never trimmed, logged or echoed.',
    format: 'password',
  })
  password!: string;
}

/** The change is confirmed; no session is opened: the customer signs in with the new address. */
export class CustomerEmailChangeConfirmed {
  @ApiProperty({ enum: ['email-change.confirmed'] })
  code!: 'email-change.confirmed';
}
