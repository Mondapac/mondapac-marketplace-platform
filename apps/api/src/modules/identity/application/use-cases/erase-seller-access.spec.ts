import { Logger } from '@nestjs/common';
import { Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext, Result } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import { fakeHashOf, IdentityFakes } from '../../../../../test/support/identity-fakes';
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
import { Invitation } from '../../domain/invitation';
import type { SellerAccessStateCode } from '../../domain/seller-access';
import { openSession } from '../../domain/session';
import { SellerAccessContractImplementation } from '../../presentation/seller-access.contract';
import { EraseSellerAccess } from './erase-seller-access.use-case';
import { FindAccessDecisionsByBasis } from './find-access-decisions-by-basis.use-case';
import { ListRegisteredSellers } from './list-registered-sellers.use-case';
import { SellerAccessOfSystem } from './seller-access-of-system.use-case';
import { SellerMemberAccounts } from './seller-member-accounts.use-case';

// The erasure of a seller that was never approved (sellers design 8.4, R-9; Hassan M7; seller
// sign-up journey 0.6a), in memory and through the sellers-only contract, for both Market
// fixtures. The real rows, keys and races are test/db/seller-erasure.db-spec.ts.

const START = Temporal.Instant.from('2026-12-25T10:00:00Z');
const REASON = 'Canary reason: the licence number does not match';
const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));

const n12 = (n: number) => String(n).padStart(12, '0');
const uuid = <T extends string>(n: number) => `01990000-0000-7000-8000-${n12(n)}` as Id<T>;
const SELLER = uuid<'Seller'>(1001);
const NEIGHBOUR = uuid<'Seller'>(1002);
const FOREIGN = uuid<'Seller'>(1003);
const OWNER = uuid<'Account'>(2001);
const STAFF = uuid<'Account'>(2002);
const NEIGHBOUR_OWNER = uuid<'Account'>(2003);
const SHOPPER = uuid<'Account'>(2004);
const ROLE = uuid<'Role'>(3001);
const BASIS = uuid(4001);
const OWNER_EMAIL = 'canary.owner@seller.example';
const PERSONAL = /canary/i;

const notUsed = <T>(): T =>
  ({
    execute: () => Promise.reject(new Error('not used in this spec')),
  }) as unknown as T;

describe.each(TEST_MARKETS)('EraseSellerAccess in market %s (sellers R-9)', (code) => {
  const market = testMarketContext(code, PLATFORM_TENANT_ID);
  const marketId = code as AccountState['marketId'];
  const otherMarketId = TEST_MARKETS.find((c) => c !== code)! as AccountState['marketId'];
  const system = testCallContext(market, 'system');
  let fakes: IdentityFakes;
  let units: (UnitOfWorkOptions | undefined)[];
  let logs: jest.SpyInstance[];

  beforeEach(() => {
    fakes = new IdentityFakes();
    units = [];
    logs = (['log', 'warn', 'error', 'debug', 'verbose'] as const).map((level) =>
      jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined),
    );
  });
  afterEach(() => logs.forEach((spy) => spy.mockRestore()));

  function contract(): SellerAccessContractImplementation {
    const clock = new FixedClock(START);
    const unitOfWork: UnitOfWork = {
      run: <T, E>(m: MarketContext, work: () => Promise<Result<T, E>>, o?: UnitOfWorkOptions) => {
        units.push(o);
        return fakes.unitOfWork.run(m, work);
      },
      runOnce: (m, delivery, work, o) => fakes.unitOfWork.runOnce(m, delivery, work, o),
    };
    const gate = createUseCaseGate(markets, {
      check: () => Promise.resolve({ allowed: true }),
    });
    const reads = {
      unitOfWork,
      sellerAccess: fakes.sellerAccessRepository,
      decisions: fakes.decisionRepository,
    };
    return new SellerAccessContractImplementation({
      sellerLastActivity: notUsed(),
      sellerMemberAccounts: new SellerMemberAccounts(gate, {
        unitOfWork,
        memberships: fakes.membershipRepository,
      }),
      eraseSellerAccess: new EraseSellerAccess(gate, {
        ...reads,
        accounts: fakes.accountRepository,
        memberships: fakes.membershipRepository,
        assignments: fakes.assignmentRepository,
        invitations: fakes.invitationRepository,
        audit: fakes.audit,
        clock,
      }),
      sellerApprovedSpans: undefined as never,
      sellerApprovedSpansSystem: undefined as never,
      sellerAccessOfSystem: new SellerAccessOfSystem(gate, reads),
      listRegisteredSellers: new ListRegisteredSellers(gate, reads),
      findAccessDecisionsByBasis: new FindAccessDecisionsByBasis(gate, reads),
      sellerAccessOf: notUsed(),
      sellerAccountSummaries: notUsed(),
      sellerIdsByState: notUsed(),
      sellerAccessStates: notUsed(),
      describeSellerStatus: notUsed(),
      notifyAccessReviewers: notUsed(),
      approveSellerAccess: notUsed(),
      rejectSellerAccess: notUsed(),
      reapplySellerAccess: notUsed(),
      listSellerAccessDecisions: notUsed(),
    });
  }
  const erase = (sellerId: Id<'Seller'> = SELLER, context: CallContext = system) =>
    contract().eraseSellerAccess(context, sellerId);

  function account(
    accountId: Id<'Account'>,
    email: string,
    population: AccountState['population'] = 'seller',
  ) {
    fakes.seedAccount({
      id: accountId,
      marketId,
      population,
      email: { typed: email, normalized: email },
      displayName: `Canary name of ${accountId}`,
      status: 'active',
      emailVerifiedAt: START,
      existingAccountNoticeAt: null,
      signedUpAt: START,
      createdAt: START,
      version: 1,
      credential: { passwordHash: fakeHashOf('x'), changedAt: START },
    });
    fakes.subjectKeys.set(accountId, 'live');
  }

  let next = 5000;
  async function member(accountId: Id<'Account'>, sellerId: Id<'Seller'>, removed = false) {
    fakes.seedMembership({
      id: uuid<'SellerMembership'>(++next),
      marketId,
      accountId,
      sellerId,
      state: removed ? 'removed' : 'active',
      removedAt: removed ? START : null,
      version: 1,
      createdAt: START,
    });
    if (removed) return;
    fakes.seedAssignment({
      id: uuid<'RoleAssignment'>(++next),
      marketId,
      accountId,
      roleId: ROLE,
      assignedByAccountId: null,
      assignedAt: START,
      version: 1,
    });
    await fakes.sessionRepository.add(
      market,
      openSession({
        id: uuid<'Session'>(++next),
        marketId,
        accountId,
        population: 'seller',
        sellerId,
        transport: 'cookie',
        lifetime: { idleTimeoutSeconds: 3600, absoluteLifetimeSeconds: 7200 },
        now: START,
      }),
      Buffer.from(`token-${next}`),
    );
  }

  function seller(
    sellerId: Id<'Seller'>,
    state: SellerAccessStateCode,
    options: { readonly marketId?: AccountState['marketId']; readonly registered?: boolean } = {},
  ) {
    fakes.seedSellerAccess({
      sellerId,
      marketId: options.marketId ?? marketId,
      origin: 'self',
      state,
      stateChangedAt: START,
      reapplyCount: 0,
      registeredAt: options.registered === false ? null : START,
      version: 3,
      createdAt: START,
    });
    fakes.subjectKeys.set(sellerId, 'live');
  }

  async function decided(kind: AccessDecisionKind, sellerId: Id<'Seller'> = SELLER) {
    await fakes.decisionRepository.add(
      market,
      AccessDecision.restore({
        id: uuid<'AccessDecision'>(++next),
        marketId,
        sellerId,
        decision: kind,
        reason: kind === 'rejected' || kind === 'suspended' ? REASON : null,
        basisId: kind === 'rejected' ? BASIS : null,
        decidedByAccountId: null,
        decidedAt: START,
      }),
    );
  }

  async function invitation(sellerId: Id<'Seller'>, email: string) {
    await fakes.invitationRepository.add(
      market,
      Invitation.issue({
        id: uuid<'Invitation'>(++next),
        marketId,
        kind: 'seller-owner',
        email: { typed: email, normalized: email },
        displayName: 'Canary Invitee',
        roleId: ROLE,
        sellerId,
        invitedByAccountId: null,
        now: START,
      }),
    );
  }

  /** The seller with its owner, one other shop beside it, and nothing recorded yet. */
  async function seeded(state: SellerAccessStateCode) {
    seller(SELLER, state);
    account(OWNER, OWNER_EMAIL);
    await member(OWNER, SELLER);
    seller(NEIGHBOUR, 'pending');
    account(NEIGHBOUR_OWNER, 'neighbour@seller.example');
    await member(NEIGHBOUR_OWNER, NEIGHBOUR);
    fakes.events.length = 0;
    fakes.audits.length = 0;
  }
  const erased = { ok: true, value: { code: 'seller-access.erased', sellerId: SELLER } };
  const refused = (error: string) => ({ ok: false, error: { code: error } });
  const membersOf = (sellerId: Id<'Seller'>) =>
    [...fakes.memberships.values()].filter((m) => m.sellerId === sellerId).length;

  function expectUntouched() {
    expect(fakes.accounts.has(OWNER)).toBe(true);
    expect(fakes.subjectKeys.get(OWNER)).toBe('live');
    expect(fakes.subjectKeys.get(SELLER)).toBe('live');
    expect(membersOf(SELLER)).toBeGreaterThan(0);
    expect(fakes.sellerAccess.get(SELLER)?.erasedAt ?? null).toBeNull();
    expect(fakes.audits).toEqual([]);
  }

  it('erases a pending seller: accounts, sessions, roles, keys; the other shop stays', async () => {
    await seeded('pending');

    expect(await erase()).toEqual(erased);

    expect([...fakes.accounts.keys()]).toEqual([NEIGHBOUR_OWNER]);
    expect(fakes.subjectKeys.get(OWNER)).toBe('destroyed');
    expect(fakes.subjectKeys.get(SELLER)).toBe('destroyed');
    expect([...fakes.sessions.values()].map((s) => s.session.accountId)).toEqual([NEIGHBOUR_OWNER]);
    expect([...fakes.assignments.values()].map((a) => a.accountId)).toEqual([NEIGHBOUR_OWNER]);
    expect(membersOf(SELLER)).toBe(0);
    expect(fakes.sellerAccess.get(SELLER)).toMatchObject({
      state: 'pending',
      erasedAt: START,
      version: 4,
    });
    expect(membersOf(NEIGHBOUR)).toBe(1);
    expect(fakes.subjectKeys.get(NEIGHBOUR)).toBe('live');
    expect(fakes.sellerAccess.get(NEIGHBOUR)?.erasedAt ?? null).toBeNull();
    expect(units).toEqual([{ isolation: 'serializable' }]);
    // The order of a sign-in: the account first, then the seller.
    expect(fakes.credentialLocks).toEqual([OWNER]);
    expect(fakes.sellerLocks).toEqual([SELLER]);
  });

  it('erases every member of a rejected seller, the removed one too, and its invitations', async () => {
    await seeded('rejected');
    account(STAFF, 'canary.staff@seller.example');
    await member(STAFF, SELLER, true);
    await decided('rejected');
    await invitation(SELLER, 'canary.invitee@seller.example');
    await invitation(NEIGHBOUR, 'invitee@neighbour.example');
    const members = () => contract().sellerMemberAccounts(system, SELLER);
    expect(await members()).toEqual({ ok: true, value: [OWNER, STAFF] });

    expect(await erase()).toEqual(erased);

    expect(await members()).toEqual({ ok: true, value: [] });
    expect([...fakes.accounts.keys()]).toEqual([NEIGHBOUR_OWNER]);
    expect(fakes.subjectKeys.get(STAFF)).toBe('destroyed');
    expect([...fakes.invitations.values()].map((i) => i.sellerId)).toEqual([NEIGHBOUR]);
    // The decision stays (append-only), its reason never opens again.
    const latest = await fakes.decisionRepository.latestOf(market, SELLER);
    expect(latest).toMatchObject({ decision: 'rejected', reason: null, reasonErased: true });
    expect(fakes.audits).toEqual([
      expect.objectContaining({
        action: 'identity.seller-access.erased',
        targetId: SELLER,
        actor: 'system',
        before: { state: 'rejected' },
        after: { erasedAccounts: 2, deletedInvitations: 1 },
      }),
    ]);
  });

  it('erases an invited seller whose owner never accepted', async () => {
    seller(SELLER, 'pending');
    await invitation(SELLER, 'canary.invitee@seller.example');

    expect(await erase()).toEqual(erased);
    expect(fakes.invitations.size).toBe(0);
    expect(fakes.subjectKeys.get(SELLER)).toBe('destroyed');
  });

  it('is safe to call twice: already erased, nothing more written or audited', async () => {
    await seeded('pending');
    await erase();
    const stored = fakes.sellerAccess.get(SELLER);

    expect(await erase()).toEqual({
      ok: true,
      value: { code: 'seller-access.already-erased', sellerId: SELLER },
    });
    expect(fakes.sellerAccess.get(SELLER)).toBe(stored);
    expect(fakes.audits).toHaveLength(1);
  });

  it.each(['approved', 'suspended'] as const)('refuses an %s seller', async (state) => {
    await seeded(state);

    expect(await erase()).toEqual(refused('seller-access.not-erasable'));
    expectUntouched();
  });

  it.each(['approved', 'suspended', 'reinstated'] as const)(
    'refuses a seller with an old %s decision, whatever its state says today',
    async (kind) => {
      await seeded('rejected');
      await decided(kind);
      await decided('rejected');

      expect(await erase()).toEqual(refused('seller-access.not-erasable'));
      expectUntouched();
    },
  );

  it('refuses when a member also belongs to another shop, and deletes nothing', async () => {
    await seeded('pending');
    await member(OWNER, NEIGHBOUR, true);

    expect(await erase()).toEqual(refused('seller-access.not-erasable'));
    expectUntouched();
  });

  it('refuses when a member is not a seller account, and deletes nothing', async () => {
    await seeded('pending');
    account(SHOPPER, 'shopper@example.com', 'customer');
    await member(SHOPPER, SELLER);

    expect(await erase()).toEqual(refused('seller-access.not-erasable'));
    expect(fakes.accounts.has(SHOPPER)).toBe(true);
    expectUntouched();
  });

  it('answers the same for an unknown seller, one of another Market and an unregistered one', async () => {
    await seeded('pending');
    seller(FOREIGN, 'pending', { marketId: otherMarketId });
    seller(uuid<'Seller'>(1004), 'pending', { registered: false });

    for (const sellerId of [uuid<'Seller'>(1999), FOREIGN, uuid<'Seller'>(1004)]) {
      expect(await erase(sellerId)).toEqual(refused('seller.unknown'));
    }
    expect(fakes.subjectKeys.get(FOREIGN)).toBe('live');
    expect(fakes.sellerAccess.has(uuid<'Seller'>(1004))).toBe(true);
    expectUntouched();
  });

  it('is for the system actor only: no admin, seller or visitor', async () => {
    await seeded('pending');
    const actor = (population: 'admin' | 'seller') =>
      testCallContext(
        market,
        testAuthenticatedActor(market, {
          population,
          accountId: OWNER,
          sessionId: uuid<'Session'>(6001),
          sellerId: population === 'seller' ? SELLER : null,
        }),
      );

    for (const context of [actor('admin'), actor('seller'), testCallContext(market, 'anonymous')]) {
      expect(await erase(SELLER, context)).toEqual(refused('access.denied'));
    }
    expectUntouched();
    expect(EraseSellerAccess.access).toEqual({
      name: 'identity.erase-seller-access',
      rule: { kind: 'system' },
    });
  });

  it('leaves a customer account with the same address alone and frees the seller address', async () => {
    await seeded('pending');
    account(SHOPPER, OWNER_EMAIL, 'customer');

    await erase();

    expect(fakes.accounts.has(SHOPPER)).toBe(true);
    expect(fakes.subjectKeys.get(SHOPPER)).toBe('live');
    const find = (population: AccountState['population']) =>
      fakes.accountRepository.findByEmail(market, population, OWNER_EMAIL);
    expect(await find('seller')).toBeNull();
    expect(await find('customer')).not.toBeNull();
    // A mark guards a buyer's rewards; a seller leaves none.
    expect(fakes.emailMarkRows).toEqual([]);
  });

  it('is absent from what sellers reads afterwards; the kind of the decision stays', async () => {
    await seeded('rejected');
    await decided('rejected');
    await erase();
    const reads = contract();

    const access = await reads.sellerAccessOf(system, [SELLER, NEIGHBOUR]);
    expect(JSON.stringify(access)).toContain(NEIGHBOUR);
    expect(JSON.stringify(access)).not.toContain(SELLER);
    const listed = await reads.listRegisteredSellers(system, { after: null, limit: 10 });
    expect(JSON.stringify(listed)).toContain(NEIGHBOUR);
    expect(JSON.stringify(listed)).not.toContain(SELLER);
    const byBasis = await reads.accessDecisionsByBasis(system, [
      { sellerId: SELLER, basisId: BASIS },
    ]);
    expect(byBasis.ok).toBe(true);
    expect(JSON.stringify(byBasis)).toContain('rejected');
  });

  it('writes ids, codes and counts only to the log and the audit, and publishes nothing', async () => {
    await seeded('rejected');
    await decided('rejected');
    await invitation(SELLER, 'canary.invitee@seller.example');
    fakes.events.length = 0;

    await erase();

    const lines = logs.flatMap((spy) => (spy.mock.calls as unknown[][]).map((call) => call[0]));
    expect(lines).toContainEqual(
      expect.objectContaining({
        msg: 'identity.erase-seller-access',
        outcome: 'seller-access.erased',
        sellerId: SELLER,
        marketId,
      }),
    );
    expect(JSON.stringify([lines, fakes.audits])).not.toMatch(PERSONAL);
    expect(fakes.events).toEqual([]);
  });
});
