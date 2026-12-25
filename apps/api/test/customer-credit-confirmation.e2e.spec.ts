import type { NestExpressApplication } from '@nestjs/platform-express';
import { ok, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
  testMarketContext,
} from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import { IDENTITY_MARKET_POLICY } from '../src/modules/identity/application/ports/identity-market-policy';
import { SendCreditConfirmationMail } from '../src/modules/identity/application/use-cases/send-credit-confirmation-mail.use-case';
import { SendEmailSignInCodeMail } from '../src/modules/identity/application/use-cases/send-email-sign-in-code-mail.use-case';
import { IDENTITY_FACADE, type IdentityFacade } from '../src/modules/identity/contracts';
import type { AccountState } from '../src/modules/identity/domain/account';
import type { CreditConfirmationPolicy } from '../src/modules/identity/domain/credit-confirmation';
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
import { current, SharedTestApps } from './support/shared-test-app';
import type { LogLine } from './support/test-app';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS, TEST_MARKETS } from './support/test-config';

// The buyer's confirmation before spending store credit over HTTP (marketing 3.1e): the real
// guards, controllers, use cases and code secrets, with identity's database ports and the mail
// transport as in-memory fakes and a fixed clock, for both Market fixtures. Australia ships with
// the confirmation off, so its rules are switched on here; one test keeps it as shipped. The
// PostgreSQL statements and the races are in test/db/credit-confirmations.db-spec.ts.

const START = Temporal.Instant.from('2026-12-25T01:00:00Z');
const EMAIL = 'Shopper@Example.com';
const PASSWORD = 'correct horse battery staple';
const CREDIT_EVENT = 'identity.credit-confirmation-requested.v1';
const SIGN_IN_EVENT = 'identity.email-sign-in-code-requested.v1';

const shipped = loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS);
const switchedOn = new MarketConfigIdentityPolicy(
  new MarketRegistry(
    new Map(
      [...shipped].map(([id, market]) => [
        id,
        {
          ...market,
          identity: {
            ...market.identity,
            creditConfirmation: { ...market.identity.creditConfirmation!, enabled: true },
          },
        },
      ]),
    ),
  ),
);
const marketOf = (code: string) => testMarketContext(code, PLATFORM_TENANT_ID);
const policyOf = (code: string): CreditConfirmationPolicy =>
  switchedOn.creditConfirmationPolicy(marketOf(code))!;

/** Route counters that never count: the per-origin route limit is tested in rate-limit specs. */
const UNLIMITED: RateLimitCounters = {
  consume: () => Promise.resolve({ count: 0, msBeforeNext: 0 }),
  giveBack: () => Promise.resolve(),
};

const fakes = new IdentityFakes();
let clock: FixedClock;
let deliveries = 0;

const ACCOUNT_ID = (code: string, n = 1) =>
  `0199${code === 'AU' ? 'aaaa' : 'bbbb'}-0000-7000-8000-00000000000${n}` as Id<'Account'>;

function seed(code: string, overrides: Partial<AccountState> = {}): Id<'Account'> {
  const id = overrides.id ?? ACCOUNT_ID(code);
  fakes.seedAccount({
    id,
    marketId: code as AccountState['marketId'],
    population: 'customer',
    email: { typed: EMAIL, normalized: EMAIL.toLowerCase() },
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

interface Buyer {
  readonly code: string;
  readonly headers: Record<string, string>;
  readonly sessionId: Id<'Session'>;
}

describe('credit confirmation over HTTP (integration)', () => {
  let app: NestExpressApplication;
  const apps = new SharedTestApps();
  let logLines: LogLine[];
  const http = () => request(app.getHttpServer());

  async function boot(asShipped = false) {
    ({ app, logLines } = await apps.get(asShipped ? 'as-shipped' : 'switched-on', {
      env: { LOG_LEVEL: 'info' },
      override: (builder) => {
        const built = fakes
          .override(builder)
          .overrideProvider(CLOCK)
          .useValue(current(() => clock))
          .overrideProvider(RATE_LIMIT_COUNTERS)
          .useValue(UNLIMITED);
        return asShipped
          ? built
          : built.overrideProvider(IDENTITY_MARKET_POLICY).useValue(switchedOn);
      },
    }));
  }

  beforeEach(() => {
    fakes.reset();
    clock = new FixedClock(START);
  });
  afterAll(() => apps.close());

  async function signIn(code: string, email = EMAIL): Promise<Buyer> {
    const known = new Set(fakes.sessions.keys());
    const response = await http()
      .post('/identity/customer/sign-in')
      .set({ 'x-market-id': code })
      .send({ email, password: PASSWORD });
    expect(response.status).toBe(200);
    const [line] = response.headers['set-cookie'] as unknown as string[];
    return {
      code,
      headers: {
        'x-market-id': code,
        cookie: line!.split(';', 1)[0]!,
        'x-csrf-token': (response.body as { csrfToken: string }).csrfToken,
      },
      sessionId: [...fakes.sessions.keys()].find((id) => !known.has(id)) as Id<'Session'>,
    };
  }

  const start = (buyer: Buyer) =>
    http().post('/identity/customer/credit-confirmation').set(buyer.headers).send();
  const verify = (buyer: Buyer, digits: string) =>
    http()
      .post('/identity/customer/credit-confirmation/verify')
      .set(buyer.headers)
      .send({ code: digits });

  /** Runs a mail handler for the latest event of its kind; the mailed six digits, or null. */
  async function mailed(code: string, type: string): Promise<string | null> {
    const event = fakes.events.filter((e) => e.type === type).at(-1)!;
    deliveries += 1;
    const before = fakes.mails.length;
    const credit = type === CREDIT_EVENT;
    const result = await app
      .get<SendCreditConfirmationMail | SendEmailSignInCodeMail>(
        credit ? SendCreditConfirmationMail : SendEmailSignInCodeMail,
      )
      .execute(testCallContext(marketOf(code), 'system', 'credit-code-e2e-0001'), {
        delivery: {
          eventId: `0199eeee-0000-7000-8000-${String(deliveries).padStart(12, '0')}` as Id<'event'>,
          subscriber: credit
            ? 'identity.credit-confirmation-mail'
            : 'identity.email-sign-in-code-mail',
          attempt: 1,
        },
        codeId: (event.payload as { codeId: Id }).codeId,
      });
    expect(result.ok).toBe(true);
    if (fakes.mails.length === before) return null;
    return /\n(\d{6})\n/.exec(fakes.mails.at(-1)!.text)![1]!;
  }

  async function codeFor(buyer: Buyer): Promise<string> {
    expect((await start(buyer)).status).toBe(202);
    return (await mailed(buyer.code, CREDIT_EVENT))!;
  }

  const check = (buyer: Buyer, aboveLimit = false, accountId = ACCOUNT_ID(buyer.code)) =>
    app.get<IdentityFacade>(IDENTITY_FACADE).creditSpendCheck(
      testCallContext(
        marketOf(buyer.code),
        testAuthenticatedActor(marketOf(buyer.code), {
          population: 'customer',
          accountId,
          sessionId: buyer.sessionId,
          sellerId: null,
        }),
      ),
      { aboveLimit },
    );

  /** A wrong code for this one: the last digit moved on. */
  const wrong = (digits: string) => `${digits.slice(0, 5)}${(Number(digits[5]) + 1) % 10}`;

  it('logs outcomes with the correlation id, never the address or the code', async () => {
    await boot();
    seed('AU');
    const buyer = await signIn('AU');
    const digits = await codeFor(buyer);
    const response = await verify(buyer, digits);

    const line = logLines.find((l) => l.msg === 'identity.verify-credit-confirmation');
    expect(line).toMatchObject({
      outcome: 'credit-confirmed',
      marketId: 'AU',
      correlationId: response.headers['x-correlation-id'] as string,
    });
    const all = loggedText(logLines);
    for (const secret of [EMAIL, EMAIL.toLowerCase(), digits]) {
      expect(logsContain(all, secret)).toBe(false);
    }
  });

  it('is absent, and lets no credit through, while the Market has it off', async () => {
    await boot(true);
    seed('AU');
    const buyer = await signIn('AU');

    const started = await start(buyer);
    expect(started.status).toBe(404);
    expect(started.body).toEqual({ statusCode: 404, code: 'credit-confirmation.unavailable' });
    expect((await verify(buyer, '123456')).status).toBe(404);
    expect(await check(buyer)).toEqual({ ok: false, error: { code: 'access.unavailable' } });
  });

  describe.each(TEST_MARKETS)('in market %s', (code) => {
    it('mails a code to the account and confirms this session only', async () => {
      await boot();
      seed(code);
      const buyer = await signIn(code);
      const other = await signIn(code);
      expect(await check(buyer)).toEqual(ok({ code: 'confirmation-required' }));

      const started = await start(buyer);
      expect(started.status).toBe(202);
      expect(started.headers['cache-control']).toBe('no-store');
      expect(started.body).toEqual({
        code: 'credit-confirmation.sent',
        expiresInSeconds: policyOf(code).code.challenge.lifetimeSeconds,
        resendAfterSeconds: policyOf(code).code.resendSeconds,
      });
      const events = fakes.events.filter((e) => e.type === CREDIT_EVENT);
      expect(events).toHaveLength(1);
      expect(Object.keys(events[0]!.payload as object)).toEqual(['codeId']);
      const digits = (await mailed(code, CREDIT_EVENT))!;
      expect(fakes.mails.at(-1)!.to).toBe(EMAIL);
      expect(fakes.mails.at(-1)!.subject).not.toMatch(/\d{6}/);

      // The code of one session does nothing in another one.
      expect((await verify(other, digits)).body).toEqual({ statusCode: 400, code: 'code.expired' });

      const sessions = fakes.sessions.size;
      const confirmed = await verify(buyer, `${digits.slice(0, 3)} ${digits.slice(3)}`);
      expect(confirmed.status).toBe(200);
      expect(confirmed.body).toEqual({ code: 'credit-confirmed' });
      expect(confirmed.headers['set-cookie']).toBeUndefined();
      expect(fakes.sessions.size).toBe(sessions);
      expect(fakes.records.at(-1)).toMatchObject({
        accountId: ACCOUNT_ID(code),
        outcome: 'credit-confirmed',
      });

      // Asking uses nothing up; the other session still needs its own code.
      expect(await check(buyer, true)).toEqual(ok({ code: 'allowed' }));
      expect(await check(buyer, true)).toEqual(ok({ code: 'allowed' }));
      expect(await check(other)).toEqual(ok({ code: 'confirmation-required' }));

      // Used once.
      expect((await verify(buyer, digits)).body).toMatchObject({ code: 'code.expired' });
    });

    it('asks again above the limit once the confirmation is no longer recent', async () => {
      await boot();
      seed(code);
      const buyer = await signIn(code);
      await verify(buyer, await codeFor(buyer));

      clock = new FixedClock(START.add({ minutes: policyOf(code).freshMinutes }));
      expect(await check(buyer, true)).toEqual(ok({ code: 'confirmation-required' }));
      expect(await check(buyer, false)).toEqual(ok({ code: 'allowed' }));

      clock = new FixedClock(START.add({ minutes: policyOf(code).lifetimeMinutes }));
      expect(await check(buyer, false)).toEqual(ok({ code: 'confirmation-required' }));
    });

    it('never mixes with the sign-in code, in either direction', async () => {
      await boot();
      seed(code);
      const buyer = await signIn(code);
      const creditDigits = await codeFor(buyer);
      const asked = await http()
        .post('/identity/customer/email-code')
        .set({ 'x-market-id': code })
        .send({ email: EMAIL });
      const [line] = asked.headers['set-cookie'] as unknown as string[];
      const signInDigits = (await mailed(code, SIGN_IN_EVENT))!;
      const sessions = fakes.sessions.size;

      // Six random digits can be the same by chance: then the comparison would prove nothing.
      if (signInDigits !== creditDigits) {
        const asCredit = await verify(buyer, signInDigits);
        expect(asCredit.body).toMatchObject({ code: 'code.invalid' });
        const asSignIn = await http()
          .post('/identity/customer/email-code/verify')
          .set({ 'x-market-id': code, cookie: line!.split(';', 1)[0]! })
          .send({ code: creditDigits });
        expect(asSignIn.status).toBe(400);
        expect(asSignIn.body).toMatchObject({ code: 'code.invalid' });
      }
      expect(fakes.sessions.size).toBe(sessions);
      expect(await check(buyer)).toEqual(ok({ code: 'confirmation-required' }));
    });

    it('mails no second code within the resend gap, then a new one replaces the old', async () => {
      await boot();
      seed(code);
      const buyer = await signIn(code);
      const first = await codeFor(buyer);
      const { resendSeconds, challenge } = policyOf(code).code;

      clock = new FixedClock(START.add({ seconds: 10 }));
      const early = await start(buyer);
      expect(early.body).toEqual({
        code: 'credit-confirmation.sent',
        expiresInSeconds: challenge.lifetimeSeconds - 10,
        resendAfterSeconds: resendSeconds - 10,
      });
      expect(fakes.events.filter((e) => e.type === CREDIT_EVENT)).toHaveLength(1);

      clock = new FixedClock(START.add({ seconds: resendSeconds }));
      const second = await codeFor(buyer);
      if (second !== first) {
        expect((await verify(buyer, first)).body).toMatchObject({ code: 'code.invalid' });
      }
      expect((await verify(buyer, second)).status).toBe(200);
    });

    it('refuses an expired code', async () => {
      await boot();
      seed(code);
      const buyer = await signIn(code);
      const digits = await codeFor(buyer);

      clock = new FixedClock(START.add({ seconds: policyOf(code).code.challenge.lifetimeSeconds }));
      expect((await verify(buyer, digits)).body).toEqual({ statusCode: 400, code: 'code.expired' });
    });

    it('stops a code after its attempts, the right digits included', async () => {
      await boot();
      seed(code);
      const buyer = await signIn(code);
      const digits = await codeFor(buyer);
      const { maxAttempts } = policyOf(code).code.challenge;

      for (let left = maxAttempts - 1; left > 0; left -= 1) {
        const response = await verify(buyer, wrong(digits));
        expect(response.status).toBe(400);
        expect(response.body).toEqual({
          statusCode: 400,
          code: 'code.invalid',
          details: { attemptsLeft: left },
        });
      }
      for (const digitsNow of [wrong(digits), digits]) {
        expect((await verify(buyer, digitsNow)).body).toEqual({
          statusCode: 400,
          code: 'code.attempts-exhausted',
        });
      }
      expect(await check(buyer)).toEqual(ok({ code: 'confirmation-required' }));
    });

    it('locks the codes after too many wrong ones, and leaves the sign-in open', async () => {
      await boot();
      seed(code);
      const buyer = await signIn(code);
      const { failedThrottle, resendSeconds, challenge } = policyOf(code).code;
      let digits = await codeFor(buyer);
      for (let failed = 0; failed < failedThrottle.limit; failed += 1) {
        if (failed > 0 && failed % challenge.maxAttempts === 0) {
          clock = new FixedClock(clock.now().add({ seconds: resendSeconds }));
          // The mail counter is not under test here.
          fakes.throttles.forEach((row, key) => {
            if (row.kind.startsWith('mail.')) fakes.throttles.delete(key);
          });
          digits = await codeFor(buyer);
        }
        await verify(buyer, wrong(digits));
      }
      clock = new FixedClock(clock.now().add({ seconds: resendSeconds }));
      fakes.throttles.forEach((row, key) => {
        if (row.kind.startsWith('mail.')) fakes.throttles.delete(key);
      });
      const locked = await verify(buyer, await codeFor(buyer));

      expect(locked.status).toBe(429);
      expect(locked.body).toMatchObject({ code: 'code.locked' });
      expect(Number(locked.headers['retry-after'])).toBeGreaterThan(0);
      await signIn(code);
    });

    it('locks credit after a password change, in every session, until the lock ends', async () => {
      await boot();
      seed(code);
      const buyer = await signIn(code);
      const digits = await codeFor(buyer);
      await verify(buyer, digits);
      expect(await check(buyer)).toEqual(ok({ code: 'allowed' }));

      const changed = await http()
        .post('/identity/customer/change-password')
        .set(buyer.headers)
        .send({ currentPassword: PASSWORD, newPassword: 'another long passphrase here' });
      expect(changed.status).toBe(200);

      const until = START.add({ hours: policyOf(code).lockHours });
      expect(fakes.stepUpProofs.size).toBe(0);
      expect(await check(buyer)).toEqual(ok({ code: 'locked', until }));
      const known = [...fakes.sessions.values()].at(-1)!.session.id;
      const [line] = changed.headers['set-cookie'] as unknown as string[];
      const now: Buyer = {
        code,
        sessionId: known,
        headers: {
          'x-market-id': code,
          cookie: line!.split(';', 1)[0]!,
          'x-csrf-token': (changed.body as { csrfToken: string }).csrfToken,
        },
      };
      const refused = await start(now);
      expect(refused.status).toBe(409);
      expect(refused.body).toEqual({
        statusCode: 409,
        code: 'credit.locked',
        details: { until: until.toString() },
      });
      expect(fakes.events.filter((e) => e.type === CREDIT_EVENT)).toHaveLength(1);

      clock = new FixedClock(until);
      expect(await check(now)).toEqual(ok({ code: 'confirmation-required' }));
    });

    it('removes a code that was open when the sign-in details changed', async () => {
      await boot();
      const accountId = seed(code);
      const buyer = await signIn(code);
      const digits = await codeFor(buyer);

      await fakes.creditConfirmationRepository.recordSignInChange(marketOf(code), accountId, START);

      expect(fakes.creditCodes.size).toBe(0);
      expect((await verify(buyer, digits)).body).toMatchObject({ code: 'credit.locked' });
    });

    it('refuses without a session, without the CSRF token and for an unverified email', async () => {
      await boot();
      const accountId = seed(code);
      const buyer = await signIn(code);

      const bare = await http()
        .post('/identity/customer/credit-confirmation')
        .set({ 'x-market-id': code })
        .send();
      expect(bare.status).toBe(401);
      const withoutToken = { 'x-market-id': code, cookie: buyer.headers['cookie']! };
      expect((await start({ ...buyer, headers: withoutToken })).status).toBe(403);

      const state = fakes.accounts.get(accountId)!;
      fakes.accounts.set(accountId, { ...state, emailVerifiedAt: null });
      const unverified = await start(buyer);
      expect(unverified.status).toBe(403);
      expect(unverified.body).toEqual({ statusCode: 403, code: 'account.email-unverified' });
      expect(fakes.events.filter((e) => e.type === CREDIT_EVENT)).toHaveLength(0);
    });

    it('refuses a malformed code before any counter', async () => {
      await boot();
      seed(code);
      const buyer = await signIn(code);
      const response = await verify(buyer, '12ab');

      expect(response.status).toBe(400);
      expect(response.body).toEqual({
        statusCode: 400,
        code: 'validation.failed',
        details: { fields: [{ path: 'code', code: 'format' }] },
      });
      expect([...fakes.throttles.values()].some((t) => t.kind === 'credit-code.account')).toBe(
        false,
      );
    });

    it('mails nothing for a request that is gone or replaced', async () => {
      await boot();
      seed(code);
      const buyer = await signIn(code);
      await start(buyer);
      fakes.creditCodes.clear();

      expect(await mailed(code, CREDIT_EVENT)).toBeNull();
    });

    it('answers the check only to a customer account of this Market', async () => {
      await boot();
      seed(code);
      const buyer = await signIn(code);

      const facade = app.get<IdentityFacade>(IDENTITY_FACADE);
      expect(
        await facade.creditSpendCheck(testCallContext(marketOf(code), 'anonymous'), {
          aboveLimit: false,
        }),
      ).toMatchObject({ ok: false });
      const elsewhere = TEST_MARKETS.find((other) => other !== code)!;
      expect(await check(buyer, false, ACCOUNT_ID(elsewhere))).toEqual({
        ok: false,
        error: { code: 'access.denied' },
      });
    });
  });
});
