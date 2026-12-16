import { Logger } from '@nestjs/common';
import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type { StepUpRefusal } from '../../../platform/authz';
import { AGENTS_JOIN_CODE_ISSUE_STEP_UP } from '../contracts/step-up';
import { JoinCodeClosedAudit, JoinCodeIssuedAudit, JoinCodeRevokedAudit } from '../domain/audit';
import { formatJoinCode, joinCodeStatusAt, type JoinCodeRecord } from '../domain/join-code';
import type { AgentsDependencies } from './agents-dependencies';
import { JoinCodeOpenError } from './ports/join-code.repository';

const logger = new Logger('AgentsJoinCodes');

export interface FieldIssue {
  readonly path: string;
  readonly code: string;
}

/** Every refusal of the join code use cases (the HTTP layer maps each code to a status). */
export type JoinCodeFailure =
  | { readonly code: 'validation.failed'; readonly fields: readonly FieldIssue[] }
  /** The module switch is off (Settings › Marketing › Agents): no code is issued. */
  | { readonly code: 'agents.disabled' }
  /** An open code of the same email exists: revoke it first. */
  | { readonly code: 'agents.code-open' }
  /** The Market already has an agent account with this email. */
  | { readonly code: 'agents.account-exists' }
  /** No join code with this id in the Market. */
  | { readonly code: 'agents.code-not-found' }
  /** The code is already redeemed, revoked or closed. */
  | { readonly code: 'agents.code-closed' }
  | { readonly code: 'request.throttled'; readonly retryAfterSeconds: number }
  | { readonly code: 'second-factor.required'; readonly actionKey: string }
  | { readonly code: 'second-factor.enrolment-required'; readonly actionKey: string }
  | { readonly code: 'access.unavailable' }
  | { readonly code: 'access.denied' };

export interface IssueJoinCodeInput {
  readonly email?: unknown;
  /** Basis points, 0 to the settings maximum; absent or null: the settings default at the join. */
  readonly startingRateBps?: unknown;
  /** Whole hours, 1 to the settings longest; absent or null: the settings default. */
  readonly expiresInHours?: unknown;
  /** The admin's client (`mail.origin` of the invitation mail); set by the route, never the body. */
  readonly origin: string;
}

/** What the issuing admin sees once: the code itself is never shown again. */
export interface IssuedJoinCode {
  readonly codeId: Id<'JoinCode'>;
  readonly invitationId: Id<'Invitation'>;
  /** `XXXX-XXXX-XXXX`. Secret: never logged, stored or audited. */
  readonly code: string;
  readonly expiresAt: Temporal.Instant;
  readonly startingRateBps: number | null;
}

export interface RevokeJoinCodeInput {
  readonly codeId?: unknown;
}

export interface RevokedJoinCode {
  readonly codeId: Id<'JoinCode'>;
  /** False when the invitation was no longer pending (accepted, revoked, purged) or not reached. */
  readonly invitationRevoked: boolean;
}

// ---------------------------------------------------------------------------------------------
// Shared helpers

const isActingAs = (context: CallContext): boolean => {
  const actor = context.actor;
  if (!Object.hasOwn(actor, 'actingAs')) return false;
  const marker = (actor as { readonly actingAs?: unknown }).actingAs;
  return marker !== null && marker !== undefined;
};

/** An admin session that is not acting as someone else. */
function adminAccountId(context: CallContext): Id<'Account'> | null {
  const actor = context.actor;
  if (actor.kind !== 'authenticated' || actor.population !== 'admin') return null;
  return isActingAs(context) ? null : actor.accountId;
}

function stepUpFailure(refusal: StepUpRefusal): JoinCodeFailure {
  if (
    refusal.code === 'second-factor.required' ||
    refusal.code === 'second-factor.enrolment-required'
  ) {
    return { code: refusal.code, actionKey: refusal.actionKey };
  }
  return { code: refusal.code === 'access.unavailable' ? 'access.unavailable' : 'access.denied' };
}

/** A whole number in `[min, max]`, null when absent, or `'invalid'`. */
function optionalWhole(raw: unknown, min: number, max: number): number | null | 'invalid' | 'max' {
  if (raw === undefined || raw === null) return null;
  if (!Number.isSafeInteger(raw) || (raw as number) < min) return 'invalid';
  return (raw as number) > max ? 'max' : (raw as number);
}

/** Ids and codes only: never the code, the email or an HMAC. */
function logOutcome(
  context: CallContext,
  msg: string,
  outcome: string,
  ids: Record<string, string> = {},
): void {
  logger.log({
    msg,
    outcome,
    ...ids,
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
}

/**
 * identity's revoke of a code's invitation, after the code is closed: an error is logged by class
 * name and answered false (the invitation is useless without its code and expires on its own).
 */
async function revokeInvitationQuietly(
  deps: AgentsDependencies,
  context: CallContext,
  invitationId: Id<'Invitation'>,
  msg: string,
): Promise<boolean> {
  try {
    return await deps.invitations.revoke(context, invitationId);
  } catch (error) {
    logOutcome(context, msg, 'invitation-revoke-failed', {
      invitationId,
      error: error instanceof Error ? error.name : 'unknown',
    });
    return false;
  }
}

// ---------------------------------------------------------------------------------------------
// Issue

/**
 * A senior admin issues a join code for one email (ADR-0045 decision 3; agents phase 2 B1, part
 * 3a). Rule `permissions [agents.codes.issue]` (protected); refused in an acting-as session and
 * while the module switch is off.
 *
 * Units do not nest, so two units in order (the code first, so an invitation never exists
 * without its code):
 *
 * 1. Agents' unit: the admin's fresh two-step code (`agents.join-code.issue`) is spent; the open
 *    codes of the email (its HMAC under every key) are read: an expired or dead one is closed and
 *    audited, a live or reserved one refuses (`agents.code-open`); the new code row is stored with
 *    a new invitation id, the code's HMAC and the email's HMAC under the current key, and audited.
 *    The expiry is the settings lifetime (or the admin's, up to the settings longest), never past
 *    the Market's agent invitation lifetime.
 * 2. identity's unit (its facade): the agent invitation with that id, whose mail goes to the agent
 *    portal. If identity refuses, the code is closed in a third unit and audited
 *    (`invitation-refused`), and the refusal is answered: no code is ever open without its
 *    invitation.
 *
 * The code is answered once, formatted; only its HMAC is kept.
 */
export async function issueJoinCode(
  deps: AgentsDependencies,
  context: CallContext,
  input: IssueJoinCodeInput,
): Promise<Result<IssuedJoinCode, JoinCodeFailure>> {
  const adminId = adminAccountId(context);
  if (adminId === null) return err({ code: 'access.denied' });
  const settings = await deps.settings.joinCodeSettings(context);
  if (!settings.enabled) return err({ code: 'agents.disabled' });

  const fields: FieldIssue[] = [];
  const email = typeof input?.email === 'string' ? deps.emails.normalise(input.email) : null;
  if (email === null) fields.push({ path: 'email', code: 'format' });
  const rate = optionalWhole(input?.startingRateBps, 0, settings.maxRateBps);
  if (rate === 'invalid') fields.push({ path: 'startingRateBps', code: 'type' });
  if (rate === 'max') fields.push({ path: 'startingRateBps', code: 'max' });
  const hours = optionalWhole(input?.expiresInHours, 1, settings.codeMaxTtlHours);
  if (hours === 'invalid') fields.push({ path: 'expiresInHours', code: 'type' });
  if (hours === 'max') fields.push({ path: 'expiresInHours', code: 'max' });
  if (
    fields.length > 0 ||
    email === null ||
    typeof rate === 'string' ||
    typeof hours === 'string'
  ) {
    return err({ code: 'validation.failed', fields });
  }

  const lifetimeMinutes = await deps.invitations.lifetimeMinutes(context);
  const keyId = deps.secrets.currentKeyId();
  if (lifetimeMinutes === null || keyId === null) {
    logOutcome(context, 'agents.issue-join-code', 'access.unavailable');
    return err({ code: 'access.unavailable' });
  }
  const canonical = deps.secrets.newCode();
  const codeHmac = deps.secrets.codeHmac(keyId, context.market, canonical);
  const emailHmac = deps.secrets.emailHmac(keyId, context.market, email);
  const emailHmacs = deps.secrets
    .keyIds()
    .map((id) => deps.secrets.emailHmac(id, context.market, email))
    .filter((value): value is Uint8Array => value !== null);
  if (codeHmac === null || emailHmac === null) return err({ code: 'access.unavailable' });

  const now = deps.clock.now();
  const minutes = Math.min((hours ?? settings.codeTtlHours) * 60, lifetimeMinutes);
  const record: JoinCodeRecord = {
    codeId: deps.ids.next<'JoinCode'>(),
    invitationId: deps.ids.next<'Invitation'>(),
    codeHmac,
    emailHmac,
    hmacKeyId: keyId,
    startingRateBps: rate,
    issuedBy: adminId,
    issuedAt: now,
    expiresAt: now.add({ minutes }),
    failedAttempts: 0,
    reservedUntil: null,
    reservedAccountId: null,
    redeemedAt: null,
    redeemedAccountId: null,
    closedAt: null,
    revokedAt: null,
    revokedBy: null,
  };

  let stored: Result<void, JoinCodeFailure>;
  try {
    stored = await deps.unitOfWork.run<void, JoinCodeFailure>(context.market, async () => {
      const spent = await deps.stepUp.consume(context, AGENTS_JOIN_CODE_ISSUE_STEP_UP);
      if (!spent.ok) return err(stepUpFailure(spent.error));
      for (const open of await deps.joinCodes.openForEmail(context.market, emailHmacs)) {
        const status = joinCodeStatusAt(open, now);
        if (status !== 'expired' && status !== 'dead') return err({ code: 'agents.code-open' });
        if (await deps.joinCodes.close(context.market, open.codeId, now)) {
          await deps.audit.record(
            context,
            JoinCodeClosedAudit.entry(open.codeId, { after: { cause: status } }),
          );
        }
      }
      await deps.joinCodes.add(context.market, record);
      await deps.audit.record(
        context,
        JoinCodeIssuedAudit.entry(record.codeId, {
          after: {
            invitationId: record.invitationId,
            expiresAt: record.expiresAt,
            startingRateBps: record.startingRateBps,
          },
        }),
      );
      return ok(undefined);
    });
  } catch (error) {
    // Two issues for one email at once: the partial unique key lets one through.
    if (!(error instanceof JoinCodeOpenError)) throw error;
    stored = err({ code: 'agents.code-open' });
  }
  if (!stored.ok) {
    logOutcome(context, 'agents.issue-join-code', stored.error.code);
    return stored;
  }

  // The code is closed when identity refuses or fails: no code stays open without its invitation.
  const closeRefused = () =>
    deps.unitOfWork.run(context.market, async () => {
      if (await deps.joinCodes.close(context.market, record.codeId, deps.clock.now())) {
        await deps.audit.record(
          context,
          JoinCodeClosedAudit.entry(record.codeId, { after: { cause: 'invitation-refused' } }),
        );
      }
      return ok(undefined);
    });
  let invited: Awaited<ReturnType<typeof deps.invitations.issue>>;
  try {
    invited = await deps.invitations.issue(context, {
      invitationId: record.invitationId,
      email: input.email as string,
      origin: input.origin,
    });
  } catch (error) {
    // The identity error is what the caller sees; a failed close is only logged (by class name).
    try {
      await closeRefused();
    } catch (closeError) {
      logOutcome(context, 'agents.issue-join-code', 'close-failed', {
        codeId: record.codeId,
        error: closeError instanceof Error ? closeError.name : 'unknown',
      });
    }
    throw error;
  }
  if (!invited.ok) {
    await closeRefused();
    const refusal = invited.error;
    logOutcome(context, 'agents.issue-join-code', `invitation:${refusal.code}`, {
      codeId: record.codeId,
    });
    switch (refusal.code) {
      case 'account.exists':
        return err({ code: 'agents.account-exists' });
      case 'invitation.already-pending':
        return err({ code: 'agents.code-open' });
      case 'request.throttled':
        return err({ code: 'request.throttled', retryAfterSeconds: refusal.retryAfterSeconds });
      case 'validation.failed':
        return err({ code: 'validation.failed', fields: [{ path: 'email', code: 'format' }] });
      case 'access.unavailable':
        return err({ code: 'access.unavailable' });
      default:
        return err({ code: 'access.denied' });
    }
  }
  // Another admin may have revoked the code while identity was issuing its invitation: then the
  // invitation goes too, and the issuing admin is told the code is closed.
  const after = await deps.unitOfWork.run(context.market, async () =>
    ok(await deps.joinCodes.findById(context.market, record.codeId)),
  );
  if (!after.ok || after.value === null || after.value.closedAt !== null) {
    await revokeInvitationQuietly(deps, context, record.invitationId, 'agents.issue-join-code');
    logOutcome(context, 'agents.issue-join-code', 'agents.code-closed', { codeId: record.codeId });
    return err({ code: 'agents.code-closed' });
  }
  logOutcome(context, 'agents.issue-join-code', 'issued', {
    codeId: record.codeId,
    invitationId: record.invitationId,
  });
  return ok({
    codeId: record.codeId,
    invitationId: record.invitationId,
    code: formatJoinCode(canonical),
    expiresAt: record.expiresAt,
    startingRateBps: record.startingRateBps,
  });
}

// ---------------------------------------------------------------------------------------------
// Revoke

/**
 * An admin revokes a join code that is not closed yet (ADR-0045 decision 3: revoking a code
 * revokes its invitation). Rule `permissions [agents.codes.issue]`; refused in an acting-as
 * session; allowed while the module is off (it only takes access away), with no two-step code.
 * The code first, in agents' unit (revoked, closed, audited), then identity's revoke of its
 * invitation in identity's unit. An invitation that is no longer pending is answered
 * `invitationRevoked: false`, the code stays revoked.
 */
export async function revokeJoinCode(
  deps: AgentsDependencies,
  context: CallContext,
  input: RevokeJoinCodeInput,
): Promise<Result<RevokedJoinCode, JoinCodeFailure>> {
  const adminId = adminAccountId(context);
  if (adminId === null) return err({ code: 'access.denied' });
  const parsed = typeof input?.codeId === 'string' ? parseId(input.codeId) : null;
  if (parsed === null || !parsed.ok) {
    return err({ code: 'validation.failed', fields: [{ path: 'codeId', code: 'format' }] });
  }
  const codeId = parsed.value as Id<'JoinCode'>;
  const revoked = await deps.unitOfWork.run<JoinCodeRecord, JoinCodeFailure>(
    context.market,
    async () => {
      const code = await deps.joinCodes.findById(context.market, codeId);
      if (code === null) return err({ code: 'agents.code-not-found' });
      const now = deps.clock.now();
      if (!(await deps.joinCodes.revoke(context.market, codeId, now, adminId))) {
        return err({ code: 'agents.code-closed' });
      }
      await deps.audit.record(
        context,
        JoinCodeRevokedAudit.entry(codeId, { after: { invitationId: code.invitationId } }),
      );
      return ok(code);
    },
  );
  if (!revoked.ok) {
    logOutcome(context, 'agents.revoke-join-code', revoked.error.code, { codeId });
    return err(revoked.error);
  }
  const invitationRevoked = await revokeInvitationQuietly(
    deps,
    context,
    revoked.value.invitationId,
    'agents.revoke-join-code',
  );
  logOutcome(context, 'agents.revoke-join-code', 'revoked', {
    codeId,
    invitationRevoked: String(invitationRevoked),
  });
  return ok({ codeId, invitationRevoked });
}
