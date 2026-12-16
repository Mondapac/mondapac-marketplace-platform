import type { NestExpressApplication } from '@nestjs/platform-express';
import { Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { AcceptAdminInvitation } from '../src/modules/identity/application/use-cases/accept-admin-invitation.use-case';
import { AcceptSellerInvitation } from '../src/modules/identity/application/use-cases/accept-seller-invitation.use-case';
import { IssueAgentInvitation } from '../src/modules/identity/application/use-cases/issue-agent-invitation.use-case';
import { IssueFirstAdminInvitation } from '../src/modules/identity/application/use-cases/issue-first-admin-invitation.use-case';
import { SeedRoles } from '../src/modules/identity/application/use-cases/seed-roles.use-case';
import { SendInvitationMail } from '../src/modules/identity/application/use-cases/send-invitation-mail.use-case';
import { StartAdminInvitationAcceptance } from '../src/modules/identity/application/use-cases/start-admin-invitation-acceptance.use-case';
import {
  IDENTITY_AGENT_JOIN,
  type AgentJoinFacade,
} from '../src/modules/identity/contracts/agent-join.facade';
import type { AccountState } from '../src/modules/identity/domain/account';
import { decodeBase32Secret } from '../src/modules/identity/domain/otpauth';
import { TOTP } from '../src/modules/identity/domain/totp';
import { hotp } from '../src/modules/identity/infrastructure/second-factor/totp';
import { CLOCK } from '../src/platform/clock/clock.module';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { createTestApp } from './support/test-app';
import { TEST_MARKETS } from './support/test-config';

// identity's side of the agent join (agents B1 part 3b, Hassan on PR #1886): the real use cases
// over the in-memory identity store. The agent invitation's token is read only by the agent join
// (an admin or seller acceptance refuses it, and the agent join refuses theirs); the acceptance
// opens the agent account with the id the agents module chose, verified, with its active second
// factor and active agent access, and accepts the invitation once.

const START = Temporal.Instant.from('2026-12-16T09:00:00Z');
const INVITEE = 'New.Agent@Example.com';
const NAME = 'Sara Agent';
const PASSWORD = 'correct horse battery staple';
const ORIGIN = '203.0.113.9';
const CLIENT = { origin: ORIGIN, address: ORIGIN };
const n12 = (n: number) => n.toString(16).padStart(12, '0');
const uuid = <T extends string>(n: number) => `01990000-0000-7000-8000-${n12(n)}` as Id<T>;
const ADMIN = uuid<'Account'>(0xa003);
const NEW_AGENT = uuid<'Account'>(0xa901);
const fakes = new IdentityFakes();
jest.setTimeout(30_000);

describe.each(TEST_MARKETS)('agent join, identity side, in market %s', (code) => {
  let app: NestExpressApplication;
  let clock: FixedClock;
  let deliveries = 0;
  let facade: AgentJoinFacade;
  const market = testMarketContext(code, PLATFORM_TENANT_ID);
  const marketId = code as AccountState['marketId'];
  const system = () => testCallContext(market, 'system', 'agent-join-0001');
  const anonymous = () => testCallContext(market, 'anonymous', 'agent-join-0002');
  const as = (accountId: Id<'Account'>, population: 'admin' | 'agent'): CallContext =>
    testCallContext(
      market,
      testAuthenticatedActor(market, {
        population,
        accountId,
        sessionId: uuid<'Session'>(0xc001),
        sellerId: null,
      }),
      'agent-join-0003',
    );
  const delivery = (subscriber: string) => ({
    eventId: `0199eeee-0000-7000-8000-${n12(++deliveries)}` as Id<'event'>,
    subscriber,
    attempt: 1,
  });
  const codeFor = (secret: string) =>
    hotp(
      decodeBase32Secret(secret)!,
      Math.floor(clock.now().epochMilliseconds / 1000 / TOTP.periodSeconds),
    );
  const tokenOfLastMail = () => /#(mi1_[A-Za-z0-9_-]{43})/u.exec(fakes.mails.at(-1)!.text)![1]!;

  beforeEach(async () => {
    fakes.reset();
    clock = new FixedClock(START);
    ({ app } = await createTestApp({
      override: (builder) => fakes.override(builder).overrideProvider(CLOCK).useValue(clock),
    }));
    facade = app.get<AgentJoinFacade>(IDENTITY_AGENT_JOIN);
    await app.get(SeedRoles).execute(system(), {});
    fakes.seedAccount({
      id: ADMIN,
      marketId,
      population: 'admin',
      email: { typed: 'admin@example.com', normalized: 'admin@example.com' },
      displayName: 'Admin',
      status: 'active',
      emailVerifiedAt: START,
      existingAccountNoticeAt: null,
      signedUpAt: START,
      createdAt: START,
      version: 1,
      credential: { passwordHash: fakeHashOf(PASSWORD), changedAt: START },
    });
    fakes.seedAssignment({
      id: uuid<'RoleAssignment'>(0xe001),
      marketId,
      accountId: ADMIN,
      roleId: [...fakes.roles.values()].find(
        (r) => r.marketId === code && r.seedCode === 'platform-administrator',
      )!.id,
      assignedByAccountId: null,
      assignedAt: START,
      version: 1,
    });
  });
  afterEach(async () => {
    await app.close();
  });

  /** Issues an agent invitation as agents does and runs its mail; answers id and token. */
  async function agentInvitation() {
    const invitationId = uuid<'Invitation'>(0x1a01);
    const issued = await app
      .get(IssueAgentInvitation)
      .execute(as(ADMIN, 'admin'), { invitationId, email: INVITEE, origin: ORIGIN });
    expect(issued.ok).toBe(true);
    const event = fakes.events.filter((e) => e.type === 'identity.invitation-issued.v2').at(-1)!;
    const sent = await app.get(SendInvitationMail).execute(system(), {
      delivery: delivery('identity.agent-invitation-mail'),
      invitationId,
      aggregateVersion: event.aggregateVersion,
      agent: true,
    });
    expect(sent).toMatchObject({ ok: true });
    return { invitationId, token: tokenOfLastMail() };
  }

  async function started(token: string) {
    const ready = await facade.startAcceptance(anonymous(), {
      token,
      displayName: NAME,
      password: PASSWORD,
      origin: ORIGIN,
    });
    if (!ready.ok) throw new Error(`start refused: ${ready.error.code}`);
    return ready.value;
  }

  const accept = (
    token: string,
    ready: { secret: string; tag: string; expiresAt: Temporal.Instant },
    change: Record<string, unknown> = {},
  ) =>
    facade.accept(anonymous(), {
      token,
      accountId: NEW_AGENT,
      displayName: `  ${NAME} `,
      password: PASSWORD,
      secret: ready.secret,
      tag: ready.tag,
      expiresAt: ready.expiresAt.toString(),
      code: codeFor(ready.secret),
      origin: ORIGIN,
      ...change,
    });

  it('finds, starts and accepts: the agent account with the chosen id, verified, active factor and access', async () => {
    const { invitationId, token } = await agentInvitation();
    expect(await facade.findInvitation(anonymous(), { token, origin: ORIGIN })).toEqual({
      ok: true,
      value: { invitationId },
    });
    const ready = await started(token);
    expect(ready.invitationId).toBe(invitationId);
    // Nothing is stored by the start.
    expect(fakes.accounts.has(NEW_AGENT)).toBe(false);

    const accepted = await accept(token, ready);
    expect(accepted).toMatchObject({
      ok: true,
      value: { invitationId, accountId: NEW_AGENT, displayName: NAME },
    });
    if (!accepted.ok) return;
    expect(accepted.value.recoveryCodes).toHaveLength(10);

    const account = fakes.accounts.get(NEW_AGENT)!;
    expect(account).toMatchObject({
      population: 'agent',
      marketId,
      status: 'active',
      displayName: NAME,
      email: { normalized: INVITEE.toLowerCase() },
    });
    expect(account.emailVerifiedAt).not.toBeNull();
    expect(fakes.agentAccess.get(NEW_AGENT)).toEqual({ marketId: code, state: 'active' });
    expect(fakes.factors.get(NEW_AGENT)).toMatchObject({ state: 'active' });
    expect(fakes.invitations.get(invitationId)).toMatchObject({ state: 'accepted' });
    expect(fakes.audits.map((a) => a.action)).toEqual(
      expect.arrayContaining([
        'identity.agent-invitation.accepted',
        'identity.second-factor.activated',
      ]),
    );
    // The v1 account events never name an agent (A1); nothing of the account leaks into them.
    expect(fakes.events.map((e) => e.type)).not.toContain('identity.account-created.v1');

    // The signed-in agent reads its own account; another population is refused.
    expect(await facade.ownAccount(as(NEW_AGENT, 'agent'))).toEqual({
      ok: true,
      value: {
        accountId: NEW_AGENT,
        emailNormalized: INVITEE.toLowerCase(),
        displayName: NAME,
      },
    });
    expect(await facade.ownAccount(as(ADMIN, 'admin'))).toMatchObject({ ok: false });
    expect(await facade.ownAccount(anonymous())).toMatchObject({ ok: false });

    // An accepted invitation is used up.
    expect(await facade.findInvitation(anonymous(), { token, origin: ORIGIN })).toEqual({
      ok: false,
      error: { code: 'invitation.rejected' },
    });
    expect(await accept(token, ready)).toMatchObject({
      ok: false,
      error: { code: 'invitation.rejected' },
    });
  });

  it('refuses a wrong first code and keeps the invitation pending', async () => {
    const { invitationId, token } = await agentInvitation();
    const ready = await started(token);
    const wrong = String((Number(codeFor(ready.secret)) + 500_000) % 1_000_000).padStart(6, '0');
    expect(await accept(token, ready, { code: wrong })).toMatchObject({
      ok: false,
      error: { code: 'second-factor.invalid' },
    });
    expect(fakes.accounts.has(NEW_AGENT)).toBe(false);
    expect(fakes.invitations.get(invitationId)).toMatchObject({ state: 'pending' });
    expect((await accept(token, ready)).ok).toBe(true);
  });

  it('refuses an account id already used, and a malformed one', async () => {
    const { token } = await agentInvitation();
    const ready = await started(token);
    expect(await accept(token, ready, { accountId: ADMIN })).toMatchObject({ ok: false });
    expect(fakes.accounts.get(ADMIN)!.population).toBe('admin');
    expect(await accept(token, ready, { accountId: 'not-a-uuid' })).toMatchObject({ ok: false });
    expect(fakes.agentAccess.size).toBe(0);
  });

  it('the agent token is refused by the admin and seller acceptances', async () => {
    const { invitationId, token } = await agentInvitation();
    const admin = await app.get(StartAdminInvitationAcceptance).execute(anonymous(), {
      token,
      displayName: NAME,
      password: PASSWORD,
      client: CLIENT,
    });
    expect(admin).toMatchObject({ ok: false, error: { code: 'invitation.rejected' } });
    // A well-formed secret and tag (from the agent start), so only the invitation can refuse.
    const ready = await started(token);
    const acceptedAsAdmin = await app.get(AcceptAdminInvitation).execute(anonymous(), {
      token,
      displayName: NAME,
      password: PASSWORD,
      secret: ready.secret,
      tag: ready.tag,
      expiresAt: ready.expiresAt.toString(),
      code: codeFor(ready.secret),
      client: CLIENT,
    });
    expect(acceptedAsAdmin).toMatchObject({ ok: false, error: { code: 'invitation.rejected' } });
    const acceptedAsSeller = await app.get(AcceptSellerInvitation).execute(anonymous(), {
      token,
      password: PASSWORD,
      displayName: NAME,
      client: CLIENT,
    });
    expect(acceptedAsSeller).toMatchObject({ ok: false });
    expect(fakes.invitations.get(invitationId)).toMatchObject({ state: 'pending' });
    expect([...fakes.accounts.values()].map((a) => a.population)).toEqual(['admin']);
    expect(fakes.agentAccess.size).toBe(0);
  });

  it('an admin token is refused by every step of the agent join', async () => {
    // A well-formed secret and tag from an agent start, so only the invitation can refuse.
    const agent = await agentInvitation();
    const ready = await started(agent.token);
    // The first-admin routine needs a Market with no admin yet.
    fakes.accounts.delete(ADMIN);
    const issued = await app
      .get(IssueFirstAdminInvitation)
      .execute(system(), { email: 'second.admin@example.com' });
    expect(issued.ok).toBe(true);
    const event = fakes.events.filter((e) => e.type === 'identity.invitation-issued.v1').at(-1)!;
    await app.get(SendInvitationMail).execute(system(), {
      delivery: delivery('identity.invitation-mail'),
      invitationId: (event.payload as { invitationId: Id }).invitationId,
      aggregateVersion: event.aggregateVersion,
    });
    const token = tokenOfLastMail();
    expect(await facade.findInvitation(anonymous(), { token, origin: ORIGIN })).toEqual({
      ok: false,
      error: { code: 'invitation.rejected' },
    });
    expect(
      await facade.startAcceptance(anonymous(), {
        token,
        displayName: NAME,
        password: PASSWORD,
        origin: ORIGIN,
      }),
    ).toMatchObject({ ok: false, error: { code: 'invitation.rejected' } });
    expect(await accept(token, ready)).toMatchObject({
      ok: false,
      error: { code: 'invitation.rejected' },
    });
    expect(fakes.accounts.has(NEW_AGENT)).toBe(false);
  });

  it('refuses an expired agent invitation alike', async () => {
    const { token } = await agentInvitation();
    clock.advance(Temporal.Duration.from({ hours: 30 * 24 }));
    expect(await facade.findInvitation(anonymous(), { token, origin: ORIGIN })).toEqual({
      ok: false,
      error: { code: 'invitation.rejected' },
    });
  });
});
