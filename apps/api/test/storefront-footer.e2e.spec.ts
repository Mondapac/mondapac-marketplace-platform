import type { NestExpressApplication } from '@nestjs/platform-express';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import { PublishStorefrontFooter } from '../src/modules/storefront/application/use-cases/publish-footer.use-case';
import { RestoreStorefrontFooterVersion } from '../src/modules/storefront/application/use-cases/restore-footer-version.use-case';
import { SaveStorefrontFooterDraft } from '../src/modules/storefront/application/use-cases/save-footer-draft.use-case';
import { ViewPublicStorefrontFooter } from '../src/modules/storefront/application/use-cases/view-public-footer.use-case';
import { ViewStorefrontFooter } from '../src/modules/storefront/application/use-cases/view-footer.use-case';
import { SeedRoles } from '../src/modules/identity/application/use-cases/seed-roles.use-case';
import type { AccountState } from '../src/modules/identity/domain/account';
import { openSession } from '../src/modules/identity/domain/session';
import { RandomSessionTokens } from '../src/modules/identity/infrastructure/sessions/random-session-tokens';
import { csrfTokenFor } from '../src/platform/call-context/csrf';
import { CLOCK } from '../src/platform/clock/clock.module';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { createTestApp } from './support/test-app';
import { panelHeaders, TEST_MARKETS } from './support/test-config';

// The footer routes over HTTP (CMS › Footer, footer management phase 1): the real guards and
// controllers with stub use cases. This proves the admin session, CSRF, the closed bodies, the
// status of each refusal, the headers and that the public read needs no session. The use cases
// have their own spec (footer-flow.spec.ts).

const START = Temporal.Instant.from('2026-12-19T10:00:00Z');
const LIFETIME = { idleTimeoutSeconds: 3600, absoluteLifetimeSeconds: 7200 };
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const ADMIN = id<'Account'>(0xa001);
const fakes = new IdentityFakes();
const tokens = new RandomSessionTokens();

describe.each(TEST_MARKETS)('footer routes over HTTP in market %s', (code) => {
  let app: NestExpressApplication | undefined;
  let clock: FixedClock;
  let next: unknown;
  let calls: { name: string; input: unknown }[];
  const http = () => request(app!.getHttpServer());
  const marketId = code as AccountState['marketId'];
  const marketOf = () => testMarketContext(code, PLATFORM_TENANT_ID);
  const stub = (name: string) => ({
    execute: (_c: unknown, input: unknown) => {
      calls.push({ name, input });
      return Promise.resolve(next);
    },
  });

  async function boot() {
    ({ app } = await createTestApp({
      panelOrigins: true,
      override: (builder) =>
        fakes
          .override(builder)
          .overrideProvider(CLOCK)
          .useValue(clock)
          .overrideProvider(ViewStorefrontFooter)
          .useValue(stub('view'))
          .overrideProvider(SaveStorefrontFooterDraft)
          .useValue(stub('save'))
          .overrideProvider(PublishStorefrontFooter)
          .useValue(stub('publish'))
          .overrideProvider(RestoreStorefrontFooterVersion)
          .useValue(stub('restore'))
          .overrideProvider(ViewPublicStorefrontFooter)
          .useValue(stub('public')),
    }));
    await app.get(SeedRoles).execute(testCallContext(marketOf(), 'system', 'footer-seed-0001'), {});
    fakes.seedAccount({
      id: ADMIN,
      marketId,
      population: 'admin',
      email: { typed: 'admin@Example.com', normalized: 'admin@example.com' },
      displayName: 'admin',
      status: 'active',
      emailVerifiedAt: START,
      existingAccountNoticeAt: null,
      signedUpAt: START,
      createdAt: START,
      version: 1,
      credential: { passwordHash: fakeHashOf('x'), changedAt: START },
    });
  }

  function adminSession() {
    const issued = tokens.issue();
    void fakes.sessionRepository.add(
      marketOf(),
      openSession({
        id: id<'Session'>(0xf101),
        marketId,
        accountId: ADMIN,
        population: 'admin',
        sellerId: null,
        transport: 'cookie',
        lifetime: LIFETIME,
        now: clock.now(),
      }),
      issued.tokenHash,
    );
    return {
      cookie: `__Host-session-admin-${code}=${issued.token}`,
      'x-csrf-token': csrfTokenFor(issued.token),
    };
  }

  const call = (
    method: 'get' | 'post' | 'put',
    path: string,
    headers: Record<string, string>,
    payload?: unknown,
  ) => {
    const req = http()
      [method](path)
      .set({ 'x-market-id': code, ...panelHeaders(code, 'admin'), ...headers });
    return payload === undefined ? req : req.send(payload as object);
  };

  const view = { version: 3, hasDraftChanges: true };
  const document = { about: { text: 'Local food.' } };
  const draft = { expectedVersion: 3, document };

  beforeEach(() => {
    fakes.reset();
    clock = new FixedClock(START);
    calls = [];
    next = ok(view);
  });
  afterEach(async () => {
    await app?.close();
  });

  it('lets an admin read, save the draft, publish and restore', async () => {
    await boot();
    const session = adminSession();
    const read = await call('get', '/storefront/admin/footer', session);
    expect(read.status).toBe(200);
    expect(read.headers['cache-control']).toBe('no-store');
    expect(read.body).toEqual(view);
    expect((await call('put', '/storefront/admin/footer/draft', session, draft)).status).toBe(200);
    const publish = await call('post', '/storefront/admin/footer/publish', session, {
      expectedVersion: 4,
    });
    expect(publish.status).toBe(200);
    const restore = { expectedVersion: 5, version: 2 };
    expect((await call('post', '/storefront/admin/footer/restore', session, restore)).status).toBe(
      200,
    );
    expect(calls).toEqual([
      { name: 'view', input: undefined },
      { name: 'save', input: draft },
      { name: 'publish', input: { expectedVersion: 4 } },
      { name: 'restore', input: restore },
    ]);
  });

  it('refuses a route with no session, a write without CSRF and a stray field', async () => {
    await boot();
    const session = adminSession();
    next = err({ code: 'access.unauthenticated' });
    expect((await call('get', '/storefront/admin/footer', {})).status).toBe(401);
    for (const [method, path] of [
      ['put', '/storefront/admin/footer/draft'],
      ['post', '/storefront/admin/footer/publish'],
      ['post', '/storefront/admin/footer/restore'],
    ] as const) {
      expect((await call(method, path, { cookie: session.cookie }, draft)).status).toBe(403);
    }
    const extra = await call('put', '/storefront/admin/footer/draft', session, {
      ...draft,
      publish: true,
    });
    expect(extra.status).toBe(400);
    expect(extra.body).toMatchObject({
      details: { fields: [{ path: 'publish', code: 'unknown-field' }] },
    });
    const stray = await call('post', '/storefront/admin/footer/publish', session, draft);
    expect(stray.status).toBe(400);
    expect(calls.map((c) => c.name)).toEqual(['view']);
  });

  it('maps the refusals to their status and details', async () => {
    await boot();
    const session = adminSession();
    const save = () => call('put', '/storefront/admin/footer/draft', session, draft);
    next = err({ code: 'access.denied' });
    expect((await save()).status).toBe(403);
    next = err({
      code: 'validation.failed',
      fields: [{ path: 'document.about.text', code: 'markup' }],
    });
    const invalid = await save();
    expect(invalid.status).toBe(400);
    expect(invalid.body).toMatchObject({
      details: { fields: [{ path: 'document.about.text', code: 'markup' }] },
    });
    next = err({ code: 'storefront.conflict' });
    expect((await save()).status).toBe(409);
    next = err({ code: 'storefront.nothing-to-publish' });
    const publish = await call('post', '/storefront/admin/footer/publish', session, {
      expectedVersion: 3,
    });
    expect(publish.status).toBe(409);
    expect(publish.body).toMatchObject({ code: 'storefront.nothing-to-publish' });
    next = err({ code: 'storefront.version-not-found' });
    expect(
      (
        await call('post', '/storefront/admin/footer/restore', session, {
          expectedVersion: 3,
          version: 99,
        })
      ).status,
    ).toBe(404);
    next = err({ code: 'access.unavailable' });
    expect((await call('get', '/storefront/admin/footer', session)).status).toBe(503);
  });

  it('answers the public read with no session and no cache, passing the language on', async () => {
    await boot();
    const footer = { version: 2, language: null, columns: [] };
    next = ok(footer);
    const res = await http().get('/storefront/footer?language=fa').set({ 'x-market-id': code });
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body).toEqual(footer);
    expect(calls).toEqual([{ name: 'public', input: { language: 'fa' } }]);
    next = err({ code: 'access.unavailable' });
    expect((await http().get('/storefront/footer').set({ 'x-market-id': code })).status).toBe(503);
  });
});
