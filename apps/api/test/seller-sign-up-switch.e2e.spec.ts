import { createHmac } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import { SeedRoles } from '../src/modules/identity/application/use-cases/seed-roles.use-case';
import type { MarketContext } from '@mondapac/shared-kernel';
import { MARKET_SETTING_REPOSITORY } from '../src/modules/settings/application/ports/market-setting.repository';
import {
  SELLER_SIGN_UP_SWITCH,
  SELLER_SIGN_UP_SWITCH_SOURCE,
  type SellerSignUpSwitch,
} from '../src/platform/market-config/seller-sign-up-switch';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { IdentityFakes } from './support/identity-fakes';
import { createTestApp } from './support/test-app';
import { panelHeaders, TEST_MARKETS } from './support/test-config';

// The seller sign-up switch of a Market (seller sign-up journey PR 0.4): closed, the public read
// says so and the server refuses a new account, from the panel and from the buyer site, while a
// seller who already has an account still confirms, signs in and asks for a new email.

const PATH = '/identity/seller/sign-up';
const KEYS: Record<string, Buffer> = {
  storefront: Buffer.alloc(32, 0x3c),
  panel: Buffer.alloc(32, 0x3e),
};
const PASSWORD = 'lantern harbour biscuit';
const fakes = new IdentityFakes();

let clients = 0;

/** The client address as a BFF proves it (ADR-0037); a new one each time, so no limit is met. */
function proof(market: string, keyId: string): string {
  clients += 1;
  const client = `198.18.0.${clients}`;
  const t = String(Math.floor(Date.now() / 1000));
  const s = createHmac('sha256', KEYS[keyId]!)
    .update(`v1\n${keyId}\n${t}\n${client}\n${market}`, 'utf8')
    .digest('base64url');
  return `v1;k=${keyId};t=${t};a=${client};s=${s}`;
}

describe('the seller sign-up switch over HTTP (integration)', () => {
  let app: NestExpressApplication;
  const http = () => request(app.getHttpServer());
  const panel = (path: string, code: string, body: object) =>
    http()
      .post(`/identity/seller/${path}`)
      .set({
        'x-market-id': code,
        'x-client-address': proof(code, 'panel'),
        ...panelHeaders(code, 'seller'),
      })
      .send(body);
  const person = (email: string) => ({ displayName: 'Amina Rahman', email, password: PASSWORD });

  beforeAll(async () => {
    ({ app } = await createTestApp({
      panelOrigins: true,
      env: {
        TRUSTED_BFF_CIDRS: '127.0.0.1/32,::1/128',
        CLIENT_ADDRESS_KEYS: ['storefront', 'panel']
          .map((id) => `${id}:127.0.0.1/32,::1/128:${KEYS[id]!.toString('base64')}`)
          .join(';'),
      },
      override: (builder) => fakes.override(builder),
    }));
  });
  afterAll(() => app.close());
  beforeEach(async () => {
    fakes.reset();
    for (const code of TEST_MARKETS) {
      const market = testMarketContext(code, PLATFORM_TENANT_ID);
      await app.get(SeedRoles).execute(testCallContext(market, 'system', 'sign-up-switch-01'), {});
    }
  });

  it.each([
    ['AU', { minLength: 15, maxLength: 128 }, 'abn'],
    ['ZZ', { minLength: 16, maxLength: 100 }, 'zz-corp-no'],
  ])('answers %s its own switch and form rules, not cached', async (code, password, scheme) => {
    for (const open of [true, false]) {
      fakes.sellerSignUpOpen = open;
      const response = await http()
        .get(PATH)
        .set({ 'x-market-id': code, 'x-client-address': proof(code, 'storefront') })
        .expect(200);

      expect(response.body).toEqual({ open, password, businessIdentifierScheme: scheme });
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.headers['set-cookie']).toBeUndefined();
    }
  });

  it.each(TEST_MARKETS)(
    'refuses a new account in %s while closed, the same for a known and an unknown address',
    async (code) => {
      await panel('sign-up', code, person('known@example.com')).expect(202);
      fakes.sellerSignUpOpen = false;

      for (const email of ['known@example.com', 'new@example.com', 'not an address']) {
        const response = await panel('sign-up', code, person(email)).expect(403);
        expect(response.body).toEqual({ statusCode: 403, code: 'seller-sign-up.closed' });
      }
      expect(fakes.accounts.size).toBe(1);
    },
  );

  it('refuses it from the buyer site too', async () => {
    fakes.sellerSignUpOpen = false;
    const response = await http()
      .post(PATH)
      .set({
        'x-market-id': 'ZZ',
        'x-client-address': proof('ZZ', 'storefront'),
        origin: 'https://storefront.zz.test',
        'sec-fetch-site': 'same-origin',
      })
      .send(person('new@example.com'));

    expect(response.status).toBe(403);
    expect(response.body).toEqual({ statusCode: 403, code: 'seller-sign-up.closed' });
  });

  it.each(TEST_MARKETS)('leaves a seller who has an account alone in %s', async (code) => {
    const email = 'known@example.com';
    await panel('sign-up', code, person(email)).expect(202);
    fakes.sellerSignUpOpen = false;

    await panel('verification-email', code, { email }).expect(202);
    // An unconfirmed account gets as far as it would with sign-up open.
    const waiting = await panel('sign-in', code, { email, password: PASSWORD });
    expect((waiting.body as { code: string }).code).toBe('email-verification-required');

    for (const [id, account] of fakes.accounts) {
      fakes.accounts.set(id, { ...account, emailVerifiedAt: account.createdAt });
    }
    const signedIn = await panel('sign-in', code, { email, password: PASSWORD });
    expect(signedIn.status).toBe(200);
    expect((signedIn.body as { code: string }).code).toBe('signed-in');
  });
});

// The same routes with settings' own adapter behind the port: only its store is in memory.
describe('the admin setting behind the seller sign-up switch (integration)', () => {
  let app: NestExpressApplication;
  const stored = new Map<string, string>();
  let failing = false;
  const isOpen = async (code: string): Promise<unknown> => {
    const answer = await request(app.getHttpServer())
      .get(PATH)
      .set('x-market-id', code)
      .expect(200);
    return (answer.body as { open: unknown }).open;
  };
  const signUp = (code: string) =>
    request(app.getHttpServer())
      .post(PATH)
      .set({ 'x-market-id': code, ...panelHeaders(code, 'seller') })
      .send({ displayName: 'Amina Rahman', email: 'new@example.com', password: PASSWORD });

  beforeAll(async () => {
    const find = (market: MarketContext, setting: string) => {
      if (failing) return Promise.reject(new Error('store down'));
      const value = stored.get(market.marketId);
      return Promise.resolve(
        value === undefined || setting !== 'seller-sign-up'
          ? null
          : { code: setting, value, version: 1, updatedAt: null, updatedBy: null },
      );
    };
    ({ app } = await createTestApp({
      panelOrigins: true,
      override: (builder) =>
        fakes
          .override(builder)
          .overrideProvider(SELLER_SIGN_UP_SWITCH)
          .useFactory({
            inject: [SELLER_SIGN_UP_SWITCH_SOURCE],
            factory: (source: SellerSignUpSwitch) => source,
          })
          .overrideProvider(MARKET_SETTING_REPOSITORY)
          .useValue({ find, list: () => Promise.resolve([]) }),
    }));
  });
  afterAll(() => app.close());
  beforeEach(() => {
    stored.clear();
    failing = false;
    fakes.reset();
  });

  it.each([
    ['AU', 'ZZ'],
    ['ZZ', 'AU'],
  ])('closes %s alone, and refuses there; %s stays open', async (code, other) => {
    stored.set(code, 'off').set(other, 'on');

    expect([await isOpen(code), await isOpen(other)]).toEqual([false, true]);
    expect((await signUp(code)).body).toEqual({ statusCode: 403, code: 'seller-sign-up.closed' });
    expect((await signUp(other)).body).not.toMatchObject({ code: 'seller-sign-up.closed' });
  });

  it('is closed in every Market while the store cannot be read', async () => {
    failing = true;
    for (const code of TEST_MARKETS) {
      expect(await isOpen(code)).toBe(false);
      expect((await signUp(code)).body).toEqual({ statusCode: 403, code: 'seller-sign-up.closed' });
    }
  });
});
