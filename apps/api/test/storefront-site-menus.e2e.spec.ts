import type { NestExpressApplication } from '@nestjs/platform-express';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import { ListStorefrontSiteMenus } from '../src/modules/storefront/application/use-cases/list-site-menus.use-case';
import { ViewStorefrontSiteMenu } from '../src/modules/storefront/application/use-cases/view-site-menu.use-case';
import { ListStorefrontSiteMenuLinkPages } from '../src/modules/storefront/application/use-cases/list-site-menu-link-pages.use-case';
import { SaveStorefrontSiteMenuDraft } from '../src/modules/storefront/application/use-cases/save-site-menu-draft.use-case';
import { PublishStorefrontSiteMenu } from '../src/modules/storefront/application/use-cases/publish-site-menu.use-case';
import { ViewPublicStorefrontSiteMenus } from '../src/modules/storefront/application/use-cases/view-public-site-menus.use-case';
import { RestoreStorefrontSiteMenuVersion } from '../src/modules/storefront/application/use-cases/restore-site-menu-version.use-case';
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

// The routes of the left menu and the Browse menu over HTTP (CMS › Menus, PR 2.1): the real guards and controller with
// stub use cases. This proves the admin session, CSRF, the closed bodies, the status of each
// refusal and the headers. The use cases have their own spec (site-menu-flow.spec.ts).

const START = Temporal.Instant.from('2026-12-23T10:00:00Z');
const LIFETIME = { idleTimeoutSeconds: 3600, absoluteLifetimeSeconds: 7200 };
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const ADMIN = id<'Account'>(0xa001);
const fakes = new IdentityFakes();
const tokens = new RandomSessionTokens();

describe.each(TEST_MARKETS)('site menu routes over HTTP in market %s', (code) => {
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
          .overrideProvider(ListStorefrontSiteMenus)
          .useValue(stub('list'))
          .overrideProvider(ViewStorefrontSiteMenu)
          .useValue(stub('view'))
          .overrideProvider(ListStorefrontSiteMenuLinkPages)
          .useValue(stub('pages'))
          .overrideProvider(SaveStorefrontSiteMenuDraft)
          .useValue(stub('save'))
          .overrideProvider(PublishStorefrontSiteMenu)
          .useValue(stub('publish'))
          .overrideProvider(RestoreStorefrontSiteMenuVersion)
          .useValue(stub('restore'))
          .overrideProvider(ViewPublicStorefrontSiteMenus)
          .useValue(stub('public')),
    }));
    await app
      .get(SeedRoles)
      .execute(testCallContext(marketOf(), 'system', 'site-menus-seed-0001'), {});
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

  const BASE = '/storefront/admin/site-menus';
  const body = { menu: 'left', version: 3 };
  const draft = { expectedVersion: 3, document: { items: [], showMoreAfter: null } };
  const WRITES = [
    ['put', 'left/draft', draft, 'save'],
    ['post', 'browse/publish', { expectedVersion: 3 }, 'publish'],
    ['post', 'left/restore', { expectedVersion: 3, version: 1 }, 'restore'],
  ] as const;

  beforeEach(() => {
    fakes.reset();
    clock = new FixedClock(START);
    calls = [];
    next = ok(body);
  });
  afterEach(async () => {
    await app?.close();
  });

  it('serves every route to an admin, never cached', async () => {
    await boot();
    const session = adminSession();
    for (const path of [BASE, `${BASE}/browse`, `${BASE}/link-pages?q=eid`]) {
      const read = await call('get', path, session);
      expect(read.status).toBe(200);
      expect(read.headers['cache-control']).toBe('no-store');
      expect(read.body).toEqual(body);
    }
    for (const [method, path, payload] of WRITES) {
      const written = await call(method, `${BASE}/${path}`, session, payload);
      expect([path, written.status]).toEqual([path, 200]);
      expect(written.headers['cache-control']).toBe('no-store');
    }
    expect(calls).toEqual([
      { name: 'list', input: undefined },
      { name: 'view', input: { menu: 'browse' } },
      { name: 'pages', input: { q: 'eid' } },
      ...WRITES.map(([, path, payload, name]) => ({
        name,
        input: { menu: path.split('/')[0], body: payload },
      })),
    ]);
  });

  it('refuses a write without CSRF and a stray field, before the use case', async () => {
    await boot();
    const session = adminSession();
    for (const [method, path, payload] of WRITES) {
      const url = `${BASE}/${path}`;
      expect((await call(method, url, { cookie: session.cookie }, payload)).status).toBe(403);
      const stray = await call(method, url, session, { ...payload, extra: 1 });
      expect(stray.status).toBe(400);
      expect(stray.body).toMatchObject({
        details: { fields: [{ path: 'extra', code: 'unknown-field' }] },
      });
    }
    expect(calls).toEqual([]);
  });

  it('maps the refusals to their status and details, never cached', async () => {
    await boot();
    const session = adminSession();
    const fields = [{ path: 'document.items', code: 'count' }];
    for (const [error, status] of [
      [{ code: 'access.unauthenticated' }, 401],
      [{ code: 'access.denied' }, 403],
      [{ code: 'validation.failed', fields }, 400],
      [{ code: 'storefront.site-menu-not-found' }, 404],
      [{ code: 'storefront.version-not-found' }, 404],
      [{ code: 'storefront.conflict' }, 409],
      [{ code: 'storefront.site-menu-not-open' }, 409],
      [{ code: 'storefront.nothing-to-publish' }, 409],
      [{ code: 'access.unavailable' }, 503],
    ] as const) {
      next = err(error);
      const refused = await call('put', `${BASE}/left/draft`, session, draft);
      expect([error.code, refused.status]).toEqual([error.code, status]);
      expect(refused.headers['cache-control']).toBe('no-store');
      if ('fields' in error) expect(refused.body).toMatchObject({ details: { fields } });
    }
  });

  it('answers the public read of both menus with no session and no cache (PR 2.2)', async () => {
    await boot();
    const answer = {
      language: 'fa',
      left: { version: 1, links: [], showMoreAfter: null },
      browse: { version: 0, shortcuts: [], categories: { automatic: true, items: [] } },
    };
    next = ok(answer);
    const read = (query: string) =>
      http().get(`/storefront/menus${query}`).set({ 'x-market-id': code });
    const res = await read('?language=fa');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body).toEqual(answer);
    expect(calls.at(-1)).toEqual({ name: 'public', input: { language: 'fa' } });
    next = err({ code: 'access.unavailable' });
    const down = await read('');
    expect(down.status).toBe(503);
    expect(down.headers['cache-control']).toBe('no-store');
  });
});
