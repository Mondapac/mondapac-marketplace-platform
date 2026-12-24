import type { NestExpressApplication } from '@nestjs/platform-express';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import { AddStorefrontModule } from '../src/modules/storefront/application/use-cases/add-module.use-case';
import { CreateStorefrontPage } from '../src/modules/storefront/application/use-cases/create-page.use-case';
import { PublishStorefrontPage } from '../src/modules/storefront/application/use-cases/publish-page.use-case';
import { PublishStorefrontPageWithShowcases } from '../src/modules/storefront/application/use-cases/publish-page-with-showcases.use-case';
import { DeleteStorefrontPage } from '../src/modules/storefront/application/use-cases/delete-page.use-case';
import { CancelStorefrontPageSchedule } from '../src/modules/storefront/application/use-cases/cancel-page-schedule.use-case';
import { ScheduleStorefrontPage } from '../src/modules/storefront/application/use-cases/schedule-page.use-case';
import { ScheduleStorefrontPageWithShowcases } from '../src/modules/storefront/application/use-cases/schedule-page-with-showcases.use-case';
import { ReorderStorefrontModules } from '../src/modules/storefront/application/use-cases/reorder-modules.use-case';
import { SetStorefrontPageLayout } from '../src/modules/storefront/application/use-cases/set-page-layout.use-case';
import { NameStorefrontPageVersion } from '../src/modules/storefront/application/use-cases/name-page-version.use-case';
import { DiscardStorefrontPageDraft } from '../src/modules/storefront/application/use-cases/discard-page-draft.use-case';
import { RestoreStorefrontPageVersion } from '../src/modules/storefront/application/use-cases/restore-page-version.use-case';
import { ViewPublishedLandingPage } from '../src/modules/storefront/application/use-cases/view-published-landing-page.use-case';
import { ViewPublishedStorefrontPage } from '../src/modules/storefront/application/use-cases/view-published-page.use-case';
import { ViewPublishedStorefrontSlides } from '../src/modules/storefront/application/use-cases/view-published-slides.use-case';
import { ArchiveStorefrontSlide } from '../src/modules/storefront/application/use-cases/archive-slide.use-case';
import { ApproveStorefrontSlide } from '../src/modules/storefront/application/use-cases/approve-slide.use-case';
import { PauseStorefrontSlide } from '../src/modules/storefront/application/use-cases/pause-slide.use-case';
import { ReorderStorefrontSlides } from '../src/modules/storefront/application/use-cases/reorder-slides.use-case';
import { ViewStorefrontSlideOrder } from '../src/modules/storefront/application/use-cases/view-slide-order.use-case';
import { ResumeStorefrontSlide } from '../src/modules/storefront/application/use-cases/resume-slide.use-case';
import { SubmitStorefrontSlide } from '../src/modules/storefront/application/use-cases/submit-slide.use-case';
import { CreateStorefrontSlide } from '../src/modules/storefront/application/use-cases/create-slide.use-case';
import { ListStorefrontPlanPrograms } from '../src/modules/storefront/application/use-cases/list-plan-programs.use-case';
import { ListStorefrontSlides } from '../src/modules/storefront/application/use-cases/list-slides.use-case';
import { PrepareStorefrontSlideCopy } from '../src/modules/storefront/application/use-cases/prepare-slide-copy.use-case';
import { UpdateStorefrontSlideDraft } from '../src/modules/storefront/application/use-cases/update-slide-draft.use-case';
import { ArchiveStorefrontShowcase } from '../src/modules/storefront/application/use-cases/archive-showcase.use-case';
import { ChangeStorefrontShowcaseWindow } from '../src/modules/storefront/application/use-cases/change-showcase-window.use-case';
import { CountStorefrontShowcases } from '../src/modules/storefront/application/use-cases/count-showcases.use-case';
import { CreateStorefrontShowcase } from '../src/modules/storefront/application/use-cases/create-showcase.use-case';
import { DuplicateStorefrontShowcase } from '../src/modules/storefront/application/use-cases/duplicate-showcase.use-case';
import { ListStorefrontShowcases } from '../src/modules/storefront/application/use-cases/list-showcases.use-case';
import { PauseStorefrontShowcase } from '../src/modules/storefront/application/use-cases/pause-showcase.use-case';
import { PublishStorefrontShowcase } from '../src/modules/storefront/application/use-cases/publish-showcase.use-case';
import { ResumeStorefrontShowcase } from '../src/modules/storefront/application/use-cases/resume-showcase.use-case';
import { UpdateStorefrontShowcaseDraft } from '../src/modules/storefront/application/use-cases/update-showcase-draft.use-case';
import { ViewStorefrontShowcase } from '../src/modules/storefront/application/use-cases/view-showcase.use-case';
import { defaultConfig } from '../src/modules/storefront/domain/showcases';
import { STOREFRONT_STATUS } from '../src/modules/storefront/presentation/http-answers';
import { SeedRoles } from '../src/modules/identity/application/use-cases/seed-roles.use-case';
import type { AccountState } from '../src/modules/identity/domain/account';
import { openSession } from '../src/modules/identity/domain/session';
import { RandomSessionTokens } from '../src/modules/identity/infrastructure/sessions/random-session-tokens';
import { csrfTokenFor } from '../src/platform/call-context/csrf';
import { CLOCK } from '../src/platform/clock/clock.module';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { current, SharedTestApps } from './support/shared-test-app';
import { panelHeaders, TEST_MARKETS } from './support/test-config';

// The storefront routes over HTTP: the real guards and controllers; the use cases are stubs, so
// this proves the admin session, the panel population, CSRF, the closed bodies, the status of
// each refusal, the answer shapes, `no-store`, and that the buyer reads need no session. The use
// cases have their own spec.

const START = Temporal.Instant.from('2026-10-17T10:00:00Z');
const LIFETIME = { idleTimeoutSeconds: 3600, absoluteLifetimeSeconds: 7200 };
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const ADMIN = id<'Account'>(0xa001);
const PAGE_ID = id<'StorefrontPage'>(0xd001);
const fakes = new IdentityFakes();
const tokens = new RandomSessionTokens();

it('maps every refusal code of the storefront routes to its exact status', () => {
  expect(STOREFRONT_STATUS).toEqual({
    'validation.failed': 400,
    'storefront.page-not-found': 404,
    // Page editor PR 3.1: saved page layouts.
    'storefront.page-layout-not-found': 404,
    'storefront.page-layouts-full': 409,
    'storefront.version-not-found': 404,
    'storefront.preview-not-available': 409,
    'storefront.preview-unavailable': 503,
    'storefront.preview-invalid': 404,
    'storefront.slot-not-found': 404,
    'storefront.placement-not-found': 404,
    'storefront.page-locked': 409,
    'storefront.page-archived': 409,
    'storefront.page-published': 409,
    // Page editor PR 4.1: scheduled publish.
    'storefront.page-scheduled': 409,
    'storefront.page-already-scheduled': 409,
    'storefront.page-legal-not-scheduled': 409,
    'storefront.schedule-not-found': 404,
    'storefront.slot-full': 409,
    'storefront.page-showcases-full': 409,
    'storefront.page-sliders-full': 409,
    'storefront.page-modules-full': 409,
    'storefront.page-sections-full': 409,
    'storefront.layout-changed': 409,
    'storefront.module-changed': 409,
    'storefront.page-has-layout': 409,
    'storefront.layout-not-offered': 409,
    'storefront.slug-taken': 409,
    'storefront.nothing-to-publish': 409,
    'storefront.nothing-to-discard': 409,
    'storefront.draft-changed': 409,
    'storefront.page-own-draft': 409,
    'storefront.page-showcase-refused': 409,
    'storefront.conflict': 409,
    'storefront.site-menu-not-found': 404,
    'storefront.site-menu-not-open': 409,
    'storefront.mega-menu-not-found': 404,
    'storefront.mega-menus-full': 409,
    'storefront.mega-menu-version-limit': 409,
    'storefront.mega-menu-incomplete': 409,
    'storefront.mega-menu-is-default': 409,
    'storefront.mega-menu-in-use': 409,
    'storefront.mega-menu-pages-full': 409,
    'storefront.slider-not-found': 404,
    'storefront.slider-slide-not-found': 404,
    'storefront.sliders-full': 409,
    'storefront.slider-version-limit': 409,
    'storefront.slider-not-published': 409,
    'storefront.slider-live': 409,
    'storefront.slider-in-use': 409,
    'storefront.slider-slide-link': 409,
    'storefront.slider-too-many-live': 409,
    'storefront.slider-slide-offer': 409,
    'storefront.slider-incomplete': 409,
    'storefront.seo-version-not-found': 404,
    'second-factor.required': 403,
    'second-factor.enrolment-required': 403,
    'storefront.slide-not-found': 404,
    'storefront.slide-version-not-found': 404,
    'storefront.slide-archived': 409,
    'storefront.slide-version-limit': 409,
    'storefront.slide-no-draft': 409,
    'storefront.slide-draft-changed': 409,
    'storefront.slide-not-submitted': 409,
    'storefront.slide-ended': 409,
    'storefront.slide-not-live': 409,
    'storefront.slide-not-paused': 409,
    'storefront.slide-position-full': 409,
    'storefront.slide-link-invalid': 409,
    'storefront.popup-not-found': 404,
    'storefront.popup-archived': 409,
    'storefront.popup-version-limit': 409,
    'storefront.popup-version-not-found': 404,
    'storefront.popup-version-unreadable': 409,
    'storefront.popup-no-draft': 409,
    'storefront.popup-draft-changed': 409,
    'storefront.popup-not-submitted': 409,
    'storefront.popup-own-draft': 409,
    'storefront.popup-ended': 409,
    'storefront.popup-not-live': 409,
    'storefront.popup-not-paused': 409,
    'storefront.popup-target-invalid': 409,
    'storefront.popup-target-not-served': 409,
    'storefront.showcase-not-found': 404,
    'storefront.showcase-archived': 409,
    'storefront.showcase-version-limit': 409,
    'storefront.showcase-no-draft': 409,
    'storefront.showcase-draft-changed': 409,
    'storefront.showcase-checks-failed': 409,
    'storefront.showcase-ended': 409,
    'storefront.showcase-not-live': 409,
    'storefront.showcase-not-paused': 409,
    'storefront.showcase-window-published': 409,
    'storefront.showcase-in-use': 409,
    'storefront.slide-order-mismatch': 409,
    'storefront.slide-image-not-found': 404,
    'storefront.site-logo-image-not-found': 404,
    'storefront.seo-image-not-found': 404,
    'file.not-square': 422,
    'file.too-large': 413,
    'file.unsupported-type': 415,
    'file.too-many-pixels': 422,
    'file.too-small': 422,
    'file.bad-shape': 422,
    'file.unreadable': 422,
  });
});

describe.each(TEST_MARKETS)('storefront routes over HTTP in market %s', (code) => {
  let app: NestExpressApplication | undefined;
  const apps = new SharedTestApps();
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
    ({ app } = await apps.get('stubbed', {
      panelOrigins: true,
      override: (builder) =>
        fakes
          .override(builder)
          .overrideProvider(CLOCK)
          .useValue(current(() => clock))
          .overrideProvider(CreateStorefrontPage)
          .useValue(stub('create'))
          .overrideProvider(ListStorefrontPlanPrograms)
          .useValue(stub('plan-programs'))
          .overrideProvider(CreateStorefrontSlide)
          .useValue(stub('create-slide'))
          .overrideProvider(UpdateStorefrontSlideDraft)
          .useValue(stub('update-slide'))
          .overrideProvider(ArchiveStorefrontSlide)
          .useValue(stub('archive-slide'))
          .overrideProvider(ListStorefrontSlides)
          .useValue(stub('list-slides'))
          .overrideProvider(PrepareStorefrontSlideCopy)
          .useValue(stub('copy-slide'))
          .overrideProvider(SubmitStorefrontSlide)
          .useValue(stub('submit-slide'))
          .overrideProvider(ApproveStorefrontSlide)
          .useValue(stub('approve-slide'))
          .overrideProvider(PauseStorefrontSlide)
          .useValue(stub('pause-slide'))
          .overrideProvider(ResumeStorefrontSlide)
          .useValue(stub('resume-slide'))
          .overrideProvider(ReorderStorefrontSlides)
          .useValue(stub('reorder-slides'))
          .overrideProvider(ViewStorefrontSlideOrder)
          .useValue(stub('view-slide-order'))
          .overrideProvider(AddStorefrontModule)
          .useValue(stub('add'))
          .overrideProvider(ReorderStorefrontModules)
          .useValue(stub('reorder'))
          .overrideProvider(SetStorefrontPageLayout)
          .useValue(stub('layout'))
          .overrideProvider(NameStorefrontPageVersion)
          .useValue(stub('name-version'))
          .overrideProvider(DiscardStorefrontPageDraft)
          .useValue(stub('discard'))
          .overrideProvider(RestoreStorefrontPageVersion)
          .useValue(stub('restore'))
          .overrideProvider(PublishStorefrontPage)
          .useValue(stub('publish'))
          .overrideProvider(PublishStorefrontPageWithShowcases)
          .useValue(stub('publish-with-showcases'))
          .overrideProvider(ScheduleStorefrontPage)
          .useValue(stub('schedule'))
          .overrideProvider(ScheduleStorefrontPageWithShowcases)
          .useValue(stub('schedule-with-showcases'))
          .overrideProvider(DeleteStorefrontPage)
          .useValue(stub('delete'))
          .overrideProvider(CancelStorefrontPageSchedule)
          .useValue(stub('cancel-schedule'))
          .overrideProvider(ViewPublishedStorefrontPage)
          .useValue(stub('published-page'))
          .overrideProvider(ViewPublishedStorefrontSlides)
          .useValue(stub('published-slides'))
          .overrideProvider(ViewPublishedLandingPage)
          .useValue(stub('landing'))
          .overrideProvider(ListStorefrontShowcases)
          .useValue(stub('list-showcases'))
          .overrideProvider(CountStorefrontShowcases)
          .useValue(stub('count-showcases'))
          .overrideProvider(CreateStorefrontShowcase)
          .useValue(stub('create-showcase'))
          .overrideProvider(ViewStorefrontShowcase)
          .useValue(stub('view-showcase'))
          .overrideProvider(UpdateStorefrontShowcaseDraft)
          .useValue(stub('update-showcase'))
          .overrideProvider(DuplicateStorefrontShowcase)
          .useValue(stub('duplicate-showcase'))
          .overrideProvider(PublishStorefrontShowcase)
          .useValue(stub('publish-showcase'))
          .overrideProvider(PauseStorefrontShowcase)
          .useValue(stub('pause-showcase'))
          .overrideProvider(ResumeStorefrontShowcase)
          .useValue(stub('resume-showcase'))
          .overrideProvider(ChangeStorefrontShowcaseWindow)
          .useValue(stub('window-showcase'))
          .overrideProvider(ArchiveStorefrontShowcase)
          .useValue(stub('archive-showcase')),
    }));
    await app.get(SeedRoles).execute(testCallContext(marketOf(), 'system', 'sf-seed-0001'), {});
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
    method: 'get' | 'post' | 'put' | 'delete',
    path: string,
    headers: Record<string, string>,
    payload?: unknown,
  ) => {
    const req = http()
      [method](path)
      .set({ 'x-market-id': code, ...panelHeaders(code, 'admin'), ...headers });
    return payload === undefined ? req : req.send(payload as object);
  };
  const detail = {
    id: PAGE_ID,
    kind: 'dynamic',
    systemKey: null,
    slug: 'eid',
    path: '/l/eid',
    templateKey: 'campaign-landing',
    title: 'Eid',
    editLevel: 'full',
    status: 'draft',
    hasDraft: true,
    publishedVersionNo: null,
    publishedAt: null,
    updatedAt: START,
    seo: {},
    linked: null,
    startsAt: null,
    endsAt: null,
    archivedRedirect: null,
    slots: [],
    draft: {
      versionNo: 1,
      placements: { main: [] },
      layout: { main: [] },
      layoutStored: false,
      layoutRevision: 1,
      settings: null,
      updatedAt: START,
    },
    published: null,
    layoutRules: {
      maxColumns: 4,
      widths: ['full', 'content', 'narrow'],
      maxSections: 20,
      maxSectionsBySlot: {},
      maxModulesPerColumn: 3,
      maxModules: 40,
    },
    blockedFields: [],
    priceFields: [{ slot: 'main', placementId: 'p-1', module: 'banner', path: 'title' }],
    versions: [
      {
        id: id(0xe1),
        versionNo: 1,
        state: 'draft',
        createdAt: START,
        publishedAt: null,
        name: 'Spring sale',
        // An account id never reaches the browser: only the name does.
        byAccountId: id(0xa1),
        by: { displayName: 'Sara' },
        hasSettings: false,
        baseline: true,
        changes: {
          counts: { modulesAdded: 1 },
          total: 1,
          lines: [{ kind: 'module-added', slot: 'main', module: 'faq', name: null, fields: [] }],
        },
      },
    ],
    schedule: null,
  };
  const layout = {
    kind: 'system',
    key: 'home',
    slug: null,
    templateKey: 'system.home',
    title: null,
    seo: {},
    linked: null,
    versionNo: 3,
    publishedAt: START,
    slots: [{ key: 'main', kind: 'modules', width: 'full', modules: [] }],
    layout: null,
  };
  const newPage = { templateKey: 'campaign-landing', title: 'Eid', slug: 'eid' };
  const reviewed = { versionNo: 1, updatedAt: START.toString() };

  beforeEach(() => {
    fakes.reset();
    clock = new FixedClock(START);
    calls = [];
    next = ok(detail);
  });
  afterAll(() => apps.close());

  it('names the programs a page may show, or says that they cannot be read', async () => {
    await boot();
    const programs = [
      {
        id: id(0xc1),
        name: 'Club',
        audience: 'buyer',
        status: 'off',
        plans: [{ id: id(0xc2), name: 'Gold', published: false }],
        benefits: ['assistant.seller'],
      },
    ];
    next = ok(programs);
    const path = '/storefront/admin/plan-programs';
    const read = await call('get', path, adminSession());
    expect(read.status).toBe(200);
    expect(read.headers['cache-control']).toBe('no-store');
    expect(read.body).toEqual({ programs });
    next = ok(null);
    expect((await call('get', path, adminSession())).body).toEqual({ programs: null });
  });

  it('lets an admin create a page, add and reorder modules and publish, and no longer serves the navigation routes', async () => {
    await boot();
    const session = adminSession();
    const made = await call('post', '/storefront/admin/pages', session, newPage);
    expect(made.status).toBe(201);
    expect(made.headers['cache-control']).toBe('no-store');
    expect(made.body).toMatchObject({
      id: PAGE_ID,
      updatedAt: START.toString(),
      draft: { versionNo: 1, updatedAt: START.toString(), layoutRevision: 1, layout: { main: [] } },
      layoutRules: { maxColumns: 4 },
      priceFields: [{ slot: 'main', placementId: 'p-1', module: 'banner', path: 'title' }],
      versions: [{ versionNo: 1, createdAt: START.toString() }],
    });
    const module = { module: 'faq', config: { items: [] } };
    expect(
      (await call('post', `/storefront/admin/pages/home/slots/main/modules`, session, module))
        .status,
    ).toBe(201);
    expect(
      (
        await call('put', `/storefront/admin/pages/${PAGE_ID}/slots/main/order`, session, {
          placementIds: ['a'],
        })
      ).status,
    ).toBe(200);
    const arrangement = { layoutRevision: 1, layout: { main: [] } };
    expect(
      (await call('put', `/storefront/admin/pages/${PAGE_ID}/draft/layout`, session, arrangement))
        .status,
    ).toBe(200);
    expect(
      (
        await call('put', `/storefront/admin/pages/${PAGE_ID}/draft/layout`, session, {
          ...arrangement,
          placements: {},
        })
      ).status,
    ).toBe(400);
    expect(
      (await call('post', `/storefront/admin/pages/${PAGE_ID}/publish`, session, reviewed)).status,
    ).toBe(200);
    // The older navigation form is gone: its menus have their own routes (Menus PR 3.3).
    for (const [method, path] of [
      ['get', '/storefront/admin/navigation'],
      ['put', '/storefront/admin/navigation/draft'],
      ['post', '/storefront/admin/navigation/restore'],
      ['post', '/storefront/admin/navigation/approve'],
    ] as const) {
      expect((await call(method, path, session, {})).status).toBe(404);
    }
    expect(calls).toEqual([
      { name: 'create', input: newPage },
      { name: 'add', input: { page: 'home', slot: 'main', body: module } },
      { name: 'reorder', input: { page: PAGE_ID, slot: 'main', placementIds: ['a'] } },
      {
        name: 'layout',
        input: { page: PAGE_ID, body: { layoutRevision: 1, layout: { main: [] } } },
      },
      { name: 'publish', input: { page: PAGE_ID, body: reviewed } },
    ]);
  });

  it('names a version, restores it with its settings and discards a draft, never sending an account id', async () => {
    await boot();
    const session = adminSession();
    const version = id(0xe1);
    const named = await call(
      'put',
      `/storefront/admin/pages/${PAGE_ID}/versions/${version}/name`,
      session,
      { name: 'Spring sale' },
    );
    expect(named.status).toBe(200);
    expect((named.body as { versions: unknown[] }).versions[0]).toMatchObject({
      name: 'Spring sale',
      by: { displayName: 'Sara' },
      baseline: true,
      changes: { total: 1, lines: [{ kind: 'module-added', module: 'faq' }] },
    });
    expect(JSON.stringify(named.body)).not.toContain('byAccountId');
    expect(
      (
        await call('put', `/storefront/admin/pages/${PAGE_ID}/versions/${version}/name`, session, {
          name: null,
          stray: 1,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await call('post', `/storefront/admin/pages/${PAGE_ID}/restore`, session, {
          versionId: version,
          scope: 'content-and-settings',
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await call('post', `/storefront/admin/pages/${PAGE_ID}/discard-draft`, session, {
          layoutRevision: 2,
        })
      ).status,
    ).toBe(200);
    next = err({ code: 'storefront.nothing-to-discard' });
    expect(
      (await call('post', `/storefront/admin/pages/${PAGE_ID}/discard-draft`, session, {})).status,
    ).toBe(409);
    expect(calls).toEqual([
      { name: 'name-version', input: { page: PAGE_ID, versionId: version, name: 'Spring sale' } },
      {
        name: 'restore',
        input: {
          page: PAGE_ID,
          versionId: version,
          layoutRevision: undefined,
          scope: 'content-and-settings',
        },
      },
      { name: 'discard', input: { page: PAGE_ID, layoutRevision: 2 } },
      { name: 'discard', input: { page: PAGE_ID, layoutRevision: undefined } },
    ]);
  });

  it('publishes a page with its ticked showcases and names the showcase that refused', async () => {
    await boot();
    const session = adminSession();
    const path = `/storefront/admin/pages/${PAGE_ID}/publish-with-showcases`;
    const body = {
      versionNo: 1,
      updatedAt: START.toString(),
      showcases: [{ id: PAGE_ID, versionId: PAGE_ID, updatedAt: START.toString() }],
    };
    expect((await call('post', path, session, body)).status).toBe(200);
    expect(calls).toEqual([{ name: 'publish-with-showcases', input: { page: PAGE_ID, body } }]);
    const stray = await call('post', path, session, { ...body, html: '<b>' });
    expect(stray.status).toBe(400);
    const showcase = { id: PAGE_ID, name: 'Iftar favourites', code: 'storefront.showcase-ended' };
    next = err({ code: 'storefront.page-showcase-refused', showcase });
    expect((await call('post', path, session, body)).body).toEqual({
      statusCode: 409,
      code: 'storefront.page-showcase-refused',
      details: { showcase },
    });
  });

  it('schedules a page, with or without showcases, cancels it and asks publish now about it', async () => {
    await boot();
    const session = adminSession();
    const base = `/storefront/admin/pages/${PAGE_ID}`;
    const times = { publishAt: '2026-12-24T09:00', revertAt: '2026-12-26T09:00' };
    expect(
      (await call('post', `${base}/schedule`, session, { ...reviewed, ...times })).status,
    ).toBe(200);
    const ticked = [{ id: PAGE_ID, versionId: PAGE_ID, updatedAt: START.toString() }];
    expect(
      (
        await call('post', `${base}/schedule-with-showcases`, session, {
          ...reviewed,
          publishAt: times.publishAt,
          showcases: ticked,
        })
      ).status,
    ).toBe(200);
    expect((await call('delete', `${base}/schedules/${PAGE_ID}`, session)).status).toBe(200);
    expect(
      (await call('post', `${base}/publish`, session, { ...reviewed, schedule: 'keep' })).status,
    ).toBe(200);
    expect(calls).toEqual([
      { name: 'schedule', input: { page: PAGE_ID, body: { ...reviewed, ...times } } },
      {
        name: 'schedule-with-showcases',
        input: {
          page: PAGE_ID,
          body: { ...reviewed, publishAt: times.publishAt, showcases: ticked },
        },
      },
      { name: 'cancel-schedule', input: { page: PAGE_ID, schedule: PAGE_ID } },
      { name: 'publish', input: { page: PAGE_ID, body: { ...reviewed, schedule: 'keep' } } },
    ]);
    expect(
      (await call('post', `${base}/schedule`, session, { ...reviewed, ...times, html: '<b>' }))
        .status,
    ).toBe(400);
    next = err({ code: 'storefront.page-scheduled' });
    expect((await call('post', `${base}/publish`, session, reviewed)).body).toMatchObject({
      statusCode: 409,
      code: 'storefront.page-scheduled',
    });
    next = err({ code: 'storefront.schedule-not-found' });
    expect((await call('delete', `${base}/schedules/${PAGE_ID}`, session)).status).toBe(404);
  });

  it('deletes a landing page with no body, and says why a page is kept', async () => {
    await boot();
    const session = adminSession();
    const path = `/storefront/admin/pages/${PAGE_ID}`;
    next = ok(null);
    const deleted = await call('delete', path, session);
    expect(deleted.status).toBe(204);
    expect(deleted.headers['cache-control']).toBe('no-store');
    expect(calls).toEqual([{ name: 'delete', input: { page: PAGE_ID } }]);
    for (const [code, status] of [
      ['storefront.page-published', 409],
      ['storefront.page-scheduled', 409],
      ['storefront.page-locked', 409],
      ['storefront.page-not-found', 404],
      ['access.denied', 403],
    ] as const) {
      next = err({ code });
      const refused = await call('delete', path, session);
      expect(refused.status).toBe(status);
      expect(refused.body).toMatchObject({ code });
    }
    calls = [];
    expect((await call('delete', path, { cookie: session.cookie })).status).toBe(403);
    expect(calls).toEqual([]);
    // No session: the actor is anonymous and the gate of the real use case answers 401.
    next = err({ code: 'access.unauthenticated' });
    expect((await call('delete', path, {})).status).toBe(401);
  });

  it('refuses an admin route with no session, a write without CSRF and a stray field', async () => {
    await boot();
    const session = adminSession();
    expect((await call('get', '/storefront/admin/pages', {})).status).toBe(401);
    expect(
      (await call('post', '/storefront/admin/pages', { cookie: session.cookie }, newPage)).status,
    ).toBe(403);
    expect(
      (await call('post', `/storefront/admin/pages/${PAGE_ID}/publish`, { cookie: session.cookie }))
        .status,
    ).toBe(403);
    const extra = await call('post', '/storefront/admin/pages', session, {
      ...newPage,
      kind: 'system',
    });
    expect(extra.status).toBe(400);
    expect(extra.body).toMatchObject({
      details: { fields: [{ path: 'kind', code: 'unknown-field' }] },
    });
    expect(calls).toEqual([]);
  });

  it('maps the refusals of the admin routes', async () => {
    await boot();
    const session = adminSession();
    const publish = () =>
      call('post', `/storefront/admin/pages/${PAGE_ID}/publish`, session, reviewed);
    next = err({
      code: 'validation.failed',
      fields: [{ path: 'slots.main', code: 'too-few-modules' }],
    });
    expect((await publish()).body).toEqual({
      statusCode: 400,
      code: 'validation.failed',
      details: { fields: [{ path: 'slots.main', code: 'too-few-modules' }] },
    });
    next = err({ code: 'storefront.nothing-to-publish' });
    expect((await publish()).status).toBe(409);
    next = err({ code: 'storefront.draft-changed' });
    expect((await publish()).status).toBe(409);
    next = err({ code: 'storefront.page-not-found' });
    expect((await publish()).status).toBe(404);
    next = err({ code: 'access.denied' });
    expect((await publish()).status).toBe(403);
  });

  describe('slides', () => {
    const SLIDE_ID = id<'StorefrontSlide'>(0xd501);
    const slideBody = {
      kind: 'announcement',
      internalName: 'Eid',
      content: { title: 'Eid Mubarak' },
      startsAt: START.toString(),
      endsAt: START.add({ hours: 48 }).toString(),
      placements: [{ position: 'home.hero' }],
    };
    const slideView = {
      id: SLIDE_ID,
      kind: 'announcement',
      internalName: 'Eid',
      status: 'draft',
      startsAt: START,
      endsAt: START.add({ hours: 48 }),
      pinned: false,
      sponsored: false,
      hasDraft: true,
      positions: ['home.hero'],
      updatedAt: START,
      draft: null,
      live: null,
      blockedFields: [],
      pending: false,
      versions: [],
    };

    it('lets an admin create, change, list, copy out and archive slides', async () => {
      await boot();
      const session = adminSession();
      next = ok(slideView);
      const made = await call('post', '/storefront/admin/slides', session, slideBody);
      expect(made.status).toBe(201);
      expect(made.headers['cache-control']).toBe('no-store');
      expect(made.body).toMatchObject({ id: SLIDE_ID, startsAt: START.toString(), draft: null });
      const draftBody: Record<string, unknown> = { ...slideBody };
      delete draftBody.kind;
      expect(
        (await call('put', `/storefront/admin/slides/${SLIDE_ID}`, session, draftBody)).status,
      ).toBe(200);
      expect(
        (await call('post', `/storefront/admin/slides/${SLIDE_ID}/archive`, session)).status,
      ).toBe(200);
      next = ok([slideView]);
      const listed = await call(
        'get',
        '/storefront/admin/slides?state=draft&position=home.hero',
        session,
      );
      expect(listed.status).toBe(200);
      expect(listed.body).toMatchObject({ slides: [{ id: SLIDE_ID, positions: ['home.hero'] }] });
      next = ok({
        ...draftBody,
        kind: 'announcement',
        pinned: false,
        sponsored: false,
        content: null,
        startsAt: 'a',
        endsAt: 'b',
        placements: [],
      });
      expect((await call('get', `/storefront/admin/slides/${SLIDE_ID}/copy`, session)).status).toBe(
        200,
      );
      expect(calls.map((c) => c.name)).toEqual([
        'create-slide',
        'update-slide',
        'archive-slide',
        'list-slides',
        'copy-slide',
      ]);
      expect(calls[3]!.input).toEqual({ state: 'draft', position: 'home.hero' });
    });

    it('lets an admin submit, approve, pause and resume a slide', async () => {
      await boot();
      const session = adminSession();
      next = ok(slideView);
      const at = (action: string) => `/storefront/admin/slides/${SLIDE_ID}/${action}`;
      expect((await call('post', at('submit'), session)).status).toBe(200);
      const approved = await call('post', at('approve'), session, { versionNo: 2 });
      expect(approved.status).toBe(200);
      expect(approved.headers['cache-control']).toBe('no-store');
      expect((await call('post', at('pause'), session)).status).toBe(200);
      expect((await call('post', at('resume'), session)).status).toBe(200);
      expect(calls).toEqual([
        { name: 'submit-slide', input: { slide: SLIDE_ID } },
        { name: 'approve-slide', input: { slide: SLIDE_ID, body: { versionNo: 2 } } },
        { name: 'pause-slide', input: { slide: SLIDE_ID } },
        { name: 'resume-slide', input: { slide: SLIDE_ID } },
      ]);
    });

    it('refuses the unsafe approval routes without CSRF or from another origin, and a stray field', async () => {
      await boot();
      const session = adminSession();
      const at = (action: string) => `/storefront/admin/slides/${SLIDE_ID}/${action}`;
      for (const action of ['submit', 'approve', 'pause', 'resume']) {
        const body = action === 'approve' ? { versionNo: 1 } : undefined;
        expect((await call('post', at(action), { cookie: session.cookie }, body)).status).toBe(403);
        expect(
          (await call('post', at(action), { ...session, 'sec-fetch-site': 'same-site' }, body))
            .status,
        ).toBe(403);
        expect(
          (await call('post', at(action), { ...session, origin: 'https://evil.example' }, body))
            .status,
        ).toBe(403);
      }
      const extra = await call('post', at('approve'), session, { versionNo: 1, force: true });
      expect(extra.status).toBe(400);
      expect(extra.body).toMatchObject({
        details: { fields: [{ path: 'force', code: 'unknown-field' }] },
      });
      expect(calls).toEqual([]);
    });

    it('maps the refusals of the approval routes', async () => {
      await boot();
      const session = adminSession();
      const approve = () =>
        call('post', `/storefront/admin/slides/${SLIDE_ID}/approve`, session, { versionNo: 1 });
      next = err({
        code: 'storefront.slide-position-full',
        fields: [{ path: 'placements[0].position', code: 'full' }],
      });
      const refused = await approve();
      expect([refused.status, refused.body as unknown]).toEqual([
        409,
        {
          statusCode: 409,
          code: 'storefront.slide-position-full',
          details: { fields: [{ path: 'placements[0].position', code: 'full' }] },
        },
      ]);
      for (const code of ['draft-changed', 'not-submitted', 'ended', 'no-draft']) {
        next = err({ code: `storefront.slide-${code}` });
        expect((await approve()).status).toBe(409);
      }
      next = err({ code: 'access.denied' });
      expect((await approve()).status).toBe(403);
    });

    describe('saving the order of the live slides', () => {
      const ORDER = '/storefront/admin/slides/order';
      const order = {
        position: 'home.hero',
        slideIds: [SLIDE_ID, '0199aaaa-0000-7000-8000-000000000002'],
      };
      const saved = {
        position: 'home.hero',
        scope: 'all',
        scopeId: null,
        slideIds: order.slideIds,
      };

      it('routes PUT order to the reorder use case, not to a slide called order', async () => {
        await boot();
        const session = adminSession();
        next = ok(saved);
        const answer = await call('put', ORDER, session, order);
        expect([answer.status, answer.body as unknown]).toEqual([200, saved]);
        expect(answer.headers['cache-control']).toBe('no-store');
        expect(calls).toEqual([{ name: 'reorder-slides', input: order }]);
      });

      it('refuses it with no session, no CSRF, a cross-site origin, a stray field and another panel', async () => {
        await boot();
        const session = adminSession();
        next = err({ code: 'access.unauthenticated' });
        expect((await call('put', ORDER, {}, order)).status).toBe(401);
        calls = [];
        expect((await call('put', ORDER, { cookie: session.cookie }, order)).status).toBe(403);
        expect(
          (await call('put', ORDER, { ...session, 'sec-fetch-site': 'cross-site' }, order)).status,
        ).toBe(403);
        expect(
          (await call('put', ORDER, { ...session, 'sec-fetch-site': 'same-site' }, order)).status,
        ).toBe(403);
        expect(
          (await call('put', ORDER, { ...session, origin: 'https://evil.example' }, order)).status,
        ).toBe(403);
        const extra = await call('put', ORDER, session, { ...order, sortOrder: 1 });
        expect(extra.status).toBe(400);
        expect(extra.body).toMatchObject({
          details: { fields: [{ path: 'sortOrder', code: 'unknown-field' }] },
        });
        const array = await call('put', ORDER, session, [order]);
        expect(array.status).toBe(400);
        // The admin cookie does not open the route for the seller panel.
        const seller = await call(
          'put',
          ORDER,
          { ...session, ...panelHeaders(code, 'seller') },
          order,
        );
        expect([401, 403]).toContain(seller.status);
        expect(calls).toEqual([]);
      });

      it('maps its refusals: 400 for a bad list, 409 for a list that is not the live slides, 403', async () => {
        await boot();
        const session = adminSession();
        next = err({
          code: 'storefront.slide-order-mismatch',
          fields: [{ path: 'slideIds', code: 'incomplete' }],
        });
        const mismatch = await call('put', ORDER, session, order);
        expect([mismatch.status, mismatch.body as unknown]).toEqual([
          409,
          {
            statusCode: 409,
            code: 'storefront.slide-order-mismatch',
            details: { fields: [{ path: 'slideIds', code: 'incomplete' }] },
          },
        ]);
        next = err({
          code: 'validation.failed',
          fields: [{ path: 'slideIds[1]', code: 'duplicate' }],
        });
        expect((await call('put', ORDER, session, order)).status).toBe(400);
        next = err({ code: 'access.denied' });
        expect((await call('put', ORDER, session, order)).status).toBe(403);
      });
    });

    describe('reading the order of the live slides', () => {
      const ORDER = '/storefront/admin/slides/order';
      const OTHER_SLIDE = '0199aaaa-0000-7000-8000-000000000002';
      const orderView = {
        position: 'home.hero',
        scope: 'all',
        scopeId: null,
        maxActive: 8,
        slides: [
          {
            id: OTHER_SLIDE as Id<'StorefrontSlide'>,
            internalName: 'Pinned',
            status: 'live',
            pinned: true,
            startsAt: START,
            endsAt: START.add({ hours: 24 }),
            overLimit: false,
          },
          {
            id: SLIDE_ID,
            internalName: 'Soon',
            status: 'scheduled',
            pinned: false,
            startsAt: START.add({ hours: 12 }),
            endsAt: START.add({ hours: 48 }),
            overLimit: false,
          },
        ],
      };

      it('routes GET order to the order read, not to a slide called order', async () => {
        await boot();
        const session = adminSession();
        next = ok(orderView);
        const answer = await call('get', `${ORDER}?position=home.hero`, session);
        expect(answer.status).toBe(200);
        expect(answer.headers['cache-control']).toBe('no-store');
        expect(answer.body).toEqual({
          ...orderView,
          slides: orderView.slides.map((slide) => ({
            ...slide,
            startsAt: slide.startsAt.toString(),
            endsAt: slide.endsAt.toString(),
          })),
        });
        expect(calls).toEqual([{ name: 'view-slide-order', input: { position: 'home.hero' } }]);
      });

      it('hands the whole query to the use case, which validates it', async () => {
        await boot();
        const session = adminSession();
        next = ok({ ...orderView, scope: 'category', scopeId: SLIDE_ID, slides: [] });
        const query = `position=category.top&scope=category&scopeId=${SLIDE_ID}&extra=1`;
        expect((await call('get', `${ORDER}?${query}`, session)).status).toBe(200);
        expect(calls).toEqual([
          {
            name: 'view-slide-order',
            input: { position: 'category.top', scope: 'category', scopeId: SLIDE_ID, extra: '1' },
          },
        ]);
      });

      it('maps its refusals: 400 with the fields, 401 with no session, 403', async () => {
        await boot();
        const session = adminSession();
        next = err({
          code: 'validation.failed',
          fields: [{ path: 'scopeId', code: 'required' }],
        });
        const bad = await call('get', `${ORDER}?position=category.top&scope=category`, session);
        expect([bad.status, bad.body as unknown]).toEqual([
          400,
          {
            statusCode: 400,
            code: 'validation.failed',
            details: { fields: [{ path: 'scopeId', code: 'required' }] },
          },
        ]);
        next = err({ code: 'access.denied' });
        expect((await call('get', `${ORDER}?position=home.hero`, session)).status).toBe(403);
        next = err({ code: 'access.unauthenticated' });
        const anonymous = await call('get', `${ORDER}?position=home.hero`, {});
        expect(anonymous.status).toBe(401);
        expect(anonymous.headers['cache-control']).toBe('no-store');
        // The admin cookie does not open the route for the seller panel.
        const seller = await call('get', `${ORDER}?position=home.hero`, {
          ...session,
          ...panelHeaders(code, 'seller'),
        });
        expect([401, 403]).toContain(seller.status);
      });
    });

    it('refuses a slide route with no session, no CSRF, a cross-site origin and a stray field', async () => {
      await boot();
      const session = adminSession();
      // No session: the actor is anonymous and the gate of the real use case answers 401.
      next = err({ code: 'access.unauthenticated' });
      expect((await call('get', '/storefront/admin/slides', {})).status).toBe(401);
      calls = [];
      expect(
        (await call('post', '/storefront/admin/slides', { cookie: session.cookie }, slideBody))
          .status,
      ).toBe(403);
      expect(
        (
          await call(
            'post',
            '/storefront/admin/slides',
            { ...session, 'sec-fetch-site': 'cross-site' },
            slideBody,
          )
        ).status,
      ).toBe(403);
      expect(
        (
          await call(
            'post',
            '/storefront/admin/slides',
            { ...session, origin: 'https://evil.example' },
            slideBody,
          )
        ).status,
      ).toBe(403);
      const extra = await call('put', `/storefront/admin/slides/${SLIDE_ID}`, session, {
        ...slideBody,
      });
      expect(extra.status).toBe(400);
      expect(extra.body).toMatchObject({
        details: { fields: [{ path: 'kind', code: 'unknown-field' }] },
      });
      expect(calls).toEqual([]);
    });

    it('maps the refusals of the slide routes', async () => {
      await boot();
      const session = adminSession();
      const view = () => call('get', `/storefront/admin/slides`, session);
      next = err({ code: 'storefront.slide-not-found' });
      expect((await view()).status).toBe(404);
      next = err({ code: 'storefront.slide-archived' });
      expect((await view()).status).toBe(409);
      next = err({ code: 'validation.failed', fields: [{ path: 'state', code: 'enum' }] });
      expect((await view()).body).toEqual({
        statusCode: 400,
        code: 'validation.failed',
        details: { fields: [{ path: 'state', code: 'enum' }] },
      });
      next = err({ code: 'access.denied' });
      expect((await view()).status).toBe(403);
    });
  });

  describe('showcases', () => {
    const SHOWCASE_ID = id<'StorefrontShowcase'>(0x5c01);
    const VERSION_ID = id<'StorefrontShowcaseVersion'>(0x5c02);
    const showcaseView = {
      id: SHOWCASE_ID,
      content: 'product',
      internalName: 'Home deals',
      status: 'draft',
      startsAt: null,
      endsAt: null,
      recurrence: null,
      hasDraft: true,
      updatedAt: START,
      draft: {
        id: VERSION_ID,
        versionNo: 1,
        config: defaultConfig('product'),
        items: { chosen: [], pinned: [], excluded: [] },
        updatedAt: START,
        publishedAt: null,
      },
      live: null,
      checks: [{ code: 'ranked-without-fallback', severity: 'warn', path: 'config.fallback' }],
      blockedFields: [],
      usedOn: [],
      versions: [{ id: VERSION_ID, versionNo: 1, updatedAt: START, publishedAt: null }],
    };
    const at = (action = '') =>
      `/storefront/admin/showcases/${SHOWCASE_ID}${action === '' ? '' : `/${action}`}`;
    const review = { versionId: VERSION_ID, updatedAt: START.toString() };

    it('routes each admin action to its use case and answers the detail, never cached', async () => {
      await boot();
      const session = adminSession();
      next = ok(showcaseView);
      const created = await call('post', '/storefront/admin/showcases', session, {
        internalName: 'Home deals',
        content: 'product',
      });
      expect(created.status).toBe(201);
      expect(created.headers['cache-control']).toBe('no-store');
      expect(created.body).toMatchObject({
        id: SHOWCASE_ID,
        status: 'draft',
        startsAt: null,
        draft: { id: VERSION_ID, updatedAt: START.toString() },
      });
      expect((await call('get', at(), session)).status).toBe(200);
      const draftBody = { config: { title: 'Summer picks' }, pinned: [] };
      expect((await call('put', at(), session, draftBody)).status).toBe(200);
      expect((await call('post', at('publish'), session, review)).status).toBe(200);
      expect((await call('post', at('pause'), session)).status).toBe(200);
      expect((await call('post', at('resume'), session)).status).toBe(200);
      const window = {
        startsAt: null,
        endsAt: START.add({ hours: 2 }).toString(),
        recurrence: { preset: 'weekend', days: [6, 7], from: '18:00', to: '22:00' },
      };
      expect((await call('put', at('window'), session, window)).status).toBe(200);
      // Only the window keys pass the route (strict body).
      expect((await call('put', at('window'), session, { ...window, repeat: true })).status).toBe(
        400,
      );
      expect((await call('post', at('archive'), session)).status).toBe(200);
      expect((await call('post', at('duplicate'), session)).status).toBe(201);
      expect(calls).toEqual([
        { name: 'create-showcase', input: { internalName: 'Home deals', content: 'product' } },
        { name: 'view-showcase', input: { showcase: SHOWCASE_ID } },
        { name: 'update-showcase', input: { showcase: SHOWCASE_ID, body: draftBody } },
        { name: 'publish-showcase', input: { showcase: SHOWCASE_ID, body: review } },
        { name: 'pause-showcase', input: { showcase: SHOWCASE_ID } },
        { name: 'resume-showcase', input: { showcase: SHOWCASE_ID } },
        { name: 'window-showcase', input: { showcase: SHOWCASE_ID, body: window } },
        { name: 'archive-showcase', input: { showcase: SHOWCASE_ID } },
        { name: 'duplicate-showcase', input: { showcase: SHOWCASE_ID } },
      ]);
    });

    it('hands the list query to the use case and answers the page and the counts', async () => {
      await boot();
      const session = adminSession();
      next = ok({
        items: [],
        total: 0,
        page: 1,
        pageSize: 25,
        paging: 'pages',
        hasNext: false,
        view: 'all',
      });
      const list = await call('get', '/storefront/admin/showcases?content=brand&q=deal', session);
      expect(list.status).toBe(200);
      expect(list.body).toMatchObject({ items: [], total: 0, view: 'all' });
      next = ok({ all: 1, draft: 1, scheduled: 0, live: 0, paused: 0, ended: 0, archived: 0 });
      const counts = await call('get', '/storefront/admin/showcases/counts', session);
      expect(counts.body).toEqual({
        counts: { all: 1, draft: 1, scheduled: 0, live: 0, paused: 0, ended: 0, archived: 0 },
      });
      expect(calls.map((c) => c.name)).toEqual(['list-showcases', 'count-showcases']);
      expect(calls[0]!.input).toEqual({ query: { content: 'brand', q: 'deal' } });
    });

    it('refuses the unsafe routes without CSRF or from another origin, and a stray field', async () => {
      await boot();
      const session = adminSession();
      for (const [method, path, body] of [
        ['post', '/storefront/admin/showcases', { internalName: 'x', content: 'brand' }],
        ['put', at(), { config: {} }],
        ['post', at('publish'), review],
        ['post', at('pause'), undefined],
        ['post', at('archive'), undefined],
      ] as const) {
        expect((await call(method, path, { cookie: session.cookie }, body)).status).toBe(403);
        expect(
          (await call(method, path, { ...session, origin: 'https://evil.example' }, body)).status,
        ).toBe(403);
      }
      const extra = await call('post', at('publish'), session, { ...review, force: true });
      expect(extra.status).toBe(400);
      expect(extra.body).toMatchObject({
        details: { fields: [{ path: 'force', code: 'unknown-field' }] },
      });
      const stray = await call('put', at(), session, { config: {}, html: '<b>' });
      expect(stray.status).toBe(400);
      expect(calls).toEqual([]);
    });

    it('answers a blocked publish with the checks that block it', async () => {
      await boot();
      const session = adminSession();
      const checks = [{ code: 'title-claims-percent', severity: 'block', path: 'config.title' }];
      next = err({ code: 'storefront.showcase-checks-failed', checks });
      const refused = await call('post', at('publish'), session, review);
      expect(refused.body).toEqual({
        statusCode: 409,
        code: 'storefront.showcase-checks-failed',
        details: { checks },
      });
      next = err({ code: 'storefront.showcase-not-found' });
      expect((await call('get', at(), session)).status).toBe(404);
      next = err({ code: 'storefront.showcase-in-use' });
      expect((await call('post', at('archive'), session)).status).toBe(409);
    });
  });

  it('answers the published layouts to a buyer with no session, and a redirect for an old slug', async () => {
    await boot();
    next = ok({ kind: 'page', page: layout });
    const home = await http().get('/storefront/pages/home').set({ 'x-market-id': code });
    expect(home.status).toBe(200);
    expect(home.headers['cache-control']).toBe('no-store');
    expect(home.body).toEqual({ kind: 'page', page: { ...layout, publishedAt: START.toString() } });

    next = ok({ kind: 'redirect', to: '/l/eid-2026' });
    const old = await http().get('/storefront/landing/eid').set({ 'x-market-id': code });
    expect(old.body).toEqual({ kind: 'redirect', to: '/l/eid-2026' });

    next = err({ code: 'storefront.page-not-found' });
    const gone = await http().get('/storefront/landing/nope').set({ 'x-market-id': code });
    expect(gone.status).toBe(404);
    expect(gone.body).toEqual({ statusCode: 404, code: 'storefront.page-not-found' });

    // Buyers read the site menus (storefront/menus); the older navigation read is gone.
    expect((await http().get('/storefront/navigation').set({ 'x-market-id': code })).status).toBe(
      404,
    );
    expect(calls).toEqual([
      { name: 'published-page', input: { key: 'home' } },
      { name: 'landing', input: { slug: 'eid' } },
      { name: 'landing', input: { slug: 'nope' } },
    ]);
  });

  describe('the public slides read', () => {
    const slide = {
      id: '01990000-0000-7000-8000-000000001001',
      kind: 'promotion',
      title: 'Fresh this week',
      body: null,
      ctaLabel: null,
      image: null,
      textPosition: 'start',
      textTone: 'light',
      href: '/offers',
      sponsored: false,
    };
    const view = (over: object) => ({
      position: 'home.hero',
      autoplay: true,
      slides: [slide],
      nextChangeAt: null,
      maxAgeSeconds: 60,
      ...over,
    });

    it('needs no session, caches for at most 60 s and varies by Market', async () => {
      await boot();
      next = ok(view({}));
      const res = await http()
        .get('/storefront/slides?position=home.hero')
        .set({ 'x-market-id': code });
      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toBe('public, max-age=60');
      expect(res.headers.vary?.toLowerCase()).toContain('x-market-id');
      expect(res.body).toEqual({
        position: 'home.hero',
        autoplay: true,
        slides: [slide],
        nextChangeAt: null,
      });
      expect(calls).toEqual([{ name: 'published-slides', input: { position: 'home.hero' } }]);
    });

    it('never lets the cache outlive the next change', async () => {
      await boot();
      next = ok(view({ maxAgeSeconds: 12, nextChangeAt: START.add({ seconds: 12 }) }));
      const soon = await http()
        .get('/storefront/slides?position=home.hero')
        .set({ 'x-market-id': code });
      expect(soon.headers['cache-control']).toBe('public, max-age=12');
      expect((soon.body as { nextChangeAt: string }).nextChangeAt).toBe(
        START.add({ seconds: 12 }).toString(),
      );
      next = ok(view({ maxAgeSeconds: 0 }));
      const now = await http()
        .get('/storefront/slides?position=home.hero')
        .set({ 'x-market-id': code });
      expect(now.headers['cache-control']).toBe('no-store');
    });

    it('answers a refused request with 400 and no caching', async () => {
      await boot();
      next = err({ code: 'validation.failed', fields: [{ path: 'position', code: 'enum' }] });
      const res = await http().get('/storefront/slides?position=nope').set({ 'x-market-id': code });
      expect(res.status).toBe(400);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.body).toEqual({
        statusCode: 400,
        code: 'validation.failed',
        details: { fields: [{ path: 'position', code: 'enum' }] },
      });
    });
  });
});
