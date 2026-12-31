import { Logger } from '@nestjs/common';
import { err, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketId } from '@mondapac/shared-kernel';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import { fakeHashOf, IdentityFakes } from '../../../../../test/support/identity-fakes';
import { expectSystemOnly, openGate } from '../../../../../test/support/system-only-denial';
import { TEST_MARKETS } from '../../../../../test/support/test-config';
import { openSession, SESSION_REVOKED_REASONS } from '../../domain/session';
import {
  CustomerPushSessions,
  MAX_CUSTOMER_PUSH_SESSIONS,
} from './customer-push-sessions.use-case';

// Which customer sessions may still get a marketing notification on their device (marketing plan
// PR 5.5), in both Markets: nobody signed out there, and the account is active.

const T0 = Temporal.Instant.from('2026-12-23T10:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId<T>(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value;
};
const ACCOUNT = id<'Account'>(0xa1);
const SESSION = id<'Session'>(0x61);

describe.each(TEST_MARKETS)('customerPushSessions in market %s', (code) => {
  const market = testMarketContext(code, 'default');
  const marketId = code as MarketId;
  const system = testCallContext(market, 'system', 'customer-push-0001');
  let fakes: IdentityFakes;

  const build = (over: object = {}) =>
    new CustomerPushSessions(openGate(), {
      unitOfWork: fakes.unitOfWork,
      sessions: fakes.sessionRepository,
      accounts: fakes.accountRepository,
      ...over,
    });
  const ask = async (sessionId = SESSION, accountId = ACCOUNT) => {
    const result = await build().execute(system, { sessions: [{ accountId, sessionId }] });
    if (!result.ok) throw new Error(result.error.code);
    return [...result.value];
  };
  const account = (change: object = {}) =>
    fakes.seedAccount({
      id: ACCOUNT,
      marketId,
      population: 'customer',
      email: { typed: 'c@example.com', normalized: 'c@example.com' },
      displayName: 'Customer',
      status: 'active',
      emailVerifiedAt: T0,
      existingAccountNoticeAt: null,
      signedUpAt: T0,
      createdAt: T0,
      version: 1,
      credential: { passwordHash: fakeHashOf('x'), changedAt: T0 },
      ...change,
    });

  beforeEach(async () => {
    fakes = new IdentityFakes();
    account();
    await fakes.sessionRepository.add(
      market,
      openSession({
        id: SESSION,
        marketId,
        accountId: ACCOUNT,
        population: 'customer',
        sellerId: null,
        transport: 'cookie',
        lifetime: { idleTimeoutSeconds: 1800, absoluteLifetimeSeconds: 43_200 },
        now: T0,
      }),
      new Uint8Array([1]),
    );
  });

  it('is for the system only', async () => {
    await expectSystemOnly(code, (context) => build().execute(context, { sessions: [] }));
  });

  it('allows a session nobody ended, whatever its age', async () => {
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

  it('refuses an unknown session, another account and an acting-as session', async () => {
    await expect(ask(id(0x99))).resolves.toEqual([]);
    await expect(ask(SESSION, id(0xa9))).resolves.toEqual([]);
    const stored = fakes.sessions.get(SESSION)!;
    fakes.sessions.set(SESSION, {
      ...stored,
      session: { ...stored.session, actingAs: { by: 'admin' } } as never,
    });
    await expect(ask()).resolves.toEqual([]);
  });

  it('refuses a session of another Market', async () => {
    const elsewhere = testMarketContext(code === 'AU' ? 'ZZ' : 'AU', 'default');
    const result = await build().execute(testCallContext(elsewhere, 'system', 'customer-push-2'), {
      sessions: [{ accountId: ACCOUNT, sessionId: SESSION }],
    });
    expect(result).toEqual({ ok: true, value: new Set() });
  });

  it('refuses an account that is not active, or not a customer', async () => {
    account({ status: 'disabled' });
    await expect(ask()).resolves.toEqual([]);
    account({ population: 'seller' });
    await expect(ask()).resolves.toEqual([]);
  });

  it('answers unavailable for a failed read, never a guess, and takes no huge list', async () => {
    const error = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const broken = build({ sessions: { findById: () => Promise.reject(new Error('down')) } });
    const one = { accountId: ACCOUNT, sessionId: SESSION };
    await expect(broken.execute(system, { sessions: [one] })).resolves.toEqual(
      err({ code: 'access.unavailable' }),
    );
    expect(error).toHaveBeenCalledTimes(1);
    error.mockRestore();
    const many = Array.from({ length: MAX_CUSTOMER_PUSH_SESSIONS + 1 }, () => one);
    await expect(build().execute(system, { sessions: many })).rejects.toThrow(RangeError);
  });
});
