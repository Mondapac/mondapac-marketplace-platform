import { Logger } from '@nestjs/common';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Clock, Id, IdGenerator, Result } from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import type { OutboxWriter } from '../../../../platform/events/outbox-writer';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { UseCase, type AccessDeclaration, type UseCaseGate } from '../../../../platform/authz';
import { Account } from '../../domain/account';
import { AgentInvitationAcceptedAudit, SecondFactorActivatedAudit } from '../../domain/audit';
import { parseDisplayName } from '../../domain/display-name';
import { decodeBase32Secret } from '../../domain/otpauth';
import {
  checkNewPassword,
  MAX_PASSWORD_BYTES,
  type PasswordRejected,
} from '../../domain/password-policy';
import { displayRecoveryCode, type RecoveryCode } from '../../domain/recovery-code';
import { SecondFactor } from '../../domain/second-factor';
import { blockAfterFailure, reservationVerdict } from '../../domain/throttle';
import { candidateSteps, parseTotpCode } from '../../domain/totp';
import { logJoin } from '../agents/agent-join-lookup';
import type { AccountRepository } from '../ports/account.repository';
import type { AgentAccessWriter } from '../ports/agent-access.writer';
import type { CommonPasswordList } from '../ports/common-password-list';
import type { IdentityMarketPolicy } from '../ports/identity-market-policy';
import type { InvitationRepository } from '../ports/invitation.repository';
import type { PasswordHasher, PasswordHasherBusy } from '../ports/password-hasher';
import type { EnrolmentSecretTags, OpaqueTokens } from '../ports/second-factor-tokens';
import type { SecondFactorSecrets } from '../ports/second-factor-secrets';
import type { SecondFactorRepository } from '../ports/second-factor.repository';
import type { ThrottleKeys } from '../ports/session-secrets';
import type { ThrottleCounter, ThrottleRepository } from '../ports/throttle.repository';
import {
  newRecoveryCodes,
  reserveSecondFactor,
  secondFactorCounter,
  type ReservedAttempt,
} from '../second-factor/code-check';
import { acceptableAgentInvitation } from '../second-factor/invitation-lookup';
import type { FieldProblem } from './register-customer.use-case';

export interface AcceptAgentInvitationInput {
  readonly token: string;
  /**
   * The id of the account to create: chosen by the agents module and reserved on its join code
   * row before this call, so the code is redeemed only by this account. A UUID; an id already
   * used refuses the acceptance.
   */
  readonly accountId: Id<'Account'>;
  readonly displayName: string;
  readonly password: string;
  /** The secret, its tag and its expiry, as the start of the acceptance returned them. */
  readonly secret: string;
  readonly tag: string;
  readonly expiresAt: string;
  /** The first code from the app, for that secret. */
  readonly code: string;
  /** The client's origin key: the `sign-in.origin` counter. */
  readonly origin: string;
}

/** The agent account exists with an active factor and active agent access. */
export interface AcceptAgentInvitationOutput {
  readonly invitationId: Id<'Invitation'>;
  readonly accountId: Id<'Account'>;
  /** The name as identity stored it (trimmed and checked); the agents row repeats it. */
  readonly displayName: string;
  /** Shown once, here. */
  readonly recoveryCodes: readonly string[];
}

export type AcceptAgentInvitationFailure =
  | { readonly code: 'validation.failed'; readonly fields: readonly FieldProblem[] }
  | { readonly code: 'invitation.rejected' }
  /** The secret's tag does not match or its 15 minutes ended: start the join again. */
  | { readonly code: 'invitation.enrolment-expired' }
  | PasswordRejected
  | { readonly code: 'second-factor.invalid' }
  | { readonly code: 'second-factor.locked'; readonly retryAfterSeconds: number }
  | { readonly code: 'request.throttled'; readonly retryAfterSeconds: number }
  | PasswordHasherBusy
  | { readonly code: 'access.unavailable' };

export interface AcceptAgentInvitationDependencies {
  readonly unitOfWork: UnitOfWork;
  readonly accounts: AccountRepository;
  readonly invitations: InvitationRepository;
  readonly agentAccessWriter: AgentAccessWriter;
  readonly factors: SecondFactorRepository;
  readonly throttles: ThrottleRepository;
  readonly keys: ThrottleKeys;
  readonly invitationTokens: OpaqueTokens;
  readonly enrolmentTags: EnrolmentSecretTags;
  readonly secrets: SecondFactorSecrets;
  readonly hasher: PasswordHasher;
  readonly commonPasswords: CommonPasswordList;
  readonly outbox: OutboxWriter;
  readonly audit: AuditWriter;
  readonly policy: IdentityMarketPolicy;
  readonly clock: Clock;
  readonly ids: IdGenerator;
}

const REJECTED = Object.freeze({ code: 'invitation.rejected' as const });
const EXPIRED = Object.freeze({ code: 'invitation.enrolment-expired' as const });
const UNAVAILABLE = Object.freeze({ code: 'access.unavailable' as const });

/**
 * Accepts an agent invitation at the join (ADR-0045 decisions 2 to 5; agents phase 2 B1, part
 * 3b), the agent twin of `AcceptAdminInvitation` without a role. Called only by the agents module,
 * after it has checked the join code and reserved the code row for `accountId` (units do not
 * nest: that unit has committed). Rule `anonymous`: the invitation's token binds the request.
 *
 * 1. **Reservation unit**: `sign-in.origin` counted and the invitation read only through
 *    `findAgentInvitationByTokenHash` (an admin, seller-owner or staff token never matches;
 *    unusable: `invitation.rejected`, stays counted; usable: the count is given back), then the
 *    `second-factor.account` counter of the invited address (population `agent`) reserved (HF2).
 * 2. Outside any unit: the secret's tag and expiry; the password's rules against the address and
 *    the name (HF13); the first code against the presented secret (a wrong code stays counted and
 *    blocks at the limit); the password's hash.
 * 3. **Closing unit**, SERIALIZABLE: the invitation read again (agent read only) and still
 *    acceptable; the account created `active` and verified with the invited address and the id
 *    the agents module reserved (its data key with it); `identity.agent_access` granted `active`
 *    for it (the writer reads the stored account and throws unless it is an active agent
 *    account); the secret sealed, ten recovery codes hashed, the factor created `active` with the
 *    code's step spent (HF6); the invitation accepted (its address cleared). Events:
 *    `invitation-accepted.v2` and `second-factor-changed` (`activated`). Audit rows, `ANONYMOUS` bound to the invitation:
 *    `identity.agent-invitation.accepted` and `identity.second-factor.activated`. No session
 *    opens: the agent signs in on the portal.
 *
 * Every refusal of the closing unit is `invitation.rejected` (one answer for every cause).
 */
export class AcceptAgentInvitation extends UseCase<
  AcceptAgentInvitationInput,
  AcceptAgentInvitationOutput,
  AcceptAgentInvitationFailure
> {
  static override readonly access: AccessDeclaration = {
    name: 'identity.accept-agent-invitation',
    rule: { kind: 'anonymous' },
  };

  readonly #logger = new Logger('AcceptAgentInvitation');

  constructor(
    gate: UseCaseGate,
    private readonly deps: AcceptAgentInvitationDependencies,
  ) {
    super(gate);
  }

  protected async handle(
    context: CallContext,
    input: AcceptAgentInvitationInput,
  ): Promise<Result<AcceptAgentInvitationOutput, AcceptAgentInvitationFailure>> {
    const { market } = context;
    const fields: FieldProblem[] = [];
    const accountId = typeof input.accountId === 'string' ? parseId(input.accountId) : null;
    if (accountId === null || !accountId.ok) fields.push({ path: 'accountId', code: 'format' });
    const displayName = parseDisplayName(input.displayName);
    if (!displayName.ok) fields.push({ path: 'displayName', code: displayName.error.rule });
    if (
      typeof input.password !== 'string' ||
      Buffer.byteLength(input.password, 'utf8') > MAX_PASSWORD_BYTES
    ) {
      fields.push({ path: 'password', code: 'length' });
    }
    const secret = decodeBase32Secret(input.secret);
    if (secret === null) fields.push({ path: 'secret', code: 'format' });
    const expiresAt = parseInstant(input.expiresAt);
    if (expiresAt === null) fields.push({ path: 'expiresAt', code: 'format' });
    const code = parseTotpCode(input.code);
    if (code === null) fields.push({ path: 'code', code: 'format' });
    if (typeof input.tag !== 'string' || input.tag.length === 0 || input.tag.length > 128) {
      fields.push({ path: 'tag', code: 'format' });
    }
    if (
      accountId === null ||
      !accountId.ok ||
      !displayName.ok ||
      secret === null ||
      expiresAt === null ||
      code === null ||
      fields.length > 0
    ) {
      secret?.fill(0);
      return err({ code: 'validation.failed', fields });
    }
    const throttle = this.deps.policy.secondFactorThrottle(market);
    if (throttle === null) {
      secret.fill(0);
      return err(UNAVAILABLE);
    }
    try {
      return await this.accept(context, input, {
        accountId: accountId.value as Id<'Account'>,
        displayName: displayName.value,
        secret,
        expiresAt,
        code,
        throttle,
      });
    } finally {
      secret.fill(0);
    }
  }

  private async accept(
    context: CallContext,
    input: AcceptAgentInvitationInput,
    parsed: {
      readonly accountId: Id<'Account'>;
      readonly displayName: string;
      readonly secret: Uint8Array;
      readonly expiresAt: Temporal.Instant;
      readonly code: string;
      readonly throttle: NonNullable<ReturnType<IdentityMarketPolicy['secondFactorThrottle']>>;
    },
  ): Promise<Result<AcceptAgentInvitationOutput, AcceptAgentInvitationFailure>> {
    const { market } = context;
    const { unitOfWork, throttles, keys, policy } = this.deps;
    const tokenHash =
      typeof input.token === 'string' ? this.deps.invitationTokens.hashOf(input.token) : null;
    const origin: ThrottleCounter = {
      kind: 'sign-in.origin',
      keyHash: keys.origin(market, input.origin),
      accountKey: null,
      rule: policy.signInThrottles(market).origin,
    };

    // 1. The reservation unit.
    type Reserved =
      | { readonly kind: 'refused'; readonly refusal: AcceptAgentInvitationFailure }
      | {
          readonly kind: 'reserved';
          readonly invitationId: Id<'Invitation'>;
          readonly email: string;
          readonly attempt: ReservedAttempt;
        };
    let reserved: Reserved;
    try {
      const run = await unitOfWork.run(market, async (): Promise<Result<Reserved, never>> => {
        const now = this.deps.clock.now();
        const [reservation] = await throttles.reserve(market, [origin], now);
        const verdict = reservationVerdict([{ reservation: reservation!, rule: origin.rule }], now);
        if (!verdict.allowed) {
          return ok({
            kind: 'refused',
            refusal: { code: 'request.throttled', retryAfterSeconds: verdict.retryAfterSeconds },
          });
        }
        const invitation =
          tokenHash === null
            ? null
            : await this.deps.invitations.findAgentInvitationByTokenHash(market, tokenHash);
        if (!acceptableAgentInvitation(invitation, now)) {
          return ok({ kind: 'refused', refusal: REJECTED });
        }
        await throttles.release(market, [reservation!]);
        const email = invitation.state.email!.normalized;
        const counter = secondFactorCounter(keys, market, 'agent', email, parsed.throttle);
        const attempt = await reserveSecondFactor(throttles, market, counter, now);
        if (attempt.kind === 'locked') {
          return ok({
            kind: 'refused',
            refusal: { code: 'second-factor.locked', retryAfterSeconds: attempt.retryAfterSeconds },
          });
        }
        return ok({
          kind: 'reserved',
          invitationId: invitation.state.id,
          email,
          attempt: attempt.reserved,
        });
      });
      if (!run.ok) return err(UNAVAILABLE);
      reserved = run.value;
    } catch {
      this.log('identity.accept-agent-invitation.unavailable', context, {});
      return err(UNAVAILABLE);
    }
    if (reserved.kind === 'refused') {
      this.log('identity.accept-agent-invitation.refused', context, {
        reason: reserved.refusal.code,
      });
      return err(reserved.refusal);
    }
    const { invitationId, email, attempt } = reserved;

    // 2. Outside any unit: the tag, the password's rules, the code, the hash.
    const now = this.deps.clock.now();
    if (
      Temporal.Instant.compare(now, parsed.expiresAt) >= 0 ||
      !this.deps.enrolmentTags.matches(
        market,
        invitationId,
        parsed.secret,
        parsed.expiresAt,
        input.tag,
      )
    ) {
      return this.releasing(context, attempt, EXPIRED);
    }
    const checked = checkNewPassword(
      input.password,
      policy.passwordRules(market, 'agent'),
      { email, displayName: parsed.displayName },
      (comparable) => this.deps.commonPasswords.isCommon(comparable),
    );
    if (!checked.ok) return this.releasing(context, attempt, checked.error);
    const step = this.deps.secrets.matchPlain(parsed.secret, parsed.code, candidateSteps(now));
    if (step === null) {
      const blocked = await this.quietly(context, () =>
        unitOfWork.run(market, async () => {
          const until = blockAfterFailure(attempt.reservation, attempt.rule, this.deps.clock.now());
          if (until !== null) {
            await throttles.block(market, [{ reservation: attempt.reservation, until }]);
          }
          return ok(undefined);
        }),
      );
      this.log('identity.accept-agent-invitation.code-invalid', context, { invitationId });
      return err(blocked ? { code: 'second-factor.invalid' } : UNAVAILABLE);
    }
    const hashed = await this.deps.hasher.hash(input.password);
    if (!hashed.ok) return this.releasing(context, attempt, hashed.error);

    // 3. The closing unit.
    type Closed =
      | { readonly kind: 'accepted'; readonly codes: readonly RecoveryCode[] }
      | { readonly kind: 'refused' };
    let closed: Result<Closed, never>;
    try {
      closed = await unitOfWork.run(
        market,
        async (): Promise<Result<Closed, never>> => {
          const now = this.deps.clock.now();
          const refuse = async (): Promise<Result<Closed, never>> => {
            await throttles.release(market, [attempt.reservation]);
            return ok({ kind: 'refused' });
          };
          const invitation = await this.deps.invitations.findAgentInvitation(market, invitationId);
          if (!acceptableAgentInvitation(invitation, now)) return refuse();
          // An id already used is refused here, before the account's data key is created (that
          // would throw for a subject that has or had a key).
          if ((await this.deps.accounts.findById(market, parsed.accountId)) !== null) {
            return refuse();
          }
          const account = Account.acceptInvitation({
            id: parsed.accountId,
            marketId: market.marketId,
            population: 'agent',
            email: invitation.state.email!,
            displayName: parsed.displayName,
            passwordHash: hashed.value,
            now,
          });
          // An address with an agent account already: refused.
          const added = await this.deps.accounts.add(market, account);
          if (!added.ok) return refuse();
          const accountId = account.state.id;
          await this.deps.agentAccessWriter.grant(market, accountId, now);
          // The account's key exists in this unit only: sealing and hashing read it here.
          const sealed = await this.deps.secrets.seal(market, accountId, parsed.secret);
          const fresh = await newRecoveryCodes(this.deps.secrets, market, accountId);
          const factor = SecondFactor.createActive({
            id: this.deps.ids.next<'SecondFactor'>(),
            marketId: market.marketId,
            accountId,
            secretCiphertext: sealed,
            acceptedStep: step,
            recoveryCodeHashes: fresh.hashes,
            now,
          });
          await this.deps.factors.add(market, factor);
          if (!invitation.accept(accountId, now).ok) {
            throw new Error('AcceptAgentInvitation: an acceptable invitation refused acceptance');
          }
          await this.deps.invitations.save(market, invitation);
          await this.deps.outbox.append(context, [
            ...invitation.pendingEvents,
            ...factor.pendingEvents,
          ]);
          const bound = { accountId, boundSubjectId: invitationId };
          await this.deps.audit.record(
            context,
            AgentInvitationAcceptedAudit.entry(invitationId, { after: bound }),
          );
          await this.deps.audit.record(
            context,
            SecondFactorActivatedAudit.entry(factor.state.id, { after: bound }),
          );
          await throttles.release(market, [attempt.reservation]);
          return ok({ kind: 'accepted', codes: fresh.codes });
        },
        { isolation: 'serializable' },
      );
    } catch (error) {
      this.log('identity.accept-agent-invitation.closing-failed', context, { invitationId });
      await this.release(context, attempt);
      throw error;
    }
    if (!closed.ok || closed.value.kind === 'refused') {
      this.log('identity.accept-agent-invitation.refused', context, {
        invitationId,
        reason: REJECTED.code,
      });
      return err(REJECTED);
    }
    this.log('identity.accept-agent-invitation.accepted', context, {
      invitationId,
      accountId: parsed.accountId,
    });
    return ok({
      invitationId,
      accountId: parsed.accountId,
      displayName: parsed.displayName,
      recoveryCodes: closed.value.codes.map(displayRecoveryCode),
    });
  }

  /** Gives the attempt back (no code was tried) and answers `failure`. */
  private async releasing<F extends AcceptAgentInvitationFailure>(
    context: CallContext,
    attempt: ReservedAttempt,
    failure: F,
  ): Promise<Result<never, F | typeof UNAVAILABLE>> {
    return err((await this.release(context, attempt)) ? failure : UNAVAILABLE);
  }

  private release(context: CallContext, attempt: ReservedAttempt): Promise<boolean> {
    return this.quietly(context, () =>
      this.deps.unitOfWork.run(context.market, async () => {
        await this.deps.throttles.release(context.market, [attempt.reservation]);
        return ok(undefined);
      }),
    );
  }

  private async quietly(
    context: CallContext,
    run: () => Promise<Result<void, never>>,
  ): Promise<boolean> {
    try {
      return (await run()).ok;
    } catch {
      this.log('identity.accept-agent-invitation.unit-unavailable', context, {});
      return false;
    }
  }

  private log(msg: string, context: CallContext, fields: Record<string, string>): void {
    logJoin(this.#logger, msg, context, fields);
  }
}

/** An ISO 8601 instant, or null. */
function parseInstant(raw: unknown): Temporal.Instant | null {
  if (typeof raw !== 'string' || raw.length > 40) return null;
  try {
    return Temporal.Instant.from(raw);
  } catch {
    return null;
  }
}
