import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { SellerSessionActingAs } from './seller-panel.dto';

/**
 * The body of a seller sign-up (identity design 3.1, 6.5, 6.7; `ux.md` A2, F4 step 1): name,
 * email and password.
 */
export class SellerSignUpRequest {
  @ApiProperty({
    description:
      "The person's display name: 1 to 100 characters after trimming, with no control or " +
      'bidi characters and no URL-like text. Personal data: never logged.',
    maxLength: 100,
    example: 'Amina Rahman',
  })
  displayName!: string;

  @ApiProperty({
    description:
      'The sign-in email. Trimmed; compared without case and in Unicode NFC, per Market and ' +
      'account type: a customer account with the same email is separate.',
    maxLength: 254,
    example: 'owner@example.com',
  })
  email!: string;

  @ApiProperty({
    description:
      "The new password: within the Market's length limits, counted in characters after " +
      'Unicode NFKC; at most 1024 bytes; containing neither the email nor the name; not a ' +
      'common password. Never trimmed, logged or echoed.',
    format: 'password',
  })
  password!: string;
}

/** The body of a seller-side sign-in (identity design 6.1, 6.3). */
export class SellerSignInRequest {
  @ApiProperty({ description: 'The sign-in email of the seller-side account.', maxLength: 254 })
  email!: string;

  @ApiProperty({
    description: 'The password, at most 1024 bytes. Never trimmed, logged or echoed.',
    format: 'password',
  })
  password!: string;

  @ApiPropertyOptional({
    description:
      '"Keep me signed in" (default false): the session lasts 14 days idle and 30 days in all, ' +
      'in a cookie that outlives the browser. Otherwise 12 hours idle and 24 in all, in a ' +
      "cookie that ends with the browser. Values are the Market's.",
    default: false,
  })
  keepSignedIn?: boolean;
}

/**
 * A seller-side password step that asks for a code (the account has an active second factor,
 * optional at launch): no session yet. The token is not a credential; it works for a few minutes
 * and a few attempts.
 */
export class SellerSecondFactorRequired {
  @ApiProperty({ enum: ['second-factor-required'] })
  code!: 'second-factor-required';

  @ApiProperty({ description: 'The challenge token, posted back with the code.', example: 'mc1_…' })
  challengeToken!: string;

  @ApiProperty({ description: "The challenge's expiry, ISO 8601 UTC." })
  expiresAt!: string;
}

/** The code step of a seller sign-in (6.3 steps 5 to 7). */
export class SellerSecondFactorRequest {
  @ApiProperty({ description: 'The token of the challenge from the password step.' })
  challengeToken!: string;

  @ApiProperty({ description: 'Six digits from the app, or a recovery code ("XXXXX-XXXXX").' })
  code!: string;

  @ApiPropertyOptional({
    description: '"Keep me signed in", asked again here: the challenge keeps no choice.',
    default: false,
  })
  keepSignedIn?: boolean;
}

/** The answer of switching the second factor off: nothing is shown. */
export class SellerSecondFactorRemoved {
  @ApiProperty({ enum: ['second-factor-removed'] })
  code!: 'second-factor-removed';
}

/** The Seller Owner's confirmation of a second-factor reset: the link's token only (`ux.md` A11). */
export class SellerSecondFactorResetConfirmRequest {
  @ApiProperty({
    description:
      "The token from the fragment of E15's link (never in a URL the server sees). Never " +
      'logged or echoed.',
    example: 'ml1_…',
  })
  token!: string;
}

/** The factor was removed; every session ended. The owner signs in with the password alone. */
export class SellerSecondFactorResetDone {
  @ApiProperty({ enum: ['second-factor.reset'] })
  code!: 'second-factor.reset';
}

/** Starting a second factor for the signed-in account: its own password (HF6). */
export class SellerEnrolmentRequest {
  @ApiProperty({
    description: 'The password of the account, at most 1024 bytes. Never logged or echoed.',
    format: 'password',
  })
  password!: string;
}

/** The body that confirms a seller-side account's email: the link's token and the password. */
export class SellerConfirmEmailRequest {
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

  @ApiPropertyOptional({ description: '"Keep me signed in", as at sign-in.', default: false })
  keepSignedIn?: boolean;
}

/** A seller-side signed-in answer. The session token travels only in the `Set-Cookie` header. */
export class SellerSignedIn {
  @ApiProperty({ enum: ['signed-in'] })
  code!: 'signed-in';

  @ApiProperty({ description: 'Send as x-csrf-token on every POST, PUT, PATCH and DELETE.' })
  csrfToken!: string;

  @ApiProperty({
    enum: ['pending', 'approved', 'rejected'],
    description:
      "The seller's access state. pending and rejected sign in to a limited session: the panel " +
      'opens the status page, and only the allow-listed requests are answered (identity design ' +
      '3.3, 5.2).',
  })
  sellerAccess!: 'pending' | 'approved' | 'rejected';
}

class SellerSessionTimes {
  @ApiProperty({ description: 'The idle timeout in seconds, counted from the last request.' })
  idleTimeoutSeconds!: number;

  @ApiProperty({ description: 'The absolute expiry, ISO 8601 UTC; never extended.' })
  absoluteExpiresAt!: string;
}

/** The actor summary of identity design 8.6 rows 2 and 9, for a seller-side account. */
export class SellerSessionSummary {
  @ApiProperty({ format: 'uuid' })
  accountId!: string;

  @ApiProperty({ enum: ['seller'] })
  population!: 'seller';

  @ApiProperty({ format: 'uuid', description: 'The seller the account works for.' })
  sellerId!: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description: "The account's role (one in Phase 2).",
  })
  roleId!: string | null;

  @ApiProperty({
    type: [String],
    description:
      "The keys the account's role grants now, sorted: every seller key for the Seller Owner; for any other role, its stored keys that the registry still declares in the seller scope.",
  })
  permissionKeys!: string[];

  @ApiProperty({ enum: ['pending', 'approved', 'rejected'] })
  sellerAccessState!: string;

  @ApiProperty()
  secondFactorActive!: boolean;

  @ApiProperty({
    type: String,
    nullable: true,
    format: 'date-time',
    description:
      'The previous successful sign-in before this session (ISO 8601 UTC), or null when the ' +
      'records no longer hold one. The time only, never an address.',
  })
  lastSignInAt!: string | null;

  @ApiProperty({ description: 'The sign-in email (personal data: shown to its owner only).' })
  email!: string;

  @ApiProperty({ description: "The person's display name (personal data)." })
  displayName!: string;

  @ApiProperty({
    type: String,
    nullable: true,
    description: "The holder's own IANA time zone, or null.",
  })
  timezone!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description: "The holder's panel language, or null.",
  })
  locale!: string | null;

  @ApiProperty({
    description:
      "The Market's IANA time zone (ADR-0005): the zone the API counts its report days in, so " +
      "the panel judges a dashboard range against the Market's today, not the seller's.",
  })
  marketTimezone!: string;

  @ApiProperty({
    type: SellerSessionActingAs,
    nullable: true,
    description:
      'Set when an admin looks at this panel ("Login as Seller", SEL-08): then the account, email ' +
      "and name are the admin's own, permissionKeys are the readable keys, and every change is " +
      'refused with access.acting-as-refused. Null for a seller.',
  })
  actingAs!: SellerSessionActingAs | null;

  @ApiProperty({ type: SellerSessionTimes })
  session!: SellerSessionTimes;

  @ApiProperty({ description: 'Send as x-csrf-token on every unsafe request of this session.' })
  csrfToken!: string;
}

/** The status page of a seller-side account (`ux.md` S1; identity design 3.3). */
export class SellerStatusBody {
  @ApiProperty({ format: 'uuid' })
  sellerId!: string;

  @ApiProperty({ enum: ['pending', 'approved', 'rejected'] })
  state!: string;

  @ApiProperty({ description: 'The instant of the latest state change, ISO 8601 UTC.' })
  stateChangedAt!: string;

  @ApiProperty({ description: 'When the account was created, ISO 8601 UTC.' })
  accountCreatedAt!: string;

  @ApiProperty({ type: String, nullable: true, description: 'When the email was confirmed.' })
  emailConfirmedAt!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      "The instant of the seller's latest access decision, ISO 8601 UTC; null before any.",
  })
  decidedAt!: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'The reason of the rejection (or suspension) the seller is in, exactly as written, for ' +
      'the Seller Owner only; null for Staff and in every other state. Personal data: show it ' +
      'as text, never as markup.',
  })
  reason!: string | null;

  @ApiProperty({
    description:
      'True when a rejected seller has used up its re-applications ("Not approved"); false ' +
      'otherwise; null (unknown) while the Market configures no re-apply limit.',
    type: Boolean,
    nullable: true,
  })
  reapplyLimitReached!: boolean | null;
}

/** Accept a seller owner's invitation (identity design 3.4; `ux.md` F8, A9; slice 9). */
export class SellerAcceptInvitationRequest {
  @ApiProperty({
    description:
      "The token from the fragment of the invitation mail's link (never in a URL the server " +
      'sees). Never logged or echoed.',
    example: 'mi1_…',
  })
  token!: string;

  @ApiProperty({
    description:
      'The new password, at most 1024 bytes, under the password rules of the Market. Never ' +
      'trimmed, logged or echoed.',
    format: 'password',
  })
  password!: string;

  @ApiProperty({
    required: false,
    description:
      'The name a team member gives (required for a team invitation; the sign-up rules of the ' +
      "display name apply). Ignored for a Seller Owner's invitation, which keeps the name the " +
      'admin gave. Never logged or echoed.',
  })
  displayName?: string;
}

export class SellerInvitationAccepted {
  @ApiProperty({
    enum: ['invitation.accepted'],
    description: 'The account exists and its email is confirmed; no session is opened: sign in.',
  })
  code!: 'invitation.accepted';
}
