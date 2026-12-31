import { Logger } from '@nestjs/common';
import { err, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketId } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import { fakeHashOf, IdentityFakes } from '../../../../../test/support/identity-fakes';
import { realEffectiveKeys } from '../../../../../test/support/permission-registry';
import { expectSystemOnly, openGate } from '../../../../../test/support/system-only-denial';
import { TEST_MARKETS } from '../../../../../test/support/test-config';
import { openSession, SESSION_REVOKED_REASONS } from '../../domain/session';
import {
  MAX_ORDER_ALERT_SESSIONS,
  ORDER_ALERT_KEY,
  OrderAlertSessions,
} from './order-alert-sessions.use-case';

// Which seller sessions may still be told about orders on a phone (Web Push), in both Markets: the
// session was not revoked, the member is on the team, the seller is approved and the role holds the
// order key now.

const T0 = Temporal.Instant.from('2026-12-23T10:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const ACCOUNT = id<'Account'>(0xa1);
const SELLER = id<'Seller'>(0x5a);
const OTHER_SELLER = id<'Seller'>(0x5b);
const SESSION = id<'Session'>(0x61);
const ROLE = id<'Role'>(0x71);
const LIFETIME = { idleTimeoutSeconds: 1800, absoluteLifetimeSeconds: 43_200 };

describe.each(TEST_MARKETS)('orderAlertSessions in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const marketId = code as MarketId;
  const system = testCallContext(market, 'system', 'order-alert-0001');
  let fakes: IdentityFakes;

  const build = (over: object = {}) =>
    new OrderAlertSessions(openGate(), {
      unitOfWork: fakes.unitOfWork,
      sessions: fakes.sessionRepository,
      accounts: fakes.accountRepository,
      memberships: fakes.membershipRepository,
      sellerAccess: fakes.sellerAccessRepository,
      grants: fakes.grantReader,
      effectiveKeys: realEffectiveKeys(),
      ...over,
    });
  const ask = async (sellerId = SELLER, sessionId = SESSION, accountId = ACCOUNT) => {
    const result = await build().execute(system, {
      sessions: [{ accountId, sessionId, sellerId }],
    });
    if (!result.ok) throw new Error(result.error.code);
    return [...result.value];
  };
  const account = (status: 'active' | 'disabled' = 'active') =>
    fakes.seedAccount({
      id: ACCOUNT,
      marketId,
      population: 'seller',
      email: { typed: 'm@example.com', normalized: 'm@example.com' },
      displayName: 'Member',
      status,
      emailVerifiedAt: T0,
      existingAccountNoticeAt: null,
      signedUpAt: T0,
      createdAt: T0,
      version: 1,
      credential: { passwordHash: fakeHashOf('x'), changedAt: T0 },
    });
  const access = (state: 'approved' | 'suspended') =>
    fakes.seedSellerAccess({
      sellerId: SELLER,
      marketId,
      origin: 'self',
      state,
      stateChangedAt: T0,
      reapplyCount: 0,
      registeredAt: T0,
      version: 1,
      createdAt: T0,
    });
  const membership = (sellerId = SELLER, state: 'active' | 'removed' = 'active') =>
    fakes.seedMembership({
      id: id<'SellerMembership'>(0xf1),
      marketId,
      accountId: ACCOUNT,
      sellerId,
      state,
      removedAt: state === 'removed' ? T0 : null,
      version: 1,
      createdAt: T0,
    });
  const role = (permissionKeys: readonly string[]) =>
    fakes.seedRole({
      id: ROLE,
      marketId,
      scope: 'seller',
      kind: 'custom',
      seedCode: null,
      seedVersion: null,
      sellerId: SELLER,
      name: 'Counter',
      permissionKeys: [...permissionKeys],
      version: 1,
      createdAt: T0,
    });

  beforeEach(async () => {
    fakes = new IdentityFakes();
    account();
    access('approved');
    membership();
    role([ORDER_ALERT_KEY]);
    fakes.seedAssignment({
      id: id<'RoleAssignment'>(0xe1),
      marketId,
      accountId: ACCOUNT,
      roleId: ROLE,
      assignedByAccountId: null,
      assignedAt: T0,
      version: 1,
    });
    await fakes.sessionRepository.add(
      market,
      openSession({
        id: SESSION,
        marketId,
        accountId: ACCOUNT,
        population: 'seller',
        sellerId: SELLER,
        transport: 'cookie',
        lifetime: LIFETIME,
        now: T0,
      }),
      new Uint8Array([1]),
    );
  });

  it('is for the system only', async () => {
    expect(OrderAlertSessions.access).toEqual({
      name: 'identity.order-alert-sessions',
      rule: { kind: 'system' },
    });
    await expectSystemOnly(code, (context) => build().execute(context, { sessions: [] }));
  });

  it('allows a member with the key, whatever the age of the session', async () => {
    // Long past the idle and the absolute expiry: a phone rings with the panel closed.
    await expect(ask()).resolves.toEqual([SESSION]);
  });

  it.each(SESSION_REVOKED_REASONS)('refuses a session ended by %s', async (reason) => {
    await fakes.sessionRepository.revoke(
      testCallContext(market, 'system'),
      SESSION,
      ACCOUNT,
      reason,
      T0,
    );
    await expect(ask()).resolves.toEqual([]);
  });

  it('refuses an unknown session, another account and another seller', async () => {
    await expect(ask(SELLER, id(0x99))).resolves.toEqual([]);
    await expect(ask(SELLER, SESSION, id(0xa9))).resolves.toEqual([]);
    await expect(ask(OTHER_SELLER)).resolves.toEqual([]);
  });

  it('refuses a session of another Market', async () => {
    const elsewhere = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');
    const result = await build().execute(testCallContext(elsewhere, 'system', 'order-alert-0002'), {
      sessions: [{ accountId: ACCOUNT, sessionId: SESSION, sellerId: SELLER }],
    });
    expect(result).toEqual({ ok: true, value: new Set() });
  });

  it('refuses an acting-as session', async () => {
    const stored = fakes.sessions.get(SESSION)!;
    fakes.sessions.set(SESSION, {
      ...stored,
      session: { ...stored.session, actingAs: { by: 'admin' } } as never,
    });
    await expect(ask()).resolves.toEqual([]);
  });

  it('refuses a disabled account', async () => {
    account('disabled');
    await expect(ask()).resolves.toEqual([]);
  });

  it('refuses a member who left, or works for another seller now', async () => {
    membership(SELLER, 'removed');
    await expect(ask()).resolves.toEqual([]);
    membership(OTHER_SELLER);
    await expect(ask()).resolves.toEqual([]);
  });

  it('refuses while the seller is suspended', async () => {
    access('suspended');
    await expect(ask()).resolves.toEqual([]);
  });

  it('refuses a role without the order key', async () => {
    role(['inventory.stock.view']);
    await expect(ask()).resolves.toEqual([]);
  });

  it('answers unavailable for a failed read, never a guess', async () => {
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const broken = build({ grants: { grantsOf: () => Promise.reject(new Error('down')) } });
    await expect(
      broken.execute(system, {
        sessions: [{ accountId: ACCOUNT, sessionId: SESSION, sellerId: SELLER }],
      }),
    ).resolves.toEqual(err({ code: 'access.unavailable' }));
    expect(error).toHaveBeenCalledTimes(1);
    error.mockRestore();
  });

  it('refuses an oversized question as a mistake of the caller', async () => {
    const one = { accountId: ACCOUNT, sessionId: SESSION, sellerId: SELLER };
    await expect(
      build().execute(system, { sessions: Array(MAX_ORDER_ALERT_SESSIONS + 1).fill(one) as never }),
    ).rejects.toThrow(RangeError);
  });
});
