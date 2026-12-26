import type { NestExpressApplication } from '@nestjs/platform-express';
import { Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import { SeedRoles } from '../src/modules/identity/application/use-cases/seed-roles.use-case';
import { SendSellerSignUpCodeMail } from '../src/modules/identity/application/use-cases/send-seller-sign-up-code-mail.use-case';
import type { AccountState } from '../src/modules/identity/domain/account';
import { SecondFactor } from '../src/modules/identity/domain/second-factor';
import { issueChallenge } from '../src/modules/identity/domain/sign-in-challenge';
import { openSession } from '../src/modules/identity/domain/session';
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
import { loggedText, logsContain } from './support/log-text';
import { createTestApp, type LogLine } from './support/test-app';
import {
  panelHeaders,
  TEST_MARKET_CONFIG_DIRS,
  TEST_MARKET_IDS,
  TEST_MARKETS,
} from './support/test-config';

// Seller sign-up with an emailed code over HTTP (ADR-0071 decision 6): the real guards, controllers,
// use cases and secrets, with identity's database ports and the mail transport as in-memory fakes
// and a fixed clock, for both Market fixtures. The PostgreSQL statements are in
// test/db/seller-sign-up-requests.db-spec.ts.

const START = Temporal.Instant.from('2026-12-26T01:00:00Z');
const PATH = '/identity/seller/sign-up/code';
const EVENT = 'identity.seller-sign-up-code-requested.v1';
const NAME = 'Amina Rahman';
const EMAIL = 'New.Owner@Example.com';
const NORMAL = EMAIL.toLowerCase();
const PASSWORD = 'lantern harbour biscuit';
const OLD_PASSWORD = 'someone elses old password';
const EXPIRED = { statusCode: 400, code: 'code.expired' };

const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));
const marketOf = (code: string) => testMarketContext(code, PLATFORM_TENANT_ID);
const policyOf = (code: string) =>
  new MarketConfigIdentityPolicy(markets).sellerSignUpCodePolicy(marketOf(code))!;

const UNLIMITED: RateLimitCounters = {
  consume: () => Promise.resolve({ count: 0, msBeforeNext: 0 }),
  giveBack: () => Promise.resolve(),
};

const wrongOf = (digits: string) => `${digits.slice(0, 5)}${(Number(digits[5]) + 1) % 10}`;
const setCookies = (response: request.Response): string[] =>
  (response.headers['set-cookie'] as unknown as string[] | undefined) ?? [];

describe('seller sign-up with an emailed code over HTTP (integration)', () => {
  const fakes = new IdentityFakes();
  let clock = new FixedClock(START);
  let app: NestExpressApplication;
  let logLines: LogLine[];
  let deliveries = 0;

  beforeAll(async () => {
    ({ app, logLines } = await createTestApp({
      panelOrigins: true,
      env: { LOG_LEVEL: 'info' },
      override: (builder) =>
        fakes
          .override(builder)
          .overrideProvider(CLOCK)
          .useValue({ now: () => clock.now() })
          .overrideProvider(RATE_LIMIT_COUNTERS)
          .useValue(UNLIMITED),
    }));
  });
  afterAll(() => app.close());

  const post = (code: string, step: string, body: object, cookie?: string) =>
    request(app.getHttpServer())
      .post(`${PATH}${step}`)
      .set({
        'x-market-id': code,
        ...panelHeaders(code, 'seller'),
        ...(cookie === undefined ? {} : { cookie }),
      })
      .send(body);
  const start = (code: string, email = EMAIL) => post(code, '', { displayName: NAME, email });
  const open = (code: string, reference: unknown) => post(code, '/open', { reference });
  const cookieOf = (response: request.Response) => setCookies(response)[0]!.split(';', 1)[0]!;
  const after = (seconds: number) => {
    clock = new FixedClock(clock.now().add({ seconds }));
  };

  /** Runs the mail handler for the latest request; answers the mailed six digits. */
  async function mailedCode(code: string): Promise<string> {
    const event = fakes.events.filter((e) => e.type === EVENT).at(-1)!;
    deliveries += 1;
    const result = await app
      .get(SendSellerSignUpCodeMail)
      .execute(testCallContext(marketOf(code), 'system', 'seller-code-e2e-01'), {
        delivery: {
          eventId: `0199eeee-0000-7000-8000-${String(deliveries).padStart(12, '0')}` as Id<'event'>,
          subscriber: 'identity.seller-sign-up-code-mail',
          attempt: 1,
        },
        requestId: (event.payload as { requestId: Id }).requestId,
      });
    expect(result).toMatchObject({ ok: true, value: { code: 'email-code-mail.sent' } });
    return /\n(\d{6})\n/.exec(fakes.mails.at(-1)!.text)![1]!;
  }

  /** From the public page to the opened code page: the browser's cookie and the mailed digits. */
  async function opened(code: string, email = EMAIL) {
    const started = await start(code, email).expect(202);
    const response = await open(code, (started.body as { reference: string }).reference);
    expect(response.status).toBe(200);
    return { cookie: cookieOf(response), digits: await mailedCode(code) };
  }

  /** The request verified by the right code. */
  async function verified(code: string, email = EMAIL) {
    const { cookie, digits } = await opened(code, email);
    const response = await post(code, '/verify', { code: digits }, cookie).expect(200);
    expect(response.body).toMatchObject({ code: 'password-required' });
    return { cookie, digits };
  }

  /** A sign-up with a password, by the older route: a seller nobody confirmed yet. */
  async function unconfirmed(code: string): Promise<AccountState> {
    await request(app.getHttpServer())
      .post('/identity/seller/sign-up')
      .set({ 'x-market-id': code, ...panelHeaders(code, 'seller') })
      .send({ displayName: 'Someone Else', email: EMAIL, password: OLD_PASSWORD })
      .expect(202);
    return [...fakes.accounts.values()][0]!;
  }
  const confirm = (account: AccountState) =>
    fakes.accounts.set(account.id, { ...account, emailVerifiedAt: START });
  const signIn = (code: string, password: string) =>
    request(app.getHttpServer())
      .post('/identity/seller/sign-in')
      .set({ 'x-market-id': code, ...panelHeaders(code, 'seller') })
      .send({ email: EMAIL, password });

  describe.each(TEST_MARKETS)('in market %s', (code) => {
    const cookieName = `__Host-sign-up-seller-${code}`;
    const policy = policyOf(code);

    beforeEach(async () => {
      fakes.reset();
      clock = new FixedClock(START);
      await app
        .get(SeedRoles)
        .execute(testCallContext(marketOf(code), 'system', 'seller-code-seed-1'), {});
      fakes.events.length = 0;
      fakes.audits.length = 0;
    });

    it('creates the seller only after the code and the password, and signs in', async () => {
      const started = await start(code);
      expect(started.status).toBe(202);
      expect(started.headers['cache-control']).toBe('no-store');
      expect(setCookies(started)).toEqual([]);
      const { reference, ...rest } = started.body as { reference: string };
      expect(reference).toMatch(/^sr1_[A-Za-z0-9_-]{43}$/);
      expect(rest).toEqual({
        code: 'seller-sign-up.code-sent',
        expiresInSeconds: policy.challenge.lifetimeSeconds,
        resendAfterSeconds: policy.resendSeconds,
      });

      after(10);
      const page = await open(code, reference);
      expect(page.body).toEqual({
        code: 'seller-sign-up.opened',
        email: EMAIL,
        expiresInSeconds: policy.challenge.lifetimeSeconds - 10,
        resendAfterSeconds: policy.resendSeconds - 10,
      });
      const maxAge = policy.challenge.lifetimeSeconds + policy.passwordWindowMinutes * 60;
      expect(setCookies(page)).toEqual([
        expect.stringMatching(
          new RegExp(
            `^${cookieName}=sc1_[A-Za-z0-9_-]{43}; Max-Age=${maxAge}; Path=/; Secure; HttpOnly; SameSite=Strict$`,
          ),
        ),
      ]);
      const cookie = cookieOf(page);
      const digits = await mailedCode(code);
      const right = await post(code, '/verify', { code: digits }, cookie);
      expect(right.body).toEqual({
        code: 'password-required',
        email: EMAIL,
        windowSeconds: policy.passwordWindowMinutes * 60,
      });
      expect(fakes.accounts.size).toBe(0);
      expect(fakes.sellerAccess.size).toBe(0);

      const done = await post(code, '/password', { password: PASSWORD }, cookie);
      expect(done.status).toBe(200);
      const access = [...fakes.sellerAccess.values()][0]!;
      expect(done.body).toEqual({
        code: 'signed-in',
        csrfToken: expect.any(String) as string,
        sellerAccess: access.state,
      });
      expect(setCookies(done)).toEqual([
        expect.stringContaining(`__Host-session-seller-${code}=`),
        expect.stringContaining(`${cookieName}=; Max-Age=0`),
      ]);
      const account = [...fakes.accounts.values()][0]!;
      expect(account).toMatchObject({
        population: 'seller',
        displayName: NAME,
        email: { typed: EMAIL, normalized: NORMAL },
        credential: { passwordHash: fakeHashOf(PASSWORD) },
      });
      expect(account.emailVerifiedAt).not.toBeNull();
      expect(access).toMatchObject({ origin: 'self' });
      expect(access.registeredAt).not.toBeNull();
      expect(fakes.events.map((e) => e.type)).toEqual([
        EVENT,
        'identity.account-email-verified.v1',
        'identity.seller-registered.v1',
      ]);
      // The founding rows of identity design 5.5, as after an email link.
      expect(fakes.audits.map((entry) => entry.action)).toEqual([
        'identity.seller-access.founded',
        'identity.seller-member.added',
        'identity.account-role.assigned',
      ]);
      expect((await signIn(code, PASSWORD)).status).toBe(200);
    });

    it('answers, mails and records the same for a known and a new address', async () => {
      confirm(await unconfirmed(code));
      fakes.events.length = 0;
      const reads = jest.spyOn(fakes.accountRepository, 'findByEmail');

      const known = await start(code);
      const knownDigits = await mailedCode(code);
      const other = await start(code, 'Other.Owner@Example.com');
      const otherDigits = await mailedCode(code);
      expect(reads).not.toHaveBeenCalled();
      reads.mockRestore();

      const shape = (response: request.Response) => ({
        status: response.status,
        cookies: setCookies(response),
        body: {
          ...(response.body as object),
          reference: (response.body as { reference: string }).reference.replace(
            /^sr1_[A-Za-z0-9_-]{43}$/,
            'REFERENCE',
          ),
        },
      });
      expect(shape(known)).toEqual(shape(other));
      expect(shape(known).body.reference).toBe('REFERENCE');
      const [toKnown, toOther] = fakes.mails.slice(-2);
      expect(toKnown!.to).toBe(EMAIL);
      expect(toKnown!.subject).toBe(toOther!.subject);
      expect(toKnown!.text.replace(knownDigits, 'CODE')).toBe(
        toOther!.text.replace(otherDigits, 'CODE'),
      );
      expect(toKnown!.subject).not.toMatch(/\d/);
      expect(toKnown!.text).not.toMatch(/https?:|sr1_|sc1_/);
      expect(JSON.stringify(fakes.events)).not.toMatch(/example\.com|Amina/i);
      expect(fakes.events.map((e) => e.type)).toEqual([EVENT, EVENT]);
    });

    it('keeps one sign-up for the funnel, whatever codes it takes, and no address (4.2)', async () => {
      const journeys = () => [...fakes.sellerSignUpJourneys.values()];
      const { cookie } = await opened(code);
      after(policy.resendSeconds);
      await post(code, '/resend', {}, cookie).expect(202);
      const digits = await mailedCode(code);
      expect(journeys()).toEqual([
        {
          marketId: code,
          signUpId: expect.any(String) as string,
          startedAt: START,
          emailProvenAt: null,
          sellerId: null,
          hadAccount: false,
        },
      ]);
      await post(code, '/verify', { code: digits }, cookie).expect(200);
      expect(journeys()).toMatchObject([{ emailProvenAt: clock.now(), sellerId: null }]);
      after(30);
      await post(code, '/password', { password: PASSWORD }, cookie).expect(200);
      const [sellerId] = [...fakes.sellerAccess.keys()];
      expect(journeys()).toMatchObject([
        { startedAt: START, emailProvenAt: clock.now().subtract({ seconds: 30 }), sellerId },
      ]);

      // The same address again is a new sign-up, until the right code says it has an account.
      after(2 * 60 * 60);
      const again = await opened(code);
      expect(journeys()).toMatchObject([{ sellerId }, { sellerId: null, hadAccount: false }]);
      await post(code, '/verify', { code: again.digits }, again.cookie).expect(200);
      expect(journeys()).toMatchObject([{ sellerId }, { sellerId: null, hadAccount: true }]);
    });

    it('takes a reference once, until the code ends', async () => {
      const { reference } = (await start(code)).body as { reference: string };
      const [first, second] = await Promise.all([open(code, reference), open(code, reference)]);
      expect([first.status, second.status].sort()).toEqual([200, 400]);
      const replayed = await open(code, reference);
      expect(replayed.body).toEqual({ statusCode: 400, code: 'reference.rejected' });
      expect(setCookies(replayed)).toEqual([]);

      after(policy.resendSeconds);
      const late = (await start(code)).body as { reference: string };
      after(policy.challenge.lifetimeSeconds);
      expect((await open(code, late.reference)).body).toEqual(replayed.body);
      expect((await open(code, 'nonsense')).body).toEqual(replayed.body);
    });

    it('checks a code only in the browser that opened the request', async () => {
      const { cookie, digits } = await opened(code);
      for (const elsewhere of [undefined, `${cookieName}=sc1_${'A'.repeat(43)}`]) {
        const response = await post(code, '/verify', { code: digits }, elsewhere);
        expect(response.body).toEqual(EXPIRED);
      }
      // Nor does a buyer's code cookie value open it.
      const value = cookie.split('=')[1]!.replace('sc1_', 'mc1_');
      expect(
        (await post(code, '/verify', { code: digits }, `${cookieName}=${value}`)).body,
      ).toEqual(EXPIRED);
      expect((await post(code, '/verify', { code: digits }, cookie)).status).toBe(200);
    });

    it('refuses an expired code, and the sixth try of a code even when right', async () => {
      const { cookie, digits } = await opened(code);
      const { maxAttempts } = policy.challenge;
      for (let left = maxAttempts - 1; left > 0; left -= 1) {
        const wrong = await post(code, '/verify', { code: wrongOf(digits) }, cookie);
        expect(wrong.body).toMatchObject({ code: 'code.invalid', details: { attemptsLeft: left } });
      }
      const spent = { statusCode: 400, code: 'code.attempts-exhausted' };
      expect((await post(code, '/verify', { code: wrongOf(digits) }, cookie)).body).toEqual(spent);
      expect((await post(code, '/verify', { code: digits }, cookie)).body).toEqual(spent);

      after(policy.resendSeconds);
      await post(code, '/resend', {}, cookie).expect(202);
      const next = await mailedCode(code);
      after(policy.challenge.lifetimeSeconds);
      expect((await post(code, '/verify', { code: next }, cookie)).body).toEqual(EXPIRED);
    });

    it('locks the address after too many wrong codes, apart from the buyers', async () => {
      const { limit, blockMinutes } = policy.failedThrottle;
      let wrong = 0;
      let last: request.Response | null = null;
      while (last?.status !== 429 && wrong <= limit + 1) {
        const { cookie, digits } = await opened(code);
        for (let i = 0; i < policy.challenge.maxAttempts && last?.status !== 429; i += 1) {
          last = await post(code, '/verify', { code: wrongOf(digits) }, cookie);
          if (last.status !== 429) wrong += 1;
        }
        if (last?.status === 429) {
          expect((await post(code, '/verify', { code: digits }, cookie)).status).toBe(429);
        }
        // Past the hour of the mail limit, inside the day the wrong codes count for.
        after(3601);
      }
      expect(wrong).toBe(limit);
      expect(last!.body).toMatchObject({ code: 'code.locked' });
      const { retryAfterSeconds } = (last!.body as { details: { retryAfterSeconds: number } })
        .details;
      expect(retryAfterSeconds).toBeGreaterThan((blockMinutes - 60) * 60 - 60);
      expect(retryAfterSeconds).toBeLessThanOrEqual(blockMinutes * 60);

      // A buyer with the same address still gets a code and is not refused by this lock.
      const buyer = (path: string, body: object, cookie = '') =>
        request(app.getHttpServer())
          .post(`/identity/customer/email-code${path}`)
          .set({ 'x-market-id': code, cookie })
          .send(body);
      const asked = await buyer('', { email: EMAIL });
      expect(asked.status).toBe(202);
      expect(fakes.events.at(-1)!.type).toBe('identity.email-sign-in-code-requested.v1');
      const tried = await buyer('/verify', { code: '123456' }, cookieOf(asked));
      expect(tried.status).toBe(400);
      expect(tried.body).toMatchObject({ code: 'code.invalid' });
    });

    it('sends a new code to the browser that opened it, and the older code stops working', async () => {
      const { cookie, digits } = await opened(code);
      const mailed = () => fakes.events.filter((e) => e.type === EVENT).length;
      const tooSoon = await post(code, '/resend', {}, cookie);
      expect(tooSoon.status).toBe(202);
      expect(mailed()).toBe(1);

      after(policy.resendSeconds);
      const again = await post(code, '/resend', {}, cookie);
      expect(again.body).toEqual(tooSoon.body);
      expect(cookieOf(again)).toBe(cookie);
      expect(mailed()).toBe(2);
      const next = await mailedCode(code);
      if (next !== digits) {
        expect((await post(code, '/verify', { code: digits }, cookie)).status).toBe(400);
      }
      expect((await post(code, '/verify', { code: next }, cookie)).status).toBe(200);
      // Not after a right code, and not without the cookie.
      after(policy.resendSeconds);
      expect((await post(code, '/resend', {}, cookie)).body).toEqual(EXPIRED);
      expect((await post(code, '/resend', {})).body).toEqual(EXPIRED);
    });

    it('ends an older request when the address starts again elsewhere', async () => {
      const first = await opened(code);
      after(policy.resendSeconds);
      await opened(code);
      expect((await post(code, '/verify', { code: first.digits }, first.cookie)).body).toEqual(
        EXPIRED,
      );
      after(policy.resendSeconds);
      expect((await post(code, '/resend', {}, first.cookie)).body).toEqual(EXPIRED);
    });

    it('answers alike when a limit holds the mail, with a reference that opens nothing', async () => {
      const first = await start(code);
      const held = await start(code);
      const keys = (response: request.Response) => Object.keys(response.body as object);
      expect(held.status).toBe(202);
      expect(keys(held)).toEqual(keys(first));
      expect(fakes.events).toHaveLength(1);
      expect((await open(code, (held.body as { reference: string }).reference)).status).toBe(400);
      // The first one still works.
      expect((await open(code, (first.body as { reference: string }).reference)).status).toBe(200);
    });

    it('mails an address at most as often as the Market allows in an hour', async () => {
      const { limit } = new MarketConfigIdentityPolicy(markets).mailThrottles(
        marketOf(code),
      ).account;
      for (let i = 0; i < limit + 2; i += 1) {
        expect((await start(code)).status).toBe(202);
        after(policy.resendSeconds);
      }
      expect(fakes.events).toHaveLength(limit);
    });

    it('does not count a held request on the address', async () => {
      const { limit } = new MarketConfigIdentityPolicy(markets).mailThrottles(
        marketOf(code),
      ).account;
      for (let i = 0; i < limit + 2; i += 1) await start(code);
      expect(fakes.events).toHaveLength(1);
      after(policy.resendSeconds);
      await start(code);
      expect(fakes.events).toHaveLength(2);
    });

    it('does not count a request that the hourly cap held on the address', async () => {
      const { limit } = new MarketConfigIdentityPolicy(markets).mailThrottles(
        marketOf(code),
      ).account;
      await start(code);
      const [key, counter] = [...fakes.throttles.entries()].find(([, c]) =>
        c.kind.endsWith('.global'),
      )!;
      fakes.throttles.set(key, { ...counter, attempts: policy.hourlyCap });
      for (let i = 0; i < limit + 1; i += 1) await start(code, 'late@example.com');
      expect(fakes.events).toHaveLength(1);
      fakes.throttles.set(key, { ...counter, attempts: 0 });
      await start(code, 'late@example.com');
      expect(fakes.events).toHaveLength(2);
    });

    it('lets nobody else end a request whose right code was entered', async () => {
      const { cookie } = await verified(code);
      const mailed = fakes.events.length;
      after(policy.resendSeconds);
      const stranger = await start(code);
      expect(stranger.status).toBe(202);
      expect(fakes.events).toHaveLength(mailed);
      const { reference } = stranger.body as { reference: string };
      expect((await open(code, reference)).status).toBe(400);
      expect((await post(code, '/password', { password: PASSWORD }, cookie)).status).toBe(200);

      // Once used, or once the window ended, the address may start again.
      await start(code);
      expect(fakes.events.filter((e) => e.type === EVENT)).toHaveLength(2);
      after(policy.resendSeconds);
      await verified(code, 'late@example.com');
      after(policy.passwordWindowMinutes * 60);
      const count = fakes.events.length;
      await start(code, 'late@example.com');
      expect(fakes.events).toHaveLength(count + 1);
    });

    it('gives the address its count back for a right code', async () => {
      await verified(code);
      const wrong = [...fakes.throttles.values()].filter((c) => c.kind === 'email-code.account');
      expect(wrong.every((counter) => counter.attempts === 0)).toBe(true);
    });

    it('has an hourly cap of its own', async () => {
      const key = (await start(code), [...fakes.throttles.entries()]).find(([, counter]) =>
        counter.kind.endsWith('.global'),
      )![0];
      fakes.throttles.set(key, { ...fakes.throttles.get(key)!, attempts: policy.hourlyCap });
      expect((await start(code, 'late@example.com')).status).toBe(202);
      expect(fakes.events).toHaveLength(1);
      expect(
        logLines.some((l) => l.msg === 'identity.seller-sign-up-code.hourly-cap-reached'),
      ).toBe(true);
      // The buyers' codes still go.
      await request(app.getHttpServer())
        .post('/identity/customer/email-code')
        .set({ 'x-market-id': code })
        .send({ email: 'shopper@example.com' })
        .expect(202);
      expect(fakes.events.at(-1)!.type).toBe('identity.email-sign-in-code-requested.v1');
    });

    it('tells a verified holder only after the right code, and changes nothing', async () => {
      const account = await unconfirmed(code);
      confirm(account);
      const before = fakes.accounts.get(account.id);
      const { cookie, digits } = await opened(code);
      const wrong = await post(code, '/verify', { code: wrongOf(digits) }, cookie);
      expect(wrong.body).toMatchObject({ code: 'code.invalid' });

      const told = await post(code, '/verify', { code: digits }, cookie);
      expect(told.status).toBe(200);
      expect(told.body).toEqual({ code: 'account-exists' });
      expect(setCookies(told)).toEqual([expect.stringContaining(`${cookieName}=; Max-Age=0`)]);
      expect(fakes.accounts.get(account.id)).toEqual(before);
      expect(fakes.sessions.size).toBe(0);
      expect((await post(code, '/password', { password: PASSWORD }, cookie)).body).toEqual(EXPIRED);
      expect((await signIn(code, OLD_PASSWORD)).status).toBe(200);
    });

    it('does not touch an account that was confirmed after the code was entered', async () => {
      const account = await unconfirmed(code);
      const { cookie } = await verified(code);
      confirm(account);
      const done = await post(code, '/password', { password: PASSWORD }, cookie);
      expect(done.status).toBe(409);
      expect(done.body).toEqual({ statusCode: 409, code: 'account-exists' });
      expect(fakes.accounts.get(account.id)!.credential.passwordHash).toBe(
        fakeHashOf(OLD_PASSWORD),
      );
      expect(fakes.sessions.size).toBe(0);
      expect([...fakes.sellerSignUpJourneys.values()]).toMatchObject([{ hadAccount: true }]);
    });

    it('claims a sign-up nobody confirmed, and leaves its maker no way in', async () => {
      const account = await unconfirmed(code);
      const sellerId = [...fakes.sellerAccess.keys()][0]! as Id<'Seller'>;
      const { marketId } = marketOf(code);
      // Ways in that no unconfirmed account has today; the claim does not rely on that.
      const session = openSession({
        id: '0199dddd-0000-7000-8000-000000000001' as Id<'Session'>,
        marketId,
        accountId: account.id,
        population: 'seller',
        sellerId,
        transport: 'cookie',
        lifetime: new MarketConfigIdentityPolicy(markets).sessionLifetime(
          marketOf(code),
          'seller',
        )!,
        now: START,
      });
      fakes.sessions.set(session.id, { session, tokenHash: 'aa' });
      const challenge = issueChallenge({
        id: '0199dddd-0000-7000-8000-000000000002' as Id<'SignInChallenge'>,
        marketId,
        accountId: account.id,
        purpose: 'second-factor',
        credentialChangedAt: START,
        policy: policy.challenge,
        now: START,
      });
      fakes.challenges.set(challenge.id, { challenge, tokenHash: 'bb' });
      const factor = SecondFactor.startEnrolment({
        id: '0199dddd-0000-7000-8000-000000000003' as Id<'SecondFactor'>,
        marketId,
        accountId: account.id,
        secretCiphertext: 'x',
        now: START,
      });
      fakes.factors.set(account.id, factor.state);
      const link = [...fakes.links.values()][0]!;
      fakes.links.set(link.id, {
        ...link,
        tokenHash: new Uint8Array(32),
        issuedAt: START,
        expiresAt: START.add({ hours: 24 }),
      });

      const { cookie } = await verified(code);
      expect(fakes.accounts.get(account.id)!.emailVerifiedAt).toBeNull();
      const done = await post(code, '/password', { password: PASSWORD }, cookie);
      expect(done.status).toBe(200);

      expect([...fakes.accounts.keys()]).toEqual([account.id]);
      expect([...fakes.sellerAccess.keys()]).toEqual([sellerId]);
      const claimed = fakes.accounts.get(account.id)!;
      expect(claimed.displayName).toBe(NAME);
      expect(claimed.credential.passwordHash).toBe(fakeHashOf(PASSWORD));
      expect(claimed.emailVerifiedAt).not.toBeNull();
      expect(fakes.credentialLocks).toContain(account.id);
      expect(fakes.sessions.get(session.id)!.session.revokedAt).not.toBeNull();
      expect(fakes.challenges.has(challenge.id)).toBe(false);
      expect(fakes.factors.has(account.id)).toBe(false);
      expect(fakes.links.get(link.id)!.tokenHash).toBeNull();
      expect(fakes.events.map((e) => e.type).slice(-3)).toEqual([
        'identity.sign-up-repeated.v1',
        'identity.account-email-verified.v1',
        'identity.seller-registered.v1',
      ]);
      expect(fakes.audits).toHaveLength(3);
      expect((await signIn(code, OLD_PASSWORD)).status).toBe(401);
      // The new session works.
      const session2 = setCookies(done)[0]!.split(';', 1)[0]!;
      const me = await request(app.getHttpServer())
        .get('/identity/seller/session')
        .set({ 'x-market-id': code, cookie: session2 });
      expect(me.status).toBe(200);
    });

    it('sets the password once, within its window, and keeps the Market’s password rules', async () => {
      const { cookie, digits } = await verified(code);
      // A second press or a reload takes the same code again, and no other.
      expect((await post(code, '/verify', { code: digits }, cookie)).body).toMatchObject({
        code: 'password-required',
      });
      expect((await post(code, '/verify', { code: wrongOf(digits) }, cookie)).body).toEqual(
        EXPIRED,
      );

      for (const password of ['short', NORMAL]) {
        const refused = await post(code, '/password', { password }, cookie);
        expect(refused.body).toMatchObject({ statusCode: 400, code: 'password.rejected' });
      }
      const both = await Promise.all([
        post(code, '/password', { password: PASSWORD }, cookie),
        post(code, '/password', { password: PASSWORD }, cookie),
      ]);
      expect(both.map((r) => r.status).sort()).toEqual([200, 400]);
      expect(fakes.accounts.size).toBe(1);

      after(policy.resendSeconds);
      const late = await verified(code, 'late@example.com');
      after(policy.passwordWindowMinutes * 60);
      const hashed = fakes.hashed;
      expect((await post(code, '/password', { password: PASSWORD }, late.cookie)).body).toEqual(
        EXPIRED,
      );
      expect(fakes.hashed).toBe(hashed);
    });

    it('asks the sign-up switch at the first step, at a new code and before the account', async () => {
      const { cookie } = await verified(code);
      const closed = { statusCode: 403, code: 'seller-sign-up.closed' };
      fakes.sellerSignUpOpen = false;
      const events = fakes.events.length;
      for (const email of [EMAIL, 'other@example.com', 'not an address']) {
        expect((await start(code, email)).body).toEqual(closed);
      }
      expect((await post(code, '/resend', {}, cookie)).body).toEqual(closed);
      expect((await post(code, '/password', { password: PASSWORD }, cookie)).body).toEqual(closed);
      expect(fakes.accounts.size).toBe(0);
      expect(fakes.events).toHaveLength(events);
      fakes.sellerSignUpOpen = true;
      expect((await post(code, '/password', { password: PASSWORD }, cookie)).status).toBe(200);
    });

    it('refuses a malformed body before anything is counted', async () => {
      const bad = await start(code, 'not an address');
      expect(bad.body).toMatchObject({
        code: 'validation.failed',
        details: { fields: [{ path: 'email', code: 'format' }] },
      });
      expect(fakes.throttles.size).toBe(0);
      expect((await open(code, 5)).body).toMatchObject({ code: 'validation.failed' });
      expect((await post(code, '/resend', { email: EMAIL })).body).toMatchObject({
        code: 'validation.failed',
      });
    });

    it('logs outcomes only: never the name, the address or a secret', async () => {
      const from = logLines.length;
      const { reference } = (await start(code)).body as { reference: string };
      const page = await open(code, reference);
      const cookie = cookieOf(page);
      const digits = await mailedCode(code);
      await post(code, '/verify', { code: digits }, cookie);
      const done = await post(code, '/password', { password: PASSWORD }, cookie);
      const lines = logLines.slice(from);
      expect(lines.find((l) => l.msg === 'identity.seller-sign-up-code-password')).toMatchObject({
        outcome: 'signed-in',
        marketId: code,
      });
      const text = loggedText(lines);
      const session = cookieOf(done).split('=')[1]!;
      for (const secret of [
        NAME,
        EMAIL,
        NORMAL,
        reference,
        cookie.split('=')[1]!,
        digits,
        PASSWORD,
        session,
      ]) {
        expect(logsContain(text, secret)).toBe(false);
      }
    });
  });

  it('keeps the Markets apart', async () => {
    fakes.reset();
    clock = new FixedClock(START);
    const { reference } = (await start('AU')).body as { reference: string };
    expect((await open('ZZ', reference)).status).toBe(400);
    const { cookie, digits } = await opened('ZZ');
    const value = cookie.split('=')[1]!;
    const crossed = await post(
      'AU',
      '/verify',
      { code: digits },
      `__Host-sign-up-seller-AU=${value}`,
    );
    expect(crossed.body).toEqual(EXPIRED);
  });
});
