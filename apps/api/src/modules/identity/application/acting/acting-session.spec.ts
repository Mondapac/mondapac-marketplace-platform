import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  SequenceIdGenerator,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { fakeHashOf, IdentityFakes } from '../../../../../test/support/identity-fakes';
import { realEffectiveKeys } from '../../../../../test/support/permission-registry';
import { FakeStepUp } from '../../../../../test/support/step-up-fakes';
import {
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
  TEST_MARKETS,
} from '../../../../../test/support/test-config';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import {
  UseCase,
  type AccessDeclaration,
  type PermissionKey,
  type UseCaseGate,
} from '../../../../platform/authz';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import { PLATFORM_TENANT_ID } from '../../../../platform/market-context/tenant';
import { ACTING_OPENINGS_PER_HOUR } from '../../domain/acting-session';
import type { RoleState } from '../../domain/role';
import { openSession } from '../../domain/session';
import { MarketConfigIdentityPolicy } from '../../infrastructure/market-config-identity-policy';
import { CheckedInRoleSeed } from '../../infrastructure/seed/checked-in-role-seed';
import {
  RandomHandoverTokens,
  RandomSessionTokens,
} from '../../infrastructure/sessions/random-session-tokens';
import { AccountAuthorisationCheck } from '../access/account-authorisation-check';
import { SellerJobIdentityResolver, SessionAuthenticator } from '../access/session-authenticator';
import { DescribeActor } from '../use-cases/describe-actor.use-case';
import { EnterSellerPanel } from '../use-cases/enter-seller-panel.use-case';
import { OpenSellerPanel } from '../use-cases/open-seller-panel.use-case';
import { PurgeExpired } from '../use-cases/purge-expired.use-case';
import { SignOut } from '../use-cases/sign-out.use-case';
import { endUnpermittedActingSessions } from './end-acting-sessions';

// SEL-08 "Login as Seller" (ADR-0088) in memory, on both Market fixtures: open with a code and a
// reason, enter once, look only, one audit row for every entry, page and end. The PostgreSQL side is
// test/db/acting-sessions.db-spec.ts.

const START = Temporal.Instant.from('2026-12-31T02:00:00Z');
const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const id = <T extends string>(n: number) =>
  `01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}` as Id<T>;
const ADMIN = id<'Account'>(0xa1);
const SUPPORT = id<'Account'>(0xa2);
const OWNER = id<'Account'>(0xb1);
const SELLER = id<'Seller'>(0xc1);
const PANEL = 'https://seller.example.test';

const ran = () => Promise.resolve({ ok: true as const, value: 'ran' });

/** A page's read, a read nobody opened to an acting admin, and a change. */
class ViewOrders extends UseCase<object, string, never> {
  static override readonly access: AccessDeclaration = {
    name: 'probe.view-orders',
    rule: { kind: 'permissions', allOf: ['ordering.seller-order.view' as PermissionKey] },
    whenActingAs: 'allow',
  };
  constructor(gate: UseCaseGate) {
    super(gate);
  }
  protected handle() {
    return ran();
  }
}
class NotOpened extends UseCase<object, string, never> {
  static override readonly access: AccessDeclaration = {
    name: 'probe.not-opened',
    rule: { kind: 'permissions', allOf: ['ordering.seller-order.view' as PermissionKey] },
  };
  constructor(gate: UseCaseGate) {
    super(gate);
  }
  protected handle() {
    return ran();
  }
}
class EditStock extends UseCase<object, string, never> {
  static override readonly access: AccessDeclaration = {
    name: 'probe.edit',
    rule: { kind: 'permissions', allOf: ['inventory.stock.edit' as PermissionKey] },
    whenActingAs: 'allow',
  };
  constructor(gate: UseCaseGate) {
    super(gate);
  }
  protected handle() {
    return ran();
  }
}

describe.each(TEST_MARKETS)('Login as Seller in market %s', (code) => {
  const market = testMarketContext(code, PLATFORM_TENANT_ID);
  const policy = new MarketConfigIdentityPolicy(markets);
  const effectiveKeys = realEffectiveKeys();
  const tokens = new RandomSessionTokens();
  const handoverTokens = new RandomHandoverTokens();
  let fakes: IdentityFakes;
  let clock: FixedClock;
  let stepUp: FakeStepUp;
  let roles: Map<string, RoleState>;
  let sessionNumber: number;

  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    fakes = new IdentityFakes();
    clock = new FixedClock(START);
    stepUp = new FakeStepUp();
    sessionNumber = 0xd0;
    roles = new Map(
      new CheckedInRoleSeed().roles().map((seeded, n): [string, RoleState] => {
        const role: RoleState = {
          id: id<'Role'>(0xe00 + n),
          marketId: market.marketId,
          scope: seeded.scope,
          kind: seeded.kind,
          seedCode: seeded.seedCode,
          seedVersion: seeded.seedVersion,
          sellerId: null,
          permissionKeys: seeded.kind === 'system' ? [] : [...seeded.permissionKeys].sort(),
          version: 1,
          createdAt: START,
        };
        fakes.seedRole(role);
        return [`${seeded.scope}:${seeded.kind}:${seeded.seedCode}`, role];
      }),
    );
    account(ADMIN, 'admin', 'Sam Lee');
    account(SUPPORT, 'admin', 'Kim Fox');
    account(OWNER, 'seller', 'Noor');
    assign(ADMIN, systemRole('platform'));
    assign(
      SUPPORT,
      [...roles.values()].find((r) => r.scope === 'platform' && r.kind !== 'system')!,
    );
    assign(OWNER, systemRole('seller'));
    seller('approved');
    fakes.seedMembership({
      id: id<'SellerMembership'>(0xf1),
      marketId: market.marketId,
      accountId: OWNER,
      sellerId: SELLER,
      state: 'active',
      removedAt: null,
      version: 1,
      createdAt: START,
    });
  });
  afterEach(() => jest.restoreAllMocks());

  const systemRole = (scope: string) =>
    [...roles.values()].find((r) => r.scope === scope && r.kind === 'system')!;
  function account(accountId: Id<'Account'>, population: 'admin' | 'seller', name: string) {
    const email = `${accountId}@example.com`;
    fakes.seedAccount({
      id: accountId,
      marketId: market.marketId,
      population,
      email: { typed: email, normalized: email },
      displayName: name,
      status: 'active',
      emailVerifiedAt: START,
      existingAccountNoticeAt: null,
      signedUpAt: START,
      createdAt: START,
      version: 1,
      credential: { passwordHash: fakeHashOf('x'), changedAt: START },
    });
  }
  function assign(accountId: Id<'Account'>, role: RoleState) {
    const key = [...fakes.assignments.keys()].find(
      (k) => fakes.assignments.get(k)!.accountId === accountId,
    );
    if (key !== undefined) fakes.assignments.delete(key);
    fakes.seedAssignment({
      id: id<'RoleAssignment'>(parseInt(accountId.slice(-4), 16) + 0x1000),
      marketId: market.marketId,
      accountId,
      roleId: role.id,
      assignedByAccountId: null,
      assignedAt: START,
      version: 1,
    });
  }
  const seller = (state: 'approved' | 'suspended' | 'pending') =>
    fakes.seedSellerAccess({
      sellerId: SELLER,
      marketId: market.marketId,
      origin: 'self',
      state,
      stateChangedAt: START,
      reapplyCount: 0,
      registeredAt: START,
      version: 1,
      createdAt: START,
    });

  const gate = () =>
    createUseCaseGate(
      markets,
      new AccountAuthorisationCheck({
        unitOfWork: fakes.unitOfWork,
        accounts: fakes.accountRepository,
        memberships: fakes.membershipRepository,
        sellerAccess: fakes.sellerAccessRepository,
        grants: fakes.grantReader,
        effectiveKeys,
      }),
    );
  const shared = () => ({
    unitOfWork: fakes.unitOfWork,
    accounts: fakes.accountRepository,
    grants: fakes.grantReader,
    effectiveKeys,
    sellerAccess: fakes.sellerAccessRepository,
    sessions: fakes.sessionRepository,
    acting: fakes.acting,
    audit: fakes.audit,
    tokens,
    handoverTokens,
    clock,
  });
  const authenticator = () => new SessionAuthenticator(shared());

  /** A signed-in admin, as sign-in makes one. */
  async function signIn(accountId: Id<'Account'> = ADMIN): Promise<CallContext> {
    const sessionId = id<'Session'>((sessionNumber += 1));
    await fakes.sessionRepository.add(
      market,
      openSession({
        id: sessionId,
        marketId: market.marketId,
        accountId,
        population: 'admin',
        transport: 'cookie',
        lifetime: policy.sessionLifetime(market, 'admin')!,
        now: clock.now(),
      }),
      tokens.issue().tokenHash,
    );
    const actor = { population: 'admin', accountId, sessionId, sellerId: null } as const;
    return testCallContext(market, testAuthenticatedActor(market, actor));
  }

  let ids: SequenceIdGenerator;
  beforeEach(() => (ids = new SequenceIdGenerator(clock)));
  const open = (context: CallContext, input: object = {}) =>
    new OpenSellerPanel(gate(), {
      ...shared(),
      sellerAccounts: fakes.sellerAccountReader,
      stepUpConsumer: stepUp,
      targets: { target: () => `${PANEL}/sign-in` },
      ids,
    }).execute(context, { sellerId: SELLER, reason: 'support-request', ...input });
  const enter = (handover: unknown, currentToken: string | null = null) =>
    new EnterSellerPanel(gate(), shared()).execute(testCallContext(market, 'anonymous'), {
      handover,
      currentToken,
    });
  const authenticate = (token: string) =>
    authenticator().authenticate(market, { token, transport: 'cookie' });

  async function opened(context?: CallContext) {
    const answer = await open(context ?? (await signIn()));
    if (!answer.ok) throw new Error(`not opened: ${answer.error.code}`);
    return new URL(answer.value.url).hash.slice(1);
  }
  /** Opens and enters; answers the session token and the acting admin's context. */
  async function inside(context?: CallContext) {
    const entered = await enter(await opened(context));
    if (!entered.ok) throw new Error(`not entered: ${entered.error.code}`);
    const { token } = entered.value;
    const actor = await authenticate(token);
    if (!actor.ok) throw new Error('not authenticated');
    return { token, actor: actor.value, context: testCallContext(market, actor.value) };
  }
  const audited = (verb: string) =>
    fakes.audits.filter((row) => row.action === `identity.seller-panel.${verb}`);
  const endedWith = () => audited('closed').map((row) => (row.after as { reason: string }).reason);

  describe('opening', () => {
    it('answers the panel address with the token in the fragment only, and writes one audit row', async () => {
      const answer = await open(await signIn());

      expect(answer).toMatchObject({
        ok: true,
        value: { code: 'seller-panel.opened', endsAt: START.add({ minutes: 30 }).toString() },
      });
      const url = new URL(answer.ok ? answer.value.url : '');
      expect(url.origin + url.pathname + url.search).toBe(`${PANEL}/support-session`);
      expect(url.hash).toMatch(/^#mh1_[\w-]{43}$/);
      expect(stepUp.subjects).toEqual([SELLER]);
      expect(audited('opened')).toEqual([
        expect.objectContaining({
          actor: 'authenticated',
          targetId: SELLER,
          after: expect.objectContaining({
            ownerAccountId: OWNER,
            reason: 'support-request',
          }) as unknown,
        }),
      ]);
      // The secret is nowhere but in the answer.
      expect(JSON.stringify([fakes.audits, fakes.acting.rows])).not.toContain(url.hash.slice(1));
    });

    it('needs a fresh code, and stores nothing without one', async () => {
      stepUp.proofs = 0;
      expect(await open(await signIn())).toMatchObject({
        ok: false,
        error: { code: 'second-factor.required', actionKey: 'identity.seller-panel.open' },
      });
      expect(fakes.acting.rows).toEqual([]);
      expect(fakes.audits).toEqual([]);
    });

    it.each([
      ['a reason outside the list', { reason: 'because' }, 'reason.invalid'],
      ['no reason', { reason: undefined }, 'reason.invalid'],
      ['a malformed seller', { sellerId: 'x' }, 'seller.unknown'],
      ['an unknown seller', { sellerId: id<'Seller'>(0xcf) }, 'seller.unknown'],
    ])('refuses %s and spends no code', async (_name, input, expected) => {
      expect(await open(await signIn(), input)).toEqual({ ok: false, error: { code: expected } });
      expect(stepUp.subjects).toEqual([]);
    });

    it.each(['pending', 'suspended'] as const)('refuses a %s seller', async (state) => {
      seller(state);
      expect(await open(await signIn())).toEqual({
        ok: false,
        error: { code: 'seller-panel.not-approved' },
      });
    });

    it('refuses an admin without the permission, and an acting admin', async () => {
      const denied = { ok: false, error: { code: 'access.denied' } };
      expect(await open(await signIn(SUPPORT))).toEqual(denied);
      const { context } = await inside();
      expect(await open(context)).toEqual(denied);
    });

    it('keeps one open per admin: the older one ends and is recorded', async () => {
      const admin = await signIn();
      const first = await inside(admin);
      await opened(admin);
      expect((await authenticate(first.token)).ok).toBe(false);
      expect(endedWith()).toEqual(['replaced']);
    });

    it('stops after the hourly number of openings', async () => {
      const admin = await signIn();
      for (let n = 0; n < ACTING_OPENINGS_PER_HOUR; n += 1) await opened(admin);
      expect(await open(admin)).toEqual({ ok: false, error: { code: 'seller-panel.too-many' } });
      clock.advance(Temporal.Duration.from({ minutes: 61 }));
      expect((await open(await signIn())).ok).toBe(true);
    });
  });

  describe('entering', () => {
    const invalid = { ok: false, error: { code: 'handover.invalid' } };

    it('works once, and only inside a minute', async () => {
      const handover = await opened();
      expect((await enter(handover)).ok).toBe(true);
      expect(await enter(handover)).toEqual(invalid);

      const late = await opened();
      clock.advance(Temporal.Duration.from({ seconds: 60 }));
      expect(await enter(late)).toEqual(invalid);
      for (const wrong of [
        undefined,
        '',
        'mh1_x',
        tokens.issue().token,
        handoverTokens.issue().token,
      ])
        expect(await enter(wrong)).toEqual(invalid);
    });

    it('never takes the place of a real seller session, and leaves the link usable', async () => {
      const real = tokens.issue();
      await fakes.sessionRepository.add(
        market,
        openSession({
          id: id<'Session'>(0xdd),
          marketId: market.marketId,
          accountId: OWNER,
          population: 'seller',
          sellerId: SELLER,
          transport: 'cookie',
          lifetime: policy.sessionLifetime(market, 'seller')!,
          now: START,
        }),
        real.tokenHash,
      );
      const handover = await opened();
      expect(await enter(handover, real.token)).toEqual({
        ok: false,
        error: { code: 'seller-session.open' },
      });
      expect((await enter(handover)).ok).toBe(true);
    });

    it.each([
      ['the seller was suspended', () => void seller('suspended')],
      [
        'the admin lost the permission',
        () =>
          assign(
            ADMIN,
            [...roles.values()].find((r) => r.scope === 'platform' && r.kind !== 'system')!,
          ),
      ],
    ])('refuses when %s in between', async (_name, change) => {
      const handover = await opened();
      change();
      expect(await enter(handover)).toEqual(invalid);
    });

    it('makes the admin an actor of the seller, under their own account', async () => {
      const { actor } = await inside();
      expect(actor).toMatchObject({
        population: 'seller',
        accountId: ADMIN,
        sellerId: SELLER,
        actingAs: { adminAccountId: ADMIN, sellerId: SELLER, ownerAccountId: OWNER },
      });
    });
  });

  describe('inside the panel', () => {
    it('reads what is opened to it, and nothing else', async () => {
      const { context } = await inside();
      const denied = { ok: false, error: { code: 'access.denied' } };
      expect(await new ViewOrders(gate()).execute(context, {})).toEqual({ ok: true, value: 'ran' });
      expect(await new NotOpened(gate()).execute(context, {})).toEqual(denied);
      expect(await new EditStock(gate()).execute(context, {})).toEqual(denied);
    });

    it('is described with the name of the admin and only the keys of its views', async () => {
      const { context } = await inside();
      const summary = await new DescribeActor(gate(), {
        ...shared(),
        factors: fakes.factorRepository,
        records: fakes.recordRepository,
        policy,
      }).execute(context, {});
      expect(summary).toMatchObject({
        ok: true,
        value: {
          accountId: ADMIN,
          sellerId: SELLER,
          roleId: null,
          actingAs: { adminName: 'Sam Lee' },
        },
      });
      const keys = summary.ok ? summary.value.permissionKeys : [];
      expect(keys).toContain('ordering.seller-order.view');
      expect(keys.filter((key) => !key.endsWith('.view'))).toEqual([]);
      expect(keys).not.toContain('customers.seller-customers.view');
    });

    it('records each page once, and never what every page asks for by itself', async () => {
      const { context } = await inside();
      const see = (route: string, recordId: string | null = null) =>
        authenticator().recordActingView(context, { route, recordId });
      await see('ordering/seller/orders');
      await see('ordering/seller/orders');
      await see('ordering/seller/orders/:orderId', id(0x77));
      await see('identity/seller/session');
      await see('something/new');
      const row = (view: string, recordId: string | null) =>
        expect.objectContaining({
          targetId: SELLER,
          after: expect.objectContaining({ view, pageRecordId: recordId }) as unknown,
        }) as unknown;
      expect(audited('viewed')).toEqual([
        row('orders', null),
        row('order', id(0x77)),
        row('other', null),
      ]);
    });

    it('is never resumed by a job', async () => {
      const { actor } = await inside();
      const resolver = new SellerJobIdentityResolver({
        ...shared(),
        memberships: fakes.membershipRepository,
      });
      for (const accountId of [ADMIN, OWNER])
        expect(
          await resolver.resumeSeller(market, {
            accountId,
            sessionId: actor.sessionId,
            sellerId: SELLER,
          }),
        ).toBeNull();
    });
  });

  describe('ending', () => {
    const minutes = (n: number) => clock.advance(Temporal.Duration.from({ minutes: n }));

    it('ends with Close, and records it', async () => {
      const { token, context } = await inside();
      const signOut = new SignOut(gate(), { ...shared(), outbox: fakes.outbox });
      expect((await signOut.execute(context, {})).ok).toBe(true);
      expect((await authenticate(token)).ok).toBe(false);
      expect(endedWith()).toEqual(['closed']);
      expect(fakes.events).toEqual([]);
    });

    it('ends after 15 idle minutes, and after 30 whatever happens', async () => {
      const idle = await inside();
      minutes(15);
      expect((await authenticate(idle.token)).ok).toBe(false);
      const admin = await signIn();
      const busy = await inside(admin);
      for (const step of [10, 10, 9]) {
        minutes(step);
        // The admin session it stands on stays in use too (it has an idle limit of its own).
        if (admin.actor.kind === 'authenticated')
          await fakes.sessionRepository.touch(
            market,
            admin.actor.sessionId,
            clock.now(),
            clock.now(),
          );
        expect((await authenticate(busy.token)).ok).toBe(true);
      }
      minutes(1);
      expect((await authenticate(busy.token)).ok).toBe(false);
    });

    it.each([
      [
        'the admin signs out',
        'admin-session-ended',
        (admin: CallContext) => {
          const { actor } = admin;
          if (actor.kind !== 'authenticated') throw new Error('admin');
          return fakes.sessionRepository.revoke(
            admin,
            actor.sessionId,
            ADMIN,
            'sign-out',
            clock.now(),
          );
        },
      ],
      [
        'the password of the admin changes',
        'admin-session-ended',
        (admin: CallContext) =>
          fakes.sessionRepository.revokeAllOf(admin, ADMIN, 'password-changed', clock.now(), null),
      ],
      [
        'the password of the owner changes',
        'owner-sessions-ended',
        (admin: CallContext) =>
          fakes.sessionRepository.revokeAllOf(admin, OWNER, 'password-changed', clock.now(), null),
      ],
      [
        'the seller is suspended',
        'seller-access-changed',
        (admin: CallContext) =>
          fakes.sessionRepository.revokeAllOfSeller(admin, SELLER, 'seller-suspended', clock.now()),
      ],
    ] as const)('ends when %s, and records why', async (_name, reason, happen) => {
      const admin = await signIn();
      const { token } = await inside(admin);
      minutes(1);
      await happen(admin);
      expect((await authenticate(token)).ok).toBe(false);
      expect(endedWith()).toEqual([reason]);
    });

    it('ends when the role loses the permission, and leaves the others', async () => {
      const { token } = await inside();
      const system = testCallContext(market, 'system');
      expect(await endUnpermittedActingSessions(shared(), system, clock.now())).toBe(0);
      assign(
        ADMIN,
        [...roles.values()].find((r) => r.scope === 'platform' && r.kind !== 'system')!,
      );
      // The request is refused at once; the hook writes the end.
      expect((await authenticate(token)).ok).toBe(false);
      expect(await endUnpermittedActingSessions(shared(), system, clock.now())).toBe(1);
      expect(endedWith()).toEqual(['permission-lost']);
    });

    it('is closed by the purge when its time ran out, and deleted after 30 days', async () => {
      await inside();
      const purge = () =>
        new PurgeExpired(gate(), {
          ...shared(),
          throttles: fakes.throttleRepository,
          records: fakes.recordRepository,
          links: fakes.linkRepository,
          challenges: fakes.challengeRepository,
          invitations: fakes.invitationRepository,
          retention: fakes.retention,
          policy,
        }).execute(testCallContext(market, 'system'), {});
      minutes(31);
      expect(await purge()).toMatchObject({ ok: true, value: { actingSessions: 0 } });
      expect(endedWith()).toEqual(['expired']);
      expect(audited('closed')[0]!.actor).toBe('system');
      minutes(31 * 24 * 60);
      expect(await purge()).toMatchObject({ ok: true, value: { actingSessions: 1 } });
      expect(endedWith()).toEqual(['expired']);
    });
  });
});
