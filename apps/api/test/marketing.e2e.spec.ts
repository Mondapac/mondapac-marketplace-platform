import type { NestExpressApplication } from '@nestjs/platform-express';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock, testMarketContext } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import type { AccountState } from '../src/modules/identity/domain/account';
import { openSession } from '../src/modules/identity/domain/session';
import { RandomSessionTokens } from '../src/modules/identity/infrastructure/sessions/random-session-tokens';
import { AddCampaignPartner } from '../src/modules/marketing/application/use-cases/add-campaign-partner.use-case';
import { CreateCampaignLink } from '../src/modules/marketing/application/use-cases/create-campaign-link.use-case';
import { EditCampaignLink } from '../src/modules/marketing/application/use-cases/edit-campaign-link.use-case';
import { OpenCampaignLink } from '../src/modules/marketing/application/use-cases/open-campaign-link.use-case';
import { ViewLinkCounting } from '../src/modules/marketing/application/use-cases/view-link-counting.use-case';
import { RemoveCampaignLink } from '../src/modules/marketing/application/use-cases/remove-campaign-link.use-case';
import { RemoveCampaignPartner } from '../src/modules/marketing/application/use-cases/remove-campaign-partner.use-case';
import { RenameCampaignPartner } from '../src/modules/marketing/application/use-cases/rename-campaign-partner.use-case';
import { ViewCampaignLinks } from '../src/modules/marketing/application/use-cases/view-campaign-links.use-case';
import { AddOccasion } from '../src/modules/marketing/application/use-cases/add-occasion.use-case';
import { EditOccasion } from '../src/modules/marketing/application/use-cases/edit-occasion.use-case';
import { RemoveOccasion } from '../src/modules/marketing/application/use-cases/remove-occasion.use-case';
import { ViewOccasions } from '../src/modules/marketing/application/use-cases/view-occasions.use-case';
import { ConfirmOccasionDates } from '../src/modules/marketing/application/use-cases/confirm-occasion-dates.use-case';
import { CountCampaigns } from '../src/modules/marketing/application/use-cases/count-campaigns.use-case';
import { CreateCampaign } from '../src/modules/marketing/application/use-cases/create-campaign.use-case';
import { DeleteCampaign } from '../src/modules/marketing/application/use-cases/delete-campaign.use-case';
import { EditCampaign } from '../src/modules/marketing/application/use-cases/edit-campaign.use-case';
import { EndCampaign } from '../src/modules/marketing/application/use-cases/end-campaign.use-case';
import { ExportCampaigns } from '../src/modules/marketing/application/use-cases/export-campaigns.use-case';
import { ListCampaigns } from '../src/modules/marketing/application/use-cases/list-campaigns.use-case';
import { ScheduleCampaign } from '../src/modules/marketing/application/use-cases/schedule-campaign.use-case';
import { SetCampaignContent } from '../src/modules/marketing/application/use-cases/set-campaign-content.use-case';
import { SetCampaignPromotions } from '../src/modules/marketing/application/use-cases/set-campaign-promotions.use-case';
import { UnscheduleCampaign } from '../src/modules/marketing/application/use-cases/unschedule-campaign.use-case';
import { ViewCampaignFormOptions } from '../src/modules/marketing/application/use-cases/view-campaign-form-options.use-case';
import { ViewCampaign } from '../src/modules/marketing/application/use-cases/view-campaign.use-case';
import { ViewPopupCampaigns } from '../src/modules/marketing/application/use-cases/view-popup-campaigns.use-case';
import { ViewShowcaseCampaigns } from '../src/modules/marketing/application/use-cases/view-showcase-campaigns.use-case';
import { ViewSlideCampaigns } from '../src/modules/marketing/application/use-cases/view-slide-campaigns.use-case';
import { ViewMarketingCalendar } from '../src/modules/marketing/application/use-cases/view-marketing-calendar.use-case';
import type { CampaignRecord } from '../src/modules/marketing/domain/campaign';
import { MARKETING_STATUS } from '../src/modules/marketing/presentation/http-answers';
import { csrfTokenFor } from '../src/platform/call-context/csrf';
import { CLOCK } from '../src/platform/clock/clock.module';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { current, SharedTestApps } from './support/shared-test-app';
import { panelHeaders, TEST_MARKETS } from './support/test-config';

// The marketing routes over HTTP: the real guards and controllers; the use cases are stubs, so this
// proves the session, CSRF, the closed body and query, the status of each refusal, the answer shape
// and `no-store`. The use cases run in test/db/marketing-campaigns.db-spec.ts.

const START = Temporal.Instant.from('2026-12-24T10:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId<T>(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value;
};
const ADMIN = id<'Account'>(0xa001);
const CAMPAIGN = id<'Campaign'>(0xca01);
const PROMOTION = id<'Promotion'>(0xe001);
const LINK = id<'CampaignLink'>(0xb001);
const PARTNER = id<'CampaignPartner'>(0xb002);
const LINK_TERMS = { label: 'Instagram bio', path: '/offers', active: true };
const CREATED = { createdAt: START.toString() };
const PAGE = { kind: 'PAGE', id: id<'StorefrontPage'>(0xb001) };
const fakes = new IdentityFakes();
const tokens = new RandomSessionTokens();
const BASE = '/marketing/admin';
const ONE = `${BASE}/campaigns/${CAMPAIGN}`;

it('maps every refusal code of the marketing routes to its exact status', () => {
  expect(MARKETING_STATUS).toEqual({
    'validation.failed': 400,
    'second-factor.required': 403,
    'second-factor.enrolment-required': 403,
    'marketing.not-found': 404,
    'marketing.referral-code-not-found': 404,
    'marketing.referrals-closed': 409,
    'marketing.referral-not-eligible': 409,
    'marketing.changed': 409,
    'marketing.invalid-state': 409,
    'marketing.promotion-taken': 409,
    'marketing.link-taken': 409,
    'marketing.partner-taken': 409,
    'marketing.in-use': 409,
    'marketing.promotions-off': 409,
    'marketing.email-not-ready': 409,
    'marketing.second-person-needed': 409,
    'marketing.too-many-samples': 429,
    'marketing.sample-no-address': 409,
    'marketing.sample-not-sent': 503,
    'batch.too-large': 413,
    'access.unavailable': 503,
    'marketing.unavailable': 503,
    'marketing.promotions-unavailable': 503,
    'marketing.content-unavailable': 503,
  });
});

describe.each(TEST_MARKETS)('marketing over HTTP in market %s', (code) => {
  let app: NestExpressApplication | undefined;
  const apps = new SharedTestApps();
  const clock = new FixedClock(START);
  let next: unknown;
  let calls: { name: string; input: unknown; actor: string }[];
  const marketId = code as AccountState['marketId'];
  const stub = (name: string) => ({
    execute: (context: { actor: { kind: string } }, input: unknown) => {
      calls.push({ name, input, actor: context.actor.kind });
      return Promise.resolve(next);
    },
  });
  const USE_CASES = [
    ['list', ListCampaigns],
    ['count', CountCampaigns],
    ['export', ExportCampaigns],
    ['view', ViewCampaign],
    ['options', ViewCampaignFormOptions],
    ['calendar', ViewMarketingCalendar],
    ['confirm', ConfirmOccasionDates],
    ['occasions', ViewOccasions],
    ['occasion-add', AddOccasion],
    ['occasion-edit', EditOccasion],
    ['occasion-remove', RemoveOccasion],
    ['create', CreateCampaign],
    ['edit', EditCampaign],
    ['schedule', ScheduleCampaign],
    ['unschedule', UnscheduleCampaign],
    ['end', EndCampaign],
    ['delete', DeleteCampaign],
    ['promotions', SetCampaignPromotions],
    ['links', ViewCampaignLinks],
    ['link-create', CreateCampaignLink],
    ['link-edit', EditCampaignLink],
    ['link-remove', RemoveCampaignLink],
    ['partner-add', AddCampaignPartner],
    ['partner-rename', RenameCampaignPartner],
    ['partner-remove', RemoveCampaignPartner],
    ['open', OpenCampaignLink],
    ['counting', ViewLinkCounting],
    ['content', SetCampaignContent],
    ['popup-campaigns', ViewPopupCampaigns],
    ['slide-campaigns', ViewSlideCampaigns],
    ['showcase-campaigns', ViewShowcaseCampaigns],
  ] as const;

  let session: Record<string, string>;
  beforeEach(async () => {
    fakes.reset();
    calls = [];
    ({ app } = await apps.get('stubbed', {
      panelOrigins: true,
      override: (builder) =>
        USE_CASES.reduce(
          (b, [name, type]) => b.overrideProvider(type as never).useValue(stub(name)),
          fakes
            .override(builder)
            .overrideProvider(CLOCK)
            .useValue(current(() => clock)),
        ),
    }));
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
    const issued = tokens.issue();
    void fakes.sessionRepository.add(
      testMarketContext(code, PLATFORM_TENANT_ID),
      openSession({
        id: id<'Session'>(0xf102),
        marketId,
        accountId: ADMIN,
        population: 'admin',
        sellerId: null,
        transport: 'cookie',
        lifetime: { idleTimeoutSeconds: 3600, absoluteLifetimeSeconds: 7200 },
        now: clock.now(),
      }),
      issued.tokenHash,
    );
    session = {
      cookie: `__Host-session-admin-${code}=${issued.token}`,
      'x-csrf-token': csrfTokenFor(issued.token),
    };
  });
  afterAll(() => apps.close());

  const call = (
    method: 'get' | 'post' | 'put' | 'patch' | 'delete',
    path: string,
    payload?: object,
    headers = session,
  ) => {
    const req = request(app!.getHttpServer())
      [method](path)
      .set({ 'x-market-id': code, ...panelHeaders(code, 'admin'), ...headers });
    return payload === undefined ? req : req.send(payload);
  };

  const RECORD: CampaignRecord = {
    id: CAMPAIGN,
    name: 'Ramadan 2027',
    goal: 'REPEAT_ORDERS',
    kind: 'PLATFORM',
    occasion: { key: 'ramadan', year: 2027 },
    startsAt: Temporal.Instant.from('2027-02-07T14:00:00Z'),
    endsAt: Temporal.Instant.from('2027-03-10T14:00:00Z'),
    budgetMinor: 200000n,
    currency: 'AUD',
    zones: [],
    status: 'PLANNED',
    spend: { minor: 160000n, level: 'NEAR', checkedAt: START },
    version: 3,
    createdByAccountId: ADMIN,
    createdAt: START,
    updatedAt: START,
  };
  const BODY = {
    id: CAMPAIGN,
    name: 'Ramadan 2027',
    goal: 'REPEAT_ORDERS',
    kind: 'PLATFORM',
    occasion: { key: 'ramadan', year: 2027 },
    state: 'SCHEDULED',
    startsAt: '2027-02-07T14:00:00Z',
    endsAt: '2027-03-10T14:00:00Z',
    budgetMinor: '200000',
    spentMinor: '160000',
    budgetLevel: 'NEAR',
    spentCheckedAt: START.toString(),
    currency: 'AUD',
    zones: [],
    version: 3,
    createdAt: START.toString(),
    updatedAt: START.toString(),
  };
  const TERMS = {
    name: 'Ramadan 2027',
    goal: 'REPEAT_ORDERS',
    kind: 'PLATFORM',
    startsAt: BODY.startsAt,
    endsAt: BODY.endsAt,
    budgetMinor: '200000',
  };

  it('passes each change to its use case with the version, and answers the campaign', async () => {
    next = ok(RECORD);
    const version = { expectedVersion: 2 };
    const sent = [
      await call('post', `${BASE}/campaigns`, TERMS),
      await call('patch', ONE, { ...TERMS, ...version }),
      await call('post', `${ONE}/schedule`, version),
      await call('post', `${ONE}/unschedule`, version),
      await call('post', `${ONE}/end`, version),
      await call('put', `${ONE}/promotions`, { ...version, promotionIds: [PROMOTION] }),
      await call('put', `${ONE}/content`, { ...version, content: [PAGE] }),
      await call('delete', `${ONE}?expectedVersion=2`),
    ];
    expect(sent.map((one) => one.status)).toEqual([201, 200, 200, 200, 200, 200, 200, 204]);
    for (const one of sent) expect(one.headers['cache-control']).toBe('no-store');
    for (const one of sent.slice(0, 7)) expect(one.body).toEqual(BODY);
    const on = { campaignId: CAMPAIGN, ...version };
    expect(calls.map(({ name, input }) => [name, input])).toEqual([
      ['create', { terms: TERMS }],
      ['edit', { ...on, terms: TERMS }],
      ['schedule', on],
      ['unschedule', on],
      ['end', on],
      ['promotions', { ...on, promotionIds: [PROMOTION] }],
      ['content', { ...on, content: [PAGE] }],
      ['delete', on],
    ]);
  });

  it('refuses a change without the CSRF token, a stray field and a body that is not JSON', async () => {
    next = ok(RECORD);
    const { cookie } = session;
    const changes = [
      ['post', `${BASE}/campaigns`],
      ['patch', ONE],
      ['post', `${ONE}/schedule`],
      ['post', `${ONE}/unschedule`],
      ['post', `${ONE}/end`],
      ['put', `${ONE}/promotions`],
      ['put', `${ONE}/content`],
      ['put', `${BASE}/occasions/ramadan/2027`],
      ['post', `${BASE}/occasions`],
      ['patch', `${BASE}/occasions/ramadan`],
      ['post', `${ONE}/links`],
      ['patch', `${BASE}/campaign-links/${CAMPAIGN}`],
      ['post', `${ONE}/partners`],
      ['patch', `${BASE}/campaign-partners/${CAMPAIGN}`],
    ] as const;
    for (const [method, path] of changes) {
      expect((await call(method, path, {}, { cookie: cookie! })).status).toBe(403);
      const stray = await call(method, path, { status: 'PLANNED' });
      expect(stray.status).toBe(400);
      expect(stray.body).toMatchObject({
        details: { fields: [{ path: 'status', code: 'unknown-field' }] },
      });
    }
    expect(
      (await call('delete', `${ONE}?expectedVersion=2`, undefined, { cookie: cookie! })).status,
    ).toBe(403);
    expect((await call('delete', `${ONE}?version=2`)).status).toBe(400);
    const text = await call('post', `${BASE}/campaigns`)
      .set('content-type', 'text/plain')
      .send('x');
    expect(text.status).toBe(415);
    expect(calls).toEqual([]);
  });

  it('manages links and partner codes, and answers them without who made them', async () => {
    const common = { version: 1, createdByAccountId: ADMIN, createdAt: START, updatedAt: START };
    const link = { id: LINK, campaignId: CAMPAIGN, slug: 'eid-bread', ...LINK_TERMS, ...common };
    const partner = { id: PARTNER, campaignId: CAMPAIGN, promotionId: PROMOTION, name: 'Cook' };
    const linkBody = { id: LINK, slug: 'eid-bread', ...LINK_TERMS, version: 1, ...CREATED };
    const partnerBody = {
      id: PARTNER,
      promotionId: PROMOTION,
      name: 'Cook',
      version: 1,
      ...CREATED,
    };
    const oneLink = `${BASE}/campaign-links/${LINK}`;
    const onePartner = `${BASE}/campaign-partners/${PARTNER}`;
    const { label, path } = LINK_TERMS;
    const version = { expectedVersion: 1 };

    next = ok(link);
    const made = await call('post', `${ONE}/links`, { slug: 'eid-bread', label, path });
    const edited = await call('patch', oneLink, { ...LINK_TERMS, ...version });
    expect([made.status, made.body]).toEqual([201, linkBody]);
    expect([edited.status, edited.body]).toEqual([200, linkBody]);
    next = ok({ ...partner, ...common });
    const added = await call('post', `${ONE}/partners`, { promotionId: PROMOTION, name: 'Cook' });
    const renamed = await call('patch', onePartner, { ...version, name: 'Cook' });
    expect([added.status, added.body]).toEqual([201, partnerBody]);
    expect([renamed.status, renamed.body]).toEqual([200, partnerBody]);
    next = ok({ id: LINK });
    expect((await call('delete', `${oneLink}?expectedVersion=1`)).status).toBe(204);
    expect((await call('delete', `${onePartner}?expectedVersion=1`)).status).toBe(204);
    expect(calls.map(({ name, input }) => [name, input])).toEqual([
      ['link-create', { campaignId: CAMPAIGN, slug: 'eid-bread', label, path }],
      ['link-edit', { linkId: LINK, ...version, ...LINK_TERMS }],
      ['partner-add', { campaignId: CAMPAIGN, promotionId: PROMOTION, name: 'Cook' }],
      ['partner-rename', { partnerId: PARTNER, ...version, name: 'Cook' }],
      ['link-remove', { linkId: LINK, ...version }],
      ['partner-remove', { partnerId: PARTNER, ...version }],
    ]);

    const offer = { name: 'Cook code', code: 'COOK10', status: 'ACTIVE' };
    next = ok({
      counting: true,
      links: [{ link, opens: 12 }],
      offersState: 'read',
      partners: [
        { partner: { ...partner, ...common }, inCampaign: true, offer },
        { partner: { ...partner, ...common }, inCampaign: false, offer: null },
      ],
    });
    const shown = await call('get', `${ONE}/links`);
    expect(shown.headers['cache-control']).toBe('no-store');
    expect(shown.body).toEqual({
      counting: true,
      links: [{ ...linkBody, opens: 12 }],
      offersState: 'read',
      partners: [
        {
          ...partnerBody,
          inCampaign: true,
          code: 'COOK10',
          promotionName: 'Cook code',
          promotionStatus: 'ACTIVE',
        },
        {
          ...partnerBody,
          inCampaign: false,
          code: null,
          promotionName: null,
          promotionStatus: null,
        },
      ],
    });
  });

  it('opens a link for anyone, reads no session, sets no cookie and passes Sec-GPC on', async () => {
    const open = (payload: object, headers: Record<string, string> = {}) =>
      request(app!.getHttpServer())
        .post('/marketing/campaign-links/open')
        .set({ 'x-market-id': code, ...headers })
        .send(payload);
    next = ok({ path: '/offers', counts: true });
    const answered = await open({ slug: 'eid-bread', count: true });
    expect([answered.status, answered.body]).toEqual([200, { path: '/offers', counts: true }]);
    expect(answered.headers['cache-control']).toBe('no-store');
    expect(answered.headers['set-cookie']).toBeUndefined();
    await open({ slug: 'eid-bread', count: true }, { ...session, 'sec-gpc': '1' });
    const input = { slug: 'eid-bread', count: true };
    expect(calls).toEqual([
      { name: 'open', input: { ...input, globalPrivacyControl: false }, actor: 'anonymous' },
      { name: 'open', input: { ...input, globalPrivacyControl: true }, actor: 'anonymous' },
    ]);
    expect((await open({ ...input, visitor: 'x' })).status).toBe(400);
    next = err({ code: 'marketing.not-found' });
    expect((await open(input)).status).toBe(404);
  });

  it('tells anyone whether the Market counts links, and nothing else', async () => {
    next = ok({ counting: true });
    const answered = await request(app!.getHttpServer())
      .get('/marketing/campaign-links/counting')
      .set({ 'x-market-id': code, ...session });
    expect([answered.status, answered.body]).toEqual([200, { counting: true }]);
    expect(answered.headers['set-cookie']).toBeUndefined();
    expect(calls).toEqual([{ name: 'counting', input: undefined, actor: 'anonymous' }]);
  });

  it('answers each refusal with its status and only codes, fields or the action', async () => {
    const schedule = async (error: object) => {
      next = err(error);
      const response = await call('post', `${ONE}/schedule`, { expectedVersion: 1 });
      return [response.status, response.body as unknown];
    };
    for (const [refused, status] of Object.entries(MARKETING_STATUS)) {
      if (!refused.startsWith('marketing.')) continue;
      expect(await schedule({ code: refused })).toEqual([
        status,
        { statusCode: status, code: refused },
      ]);
    }
    const actionKey = 'marketing.campaign-budget.approve';
    expect(await schedule({ code: 'second-factor.required', actionKey })).toEqual([
      403,
      { statusCode: 403, code: 'second-factor.required', details: { actionKey } },
    ]);
    const fields = [{ path: 'endsAt', code: 'in-past' }];
    expect(await schedule({ code: 'validation.failed', fields })).toEqual([
      400,
      { statusCode: 400, code: 'validation.failed', details: { fields } },
    ]);
    expect((await schedule({ code: 'access.denied' }))[0]).toBe(403);
    expect(await schedule({ code: 'marketing.new-code' })).toEqual([
      500,
      { statusCode: 500, code: 'internal' },
    ]);
  });

  it('answers a campaign with its offers, or with why they are not shown', async () => {
    const details = { campaign: RECORD, state: 'SCHEDULED', occasion: { name: 'Ramadan' } };
    const offer = {
      id: PROMOTION,
      name: 'Free delivery',
      type: 'FREE_SHIPPING',
      code: null,
      funding: 'PLATFORM',
      platformOwned: true,
      platformKept: false,
      status: 'PAUSED',
      startsAt: START,
      endsAt: null,
      testMode: true,
      joinedSellers: 0,
      currency: 'AUD',
      budgetMinor: 50000n,
      spentMinor: 1200n,
      platformSpentMinor: 1000n,
    };
    const items = [{ promotionId: PROMOTION, offer, countedMinor: 700n, issues: ['paused'] }];
    const read = { state: 'read', items, notReady: 1 };
    const facts = {
      ...PAGE,
      slideId: null,
      name: 'Ramadan page',
      detail: '/l/ramadan',
      status: 'draft',
      startsAt: START,
      endsAt: null,
      placed: true,
      areas: null,
    };
    const gone = { kind: 'POPUP', id: PROMOTION, slideId: null };
    const content = {
      items: [
        {
          ...PAGE,
          slideId: null,
          state: 'read',
          content: facts,
          issues: ['not-published'],
          hidden: false,
        },
        { ...gone, state: 'denied', content: null, issues: [], hidden: true },
      ],
      notReady: 1,
      byCampaignDates: true,
    };
    next = ok({ ...details, parts: read, content });
    const shown = await call('get', ONE);
    expect(shown.status).toBe(200);
    expect(shown.body).toMatchObject({
      ...BODY,
      occasionName: 'Ramadan',
      offers: {
        state: 'read',
        count: 1,
        notReady: 1,
        items: [
          {
            promotionId: PROMOTION,
            offer: { name: 'Free delivery', budgetMinor: '50000', spentMinor: '1200' },
            countedMinor: '700',
            issues: ['paused'],
          },
        ],
      },
      content: {
        notReady: 1,
        byCampaignDates: true,
        items: [
          {
            ...PAGE,
            slideId: null,
            state: 'read',
            content: {
              name: 'Ramadan page',
              detail: '/l/ramadan',
              status: 'draft',
              startsAt: START.toString(),
              endsAt: null,
              areas: null,
            },
            issues: ['not-published'],
            hidden: false,
          },
          { ...gone, state: 'denied', content: null, issues: [], hidden: true },
        ],
      },
    });
    next = ok({ ...details, occasion: null, parts: { state: 'off', count: 2 }, content });
    expect((await call('get', ONE)).body).toMatchObject({
      occasionName: null,
      offers: { state: 'off', count: 2, notReady: null, items: [] },
    });
  });

  it('answers the campaigns that decide when a popup, slide or showcase shows', async () => {
    const [one, two] = [id<'CampaignContent'>(0xc001), id<'CampaignContent'>(0xc002)];
    const { name, startsAt, endsAt } = RECORD;
    const holder = { id: CAMPAIGN, name, startsAt, endsAt, state: 'SCHEDULED' };
    next = ok({ byCampaignDates: true, items: [{ id: one, hidden: true, campaigns: [holder] }] });
    const path = `${BASE}/content-campaigns`;
    for (const kind of ['POPUP', 'SLIDE', 'SHOWCASE']) {
      const answer = await call('get', `${path}?kind=${kind}&ids=${one},${two}`);
      expect(answer.status).toBe(200);
      expect(answer.headers['cache-control']).toBe('no-store');
      expect(answer.body).toEqual({
        byCampaignDates: true,
        items: [
          {
            id: one,
            hidden: true,
            campaigns: [{ ...holder, startsAt: BODY.startsAt, endsAt: BODY.endsAt }],
          },
        ],
      });
      expect(calls.at(-1)).toMatchObject({
        name: `${kind.toLowerCase()}-campaigns`,
        input: { ids: [one, two] },
      });
    }
    calls = [];
    for (const query of [`kind=PAGE&ids=${one}`, `ids=${one}`, `kind=POPUP&ids=${one}&q=x`]) {
      expect((await call('get', `${path}?${query}`)).status).toBe(400);
    }
    expect(calls).toEqual([]);
    next = err({ code: 'access.unauthenticated' });
    const anonymous = await call('get', `${path}?kind=POPUP&ids=${one}`, undefined, {});
    expect(anonymous.status).toBe(401);
    expect(calls.map((made) => made.actor)).toEqual(['anonymous']);
  });

  it('answers the list, the counts and the file', async () => {
    const row = { campaign: RECORD, state: 'SCHEDULED', occasionName: null, promotionCount: 2 };
    const page = { page: 1, pageSize: 25, paging: 'pages', hasNext: false, total: 1 };
    next = ok({ ...page, items: [row], view: 'all' });
    const list = await call('get', `${BASE}/campaign-list?q=ram&sort=name`);
    expect(list.body).toEqual({
      ...page,
      view: 'all',
      items: [{ ...BODY, occasionName: null, promotionCount: 2 }],
    });
    expect(calls.at(-1)).toMatchObject({
      name: 'list',
      input: { query: { q: 'ram', sort: 'name' } },
    });
    const counts = { all: 1, draft: 0, scheduled: 1, running: 0, ended: 0 };
    next = ok(counts);
    expect((await call('get', `${BASE}/campaign-list/counts`)).body).toEqual({ counts });
    async function* chunks() {
      yield await Promise.resolve('Campaign ID,Name\r\n');
    }
    next = ok({ filename: 'campaigns-2026-12-24.csv', contentType: 'text/csv', chunks: chunks() });
    const file = await call('get', `${BASE}/campaign-list/export?format=csv`);
    expect(file.text).toBe('Campaign ID,Name\r\n');
    expect(file.headers['content-disposition']).toBe(
      'attachment; filename="campaigns-2026-12-24.csv"',
    );
    expect(file.headers['cache-control']).toBe('no-store');
  });

  it('answers the form options, the calendar and the confirmed dates', async () => {
    const occasion = {
      key: 'ramadan',
      name: 'Ramadan',
      when: 'It moves each year',
      categories: ['Dates'],
      leadWeeks: 6,
      suggestedText: 'Dates and bread.',
    };
    next = ok({
      currency: 'AUD',
      timeZone: 'UTC',
      budgetStepUpMinor: 5n,
      occasions: [occasion],
      earlierOccasions: [],
    });
    expect((await call('get', `${BASE}/campaigns/form-options`)).body).toEqual({
      currency: 'AUD',
      timeZone: 'UTC',
      budgetStepUpMinor: '5',
      occasions: [occasion],
      earlierOccasions: [],
    });
    const day = (text: string) => Temporal.PlainDate.from(text);
    const dates = {
      startsOn: day('2027-02-08'),
      endsOn: day('2027-03-10'),
      prepareFrom: day('2026-12-28'),
    };
    next = ok({
      from: day('2027-02-01'),
      to: day('2027-02-28'),
      timeZone: 'UTC',
      campaigns: [{ campaign: RECORD, state: 'SCHEDULED' }],
      truncated: false,
      occasions: [
        { occasion, year: 2027, dates },
        { occasion, year: 2028, dates: null },
      ],
    });
    const calendar = await call('get', `${BASE}/calendar?from=2027-02-01&to=2027-02-28`);
    expect(calendar.body).toEqual({
      from: '2027-02-01',
      to: '2027-02-28',
      timeZone: 'UTC',
      campaigns: [BODY],
      truncated: false,
      occasions: [
        {
          ...occasion,
          year: 2027,
          startsOn: '2027-02-08',
          endsOn: '2027-03-10',
          prepareFrom: '2026-12-28',
        },
        { ...occasion, year: 2028, startsOn: null, endsOn: null, prepareFrom: null },
      ],
    });
    expect((await call('get', `${BASE}/calendar?month=2`)).status).toBe(400);
    next = ok({ key: 'ramadan', year: 2027, ...dates });
    const body = { startsOn: '2027-02-08', endsOn: '2027-03-10' };
    const confirmed = await call('put', `${BASE}/occasions/ramadan/2027`, body);
    expect(confirmed.body).toEqual({ key: 'ramadan', year: 2027, ...body });
    expect(calls.at(-1)).toMatchObject({
      name: 'confirm',
      input: { key: 'ramadan', year: 2027, ...body },
    });
  });

  it('reads, adds, changes and removes the occasions of the Market', async () => {
    const terms = {
      name: 'Mother’s Day',
      when: 'Second Sunday of May',
      categories: ['Gifts'],
      leadWeeks: 3,
      suggestedText: '',
      shown: true,
    };
    const key = 'mother-s-day';
    const occasion = { key, ...terms, overBy: '05-20', removed: false, version: 2 };
    const body = { key, ...terms, version: 2 };
    const day = Temporal.PlainDate.from('2027-05-09');
    next = ok({
      year: 2027,
      occasions: [
        { occasion, campaigns: 1, dates: { startsOn: day, endsOn: day } },
        { occasion, campaigns: 0, dates: null },
      ],
    });
    const page = await call('get', `${BASE}/occasions?year=2027`);
    expect(page.headers['cache-control']).toBe('no-store');
    expect(page.body).toEqual({
      year: 2027,
      occasions: [
        { ...body, campaigns: 1, startsOn: '2027-05-09', endsOn: '2027-05-09' },
        { ...body, campaigns: 0, startsOn: null, endsOn: null },
      ],
    });
    expect((await call('get', `${BASE}/occasions?month=5`)).status).toBe(400);

    next = ok(occasion);
    const dates = { year: 2027, startsOn: '2027-05-09', endsOn: '2027-05-09' };
    const added = await call('post', `${BASE}/occasions`, { ...terms, dates });
    expect([added.status, added.body]).toEqual([201, body]);
    const one = `${BASE}/occasions/${key}`;
    const edited = await call('patch', one, { ...terms, expectedVersion: 0 });
    expect([edited.status, edited.body]).toEqual([200, body]);
    expect((await call('delete', `${one}?expectedVersion=0`)).status).toBe(204);
    expect((await call('delete', `${one}?version=0`)).status).toBe(400);
    const { cookie } = session;
    const bare = await call('delete', `${one}?expectedVersion=0`, undefined, { cookie: cookie! });
    expect(bare.status).toBe(403);
    expect(calls.map(({ name, input }) => [name, input])).toEqual([
      ['occasions', { year: 2027 }],
      ['occasion-add', { terms, dates }],
      ['occasion-edit', { key, expectedVersion: 0, terms, dates: undefined }],
      ['occasion-remove', { key, expectedVersion: 0 }],
    ]);
  });

  it('reaches the use case as anonymous without an admin session', async () => {
    next = err({ code: 'access.unauthenticated' });
    const response = await call('get', `${BASE}/campaign-list`, undefined, {});
    expect(response.status).toBe(401);
    expect(calls.map((one) => one.actor)).toEqual(['anonymous']);
  });
});
