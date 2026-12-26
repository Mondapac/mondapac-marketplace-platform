import type { NestExpressApplication } from '@nestjs/platform-express';
import { parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import { LIVE_POPUP_VERSION } from '../src/modules/engagement/application/ports/live-popup';
import { SIGN_UP_COUNT_REPOSITORY } from '../src/modules/engagement/application/ports/sign-up-count.repository';
import { FakeLivePopup } from '../src/modules/engagement/application/testing/in-memory-popup-counts';
import { InMemorySignUpCounts } from '../src/modules/engagement/application/testing/in-memory-sign-up-counts';
import { SIGN_UP_ARMS } from '../src/modules/engagement/domain/sign-up-count';
import { SIGN_UP_ARMS as IDENTITY_ARMS } from '../src/modules/identity/domain/sign-up-source';
import { CLOCK } from '../src/platform/clock/clock.module';
import { IdentityFakes } from './support/identity-fakes';
import { createTestApp, type LogLine } from './support/test-app';
import { TEST_MARKETS } from './support/test-config';

// The steps of the guest sign-up popup over HTTP (guest sign-up PR 1.2) with the real guards,
// controller and use case (the store and storefront's live popup in memory): 204 with `no-store`
// whether counted or skipped, no session or cookie read or set, `Sec-GPC: 1` counts nothing, a closed
// body, and nothing of the body logged.

const parsed = parseId('01990000-0000-7000-8000-0000000000d1');
if (!parsed.ok) throw new Error('bad id');
const FORM = parsed.value as Id<'StorefrontPopup'>;
const PATH = '/engagement/sign-up-steps';
const fakes = new IdentityFakes();
const body = (over: Record<string, unknown> = {}) => ({
  popupId: FORM,
  versionNo: 2,
  arm: 'B',
  device: 'phone',
  step: 'code-requested',
  ...over,
});

// The two modules may not import each other, so each holds the list.
it('has the same groups in engagement and identity', () => {
  expect(SIGN_UP_ARMS).toEqual(IDENTITY_ARMS);
});

describe.each(TEST_MARKETS)('sign-up steps over HTTP in market %s', (code) => {
  let app: NestExpressApplication;
  let logLines: LogLine[];
  let counts: InMemorySignUpCounts;
  const post = (sent: object, headers: Record<string, string> = {}) =>
    request(app.getHttpServer())
      .post(PATH)
      .set({ 'x-market-id': code, ...headers })
      .send(sent);

  beforeEach(async () => {
    fakes.reset();
    counts = new InMemorySignUpCounts();
    const live = new FakeLivePopup();
    live.serve(code, FORM, 2);
    live.signUpForms.add(FORM);
    ({ app, logLines } = await createTestApp({
      override: (builder) =>
        fakes
          .override(builder)
          .overrideProvider(CLOCK)
          .useValue(new FixedClock(Temporal.Instant.from('2026-12-25T09:00:00Z')))
          .overrideProvider(SIGN_UP_COUNT_REPOSITORY)
          .useValue(counts)
          .overrideProvider(LIVE_POPUP_VERSION)
          .useValue(live),
    }));
  });
  afterEach(() => app.close());

  it('counts a step, skips the rest alike, and refuses a malformed body', async () => {
    const counted = await post(body(), {
      cookie: `__Host-session-customer-${code}=abc`,
      'user-agent': 'Probe/1.0',
    });
    const skipped = await post(body({ versionNo: 1 }));
    const quiet = await post(body(), { 'sec-gpc': '1' });
    for (const response of [counted, skipped, quiet]) {
      expect(response.status).toBe(204);
      expect(response.text).toBe('');
      expect(response.headers['cache-control']).toBe('no-store');
      expect(response.headers['set-cookie']).toBeUndefined();
    }
    expect(Object.fromEntries(counts.counts)).toEqual({
      [`${code}|2026-12-25|B|phone|code-requested`]: 1,
    });

    for (const wrong of [
      body({ email: 'secret-value' }),
      body({ arm: 'secret-value' }),
      [body()],
    ]) {
      const refused = await post(wrong);
      expect(refused.status).toBe(400);
      expect(refused.headers['cache-control']).toBe('no-store');
      expect(JSON.stringify(refused.body)).not.toContain('secret-value');
    }
    expect(counts.counts.size).toBe(1);
    expect(JSON.stringify(logLines)).not.toContain(FORM);
    expect(JSON.stringify(logLines)).not.toContain('secret-value');
  });
});
