import type { NestExpressApplication } from '@nestjs/platform-express';
import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import { SeedRoles } from '../src/modules/identity/application/use-cases/seed-roles.use-case';
import type { AccountState } from '../src/modules/identity/domain/account';
import { openSession } from '../src/modules/identity/domain/session';
import { RandomSessionTokens } from '../src/modules/identity/infrastructure/sessions/random-session-tokens';
import { ADDRESS_SEARCH } from '../src/modules/shipping/application/ports/address-search';
import { ADDRESS_SEARCH_LIMITS } from '../src/modules/shipping/application/ports/address-search-limits';
import { MapboxAddressSearch } from '../src/modules/shipping/infrastructure/mapbox-address-search';
import { ProcessAddressSearchLimits } from '../src/modules/shipping/infrastructure/process-address-search-limits';
import { csrfTokenFor } from '../src/platform/call-context/csrf';
import { CLOCK } from '../src/platform/clock/clock.module';
import { ConnectionValues } from '../src/platform/connections/connection-values';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { current, SharedTestApps } from './support/shared-test-app';
import type { LogLine } from './support/test-app';
import { panelHeaders, TEST_MARKETS } from './support/test-config';
import { connectionsWith } from './support/connections-stub';

// The address search over HTTP with the real guards and use cases; Mapbox is a stand-in. Who may ask
// what, what leaves for Mapbox, and that neither the token nor an address is in an answer or a log line.

const START = Temporal.Instant.from('2026-12-27T01:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const [BUYER, SELLER_ACCOUNT, SELLER] = [
  id<'Account'>(0xa001),
  id<'Account'>(0xa101),
  id<'Seller'>(0xb001),
];
const TOKEN = `sk.${'stand-in.'.repeat(4)}`;
const TYPED = '12 Canary Lane';
const PIN = { lat: -27.4, lng: 153.03 };
const STREET = { street: TYPED, suburb: 'Kedron', region: 'QLD', postcode: '4031' };
const PLACE = { id: 'mb-1', ...STREET, point: { lat: -27.41, lng: 153.04 } };
const SITE = '/shipping/address-search';
const PANEL = '/shipping/seller-address-search';

describe.each(TEST_MARKETS)('the address search over HTTP in market %s', (code) => {
  const marketId = code as AccountState['marketId'];
  const fakes = new IdentityFakes();
  const tokens = new RandomSessionTokens();
  const apps = new SharedTestApps();
  let app: NestExpressApplication;
  let logLines: LogLine[];
  let clock: FixedClock;
  let on: boolean;
  let mapbox: 'up' | 'down';
  let asked: URL[];
  let answers: string[];
  const marketOf = () => testMarketContext(code, PLATFORM_TENANT_ID);
  const searchOf = () =>
    new MapboxAddressSearch(
      connectionsWith(() =>
        on
          ? {
              source: 'panel',
              revision: '1',
              overlap: null,
              values: new ConnectionValues({ token: TOKEN }),
            }
          : { source: 'none', revision: '2', reason: 'removed' },
      ),
      () => 'NZ',
      (url) => {
        asked.push(new URL(url));
        if (mapbox === 'down') return Promise.reject(new TypeError(`failed ${url}`));
        const { lat, lng } = PLACE.point;
        const properties = {
          mapbox_id: PLACE.id,
          feature_type: 'address',
          name: PLACE.street,
          coordinates: { longitude: lng, latitude: lat },
          context: {
            locality: { name: PLACE.suburb },
            postcode: { name: PLACE.postcode },
            region: { region_code: PLACE.region },
          },
        };
        return Promise.resolve(Response.json({ features: [{ properties }] }));
      },
    );
  let search: MapboxAddressSearch;
  let limits: ProcessAddressSearchLimits;

  beforeEach(async () => {
    fakes.reset();
    clock = new FixedClock(START);
    [on, mapbox, asked, answers] = [true, 'up', [], []];
    search = searchOf();
    limits = new ProcessAddressSearchLimits(() => 0);
    ({ app, logLines } = await apps.get('address-search', {
      panelOrigins: true,
      override: (builder) =>
        fakes
          .override(builder)
          .overrideProvider(CLOCK)
          .useValue(current(() => clock))
          .overrideProvider(ADDRESS_SEARCH)
          .useValue(current(() => search))
          .overrideProvider(ADDRESS_SEARCH_LIMITS)
          .useValue(current(() => limits)),
    }));
    await app.get(SeedRoles).execute(testCallContext(marketOf(), 'system', 'address-seed-01'), {});
    for (const [accountId, population] of [
      [BUYER, 'customer'],
      [SELLER_ACCOUNT, 'seller'],
    ] as const) {
      fakes.seedAccount({
        ...{ id: accountId, marketId, population, displayName: population },
        email: { typed: `${population}@example.com`, normalized: `${population}@example.com` },
        ...{ status: 'active', emailVerifiedAt: START, existingAccountNoticeAt: null },
        ...{ signedUpAt: START, createdAt: START, version: 1 },
        credential: { passwordHash: fakeHashOf('x'), changedAt: START },
      });
    }
    // Not approved yet: the setup is where the search is needed.
    fakes.seedSellerAccess({
      ...{ sellerId: SELLER, marketId, origin: 'self', state: 'pending', stateChangedAt: START },
      ...{ reapplyCount: 0, registeredAt: START, version: 1, createdAt: START },
    });
    fakes.seedMembership({
      ...{ id: id<'SellerMembership'>(0xf001), marketId, accountId: SELLER_ACCOUNT },
      ...{ sellerId: SELLER, state: 'active', removedAt: null, version: 1, createdAt: START },
    });
    fakes.seedAssignment({
      ...{ id: id<'RoleAssignment'>(0xe001), marketId, accountId: SELLER_ACCOUNT, version: 1 },
      roleId: [...fakes.roles.values()].find(
        (role) => role.marketId === code && role.seedCode === 'seller-owner',
      )!.id,
      ...{ assignedByAccountId: null, assignedAt: START },
    });
  });
  afterEach(() => {
    const said = JSON.stringify([answers, logLines]);
    expect(said).not.toContain('stand-in');
    expect(JSON.stringify(logLines)).not.toMatch(/Canary|Kedron|mapbox\.com/);
  });
  afterAll(() => apps.close());

  function signedIn(population: 'customer' | 'seller') {
    const issued = tokens.issue();
    void fakes.sessionRepository.add(
      marketOf(),
      openSession({
        ...{ id: id<'Session'>(0xf100), marketId, population },
        accountId: population === 'seller' ? SELLER_ACCOUNT : BUYER,
        ...{ sellerId: population === 'seller' ? SELLER : null, transport: 'cookie' },
        now: clock.now(),
        lifetime: { idleTimeoutSeconds: 3600, absoluteLifetimeSeconds: 7200 },
      }),
      issued.tokenHash,
    );
    return {
      cookie: `__Host-session-${population}-${code}=${issued.token}`,
      'x-csrf-token': csrfTokenFor(issued.token),
    };
  }
  async function ask(at: string, body: object, headers: Record<string, string> = {}) {
    const panel = at.startsWith(PANEL) && panelHeaders(code, 'seller');
    const answer = await request(app.getHttpServer())
      .post(at)
      .set({ 'x-market-id': code, ...panel, ...headers })
      .send(body);
    answers.push(answer.text);
    return answer;
  }

  it('answers a guest places, and at a pin the suburb alone', async () => {
    const found = await ask(`${SITE}/places`, { q: ` ${TYPED}  `, near: PIN });
    expect([found.status, found.headers['cache-control'], found.body]).toEqual([
      200,
      'no-store',
      { places: [PLACE] },
    ]);
    const suburb = await ask(`${SITE}/suburb`, PIN);
    expect(suburb.body).toEqual({
      place: { ...PLACE, id: '4031:Kedron', street: '', point: PIN },
    });
    expect(suburb.text).not.toContain('Canary');
    expect(asked.map(({ searchParams }) => searchParams.get('country'))).toEqual(['nz', 'nz']);
    expect(asked[0]!.searchParams.get('q')).toBe(TYPED);
    // Too short to ask for: no place, no paid request.
    expect((await ask(`${SITE}/places`, { q: '12' })).body).toEqual({ places: [] });
    expect(asked).toHaveLength(2);
  });

  it('gives the street at a pin, and the answer that may be saved, to a signed-in buyer alone', async () => {
    expect((await ask(`${SITE}/address`, PIN)).status).toBe(401);
    expect((await ask(`${SITE}/keep`, { q: TYPED })).status).toBe(401);
    const buyer = signedIn('customer');
    expect((await ask(`${SITE}/keep`, { q: TYPED }, { cookie: buyer.cookie })).status).toBe(403);
    expect(asked).toEqual([]);
    expect((await ask(`${SITE}/address`, PIN, buyer)).body).toEqual({
      place: { ...PLACE, id: '4031:Kedron', point: PIN },
    });
    expect((await ask(`${SITE}/keep`, { q: TYPED }, buyer)).body).toEqual({ place: PLACE });
    expect(asked.map(({ searchParams }) => searchParams.get('permanent'))).toEqual([null, 'true']);
    // Their limit is the account's: five saves a minute.
    for (let n = 0; n < 4; n += 1) await ask(`${SITE}/keep`, { q: TYPED }, buyer);
    const late = await ask(`${SITE}/keep`, { q: TYPED }, buyer);
    expect([
      late.status,
      late.headers['retry-after'],
      (late.body as { code: string }).code,
    ]).toEqual([429, '60', 'shipping.address-search-throttled']);
    expect(asked).toHaveLength(6);
  });

  it('serves a seller who is not approved yet, streets without a position or an id', async () => {
    expect((await ask(`${PANEL}/streets`, { q: TYPED })).status).toBe(401);
    const seller = signedIn('seller');
    const state = () =>
      request(app.getHttpServer())
        .get(PANEL)
        .set({ 'x-market-id': code, ...panelHeaders(code, 'seller'), cookie: seller.cookie });
    expect((await state()).body).toEqual({ on: true });
    expect((await ask(`${PANEL}/streets`, { q: TYPED }, seller)).body).toEqual({
      places: [STREET],
    });
    expect((await ask(`${PANEL}/keep`, { q: TYPED }, seller)).body).toEqual({ place: STREET });
    on = false;
    expect((await state()).body).toEqual({ on: false });
    expect((await ask(`${PANEL}/streets`, { q: TYPED }, seller)).status).toBe(404);
  });

  it('says when it is off or Mapbox does not answer, and refuses a wrong body before it asks', async () => {
    for (const [at, body] of [
      ['places', { q: 'x'.repeat(121) }],
      ['places', { q: TYPED, near: { lat: 91, lng: 0 } }],
      ['places', { q: TYPED, country: 'us' }],
      ['places', { q: 12 }],
      ['suburb', { lat: '1', lng: 2 }],
    ] as const) {
      expect((await ask(`${SITE}/${at}`, body)).status).toBe(400);
    }
    expect(asked).toEqual([]);
    const other = { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' };
    expect((await ask(`${SITE}/places`, { q: TYPED }, other)).status).toBe(403);
    mapbox = 'down';
    expect((await ask(`${SITE}/places`, { q: TYPED })).status).toBe(503);
    on = false;
    const off = await ask(`${SITE}/places`, { q: TYPED });
    expect([off.status, (off.body as { code: string }).code]).toEqual([
      404,
      'shipping.address-search-off',
    ]);
    expect(asked).toHaveLength(1);
  });
});
