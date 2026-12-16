import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS } from '../../../../test/support/test-config';
import { createUseCaseGate } from '../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../platform/market-config/market-registry';
import type { AgentRecord } from '../domain/agent';
import { formatJoinCode, type JoinCodeRecord } from '../domain/join-code';
import { HmacJoinCodeSecrets } from '../infrastructure/hmac-join-code-secrets';
import { identityEmailNormaliser } from '../infrastructure/identity-agent-invitations';
import type { AgentsDependencies } from './agents-dependencies';
import { JOIN_RESERVATION_MINUTES } from './join-flow';
import type { AgentInvitations } from './ports/agent-invitations';
import {
  FakeAgentJoin,
  FakeIdentifierCheck,
  FakeSealer,
  InMemoryAgents,
  InMemoryJoinCodes,
  RecordingAudit,
  RecordingOutbox,
  sameBytes,
  testId as id,
  TransactionalUnitOfWork,
} from './testing/agents-fakes';
import { CompleteAgentJoin } from './use-cases/complete-agent-join.use-case';
import { RedeemAgentJoin } from './use-cases/redeem-agent-join.use-case';
import { StartAgentJoin } from './use-cases/start-agent-join.use-case';

// Agents phase 2 B1 part 3b in memory on both Market fixtures: the two-step join (start, then
// complete) with the link token and the join code, and the redeem of an interrupted join by the
// signed-in agent. The unit fake rolls back like the database, so a spec sees what commits: a
// wrong code is counted even though the join is refused. Every refusal about the link or the code
// is the one `agents.code-rejected`; the code, the token and the identifier are never logged.

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const T0 = Temporal.Instant.from('2026-12-16T09:00:00Z');
const ADMIN = id<'Account'>(0xad);
const EMAIL = 'new.agent@example.com';
const CODE = 'ABCD2345WXYZ';
const TOKEN = 'link-token-0123456789';
const IDENTIFIER = '53 004 085 616';
const SECRETS = { 1: 'old-key-0123456789', 2: 'new-key-0123456789' };

describe.each([['AU'], ['ZZ']] as const)('agent join in market %s', (marketCode) => {
  const market = testMarketContext(marketCode, 'default');
  const other = testMarketContext(marketCode === 'AU' ? 'ZZ' : 'AU', 'default');
  const anonymous = (on: MarketContext = market) => testCallContext(on, 'anonymous');
  const agent = (accountId: Id<'Account'>, on: MarketContext = market) =>
    testCallContext(
      on,
      testAuthenticatedActor(on, {
        population: 'agent',
        accountId,
        sessionId: id<'Session'>(0x62),
        sellerId: null,
      }),
      'agents-agent-abcd',
    );
  const admin = () =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'admin',
        accountId: ADMIN,
        sessionId: id<'Session'>(0x61),
        sellerId: null,
      }),
      'agents-admin-abcd',
    );
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  const secrets = new HmacJoinCodeSecrets(SECRETS, 2);
  const INVITATION = id<'Invitation'>(0x1a);
  const CODE_ID = id<'JoinCode'>(0xc0);

  let clock: FixedClock;
  let codes: InMemoryJoinCodes;
  let agents: InMemoryAgents;
  let join: FakeAgentJoin;
  let identifiers: FakeIdentifierCheck;
  let sealer: FakeSealer;
  let outbox: RecordingOutbox;
  let audit: RecordingAudit;
  let enabled: boolean;
  let deps: AgentsDependencies;
  let logs: unknown[];

  /** An open code row of EMAIL for INVITATION, under key `keyId`. */
  const seed = (change: Partial<JoinCodeRecord> = {}, keyId = 'k2', on = market) => {
    const row: JoinCodeRecord = {
      codeId: CODE_ID,
      invitationId: INVITATION,
      codeHmac: secrets.codeHmac(keyId, on, CODE)!,
      emailHmac: secrets.emailHmac(keyId, on, EMAIL)!,
      hmacKeyId: keyId,
      startingRateBps: 1500,
      issuedBy: ADMIN,
      issuedAt: T0.subtract({ hours: 1 }),
      expiresAt: T0.add({ hours: 71 }),
      failedAttempts: 0,
      reservedUntil: null,
      reservedAccountId: null,
      redeemedAt: null,
      redeemedAccountId: null,
      closedAt: null,
      revokedAt: null,
      revokedBy: null,
      ...change,
    };
    codes.rows.set(row.codeId, { market: on.marketId, row });
    return row;
  };
  const row = () => codes.rows.get(CODE_ID)!.row;

  beforeEach(() => {
    clock = new FixedClock(T0);
    codes = new InMemoryJoinCodes();
    agents = new InMemoryAgents();
    join = new FakeAgentJoin();
    join.invitations.set(TOKEN, INVITATION);
    identifiers = new FakeIdentifierCheck();
    sealer = new FakeSealer();
    outbox = new RecordingOutbox();
    audit = new RecordingAudit();
    enabled = true;
    logs = [];
    jest.spyOn(Logger.prototype, 'log').mockImplementation((message: unknown) => {
      logs.push(message);
    });
    jest.spyOn(Logger.prototype, 'warn').mockImplementation((message: unknown) => {
      logs.push(message);
    });
    deps = {
      unitOfWork: new TransactionalUnitOfWork([codes, agents, outbox, audit]),
      joinCodes: codes,
      agents,
      secrets,
      invitations: {} as AgentInvitations,
      join,
      identifiers,
      sealer,
      emails: identityEmailNormaliser,
      settings: {
        joinCodeSettings: () => Promise.reject(new Error('the join reads only the switch')),
        joinOpen: () => Promise.resolve(enabled),
      },
      outbox,
      audit,
      stepUp: { consume: () => Promise.reject(new Error('no two-step code at the join')) },
      ids: new SequenceIdGenerator(clock),
      clock,
    };
    seed();
  });
  afterEach(() => jest.restoreAllMocks());

  const start = (input: Record<string, unknown> = {}, context: CallContext = anonymous()) =>
    new StartAgentJoin(gate, deps).execute(context, {
      token: TOKEN,
      code: formatJoinCode(CODE).toLowerCase(),
      displayName: 'New Agent',
      password: 'a long enough password',
      identifier: IDENTIFIER,
      origin: 'https://agent.example',
      ...input,
    });
  const complete = (input: Record<string, unknown> = {}, context: CallContext = anonymous()) =>
    new CompleteAgentJoin(gate, deps).execute(context, {
      token: TOKEN,
      code: CODE,
      displayName: 'New Agent',
      password: 'a long enough password',
      secret: 'JBSWY3DPEHPK3PXP',
      tag: 'tag-1',
      expiresAt: '2026-12-16T09:15:00Z',
      totpCode: '123456',
      identifier: IDENTIFIER,
      taxRegistered: true,
      timeZone: 'Australia/Brisbane',
      origin: 'https://agent.example',
      ...input,
    });
  const redeem = (context: CallContext, input: Record<string, unknown> = {}) =>
    new RedeemAgentJoin(gate, deps).execute(context, {
      identifier: IDENTIFIER,
      taxRegistered: false,
      timeZone: 'Pacific/Auckland',
      ...input,
    });
  const REJECTED = { ok: false, error: { code: 'agents.code-rejected' } };
  const logText = () => JSON.stringify(logs);
  const expectNoSecretsLogged = () => {
    for (const secret of [CODE, TOKEN, '53004085616', EMAIL, 'a long enough password']) {
      expect(logText()).not.toContain(secret);
    }
  };

  describe('start', () => {
    it('checks the code (any case and dashes) and answers the secret; nothing is reserved', async () => {
      const result = await start();
      expect(result).toEqual({
        ok: true,
        value: {
          secret: 'JBSWY3DPEHPK3PXP',
          otpauthUri: 'otpauth://totp/Mondapac?secret=JBSWY3DPEHPK3PXP',
          tag: 'tag-1',
          expiresAt: Temporal.Instant.from('2026-12-16T09:15:00Z'),
        },
      });
      expect(codes.locked).toEqual([INVITATION]);
      expect(row()).toMatchObject({ failedAttempts: 0, reservedAccountId: null, closedAt: null });
      expect(join.calls).toEqual(['start']);
      expect(audit.rows).toEqual([]);
      expectNoSecretsLogged();
    });

    it('matches a code stored under an older key version', async () => {
      seed({}, 'k1');
      expect((await start()).ok).toBe(true);
    });

    it('counts a wrong or malformed code on the row and answers code-rejected', async () => {
      expect(await start({ code: 'ZZZZ-ZZZZ-ZZZZ' })).toEqual(REJECTED);
      expect(await start({ code: 'not a code' })).toEqual(REJECTED);
      expect(await start({ code: 42 })).toEqual(REJECTED);
      expect(row().failedAttempts).toBe(3);
      expect(row().closedAt).toBeNull();
      expectNoSecretsLogged();
    });

    it('closes the row at the fifth wrong code, audits it dead, and refuses the right code after', async () => {
      for (let i = 0; i < 5; i += 1)
        expect(await start({ code: 'ZZZZZZZZZZZZ' })).toEqual(REJECTED);
      expect(row()).toMatchObject({ failedAttempts: 5, closedAt: T0 });
      expect(audit.rows.map((r) => [r.action, r.targetId, r.after])).toEqual([
        ['agents.join-code.dead', CODE_ID, { failedAttempts: 5, boundSubjectId: INVITATION }],
      ]);
      expect(await start()).toEqual(REJECTED);
      expect(row().failedAttempts).toBe(5);
    });

    it.each([
      ['expired', { expiresAt: T0 }],
      ['revoked', { closedAt: T0, revokedAt: T0, revokedBy: ADMIN }],
      ['redeemed', { closedAt: T0, redeemedAt: T0 }],
      [
        'reserved',
        { reservedAccountId: id<'Account'>(0x99), reservedUntil: T0.add({ minutes: 5 }) },
      ],
    ])('refuses a %s code without counting it', async (_name, change) => {
      seed(change);
      expect(await start()).toEqual(REJECTED);
      expect(row().failedAttempts).toBe(0);
    });

    it('refuses an unknown link, a link of another kind, and a row of another Market alike', async () => {
      expect(await start({ token: 'unknown-token' })).toEqual(REJECTED);
      expect(await start({ token: '' })).toEqual(REJECTED);
      expect(await start({ token: 'x'.repeat(513) })).toEqual(REJECTED);
      codes.rows.clear();
      seed({}, 'k2', other);
      expect(await start()).toEqual(REJECTED);
      expect(codes.locked).toEqual([INVITATION]);
    });

    it('answers code-rejected while the module is off, before identity', async () => {
      enabled = false;
      expect(await start()).toEqual(REJECTED);
      expect(join.calls).toEqual([]);
    });

    it('answers the fields that failed before identity is asked', async () => {
      expect(await start({ identifier: '12345', displayName: 7, password: null })).toEqual({
        ok: false,
        error: {
          code: 'validation.failed',
          fields: [
            { path: 'identifier', code: 'identifier.format' },
            { path: 'displayName', code: 'type' },
            { path: 'password', code: 'type' },
          ],
        },
      });
      expect(await start({ identifier: '53004085610' })).toEqual({
        ok: false,
        error: {
          code: 'validation.failed',
          fields: [{ path: 'identifier', code: 'identifier.checksum' }],
        },
      });
      expect(join.calls).toEqual([]);
    });

    it('answers unavailable when the Market names no identifier scheme', async () => {
      identifiers.unavailable.add(marketCode);
      expect(await start()).toEqual({ ok: false, error: { code: 'access.unavailable' } });
    });

    it.each([
      [{ code: 'password.rejected', rule: 'too-short' }],
      [{ code: 'request.throttled', retryAfterSeconds: 60 }],
      [{ code: 'validation.failed', fields: [{ path: 'displayName', code: 'length' }] }],
    ] as const)('passes identity refusal %j through and checks no code', async (refusal) => {
      join.refuseStart = refusal;
      expect(await start()).toEqual({ ok: false, error: refusal });
      expect(codes.locked).toEqual([]);
    });

    it('runs as the anonymous actor even when a session is present', async () => {
      expect((await start({}, admin())).ok).toBe(true);
    });
  });

  describe('complete', () => {
    it('reserves the code, opens the account, redeems the code and writes the agent', async () => {
      const result = await complete();
      expect(result).toEqual({
        ok: true,
        value: { recoveryCodes: ['aaaa-bbbb', 'cccc-dddd'], agentReady: true },
      });
      const [accepted] = join.accepted;
      const accountId = accepted!.accountId as Id<'Account'>;
      expect(accepted!.code).toBe('123456');
      expect(join.calls).toEqual(['find', 'accept']);
      expect(row()).toMatchObject({
        reservedAccountId: accountId,
        reservedUntil: T0.add({ minutes: JOIN_RESERVATION_MINUTES }),
        redeemedAccountId: accountId,
        redeemedAt: T0,
        closedAt: T0,
        failedAttempts: 0,
      });
      expect(agents.rows).toHaveLength(1);
      const stored = agents.rows[0]!;
      expect(stored.market).toBe(marketCode);
      expect(stored.row).toMatchObject({
        accountId,
        displayName: 'New Agent',
        taxRegistered: true,
        timeZone: 'Australia/Brisbane',
        joinedViaCodeId: CODE_ID,
        createdAt: T0,
        identifier: {
          scheme: `${marketCode.toLowerCase()}-id`,
          sealed: `v1.fake.${accountId}`,
          hmacKeyId: 'k2',
        },
      });
      const scheme = stored.row.identifier.scheme;
      expect(
        sameBytes(
          stored.row.identifier.hmac,
          secrets.identifierHmac('k2', market, scheme, '53004085616')!,
        ),
      ).toBe(true);
      expect(sealer.sealed).toEqual([{ accountId, value: '53004085616' }]);
      expect(outbox.events.map((e) => [e.type, e.aggregateId, e.marketId, e.payload])).toEqual([
        ['agents.agent-joined.v1', stored.row.agentId, marketCode, { accountId, codeId: CODE_ID }],
      ]);
      expect(audit.rows.map((r) => [r.action, r.targetId, r.after])).toEqual([
        [
          'agents.agent.joined',
          stored.row.agentId,
          {
            accountId,
            codeId: CODE_ID,
            issuedBy: ADMIN,
            path: 'join',
            boundSubjectId: INVITATION,
          },
        ],
      ]);
      expectNoSecretsLogged();
    });

    it('counts a wrong code at the completion too (it commits), and identity is not asked', async () => {
      expect(await complete({ code: 'ZZZZZZZZZZZZ' })).toEqual(REJECTED);
      expect(row()).toMatchObject({ failedAttempts: 1, reservedAccountId: null });
      expect(join.calls).toEqual(['find']);
      codes.patch(CODE_ID, { failedAttempts: 4 });
      expect(await complete({ code: 'ZZZZZZZZZZZZ' })).toEqual(REJECTED);
      expect(row()).toMatchObject({ failedAttempts: 5, closedAt: T0 });
      expect(audit.rows.map((r) => r.action)).toEqual(['agents.join-code.dead']);
    });

    it('refuses a code held by another live reservation, and takes it once that ends', async () => {
      seed({ reservedAccountId: id<'Account'>(0x99), reservedUntil: T0.add({ minutes: 5 }) });
      expect(await complete()).toEqual(REJECTED);
      expect(join.calls).toEqual(['find']);
      clock.advance(Temporal.Duration.from({ minutes: 5 }));
      expect((await complete()).ok).toBe(true);
    });

    it.each([
      [{ code: 'second-factor.invalid' }],
      [{ code: 'invitation.enrolment-expired' }],
      [{ code: 'password.rejected', rule: 'breached' }],
    ] as const)(
      'clears the reservation when identity refuses %j, so the person can try again',
      async (refusal) => {
        join.refuseAccept = refusal;
        expect(await complete()).toEqual({ ok: false, error: refusal });
        expect(row()).toMatchObject({
          reservedAccountId: null,
          reservedUntil: null,
          closedAt: null,
        });
        expect(agents.rows).toEqual([]);
        join.refuseAccept = null;
        expect((await complete()).ok).toBe(true);
      },
    );

    it('answers code-rejected when identity refuses the invitation at acceptance', async () => {
      join.refuseAccept = { code: 'rejected' };
      expect(await complete()).toEqual(REJECTED);
      expect(row().reservedAccountId).toBeNull();
    });

    it('keeps the reservation and rethrows when identity throws (the account may exist)', async () => {
      join.acceptThrows = true;
      await expect(complete()).rejects.toThrow('identity down');
      expect(row().reservedAccountId).not.toBeNull();
      expect(row().redeemedAt).toBeNull();
      // It ends on its own: after its minutes the code can be used again.
      join.acceptThrows = false;
      expect(await complete()).toEqual(REJECTED);
      clock.advance(Temporal.Duration.from({ minutes: JOIN_RESERVATION_MINUTES }));
      expect((await complete()).ok).toBe(true);
    });

    it('refuses without counting a code stored under a key version no longer set', async () => {
      seed({ hmacKeyId: 'k3' });
      expect(await complete()).toEqual(REJECTED);
      expect(await start()).toEqual(REJECTED);
      expect(row()).toMatchObject({ failedAttempts: 0, closedAt: null, reservedAccountId: null });
      expect(logText()).toContain('key-unavailable');
    });

    it('opens the account but answers agentReady false when the code was revoked meanwhile', async () => {
      join.duringAccept = async () => {
        await codes.revoke(market, CODE_ID, T0, ADMIN);
      };
      expect(await complete()).toEqual({
        ok: true,
        value: { recoveryCodes: ['aaaa-bbbb', 'cccc-dddd'], agentReady: false },
      });
      expect(agents.rows).toEqual([]);
      expect(row().redeemedAt).toBeNull();
      expect(outbox.events).toEqual([]);
    });

    it('rolls the redeem back and answers agentReady false when sealing fails; the redeem finishes it', async () => {
      const failing = new (class extends FakeSealer {
        fails = true;
        override seal(...args: Parameters<FakeSealer['seal']>) {
          return this.fails ? Promise.reject(new Error('kms down')) : super.seal(...args);
        }
      })();
      deps = { ...deps, sealer: failing };
      const result = await complete();
      expect(result).toMatchObject({ ok: true, value: { agentReady: false } });
      const accountId = join.accepted[0]!.accountId as Id<'Account'>;
      expect(row()).toMatchObject({
        reservedAccountId: accountId,
        redeemedAt: null,
        closedAt: null,
      });
      // The seal ran before agents' unit opened: no lock is held over the key service.
      expect(codes.locked).toEqual([INVITATION]);
      expect(agents.rows).toEqual([]);
      expect(audit.rows).toEqual([]);
      expect(logText()).toContain('agent-write-failed');

      failing.fails = false;
      join.own = { accountId, emailNormalized: EMAIL, displayName: 'New Agent' };
      const redeemed = await redeem(agent(accountId));
      expect(redeemed.ok).toBe(true);
      expect(row()).toMatchObject({ redeemedAccountId: accountId, closedAt: T0 });
      expect(agents.rows[0]!.row).toMatchObject({
        accountId,
        taxRegistered: false,
        timeZone: 'Pacific/Auckland',
      });
      expect(audit.rows.map((r) => [r.action, (r.after as { path: string }).path])).toEqual([
        ['agents.agent.joined', 'redeem'],
      ]);
      expect(outbox.events).toHaveLength(1);
    });

    it('answers agentReady false when the account was erased before the seal', async () => {
      // The account id is chosen before the acceptance: destroy exactly that one.
      join.duringAccept = () => {
        const reserved = row().reservedAccountId!;
        sealer.destroyed.add(reserved);
        return Promise.resolve();
      };
      expect(await complete()).toMatchObject({ ok: true, value: { agentReady: false } });
      expect(row().redeemedAt).toBeNull();
      expect(agents.rows).toEqual([]);
    });

    it('answers the fields that failed and asks identity nothing', async () => {
      expect(
        await complete({ taxRegistered: 'yes', timeZone: '+10:00', totpCode: 123456, tag: null }),
      ).toEqual({
        ok: false,
        error: {
          code: 'validation.failed',
          fields: [
            { path: 'taxRegistered', code: 'type' },
            { path: 'timeZone', code: 'format' },
            { path: 'tag', code: 'type' },
            { path: 'totpCode', code: 'type' },
          ],
        },
      });
      expect(await complete({ timeZone: 'Mars/Olympus' })).toMatchObject({
        error: { fields: [{ path: 'timeZone', code: 'format' }] },
      });
      expect(join.calls).toEqual([]);
    });

    it('answers code-rejected while the module is off, for an unknown link, and for another Market', async () => {
      enabled = false;
      expect(await complete()).toEqual(REJECTED);
      enabled = true;
      expect(await complete({ token: 'unknown' })).toEqual(REJECTED);
      codes.rows.clear();
      seed({}, 'k2', other);
      expect(await complete()).toEqual(REJECTED);
      expect(join.accepted).toEqual([]);
    });
  });

  describe('redeem', () => {
    const ACCOUNT = id<'Account'>(0xa9);
    beforeEach(() => {
      seed({ reservedAccountId: ACCOUNT, reservedUntil: T0.subtract({ minutes: 1 }) });
      join.own = { accountId: ACCOUNT, emailNormalized: EMAIL, displayName: 'Agent Name' };
    });

    it('redeems the code reserved for the account (even after the reservation ran out)', async () => {
      const result = await redeem(agent(ACCOUNT));
      expect(result.ok).toBe(true);
      expect(agents.rows[0]!.row).toMatchObject({ accountId: ACCOUNT, displayName: 'Agent Name' });
      expect(row()).toMatchObject({ redeemedAccountId: ACCOUNT, closedAt: T0 });
    });

    it('answers already-joined for an agent with its row', async () => {
      expect((await redeem(agent(ACCOUNT))).ok).toBe(true);
      expect(await redeem(agent(ACCOUNT))).toEqual({
        ok: false,
        error: { code: 'agents.already-joined' },
      });
    });

    it('refuses when the email of the account is not the code email', async () => {
      join.own = { accountId: ACCOUNT, emailNormalized: 'other@example.com', displayName: 'X' };
      expect(await redeem(agent(ACCOUNT))).toEqual(REJECTED);
      expect(agents.rows).toEqual([]);
    });

    it('refuses with no code reserved for the account, or a closed one', async () => {
      const stranger = id<'Account'>(0xb0);
      join.own = { accountId: stranger, emailNormalized: EMAIL, displayName: 'X' };
      expect(await redeem(agent(stranger))).toEqual(REJECTED);
      join.own = { accountId: ACCOUNT, emailNormalized: EMAIL, displayName: 'X' };
      codes.patch(CODE_ID, { closedAt: T0, revokedAt: T0, revokedBy: ADMIN });
      expect(await redeem(agent(ACCOUNT))).toEqual(REJECTED);
    });

    it('denies when identity answers another account or none', async () => {
      join.own = null;
      expect(await redeem(agent(ACCOUNT))).toEqual({ ok: false, error: { code: 'access.denied' } });
      join.own = { accountId: id<'Account'>(0xb1), emailNormalized: EMAIL, displayName: 'X' };
      expect(await redeem(agent(ACCOUNT))).toEqual({ ok: false, error: { code: 'access.denied' } });
    });

    it('answers disabled while the module is off', async () => {
      enabled = false;
      expect(await redeem(agent(ACCOUNT))).toEqual({
        ok: false,
        error: { code: 'agents.disabled' },
      });
    });

    it('is refused by the gate for an anonymous caller and another population', async () => {
      expect(await redeem(anonymous())).toMatchObject({ ok: false });
      expect(await redeem(admin())).toMatchObject({ ok: false, error: { code: 'access.denied' } });
      expect(join.calls).toEqual([]);
    });

    it('answers already-joined when a concurrent redeem won the unique key', async () => {
      const racing = new (class extends InMemoryAgents {
        override existsForAccount() {
          return Promise.resolve(false);
        }
      })();
      racing.rows = [
        {
          market: marketCode,
          row: { accountId: ACCOUNT, joinedViaCodeId: CODE_ID } as unknown as AgentRecord,
        },
      ];
      deps = { ...deps, agents: racing };
      expect(await redeem(agent(ACCOUNT))).toEqual({
        ok: false,
        error: { code: 'agents.already-joined' },
      });
    });
  });
});
