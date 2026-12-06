import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { Clock, Id, MarketContext } from '@mondapac/shared-kernel';
import { testMarketContext } from '@mondapac/shared-kernel/testing';
import { TEST_MARKETS } from '../../../../../test/support/test-config';
import type { UnitOfWork } from '../../../../platform/unit-of-work/unit-of-work';
import { SESSION_REVOKED_REASONS } from '../../domain/session';
import type { AccountRepository } from '../ports/account.repository';
import type { SessionRepository } from '../ports/session.repository';
import { AdminJobIdentityResolver } from './session-authenticator';

// A staff preview of a Draft language (ADR-0057 decision 10) holds only while the admin's session is
// live: a sign-out, any other revocation, expiry, idleness or a bulk end of the account's sessions
// ends it. Unlike a job, a sign-out stops it.

const id = <T extends string>(text: string): Id<T> => {
  const parsed = parseId(text);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const ACCOUNT_ID = id<'Account'>('01990000-0000-7000-8000-000000000001');
const OTHER_ACCOUNT = id<'Account'>('01990000-0000-7000-8000-000000000002');
const SESSION_ID = id<'Session'>('01990000-0000-7000-8000-00000000a001');
const NOW = Temporal.Instant.from('2026-12-06T10:00:00Z');

interface Shape {
  readonly revokedAt?: Temporal.Instant | null;
  readonly revokedReason?: string | null;
  readonly population?: string;
  readonly accountId?: Id<'Account'>;
  readonly lastSeenAt?: Temporal.Instant;
  readonly absoluteExpiresAt?: Temporal.Instant;
  readonly createdAt?: Temporal.Instant;
  readonly invalidatedAt?: Temporal.Instant | null;
  readonly accountStatus?: string;
  readonly accountPopulation?: string;
  readonly missing?: boolean;
}

describe.each(TEST_MARKETS)('AdminJobIdentityResolver.resumeLiveAdmin in market %s', (code) => {
  const market: MarketContext = testMarketContext(code, 'default');
  const clock: Clock = { now: () => NOW };

  function resolver(shape: Shape, withClock = true) {
    const unitOfWork = {
      run: async <T, E>(
        _m: MarketContext,
        work: () => Promise<{ ok: true; value: T } | { ok: false; error: E }>,
      ) => work(),
    } as unknown as UnitOfWork;
    const sessions = {
      findById: () =>
        Promise.resolve(
          shape.missing === true
            ? null
            : {
                id: SESSION_ID,
                marketId: code,
                accountId: shape.accountId ?? ACCOUNT_ID,
                population: shape.population ?? 'admin',
                sellerId: null,
                revokedAt: shape.revokedAt ?? null,
                revokedReason: shape.revokedReason ?? null,
                createdAt: shape.createdAt ?? NOW.subtract({ hours: 1 }),
                lastSeenAt: shape.lastSeenAt ?? NOW.subtract({ minutes: 1 }),
                idleTimeoutSeconds: 1800,
                absoluteExpiresAt: shape.absoluteExpiresAt ?? NOW.add({ hours: 7 }),
              },
        ),
      sessionsInvalidatedAt: () => Promise.resolve(shape.invalidatedAt ?? null),
    } as unknown as SessionRepository;
    const accounts = {
      findById: () =>
        Promise.resolve({
          state: {
            population: shape.accountPopulation ?? 'admin',
            status: shape.accountStatus ?? 'active',
          },
        }),
    } as unknown as AccountRepository;
    return new AdminJobIdentityResolver({
      unitOfWork,
      accounts,
      sessions,
      ...(withClock ? { clock } : {}),
    });
  }
  const resume = (shape: Shape, withClock = true) =>
    resolver(shape, withClock).resumeLiveAdmin(market, {
      accountId: ACCOUNT_ID,
      sessionId: SESSION_ID,
    });

  it('answers the admin actor while the session is live', async () => {
    const actor = await resume({});
    expect(actor).toMatchObject({
      population: 'admin',
      accountId: ACCOUNT_ID,
      sessionId: SESSION_ID,
    });
  });

  it('refuses every revocation, a sign-out included', async () => {
    for (const reason of SESSION_REVOKED_REASONS) {
      expect([reason, await resume({ revokedAt: NOW, revokedReason: reason })]).toEqual([
        reason,
        null,
      ]);
    }
  });

  it('refuses an expired or idle session and one ended in bulk', async () => {
    expect(await resume({ absoluteExpiresAt: NOW })).toBeNull();
    expect(await resume({ lastSeenAt: NOW.subtract({ minutes: 31 }) })).toBeNull();
    expect(await resume({ invalidatedAt: NOW.subtract({ minutes: 5 }) })).toBeNull();
  });

  it('refuses another account, population, a disabled account and a missing session', async () => {
    expect(await resume({ accountId: OTHER_ACCOUNT })).toBeNull();
    expect(await resume({ population: 'seller' })).toBeNull();
    expect(await resume({ accountStatus: 'disabled' })).toBeNull();
    expect(await resume({ accountPopulation: 'customer' })).toBeNull();
    expect(await resume({ missing: true })).toBeNull();
  });

  it('fails closed without a clock', async () => {
    expect(await resume({}, false)).toBeNull();
  });
});
