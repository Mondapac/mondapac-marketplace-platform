import type { NestExpressApplication } from '@nestjs/platform-express';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import { ArchiveStorefrontMegaMenu } from '../src/modules/storefront/application/use-cases/archive-mega-menu.use-case';
import { CreateStorefrontMegaMenu } from '../src/modules/storefront/application/use-cases/create-mega-menu.use-case';
import { ListStorefrontLinkPages } from '../src/modules/storefront/application/use-cases/list-link-pages.use-case';
import { ListStorefrontMegaMenuPages } from '../src/modules/storefront/application/use-cases/list-mega-menu-pages.use-case';
import { ListStorefrontMegaMenus } from '../src/modules/storefront/application/use-cases/list-mega-menus.use-case';
import { PublishStorefrontMegaMenu } from '../src/modules/storefront/application/use-cases/publish-mega-menu.use-case';
import { RenameStorefrontMegaMenu } from '../src/modules/storefront/application/use-cases/rename-mega-menu.use-case';
import { RestoreStorefrontMegaMenuVersion } from '../src/modules/storefront/application/use-cases/restore-mega-menu-version.use-case';
import { SaveStorefrontMegaMenuDraft } from '../src/modules/storefront/application/use-cases/save-mega-menu-draft.use-case';
import { SaveStorefrontMegaMenuPages } from '../src/modules/storefront/application/use-cases/save-mega-menu-pages.use-case';
import { SaveStorefrontMegaMenuSettings } from '../src/modules/storefront/application/use-cases/save-mega-menu-settings.use-case';
import { ViewStorefrontMegaMenuSettings } from '../src/modules/storefront/application/use-cases/view-mega-menu-settings.use-case';
import { ViewPublicStorefrontMegaMenu } from '../src/modules/storefront/application/use-cases/view-public-mega-menu.use-case';
import { ViewStorefrontMegaMenu } from '../src/modules/storefront/application/use-cases/view-mega-menu.use-case';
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

// The mega menu routes over HTTP (CMS › Mega menus, phase 1): the real guards and controller with
// stub use cases. This proves the admin session, CSRF, the closed bodies, the status of each
// refusal and the headers. The use cases have their own spec (mega-menu-flow.spec.ts).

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

describe.each(TEST_MARKETS)('mega menu routes over HTTP in market %s', (code) => {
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
          .overrideProvider(ArchiveStorefrontMegaMenu)
          .useValue(stub('archive'))
          .overrideProvider(CreateStorefrontMegaMenu)
          .useValue(stub('create'))
          .overrideProvider(ViewPublicStorefrontMegaMenu)
          .useValue(stub('public'))
          .overrideProvider(ListStorefrontLinkPages)
          .useValue(stub('pages'))
          .overrideProvider(ListStorefrontMegaMenus)
          .useValue(stub('list'))
          .overrideProvider(PublishStorefrontMegaMenu)
          .useValue(stub('publish'))
          .overrideProvider(RenameStorefrontMegaMenu)
          .useValue(stub('rename'))
          .overrideProvider(RestoreStorefrontMegaMenuVersion)
          .useValue(stub('restore'))
          .overrideProvider(SaveStorefrontMegaMenuDraft)
          .useValue(stub('save'))
          .overrideProvider(ViewStorefrontMegaMenuSettings)
          .useValue(stub('settings'))
          .overrideProvider(SaveStorefrontMegaMenuSettings)
          .useValue(stub('save-settings'))
          .overrideProvider(ListStorefrontMegaMenuPages)
          .useValue(stub('menu-pages'))
          .overrideProvider(SaveStorefrontMegaMenuPages)
          .useValue(stub('save-pages'))
          .overrideProvider(ViewStorefrontMegaMenu)
          .useValue(stub('view')),
    }));
    await app.get(SeedRoles).execute(testCallContext(marketOf(), 'system', 'menus-seed-0001'), {});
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

  const BASE = '/storefront/admin/mega-menus';
  const SETTINGS = '/storefront/admin/mega-menu-settings';
  const MENU = '01990000-0000-7000-8000-0000000000e1';
  const body = { id: MENU, version: 3 };
  const draft = { expectedVersion: 3, document: { items: [] } };
  const WRITES = [
    ['post', BASE, { name: 'Main', start: { kind: 'empty' } }, 'create', 201],
    ['put', `${BASE}/${MENU}/draft`, draft, 'save', 200],
    ['put', `${BASE}/${MENU}/name`, { name: 'Main' }, 'rename', 200],
    ['post', `${BASE}/${MENU}/publish`, { expectedVersion: 3 }, 'publish', 200],
    ['post', `${BASE}/${MENU}/restore`, { expectedVersion: 3, version: 1 }, 'restore', 200],
    ['post', `${BASE}/${MENU}/archive`, { expectedVersion: 3 }, 'archive', 204],
    ['post', `${BASE}/${MENU}/archive`, { expectedVersion: 3, settingsVersion: 2 }, 'archive', 204],
    [
      'put',
      SETTINGS,
      { expectedVersion: 3, enabled: true, defaultMenuId: MENU },
      'save-settings',
      200,
    ],
    [
      'put',
      `${SETTINGS}/pages`,
      { expectedVersion: 3, changes: [{ target: 'site-page:cart', choice: null }] },
      'save-pages',
      200,
    ],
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
    for (const path of [
      BASE,
      `${BASE}/${MENU}`,
      '/storefront/admin/link-pages?q=eid',
      SETTINGS,
      `${SETTINGS}/pages?menuId=none`,
    ]) {
      const read = await call('get', path, session);
      expect(read.status).toBe(200);
      expect(read.headers['cache-control']).toBe('no-store');
      expect(read.body).toEqual(body);
    }
    for (const [method, path, payload, , status] of WRITES) {
      const written = await call(method, path, session, payload);
      expect([path, written.status]).toEqual([path, status]);
      expect(written.headers['cache-control']).toBe('no-store');
    }
    expect(calls).toEqual([
      { name: 'list', input: undefined },
      { name: 'view', input: { id: MENU } },
      { name: 'pages', input: { q: 'eid' } },
      { name: 'settings', input: undefined },
      { name: 'menu-pages', input: { menuId: 'none' } },
      ...WRITES.map(([, , payload, name]) => ({
        name,
        input: ['create', 'save-settings', 'save-pages'].includes(name)
          ? payload
          : { id: MENU, body: payload },
      })),
    ]);
  });

  it('refuses a write without CSRF and a stray field, before the use case', async () => {
    await boot();
    const session = adminSession();
    for (const [method, path, payload] of WRITES) {
      expect((await call(method, path, { cookie: session.cookie }, payload)).status).toBe(403);
      const stray = await call(method, path, session, { ...payload, extra: 1 });
      expect(stray.status).toBe(400);
      expect(stray.body).toMatchObject({
        details: { fields: [{ path: 'extra', code: 'unknown-field' }] },
      });
    }
    expect(calls).toEqual([]);
  });

  it('maps the refusals to their status and details', async () => {
    await boot();
    const session = adminSession();
    const fields = [{ path: 'items', code: 'incomplete' }];
    for (const [error, status] of [
      [{ code: 'access.unauthenticated' }, 401],
      [{ code: 'access.denied' }, 403],
      [{ code: 'validation.failed', fields }, 400],
      [{ code: 'storefront.mega-menu-not-found' }, 404],
      [{ code: 'storefront.version-not-found' }, 404],
      [{ code: 'storefront.conflict' }, 409],
      [{ code: 'storefront.mega-menus-full' }, 409],
      [{ code: 'storefront.mega-menu-version-limit' }, 409],
      [{ code: 'storefront.nothing-to-publish' }, 409],
      [{ code: 'storefront.mega-menu-is-default' }, 409],
      [{ code: 'storefront.mega-menu-in-use' }, 409],
      [{ code: 'storefront.mega-menu-pages-full' }, 409],
      [{ code: 'storefront.mega-menu-incomplete', fields }, 409],
      [{ code: 'access.unavailable' }, 503],
    ] as const) {
      next = err(error);
      const refused = await call('post', `${BASE}/${MENU}/publish`, session, {
        expectedVersion: 3,
      });
      expect([error.code, refused.status]).toEqual([error.code, status]);
      if ('fields' in error) expect(refused.body).toMatchObject({ details: { fields } });
    }
  });

  it('answers the public read with no session and no cache', async () => {
    await boot();
    const answer = { menu: null, variesByPage: true };
    next = ok(answer);
    const read = (query: string) =>
      http().get(`/storefront/mega-menu${query}`).set({ 'x-market-id': code });
    const res = await read('?path=%2Fc%2Fmeat&language=fa');
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body).toEqual(answer);
    expect(calls).toEqual([{ name: 'public', input: { path: '/c/meat', language: 'fa' } }]);
    const fields = [{ path: 'path', code: 'required' }];
    next = err({ code: 'validation.failed', fields });
    const refused = await read('');
    expect(refused.status).toBe(400);
    expect(refused.body).toMatchObject({ details: { fields } });
    next = err({ code: 'access.unavailable' });
    expect((await read('?path=%2F')).status).toBe(503);
  });
});
