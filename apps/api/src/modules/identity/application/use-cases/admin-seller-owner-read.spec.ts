import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext, Result } from '@mondapac/shared-kernel';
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
  TEST_MARKETS,
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
} from '../../../../../test/support/test-config';
import { createUseCaseGate } from '../../../../platform/authz/use-case-gate';
import { loadMarketConfigs } from '../../../../platform/market-config/market-config';
import { MarketRegistry } from '../../../../platform/market-config/market-registry';
import { PLATFORM_TENANT_ID } from '../../../../platform/market-context/tenant';
import type { UnitOfWork, UnitOfWorkOptions } from '../../../../platform/unit-of-work/unit-of-work';
import type { AccountState } from '../../domain/account';
import { AccessDecision, type AccessDecisionKind } from '../../domain/access-decision';
import { CheckedInRoleSeed } from '../../infrastructure/seed/checked-in-role-seed';
import { AccountAuthorisationCheck } from '../access/account-authorisation-check';
import type { AccessDecisionRepository } from '../ports/access-decision.repository';
import type { ReapplyAllowanceRepository } from '../ports/reapply-allowance.repository';
import { AdminSellerOwnerRead } from './admin-seller-owner-read.use-case';
import { SeedRoles } from './seed-roles.use-case';

// Seller page v2, phase 7 (Owner & security tab): the owner read, its masked address, the audited
// reveal, the pending owner invitation and the suspension history, on both Market fixtures.

const START = Temporal.Instant.from('2026-12-01T08:00:00Z');
const REASON = 'Canary suspension reason 5551234';
const OWNER_EMAIL = 'sara.owner@example.com';
const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));

const n12 = (n: number) => String(n).padStart(12, '0');
const uuid = <T extends string>(n: number) => `01990000-0000-7000-8000-${n12(n)}` as Id<T>;
const SELLER = uuid<'Seller'>(0xb001);
const ORPHAN = uuid<'Seller'>(0xb002);
const FOREIGN = uuid<'Seller'>(0xb003);
const ADMIN = uuid<'Account'>(0xa001);
const MODERATOR = uuid<'Account'>(0xa002);
const OWNER = uuid<'Account'>(0xa004);
const NO_VIEW_ROLE = uuid<'Role'>(0xe0ff);

function setUp() {
  const fakes = new IdentityFakes();
  const clock = new FixedClock(START);
  const ids = new SequenceIdGenerator(clock);
  const units: (UnitOfWorkOptions | undefined)[] = [];
  const unitOfWork: UnitOfWork = {
    run: <T, E>(m: MarketContext, work: () => Promise<Result<T, E>>, opts?: UnitOfWorkOptions) => {
      units.push(opts);
      return fakes.unitOfWork.run(m, work);
    },
    runOnce: (m, delivery, work, opts) => fakes.unitOfWork.runOnce(m, delivery, work, opts),
  };
  const gate = createUseCaseGate(
    markets,
    new AccountAuthorisationCheck({
      unitOfWork,
      accounts: fakes.accountRepository,
      memberships: fakes.membershipRepository,
      sellerAccess: fakes.sellerAccessRepository,
      grants: fakes.grantReader,
      effectiveKeys: realEffectiveKeys(),
    }),
  );
  const decisions: AccessDecisionRepository & { fail: Error | null } = {
    fail: null,
    add: (m, d) => fakes.decisionRepository.add(m, d),
    findById: (m, id) => fakes.decisionRepository.findById(m, id),
    latestOf: (m, id) => fakes.decisionRepository.latestOf(m, id),
    historyOf: (m, id, limit) =>
      decisions.fail !== null
        ? Promise.reject(decisions.fail)
        : fakes.decisionRepository.historyOf(m, id, limit),
    wasEverApproved: (m, id) => fakes.decisionRepository.wasEverApproved(m, id),
    stepsOf: (m, ids) => fakes.decisionRepository.stepsOf(m, ids),
    findByBasis: (m, basisIds) => fakes.decisionRepository.findByBasis(m, basisIds),
  };
  const allowances: ReapplyAllowanceRepository & { fail: Error | null } = {
    fail: null,
    add: (m, a) => fakes.reapplyAllowanceRepository.add(m, a),
    listOf: (m, id, limit) =>
      allowances.fail !== null
        ? Promise.reject(allowances.fail)
        : fakes.reapplyAllowanceRepository.listOf(m, id, limit),
  };
  const read = new AdminSellerOwnerRead(gate, {
    unitOfWork,
    accounts: fakes.accountRepository,
    grants: fakes.grantReader,
    effectiveKeys: realEffectiveKeys(),
    sellerAccounts: fakes.sellerAccountReader,
    invitations: fakes.invitationRepository,
    factors: fakes.factorRepository,
    records: fakes.recordRepository,
    decisions,
    reapplyAllowances: allowances,
    audit: fakes.audit,
  });
  const seed = new SeedRoles(gate, {
    unitOfWork,
    roles: fakes.roleRepository,
    seed: new CheckedInRoleSeed(),
    permissions: realPermissionRegistry(),
    clock,
    ids,
    audit: fakes.audit,
  });
  return { fakes, units, decisions, allowances, read, seed };
}

type Setup = ReturnType<typeof setUp>;

describe.each(TEST_MARKETS)(
  'admin seller owner read in market %s (seller page v2, phase 7)',
  (code) => {
    const market = testMarketContext(code, PLATFORM_TENANT_ID);
    const otherCode = TEST_MARKETS.find((c) => c !== code)!;
    const marketId = code as AccountState['marketId'];
    const system = testCallContext(market, 'system');
    const actorOf = (accountId: Id<'Account'>, population: 'admin' | 'seller'): CallContext =>
      testCallContext(
        market,
        testAuthenticatedActor(market, {
          population,
          accountId,
          sessionId: uuid<'Session'>(0xc000 + Number.parseInt(accountId.slice(-4), 16)),
          sellerId: population === 'seller' ? SELLER : null,
        }),
      );
    const admin = actorOf(ADMIN, 'admin');
    const moderator = actorOf(MODERATOR, 'admin');
    const owner = actorOf(OWNER, 'seller');

    let logs: jest.SpyInstance[];
    beforeEach(() => {
      logs = (['log', 'warn', 'error', 'debug', 'verbose'] as const).map((level) =>
        jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined),
      );
    });
    afterEach(() => logs.forEach((spy) => spy.mockRestore()));
    const logged = () => JSON.stringify(logs.flatMap((spy) => spy.mock.calls as unknown[]));

    async function seeded(s: Setup) {
      await s.seed.execute(system, {});
      const roleOf = (scope: string, seedCode: string) =>
        [...s.fakes.roles.values()].find((r) => r.scope === scope && r.seedCode === seedCode)!.id;
      s.fakes.seedRole({
        id: NO_VIEW_ROLE,
        marketId,
        scope: 'platform',
        kind: 'custom',
        seedCode: null,
        seedVersion: null,
        sellerId: null,
        name: 'Custom role',
        permissionKeys: ['identity.customer-account.view'],
        version: 1,
        createdAt: START,
      });
      const people: [Id<'Account'>, AccountState['population'], Id<'Role'>, string, string][] = [
        [ADMIN, 'admin', roleOf('platform', 'onboarding-compliance'), 'a@example.com', 'Ada Admin'],
        [MODERATOR, 'admin', NO_VIEW_ROLE, 'm@example.com', 'Mo'],
        [OWNER, 'seller', roleOf('seller', 'seller-owner'), OWNER_EMAIL, 'Sara Owner'],
      ];
      people.forEach(([id, population, roleId, email, name], n) => {
        s.fakes.seedAccount({
          id,
          marketId,
          population,
          email: { typed: email, normalized: email },
          displayName: name,
          status: 'active',
          emailVerifiedAt: START,
          existingAccountNoticeAt: null,
          signedUpAt: START,
          createdAt: START,
          version: 1,
          credential: { passwordHash: fakeHashOf('a long enough password'), changedAt: START },
        });
        s.fakes.seedAssignment({
          id: uuid<'RoleAssignment'>(0xe000 + n),
          marketId,
          accountId: id,
          roleId,
          assignedByAccountId: null,
          assignedAt: START,
          version: 1,
        });
      });
      s.fakes.seedMembership({
        id: uuid<'SellerMembership'>(0xf001),
        marketId,
        accountId: OWNER,
        sellerId: SELLER,
        state: 'active',
        removedAt: null,
        version: 1,
        createdAt: START,
      });
      for (const [sellerId, m, origin] of [
        [SELLER, marketId, 'self'],
        [ORPHAN, marketId, 'invitation'],
        [FOREIGN, otherCode as AccountState['marketId'], 'self'],
      ] as const) {
        s.fakes.seedSellerAccess({
          sellerId,
          marketId: m,
          origin,
          state: 'approved',
          stateChangedAt: START,
          reapplyCount: 0,
          registeredAt: START,
          version: 3,
          createdAt: START,
        });
        s.fakes.subjectKeys.set(sellerId, 'live');
      }
      s.fakes.audits.length = 0;
    }

    let seq = 0;
    async function decided(s: Setup, decision: AccessDecisionKind, by: Id<'Account'> | null) {
      await s.fakes.decisionRepository.add(
        market,
        AccessDecision.restore({
          id: uuid<'AccessDecision'>(0x9000 + ++seq),
          marketId,
          sellerId: SELLER,
          decision,
          reason: AccessDecision.needsReason(decision) ? REASON : null,
          basisId: null,
          decidedByAccountId: by,
          decidedAt: START.add({ minutes: seq }),
        }),
      );
    }

    it('answers the owner with the address masked, read-only and without an audit row', async () => {
      const s = setUp();
      await seeded(s);
      s.fakes.records.push({
        id: uuid<'SignInRecord'>(0x7001),
        marketId,
        population: 'seller',
        accountId: OWNER,
        outcome: 'signed-in',
        occurredAt: START.add({ hours: 2 }),
        address: '203.0.113.9',
        sessionId: uuid<'Session'>(0x7101),
        correlationId: 'c',
        device: null,
      });
      s.units.length = 0;

      const result = await s.read.execute(admin, { sellerId: SELLER, reveal: false });

      expect(result).toEqual({
        ok: true,
        value: {
          sellerId: SELLER,
          state: 'approved',
          owner: {
            displayName: 'Sara Owner',
            email: 's***@e***.com',
            emailMasked: true,
            emailVerified: true,
            lastSignInAt: START.add({ hours: 2 }),
            secondFactor: 'off',
          },
          invitation: null,
          suspensions: { entries: [], truncated: false },
          reapplyAllowances: [],
        },
      });
      expect(s.fakes.audits).toHaveLength(0);
      expect(s.units.every((opts) => opts?.readOnly === true)).toBe(true);
      expect(logged()).not.toContain(OWNER_EMAIL);
    });

    it('answers the extra applications with their notes, newest first; a failed read is null', async () => {
      const s = setUp();
      await seeded(s);
      for (const [n, by] of [
        [1, ADMIN],
        [2, uuid<'Account'>(0x999)],
      ] as const) {
        await s.fakes.reapplyAllowanceRepository.add(market, {
          id: uuid<'ReapplyAllowance'>(0x5000 + n),
          sellerId: SELLER,
          reason: `${REASON} ${n}`,
          allowedByAccountId: by,
          allowedAt: START.add({ hours: n }),
        });
      }
      const result = await s.read.execute(admin, { sellerId: SELLER, reveal: false });
      expect(result.ok && result.value.reapplyAllowances).toEqual([
        { allowedAt: START.add({ hours: 2 }), allowedBy: null, reason: `${REASON} 2` },
        { allowedAt: START.add({ hours: 1 }), allowedBy: 'Ada Admin', reason: `${REASON} 1` },
      ]);
      expect(logged()).not.toContain(REASON);

      s.allowances.fail = new Error('down');
      const failed = await s.read.execute(admin, { sellerId: SELLER, reveal: false });
      expect(failed.ok && failed.value).toMatchObject({ reapplyAllowances: null });
      expect(failed.ok && failed.value.owner).not.toBeNull();
    });

    it('reveals the address only on request, with one audit row written in the same unit', async () => {
      const s = setUp();
      await seeded(s);
      s.units.length = 0;

      const result = await s.read.execute(admin, { sellerId: SELLER, reveal: true });

      expect(result.ok && result.value.owner).toMatchObject({
        email: OWNER_EMAIL,
        emailMasked: false,
      });
      expect(s.fakes.audits).toHaveLength(1);
      expect(s.fakes.audits[0]).toMatchObject({
        action: 'identity.seller-owner.email-revealed',
        targetId: OWNER,
        after: { sellerId: SELLER },
      });
      expect(JSON.stringify(s.fakes.audits)).not.toContain(OWNER_EMAIL);
      // The unit of the owner read is read-write (it holds the audit row).
      expect(s.units.some((opts) => opts?.readOnly !== true)).toBe(true);
      expect(logged()).not.toContain(OWNER_EMAIL);

      // Not kept: the next read is masked again.
      const next = await s.read.execute(admin, { sellerId: SELLER, reveal: false });
      expect(next.ok && next.value.owner?.emailMasked).toBe(true);
    });

    it('answers the pending owner invitation, masked, for a seller with no owner', async () => {
      const s = setUp();
      await seeded(s);
      s.fakes.invitations.set(uuid(0x6001), {
        id: uuid<'Invitation'>(0x6001),
        marketId,
        kind: 'seller-owner',
        email: { typed: 'new.owner@shop.com.au', normalized: 'new.owner@shop.com.au' },
        displayName: 'New Owner',
        roleId: uuid<'Role'>(0x1),
        sellerId: ORPHAN,
        invitedByAccountId: ADMIN,
        tokenHash: new Uint8Array(32),
        expiresAt: START.add({ hours: 72 }),
        heldForApproval: false,
        state: 'pending',
        decidedAt: null,
        acceptedAccountId: null,
        createdAt: START,
        version: 1,
      } as never);

      const result = await s.read.execute(admin, { sellerId: ORPHAN, reveal: true });

      expect(result.ok && result.value).toMatchObject({
        owner: null,
        invitation: { email: 'n***@s***.au', sentAt: START, expiresAt: START.add({ hours: 72 }) },
      });
      expect(s.fakes.audits).toHaveLength(0);
    });

    it('lists suspensions and reinstatements by who and when, never a reason', async () => {
      const s = setUp();
      await seeded(s);
      await decided(s, 'approved', null);
      await decided(s, 'suspended', ADMIN);
      await decided(s, 'reinstated', null);

      const result = await s.read.execute(admin, { sellerId: SELLER, reveal: false });

      expect(result.ok && result.value.suspensions).toEqual({
        truncated: false,
        entries: [
          {
            kind: 'reinstated',
            decidedAt: START.add({ minutes: seq }),
            decidedBy: { kind: 'system' },
          },
          {
            kind: 'suspended',
            decidedAt: START.add({ minutes: seq - 1 }),
            decidedBy: { kind: 'admin', displayName: 'Ada Admin' },
          },
        ],
      });
      expect(JSON.stringify(result)).not.toContain(REASON);
      expect(logged()).not.toContain(REASON);
    });

    it('answers suspensions null when the decisions cannot be read, and the rest still', async () => {
      const s = setUp();
      await seeded(s);
      s.decisions.fail = new Error('key store down');

      const result = await s.read.execute(admin, { sellerId: SELLER, reveal: false });

      expect(result.ok && result.value.suspensions).toBeNull();
      expect(result.ok && result.value.owner?.displayName).toBe('Sara Owner');
    });

    it('refuses a role without the key and a seller actor, and hides other Markets', async () => {
      const s = setUp();
      await seeded(s);

      expect(await s.read.execute(moderator, { sellerId: SELLER, reveal: true })).toEqual({
        ok: false,
        error: { code: 'access.denied' },
      });
      expect((await s.read.execute(owner, { sellerId: SELLER, reveal: false })).ok).toBe(false);
      expect(await s.read.execute(admin, { sellerId: FOREIGN, reveal: true })).toEqual({
        ok: false,
        error: { code: 'seller.unknown' },
      });
      expect(await s.read.execute(admin, { sellerId: 'not-a-uuid', reveal: false })).toEqual({
        ok: false,
        error: { code: 'seller.unknown' },
      });
      expect(s.fakes.audits).toHaveLength(0);
    });
  },
);
