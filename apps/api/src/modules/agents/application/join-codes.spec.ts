import { Logger } from '@nestjs/common';
import { encodeAuditFields, err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { AuditEntry, CallContext, Id, MarketContext, Result } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { FakeUnitOfWork } from '../../../../test/support/pricing-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import type { AuditWriter } from '../../../platform/audit/audit-writer';
import type { StepUpProofConsumer } from '../../../platform/authz';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import { AGENTS_AUDIT_ACTIONS } from '../domain/audit';
import {
  formatJoinCode,
  isCanonicalJoinCode,
  joinCodeStatusAt,
  parseJoinCode,
  type JoinCodeRecord,
} from '../domain/join-code';
import { HmacJoinCodeSecrets } from '../infrastructure/hmac-join-code-secrets';
import { identityEmailNormaliser } from '../infrastructure/identity-agent-invitations';
import type { AgentsDependencies } from './agents-dependencies';
import type { AgentInvitationRefusal, AgentInvitations } from './ports/agent-invitations';
import type { JoinCodeSettings } from './ports/agents-settings';
import { JoinCodeOpenError, type JoinCodeRepository } from './ports/join-code.repository';
import { IssueJoinCode } from './use-cases/issue-join-code.use-case';
import { RevokeJoinCode } from './use-cases/revoke-join-code.use-case';

// Agents phase 2 B1 part 3a in memory on both Market fixtures: a senior admin issues a join code
// for one email with a fresh two-step code, and revokes it; the module switch, the bounds of the
// settings, an open code of the same email, an identity refusal (the code is closed) and an
// acting-as session are covered. The code is answered once and never logged or audited.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-12-16T09:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const ADMIN = id<'Account'>(0xad);
const EMAIL = 'New.Agent@Example.com';

class RecordingAudit implements AuditWriter {
  readonly rows: AuditEntry[] = [];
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
}

const sameBytes = (a: Uint8Array, b: Uint8Array) =>
  a.length === b.length && a.every((value, index) => value === b[index]);

/** The join_codes table as the repository port promises it (Market scoped, partial unique). */
class InMemoryJoinCodes implements JoinCodeRepository {
  readonly rows = new Map<string, { market: string; row: JoinCodeRecord }>();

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
  private update(market: MarketContext, codeId: string, change: Partial<JoinCodeRecord>) {
    const entry = this.rows.get(codeId);
    if (entry === undefined || entry.market !== market.marketId || entry.row.closedAt !== null) {
      return false;
    }
    this.rows.set(codeId, { market: entry.market, row: { ...entry.row, ...change } });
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
  /** Test helper: change a stored row (a join that went wrong 5 times, say). */
  patch(codeId: string, change: Partial<JoinCodeRecord>) {
    const entry = this.rows.get(codeId)!;
    this.rows.set(codeId, { market: entry.market, row: { ...entry.row, ...change } });
  }
}

class FakeInvitations implements AgentInvitations {
  lifetime: number | null = 7 * 24 * 60;
  refusal: AgentInvitationRefusal | null = null;
  fails = false;
  revokeAnswer = true;
  revokeFails = false;
  /** Runs while identity issues (another admin's revoke, say). */
  duringIssue: (() => Promise<void>) | null = null;
  readonly issued: { invitationId: string; email: string; origin: string }[] = [];
  readonly revoked: string[] = [];
  lifetimeMinutes() {
    return Promise.resolve(this.lifetime);
  }
  async issue(
    _context: CallContext,
    input: { invitationId: Id<'Invitation'>; email: string; origin: string },
  ): Promise<Result<void, AgentInvitationRefusal>> {
    if (this.fails) throw new Error('identity down');
    if (this.refusal !== null) return err(this.refusal);
    if (this.duringIssue !== null) await this.duringIssue();
    this.issued.push({ ...input });
    return ok(undefined);
  }
  revoke(_context: CallContext, invitationId: Id<'Invitation'>) {
    this.revoked.push(invitationId);
    if (this.revokeFails) return Promise.reject(new Error('identity down'));
    return Promise.resolve(this.revokeAnswer);
  }
}

describe('the join code format', () => {
  it('formats 12 characters as XXXX-XXXX-XXXX and parses what a person types', () => {
    expect(formatJoinCode('ABCD1234EFGH')).toBe('ABCD-1234-EFGH');
    expect(parseJoinCode(' abcd-1234 efgh ')).toBe('ABCD1234EFGH');
    expect(parseJoinCode('ABOD-1I34-EFLH')).toBe('AB0D1134EF1H');
    expect(parseJoinCode('ABCD-1234-EFG')).toBeNull();
    expect(parseJoinCode('ABCD-1234-EFGU')).toBeNull();
    expect(parseJoinCode(12)).toBeNull();
    expect(parseJoinCode('A'.repeat(40))).toBeNull();
  });

  it('draws codes from the 32-letter alphabet only', () => {
    const secrets = new HmacJoinCodeSecrets({ 1: 'k1-secret-0123456789abcdef' }, 1);
    for (let n = 0; n < 200; n += 1) expect(isCanonicalJoinCode(secrets.newCode())).toBe(true);
  });

  it('binds the Market and the purpose in every HMAC, and a missing key answers null', () => {
    const secrets = new HmacJoinCodeSecrets({ 1: 'k1-secret', 2: 'k2-secret' }, 2);
    const au = testMarketContext('AU', 'default');
    const zz = testMarketContext('ZZ', 'default');
    const code = 'ABCD1234EFGH';
    expect(secrets.keyIds()).toEqual(['k2', 'k1']);
    expect(secrets.codeHmac('k2', au, code)).toHaveLength(32);
    expect(sameBytes(secrets.codeHmac('k2', au, code)!, secrets.codeHmac('k2', zz, code)!)).toBe(
      false,
    );
    expect(sameBytes(secrets.codeHmac('k2', au, code)!, secrets.emailHmac('k2', au, code)!)).toBe(
      false,
    );
    expect(sameBytes(secrets.codeHmac('k1', au, code)!, secrets.codeHmac('k2', au, code)!)).toBe(
      false,
    );
    expect(secrets.codeHmac('k3', au, code)).toBeNull();
    expect(new HmacJoinCodeSecrets({}, 1).currentKeyId()).toBeNull();
  });
});

describe.each([['AU'], ['ZZ']] as const)('agent join codes in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const other = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');
  const as = (population: 'admin' | 'seller' | 'customer' = 'admin', on = market) =>
    testCallContext(
      on,
      testAuthenticatedActor(on, {
        population,
        accountId: ADMIN,
        sessionId: id<'Session'>(0x61),
        sellerId: population === 'seller' ? id<'Seller'>(0x51) : null,
      }),
      `agents-${population}-abcd`,
    );
  const admin = () => as('admin');
  const actingAs = (context: CallContext) =>
    ({
      ...context,
      actor: { ...context.actor, actingAs: { adminAccountId: ADMIN } },
    }) as unknown as CallContext;
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });

  let clock: FixedClock;
  let codes: InMemoryJoinCodes;
  let invitations: FakeInvitations;
  let audit: RecordingAudit;
  let settings: JoinCodeSettings;
  let proofLeft: boolean;
  let spent: string[];
  let deps: AgentsDependencies;
  let logs: unknown[];

  const stepUp: StepUpProofConsumer = {
    consume: (_context, actionKey) => {
      if (!proofLeft) return Promise.resolve(err({ code: 'second-factor.required', actionKey }));
      spent.push(actionKey);
      proofLeft = false;
      return Promise.resolve(ok({ sessionId: id<'Session'>(0x61), verifiedAt: T0 }));
    },
  };

  beforeEach(() => {
    clock = new FixedClock(T0);
    codes = new InMemoryJoinCodes();
    invitations = new FakeInvitations();
    audit = new RecordingAudit();
    settings = { enabled: true, maxRateBps: 2000, codeTtlHours: 72, codeMaxTtlHours: 168 };
    proofLeft = true;
    spent = [];
    logs = [];
    jest.spyOn(Logger.prototype, 'log').mockImplementation((message: unknown) => {
      logs.push(message);
    });
    deps = {
      unitOfWork: new FakeUnitOfWork(),
      joinCodes: codes,
      secrets: new HmacJoinCodeSecrets({ 1: 'old-key-0123456789', 2: 'new-key-0123456789' }, 2),
      invitations,
      emails: identityEmailNormaliser,
      settings: { joinCodeSettings: () => Promise.resolve(settings) },
      audit,
      stepUp,
      ids: new SequenceIdGenerator(clock),
      clock,
    };
  });
  afterEach(() => jest.restoreAllMocks());

  /** Each issue comes with a fresh two-step code (spent once). */
  const issue = (input: Record<string, unknown> = {}, context = admin()) => {
    proofLeft = true;
    return new IssueJoinCode(gate, deps).execute(context, {
      email: EMAIL,
      origin: 'https://admin.example',
      ...input,
    });
  };
  const revoke = (codeId: unknown, context = admin()) =>
    new RevokeJoinCode(gate, deps).execute(context, { codeId });

  describe('issue', () => {
    it('stores only HMACs, spends the two-step code, issues the invitation and answers the code once', async () => {
      const result = await issue({ startingRateBps: 1500, expiresInHours: 24 });
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.value.code).toMatch(
        /^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/u,
      );
      expect(result.value.startingRateBps).toBe(1500);
      expect(result.value.expiresAt).toEqual(T0.add({ hours: 24 }));
      expect(spent).toEqual(['agents.join-code.issue']);

      const row = (await codes.findById(market, result.value.codeId))!;
      expect(row.invitationId).toBe(result.value.invitationId);
      expect(row.hmacKeyId).toBe('k2');
      expect(row.issuedBy).toBe(ADMIN);
      const canonical = parseJoinCode(result.value.code)!;
      expect(sameBytes(row.codeHmac, deps.secrets.codeHmac('k2', market, canonical)!)).toBe(true);
      expect(
        sameBytes(row.emailHmac, deps.secrets.emailHmac('k2', market, 'new.agent@example.com')!),
      ).toBe(true);
      expect(await codes.findById(other, result.value.codeId)).toBeNull();

      expect(invitations.issued).toEqual([
        { invitationId: result.value.invitationId, email: EMAIL, origin: 'https://admin.example' },
      ]);
      expect(audit.rows.map((r) => r.action)).toEqual(['agents.join-code.issued']);

      // Never the code, the email or an HMAC in the audit or the logs.
      const written = JSON.stringify([audit.rows, logs]);
      expect(written).not.toContain(canonical);
      expect(written).not.toContain(result.value.code);
      expect(written.toLowerCase()).not.toContain('new.agent@example.com');
    });

    it('uses the settings lifetime by default and never outlives the agent invitation', async () => {
      const plain = await issue();
      expect(plain.ok && plain.value.expiresAt).toEqual(T0.add({ hours: 72 }));
      expect(plain.ok && plain.value.startingRateBps).toBeNull();

      invitations.lifetime = 60;
      const short = await issue({ email: 'second@example.com', expiresInHours: 100 });
      expect(short.ok && short.value.expiresAt).toEqual(T0.add({ minutes: 60 }));
    });

    it.each([
      ['a bad email', { email: 'not-an-email' }, [{ path: 'email', code: 'format' }]],
      ['no email', { email: undefined }, [{ path: 'email', code: 'format' }]],
      ['a fractional rate', { startingRateBps: 1.5 }, [{ path: 'startingRateBps', code: 'type' }]],
      [
        'a rate over the maximum',
        { startingRateBps: 2001 },
        [{ path: 'startingRateBps', code: 'max' }],
      ],
      ['a negative rate', { startingRateBps: -1 }, [{ path: 'startingRateBps', code: 'type' }]],
      ['a string lifetime', { expiresInHours: '24' }, [{ path: 'expiresInHours', code: 'type' }]],
      ['zero hours', { expiresInHours: 0 }, [{ path: 'expiresInHours', code: 'type' }]],
      ['past the longest', { expiresInHours: 169 }, [{ path: 'expiresInHours', code: 'max' }]],
    ])('refuses %s and stores nothing', async (_name, input, fields) => {
      const result = await issue(input);
      expect(result).toEqual({ ok: false, error: { code: 'validation.failed', fields } });
      expect(codes.rows.size).toBe(0);
      expect(invitations.issued).toEqual([]);
      expect(spent).toEqual([]);
    });

    it('refuses while the module is off, with no two-step code spent', async () => {
      settings = { ...settings, enabled: false };
      expect(await issue()).toEqual({ ok: false, error: { code: 'agents.disabled' } });
      expect(spent).toEqual([]);
      expect(codes.rows.size).toBe(0);
    });

    it('refuses without a fresh two-step code', async () => {
      proofLeft = false;
      const result = await new IssueJoinCode(gate, deps).execute(admin(), {
        email: EMAIL,
        origin: 'https://admin.example',
      });
      expect(result).toEqual({
        ok: false,
        error: { code: 'second-factor.required', actionKey: 'agents.join-code.issue' },
      });
      expect(codes.rows.size).toBe(0);
      expect(invitations.issued).toEqual([]);
    });

    it('refuses an acting-as session and a non-admin', async () => {
      expect(await issue({}, actingAs(admin()))).toEqual({
        ok: false,
        error: { code: 'access.denied' },
      });
      expect(await issue({}, as('seller'))).toEqual({
        ok: false,
        error: { code: 'access.denied' },
      });
      expect(codes.rows.size).toBe(0);
    });

    it('answers unavailable when no key is set or the invitation lifetime cannot be read', async () => {
      deps = { ...deps, secrets: new HmacJoinCodeSecrets({}, null) };
      expect(await issue()).toEqual({ ok: false, error: { code: 'access.unavailable' } });
      deps = { ...deps, secrets: new HmacJoinCodeSecrets({ 1: 'k' }, 1) };
      invitations.lifetime = null;
      expect(await issue()).toEqual({ ok: false, error: { code: 'access.unavailable' } });
      expect(codes.rows.size).toBe(0);
    });

    it('refuses a second code while one is open for the same email, under any key version', async () => {
      const first = await issue();
      expect(first.ok).toBe(true);
      expect(await issue({ email: ' NEW.AGENT@example.com ' })).toEqual({
        ok: false,
        error: { code: 'agents.code-open' },
      });

      // A row stored under the old key is still found.
      const rotated = {
        ...deps,
        secrets: new HmacJoinCodeSecrets({ 1: 'old-key-0123456789', 3: 'k3-key' }, 3),
      };
      codes.rows.clear();
      deps = { ...deps, secrets: new HmacJoinCodeSecrets({ 1: 'old-key-0123456789' }, 1) };
      expect((await issue()).ok).toBe(true);
      deps = rotated;
      expect(await issue()).toEqual({ ok: false, error: { code: 'agents.code-open' } });
    });

    it('closes an expired or dead code of the email before issuing a new one', async () => {
      const first = await issue();
      if (!first.ok) throw new Error('first');
      clock.advance(Temporal.Duration.from({ hours: 73 }));
      const second = await issue();
      if (!second.ok) throw new Error('second');
      expect((await codes.findById(market, first.value.codeId))!.closedAt).toEqual(clock.now());

      codes.patch(second.value.codeId, { failedAttempts: 5 });
      expect((await issue()).ok).toBe(true);
      expect(audit.rows.map((r) => [r.action, r.after])).toEqual([
        ['agents.join-code.issued', expect.anything()],
        ['agents.join-code.closed', { cause: 'expired' }],
        ['agents.join-code.issued', expect.anything()],
        ['agents.join-code.closed', { cause: 'dead' }],
        ['agents.join-code.issued', expect.anything()],
      ]);
    });

    it('answers code-open when the partial unique key refuses a race', async () => {
      expect((await issue()).ok).toBe(true);
      // The second issue read no open code (the first was not committed yet when it read).
      const racing: JoinCodeRepository = {
        findById: (m, c) => codes.findById(m, c),
        openForEmail: () => Promise.resolve([]),
        add: (m, c) => codes.add(m, c),
        close: (m, c, at) => codes.close(m, c, at),
        revoke: (m, c, at, by) => codes.revoke(m, c, at, by),
      };
      deps = { ...deps, joinCodes: racing };
      expect(await issue()).toEqual({ ok: false, error: { code: 'agents.code-open' } });
    });

    it.each([
      [{ code: 'account.exists' }, { code: 'agents.account-exists' }],
      [{ code: 'invitation.already-pending' }, { code: 'agents.code-open' }],
      [
        { code: 'request.throttled', retryAfterSeconds: 30 },
        { code: 'request.throttled', retryAfterSeconds: 30 },
      ],
      [
        { code: 'validation.failed' },
        { code: 'validation.failed', fields: [{ path: 'email', code: 'format' }] },
      ],
      [{ code: 'access.unavailable' }, { code: 'access.unavailable' }],
      [{ code: 'access.denied' }, { code: 'access.denied' }],
    ] as const)('closes the code when identity refuses with %j', async (refusal, answer) => {
      invitations.refusal = refusal;
      expect(await issue()).toEqual({ ok: false, error: answer });
      const rows = [...codes.rows.values()].map((x) => x.row);
      expect(rows).toHaveLength(1);
      expect(rows[0]!.closedAt).toEqual(T0);
      expect(audit.rows.map((r) => [r.action, r.after])).toEqual([
        ['agents.join-code.issued', expect.anything()],
        ['agents.join-code.closed', { cause: 'invitation-refused' }],
      ]);
      // The email is free again.
      invitations.refusal = null;
      expect((await issue()).ok).toBe(true);
    });

    it('closes the code when identity throws, and rethrows', async () => {
      invitations.fails = true;
      await expect(issue()).rejects.toThrow('identity down');
      expect([...codes.rows.values()][0]!.row.closedAt).toEqual(T0);
    });

    it('revokes the new invitation when the code was revoked while identity issued it', async () => {
      invitations.duringIssue = async () => {
        const [entry] = [...codes.rows.values()];
        await codes.revoke(market, entry!.row.codeId, T0, id<'Account'>(0xae));
      };
      expect(await issue()).toEqual({ ok: false, error: { code: 'agents.code-closed' } });
      expect(invitations.revoked).toEqual([invitations.issued[0]!.invitationId]);
    });

    it('keeps the identity error when closing the code fails too', async () => {
      invitations.fails = true;
      const failingClose: JoinCodeRepository = {
        findById: (m, c) => codes.findById(m, c),
        openForEmail: (m, h) => codes.openForEmail(m, h),
        add: (m, c) => codes.add(m, c),
        close: () => Promise.reject(new Error('database down')),
        revoke: (m, c, at, by) => codes.revoke(m, c, at, by),
      };
      deps = { ...deps, joinCodes: failingClose };
      await expect(issue()).rejects.toThrow('identity down');
      expect(JSON.stringify(logs)).toContain('close-failed');
    });
  });

  describe('revoke', () => {
    it('revokes and closes the code, then revokes its invitation', async () => {
      const issued = await issue();
      if (!issued.ok) throw new Error('issue');
      clock.advance(Temporal.Duration.from({ minutes: 5 }));
      expect(await revoke(issued.value.codeId)).toEqual({
        ok: true,
        value: { codeId: issued.value.codeId, invitationRevoked: true },
      });
      const row = (await codes.findById(market, issued.value.codeId))!;
      expect(row.revokedAt).toEqual(clock.now());
      expect(row.revokedBy).toBe(ADMIN);
      expect(joinCodeStatusAt(row, clock.now())).toBe('revoked');
      expect(invitations.revoked).toEqual([issued.value.invitationId]);
      expect(audit.rows.at(-1)).toMatchObject({
        action: 'agents.join-code.revoked',
        after: { invitationId: issued.value.invitationId },
      });
    });

    it('works while the module is off, needs no two-step code, and reports an invitation no longer pending', async () => {
      const issued = await issue();
      if (!issued.ok) throw new Error('issue');
      settings = { ...settings, enabled: false };
      proofLeft = false;
      invitations.revokeAnswer = false;
      expect(await revoke(issued.value.codeId)).toEqual({
        ok: true,
        value: { codeId: issued.value.codeId, invitationRevoked: false },
      });
    });

    it('refuses a closed code, an unknown id, another Market and a bad id', async () => {
      const issued = await issue();
      if (!issued.ok) throw new Error('issue');
      expect(await revoke(issued.value.codeId, as('admin', other))).toEqual({
        ok: false,
        error: { code: 'agents.code-not-found' },
      });
      expect((await revoke(issued.value.codeId)).ok).toBe(true);
      expect(await revoke(issued.value.codeId)).toEqual({
        ok: false,
        error: { code: 'agents.code-closed' },
      });
      expect(await revoke(id(0x999))).toEqual({
        ok: false,
        error: { code: 'agents.code-not-found' },
      });
      expect(await revoke('nope')).toEqual({
        ok: false,
        error: { code: 'validation.failed', fields: [{ path: 'codeId', code: 'format' }] },
      });
      expect(invitations.revoked).toHaveLength(1);
    });

    it('answers invitationRevoked false when identity fails after the code is revoked', async () => {
      const issued = await issue();
      if (!issued.ok) throw new Error('issue');
      invitations.revokeFails = true;
      expect(await revoke(issued.value.codeId)).toEqual({
        ok: true,
        value: { codeId: issued.value.codeId, invitationRevoked: false },
      });
      expect(JSON.stringify(logs)).toContain('invitation-revoke-failed');
    });

    it('refuses an acting-as session', async () => {
      const issued = await issue();
      if (!issued.ok) throw new Error('issue');
      expect(await revoke(issued.value.codeId, actingAs(admin()))).toEqual({
        ok: false,
        error: { code: 'access.denied' },
      });
    });
  });
});
