import type { NestExpressApplication } from '@nestjs/platform-express';
import { Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import request from 'supertest';
import type { AccountState } from '../src/modules/identity/domain/account';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { MemoryRateLimitCounters } from './support/memory-rate-limit-counters';
import { createTestApp, type LogLine } from './support/test-app';
import { TEST_MARKETS } from './support/test-config';

// Google One Tap over HTTP (guest sign-up phase 4): the real guards, controller, use cases and flow
// secrets, with identity's database ports and the provider as in-memory fakes. The checks of the
// credential itself are oidc-sign-in-providers.spec.ts; the table, its races and its rollback are
// db/one-tap.db-spec.ts.

const BASE = '/identity/customer/social/google/one-tap';
const EMAIL = 'shopper@example.com';
const PASSWORD = 'correct horse battery staple';
const SUBJECT = 'google-sub-1';
const NOT_CONFIGURED = { statusCode: 404, code: 'sign-in-provider.not-configured' };
const fakes = new IdentityFakes();
const counters = new MemoryRateLimitCounters();

function seed(code: string, overrides: Partial<AccountState> = {}): Id<'Account'> {
  const now = Temporal.Instant.from('2026-10-01T00:00:00Z');
  const id = `0199${code === 'AU' ? 'aaaa' : 'bbbb'}-0000-7000-8000-000000000001` as Id<'Account'>;
  fakes.seedAccount({
    id,
    marketId: code as AccountState['marketId'],
    population: 'customer',
    email: { typed: EMAIL, normalized: EMAIL },
    displayName: null,
    status: 'active',
    emailVerifiedAt: now,
    existingAccountNoticeAt: null,
    signedUpAt: now,
    createdAt: now,
    version: 1,
    credential: { passwordHash: fakeHashOf(PASSWORD), changedAt: now },
    ...overrides,
  });
  return id;
}

/** Every Set-Cookie line by cookie name. */
const cookiesOf = (response: request.Response): Record<string, string> =>
  Object.fromEntries(
    ((response.headers['set-cookie'] ?? []) as unknown as string[]).map((line) => [
      line.split('=', 1)[0]!,
      line,
    ]),
  );
const pairOf = (line: string): string => line.split(';', 1)[0]!;

describe('Google One Tap over HTTP (integration)', () => {
  let app: NestExpressApplication;
  let logLines: LogLine[];

  beforeAll(async () => {
    ({ app, logLines } = await createTestApp({
      env: { LOG_LEVEL: 'info' },
      rateLimitCounters: counters,
      override: (builder) => fakes.override(builder),
    }));
  });
  beforeEach(() => {
    fakes.reset();
    counters.reset();
    fakes.provider.configured = true;
    fakes.provider.oneTap = true;
    logLines.length = 0;
  });
  afterAll(() => app.close());

  function post(code: string, path: string, body?: object, headers: Record<string, string> = {}) {
    const call = request(app.getHttpServer())
      .post(`${BASE}${path}`)
      .set({ 'x-market-id': code, ...headers });
    return body === undefined ? call : call.send(body);
  }

  describe.each(TEST_MARKETS)('in market %s', (code) => {
    const session = `__Host-session-customer-${code}`;
    const flowName = `__Host-one-tap-customer-${code}`;
    const ticketName = `__Host-one-tap-ticket-customer-${code}`;
    const accountsHere = () => [...fakes.accounts.values()].filter((a) => a.marketId === code);

    /** Starts: this browser's cookie, the nonce, and the credential Google would then give. */
    async function start() {
      const response = await post(code, '/start');
      expect(response.status).toBe(200);
      const { nonce } = response.body as { nonce: string };
      const line = cookiesOf(response)[flowName]!;
      return { response, nonce, line, cookie: pairOf(line), credential: `google.token.${nonce}` };
    }
    async function toConfirm() {
      const { cookie, credential } = await start();
      const response = await post(code, '', { credential }, { cookie });
      expect(response.body).toEqual({ code: 'confirm-needed', windowSeconds: 600 });
      const line = cookiesOf(response)[ticketName]!;
      return { response, line, ticket: pairOf(line) };
    }
    /** Signs up through One Tap, so the person's account is connected. */
    async function connect() {
      const { ticket } = await toConfirm();
      const response = await post(code, '/confirm', {}, { cookie: ticket });
      expect(response.body).toMatchObject({ code: 'signed-in', created: true });
      return response;
    }

    it.each([
      ['the recorded legal answer', () => (fakes.provider.oneTap = false)],
      ['the keys or the redirect address', () => (fakes.provider.configured = false)],
      ['the admin’s Google method', () => (fakes.provider.switchedOn = false)],
    ])('has no route without %s, also for what is under way', async (_name, switchOff) => {
      const { cookie, credential } = await start();
      const { ticket } = await toConfirm();
      switchOff();

      for (const response of [
        await post(code, '/start'),
        await post(code, '', { credential }, { cookie }),
        await post(code, '/confirm', {}, { cookie: ticket }),
        await post(code, '/dismiss', undefined, { cookie: ticket }),
      ]) {
        expect(response.status).toBe(404);
        expect(response.body).toEqual(NOT_CONFIGURED);
        expect(cookiesOf(response)[session]).toBeUndefined();
      }
      expect(accountsHere()).toHaveLength(0);
      // "Not now" removes the address also then.
      expect(fakes.oneTapTickets.size).toBe(0);
    });

    it('starts with a nonce and a strict cookie, and stores nothing', async () => {
      const { response, nonce, line } = await start();

      expect(response.body).toEqual({ code: 'one-tap.started', nonce });
      expect(nonce).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(line).toMatch(
        new RegExp(
          `^${flowName}=[A-Za-z0-9_-]{43}; Max-Age=600; Path=/; Secure; HttpOnly; SameSite=Strict$`,
        ),
      );
      expect(line).not.toContain(nonce);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(fakes.oneTapNonces.size + fakes.oneTapTickets.size).toBe(0);
    });

    it('asks a new person to confirm and creates nothing before that', async () => {
      const { response, line } = await toConfirm();

      expect(line).toMatch(
        new RegExp(
          `^${ticketName}=[A-Za-z0-9_-]{43}; Max-Age=600; Path=/; Secure; HttpOnly; SameSite=Strict$`,
        ),
      );
      const cookies = cookiesOf(response);
      expect(cookies[flowName]).toContain('Max-Age=0');
      expect(cookies[session]).toBeUndefined();
      expect(accountsHere()).toHaveLength(0);
      expect(fakes.externalIdentities.size).toBe(0);
      expect(fakes.events).toHaveLength(0);
    });

    it('creates the verified account on confirm, once, and signs it in', async () => {
      const { ticket } = await toConfirm();

      const response = await post(
        code,
        '/confirm',
        { source: 'other', arm: 'A' },
        { cookie: ticket },
      );

      expect(response.status).toBe(200);
      expect(response.body).toEqual({
        code: 'signed-in',
        created: true,
        csrfToken: expect.stringMatching(/^[A-Za-z0-9_-]{20,}$/) as string,
      });
      const cookies = cookiesOf(response);
      expect(cookies[ticketName]).toContain('Max-Age=0');
      expect(accountsHere()).toEqual([
        expect.objectContaining({ population: 'customer', status: 'active' }),
      ]);
      expect(accountsHere()[0]!.emailVerifiedAt).not.toBeNull();
      expect([...fakes.externalIdentities.values()]).toEqual([
        expect.objectContaining({
          accountId: accountsHere()[0]!.id,
          provider: 'google',
          subject: SUBJECT,
        }),
      ]);
      expect([...fakes.signUpSources.values()]).toEqual([
        expect.objectContaining({ source: 'other', arm: 'A' }),
      ]);
      expect(fakes.events.map((e) => e.type)).toContain('identity.customer-account-registered.v1');
      const described = await request(app.getHttpServer())
        .get('/identity/customer/session')
        .set({ 'x-market-id': code, cookie: pairOf(cookies[session]!) });
      expect(described.body).toMatchObject({
        email: EMAIL,
        csrfToken: (response.body as { csrfToken: string }).csrfToken,
      });

      const again = await post(code, '/confirm', {}, { cookie: ticket });
      expect(again.status).toBe(400);
      expect(again.body).toEqual({ statusCode: 400, code: 'one-tap.expired' });
      expect(accountsHere()).toHaveLength(1);
    });

    it('signs a connected account in at once', async () => {
      await connect();
      const { cookie, credential } = await start();

      const response = await post(code, '', { credential }, { cookie });

      expect(response.status).toBe(200);
      expect(response.body).toEqual({
        code: 'signed-in',
        csrfToken: expect.stringMatching(/^[A-Za-z0-9_-]{20,}$/) as string,
      });
      const cookies = cookiesOf(response);
      expect(cookies[session]).toMatch(/Max-Age=\d+; Path=\/; Secure; HttpOnly; SameSite=Lax$/);
      expect(cookies[flowName]).toContain('Max-Age=0');
      expect(accountsHere()).toHaveLength(1);
      expect(fakes.records.filter((r) => r.outcome === 'signed-in')).toHaveLength(2);
    });

    it('never connects an existing account: at the credential, and again at confirm', async () => {
      const { ticket } = await toConfirm();
      seed(code);

      const confirmed = await post(code, '/confirm', {}, { cookie: ticket });
      expect(confirmed.status).toBe(200);
      expect(confirmed.body).toEqual({ code: 'link-required' });
      const { cookie, credential } = await start();
      const answered = await post(code, '', { credential }, { cookie });
      expect(answered.body).toEqual({ code: 'link-required' });
      expect(cookiesOf(answered)[ticketName]).toContain('Max-Age=0');

      for (const response of [confirmed, answered]) {
        expect(cookiesOf(response)[session]).toBeUndefined();
      }
      expect(accountsHere()).toHaveLength(1);
      expect(fakes.externalIdentities.size).toBe(0);
    });

    it('refuses a disabled account without a session', async () => {
      await connect();
      const [account] = accountsHere();
      fakes.seedAccount({ ...account!, status: 'disabled' });
      const { cookie, credential } = await start();

      const response = await post(code, '', { credential }, { cookie });

      expect(response.status).toBe(403);
      expect(response.body).toEqual({ statusCode: 403, code: 'account.disabled' });
      expect(cookiesOf(response)[session]).toBeUndefined();
    });

    it('takes a credential once, and a second try leaves the confirm step alone', async () => {
      const { cookie, credential } = await start();
      const first = await post(code, '', { credential }, { cookie });
      expect(first.body).toMatchObject({ code: 'confirm-needed' });

      const second = await post(code, '', { credential }, { cookie });

      expect(second.status).toBe(400);
      expect(second.body).toEqual({ statusCode: 400, code: 'one-tap.rejected' });
      expect(cookiesOf(second)[ticketName]).toBeUndefined();
      const ticket = pairOf(cookiesOf(first)[ticketName]!);
      const confirmed = await post(code, '/confirm', {}, { cookie: ticket });
      expect(confirmed.body).toMatchObject({ code: 'signed-in', created: true });
    });

    it('refuses the credential of another browser, and one without our cookie', async () => {
      const mine = await start();
      const theirs = await start();
      const attempts: Record<string, string>[] = [
        { cookie: mine.cookie },
        {},
        { cookie: `${flowName}=short` },
        { cookie: `${theirs.cookie}; ${mine.cookie}` },
      ];
      for (const headers of attempts) {
        const response = await post(code, '', { credential: theirs.credential }, headers);
        expect(response.status).toBe(400);
        expect(response.body).toEqual({ statusCode: 400, code: 'one-tap.rejected' });
        expect(cookiesOf(response)[session]).toBeUndefined();
      }
      expect(fakes.oneTapNonces.size).toBe(0);
    });

    it('never replaces a session: with any session cookie every step is refused', async () => {
      const { cookie, credential } = await start();
      const { ticket } = await toConfirm();
      for (const own of [`${session}=whatever`, `${session}=a; ${session}=b`]) {
        for (const response of [
          await post(code, '/start', undefined, { cookie: own }),
          await post(code, '', { credential }, { cookie: `${cookie}; ${own}` }),
          await post(code, '/confirm', {}, { cookie: `${ticket}; ${own}` }),
        ]) {
          expect(response.status).toBe(409);
          expect(response.body).toEqual({ statusCode: 409, code: 'session.exists' });
          expect(response.headers['set-cookie']).toBeUndefined();
        }
      }
      expect(accountsHere()).toHaveLength(0);
    });

    it('forgets the person on "Not now", and answers the same without a ticket', async () => {
      const { ticket } = await toConfirm();
      expect(fakes.oneTapTickets.size).toBe(1);

      const response = await post(code, '/dismiss', undefined, { cookie: ticket });

      expect(response.status).toBe(204);
      expect(cookiesOf(response)[ticketName]).toContain('Max-Age=0');
      expect(fakes.oneTapTickets.size).toBe(0);
      expect((await post(code, '/dismiss')).status).toBe(204);
      const late = await post(code, '/confirm', {}, { cookie: ticket });
      expect(late.body).toEqual({ statusCode: 400, code: 'one-tap.expired' });
      expect(accountsHere()).toHaveLength(0);
    });

    it('keeps the flow for another try while the provider is unavailable', async () => {
      const { cookie, credential } = await start();
      fakes.provider.failure = 'provider.unavailable';

      const response = await post(code, '', { credential }, { cookie });

      expect(response.status).toBe(503);
      expect(response.headers['set-cookie']).toBeUndefined();
      fakes.provider.failure = null;
      expect((await post(code, '', { credential }, { cookie })).status).toBe(200);
    });

    it('counts nothing with Global Privacy Control, and takes no other source', async () => {
      const { ticket } = await toConfirm();
      for (const body of [{ source: 'popup' }, { arm: 'A' }, { email: EMAIL }]) {
        const response = await post(code, '/confirm', body, { cookie: ticket });
        expect(response.status).toBe(400);
        expect(response.body).toMatchObject({ code: 'validation.failed' });
      }
      const response = await post(
        code,
        '/confirm',
        { source: 'other', arm: 'B' },
        { cookie: ticket, 'sec-gpc': '1' },
      );
      expect(response.body).toMatchObject({ code: 'signed-in', created: true });
      expect(fakes.signUpSources.size).toBe(0);
    });
  });

  it('takes JSON only, at most 4 KiB, with nothing but the credential', async () => {
    const start = await post('AU', '/start');
    const cookie = pairOf(cookiesOf(start)['__Host-one-tap-customer-AU']!);

    const large = await post('AU', '', { credential: 'x'.repeat(4100) }, { cookie });
    expect(large.status).toBe(413);
    expect(large.body).toMatchObject({ code: 'request.body-too-large' });
    const slash = await post('AU', '/?a=b', { credential: 'x'.repeat(4100) }, { cookie });
    expect(slash.status).toBe(413);
    const nested = await request(app.getHttpServer())
      .post(BASE)
      .set({ 'x-market-id': 'AU', cookie, 'content-type': 'application/json' })
      .send(`{"credential":${'['.repeat(10_000)}${']'.repeat(10_000)}}`);
    expect(nested.status).toBe(400);
    const extra = await post('AU', '', { credential: 'x', email: EMAIL }, { cookie });
    expect(extra.status).toBe(400);
    expect(extra.body).toMatchObject({ code: 'validation.failed' });
    const form = await request(app.getHttpServer())
      .post(BASE)
      .set({ 'x-market-id': 'AU', cookie, 'content-type': 'text/plain' })
      .send('credential=x');
    expect(form.status).toBe(415);
    expect(fakes.provider.credentials).toHaveLength(0);
  });

  it('refuses a request of another site', async () => {
    for (const path of ['/start', '', '/confirm', '/dismiss']) {
      const response = await post('AU', path, {}, { origin: 'https://evil.example' });
      expect(response.status).toBe(403);
      expect(response.body).toMatchObject({ code: 'request.csrf' });
    }
  });

  it('never logs or answers the credential, the nonce, the ticket, the address or the Google id', async () => {
    const started = await post('AU', '/start');
    const { nonce } = started.body as { nonce: string };
    const flow = pairOf(cookiesOf(started)['__Host-one-tap-customer-AU']!);
    const credential = `google.token.${nonce}`;
    const answered = await post('AU', '', { credential }, { cookie: flow });
    const ticket = pairOf(cookiesOf(answered)['__Host-one-tap-ticket-customer-AU']!);
    const replayed = await post('AU', '', { credential }, { cookie: flow });
    const invalid = await post('AU', '', { credential, other: credential }, { cookie: flow });
    const confirmed = await post('AU', '/confirm', {}, { cookie: ticket });
    const again = await post('AU', '/confirm', {}, { cookie: ticket });
    const dismissed = await post('AU', '/dismiss', undefined, { cookie: ticket });

    expect(
      logLines
        .filter((line) => String(line.msg).startsWith('identity.customer-one-tap'))
        .map((line) => line.outcome),
    ).toEqual([
      'started',
      'confirm-needed',
      'credential.used',
      'validation.failed',
      'signed-up',
      'ticket.expired',
      'dismissed',
    ]);
    const logs = JSON.stringify(logLines);
    const answers = JSON.stringify(
      [answered, replayed, invalid, confirmed, again, dismissed].map((r) => r.body as unknown),
    );
    for (const secret of [
      credential,
      nonce,
      flow.split('=')[1]!,
      ticket.split('=')[1]!,
      EMAIL,
      SUBJECT,
    ]) {
      expect(logs).not.toContain(secret);
      expect(answers).not.toContain(secret);
    }
  });
});
