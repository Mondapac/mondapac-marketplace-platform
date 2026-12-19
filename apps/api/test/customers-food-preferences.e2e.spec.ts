import type { NestExpressApplication } from '@nestjs/platform-express';
import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import {
  FOOD_PREFERENCES_CIPHER,
  FOOD_PREFERENCES_REPOSITORY,
} from '../src/modules/customers/application/ports/food-preferences.repository';
import {
  InMemoryFoodPreferences,
  ReversibleFoodPreferencesCipher,
} from '../src/modules/customers/application/testing/in-memory-food-preferences';
import { FOOD_CONSENT_VERSION } from '../src/modules/customers/domain/food-preferences';
import type { AccountState } from '../src/modules/identity/domain/account';
import { openSession } from '../src/modules/identity/domain/session';
import { RandomSessionTokens } from '../src/modules/identity/infrastructure/sessions/random-session-tokens';
import { csrfTokenFor } from '../src/platform/call-context/csrf';
import { CLOCK } from '../src/platform/clock/clock.module';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { createTestApp } from './support/test-app';
import { TEST_MARKETS } from './support/test-config';

// The food preferences routes over HTTP (DA5): the real guards, controller and use cases; the
// store and the cipher are in memory. Proves the customer comes from the session (anonymous is
// refused), the CSRF token on writes, `no-store`, closed bodies, the consent refusal and that one
// buyer never reaches another's profile. The use cases have their own spec.

const START = Temporal.Instant.from('2026-12-19T10:00:00Z');
const LIFETIME = { idleTimeoutSeconds: 3600, absoluteLifetimeSeconds: 7200 };
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const ACCOUNT = id<'Account'>(0xa101);
const fakes = new IdentityFakes();
const tokens = new RandomSessionTokens();

describe('customer food preferences routes over HTTP', () => {
  let app: NestExpressApplication | undefined;
  let store: InMemoryFoodPreferences;
  let clock: FixedClock;
  const http = () => request(app!.getHttpServer());

  async function boot() {
    ({ app } = await createTestApp({
      override: (builder) =>
        fakes
          .override(builder)
          .overrideProvider(CLOCK)
          .useValue(clock)
          .overrideProvider(FOOD_PREFERENCES_REPOSITORY)
          .useValue(store)
          .overrideProvider(FOOD_PREFERENCES_CIPHER)
          .useValue(new ReversibleFoodPreferencesCipher()),
    }));
  }

  function customerSession(code: string, account: Id<'Account'> = ACCOUNT, n = 0) {
    const marketId = code as AccountState['marketId'];
    fakes.seedAccount({
      id: account,
      marketId,
      population: 'customer',
      email: { typed: `Shopper${n}@Example.com`, normalized: `shopper${n}@example.com` },
      displayName: null,
      status: 'active',
      emailVerifiedAt: START,
      existingAccountNoticeAt: null,
      signedUpAt: START,
      createdAt: START,
      version: 1,
      credential: { passwordHash: fakeHashOf('x'), changedAt: START },
    });
    const issued = tokens.issue();
    void fakes.sessionRepository.add(
      { marketId, tenantId: 'default' } as never,
      openSession({
        id: id<'Session'>(0xf101 + n),
        marketId,
        accountId: account,
        population: 'customer',
        sellerId: null,
        transport: 'cookie',
        lifetime: LIFETIME,
        now: clock.now(),
      }),
      issued.tokenHash,
    );
    return {
      cookie: `__Host-session-customer-${code}=${issued.token}`,
      csrf: csrfTokenFor(issued.token),
    };
  }

  beforeEach(() => {
    fakes.reset();
    clock = new FixedClock(START);
    store = new InMemoryFoodPreferences();
  });
  afterEach(async () => {
    await app?.close();
  });

  describe.each(TEST_MARKETS)('in market %s', (code) => {
    const PATH = '/customers/me/food-preferences';
    const body = (extra: Record<string, unknown> = {}) => ({
      consent: true,
      consentVersion: FOOD_CONSENT_VERSION,
      allergens: [{ code: 'peanut', level: 'allergy' }],
      diets: ['vegetarian'],
      ...extra,
    });

    it('refuses a visitor without a session', async () => {
      await boot();
      const res = await http().get(PATH).set({ 'x-market-id': code });
      expect(res.status).toBe(401);
      expect(res.body).toMatchObject({ code: 'access.unauthenticated' });
    });

    it('reads nothing kept, saves with consent, reads it back and removes it, all no-store', async () => {
      await boot();
      const { cookie, csrf } = customerSession(code);
      const headers = { 'x-market-id': code, cookie, 'x-csrf-token': csrf };

      const empty = await http().get(PATH).set(headers);
      expect(empty.status).toBe(200);
      expect(empty.headers['cache-control']).toBe('no-store');
      expect(empty.body).toEqual({ saved: false, consentVersion: FOOD_CONSENT_VERSION });

      const saved = await http().put(PATH).set(headers).send(body());
      expect(saved.status).toBe(200);
      expect(saved.headers['cache-control']).toBe('no-store');
      expect(saved.body).toEqual({
        saved: true,
        consentVersion: FOOD_CONSENT_VERSION,
        consentSource: 'account',
        consentedAt: START.toString(),
        updatedAt: START.toString(),
        allergens: [{ code: 'peanut', level: 'allergy' }],
        diets: ['vegetarian'],
      });
      const read = await http().get(PATH).set(headers);
      expect(read.body).toEqual(saved.body);

      const removed = await http().delete(PATH).set(headers);
      expect(removed.status).toBe(200);
      expect(removed.headers['cache-control']).toBe('no-store');
      expect(removed.body).toEqual({ saved: false, consentVersion: FOOD_CONSENT_VERSION });
      expect(store.rows.size).toBe(0);
    });

    it('refuses a save without consent with 422 and the version to agree to', async () => {
      await boot();
      const { cookie, csrf } = customerSession(code);
      const res = await http()
        .put(PATH)
        .set({ 'x-market-id': code, cookie, 'x-csrf-token': csrf })
        .send(body({ consent: false }));
      expect(res.status).toBe(422);
      expect(res.body).toEqual({
        statusCode: 422,
        code: 'customers.food-consent-required',
        details: { consentVersion: FOOD_CONSENT_VERSION },
      });
      expect(store.rows.size).toBe(0);
    });

    it('refuses a write without the CSRF token, an unknown key and an unknown code', async () => {
      await boot();
      const { cookie, csrf } = customerSession(code);
      const noCsrf = await http().put(PATH).set({ 'x-market-id': code, cookie }).send(body());
      expect(noCsrf.status).toBe(403);
      expect(noCsrf.body).toMatchObject({ code: 'request.csrf' });
      const noCsrfDelete = await http().delete(PATH).set({ 'x-market-id': code, cookie });
      expect(noCsrfDelete.status).toBe(403);

      const headers = { 'x-market-id': code, cookie, 'x-csrf-token': csrf };
      const unknown = await http()
        .put(PATH)
        .set(headers)
        .send(body({ accountId: id<'Account'>(0xdead) }));
      expect(unknown.status).toBe(400);
      expect(unknown.body).toEqual({
        statusCode: 400,
        code: 'validation.failed',
        details: { fields: [{ path: 'accountId', code: 'unknown-field' }] },
      });
      // The consent source is never the browser's claim: over HTTP it is always the account page.
      const claimedSource = await http()
        .put(PATH)
        .set(headers)
        .send(body({ consentSource: 'assistant' }));
      expect(claimedSource.status).toBe(400);
      expect(claimedSource.body).toEqual({
        statusCode: 400,
        code: 'validation.failed',
        details: { fields: [{ path: 'consentSource', code: 'unknown-field' }] },
      });
      const badCode = await http()
        .put(PATH)
        .set(headers)
        .send(body({ allergens: [{ code: 'chocolate', level: 'allergy' }] }));
      expect(badCode.status).toBe(400);
      expect(badCode.body).toEqual({
        statusCode: 400,
        code: 'validation.failed',
        details: { fields: [{ path: 'allergens.0.code', code: 'unknown' }] },
      });
      expect(JSON.stringify(badCode.body)).not.toContain('chocolate');
      expect(store.rows.size).toBe(0);
    });

    it("never reaches another customer's profile", async () => {
      await boot();
      const alice = customerSession(code);
      const bob = customerSession(code, id<'Account'>(0xb202), 1);
      const as = (s: { cookie: string; csrf: string }) => ({
        'x-market-id': code,
        cookie: s.cookie,
        'x-csrf-token': s.csrf,
      });
      await http().put(PATH).set(as(alice)).send(body());
      const read = await http().get(PATH).set(as(bob));
      expect(read.body).toEqual({ saved: false, consentVersion: FOOD_CONSENT_VERSION });
      await http().delete(PATH).set(as(bob));
      expect(store.rows.size).toBe(1);
    });
  });
});
