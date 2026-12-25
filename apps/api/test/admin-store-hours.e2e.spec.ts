import type { NestExpressApplication } from '@nestjs/platform-express';
import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import { SeedRoles } from '../src/modules/identity/application/use-cases/seed-roles.use-case';
import type { AccountState } from '../src/modules/identity/domain/account';
import { openSession } from '../src/modules/identity/domain/session';
import { RandomSessionTokens } from '../src/modules/identity/infrastructure/sessions/random-session-tokens';
import { BUSINESS_FILE_REVISION_REPOSITORY } from '../src/modules/sellers/application/ports/business-file-revision.repository';
import { MARKET_HOURS_SOURCE } from '../src/modules/sellers/application/ports/market-hours';
import {
  NO_STORE_HOURS,
  STORE_HOURS_REPOSITORY,
  type StoredStoreHours,
} from '../src/modules/sellers/application/ports/store-hours.repository';
import type { PastPause } from '../src/modules/sellers/domain/store-pauses';
import { CLOCK } from '../src/platform/clock/clock.module';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { inMemoryStoreHours } from './support/store-hours-fakes';
import { createTestApp } from './support/test-app';
import { panelHeaders, TEST_MARKETS } from './support/test-config';

// `GET /sellers/admin/:sellerId/store-hours` over HTTP (ADR-0064, seller panel upgrade PR 1.7) with
// the real guards, controller, gate and use case on both Market fixtures. Identity's database ports
// and the store hours are in memory (their SQL: test/db/seller-store-hours.db-spec.ts).

const START = Temporal.Instant.from('2027-02-10T03:00:00Z');
const LIFETIME = { idleTimeoutSeconds: 3600, absoluteLifetimeSeconds: 7200 };
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${String(n).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const ROOT = id<'Account'>(1);
const NO_KEY = id<'Account'>(2);
const SELLER_USER = id<'Account'>(3);
const SELLER = id<'Seller'>(11);
const FOREIGN = id<'Seller'>(12);
const WEEK = [1, 2, 3, 4, 5, 6, 7].map((startDay) => ({
  startDay,
  startMinute: 540,
  lengthMinutes: 480,
}));

describe('the admin view of a store hours over HTTP (integration)', () => {
  const fakes = new IdentityFakes();
  const tokens = new RandomSessionTokens();
  const rows = new Map<string, StoredStoreHours>();
  const pauses: PastPause[] = [];
  let clock: FixedClock;
  let app: NestExpressApplication;

  const marketOf = (code: string) => testMarketContext(code, PLATFORM_TENANT_ID);

  async function boot(code: string) {
    ({ app } = await createTestApp({
      env: { LOG_LEVEL: 'info' },
      panelOrigins: true,
      override: (builder) =>
        fakes
          .override(builder)
          .overrideProvider(CLOCK)
          .useValue(clock)
          .overrideProvider(BUSINESS_FILE_REVISION_REPOSITORY)
          .useValue({
            // FOREIGN is a store of the other Market only.
            approvedZones: (market: MarketContext, [seller]: readonly Id<'Seller'>[]) =>
              Promise.resolve(
                new Map(
                  seller === (market.marketId === code ? SELLER : FOREIGN)
                    ? [[seller, { operatingTimezone: 'UTC' }]]
                    : [],
                ),
              ),
          })
          .overrideProvider(MARKET_HOURS_SOURCE)
          .useValue({
            read: () => Promise.resolve({ enabled: false, week: WEEK, acceptanceMinutes: 120 }),
          })
          .overrideProvider(STORE_HOURS_REPOSITORY)
          .useValue(
            inMemoryStoreHours(
              () => rows,
              () => false,
              () => pauses,
            ),
          ),
    }));
    await app.get(SeedRoles).execute(testCallContext(marketOf(code), 'system', 'hours-0001'), {});
    const marketId = code as AccountState['marketId'];
    const account = (n: number, idOf: Id<'Account'>, population: AccountState['population']) =>
      fakes.seedAccount({
        id: idOf,
        marketId,
        population,
        email: { typed: `Person${n}@Example.com`, normalized: `person${n}@example.com` },
        displayName: `Person ${n}`,
        status: 'active',
        emailVerifiedAt: START,
        existingAccountNoticeAt: null,
        signedUpAt: START,
        createdAt: START,
        version: 1,
        credential: { passwordHash: fakeHashOf('x'), changedAt: START },
      });
    const assign = (n: number, accountId: Id<'Account'>, roleId: Id<'Role'>) =>
      fakes.seedAssignment({
        id: id<'RoleAssignment'>(100 + n),
        marketId,
        accountId,
        roleId,
        assignedByAccountId: null,
        assignedAt: START,
        version: 1,
      });
    account(1, ROOT, 'admin');
    const root = [...fakes.roles.values()].find(
      (role) => role.marketId === code && role.seedCode === 'platform-administrator',
    )!;
    assign(1, ROOT, root.id);
    const noKeyRole = id<'Role'>(200);
    fakes.seedRole({
      id: noKeyRole,
      marketId,
      scope: 'platform',
      kind: 'custom',
      seedCode: null,
      seedVersion: null,
      sellerId: null,
      permissionKeys: ['identity.customer-account.view'],
      version: 1,
      createdAt: START,
    });
    account(2, NO_KEY, 'admin');
    assign(2, NO_KEY, noKeyRole);
    account(3, SELLER_USER, 'seller');
  }

  function cookieOf(code: string, accountId: Id<'Account'>, population: 'admin' | 'seller') {
    const issued = tokens.issue();
    void fakes.sessionRepository.add(
      marketOf(code),
      openSession({
        id: id<'Session'>(300 + fakes.sessions.size),
        marketId: code as AccountState['marketId'],
        accountId,
        population,
        transport: 'cookie',
        lifetime: LIFETIME,
        now: clock.now(),
        ...(population === 'seller' ? { sellerId: SELLER } : {}),
      }),
      issued.tokenHash,
    );
    return `__Host-session-${population}-${code}=${issued.token}`;
  }

  const get = (code: string, cookie: string | null, seller: string = SELLER) => {
    const call = request(app.getHttpServer())
      .get(`/sellers/admin/${seller}/store-hours`)
      .set({ 'x-market-id': code, ...panelHeaders(code, 'admin') });
    return cookie === null ? call : call.set('cookie', cookie);
  };

  describe.each(TEST_MARKETS)('in market %s', (code) => {
    beforeAll(async () => {
      fakes.reset();
      clock = new FixedClock(Temporal.Instant.from('2027-02-10T10:00:00Z'));
      await boot(code);
    });
    beforeEach(() => {
      rows.clear();
      pauses.length = 0;
    });
    afterAll(() => app.close());

    it('answers the hours, the status and the pauses to an administrator, no-store', async () => {
      const startsAt = clock.now().subtract({ minutes: 30 });
      const until = clock.now().add({ hours: 2 });
      rows.set(SELLER, {
        ...NO_STORE_HOURS,
        version: 4,
        specialDays: [{ date: Temporal.PlainDate.from('2027-03-20'), periods: [], label: 'Eid' }],
        shortStatus: {
          id: id<'StoreStatusPeriod'>(401),
          kind: 'paused',
          startsAt,
          until,
          reason: 'equipment',
        },
        closedDays: {
          id: id<'StoreStatusPeriod'>(402),
          firstDate: Temporal.PlainDate.from('2027-03-01'),
          lastDate: Temporal.PlainDate.from('2027-03-03'),
          startsAt: null,
          message: 'Back soon',
        },
      });
      pauses.push({ startsAt, until, endedAt: null, reason: 'equipment' });

      const res = await get(code, cookieOf(code, ROOT, 'admin'));

      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toBe('no-store');
      // The whole answer: no account, no row id.
      expect(res.body).toEqual({
        enabled: false,
        zone: 'UTC',
        week: null,
        marketWeek: WEEK,
        specialDays: [{ date: '2027-03-20', periods: [], label: 'Eid' }],
        status: 'paused',
        openNow: false,
        changesAt: until.toString(),
        shortStatus: {
          kind: 'paused',
          startsAt: startsAt.toString(),
          until: until.toString(),
          extraMinutes: null,
          reason: 'equipment',
        },
        closedDays: { firstDate: '2027-03-01', lastDate: '2027-03-03', message: 'Back soon' },
        pauses: {
          from: clock.now().subtract({ hours: 720 }).toString(),
          to: clock.now().toString(),
          count: 1,
          minutes: 30,
          openMinutes: 30,
          reasons: [{ reason: 'equipment', count: 1, minutes: 30 }],
          more: false,
        },
      });
    });

    it('answers one 404 for an unknown store, one of another Market and no id', async () => {
      const cookie = cookieOf(code, ROOT, 'admin');
      for (const seller of [id<'Seller'>(13), FOREIGN, 'not-an-id']) {
        const res = await get(code, cookie, seller);
        expect(res.status).toBe(404);
        expect(res.body).toMatchObject({ code: 'file.not-found' });
      }
    });

    it('refuses an admin without the key, a seller session and no session', async () => {
      const noKey = await get(code, cookieOf(code, NO_KEY, 'admin'));
      expect(noKey.status).toBe(403);
      expect(noKey.body).toMatchObject({ code: 'access.denied' });
      expect([401, 403]).toContain((await get(code, cookieOf(code, SELLER_USER, 'seller'))).status);
      expect((await get(code, null)).status).toBe(401);
    });
  });
});
