import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Result, Temporal } from '@mondapac/shared-kernel';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { parseDisplayName } from '../../domain/display-name';
import { encodeBase32, otpauthUri } from '../../domain/otpauth';
import {
  checkNewPassword,
  MAX_PASSWORD_BYTES,
  type PasswordRejected,
} from '../../domain/password-policy';
import { reservationVerdict } from '../../domain/throttle';
import type { CommonPasswordList } from '../ports/common-password-list';
import type { IdentityMarketPolicy } from '../ports/identity-market-policy';
import type { InvitationRepository } from '../ports/invitation.repository';
import type { EnrolmentSecretTags, OpaqueTokens } from '../ports/second-factor-tokens';
import type { SecondFactorSecrets } from '../ports/second-factor-secrets';
import type { ThrottleKeys } from '../ports/session-secrets';
import type { ThrottleCounter, ThrottleRepository } from '../ports/throttle.repository';
import {
  acceptableAdminInvitation,
  ENROLMENT_SECRET_MINUTES,
} from '../second-factor/invitation-lookup';
import type { SignInClient } from '../sign-in/sign-in-flow';
import type { FieldProblem } from './register-customer.use-case';

export interface StartAdminInvitationAcceptanceInput {
  /** The token from the fragment of the invitation's link. */
  readonly token: string;
  /**
   * The name and password of step 1 (BUG-003): checked here with the same rules as the
   * acceptance, so a refused password is answered before the secret is shown, not after the
   * first code. Not stored; the acceptance presents them again and checks them again.
   */
  readonly displayName: string;
  readonly password: string;
  readonly client: SignInClient;
}

/**
 * The first request of an admin's acceptance (identity design 3.4, HF6): a new secret, shown as
 * base32 and in the `otpauth://` URI, with its tag and expiry. Nothing is stored: the request
 * that accepts presents all three back with the first code.
 */
export interface StartAdminInvitationAcceptanceOutput {
  readonly code: 'invitation.enrolment-ready';
  readonly secret: string;
  readonly otpauthUri: string;
  readonly tag: string;
  readonly expiresAt: Temporal.Instant;
}

export type StartAdminInvitationAcceptanceFailure =
  | { readonly code: 'validation.failed'; readonly fields: readonly FieldProblem[] }
  | { readonly code: 'invitation.rejected' }
  | PasswordRejected
  | { readonly code: 'request.throttled'; readonly retryAfterSeconds: number }
  | { readonly code: 'access.unavailable' };

export interface StartAdminInvitationAcceptanceDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly invitations: InvitationRepository;
  readonly throttles: ThrottleRepository;
  readonly keys: ThrottleKeys;
  readonly invitationTokens: OpaqueTokens;
  readonly secrets: SecondFactorSecrets;
  readonly enrolmentTags: EnrolmentSecretTags;
  readonly commonPasswords: CommonPasswordList;
  readonly policy: IdentityMarketPolicy;
  readonly clock: Clock;
}

const REJECTED = Object.freeze({ code: 'invitation.rejected' as const });

/**
 * Starts the acceptance of an admin invitation (identity design 3.4, 7.1, 7.4; HF6; AC 22; slice
 * 7b). Rule `anonymous`: the invitation's token is the credential. One short unit counts the
 * request on `sign-in.origin` (HF3: token guesses are bounded per origin) and reads the
 * invitation by the hash of its token; anything but a dispatched, pending, unexpired `admin`
 * invitation with no inviter answers `invitation.rejected` and stays counted; a usable one gives
 * the count back only once the password passes the rules against the invited address and the
 * name (HF13, the same {@link checkNewPassword} as the acceptance; BUG-003): a refusal is
 * `password.rejected` with its rule and no secret, and stays counted, so probing the rules is
 * bounded by the per-origin limit. Then, outside any unit, a new 160-bit secret and its tag (HMAC under a key
 * derived from the stack secret, bound to the Market, the invitation, the secret and an expiry
 * {@link ENROLMENT_SECRET_MINUTES} minutes ahead) are returned. Nothing is stored; leaving here
 * creates nothing. The secret and the token are never logged.
 */
export class StartAdminInvitationAcceptance extends UseCase<
  StartAdminInvitationAcceptanceInput,
  StartAdminInvitationAcceptanceOutput,
  StartAdminInvitationAcceptanceFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.start-admin-invitation-acceptance',
    rule: { kind: 'anonymous' },
  };

  readonly #logger = new Logger('StartAdminInvitationAcceptance');

  constructor(
    gate: UseCaseGate,
    private readonly deps: StartAdminInvitationAcceptanceDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: StartAdminInvitationAcceptanceInput,
  ): Promise<Result<StartAdminInvitationAcceptanceOutput, StartAdminInvitationAcceptanceFailure>> {
    const { market } = context;
    const { unitOfWork, throttles, keys, policy } = this.deps;
    // Shapes first: nothing is counted for a malformed request.
    const fields: FieldProblem[] = [];
    const displayName = parseDisplayName(input.displayName);
    if (!displayName.ok) fields.push({ path: 'displayName', code: displayName.error.rule });
    if (
      typeof input.password !== 'string' ||
      Buffer.byteLength(input.password, 'utf8') > MAX_PASSWORD_BYTES
    ) {
      fields.push({ path: 'password', code: 'length' });
    }
    if (!displayName.ok || fields.length > 0) return err({ code: 'validation.failed', fields });
    const tokenHash = this.deps.invitationTokens.hashOf(input.token);
    const counter: ThrottleCounter = {
      kind: 'sign-in.origin',
      keyHash: keys.origin(market, input.client.origin),
      accountKey: null,
      rule: policy.signInThrottles(market).origin,
    };
    type Found = {
      readonly invitationId: string | null;
      readonly email: string | null;
      readonly throttled: number | null;
      readonly passwordRejected: PasswordRejected | null;
    };
    const none = { invitationId: null, email: null, passwordRejected: null };
    let found: Found;
    try {
      const run = await unitOfWork.run(market, async (): Promise<Result<Found, never>> => {
        const now = this.deps.clock.now();
        const [reservation] = await throttles.reserve(market, [counter], now);
        const verdict = reservationVerdict(
          [{ reservation: reservation!, rule: counter.rule }],
          now,
        );
        if (!verdict.allowed) {
          return ok({ ...none, throttled: verdict.retryAfterSeconds });
        }
        const invitation =
          tokenHash === null
            ? null
            : await this.deps.invitations.findByTokenHash(market, tokenHash);
        if (!acceptableAdminInvitation(invitation, now)) {
          return ok({ ...none, throttled: null });
        }
        // The password's rules, before the count is given back (Hassan, PR 1489): a refused
        // password stays counted on `sign-in.origin` like a guessed token, so a holder of the
        // invitation cannot probe the rules without bound. In-memory work only.
        const checked = checkNewPassword(
          input.password,
          policy.passwordRules(market, 'admin'),
          { email: invitation.state.email!.normalized, displayName: displayName.value },
          (comparable) => this.deps.commonPasswords.isCommon(comparable),
        );
        if (!checked.ok) return ok({ ...none, throttled: null, passwordRejected: checked.error });
        // A usable token with an acceptable password is not a guess.
        await throttles.release(market, [reservation!]);
        return ok({
          invitationId: invitation.state.id,
          email: invitation.state.email!.typed,
          throttled: null,
          passwordRejected: null,
        });
      });
      if (!run.ok) return err({ code: 'access.unavailable' });
      found = run.value;
    } catch {
      this.log('identity.invitation-acceptance.unavailable', context, {});
      return err({ code: 'access.unavailable' });
    }
    if (found.throttled !== null) {
      return err({ code: 'request.throttled', retryAfterSeconds: found.throttled });
    }
    if (found.passwordRejected !== null) {
      this.log('identity.invitation-acceptance.password-rejected', context, {
        rule: found.passwordRejected.rule,
      });
      return err(found.passwordRejected);
    }
    if (found.invitationId === null || found.email === null) {
      this.log('identity.invitation-acceptance.rejected', context, {});
      return err(REJECTED);
    }
    const invitationId = found.invitationId as Parameters<EnrolmentSecretTags['tag']>[1];
    const expiresAt = this.deps.clock.now().add({ minutes: ENROLMENT_SECRET_MINUTES });
    const secret = this.deps.secrets.newSecret();
    try {
      const output: StartAdminInvitationAcceptanceOutput = {
        code: 'invitation.enrolment-ready',
        secret: encodeBase32(secret),
        otpauthUri: otpauthUri({
          issuer: policy.mailSender(market).name,
          accountName: found.email,
          secret,
        }),
        tag: this.deps.enrolmentTags.tag(market, invitationId, secret, expiresAt),
        expiresAt,
      };
      this.log('identity.invitation-acceptance.started', context, { invitationId });
      return ok(output);
    } finally {
      secret.fill(0);
    }
  }

  /** Ids and codes only: never the token, the secret or the address (P 12.3). */
  private log(msg: string, context: CallContext, fields: Record<string, string>): void {
    this.#logger.log({
      msg,
      ...fields,
      marketId: context.market.marketId,
      correlationId: context.correlationId,
    });
  }
}
