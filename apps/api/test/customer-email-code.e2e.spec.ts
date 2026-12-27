import type { NestExpressApplication } from '@nestjs/platform-express';
import { Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import { SendEmailSignInCodeMail } from '../src/modules/identity/application/use-cases/send-email-sign-in-code-mail.use-case';
import type { AccountState } from '../src/modules/identity/domain/account';
import {
  popupHourlyCap,
  type EmailCodePolicy,
} from '../src/modules/identity/domain/email-sign-in-code';
import { MarketConfigIdentityPolicy } from '../src/modules/identity/infrastructure/market-config-identity-policy';
import { CLOCK } from '../src/platform/clock/clock.module';
import { loadMarketConfigs } from '../src/platform/market-config/market-config';
import { MarketRegistry } from '../src/platform/market-config/market-registry';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import {
  RATE_LIMIT_COUNTERS,
  type RateLimitCounters,
} from '../src/platform/rate-limit/rate-limit-counters';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { logsContain, loggedText } from './support/log-text';
import { current, SharedTestApps } from './support/shared-test-app';
import type { LogLine } from './support/test-app';
import {
  panelHeaders,
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
  TEST_MARKETS,
} from './support/test-config';

// Sign-in with an emailed code over HTTP (buyer sign-in redesign phase 1, design v3 sections 3
// and 8): the real guards, controllers, use cases and code secrets, with identity's database
// ports and the mail transport as in-memory fakes and a fixed clock, for both Market fixtures
// (AU, and the synthetic ZZ with its own lifetimes and limits). The PostgreSQL statements are in
// test/db/email-sign-in-codes.db-spec.ts.

const START = Temporal.Instant.from('2026-12-04T01:00:00Z');
const EXISTING = 'Shopper@Example.com';
const NEW = 'New.Buyer@Example.com';
const PASSWORD = 'correct horse battery staple';
const CAP_EVENT = 'identity.email-code-cap-alerted.v1';
const CODE_EVENT = 'identity.email-sign-in-code-requested.v1';
const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const policyOf = (code: string): EmailCodePolicy =>
  new MarketConfigIdentityPolicy(markets).emailCodePolicy(
    testMarketContext(code, PLATFORM_TENANT_ID),
  )!;

const fakes = new IdentityFakes();
let clock: FixedClock;
let deliveries = 0;
/** Route counters that never count: the per-origin route limit is tested in rate-limit specs. */
const UNLIMITED: RateLimitCounters = {
  consume: () => Promise.resolve({ count: 0, msBeforeNext: 0 }),
  giveBack: () => Promise.resolve(),
};

/** The `name=value` and the whole line of every Set-Cookie, by name. */
const cookiesOf = (setCookie: unknown): Record<string, { pair: string; line: string }> => {
  if (setCookie === undefined) return {};
  const lines = Array.isArray(setCookie) ? (setCookie as string[]) : [setCookie as string];
  return Object.fromEntries(
    lines.map((line) => {
      const pair = line.split(';', 1)[0]!;
      return [pair.split('=', 1)[0]!, { pair, line }];
    }),
  );
};

function seed(code: string, overrides: Partial<AccountState> = {}): Id<'Account'> {
  const id = `0199${code === 'AU' ? 'aaaa' : 'bbbb'}-0000-7000-8000-000000000001` as Id<'Account'>;
  fakes.seedAccount({
    id,
    marketId: code as AccountState['marketId'],
    population: 'customer',
    email: { typed: EXISTING, normalized: EXISTING.toLowerCase() },
    displayName: null,
    status: 'active',
    emailVerifiedAt: START,
    existingAccountNoticeAt: null,
    signedUpAt: START,
    createdAt: START,
    version: 1,
    credential: { passwordHash: fakeHashOf(PASSWORD), changedAt: START },
    ...overrides,
  });
  return id;
}

describe('customer sign-in with an emailed code over HTTP (integration)', () => {
  let app: NestExpressApplication;
  const apps = new SharedTestApps();
  let logLines: LogLine[];
  const http = () => request(app.getHttpServer());

  /** `withoutRouteLimit`: the per-origin route limit off, to reach the per-address counters. */
  async function boot(options: { readonly withoutRouteLimit?: boolean } = {}) {
    ({ app, logLines } = await apps.get(
      options.withoutRouteLimit === true ? 'without-route-limit' : 'default',
      {
        env: { LOG_LEVEL: 'info' },
        override: (builder) => {
          const built = fakes
            .override(builder)
            .overrideProvider(CLOCK)
            .useValue(current(() => clock));
          return options.withoutRouteLimit === true
            ? built.overrideProvider(RATE_LIMIT_COUNTERS).useValue(UNLIMITED)
            : built;
        },
      },
    ));
  }

  beforeEach(() => {
    fakes.reset();
    clock = new FixedClock(START);
  });
  afterAll(() => apps.close());

  /** "Continue": the response and this browser's code cookie pair (or the one it sent). */
  async function start(code: string, email: string, cookie?: string, source?: string) {
    const response = await http()
      .post('/identity/customer/email-code')
      .set({ 'x-market-id': code, ...(cookie === undefined ? {} : { cookie }) })
      .send(source === undefined ? { email } : { email, source });
    const set = cookiesOf(response.headers['set-cookie'])[`__Host-code-customer-${code}`];
    return { response, cookie: set?.pair ?? cookie ?? '', line: set?.line ?? null };
  }

  /** Runs the mail handler for the latest request; answers the mailed six digits. */
  async function mailedCode(code: string): Promise<string> {
    const event = fakes.events.filter((e) => e.type === CODE_EVENT).at(-1)!;
    deliveries += 1;
    const result = await app
      .get(SendEmailSignInCodeMail)
      .execute(
        testCallContext(
          testMarketContext(code, PLATFORM_TENANT_ID),
          'system',
          'email-code-e2e-0001',
        ),
        {
          delivery: {
            eventId:
              `0199eeee-0000-7000-8000-${String(deliveries).padStart(12, '0')}` as Id<'event'>,
            subscriber: 'identity.email-sign-in-code-mail',
            attempt: 1,
          },
          codeId: (event.payload as { codeId: Id }).codeId,
        },
      );
    expect(result.ok).toBe(true);
    return /\n(\d{6})\n/.exec(fakes.mails.at(-1)!.text)![1]!;
  }

  const verify = (code: string, digits: string, cookie: string) =>
    http()
      .post('/identity/customer/email-code/verify')
      .set({ 'x-market-id': code, cookie })
      .send({ code: digits });

  const signUp = (
    code: string,
    body: object,
    cookie: string,
    headers: Record<string, string> = {},
  ) =>
    http()
      .post('/identity/customer/email-code/sign-up')
      .set({ 'x-market-id': code, cookie, ...headers })
      .send(body);

  /** `GET identity/customer/session` with the session cookie a sign-in set. */
  const sessionOf = (code: string, response: request.Response) =>
    http()
      .get('/identity/customer/session')
      .set({
        'x-market-id': code,
        cookie: cookiesOf(response.headers['set-cookie'])[`__Host-session-customer-${code}`]!.pair,
      });

  /** A wrong code for this one: the last digit moved on. */
  const wrong = (digits: string) => `${digits.slice(0, 5)}${(Number(digits[5]) + 1) % 10}`;

  it('logs outcomes with the correlation id, never the address, the code or a token', async () => {
    await boot();
    seed('AU');
    const { cookie } = await start('AU', EXISTING);
    const digits = await mailedCode('AU');
    const signedIn = await verify('AU', digits, cookie);
    expect(signedIn.status).toBe(200);

    const line = logLines.find((l) => l.msg === 'identity.customer-email-code-verify');
    expect(line).toMatchObject({ outcome: 'signed-in', marketId: 'AU' });
    const all = loggedText(logLines);
    for (const secret of [EXISTING, EXISTING.toLowerCase(), digits, cookie.split('=')[1]!]) {
      expect(logsContain(all, secret)).toBe(false);
    }
  });

  describe.each(TEST_MARKETS)('in market %s', (code) => {
    const cookieName = `__Host-code-customer-${code}`;
    const sessionName = `__Host-session-customer-${code}`;

    it('answers the same for an address with and without an account, and sets a __Host- cookie', async () => {
      await boot();
      seed(code);
      const policy = policyOf(code);

      const known = await start(code, EXISTING);
      const unknown = await start(code, NEW);

      expect(known.response.status).toBe(202);
      expect(unknown.response.status).toBe(202);
      expect(known.response.body).toEqual(unknown.response.body);
      expect(known.response.body).toEqual({
        code: 'email-code.sent',
        expiresInSeconds: policy.challenge.lifetimeSeconds,
        resendAfterSeconds: policy.resendSeconds,
      });
      const maxAge = policy.challenge.lifetimeSeconds + policy.signUpWindowMinutes * 60;
      for (const line of [known.line, unknown.line]) {
        expect(line).toMatch(
          new RegExp(
            `^${cookieName}=mc1_[A-Za-z0-9_-]{43}; Max-Age=${maxAge}; Path=/; Secure; HttpOnly; SameSite=Strict$`,
          ),
        );
      }
      expect(known.response.headers['cache-control']).toBe('no-store');
      // One event each, ids only: nothing says which address has an account.
      const events = fakes.events.filter((e) => e.type === CODE_EVENT);
      expect(events).toHaveLength(2);
      expect(JSON.stringify(events)).not.toContain('example.com');
    });

    it('mails the same code mail to both, the code in the body only', async () => {
      await boot();
      seed(code);
      await start(code, EXISTING);
      const first = await mailedCode(code);
      await start(code, NEW);
      const second = await mailedCode(code);

      const [toKnown, toNew] = fakes.mails;
      expect(toKnown!.to).toBe(EXISTING);
      expect(toNew!.to).toBe(NEW);
      expect(toKnown!.subject).toBe(toNew!.subject);
      expect(toKnown!.subject).not.toMatch(/\d{6}/);
      expect(toKnown!.text.replace(first, 'CODE')).toBe(toNew!.text.replace(second, 'CODE'));
    });

    it('takes the language of the page, alike for an address with and without an account', async () => {
      await boot();
      seed(code);
      const ask = (email: string, language: unknown) =>
        http()
          .post('/identity/customer/email-code')
          .set({ 'x-market-id': code })
          .send({ email, language });
      const known = await ask(EXISTING, 'fa');
      const unknown = await ask(NEW, 'fa');
      expect([known.status, unknown.status]).toEqual([202, 202]);
      expect(known.body).toEqual(unknown.body);
      expect(fakes.events.map(({ type, payload }) => [type, Object.keys(payload).sort()])).toEqual([
        ['identity.email-sign-in-code-requested.v2', ['codeId', 'language']],
        ['identity.email-sign-in-code-requested.v2', ['codeId', 'language']],
      ]);
      for (const language of ['fr', 'fa-IR', '', 1, null]) {
        const refused = await ask(NEW, language);
        expect(refused.status).toBe(400);
        expect(refused.body).toMatchObject({
          code: 'validation.failed',
          details: { fields: [{ path: 'language', code: 'invalid' }] },
        });
      }
    });

    it('signs an existing account in with the right code, in the browser that asked', async () => {
      await boot();
      const accountId = seed(code);
      const { cookie } = await start(code, EXISTING);
      const digits = await mailedCode(code);

      const elsewhere = await verify(code, digits, `${cookieName}=mc1_${'A'.repeat(43)}`);
      expect(elsewhere.status).toBe(400);
      expect(elsewhere.body).toEqual({ statusCode: 400, code: 'code.expired' });

      const signedIn = await verify(code, `${digits.slice(0, 3)} ${digits.slice(3)}`, cookie);
      expect(signedIn.status).toBe(200);
      expect(signedIn.body).toEqual({ code: 'signed-in', csrfToken: expect.any(String) as string });
      const cookies = cookiesOf(signedIn.headers['set-cookie']);
      expect(cookies[cookieName]!.line).toContain('Max-Age=0');
      expect(cookies[sessionName]!.line).toMatch(/SameSite=Lax$/);
      expect(fakes.records.at(-1)).toMatchObject({ accountId, outcome: 'signed-in' });
      // A password chosen at sign-up: Settings keeps the change form.
      expect((await sessionOf(code, signedIn)).body).toMatchObject({ passwordSet: true });

      // Used once: the same code again is refused.
      const again = await verify(code, digits, cookie);
      expect(again.body).toEqual({ statusCode: 400, code: 'code.expired' });
    });

    it('finds the account whatever the case of the address, and mails the address as typed', async () => {
      await boot();
      const accountId = seed(code);
      const shouted = EXISTING.toUpperCase();
      const { response, cookie } = await start(code, shouted);
      expect(response.status).toBe(202);
      const digits = await mailedCode(code);
      expect(fakes.mails.at(-1)!.to).toBe(shouted);

      const signedIn = await verify(code, digits, cookie);

      expect(signedIn.body).toMatchObject({ code: 'signed-in' });
      expect(fakes.records.at(-1)).toMatchObject({ accountId, outcome: 'signed-in' });
    });

    it('claims an unconfirmed password sign-up on the Welcome step, so its password stops working', async () => {
      // Pre-account hijacking (Hassan, PR 1615): someone signs up with the owner's address and a
      // password of their own, and never confirms it. The owner then signs in with a code.
      await boot();
      const accountId = seed(code, { emailVerifiedAt: null, displayName: null });
      const { cookie } = await start(code, EXISTING);
      const digits = await mailedCode(code);

      const welcome = await verify(code, digits, cookie);
      expect(welcome.status).toBe(200);
      expect(welcome.body).toMatchObject({ code: 'welcome-required', email: EXISTING });
      expect(fakes.accounts.get(accountId)!.emailVerifiedAt).toBeNull();

      // What the unconfirmed sign-up said goes with its password.
      fakes.signUpSources.set(`${code}|${accountId}`, {
        source: 'popup',
        arm: 'A',
        day: '2026-01-01',
      });
      const claimed = await signUp(code, { firstName: 'Sam' }, cookie);
      expect(fakes.signUpSources.size).toBe(0);

      expect(claimed.status).toBe(200);
      expect(claimed.body).toMatchObject({ code: 'signed-in', created: true });
      const account = fakes.accounts.get(accountId)!;
      expect(account.emailVerifiedAt).not.toBeNull();
      expect(account.displayName).toBe('Sam');
      expect(account.credential.passwordHash).not.toBe(fakeHashOf(PASSWORD));
      // Nobody holds the replaced password: Settings offers to set one by emailed link.
      expect(account.credential.isSet).toBe(false);
      expect((await sessionOf(code, claimed)).body).toMatchObject({ passwordSet: false });
      expect(fakes.events.map((e) => e.type)).toEqual(
        expect.arrayContaining([
          'identity.sign-up-repeated.v1',
          'identity.account-email-verified.v1',
        ]),
      );
      expect(fakes.records.map((r) => r.outcome)).toEqual(
        expect.arrayContaining(['password-reset', 'signed-in']),
      );
      // The password chosen in the unconfirmed sign-up is no way in.
      const byPassword = await http()
        .post('/identity/customer/sign-in')
        .set({ 'x-market-id': code })
        .send({ email: EXISTING, password: PASSWORD });
      expect(byPassword.status).not.toBe(200);
      expect(byPassword.headers['set-cookie']).toBeUndefined();
    });

    it('keeps where the account was created, only with a new account and never with Sec-GPC', async () => {
      await boot();
      const kept = () => [...fakes.signUpSources.entries()];
      const welcome = async (email: string) => {
        const { cookie } = await start(code, email);
        await verify(code, await mailedCode(code), cookie).expect(200);
        return cookie;
      };
      const cookie = await welcome(NEW);
      for (const body of [{ source: 'homepage' }, { source: 'popup', arm: 'a' }, { arm: 'B' }]) {
        expect((await signUp(code, body, cookie)).status).toBe(400);
      }
      expect(kept()).toEqual([]);

      const created = await signUp(code, { firstName: 'Sam', source: 'popup', arm: 'B' }, cookie);
      expect(created.body).toMatchObject({ code: 'signed-in', created: true });
      const account = [...fakes.accounts.values()].find(
        (a) => a.email.normalized === NEW.toLowerCase(),
      )!;
      const day = START.toString().slice(0, 10);
      expect(kept()).toEqual([[`${code}|${account.id}`, { source: 'popup', arm: 'B', day }]]);
      expect(JSON.stringify(fakes.events)).not.toContain('popup');
      expect(JSON.stringify(logLines)).not.toContain('"popup"');

      const quiet = await welcome('quiet@example.com');
      const answer = await signUp(code, { source: 'popup', arm: 'A' }, quiet, { 'sec-gpc': '1' });
      expect(answer.body).toMatchObject({ created: true });
      expect(kept()).toHaveLength(1);
    });

    it('creates the account only on the Welcome step, verified and with the first name', async () => {
      await boot();
      const { cookie } = await start(code, NEW);
      const digits = await mailedCode(code);

      const welcome = await verify(code, digits, cookie);
      expect(welcome.status).toBe(200);
      expect(welcome.body).toEqual({
        code: 'welcome-required',
        email: NEW,
        windowSeconds: policyOf(code).signUpWindowMinutes * 60,
      });
      expect(fakes.accounts.size).toBe(0);
      // A reload of the Welcome step asks again; the code is not needed a second time.
      const reloaded = await verify(code, digits, cookie);
      expect(reloaded.body).toMatchObject({ code: 'welcome-required' });

      const badName = await signUp(code, { firstName: 'https://spam.example' }, cookie);
      expect(badName.status).toBe(400);
      expect(badName.body).toMatchObject({ code: 'validation.failed' });

      const created = await signUp(code, { firstName: '  Sam  ' }, cookie);
      expect(created.status).toBe(200);
      expect(created.body).toEqual({
        code: 'signed-in',
        created: true,
        csrfToken: expect.any(String) as string,
      });
      const cookies = cookiesOf(created.headers['set-cookie']);
      expect(cookies[sessionName]).toBeDefined();
      expect(cookies[cookieName]!.line).toContain('Max-Age=0');
      const [account] = [...fakes.accounts.values()];
      expect(account).toMatchObject({
        marketId: code,
        population: 'customer',
        status: 'active',
        displayName: 'Sam',
        email: { typed: NEW, normalized: NEW.toLowerCase() },
      });
      expect(account!.emailVerifiedAt).not.toBeNull();
      expect(fakes.events.map((e) => e.type)).toContain('identity.customer-account-registered.v1');
      // No password yet (the bug: Settings asked for a current one): the session says so.
      expect(account!.credential.isSet).toBe(false);
      const summary = await sessionOf(code, created);
      expect(summary.status).toBe(200);
      expect(summary.body).toMatchObject({ passwordSet: false });

      // The request is used: a second "Create account" is refused.
      const twice = await signUp(code, {}, cookie);
      expect(twice.body).toEqual({ statusCode: 400, code: 'code.expired' });
    });

    it('refuses the Welcome step after its window', async () => {
      await boot();
      const { cookie } = await start(code, NEW);
      await verify(code, await mailedCode(code), cookie);
      clock.advance(
        Temporal.Duration.from({ minutes: policyOf(code).signUpWindowMinutes, seconds: 1 }),
      );

      const late = await signUp(code, {}, cookie);

      expect(late.body).toEqual({ statusCode: 400, code: 'code.expired' });
      expect(fakes.accounts.size).toBe(0);
    });

    it('signs in instead when an account appeared for the address before Create account', async () => {
      await boot();
      const { cookie } = await start(code, EXISTING);
      await verify(code, await mailedCode(code), cookie);
      const accountId = seed(code);

      const signedIn = await signUp(code, { firstName: 'Sam' }, cookie);

      expect(signedIn.body).toMatchObject({ code: 'signed-in', created: false });
      expect(fakes.accounts.size).toBe(1);
      expect(fakes.records.at(-1)).toMatchObject({ accountId, outcome: 'signed-in' });
    });

    it('counts wrong codes and ends the code after its attempts', async () => {
      await boot();
      seed(code);
      const policy = policyOf(code);
      const { cookie } = await start(code, EXISTING);
      const digits = await mailedCode(code);

      for (let left = policy.challenge.maxAttempts - 1; left > 0; left -= 1) {
        const refused = await verify(code, wrong(digits), cookie);
        expect(refused.status).toBe(400);
        expect(refused.body).toEqual({
          statusCode: 400,
          code: 'code.invalid',
          details: { attemptsLeft: left },
        });
      }
      const last = await verify(code, wrong(digits), cookie);
      expect(last.body).toEqual({ statusCode: 400, code: 'code.attempts-exhausted' });
      // Even the right code no longer works.
      const right = await verify(code, digits, cookie);
      expect(right.body).toEqual({ statusCode: 400, code: 'code.attempts-exhausted' });
      expect(fakes.records.filter((r) => r.outcome === 'email-code.invalid')).toHaveLength(
        policy.challenge.maxAttempts,
      );
    });

    it('locks the address after its wrong codes across codes', async () => {
      await boot({ withoutRouteLimit: true });
      seed(code);
      const policy = policyOf(code);
      let failures = 0;
      while (failures < policy.failedThrottle.limit) {
        const { cookie } = await start(code, EXISTING);
        const digits = await mailedCode(code);
        for (
          let i = 0;
          i < policy.challenge.maxAttempts && failures < policy.failedThrottle.limit;
          i += 1
        ) {
          await verify(code, wrong(digits), cookie);
          failures += 1;
        }
        // A new hour for the mail counter; the wrong-code window is a day.
        clock.advance(Temporal.Duration.from({ hours: 1 }));
      }
      const { cookie } = await start(code, EXISTING);
      const digits = await mailedCode(code);

      const locked = await verify(code, digits, cookie);

      expect(locked.status).toBe(429);
      expect(locked.body).toMatchObject({ code: 'code.locked' });
      expect(Number(locked.headers['retry-after'])).toBeGreaterThan(0);
      expect(fakes.records.at(-1)).toMatchObject({ outcome: 'email-code.locked' });
    });

    it('voids the older code when a new one is requested', async () => {
      await boot();
      seed(code);
      const first = await start(code, EXISTING);
      const oldDigits = await mailedCode(code);
      clock.advance(Temporal.Duration.from({ seconds: policyOf(code).resendSeconds }));
      const second = await start(code, EXISTING, first.cookie);
      const newDigits = await mailedCode(code);

      expect(second.line).not.toBeNull();
      const old = await verify(code, oldDigits, first.cookie);
      expect(old.body).toEqual({ statusCode: 400, code: 'code.expired' });
      if (oldDigits !== newDigits) {
        const withOld = await verify(code, oldDigits, second.cookie);
        expect(withOld.body).toMatchObject({ code: 'code.invalid' });
      }
      const signedIn = await verify(code, newDigits, second.cookie);
      expect(signedIn.body).toMatchObject({ code: 'signed-in' });
    });

    it('holds a request inside the resend gap: the same answer, and the asking browser keeps its code', async () => {
      await boot();
      seed(code);
      const first = await start(code, EXISTING);
      const digits = await mailedCode(code);

      const again = await start(code, EXISTING, first.cookie);
      const other = await start(code, EXISTING);

      expect(again.response.status).toBe(202);
      expect(again.response.body).toEqual(first.response.body);
      expect(again.line).toBeNull();
      expect(other.response.body).toEqual(first.response.body);
      expect(other.line).not.toBeNull();
      expect(fakes.events.filter((e) => e.type === CODE_EVENT)).toHaveLength(1);
      const elsewhere = await verify(code, digits, other.cookie);
      expect(elsewhere.body).toEqual({ statusCode: 400, code: 'code.expired' });
      const signedIn = await verify(code, digits, first.cookie);
      expect(signedIn.body).toMatchObject({ code: 'signed-in' });
    });

    it('stops mailing an address at its hourly mail limit, with the same answer', async () => {
      await boot();
      const policy = policyOf(code);
      const limit = markets.get(code as AccountState['marketId']).identity.mailThrottles.account
        .limit;
      for (let i = 0; i < limit; i += 1) {
        const sent = await start(code, NEW);
        expect(sent.response.status).toBe(202);
        clock.advance(Temporal.Duration.from({ seconds: policy.resendSeconds }));
      }
      const held = await start(code, NEW);

      expect(held.response.status).toBe(202);
      expect(fakes.events.filter((e) => e.type === CODE_EVENT)).toHaveLength(limit);
    });

    it('counts only mails that go against the address: asking again too soon costs nothing', async () => {
      await boot({ withoutRouteLimit: true });
      const { resendSeconds } = policyOf(code);
      const { limit } = markets.get(code as AccountState['marketId']).identity.mailThrottles
        .account;
      for (let i = 0; i < limit; i += 1) {
        await start(code, NEW);
        await start(code, NEW);
        clock.advance(Temporal.Duration.from({ seconds: resendSeconds }));
      }

      // Every spaced request mailed its code, though twice as many were made.
      expect(fakes.events.filter((e) => e.type === CODE_EVENT)).toHaveLength(limit);
      await start(code, NEW);
      expect(fakes.events.filter((e) => e.type === CODE_EVENT)).toHaveLength(limit);
    });

    /** Asks for `count` codes, each for an address of its own, past the per-origin mail limit. */
    async function ask(count: number, source: string, prefix: string) {
      for (let i = 0; i < count; i += 1) {
        for (const [key, row] of fakes.throttles) {
          if (row.kind === 'mail.origin') fakes.throttles.delete(key);
        }
        const { response } = await start(code, `${prefix}${i}@example.com`, undefined, source);
        expect(response.status).toBe(202);
      }
    }
    const codes = () => fakes.events.filter((e) => e.type === CODE_EVENT).length;
    const alerts = () => fakes.events.filter((e) => e.type === CAP_EVENT).map((e) => e.payload);

    it('stops the popup at its share of the hourly cap, and checkout still gets codes', async () => {
      await boot({ withoutRouteLimit: true });
      const policy = policyOf(code);
      const share = popupHourlyCap(policy);

      await ask(share + 5, 'popup', 'popup');
      expect(codes()).toBe(share);
      expect(alerts()).toEqual([{ share: 'popup', level: 'reached' }]);

      // The popup's refused requests took no code from the others: all of the rest is there.
      const rest = policy.hourlyCap - share;
      await ask(rest, 'checkout', 'checkout');
      expect(codes()).toBe(policy.hourlyCap);
      await ask(3, 'other', 'late');
      expect(codes()).toBe(policy.hourlyCap);
      // Each level of the Market's cap is told once, whatever else was refused in between.
      expect(alerts()).toEqual([
        { share: 'popup', level: 'reached' },
        { share: 'market', level: 'half' },
        { share: 'market', level: 'most' },
        { share: 'market', level: 'reached' },
      ]);

      // A new hour: a new share.
      clock.advance(Temporal.Duration.from({ hours: 1 }));
      await ask(1, 'popup', 'next');
      expect(codes()).toBe(policy.hourlyCap + 1);
    });

    it.each([
      ['a code', 'email-code', { email: NEW }],
      ['a password reset', 'password-reset-email', { email: NEW }],
      ['a sign-up', 'sign-up', { email: NEW, password: PASSWORD }],
      ['a confirmation email', 'verification-email', { email: NEW }],
    ])(
      'charges no address for %s the limit of the network address refused',
      async (_what, path, body) => {
        await boot({ withoutRouteLimit: true });
        const { account, origin } = markets.get(code as AccountState['marketId']).identity
          .mailThrottles;
        for (let i = 0; i < origin.limit; i += 1) await start(code, `origin${i}@example.com`);
        const before = codes();
        for (let i = 0; i < account.limit + 1; i += 1) {
          const refused = await http()
            .post(`/identity/customer/${path}`)
            .set('x-market-id', code)
            .send(body);
          expect(refused.status).toBe(202);
        }
        expect(codes()).toBe(before);

        // The owner of the address, from another network address.
        for (const [key, row] of fakes.throttles) {
          if (row.kind === 'mail.origin') fakes.throttles.delete(key);
        }
        await start(code, NEW);
        expect(codes()).toBe(before + 1);
      },
    );

    it.each([
      ['email-code', { email: NEW }],
      ['password-reset-email', { email: NEW }],
      ['sign-up', { email: NEW, password: PASSWORD }],
      ['verification-email', { email: NEW }],
    ])('takes the language of the page at %s, and only one of the list', async (path, body) => {
      await boot();
      const ask = (language: unknown) =>
        http()
          .post(`/identity/customer/${path}`)
          .set('x-market-id', code)
          .send({ ...body, language });
      expect((await ask('fa')).status).toBe(202);
      const refused = await ask('xx');
      expect(refused.status).toBe(400);
      expect(refused.body).toMatchObject({
        code: 'validation.failed',
        details: { fields: [{ path: 'language', code: 'invalid' }] },
      });
    });

    it('gives the address its count back when a cap held its code', async () => {
      await boot({ withoutRouteLimit: true });
      const { limit } = markets.get(code as AccountState['marketId']).identity.mailThrottles
        .account;
      await ask(popupHourlyCap(policyOf(code)), 'popup', 'popup');
      const before = codes();
      for (let i = 0; i < limit + 1; i += 1) await start(code, NEW, undefined, 'popup');
      expect(codes()).toBe(before);

      const { response, cookie } = await start(code, NEW, undefined, 'checkout');

      expect(response.status).toBe(202);
      expect(codes()).toBe(before + 1);
      expect((await verify(code, await mailedCode(code), cookie)).status).toBe(200);
    });

    it('refuses an expired code', async () => {
      await boot();
      seed(code);
      const { cookie } = await start(code, EXISTING);
      const digits = await mailedCode(code);
      clock.advance(Temporal.Duration.from({ seconds: policyOf(code).challenge.lifetimeSeconds }));

      const late = await verify(code, digits, cookie);

      expect(late.body).toEqual({ statusCode: 400, code: 'code.expired' });
    });

    it('refuses a disabled account after the right code', async () => {
      await boot();
      seed(code, { status: 'disabled' });
      const { cookie } = await start(code, EXISTING);

      const refused = await verify(code, await mailedCode(code), cookie);

      expect(refused.status).toBe(403);
      expect(refused.body).toEqual({ statusCode: 403, code: 'account.disabled' });
      expect(cookiesOf(refused.headers['set-cookie'])[sessionName]).toBeUndefined();
    });

    it('checks the shape of each body', async () => {
      await boot();
      const badEmail = await start(code, 'not-an-address');
      expect(badEmail.response.status).toBe(400);
      expect(badEmail.response.body).toMatchObject({ code: 'validation.failed' });
      const extra = await http()
        .post('/identity/customer/email-code')
        .set({ 'x-market-id': code })
        .send({ email: NEW, password: 'x' });
      expect(extra.status).toBe(400);
      for (const source of ['banner', '', 1, null]) {
        const unknown = await http()
          .post('/identity/customer/email-code')
          .set({ 'x-market-id': code })
          .send({ email: NEW, source });
        expect(unknown.status).toBe(400);
        expect(unknown.body).toMatchObject({
          code: 'validation.failed',
          details: { fields: [{ path: 'source' }] },
        });
      }
      const letters = await verify(code, 'abcdef', `${cookieName}=mc1_${'A'.repeat(43)}`);
      expect(letters.body).toMatchObject({ code: 'validation.failed' });
      const form = await http()
        .post('/identity/customer/email-code')
        .set({ 'x-market-id': code, 'content-type': 'application/x-www-form-urlencoded' })
        .send('email=a@b.c');
      expect(form.status).toBe(415);
    });
  });
});
