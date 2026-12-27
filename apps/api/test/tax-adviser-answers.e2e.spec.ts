import type { NestExpressApplication } from '@nestjs/platform-express';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import { CreateAdviserAnswer } from '../src/modules/tax/application/use-cases/create-adviser-answer.use-case';
import { DiscardAdviserAnswer } from '../src/modules/tax/application/use-cases/discard-adviser-answer.use-case';
import { DownloadAdviserLetter } from '../src/modules/tax/application/use-cases/download-adviser-letter.use-case';
import { ListAdviserAnswers } from '../src/modules/tax/application/use-cases/list-adviser-answers.use-case';
import { RecordAdviserAnswer } from '../src/modules/tax/application/use-cases/record-adviser-answer.use-case';
import { UploadAdviserLetter } from '../src/modules/tax/application/use-cases/upload-adviser-letter.use-case';
import { WithdrawAdviserAnswer } from '../src/modules/tax/application/use-cases/withdraw-adviser-answer.use-case';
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

// The routes of the tax adviser's answers and letters (admin) over HTTP: the real guards and controllers;
// the use cases are stubs, so this proves the session, the panel population, CSRF, the closed bodies, the
// larger body of an upload, the answer shape and how a letter is sent. The use cases have a database spec.

const START = Temporal.Instant.from('2026-10-14T10:00:00Z');
const LIFETIME = { idleTimeoutSeconds: 3600, absoluteLifetimeSeconds: 7200 };
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const OWNER = id<'Account'>(0xa101);
const ADMIN = id<'Account'>(0xa001);
const SELLER = id<'Seller'>(0xb020);
const fakes = new IdentityFakes();
const tokens = new RandomSessionTokens();

describe.each(TEST_MARKETS)('answers of the tax adviser over HTTP in market %s', (code) => {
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
          .overrideProvider(CreateAdviserAnswer)
          .useValue(stub('create'))
          .overrideProvider(DiscardAdviserAnswer)
          .useValue(stub('discard'))
          .overrideProvider(DownloadAdviserLetter)
          .useValue(stub('download'))
          .overrideProvider(ListAdviserAnswers)
          .useValue(stub('list'))
          .overrideProvider(RecordAdviserAnswer)
          .useValue(stub('record'))
          .overrideProvider(UploadAdviserLetter)
          .useValue(stub('upload'))
          .overrideProvider(WithdrawAdviserAnswer)
          .useValue(stub('withdraw')),
    }));
    await app.get(SeedRoles).execute(testCallContext(marketOf(), 'system', 'cp-seed-0001'), {});
    const ownerRole = [...fakes.roles.values()].find(
      (r) => r.marketId === code && r.scope === 'seller' && r.seedCode === 'seller-owner',
    )!.id;
    fakes.seedSellerAccess({
      sellerId: SELLER,
      marketId,
      origin: 'self',
      state: 'approved',
      stateChangedAt: START,
      reapplyCount: 0,
      registeredAt: START,
      version: 3,
      createdAt: START,
    });
    for (const [accountId, population, label] of [
      [OWNER, 'seller', 'owner'],
      [ADMIN, 'admin', 'admin'],
    ] as const) {
      fakes.seedAccount({
        id: accountId,
        marketId,
        population,
        email: { typed: `${label}@Example.com`, normalized: `${label}@example.com` },
        displayName: label,
        status: 'active',
        emailVerifiedAt: START,
        existingAccountNoticeAt: null,
        signedUpAt: START,
        createdAt: START,
        version: 1,
        credential: { passwordHash: fakeHashOf('x'), changedAt: START },
      });
    }
    fakes.seedAssignment({
      id: id<'RoleAssignment'>(0xe001),
      marketId,
      accountId: OWNER,
      roleId: ownerRole,
      assignedByAccountId: null,
      assignedAt: START,
      version: 1,
    });
    fakes.seedMembership({
      id: id<'SellerMembership'>(0xf001),
      marketId,
      accountId: OWNER,
      sellerId: SELLER,
      state: 'active',
      removedAt: null,
      version: 1,
      createdAt: START,
    });
  }

  function sessionOf(population: 'seller' | 'admin', n: number) {
    const issued = tokens.issue();
    void fakes.sessionRepository.add(
      marketOf(),
      openSession({
        id: id<'Session'>(0xf100 + n),
        marketId,
        accountId: population === 'seller' ? OWNER : ADMIN,
        population,
        sellerId: population === 'seller' ? SELLER : null,
        transport: 'cookie',
        lifetime: LIFETIME,
        now: clock.now(),
      }),
      issued.tokenHash,
    );
    return {
      cookie: `__Host-session-${population}-${code}=${issued.token}`,
      'x-csrf-token': csrfTokenFor(issued.token),
    };
  }
  const admin = () => sessionOf('admin', 2);

  const call = (
    method: 'get' | 'post' | 'put',
    population: 'seller' | 'admin',
    path: string,
    headers: Record<string, string>,
    payload?: unknown,
  ) => {
    const req = http()
      [method](path)
      .set({ 'x-market-id': code, ...panelHeaders(code, population), ...headers });
    return payload === undefined ? req : req.send(payload as object);
  };
  const BASE = '/tax/admin/adviser-answers';
  const LETTERS = '/tax/admin/adviser-letters';
  const ANSWER_ID = id<'TaxAdviserAnswer'>(0xd001);
  const LETTER_ID = id<'TaxAdviserLetter'>(0xd002);
  const REASON = 'The signed letter came today.';
  const answer = {
    id: ANSWER_ID,
    version: 1,
    status: 'draft',
    verdict: 'confirmed',
    answer: 'Yes.',
    adviserName: 'Test Adviser',
    adviserNumber: '1234 5678',
    answeredOn: Temporal.PlainDate.from('2026-10-12'),
    letterId: LETTER_ID,
    letterStored: true,
    subject: `${ANSWER_ID}:1`,
    blockedBy: null,
    prepared: { at: START, by: 'Sara', reason: null },
    recorded: null,
    ended: null,
  };
  const draftBody = {
    topic: 'commission',
    verdict: 'confirmed',
    answer: 'Yes.',
    adviserName: 'Test Adviser',
    adviserNumber: '1234 5678',
    answeredOn: '2026-10-12',
    letterId: LETTER_ID,
  };

  beforeEach(() => {
    fakes.reset();
    clock = new FixedClock(START);
    calls = [];
    next = ok({ id: ANSWER_ID, version: 1 });
  });
  afterEach(async () => {
    await app?.close();
  });

  it('answers every topic with its answers', async () => {
    await boot();
    next = ok({
      today: Temporal.PlainDate.from('2026-10-14'),
      timeZone: 'Etc/UTC',
      topics: [
        { topic: 'commission', state: 'waiting', draft: answer, recorded: null, history: [] },
      ],
    });
    const read = await call('get', 'admin', BASE, admin());
    expect(read.status).toBe(200);
    expect(read.headers['cache-control']).toBe('no-store');
    expect(read.body).toEqual({
      today: '2026-10-14',
      timeZone: 'Etc/UTC',
      topics: [
        {
          topic: 'commission',
          state: 'waiting',
          draft: {
            ...answer,
            answeredOn: '2026-10-12',
            prepared: { ...answer.prepared, at: START.toString() },
          },
          recorded: null,
          history: [],
        },
      ],
    });
    expect(calls).toEqual([{ name: 'list', input: {} }]);
  });

  it('lets an admin prepare, discard, record and withdraw an answer', async () => {
    await boot();
    const session = admin();
    const at = `${BASE}/${ANSWER_ID}`;
    const send = async (path: string, payload: object, status: number) => {
      const sent = await call('post', 'admin', path, session, payload);
      expect(sent.status).toBe(status);
      expect(sent.headers['cache-control']).toBe('no-store');
      expect(sent.body).toEqual({ id: ANSWER_ID, version: 1 });
    };
    next = ok({ id: ANSWER_ID, version: 1 });
    await send(BASE, draftBody, 201);
    await send(`${at}/discard`, { version: 1 }, 200);
    await send(`${at}/record`, { version: 1, reason: REASON, replacesId: null }, 200);
    await send(`${at}/withdraw`, { version: 2, reason: REASON }, 200);
    const answerId = ANSWER_ID;
    expect(calls).toEqual([
      { name: 'create', input: { body: draftBody } },
      { name: 'discard', input: { answerId, version: 1 } },
      { name: 'record', input: { answerId, version: 1, reason: REASON, replacesId: null } },
      { name: 'withdraw', input: { answerId, version: 2, reason: REASON } },
    ]);
  });

  it('refuses a write without CSRF, with a stray field, and names the action a code is for', async () => {
    await boot();
    const session = admin();
    const paths = [BASE, ...['discard', 'record', 'withdraw'].map((a) => `${BASE}/x/${a}`)];
    for (const path of paths) {
      expect((await call('post', 'admin', path, { cookie: session.cookie }, {})).status).toBe(403);
      const extra = await call('post', 'admin', path, session, { open: true });
      expect(extra.status).toBe(400);
      expect(extra.body).toMatchObject({
        details: { fields: [{ path: 'open', code: 'unknown-field' }] },
      });
    }
    expect(calls).toEqual([]);
    next = err({ code: 'second-factor.required', actionKey: 'tax.adviser-answer.record' });
    expect((await call('post', 'admin', `${BASE}/x/record`, session, {})).body).toEqual({
      statusCode: 403,
      code: 'second-factor.required',
      details: { actionKey: 'tax.adviser-answer.record' },
    });
  });

  it('takes a letter larger than other bodies, and refuses what is not base64', async () => {
    await boot();
    const session = admin();
    const file = Buffer.alloc(3 * 1024 * 1024, 7);
    next = ok({ id: LETTER_ID, mediaType: 'application/pdf', byteSize: file.length });
    const sent = await call('post', 'admin', LETTERS, session, { file: file.toString('base64') });
    expect([sent.status, sent.body]).toEqual([
      200,
      { id: LETTER_ID, mediaType: 'application/pdf', byteSize: file.length },
    ]);
    expect((calls[0]!.input as { bytes: Buffer }).bytes.equals(file)).toBe(true);
    expect((await call('post', 'admin', LETTERS, session, { file: 'no base64!' })).status).toBe(
      400,
    );
    expect(
      (await call('post', 'admin', LETTERS, { cookie: session.cookie }, { file: 'AAAA' })).status,
    ).toBe(403);
    expect(calls).toHaveLength(1);
  });

  it('sends a letter as a file to save, never as a page', async () => {
    await boot();
    const bytes = Buffer.from('%PDF-1.7 letter');
    next = ok({ mediaType: 'application/pdf', bytes });
    const sent = await call('get', 'admin', `${LETTERS}/${LETTER_ID}`, admin());
    expect(sent.status).toBe(200);
    expect(sent.headers['content-type']).toBe('application/pdf');
    expect(sent.headers['content-disposition']).toMatch(/^attachment; filename="[\w.-]+\.pdf"$/);
    expect(sent.headers['x-content-type-options']).toBe('nosniff');
    expect(sent.headers['cache-control']).toBe('no-store');
    expect(Buffer.from(sent.body as Uint8Array).equals(bytes)).toBe(true);
    expect(calls).toEqual([{ name: 'download', input: { letterId: LETTER_ID } }]);
    next = err({ code: 'tax.adviser-letter-not-found' });
    expect((await call('get', 'admin', `${LETTERS}/x`, admin())).status).toBe(404);
  });
});
