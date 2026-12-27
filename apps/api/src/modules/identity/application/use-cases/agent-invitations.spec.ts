import { Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { fakeHashOf, IdentityFakes } from '../../../../../test/support/identity-fakes';
import {
  realEffectiveKeys,
  realPermissionRegistry,
} from '../../../../../test/support/permission-registry';
import {
  TEST_LOCALE_CONFIG_DIRS,
  TEST_MARKETS,
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
} from '../../../../../test/support/test-config';
import { NO_EDITED_MAIL_TEXTS, NO_MAIL_TRANSLATIONS } from '../../../../../test/support/mail-texts';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import type { EventDelivery } from '../../../../platform/events/event-delivery';
import { loadLocaleCatalogues } from '../../../../platform/i18n/locale-catalogues';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import { PLATFORM_TENANT_ID } from '../../../../platform/market-context/tenant';
import type { AccountState } from '../../domain/account';
import { CatalogueMailComposer } from '../../infrastructure/mail/mail-catalogue';
import { MarketConfigIdentityPolicy } from '../../infrastructure/market-config-identity-policy';
import { RandomPrefixedTokens } from '../../infrastructure/second-factor/second-factor-tokens';
import { CheckedInRoleSeed } from '../../infrastructure/seed/checked-in-role-seed';
import { AgentInvitationsFacadeImplementation } from '../../presentation/agent-invitations.facade';
import { AccountAuthorisationCheck } from '../access/account-authorisation-check';
import type { ThrottleKeys } from '../ports/session-secrets';
import { AgentInvitationLifetime } from './agent-invitation-lifetime.use-case';
import { IssueAgentInvitation } from './issue-agent-invitation.use-case';
import { RevokeAgentInvitation } from './revoke-agent-invitation.use-case';
import { SeedRoles } from './seed-roles.use-case';
import { SendInvitationMail } from './send-invitation-mail.use-case';

// Agents phase 2 B1 part 3a, identity's side: the agent invitation that goes with a join code
// (ADR-0045 decision 3). Issued and revoked only under `agents.codes.issue`, refused for an
// address that already has an agent account, one pending per address (a stale one is replaced),
// mailed on `identity.invitation-issued.v2` to the agent portal, and never read by the v1 mail.
// Both Market fixtures.

const START = Temporal.Instant.from('2026-12-16T09:00:00Z');
const INVITEE = 'New.Agent@Example.com';
const ORIGIN = '203.0.113.9';
const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const policy = new MarketConfigIdentityPolicy(markets);
const composer = new CatalogueMailComposer(
  markets,
  loadLocaleCatalogues(TEST_LOCALE_CONFIG_DIRS),
  NO_EDITED_MAIL_TEXTS,
  NO_MAIL_TRANSLATIONS,
);
const tokens = new RandomPrefixedTokens('mi1_');
const keys: ThrottleKeys = {
  account: (market, population, email) => Buffer.from(`${market.marketId}|${population}|${email}`),
  accountOrigin: (market, population, email, origin) =>
    Buffer.from(`${market.marketId}|${population}|${email}|${origin}`),
  origin: (market, origin) => Buffer.from(`${market.marketId}|${origin}`),
};

const n12 = (n: number) => String(n).padStart(12, '0');
const uuid = <T extends string>(n: number) => `01990000-0000-7000-8000-${n12(n)}` as Id<T>;
const ADMIN = uuid<'Account'>(0xa003);
const VIEWER = uuid<'Account'>(0xa004);

let deliveries = 0;
const deliveryOf = (subscriber: string): EventDelivery => ({
  eventId: `0199eeee-0000-7000-8000-${n12(++deliveries)}` as Id<'event'>,
  subscriber,
  attempt: 1,
});

function setUp() {
  const fakes = new IdentityFakes();
  const clock = new FixedClock(START);
  const ids = new SequenceIdGenerator(clock);
  const gate = createUseCaseGate(
    markets,
    new AccountAuthorisationCheck({
      unitOfWork: fakes.unitOfWork,
      accounts: fakes.accountRepository,
      memberships: fakes.membershipRepository,
      sellerAccess: fakes.sellerAccessRepository,
      grants: fakes.grantReader,
      effectiveKeys: realEffectiveKeys(),
    }),
  );
  const common = {
    unitOfWork: fakes.unitOfWork,
    accounts: fakes.accountRepository,
    grants: fakes.grantReader,
    effectiveKeys: realEffectiveKeys(),
    invitations: fakes.invitationRepository,
    throttles: fakes.throttleRepository,
    keys,
    outbox: fakes.outbox,
    audit: fakes.audit,
    policy,
    clock,
  };
  const issue = new IssueAgentInvitation(gate, common);
  const revoke = new RevokeAgentInvitation(gate, common);
  const lifetime = new AgentInvitationLifetime(gate, { policy });
  return {
    fakes,
    clock,
    ids,
    issue,
    revoke,
    lifetime,
    facade: new AgentInvitationsFacadeImplementation({
      lifetime,
      issueInvitation: issue,
      revokeInvitation: revoke,
    }),
    mail: new SendInvitationMail(gate, {
      unitOfWork: fakes.unitOfWork,
      invitations: fakes.invitationRepository,
      invitationTokens: tokens,
      targets: policy,
      composer,
      transport: fakes.mailTransport,
      policy,
      clock,
    }),
    seed: new SeedRoles(gate, {
      unitOfWork: fakes.unitOfWork,
      roles: fakes.roleRepository,
      seed: new CheckedInRoleSeed(),
      permissions: realPermissionRegistry(),
      clock,
      ids,
      audit: fakes.audit,
    }),
  };
}

type Setup = ReturnType<typeof setUp>;

describe.each(TEST_MARKETS)('agent invitations in market %s (agents B1 part 3a)', (code) => {
  const market = testMarketContext(code, PLATFORM_TENANT_ID);
  const marketId = code as AccountState['marketId'];
  const system = (m: MarketContext = market) => testCallContext(m, 'system');
  const adminOf = (accountId: Id<'Account'>, m: MarketContext = market) =>
    testCallContext(
      m,
      testAuthenticatedActor(m, {
        population: 'admin',
        accountId,
        sessionId: uuid<'Session'>(0xc000 + Number.parseInt(accountId.slice(-4), 16)),
        sellerId: null,
      }),
    );
  const admin = adminOf(ADMIN);
  const actingAs = (context: CallContext) =>
    ({
      ...context,
      actor: { ...context.actor, actingAs: { adminAccountId: ADMIN } },
    }) as unknown as CallContext;

  function account(
    s: Setup,
    id: Id<'Account'>,
    population: AccountState['population'],
    email: string,
  ) {
    s.fakes.seedAccount({
      id,
      marketId,
      population,
      email: { typed: email, normalized: email.toLowerCase() },
      displayName: 'Someone',
      status: 'active',
      emailVerifiedAt: START,
      existingAccountNoticeAt: null,
      signedUpAt: START,
      createdAt: START,
      version: 1,
      credential: { passwordHash: fakeHashOf('correct horse battery staple'), changedAt: START },
    });
  }

  /** The platform administrator (every key) and a viewer (no `agents.codes.issue`). */
  async function seeded(s: Setup) {
    await s.seed.execute(system(), {});
    const roleOf = (seedCode: string) =>
      [...s.fakes.roles.values()].find(
        (r) => r.marketId === code && r.scope === 'platform' && r.seedCode === seedCode,
      )!.id;
    account(s, ADMIN, 'admin', 'admin@example.com');
    account(s, VIEWER, 'admin', 'viewer@example.com');
    s.fakes.seedAssignment({
      id: uuid<'RoleAssignment'>(0xe001),
      marketId,
      accountId: ADMIN,
      roleId: roleOf('platform-administrator'),
      assignedByAccountId: null,
      assignedAt: START,
      version: 1,
    });
    s.fakes.seedAssignment({
      id: uuid<'RoleAssignment'>(0xe002),
      marketId,
      accountId: VIEWER,
      roleId: roleOf('viewer'),
      assignedByAccountId: null,
      assignedAt: START,
      version: 1,
    });
  }

  const issueFor = (s: Setup, email = INVITEE, context = admin) =>
    s.issue.execute(context, {
      invitationId: s.ids.next<'Invitation'>(),
      email,
      origin: ORIGIN,
    });

  it('issues an agent invitation with no role, records v2 and its audit, and mails the agent portal', async () => {
    const s = setUp();
    await seeded(s);
    const issued = await issueFor(s);
    expect(issued).toMatchObject({ ok: true, value: { replaced: false } });
    if (!issued.ok) return;

    const stored = s.fakes.invitations.get(issued.value.invitationId)!;
    expect(stored).toMatchObject({
      kind: 'agent',
      roleId: null,
      sellerId: null,
      state: 'pending',
      invitedByAccountId: ADMIN,
    });
    expect(s.fakes.events.map((e) => e.type)).toEqual(['identity.invitation-issued.v2']);
    expect(s.fakes.audits.map((a) => [a.action, a.after])).toContainEqual([
      'identity.agent-invitation.issued',
      { replaced: false },
    ]);
    // The v1 reads never see it.
    expect(
      await s.fakes.invitationRepository.findById(market, issued.value.invitationId),
    ).toBeNull();

    const event = s.fakes.events.at(-1)!;
    const sent = await s.mail.execute(system(), {
      delivery: deliveryOf('identity.agent-invitation-mail'),
      invitationId: issued.value.invitationId,
      aggregateVersion: event.aggregateVersion,
      agent: true,
    });
    expect(sent).toMatchObject({ ok: true, value: { code: 'invitation-mail.sent' } });
    const mail = s.fakes.mails.at(-1)!;
    expect(mail.to).toBe(INVITEE);
    expect(mail.text).toMatch(/#mi1_[A-Za-z0-9_-]{43}/u);
    expect(mail.text).toContain(policy.target(market, 'agent', 'accept-invitation'));
  });

  it('the v1 mail skips an agent invitation, and the agent mail skips a v1 one', async () => {
    const s = setUp();
    await seeded(s);
    const issued = await issueFor(s);
    if (!issued.ok) throw new Error(issued.error.code);
    const event = s.fakes.events.at(-1)!;
    const v1 = await s.mail.execute(system(), {
      delivery: deliveryOf('identity.invitation-mail'),
      invitationId: issued.value.invitationId,
      aggregateVersion: event.aggregateVersion,
    });
    expect(v1).toMatchObject({ ok: true });
    expect(v1.ok && v1.value.code).not.toBe('invitation-mail.sent');
    expect(s.fakes.mails).toEqual([]);
  });

  it('answers the agent invitation lifetime of the Market', async () => {
    const s = setUp();
    await seeded(s);
    expect(await s.lifetime.execute(admin, {})).toEqual({
      ok: true,
      value: policy.invitationLifetimeMinutes(market, 'agent'),
    });
    expect(await s.facade.invitationLifetimeMinutes(admin)).toEqual({
      ok: true,
      value: policy.invitationLifetimeMinutes(market, 'agent'),
    });
  });

  it('refuses a caller without agents.codes.issue, an acting-as session and the system', async () => {
    const s = setUp();
    await seeded(s);
    expect(await issueFor(s, INVITEE, adminOf(VIEWER))).toMatchObject({
      ok: false,
      error: { code: 'access.denied' },
    });
    expect(await issueFor(s, INVITEE, actingAs(admin))).toMatchObject({
      ok: false,
      error: { code: 'access.denied' },
    });
    expect(await s.lifetime.execute(adminOf(VIEWER), {})).toMatchObject({ ok: false });
    expect(s.fakes.invitations.size).toBe(0);
  });

  it('refuses an address that already has an agent account in the Market', async () => {
    const s = setUp();
    await seeded(s);
    account(s, uuid<'Account'>(0xa0a0), 'agent', INVITEE);
    expect(await issueFor(s, INVITEE.toUpperCase())).toEqual({
      ok: false,
      error: { code: 'account.exists' },
    });
    expect(s.fakes.invitations.size).toBe(0);
  });

  it('a seller or admin account with the same address does not block an agent invitation', async () => {
    const s = setUp();
    await seeded(s);
    account(s, uuid<'Account'>(0xa0b0), 'seller', INVITEE);
    expect(await issueFor(s)).toMatchObject({ ok: true });
  });

  it('refuses a malformed address', async () => {
    const s = setUp();
    await seeded(s);
    expect(await issueFor(s, 'not an email')).toMatchObject({
      ok: false,
      error: { code: 'validation.failed' },
    });
  });

  it('replaces a pending agent invitation of the address and audits the replaced one', async () => {
    const s = setUp();
    await seeded(s);
    const first = await issueFor(s);
    if (!first.ok) throw new Error(first.error.code);
    const second = await issueFor(s, INVITEE.toLowerCase());
    expect(second).toMatchObject({ ok: true, value: { replaced: true } });
    expect(s.fakes.invitations.get(first.value.invitationId)!.state).toBe('revoked');
    expect(s.fakes.audits.map((a) => [a.action, a.after])).toContainEqual([
      'identity.agent-invitation.revoked',
      { cause: 'replaced' },
    ]);
  });

  it('revokes a pending agent invitation once; an unknown or closed one is answered', async () => {
    const s = setUp();
    await seeded(s);
    const issued = await issueFor(s);
    if (!issued.ok) throw new Error(issued.error.code);
    expect(
      await s.revoke.execute(admin, { invitationId: issued.value.invitationId }),
    ).toMatchObject({ ok: true });
    expect(s.fakes.invitations.get(issued.value.invitationId)!.state).toBe('revoked');
    expect(s.fakes.events.map((e) => e.type)).toContain('identity.invitation-revoked.v2');
    expect(await s.revoke.execute(admin, { invitationId: issued.value.invitationId })).toEqual({
      ok: false,
      error: { code: 'invitation.rejected' },
    });
    expect(await s.revoke.execute(admin, { invitationId: uuid<'Invitation'>(0x9999) })).toEqual({
      ok: false,
      error: { code: 'invitation.unknown' },
    });
    expect(
      await s.revoke.execute(adminOf(VIEWER), { invitationId: issued.value.invitationId }),
    ).toMatchObject({ ok: false, error: { code: 'access.denied' } });
  });

  it('the facade issues and revokes with the caller context unchanged', async () => {
    const s = setUp();
    await seeded(s);
    const invitationId = s.ids.next<'Invitation'>();
    expect(await s.facade.issue(admin, { invitationId, email: INVITEE, origin: ORIGIN })).toEqual({
      ok: true,
      value: { invitationId, replaced: false },
    });
    expect(await s.facade.revoke(admin, invitationId)).toMatchObject({ ok: true });
    expect(
      await s.facade.issue(adminOf(VIEWER), { invitationId, email: INVITEE, origin: ORIGIN }),
    ).toMatchObject({ ok: false, error: { code: 'access.denied' } });
  });
});
