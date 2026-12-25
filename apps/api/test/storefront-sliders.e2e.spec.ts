import type { NestExpressApplication } from '@nestjs/platform-express';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import { ArchiveStorefrontSlider } from '../src/modules/storefront/application/use-cases/archive-slider.use-case';
import { CreateStorefrontSlider } from '../src/modules/storefront/application/use-cases/create-slider.use-case';
import { ListStorefrontSlideChoices } from '../src/modules/storefront/application/use-cases/list-slide-choices.use-case';
import { ListStorefrontSliders } from '../src/modules/storefront/application/use-cases/list-sliders.use-case';
import { PauseStorefrontSlider } from '../src/modules/storefront/application/use-cases/pause-slider.use-case';
import { PublishStorefrontSlider } from '../src/modules/storefront/application/use-cases/publish-slider.use-case';
import { RenameStorefrontSlider } from '../src/modules/storefront/application/use-cases/rename-slider.use-case';
import { RestoreStorefrontSliderVersion } from '../src/modules/storefront/application/use-cases/restore-slider-version.use-case';
import { ResumeStorefrontSlider } from '../src/modules/storefront/application/use-cases/resume-slider.use-case';
import { SaveStorefrontSliderDraft } from '../src/modules/storefront/application/use-cases/save-slider-draft.use-case';
import { SubmitStorefrontSlider } from '../src/modules/storefront/application/use-cases/submit-slider.use-case';
import { TurnStorefrontSlideOff } from '../src/modules/storefront/application/use-cases/turn-slide-off.use-case';
import { TurnStorefrontSlideOn } from '../src/modules/storefront/application/use-cases/turn-slide-on.use-case';
import { ViewStorefrontSlider } from '../src/modules/storefront/application/use-cases/view-slider.use-case';
import { ListStorefrontSliderPage } from '../src/modules/storefront/application/use-cases/list-slider-page.use-case';
import { CountStorefrontSliders } from '../src/modules/storefront/application/use-cases/count-sliders.use-case';
import { ViewStorefrontSliderSchedule } from '../src/modules/storefront/application/use-cases/view-slider-schedule.use-case';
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

// The slider routes over HTTP (CMS › Sliders, phase 1): the real guards and controller with
// stub use cases. This proves the admin session, CSRF, the closed bodies, the status of each
// refusal and the headers. The use cases have their own spec (slider-flow.spec.ts).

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

describe.each(TEST_MARKETS)('slider routes over HTTP in market %s', (code) => {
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
          .overrideProvider(ArchiveStorefrontSlider)
          .useValue(stub('archive'))
          .overrideProvider(CreateStorefrontSlider)
          .useValue(stub('create'))
          .overrideProvider(ListStorefrontSliders)
          .useValue(stub('list'))
          .overrideProvider(PauseStorefrontSlider)
          .useValue(stub('pause'))
          .overrideProvider(PublishStorefrontSlider)
          .useValue(stub('publish'))
          .overrideProvider(RenameStorefrontSlider)
          .useValue(stub('rename'))
          .overrideProvider(RestoreStorefrontSliderVersion)
          .useValue(stub('restore'))
          .overrideProvider(ResumeStorefrontSlider)
          .useValue(stub('resume'))
          .overrideProvider(SaveStorefrontSliderDraft)
          .useValue(stub('save'))
          .overrideProvider(SubmitStorefrontSlider)
          .useValue(stub('submit'))
          .overrideProvider(TurnStorefrontSlideOff)
          .useValue(stub('turn-off'))
          .overrideProvider(TurnStorefrontSlideOn)
          .useValue(stub('turn-on'))
          .overrideProvider(ViewStorefrontSlider)
          .useValue(stub('view'))
          .overrideProvider(ListStorefrontSlideChoices)
          .useValue(stub('choices'))
          .overrideProvider(ListStorefrontSliderPage)
          .useValue(stub('page'))
          .overrideProvider(CountStorefrontSliders)
          .useValue(stub('counts'))
          .overrideProvider(ViewStorefrontSliderSchedule)
          .useValue(stub('schedule')),
    }));
    await app
      .get(SeedRoles)
      .execute(testCallContext(marketOf(), 'system', 'sliders-seed-0001'), {});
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

  const BASE = '/storefront/admin/sliders';
  const SLIDER = '01990000-0000-7000-8000-0000000000e1';
  const SLIDE = '01990000-0000-7000-8000-0000000000e2';
  const body = { id: SLIDER, version: 3 };
  const draft = { expectedVersion: 3, document: { slides: [] } };
  const WRITES = [
    ['post', BASE, { name: 'Hero', start: { kind: 'empty' } }, 'create', 201],
    ['put', `${BASE}/${SLIDER}/draft`, draft, 'save', 200],
    ['put', `${BASE}/${SLIDER}/name`, { name: 'Hero' }, 'rename', 200],
    ['post', `${BASE}/${SLIDER}/submit`, { expectedVersion: 3 }, 'submit', 200],
    ['post', `${BASE}/${SLIDER}/publish`, { expectedVersion: 3 }, 'publish', 200],
    ['post', `${BASE}/${SLIDER}/restore`, { expectedVersion: 3, version: 1 }, 'restore', 200],
    ['post', `${BASE}/${SLIDER}/archive`, { expectedVersion: 3 }, 'archive', 204],
  ] as const;
  /** The switches that act at once carry no body. */
  const SWITCHES = [
    [`${BASE}/${SLIDER}/pause`, 'pause', { id: SLIDER }],
    [`${BASE}/${SLIDER}/resume`, 'resume', { id: SLIDER }],
    [`${BASE}/${SLIDER}/slides/${SLIDE}/turn-off`, 'turn-off', { id: SLIDER, slideId: SLIDE }],
    [`${BASE}/${SLIDER}/slides/${SLIDE}/turn-on`, 'turn-on', { id: SLIDER, slideId: SLIDE }],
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
    for (const path of [BASE, `${BASE}/${SLIDER}`]) {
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
    for (const [path] of SWITCHES) {
      const switched = await call('post', path, session);
      expect([path, switched.status]).toEqual([path, 200]);
      expect(switched.headers['cache-control']).toBe('no-store');
    }
    expect(calls).toEqual([
      { name: 'list', input: undefined },
      { name: 'view', input: { id: SLIDER } },
      ...WRITES.map(([, , payload, name]) => ({
        name,
        input: name === 'create' ? payload : { id: SLIDER, body: payload },
      })),
      ...SWITCHES.map(([, name, input]) => ({ name, input })),
    ]);
  });

  it('serves the super list, its counts and the Schedule with the query as given (PR 3.1)', async () => {
    await boot();
    const session = adminSession();
    const listed = await call('get', `${BASE}/list?view=live&q=eid&page=2`, session);
    expect([listed.status, listed.headers['cache-control']]).toEqual([200, 'no-store']);
    const counted = await call('get', `${BASE}/counts?kind=hero`, session);
    expect(counted.body).toEqual({ counts: body });
    const schedule = await call('get', `${BASE}/schedule`, session);
    expect(schedule.status).toBe(200);
    const choices = await call('get', `${BASE}/slide-choices`, session);
    expect([choices.body, choices.headers['cache-control']]).toEqual([{ items: body }, 'no-store']);
    expect(calls).toEqual([
      { name: 'page', input: { query: { view: 'live', q: 'eid', page: '2' } } },
      { name: 'counts', input: { query: { kind: 'hero' } } },
      { name: 'schedule', input: undefined },
      { name: 'choices', input: undefined },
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
    for (const [path] of SWITCHES) {
      expect((await call('post', path, { cookie: session.cookie })).status).toBe(403);
    }
    expect(calls).toEqual([]);
  });

  it('maps the refusals to their status and details', async () => {
    await boot();
    const session = adminSession();
    const fields = [{ path: 'slides', code: 'incomplete' }];
    for (const [error, status] of [
      [{ code: 'access.unauthenticated' }, 401],
      [{ code: 'access.denied' }, 403],
      [{ code: 'validation.failed', fields }, 400],
      [{ code: 'storefront.slider-not-found' }, 404],
      [{ code: 'storefront.slider-slide-not-found' }, 404],
      [{ code: 'storefront.version-not-found' }, 404],
      [{ code: 'storefront.conflict' }, 409],
      [{ code: 'storefront.sliders-full' }, 409],
      [{ code: 'storefront.slider-version-limit' }, 409],
      [{ code: 'storefront.slider-not-published' }, 409],
      [{ code: 'storefront.slider-live' }, 409],
      [{ code: 'storefront.slider-slide-link' }, 409],
      [{ code: 'storefront.slider-too-many-live' }, 409],
      [{ code: 'storefront.nothing-to-publish' }, 409],
      [{ code: 'storefront.slider-incomplete', fields }, 409],
      [{ code: 'access.unavailable' }, 503],
    ] as const) {
      next = err(error);
      const refused = await call('post', `${BASE}/${SLIDER}/publish`, session, {
        expectedVersion: 3,
      });
      expect([error.code, refused.status]).toEqual([error.code, status]);
      if ('fields' in error) expect(refused.body).toMatchObject({ details: { fields } });
    }
  });
});
