import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { SIGN_UP_ARMS, type SignUpArm } from '../domain/sign-up-source';

export class OneTapStarted {
  @ApiProperty({ enum: ['one-tap.started'] })
  code!: 'one-tap.started';

  @ApiProperty({ description: 'Give it to Google’s window as `nonce`; good for ten minutes' })
  nonce!: string;
}

export class OneTapCredentialRequest {
  @ApiProperty({ description: 'The `credential` Google’s window gave the page, unchanged' })
  credential!: string;
}

/**
 * `signed-in`: the session cookie is set and `csrfToken` is present. `link-required`: a customer
 * account has this address and is not connected to Google; log in to it first. `confirm-needed`: no
 * account exists; show the confirm step and call `confirm` within `windowSeconds`.
 */
export class OneTapAnswer {
  @ApiProperty({ enum: ['signed-in', 'link-required', 'confirm-needed'] })
  code!: 'signed-in' | 'link-required' | 'confirm-needed';

  @ApiPropertyOptional({ description: 'signed-in only: send as x-csrf-token on unsafe requests' })
  csrfToken?: string;

  @ApiPropertyOptional({ description: 'confirm-needed only: seconds left for the confirm step' })
  windowSeconds?: number;
}

export class OneTapConfirmRequest {
  @ApiPropertyOptional({
    enum: ['other'],
    description: 'Where on the buyer site the account is created; needed when arm is sent',
  })
  source?: 'other';

  @ApiPropertyOptional({
    enum: SIGN_UP_ARMS,
    description: 'The browser’s group of the sign-up popup’s comparison test; absent when in none',
  })
  arm?: SignUpArm;
}

export class OneTapConfirmed {
  @ApiProperty({ enum: ['signed-in', 'link-required'] })
  code!: 'signed-in' | 'link-required';

  @ApiPropertyOptional({ description: 'signed-in only: whether this call created the account' })
  created?: boolean;

  @ApiPropertyOptional({ description: 'signed-in only: send as x-csrf-token on unsafe requests' })
  csrfToken?: string;
}
