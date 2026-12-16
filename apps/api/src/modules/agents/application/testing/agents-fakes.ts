import {
  encodeAuditFields,
  encodePayload,
  err,
  ok,
  parseId,
  Temporal,
} from '@mondapac/shared-kernel';
import type {
  AuditEntry,
  CallContext,
  Id,
  MarketContext,
  PendingEvent,
  Result,
} from '@mondapac/shared-kernel';
import type { AuditWriter } from '../../../../platform/audit/audit-writer';
import { NO_PERMISSION_KEYS, type OutboxWriter } from '../../../../platform/events/outbox-writer';
import type { UnitOfWork, UnitOfWorkOptions } from '../../../../platform/unit-of-work/unit-of-work';
import type { AgentRecord } from '../../domain/agent';
import { AGENTS_AUDIT_ACTIONS } from '../../domain/audit';
import { AGENTS_EVENTS } from '../../domain/events';
import { JOIN_CODE_MAX_ATTEMPTS, type JoinCodeRecord } from '../../domain/join-code';
import type {
  AgentIdentifierCheck,
  AgentIdentifierSealer,
  CheckedIdentifier,
} from '../ports/agent-identifiers';
import type {
  AgentJoin,
  AgentJoinRefusal,
  JoinedAccount,
  JoinEnrolment,
  OwnAgentAccount,
} from '../ports/agent-join';
import { AgentExistsError, type AgentRepository } from '../ports/agent.repository';
import { JoinCodeOpenError, type JoinCodeRepository } from '../ports/join-code.repository';

// In-memory fakes of the agents ports for the application specs. The stores take part in a
// unit that rolls back like the database does (`err` and an exception commit nothing), so a spec
// sees what a real unit would keep.

export const testId = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};

export const sameBytes = (a: Uint8Array, b: Uint8Array) =>
  a.length === b.length && a.every((value, index) => value === b[index]);

/** A store whose state a unit can save and put back. */
interface Transactional {
  snapshot(): unknown;
  restore(state: unknown): void;
}

/**
 * A unit of work over in-memory stores: `ok` keeps what the work changed; `err` and an exception
 * put every store back. A unit inside a unit throws, as the real one does.
 */
export class TransactionalUnitOfWork implements UnitOfWork {
  readonly units: { readonly market: string; readonly options: UnitOfWorkOptions }[] = [];
  private open = false;
  constructor(private readonly stores: readonly Transactional[]) {}

  async run<T, E>(
    market: MarketContext,
    work: () => Promise<Result<T, E>>,
    options: UnitOfWorkOptions = {},
  ): Promise<Result<T, E>> {
    if (this.open) throw new Error('NestedUnitOfWorkError');
    this.units.push({ market: market.marketId, options });
    const saved = this.stores.map((s) => s.snapshot());
    this.open = true;
    try {
      const result = await work();
      if (!result.ok) this.stores.forEach((s, i) => s.restore(saved[i]));
      return result;
    } catch (error) {
      this.stores.forEach((s, i) => s.restore(saved[i]));
      throw error;
    } finally {
      this.open = false;
    }
  }

  runOnce: UnitOfWork['runOnce'] = () => Promise.reject(new Error('runOnce: not used by agents'));
}

/** Checks every entry against the agents audit catalogue, as the real writer does. */
export class RecordingAudit implements AuditWriter, Transactional {
  rows: AuditEntry[] = [];
  record(context: CallContext, entry: AuditEntry): Promise<void> {
    const definition = AGENTS_AUDIT_ACTIONS.find((d) => d.action === entry.action);
    if (definition === undefined) throw new Error(`audit: unknown action ${entry.action}`);
    if (!definition.actors.includes(context.actor.kind)) throw new Error('audit: actor');
    for (const [fields, values] of [
      [definition.before, entry.before],
      [definition.after, entry.after],
    ] as const) {
      if (fields === null) continue;
      const checked = encodeAuditFields(fields, values, { isKnownPermissionKey: () => false });
      if (!checked.ok) throw new Error(`audit: ${JSON.stringify(checked.error)}`);
    }
    this.rows.push(entry);
    return Promise.resolve();
  }
  snapshot() {
    return [...this.rows];
  }
  restore(state: unknown) {
    this.rows = state as AuditEntry[];
  }
}

/** Checks every payload against the agents event catalogue. */
export class RecordingOutbox implements OutboxWriter, Transactional {
  events: (PendingEvent & { marketId: string })[] = [];
  append(context: CallContext, events: readonly PendingEvent[]): Promise<void> {
    for (const event of events) {
      const definition = AGENTS_EVENTS.find((d) => d.type === event.type);
      if (definition === undefined) throw new Error(`outbox: unknown type ${event.type}`);
      const checked = encodePayload(definition.fields, event.payload, NO_PERMISSION_KEYS);
      if (!checked.ok) throw new Error(`outbox: ${JSON.stringify(checked.error)}`);
      this.events.push({ ...event, marketId: context.market.marketId });
    }
    return Promise.resolve();
  }
  snapshot() {
    return [...this.events];
  }
  restore(state: unknown) {
    this.events = state as (PendingEvent & { marketId: string })[];
  }
}

type CodeRows = Map<string, { market: string; row: JoinCodeRecord }>;

/** The join_codes table as the repository port promises it (Market scoped, partial unique). */
export class InMemoryJoinCodes implements JoinCodeRepository, Transactional {
  rows: CodeRows = new Map();
  /** The invitations locked, in order (the `FOR UPDATE` of the join). */
  readonly locked: string[] = [];

  private inMarket(market: MarketContext) {
    return [...this.rows.values()].filter((x) => x.market === market.marketId).map((x) => x.row);
  }
  findById(market: MarketContext, codeId: Id<'JoinCode'>) {
    return Promise.resolve(this.inMarket(market).find((r) => r.codeId === codeId) ?? null);
  }
  openForEmail(market: MarketContext, emailHmacs: readonly Uint8Array[]) {
    return Promise.resolve(
      this.inMarket(market).filter(
        (r) => r.closedAt === null && emailHmacs.some((h) => sameBytes(h, r.emailHmac)),
      ),
    );
  }
  add(market: MarketContext, code: JoinCodeRecord) {
    if (
      this.inMarket(market).some(
        (r) => r.closedAt === null && sameBytes(r.emailHmac, code.emailHmac),
      )
    ) {
      return Promise.reject(new JoinCodeOpenError());
    }
    this.rows.set(code.codeId, { market: market.marketId, row: code });
    return Promise.resolve();
  }
  private openRow(market: MarketContext, codeId: string) {
    const entry = this.rows.get(codeId);
    return entry === undefined || entry.market !== market.marketId || entry.row.closedAt !== null
      ? null
      : entry.row;
  }
  private set(codeId: string, change: Partial<JoinCodeRecord>) {
    const entry = this.rows.get(codeId)!;
    this.rows.set(codeId, { market: entry.market, row: { ...entry.row, ...change } });
  }
  private update(market: MarketContext, codeId: string, change: Partial<JoinCodeRecord>) {
    if (this.openRow(market, codeId) === null) return false;
    this.set(codeId, change);
    return true;
  }
  close(market: MarketContext, codeId: Id<'JoinCode'>, at: Temporal.Instant) {
    return Promise.resolve(this.update(market, codeId, { closedAt: at }));
  }
  revoke(market: MarketContext, codeId: Id<'JoinCode'>, at: Temporal.Instant, by: Id<'Account'>) {
    return Promise.resolve(
      this.update(market, codeId, { closedAt: at, revokedAt: at, revokedBy: by }),
    );
  }
  findOpenReservedFor(market: MarketContext, accountId: Id<'Account'>) {
    return Promise.resolve(
      this.inMarket(market).find((r) => r.closedAt === null && r.reservedAccountId === accountId) ??
        null,
    );
  }
  lockForInvitation(market: MarketContext, invitationId: Id<'Invitation'>) {
    this.locked.push(invitationId);
    return Promise.resolve(
      this.inMarket(market).find((r) => r.invitationId === invitationId) ?? null,
    );
  }
  countWrongCode(
    market: MarketContext,
    codeId: Id<'JoinCode'>,
    seen: number,
    at: Temporal.Instant,
  ) {
    const row = this.openRow(market, codeId);
    if (row === null || row.failedAttempts !== seen) return Promise.resolve(null);
    const count = seen + 1;
    this.set(codeId, {
      failedAttempts: count,
      ...(count >= JOIN_CODE_MAX_ATTEMPTS ? { closedAt: at } : {}),
    });
    return Promise.resolve(count);
  }
  reserve(
    market: MarketContext,
    codeId: Id<'JoinCode'>,
    accountId: Id<'Account'>,
    now: Temporal.Instant,
    until: Temporal.Instant,
  ) {
    const row = this.openRow(market, codeId);
    if (
      row === null ||
      (row.reservedUntil !== null && Temporal.Instant.compare(row.reservedUntil, now) > 0)
    ) {
      return Promise.resolve(false);
    }
    this.set(codeId, { reservedAccountId: accountId, reservedUntil: until });
    return Promise.resolve(true);
  }
  clearReservation(market: MarketContext, codeId: Id<'JoinCode'>, accountId: Id<'Account'>) {
    const row = this.openRow(market, codeId);
    if (row === null || row.reservedAccountId !== accountId || row.redeemedAt !== null) {
      return Promise.resolve(false);
    }
    this.set(codeId, { reservedAccountId: null, reservedUntil: null });
    return Promise.resolve(true);
  }
  redeem(
    market: MarketContext,
    codeId: Id<'JoinCode'>,
    accountId: Id<'Account'>,
    at: Temporal.Instant,
  ) {
    const row = this.openRow(market, codeId);
    if (row === null || row.reservedAccountId !== accountId) return Promise.resolve(false);
    this.set(codeId, { redeemedAt: at, redeemedAccountId: accountId, closedAt: at });
    return Promise.resolve(true);
  }
  /** Test helper: change a stored row (a join that went wrong 5 times, say). */
  patch(codeId: string, change: Partial<JoinCodeRecord>) {
    this.set(codeId, change);
  }
  snapshot() {
    return new Map(this.rows);
  }
  restore(state: unknown) {
    this.rows = state as CodeRows;
  }
}

/** The agents table: one row per account and per code in a Market. */
export class InMemoryAgents implements AgentRepository, Transactional {
  rows: { market: string; row: AgentRecord }[] = [];
  existsForAccount(market: MarketContext, accountId: Id<'Account'>) {
    return Promise.resolve(
      this.rows.some((x) => x.market === market.marketId && x.row.accountId === accountId),
    );
  }
  add(market: MarketContext, agent: AgentRecord) {
    if (
      this.rows.some(
        (x) =>
          x.market === market.marketId &&
          (x.row.accountId === agent.accountId || x.row.joinedViaCodeId === agent.joinedViaCodeId),
      )
    ) {
      return Promise.reject(new AgentExistsError());
    }
    this.rows.push({ market: market.marketId, row: agent });
    return Promise.resolve();
  }
  snapshot() {
    return [...this.rows];
  }
  restore(state: unknown) {
    this.rows = state as { market: string; row: AgentRecord }[];
  }
}

/**
 * Identifiers of 11 digits under the scheme `<market>-id`; a value ending in 0 fails its
 * checksum. A Market in `unavailable` names no scheme.
 */
export class FakeIdentifierCheck implements AgentIdentifierCheck {
  readonly unavailable = new Set<string>();
  check(market: MarketContext, raw: unknown) {
    if (this.unavailable.has(market.marketId)) return err('identifier.unavailable' as const);
    if (typeof raw !== 'string') return err('identifier.format' as const);
    const value = raw.replace(/\s/gu, '');
    if (!/^\d{11}$/u.test(value)) return err('identifier.format' as const);
    if (value.endsWith('0')) return err('identifier.checksum' as const);
    return ok({ scheme: `${market.marketId.toLowerCase()}-id`, value });
  }
}

/** Seals as `v1.fake.<account>`; an account in `destroyed` was erased. */
export class FakeSealer implements AgentIdentifierSealer {
  readonly destroyed = new Set<string>();
  readonly sealed: { accountId: string; value: string }[] = [];
  seal(_market: MarketContext, accountId: Id<'Account'>, identifier: CheckedIdentifier) {
    if (this.destroyed.has(accountId)) {
      return Promise.resolve(err({ code: 'subject-key.destroyed' as const }));
    }
    this.sealed.push({ accountId, value: identifier.value });
    return Promise.resolve(ok(`v1.fake.${accountId}`));
  }
}

/**
 * identity's agent join: one invitation per token. `refuse*` answer a refusal at that step;
 * `acceptThrows` throws at the acceptance; `own` is the signed-in agent's account.
 */
export class FakeAgentJoin implements AgentJoin {
  readonly invitations = new Map<string, Id<'Invitation'>>();
  refuseFind: AgentJoinRefusal | null = null;
  refuseStart: AgentJoinRefusal | null = null;
  refuseAccept: AgentJoinRefusal | null = null;
  acceptThrows = false;
  /** Runs inside the acceptance (a revoke racing the join, say). */
  duringAccept: (() => Promise<void>) | null = null;
  own: OwnAgentAccount | null = null;
  readonly accepted: { token: string; accountId: string; code: string }[] = [];
  readonly calls: string[] = [];

  private lookup(token: string): Result<Id<'Invitation'>, AgentJoinRefusal> {
    const invitationId = this.invitations.get(token);
    return invitationId === undefined ? err({ code: 'rejected' }) : ok(invitationId);
  }
  findInvitation(_context: CallContext, input: { token: string }) {
    this.calls.push('find');
    if (this.refuseFind !== null) return Promise.resolve(err(this.refuseFind));
    return Promise.resolve(this.lookup(input.token));
  }
  startAcceptance(
    _context: CallContext,
    input: { token: string },
  ): Promise<Result<JoinEnrolment, AgentJoinRefusal>> {
    this.calls.push('start');
    if (this.refuseStart !== null) return Promise.resolve(err(this.refuseStart));
    const found = this.lookup(input.token);
    if (!found.ok) return Promise.resolve(found);
    return Promise.resolve(
      ok({
        invitationId: found.value,
        secret: 'JBSWY3DPEHPK3PXP',
        otpauthUri: 'otpauth://totp/Mondapac?secret=JBSWY3DPEHPK3PXP',
        tag: 'tag-1',
        expiresAt: Temporal.Instant.from('2026-12-16T09:15:00Z'),
      }),
    );
  }
  async accept(
    _context: CallContext,
    input: { token: string; accountId: Id<'Account'>; displayName: string; code: string },
  ): Promise<Result<JoinedAccount, AgentJoinRefusal>> {
    this.calls.push('accept');
    if (this.duringAccept !== null) await this.duringAccept();
    if (this.acceptThrows) throw new Error('identity down');
    if (this.refuseAccept !== null) return err(this.refuseAccept);
    const found = this.lookup(input.token);
    if (!found.ok) return found;
    this.accepted.push({ token: input.token, accountId: input.accountId, code: input.code });
    return ok({
      accountId: input.accountId,
      displayName: input.displayName.trim(),
      recoveryCodes: ['aaaa-bbbb', 'cccc-dddd'],
    });
  }
  ownAccount() {
    this.calls.push('own');
    return Promise.resolve(this.own);
  }
}
