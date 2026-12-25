import type { NestExpressApplication } from '@nestjs/platform-express';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock, testMarketContext } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import type { AccountState } from '../src/modules/identity/domain/account';
import { openSession } from '../src/modules/identity/domain/session';
import { RandomSessionTokens } from '../src/modules/identity/infrastructure/sessions/random-session-tokens';
import { ApproveCampaignEmail } from '../src/modules/marketing/application/use-cases/approve-campaign-email.use-case';
import { CountCampaignEmail } from '../src/modules/marketing/application/use-cases/count-campaign-email.use-case';
import { CreateCampaignEmail } from '../src/modules/marketing/application/use-cases/create-campaign-email.use-case';
import { DeleteCampaignEmail } from '../src/modules/marketing/application/use-cases/delete-campaign-email.use-case';
import { EditCampaignEmail } from '../src/modules/marketing/application/use-cases/edit-campaign-email.use-case';
import { ScheduleCampaignEmail } from '../src/modules/marketing/application/use-cases/schedule-campaign-email.use-case';
import { SendCampaignEmailSample } from '../src/modules/marketing/application/use-cases/send-campaign-email-sample.use-case';
import { StopCampaignEmail } from '../src/modules/marketing/application/use-cases/stop-campaign-email.use-case';
import { UnscheduleCampaignEmail } from '../src/modules/marketing/application/use-cases/unschedule-campaign-email.use-case';
import { ViewCampaignEmails } from '../src/modules/marketing/application/use-cases/view-campaign-emails.use-case';
import type { CampaignEmailRecord } from '../src/modules/marketing/domain/campaign-email';
import { csrfTokenFor } from '../src/platform/call-context/csrf';
import { CLOCK } from '../src/platform/clock/clock.module';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { current, SharedTestApps } from './support/shared-test-app';
import { panelHeaders, TEST_MARKETS } from './support/test-config';

// The routes of campaign emails over HTTP (marketing plan PR 5.3): the real guards and controller;
// the use cases are stubs. They run in test/db/marketing-campaign-emails.db-spec.ts.

const START = Temporal.Instant.from('2026-12-24T10:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId<T>(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value;
};
const ADMIN = id<'Account'>(0xa001);
const CAMPAIGN = id<'Campaign'>(0xca01);
const EMAIL = id<'CampaignEmail'>(0xe301);
const LINK = id<'CampaignLink'>(0xb001);
const ONE = `/marketing/admin/campaign-emails/${EMAIL}`;
const EMAILS = `/marketing/admin/campaigns/${CAMPAIGN}/emails`;
const fakes = new IdentityFakes();
const tokens = new RandomSessionTokens();

describe.each(TEST_MARKETS)('campaign emails over HTTP in market %s', (code) => {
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
    ['view', ViewCampaignEmails],
    ['create', CreateCampaignEmail],
    ['edit', EditCampaignEmail],
    ['delete', DeleteCampaignEmail],
    ['count', CountCampaignEmail],
    ['sample', SendCampaignEmailSample],
    ['schedule', ScheduleCampaignEmail],
    ['unschedule', UnscheduleCampaignEmail],
    ['approve', ApproveCampaignEmail],
    ['stop', StopCampaignEmail],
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
    method: 'get' | 'post' | 'patch' | 'delete',
    path: string,
    payload?: object,
    headers = session,
  ) => {
    const req = request(app!.getHttpServer())
      [method](path)
      .set({ 'x-market-id': code, ...panelHeaders(code, 'admin'), ...headers });
    return payload === undefined ? req : req.send(payload);
  };

  const TERMS = {
    channel: 'email' as const,
    kind: 'offers',
    texts: { en: { subject: 'S', heading: 'H', paragraphs: ['P'], button: 'B' } },
    linkId: LINK,
    groupId: null,
  };
  const RECORD: CampaignEmailRecord = {
    ...TERMS,
    kind: 'offers',
    id: EMAIL,
    campaignId: CAMPAIGN,
    status: 'DRAFT',
    version: 3,
    contentVersion: 2,
    count: { mode: 'live', contentVersion: 2, audience: 40, groupVersion: null, at: START },
    sample: { contentVersion: 1, linkPath: '/offers', at: START },
    sendAt: null,
    sendBy: null,
    audienceLimit: null,
    createdByAccountId: ADMIN,
    lastEditedByAccountId: ADMIN,
    scheduledByAccountId: null,
    approvedByAccountId: null,
    startedAt: null,
    finishedAt: null,
    halt: 'link-changed',
    cursor: null,
    progressAt: null,
    results: null,
    nextWorkAt: null,
    createdAt: START,
    updatedAt: START,
  };
  /** Who wrote, scheduled or approved it is not in the answer; the sample of old content neither. */
  const BODY = {
    ...TERMS,
    id: EMAIL,
    campaignId: CAMPAIGN,
    status: 'DRAFT',
    version: 3,
    audience: 40,
    countedAt: START.toString(),
    sampleAt: null,
    sendAt: null,
    sendBy: null,
    startedAt: null,
    finishedAt: null,
    halt: 'link-changed',
    updatedAt: START.toString(),
  };
  const VERSION = { expectedVersion: 3 };
  const SEND_AT = '2026-12-25T10:00:00Z';

  it('passes each change to its use case and answers the email', async () => {
    next = ok(RECORD);
    const sent = [
      await call('post', EMAILS, TERMS),
      await call('patch', ONE, { ...TERMS, ...VERSION }),
      await call('post', `${ONE}/schedule`, { ...VERSION, sendAt: SEND_AT }),
      await call('post', `${ONE}/unschedule`, VERSION),
      await call('post', `${ONE}/approve`, VERSION),
      await call('post', `${ONE}/stop`, {}),
    ];
    expect(sent.map((one) => one.status)).toEqual([201, 200, 200, 200, 200, 200]);
    for (const one of sent) {
      expect(one.body).toEqual(BODY);
      expect(one.headers['cache-control']).toBe('no-store');
    }
    next = ok({ id: EMAIL });
    const counted = await call('post', `${ONE}/count`, VERSION);
    const sampled = await call('post', `${ONE}/sample`, VERSION);
    expect([counted.status, counted.body]).toEqual([202, { id: EMAIL }]);
    expect([sampled.status, sampled.body]).toEqual([200, { id: EMAIL }]);
    expect((await call('delete', `${ONE}?expectedVersion=3`)).status).toBe(204);
    const on = { emailId: EMAIL, ...VERSION };
    expect(calls.map(({ name, input }) => [name, input])).toEqual([
      ['create', { campaignId: CAMPAIGN, ...TERMS }],
      ['edit', { ...on, ...TERMS }],
      ['schedule', { ...on, sendAt: SEND_AT }],
      ['unschedule', on],
      ['approve', on],
      ['stop', { emailId: EMAIL }],
      ['count', on],
      ['sample', on],
      ['delete', on],
    ]);
  });

  it('takes and answers a phone notification with its own texts', async () => {
    const push = {
      ...TERMS,
      channel: 'push' as const,
      texts: { en: { title: 'Fresh dates', body: 'From shops near you.' } },
    };
    next = ok({ ...RECORD, channel: push.channel, texts: push.texts });
    const made = await call('post', EMAILS, push);
    expect([made.status, made.body]).toEqual([201, { ...BODY, ...push }]);
    expect(calls).toEqual([
      { name: 'create', input: { campaignId: CAMPAIGN, ...push }, actor: 'authenticated' },
    ]);
  });

  it('refuses a change without the CSRF token and a stray field', async () => {
    next = ok(RECORD);
    const { cookie } = session;
    const changes = [
      ['post', EMAILS],
      ['patch', ONE],
      ...['count', 'sample', 'schedule', 'unschedule', 'approve', 'stop'].map(
        (step) => ['post', `${ONE}/${step}`] as const,
      ),
    ] as const;
    for (const [method, path] of changes) {
      expect((await call(method, path, {}, { cookie: cookie! })).status).toBe(403);
      expect((await call(method, path, { status: 'SENDING' })).status).toBe(400);
    }
    expect(
      (await call('delete', `${ONE}?expectedVersion=3`, undefined, { cookie: cookie! })).status,
    ).toBe(403);
    expect(calls).toEqual([]);
  });

  it('answers the emails of a campaign in numbers, never who got one', async () => {
    const recipients = {
      TAKEN: 1,
      SENT: 30,
      HELD_OUT: 2,
      WEEKLY_LIMIT: 3,
      NO_CONSENT: 4,
      NO_ADDRESS: 5,
      FAILED: 6,
    };
    next = ok({
      mode: 'live',
      pushMode: 'test',
      languages: ['en', 'fa'],
      approvalAbove: 1000,
      holdOutBps: 500,
      linkCounting: false,
      emails: [{ email: RECORD, recipients, blockers: ['no-sample'], approvable: false }],
    });
    const shown = await call('get', EMAILS);
    expect(shown.headers['cache-control']).toBe('no-store');
    expect(shown.body).toEqual({
      mode: 'live',
      pushMode: 'test',
      languages: ['en', 'fa'],
      approvalAbove: 1000,
      holdOutBps: 500,
      linkCounting: false,
      emails: [
        {
          ...BODY,
          recipients: {
            sent: 30,
            heldOut: 2,
            weeklyLimit: 3,
            noConsent: 4,
            noAddress: 5,
            failed: 6,
            uncertain: 1,
          },
          blockers: ['no-sample'],
          approvable: false,
        },
      ],
    });
  });

  it('answers what is missing, the action a code is for, and 401 without a session', async () => {
    next = err({ code: 'marketing.email-not-ready', reasons: ['no-sample'] });
    const schedule = () => call('post', `${ONE}/schedule`, { ...VERSION, sendAt: SEND_AT });
    expect((await schedule()).body).toEqual({
      statusCode: 409,
      code: 'marketing.email-not-ready',
      details: { reasons: ['no-sample'] },
    });
    const actionKey = 'marketing.campaign-email.send';
    next = err({ code: 'second-factor.required', actionKey });
    expect((await schedule()).body).toMatchObject({ statusCode: 403, details: { actionKey } });
    next = err({ code: 'access.unauthenticated' });
    expect((await call('get', EMAILS, undefined, {})).status).toBe(401);
    expect(calls.at(-1)!.actor).toBe('anonymous');
  });
});
