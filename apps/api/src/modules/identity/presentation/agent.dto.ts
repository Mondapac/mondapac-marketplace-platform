import { ApiProperty } from '@nestjs/swagger';
import { AdminSessionTimes } from './admin.dto';

/** The body of an agent's password step (ADR-0045 decision 4; identity design 6.3 steps 1 to 5). */
export class AgentSignInRequest {
  @ApiProperty({ description: 'The sign-in email of the agent account.', maxLength: 254 })
  email!: string;

  @ApiProperty({
    description: 'The password, at most 1024 bytes. Never trimmed, logged or echoed.',
    format: 'password',
  })
  password!: string;
}

/**
 * Where a correct agent password leads: never to a session, always to the code step. With no
 * active factor the route answers the error `second-factor.not-enrolled` (nothing is mailed: an
 * agent enrols when joining).
 */
export class AgentSignInStep {
  @ApiProperty({ enum: ['second-factor-required'] })
  code!: 'second-factor-required';

  @ApiProperty({
    description:
      'The challenge token, posted back with the code. Not a credential; it works for a few ' +
      'minutes and a few attempts.',
  })
  challengeToken!: string;

  @ApiProperty({ description: "The challenge's expiry, ISO 8601 UTC." })
  expiresAt!: string;
}

/** The code step of an agent sign-in. */
export class AgentSecondFactorRequest {
  @ApiProperty({ description: 'The token of the challenge from the password step.' })
  challengeToken!: string;

  @ApiProperty({
    description:
      'Six digits from the authenticator app, or one recovery code. Never logged or echoed.',
  })
  code!: string;
}

/** A signed-in agent answer. The token travels only in `__Host-session-agent-<MARKET>`. */
export class AgentSignedIn {
  @ApiProperty({ enum: ['signed-in'] })
  code!: 'signed-in';

  @ApiProperty({ description: 'Send as x-csrf-token on every POST, PUT, PATCH and DELETE.' })
  csrfToken!: string;
}

/**
 * The signed-in agent's own summary (ADR-0045 decision 6): allowed fields only. No role, no
 * permission keys (an agent holds none), no id of another account.
 */
export class AgentSessionSummary {
  @ApiProperty({ format: 'uuid', description: "The agent's own account id." })
  accountId!: string;

  @ApiProperty({ enum: ['agent'] })
  population!: 'agent';

  @ApiProperty()
  secondFactorActive!: boolean;

  @ApiProperty({
    type: String,
    nullable: true,
    description: 'The previous successful sign-in, ISO 8601 UTC; null when none is kept.',
  })
  lastSignInAt!: string | null;

  @ApiProperty({ description: 'The sign-in email (personal data: shown to its owner only).' })
  email!: string;

  @ApiProperty({ description: "The person's display name (personal data)." })
  displayName!: string;

  @ApiProperty({ type: String, nullable: true, description: 'The own IANA time zone, if chosen.' })
  timezone!: string | null;

  @ApiProperty({ type: String, nullable: true, description: 'The panel language, if chosen.' })
  locale!: string | null;

  @ApiProperty({ description: "The Market's IANA zone, a fallback only." })
  marketTimezone!: string;

  @ApiProperty({ type: AdminSessionTimes })
  session!: AdminSessionTimes;

  @ApiProperty({ description: 'Send as x-csrf-token on every unsafe request of this session.' })
  csrfToken!: string;
}

/** The answer of the agent sign-out. */
export class AgentSignedOut {
  @ApiProperty({ enum: ['signed-out'] })
  code!: 'signed-out';
}
