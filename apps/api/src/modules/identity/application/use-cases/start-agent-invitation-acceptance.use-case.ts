import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, Result, Temporal } from '@mondapac/shared-kernel';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { parseDisplayName } from '../../domain/display-name';
import { encodeBase32, otpauthUri } from '../../domain/otpauth';
import {
  checkNewPassword,
  MAX_PASSWORD_BYTES,
  type PasswordRejected,
} from '../../domain/password-policy';
import {
  logJoin,
  lookUpAgentJoinInvitation,
  type AgentJoinLookupDependencies,
} from '../agents/agent-join-lookup';
import type { CommonPasswordList } from '../ports/common-password-list';
import type { EnrolmentSecretTags } from '../ports/second-factor-tokens';
import type { SecondFactorSecrets } from '../ports/second-factor-secrets';
import { ENROLMENT_SECRET_MINUTES } from '../second-factor/invitation-lookup';
import type { FieldProblem } from './register-customer.use-case';

export interface StartAgentInvitationAcceptanceInput {
  /** The token from the fragment of the agent invitation's link. */
  readonly token: string;
  /** Checked with the acceptance's rules; not stored (the acceptance presents them again). */
  readonly displayName: string;
  readonly password: string;
  /** The client's origin key: the `sign-in.origin` counter. */
  readonly origin: string;
}

/**
 * A new authenticator secret for the agent join, as base32 and in the `otpauth://` URI, with its
 * tag and expiry; and the invitation's id, so the agents module checks the join code of that
 * invitation before it hands the secret out. Nothing is stored.
 */
export interface StartAgentInvitationAcceptanceOutput {
  readonly invitationId: Id<'Invitation'>;
  readonly secret: string;
  readonly otpauthUri: string;
  readonly tag: string;
  readonly expiresAt: Temporal.Instant;
}

export type StartAgentInvitationAcceptanceFailure =
  | { readonly code: 'validation.failed'; readonly fields: readonly FieldProblem[] }
  | { readonly code: 'invitation.rejected' }
  | PasswordRejected
  | { readonly code: 'request.throttled'; readonly retryAfterSeconds: number }
  | { readonly code: 'access.unavailable' };

export interface StartAgentInvitationAcceptanceDependencies extends AgentJoinLookupDependencies {
  readonly secrets: SecondFactorSecrets;
  readonly enrolmentTags: EnrolmentSecretTags;
  readonly commonPasswords: CommonPasswordList;
  readonly clock: Clock;
}

/**
 * Starts the agent join's acceptance (ADR-0045 decisions 3 and 4; agents phase 2 B1, part 3b),
 * the agent twin of `StartAdminInvitationAcceptance`. Rule `anonymous`: the invitation's token is
 * the credential; the agents module also checks the join code before it answers. One short unit
 * counts the request on `sign-in.origin` and reads the invitation only through
 * `findAgentInvitationByTokenHash` (an admin, seller-owner or staff token never matches);
 * anything but a dispatched, pending, unexpired agent invitation answers `invitation.rejected`
 * and stays counted; a password refused by the rules against the invited address and the name
 * (HF13, the same {@link checkNewPassword} as the acceptance) answers `password.rejected` and
 * stays counted too. Then, outside any unit, a new 160-bit secret and its tag (bound to the
 * Market, the invitation, the secret and an expiry {@link ENROLMENT_SECRET_MINUTES} minutes
 * ahead). Nothing is stored. The token, the secret and the address are never logged.
 */
export class StartAgentInvitationAcceptance extends UseCase<
  StartAgentInvitationAcceptanceInput,
  StartAgentInvitationAcceptanceOutput,
  StartAgentInvitationAcceptanceFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.start-agent-invitation-acceptance',
    rule: { kind: 'anonymous' },
  };

  readonly #logger = new Logger('StartAgentInvitationAcceptance');

  constructor(
    gate: UseCaseGate,
    private readonly deps: StartAgentInvitationAcceptanceDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: StartAgentInvitationAcceptanceInput,
  ): Promise<Result<StartAgentInvitationAcceptanceOutput, StartAgentInvitationAcceptanceFailure>> {
    const { market } = context;
    const { policy } = this.deps;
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

    let found;
    try {
      found = await lookUpAgentJoinInvitation(this.deps, context, input, (invitation) => {
        // The password's rules before the count is given back (Hassan, PR 1489): a refused
        // password stays counted, so probing the rules is bounded per origin.
        const checked = checkNewPassword(
          input.password,
          policy.passwordRules(market, 'agent'),
          { email: invitation.state.email!.normalized, displayName: displayName.value },
          (comparable) => this.deps.commonPasswords.isCommon(comparable),
        );
        return checked.ok ? null : checked.error;
      });
    } catch {
      logJoin(this.#logger, 'identity.agent-invitation-acceptance.unavailable', context, {});
      return err({ code: 'access.unavailable' });
    }
    if (!found.ok) return err({ code: 'access.unavailable' });
    const value = found.value;
    if (value.kind === 'throttled') {
      return err({ code: 'request.throttled', retryAfterSeconds: value.retryAfterSeconds });
    }
    if (value.kind === 'checked') {
      logJoin(this.#logger, 'identity.agent-invitation-acceptance.password-rejected', context, {
        rule: value.refusal.rule,
      });
      return err(value.refusal);
    }
    if (value.kind === 'rejected') {
      logJoin(this.#logger, 'identity.agent-invitation-acceptance.rejected', context, {});
      return err({ code: 'invitation.rejected' });
    }
    const expiresAt = this.deps.clock.now().add({ minutes: ENROLMENT_SECRET_MINUTES });
    const secret = this.deps.secrets.newSecret();
    try {
      const output: StartAgentInvitationAcceptanceOutput = {
        invitationId: value.invitationId,
        secret: encodeBase32(secret),
        otpauthUri: otpauthUri({
          issuer: policy.mailSender(market).name,
          accountName: value.email.typed,
          secret,
        }),
        tag: this.deps.enrolmentTags.tag(market, value.invitationId, secret, expiresAt),
        expiresAt,
      };
      logJoin(this.#logger, 'identity.agent-invitation-acceptance.started', context, {
        invitationId: value.invitationId,
      });
      return ok(output);
    } finally {
      secret.fill(0);
    }
  }
}
