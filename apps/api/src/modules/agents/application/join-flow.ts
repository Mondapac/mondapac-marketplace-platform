import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import { AgentJoinedAudit, JoinCodeDeadAudit } from '../domain/audit';
import { parseAgentTimeZone, type AgentRecord } from '../domain/agent';
import { AgentJoined } from '../domain/events';
import {
  JOIN_CODE_MAX_ATTEMPTS,
  joinCodeStatusAt,
  parseJoinCode,
  type JoinCodeRecord,
} from '../domain/join-code';
import type { AgentsDependencies } from './agents-dependencies';
import type { CheckedIdentifier } from './ports/agent-identifiers';
import type { AgentJoinRefusal } from './ports/agent-join';
import { AgentExistsError } from './ports/agent.repository';

const logger = new Logger('AgentsJoin');

/** How long a right code holds its row for one account while identity opens it (ADR-0045 d3). */
export const JOIN_RESERVATION_MINUTES = 10;
/** The longest link token read: identity's tokens are far shorter. */
const MAX_TOKEN_LENGTH = 512;

export interface JoinFieldIssue {
  readonly path: string;
  readonly code: string;
}

/**
 * Every refusal of the join and the redeem (the HTTP layer maps each code to a status).
 * `agents.code-rejected` is the one answer for every cause about the link or the code (ADR-0045
 * decision 3): unknown, expired, used or revoked link; wrong, dead, expired, reserved or closed
 * code; the module switched off.
 */
export type JoinFailure =
  | { readonly code: 'validation.failed'; readonly fields: readonly JoinFieldIssue[] }
  | { readonly code: 'agents.code-rejected' }
  | { readonly code: 'password.rejected'; readonly rule: string }
  | { readonly code: 'invitation.enrolment-expired' }
  | { readonly code: 'second-factor.invalid' }
  | { readonly code: 'second-factor.locked'; readonly retryAfterSeconds: number }
  | { readonly code: 'request.throttled'; readonly retryAfterSeconds: number }
  | { readonly code: 'request.busy' }
  /** Redeem: the signed-in agent already has its agents row. */
  | { readonly code: 'agents.already-joined' }
  /** Redeem: the module switch is off. */
  | { readonly code: 'agents.disabled' }
  | { readonly code: 'access.unavailable' }
  | { readonly code: 'access.denied' };

/** The profile fields of the join and the redeem, as typed. */
export interface JoinProfileInput {
  /** The Market's business identifier (AU: ABN). Personal data: never logged. */
  readonly identifier?: unknown;
  /** The agent's declaration (AU: GST-registered). */
  readonly taxRegistered?: unknown;
  /** The agent's IANA time zone, for display. */
  readonly timeZone?: unknown;
}

export interface StartJoinInput {
  readonly token?: unknown;
  readonly code?: unknown;
  readonly displayName?: unknown;
  readonly password?: unknown;
  readonly identifier?: unknown;
  /** The client's origin key; set by the route, never the body. */
  readonly origin: string;
}

/** The authenticator secret to show; the person enters its first code at the completion. */
export interface JoinStarted {
  readonly secret: string;
  readonly otpauthUri: string;
  readonly tag: string;
  readonly expiresAt: Temporal.Instant;
}

export interface CompleteJoinInput extends JoinProfileInput {
  readonly token?: unknown;
  readonly code?: unknown;
  readonly displayName?: unknown;
  readonly password?: unknown;
  readonly secret?: unknown;
  readonly tag?: unknown;
  readonly expiresAt?: unknown;
  /** The first code of the authenticator app. */
  readonly totpCode?: unknown;
  readonly origin: string;
}

export interface JoinCompleted {
  /** Shown once. Secret: never logged. */
  readonly recoveryCodes: readonly string[];
  /**
   * False when the account was opened but its agents row could not be written: the agent signs in
   * and finishes with `POST agents/me/redeem`.
   */
  readonly agentReady: boolean;
}

export interface RedeemedJoin {
  readonly agentId: Id<'Agent'>;
}

const REJECTED = Object.freeze({ code: 'agents.code-rejected' as const });
const UNAVAILABLE = Object.freeze({ code: 'access.unavailable' as const });

// ---------------------------------------------------------------------------------------------
// Shared helpers

/** Ids and codes only: never the token, a code, the name, the address or the identifier. */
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

function refusalOf(refusal: AgentJoinRefusal): JoinFailure {
  return refusal.code === 'rejected' ? REJECTED : refusal;
}

function tokenOf(raw: unknown): string | null {
  return typeof raw === 'string' && raw.length > 0 && raw.length <= MAX_TOKEN_LENGTH ? raw : null;
}

/** The identifier, the tax declaration and the zone, or the fields that failed. */
function parseProfile(
  deps: AgentsDependencies,
  context: CallContext,
  input: JoinProfileInput,
  fields: JoinFieldIssue[],
): {
  readonly identifier: CheckedIdentifier;
  readonly taxRegistered: boolean;
  readonly timeZone: string;
} | null {
  const identifier = deps.identifiers.check(context.market, input.identifier);
  if (!identifier.ok) {
    if (identifier.error === 'identifier.unavailable') return null;
    fields.push({ path: 'identifier', code: identifier.error });
  }
  if (typeof input.taxRegistered !== 'boolean')
    fields.push({ path: 'taxRegistered', code: 'type' });
  const timeZone = parseAgentTimeZone(input.timeZone);
  if (timeZone === null) fields.push({ path: 'timeZone', code: 'format' });
  if (!identifier.ok || typeof input.taxRegistered !== 'boolean' || timeZone === null) return null;
  return { identifier: identifier.value, taxRegistered: input.taxRegistered, timeZone };
}

/**
 * Checks a typed code against a locked row (ADR-0045 decision 3), inside the caller's unit: the
 * row must be open and not held by a live reservation; the code's HMAC under the row's own key is
 * compared in constant time. A wrong (or malformed) code is counted on the row in one UPDATE,
 * which closes the row at the fifth (audited `agents.join-code.dead`). Every refusal is the same
 * answer; nothing tells a wrong code from a used or dead one.
 */
async function checkCode(
  deps: AgentsDependencies,
  context: CallContext,
  row: JoinCodeRecord | null,
  canonical: string | null,
  now: Temporal.Instant,
): Promise<'match' | 'refused'> {
  if (row === null) return 'refused';
  if (joinCodeStatusAt(row, now) !== 'open') {
    logOutcome(context, 'agents.join-code-check', 'not-open', { codeId: row.codeId });
    return 'refused';
  }
  // A key version no longer set cannot tell a right code from a wrong one: refused, not counted,
  // so a retired key never kills a valid code (Mojtaba, part 3b).
  if (!deps.secrets.keyIds().includes(row.hmacKeyId)) {
    logOutcome(context, 'agents.join-code-check', 'key-unavailable', { codeId: row.codeId });
    return 'refused';
  }
  if (
    canonical !== null &&
    deps.secrets.codeMatches(row.hmacKeyId, context.market, canonical, row.codeHmac)
  ) {
    return 'match';
  }
  const count = await deps.joinCodes.countWrongCode(
    context.market,
    row.codeId,
    row.failedAttempts,
    now,
  );
  logOutcome(context, 'agents.join-code-check', 'wrong-code', {
    codeId: row.codeId,
    failedAttempts: String(count ?? row.failedAttempts),
  });
  if (count !== null && count >= JOIN_CODE_MAX_ATTEMPTS) {
    await deps.audit.record(
      context,
      JoinCodeDeadAudit.entry(row.codeId, {
        after: { failedAttempts: count, boundSubjectId: row.invitationId },
      }),
    );
  }
  return 'refused';
}

/**
 * Redeems a locked code row for `accountId` and writes the agents row, inside the caller's unit:
 * the row still open and reserved for this account; the identifier sealed under the account's
 * data key and its HMAC under the current agents key; the agents row; `agents.agent-joined.v1`;
 * audited `agents.agent.joined` with the issuing admin's id. A second row of the account answers
 * `agents.already-joined`.
 */
async function writeAgent(
  deps: AgentsDependencies,
  context: CallContext,
  row: JoinCodeRecord,
  input: {
    readonly accountId: Id<'Account'>;
    readonly displayName: string;
    readonly identifier: AgentRecord['identifier'];
    readonly taxRegistered: boolean;
    readonly timeZone: string;
    readonly path: 'join' | 'redeem';
  },
): Promise<Result<Id<'Agent'>, JoinFailure>> {
  const { market } = context;
  if (await deps.agents.existsForAccount(market, input.accountId)) {
    return err({ code: 'agents.already-joined' });
  }
  const now = deps.clock.now();
  if (!(await deps.joinCodes.redeem(market, row.codeId, input.accountId, now))) {
    return err(REJECTED);
  }
  const agent: AgentRecord = {
    agentId: deps.ids.next<'Agent'>(),
    accountId: input.accountId,
    displayName: input.displayName,
    identifier: input.identifier,
    taxRegistered: input.taxRegistered,
    timeZone: input.timeZone,
    joinedViaCodeId: row.codeId,
    createdAt: now,
  };
  await deps.agents.add(market, agent);
  await deps.outbox.append(context, [
    AgentJoined.record({
      aggregateId: agent.agentId,
      aggregateVersion: 1,
      occurredAt: now,
      payload: { accountId: agent.accountId, codeId: row.codeId },
    }),
  ]);
  await deps.audit.record(
    context,
    AgentJoinedAudit.entry(agent.agentId, {
      after: {
        accountId: agent.accountId,
        codeId: row.codeId,
        issuedBy: row.issuedBy,
        path: input.path,
        boundSubjectId: row.invitationId,
      },
    }),
  );
  return ok(agent.agentId);
}

/**
 * The identifier as the agents row stores it: sealed under the account's data key and its HMAC
 * under the current agents key. Done before agents' unit opens, so the key service's round trip
 * never holds the code row's lock (Mojtaba, part 3b): the account and its key were committed by
 * identity. `subject-key.destroyed` (the account was erased meanwhile) is `agents.code-rejected`.
 */
async function prepareIdentifier(
  deps: AgentsDependencies,
  context: CallContext,
  accountId: Id<'Account'>,
  identifier: CheckedIdentifier,
): Promise<Result<AgentRecord['identifier'], JoinFailure>> {
  const keyId = deps.secrets.currentKeyId();
  if (keyId === null) return err(UNAVAILABLE);
  const hmac = deps.secrets.identifierHmac(
    keyId,
    context.market,
    identifier.scheme,
    identifier.value,
  );
  if (hmac === null) return err(UNAVAILABLE);
  const sealed = await deps.sealer.seal(context.market, accountId, identifier);
  if (!sealed.ok) return err(REJECTED);
  return ok({ scheme: identifier.scheme, sealed: sealed.value, hmac, hmacKeyId: keyId });
}

/** Runs a unit; an `AgentExistsError` (a concurrent redeem won) is `agents.already-joined`. */
async function runWriting<T>(
  deps: AgentsDependencies,
  context: CallContext,
  work: () => Promise<Result<T, JoinFailure>>,
): Promise<Result<T, JoinFailure>> {
  try {
    return await deps.unitOfWork.run<T, JoinFailure>(context.market, work);
  } catch (error) {
    if (error instanceof AgentExistsError) return err({ code: 'agents.already-joined' });
    throw error;
  }
}

// ---------------------------------------------------------------------------------------------
// Start

/**
 * The first step of the agent join (ADR-0045 decision 3; agents phase 2 B1, part 3b). Rule
 * `anonymous`: the link token and the join code are the credentials. Refused with the one answer
 * `agents.code-rejected` while the module switch is off (the only setting this path reads).
 *
 * 1. The identifier is checked with the Market's scheme (sellers' schemes), so a wrong one is
 *    answered before the secret.
 * 2. identity (its unit, `sign-in.origin` counted): the token read as an agent invitation only,
 *    the name and password checked with the acceptance's rules, a new authenticator secret.
 * 3. agents' unit: the code row of that invitation locked `FOR UPDATE` and the code checked (a
 *    wrong one counted on the row; the fifth closes it). Only a right code gets the secret.
 *
 * Nothing is reserved or stored here; the token is not used up.
 */
export async function startJoin(
  deps: AgentsDependencies,
  context: CallContext,
  input: StartJoinInput,
): Promise<Result<JoinStarted, JoinFailure>> {
  if (!(await deps.settings.joinOpen(context))) {
    logOutcome(context, 'agents.start-join', 'disabled');
    return err(REJECTED);
  }
  const token = tokenOf(input?.token);
  const fields: JoinFieldIssue[] = [];
  const identifier = deps.identifiers.check(context.market, input?.identifier);
  if (!identifier.ok) {
    if (identifier.error === 'identifier.unavailable') return err(UNAVAILABLE);
    fields.push({ path: 'identifier', code: identifier.error });
  }
  if (typeof input?.displayName !== 'string') fields.push({ path: 'displayName', code: 'type' });
  if (typeof input?.password !== 'string') fields.push({ path: 'password', code: 'type' });
  if (fields.length > 0) return err({ code: 'validation.failed', fields });
  if (token === null) return err(REJECTED);

  const started = await deps.join.startAcceptance(context, {
    token,
    displayName: input.displayName as string,
    password: input.password as string,
    origin: input.origin,
  });
  if (!started.ok) {
    logOutcome(context, 'agents.start-join', `identity:${started.error.code}`);
    return err(refusalOf(started.error));
  }
  const enrolment = started.value;
  const canonical = parseJoinCode(input.code);
  const checked = await deps.unitOfWork.run<'match' | 'refused', never>(
    context.market,
    async () => {
      const row = await deps.joinCodes.lockForInvitation(context.market, enrolment.invitationId);
      return ok(await checkCode(deps, context, row, canonical, deps.clock.now()));
    },
  );
  if (!checked.ok || checked.value !== 'match') {
    logOutcome(context, 'agents.start-join', REJECTED.code, {
      invitationId: enrolment.invitationId,
    });
    return err(REJECTED);
  }
  logOutcome(context, 'agents.start-join', 'started', { invitationId: enrolment.invitationId });
  return ok({
    secret: enrolment.secret,
    otpauthUri: enrolment.otpauthUri,
    tag: enrolment.tag,
    expiresAt: enrolment.expiresAt,
  });
}

// ---------------------------------------------------------------------------------------------
// Complete

/**
 * The second step of the agent join (ADR-0045 decisions 3, 4 and 8; agents phase 2 B1, part 3b).
 * Rule `anonymous`. Refused with `agents.code-rejected` while the module switch is off. Units do
 * not nest, so four steps in order:
 *
 * 1. identity (its unit): the token read as an agent invitation only, its id.
 * 2. agents' unit: the code row of that invitation locked `FOR UPDATE`; the code checked again (a
 *    wrong one counted); a right one reserves the row for a new account id for
 *    {@link JOIN_RESERVATION_MINUTES} minutes. A row held by another live reservation refuses.
 * 3. identity (its unit): the agent account with that id, verified, with its active second factor
 *    (the first code of the app) and active agent access; the invitation accepted. If identity
 *    refuses, the reservation is cleared in a unit of agents, so the person can try again.
 * 4. agents' unit: the row locked again and redeemed by that account; the agents row with the
 *    sealed identifier; `agents.agent-joined.v1`; audited. If this step fails, the account stays
 *    open and the answer says `agentReady: false`: the agent signs in and finishes with
 *    `POST agents/me/redeem` (the reservation is that account's).
 *
 * The recovery codes are answered once. No session opens: the agent signs in on the portal.
 */
export async function completeJoin(
  deps: AgentsDependencies,
  context: CallContext,
  input: CompleteJoinInput,
): Promise<Result<JoinCompleted, JoinFailure>> {
  if (!(await deps.settings.joinOpen(context))) {
    logOutcome(context, 'agents.complete-join', 'disabled');
    return err(REJECTED);
  }
  const fields: JoinFieldIssue[] = [];
  const profile = parseProfile(deps, context, input ?? {}, fields);
  for (const [path, value] of [
    ['displayName', input?.displayName],
    ['password', input?.password],
    ['secret', input?.secret],
    ['tag', input?.tag],
    ['expiresAt', input?.expiresAt],
    ['totpCode', input?.totpCode],
  ] as const) {
    if (typeof value !== 'string') fields.push({ path, code: 'type' });
  }
  if (fields.length > 0) return err({ code: 'validation.failed', fields });
  if (profile === null) return err(UNAVAILABLE);
  const token = tokenOf(input.token);
  if (token === null) return err(REJECTED);

  // 1. The invitation of the link.
  const found = await deps.join.findInvitation(context, { token, origin: input.origin });
  if (!found.ok) {
    logOutcome(context, 'agents.complete-join', `identity:${found.error.code}`);
    return err(refusalOf(found.error));
  }
  const invitationId = found.value;

  // 2. The code checked again and the row reserved for a new account id.
  const accountId = deps.ids.next<'Account'>();
  const canonical = parseJoinCode(input.code);
  // A refused code answers `ok(null)`, never `err`: an `err` commits nothing, and the wrong code
  // counted on the row (and its close at the fifth) must commit.
  const reserved = await deps.unitOfWork.run<JoinCodeRecord | null, never>(
    context.market,
    async () => {
      const row = await deps.joinCodes.lockForInvitation(context.market, invitationId);
      const now = deps.clock.now();
      if ((await checkCode(deps, context, row, canonical, now)) !== 'match') return ok(null);
      const until = now.add({ minutes: JOIN_RESERVATION_MINUTES });
      if (!(await deps.joinCodes.reserve(context.market, row!.codeId, accountId, now, until))) {
        return ok(null);
      }
      return ok(row!);
    },
  );
  if (!reserved.ok || reserved.value === null) {
    logOutcome(context, 'agents.complete-join', REJECTED.code, { invitationId });
    return err(REJECTED);
  }
  const row = reserved.value;

  // 3. identity opens the account with that id.
  const clear = async (): Promise<void> => {
    try {
      await deps.unitOfWork.run(context.market, async () =>
        ok(await deps.joinCodes.clearReservation(context.market, row.codeId, accountId)),
      );
    } catch (error) {
      // The reservation then ends on its own after its minutes; logged by class name only.
      logOutcome(context, 'agents.complete-join', 'clear-reservation-failed', {
        codeId: row.codeId,
        error: error instanceof Error ? error.name : 'unknown',
      });
    }
  };
  let accepted: Awaited<ReturnType<typeof deps.join.accept>>;
  try {
    accepted = await deps.join.accept(context, {
      token,
      accountId,
      displayName: input.displayName as string,
      password: input.password as string,
      secret: input.secret as string,
      tag: input.tag as string,
      expiresAt: input.expiresAt as string,
      code: input.totpCode as string,
      origin: input.origin,
    });
  } catch (error) {
    // Not cleared: identity may have committed the account before the error, and the redeem then
    // needs this reservation. It ends on its own after its minutes (Hassan, part 3b).
    logOutcome(context, 'agents.complete-join', 'identity-failed', {
      codeId: row.codeId,
      error: error instanceof Error ? error.name : 'unknown',
    });
    throw error;
  }
  if (!accepted.ok) {
    await clear();
    logOutcome(context, 'agents.complete-join', `identity:${accepted.error.code}`, {
      codeId: row.codeId,
    });
    return err(refusalOf(accepted.error));
  }
  const account = accepted.value;

  // 4. The code redeemed and the agents row written.
  let agentReady = false;
  try {
    const prepared = await prepareIdentifier(deps, context, account.accountId, profile.identifier);
    const written = !prepared.ok
      ? prepared
      : await runWriting(deps, context, async () => {
          const locked = await deps.joinCodes.lockForInvitation(context.market, invitationId);
          if (locked === null || locked.codeId !== row.codeId) return err(REJECTED);
          return writeAgent(deps, context, locked, {
            accountId: account.accountId,
            displayName: account.displayName,
            identifier: prepared.value,
            taxRegistered: profile.taxRegistered,
            timeZone: profile.timeZone,
            path: 'join',
          });
        });
    agentReady = written.ok;
    logOutcome(context, 'agents.complete-join', written.ok ? 'joined' : written.error.code, {
      codeId: row.codeId,
      accountId: account.accountId,
      ...(written.ok ? { agentId: written.value } : {}),
    });
  } catch (error) {
    // The account is open; the agent finishes with the redeem. Logged by class name only.
    logOutcome(context, 'agents.complete-join', 'agent-write-failed', {
      codeId: row.codeId,
      accountId: account.accountId,
      error: error instanceof Error ? error.name : 'unknown',
    });
  }
  return ok({ recoveryCodes: account.recoveryCodes, agentReady });
}

// ---------------------------------------------------------------------------------------------
// Redeem

/**
 * Finishes an interrupted join (ADR-0045 decision 3: `POST /agents/me/redeem`). Rule
 * `agent-self`: a signed-in agent whose access is active. Refused while the module switch is off
 * (`agents.disabled`). The agent's own account is read from identity (id, normalised address,
 * name); in agents' unit: no agents row yet for it (`agents.already-joined`); the open code row
 * reserved for this account, locked `FOR UPDATE` and read again; its email HMAC matches the
 * account's address (constant time); then the row redeemed and the agents row written as at the
 * join (path `redeem`). Every other refusal is `agents.code-rejected`.
 */
export async function redeemJoin(
  deps: AgentsDependencies,
  context: CallContext,
  input: JoinProfileInput,
): Promise<Result<RedeemedJoin, JoinFailure>> {
  const actor = context.actor;
  if (actor.kind !== 'authenticated' || actor.population !== 'agent') {
    return err({ code: 'access.denied' });
  }
  if (!(await deps.settings.joinOpen(context))) return err({ code: 'agents.disabled' });
  const fields: JoinFieldIssue[] = [];
  const profile = parseProfile(deps, context, input ?? {}, fields);
  if (fields.length > 0) return err({ code: 'validation.failed', fields });
  if (profile === null) return err(UNAVAILABLE);
  const own = await deps.join.ownAccount(context);
  if (own === null || own.accountId !== actor.accountId) return err({ code: 'access.denied' });
  const prepared = await prepareIdentifier(deps, context, own.accountId, profile.identifier);
  if (!prepared.ok) return prepared;

  const written = await runWriting(deps, context, async () => {
    if (await deps.agents.existsForAccount(context.market, own.accountId)) {
      return err({ code: 'agents.already-joined' });
    }
    const reservedRow = await deps.joinCodes.findOpenReservedFor(context.market, own.accountId);
    if (reservedRow === null) return err(REJECTED);
    const row = await deps.joinCodes.lockForInvitation(context.market, reservedRow.invitationId);
    if (
      row === null ||
      row.closedAt !== null ||
      row.reservedAccountId !== own.accountId ||
      !deps.secrets.emailMatches(row.hmacKeyId, context.market, own.emailNormalized, row.emailHmac)
    ) {
      return err(REJECTED);
    }
    return writeAgent(deps, context, row, {
      accountId: own.accountId,
      displayName: own.displayName,
      identifier: prepared.value,
      taxRegistered: profile.taxRegistered,
      timeZone: profile.timeZone,
      path: 'redeem',
    });
  });
  logOutcome(context, 'agents.redeem-join', written.ok ? 'joined' : written.error.code, {
    accountId: own.accountId,
  });
  return written.ok ? ok({ agentId: written.value }) : err(written.error);
}
