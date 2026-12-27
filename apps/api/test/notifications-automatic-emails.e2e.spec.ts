import type { NestExpressApplication } from '@nestjs/platform-express';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock, testMarketContext } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import type { AccountState } from '../src/modules/identity/domain/account';
import { openSession } from '../src/modules/identity/domain/session';
import { RandomSessionTokens } from '../src/modules/identity/infrastructure/sessions/random-session-tokens';
import { ChangeAutomaticMailTimes } from '../src/modules/notifications/application/use-cases/change-automatic-mail-times.use-case';
import { SwitchAutomaticMail } from '../src/modules/notifications/application/use-cases/switch-automatic-mail.use-case';
import { ViewAutomaticMails } from '../src/modules/notifications/application/use-cases/view-automatic-mails.use-case';
import { csrfTokenFor } from '../src/platform/call-context/csrf';
import { CLOCK } from '../src/platform/clock/clock.module';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { current, SharedTestApps } from './support/shared-test-app';
import { panelHeaders, TEST_MARKETS } from './support/test-config';

// The admin routes of the automatic emails over HTTP (marketing plan PR 5.4): the real guards and
// controller; the use cases are stubs. They run in automatic-mail-switch.spec.ts.

const START = Temporal.Instant.from('2026-12-24T10:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId<T>(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value;
};
const ADMIN = id<'Account'>(0xa001);
const MAILS = '/notifications/admin/automatic-emails';
const fakes = new IdentityFakes();
const tokens = new RandomSessionTokens();

describe.each(TEST_MARKETS)('automatic emails over HTTP in market %s', (code) => {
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
    ['view', ViewAutomaticMails],
    ['switch', SwitchAutomaticMail],
    ['times', ChangeAutomaticMailTimes],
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

  const call = (method: 'get' | 'put', path: string, payload?: object, headers = session) => {
    const req = request(app!.getHttpServer())
      [method](path)
      .set({ 'x-market-id': code, ...panelHeaders(code, 'admin'), ...headers });
    return payload === undefined ? req : req.send(payload);
  };

  const CHANGE = { isOn: true, expectedVersion: 0 };

  it('answers the messages in numbers, and passes a switch to its use case', async () => {
    const at = START;
    const lastChanged = { at, byDisplayName: 'Ada', byKind: 'member' };
    const view = { mode: 'live', senderReady: true, holdOutBps: 500, days: 30 };
    const one = { message: 'welcome', isOn: true, version: 1 };
    const times = { startHours: 3, stopHours: null, version: 1, reason: 'why', lastChanged };
    const counts = { sent: 3, taken: 1 };
    next = ok({ ...view, messages: [{ ...one, lastChanged, times, counts }] });
    const shown = await call('get', MAILS);
    expect(shown.headers['cache-control']).toBe('no-store');
    expect(shown.body).toEqual({
      ...view,
      messages: [
        {
          ...one,
          lastChanged: { ...lastChanged, at: at.toString() },
          times: {
            ...times,
            lastChanged: { ...lastChanged, at: at.toString() },
            minHours: 1,
            maxHours: 72,
          },
          counts: {
            sent: 3,
            heldOut: 0,
            weeklyLimit: 0,
            noConsent: 0,
            noAddress: 0,
            failed: 0,
            uncertain: 1,
          },
        },
      ],
    });
    next = ok({ isOn: true, version: 1 });
    const changed = await call('put', `${MAILS}/welcome`, CHANGE);
    expect([changed.status, changed.body]).toEqual([200, { isOn: true, version: 1 }]);
    expect(calls.at(-1)).toMatchObject({
      name: 'switch',
      input: { message: 'welcome', ...CHANGE },
    });
  });

  it('passes new times to their use case, and takes no other field', async () => {
    const path = `${MAILS}/coupon-ending/times`;
    const body = { startHours: 96, stopHours: 24, reason: 'because of it', expectedVersion: 0 };
    next = ok({ startHours: 96, stopHours: 24, version: 1, reason: 'x', lastChanged: null });
    const changed = await call('put', path, body);
    expect([changed.status, changed.body]).toEqual([
      200,
      { startHours: 96, stopHours: 24, version: 1, reason: 'x', lastChanged: null },
    ]);
    expect(calls).toMatchObject([
      { name: 'times', input: { message: 'coupon-ending', ...body }, actor: 'authenticated' },
    ]);
    expect((await call('put', path, { ...body, notBefore: null })).status).toBe(400);
    expect((await call('put', path, body, { cookie: session.cookie! })).status).toBe(403);
    expect(calls).toHaveLength(1);
  });

  it('refuses a change without the CSRF token, a stray field and a caller without a session', async () => {
    next = ok({ isOn: true, version: 1 });
    const { cookie } = session;
    const path = `${MAILS}/welcome`;
    expect((await call('put', path, CHANGE, { cookie: cookie! })).status).toBe(403);
    expect((await call('put', path, { ...CHANGE, mode: 'live' })).status).toBe(400);
    expect(calls).toEqual([]);
    next = err({ code: 'access.unauthenticated' });
    expect((await call('get', MAILS, undefined, {})).status).toBe(401);
    expect(calls.at(-1)!.actor).toBe('anonymous');
  });

  it('names the action a code is for, an unknown message and who switched it first', async () => {
    const actionKey = 'notifications.automatic-mail.switch-on';
    const put = () => call('put', `${MAILS}/welcome`, CHANGE);
    next = err({ code: 'second-factor.required', actionKey });
    expect((await put()).body).toMatchObject({ statusCode: 403, details: { actionKey } });
    next = err({ code: 'notifications.automatic-mail-not-found' });
    expect((await put()).status).toBe(404);
    next = err({
      code: 'notifications.conflict',
      lastChanged: { at: START, byDisplayName: 'Ada', byKind: 'member' },
    });
    expect((await put()).body).toMatchObject({
      statusCode: 409,
      details: { lastChanged: { byDisplayName: 'Ada' } },
    });
  });
});
