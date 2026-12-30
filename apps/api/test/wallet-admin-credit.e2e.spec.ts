import type { NestExpressApplication } from '@nestjs/platform-express';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock, testMarketContext } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import type { AdminCreditView } from '../src/modules/wallet/application/admin-credit-flow';
import { ExportAdminCreditRequests } from '../src/modules/wallet/application/use-cases/export-admin-credit-requests.use-case';
import { ApproveAdminCredit } from '../src/modules/wallet/application/use-cases/approve-admin-credit.use-case';
import { IssueAdminCredit } from '../src/modules/wallet/application/use-cases/issue-admin-credit.use-case';
import { ListAdminCreditRequests } from '../src/modules/wallet/application/use-cases/list-admin-credit-requests.use-case';
import { RejectAdminCredit } from '../src/modules/wallet/application/use-cases/reject-admin-credit.use-case';
import { ApproveSettlement } from '../src/modules/wallet/application/use-cases/approve-settlement.use-case';
import { ListWaitingSettlements } from '../src/modules/wallet/application/use-cases/list-waiting-settlements.use-case';
import { RejectSettlement } from '../src/modules/wallet/application/use-cases/reject-settlement.use-case';
import { SettleCredit } from '../src/modules/wallet/application/use-cases/settle-credit.use-case';
import { TakeBackCredit } from '../src/modules/wallet/application/use-cases/take-back-credit.use-case';
import { ViewCreditSummary } from '../src/modules/wallet/application/use-cases/view-credit-summary.use-case';
import { ViewTakeBack } from '../src/modules/wallet/application/use-cases/view-take-back.use-case';
import { ViewCustomerWallet } from '../src/modules/wallet/application/use-cases/view-customer-wallet.use-case';
import type { AccountState } from '../src/modules/identity/domain/account';
import { openSession } from '../src/modules/identity/domain/session';
import { RandomSessionTokens } from '../src/modules/identity/infrastructure/sessions/random-session-tokens';
import { csrfTokenFor } from '../src/platform/call-context/csrf';
import { CLOCK } from '../src/platform/clock/clock.module';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { createTestApp } from './support/test-app';
import { panelHeaders, TEST_MARKETS } from './support/test-config';

// The admin credit routes over HTTP (customer wallet package 2a): the real guards and
// controllers, stub use cases. It proves the admin population, CSRF, the admin step-up guard of
// each write (`wallet.credit.issue`, `wallet.credit.approve`), the closed bodies, the amount as a
// minor-unit string in the Market currency, the status of each refusal and `no-store`.

const START = Temporal.Instant.from('2026-10-25T10:00:00Z');
const LIFETIME = { idleTimeoutSeconds: 3600, absoluteLifetimeSeconds: 7200 };
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const CUSTOMER = id<'Account'>(0xa101);
const ADMIN = id<'Account'>(0xa001);
const SETTLE = 'wallet.credit.settle';
const REQUEST = id<'WalletCreditRequest'>(0xc0de);
const fakes = new IdentityFakes();
const tokens = new RandomSessionTokens();

describe.each(TEST_MARKETS)('admin credit over HTTP in market %s', (code) => {
  let app: NestExpressApplication | undefined;
  let clock: FixedClock;
  let next: unknown;
  let calls: { name: string; input: unknown }[];
  const http = () => request(app!.getHttpServer());
  const marketId = code as AccountState['marketId'];
  const currency = code === 'AU' ? 'AUD' : 'JPY';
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
          .overrideProvider(IssueAdminCredit)
          .useValue(stub('issue'))
          .overrideProvider(ApproveAdminCredit)
          .useValue(stub('approve'))
          .overrideProvider(RejectAdminCredit)
          .useValue(stub('reject'))
          .overrideProvider(ListAdminCreditRequests)
          .useValue(stub('list'))
          .overrideProvider(ExportAdminCreditRequests)
          .useValue(stub('export'))
          .overrideProvider(ViewCustomerWallet)
          .useValue(stub('customer'))
          .overrideProvider(SettleCredit)
          .useValue(stub('settle'))
          .overrideProvider(ListWaitingSettlements)
          .useValue(stub('waiting'))
          .overrideProvider(ApproveSettlement)
          .useValue(stub('approve-settlement'))
          .overrideProvider(RejectSettlement)
          .useValue(stub('reject-settlement'))
          .overrideProvider(TakeBackCredit)
          .useValue(stub('take-back'))
          .overrideProvider(ViewTakeBack)
          .useValue(stub('take-back-view'))
          .overrideProvider(ViewCreditSummary)
          .useValue(stub('summary')),
    }));
    for (const [accountId, population, label] of [
      [CUSTOMER, 'customer', 'shopper'],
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
    fakes.factors.set(ADMIN, {
      id: id<'SecondFactor'>(0xf301),
      marketId,
      accountId: ADMIN,
      state: 'active',
      secretCiphertext: 'sealed',
      pendingSecretCiphertext: null,
      lastAcceptedStep: null,
      activatedAt: START,
      lockedAt: null,
      createdAt: START,
      recoveryCodes: Array.from({ length: 10 }, (_, index) => ({
        position: index + 1,
        codeHash: new Uint8Array(32).fill(index + 1),
        usedAt: null,
      })),
      version: 1,
    });
  }

  const prove = (action: string) =>
    fakes.stepUpProofs.set(`${code}|${id<'Session'>(0xf102)}|${action}`, clock.now());

  function sessionOf(population: 'customer' | 'admin') {
    const issued = tokens.issue();
    const n = population === 'customer' ? 1 : 2;
    void fakes.sessionRepository.add(
      testMarketContext(code, PLATFORM_TENANT_ID),
      openSession({
        id: id<'Session'>(0xf100 + n),
        marketId,
        accountId: population === 'customer' ? CUSTOMER : ADMIN,
        population,
        sellerId: null,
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

  const send = (
    method: 'get' | 'post',
    path: string,
    headers: Record<string, string>,
    payload?: unknown,
    population: 'admin' | 'customer' = 'admin',
  ) => {
    const req = http()
      [method](path)
      .set({
        'x-market-id': code,
        ...(population === 'admin' ? panelHeaders(code, 'admin') : {}),
        ...headers,
      });
    return payload === undefined ? req : req.send(payload as object);
  };

  const view: AdminCreditView = {
    id: REQUEST,
    customerAccountId: CUSTOMER,
    amount: 6000n,
    currency,
    reasonCode: 'goodwill',
    note: 'parcel lost',
    status: 'pending',
    approvalReason: 'issue-cap',
    requestedBy: ADMIN,
    requestedAt: START,
    expiresAt: START.add({ hours: 168 }),
    decidedBy: null,
    decidedAt: null,
    decisionReason: null,
    journalId: null,
  };
  const issueBody = {
    customerAccountId: CUSTOMER,
    amount: '6000',
    currency,
    reasonCode: 'goodwill',
    note: 'parcel lost',
    idempotencyKey: 'issue-key-0001',
  };

  beforeEach(() => {
    fakes.reset();
    clock = new FixedClock(START);
    calls = [];
    next = ok(view);
  });
  afterEach(async () => {
    await app?.close();
  });

  it('issues with a fresh step-up proof, the amount in minor units of the Market currency', async () => {
    await boot();
    const session = sessionOf('admin');
    const refused = await send('post', '/wallet/admin/credits', session, issueBody);
    expect(refused.status).toBe(403);
    expect(refused.body).toEqual({
      statusCode: 403,
      code: 'second-factor.required',
      details: { actionKey: 'wallet.credit.issue' },
    });
    // A proof of the other action does not do.
    prove('wallet.credit.approve');
    expect((await send('post', '/wallet/admin/credits', session, issueBody)).status).toBe(403);
    prove('wallet.credit.issue');
    const created = await send('post', '/wallet/admin/credits', session, issueBody);
    expect(created.status).toBe(201);
    expect(created.headers['cache-control']).toBe('no-store');
    expect(created.body).toEqual({
      id: REQUEST,
      customerAccountId: CUSTOMER,
      amount: '6000',
      currency,
      reasonCode: 'goodwill',
      note: 'parcel lost',
      status: 'pending',
      approvalReason: 'issue-cap',
      requestedBy: ADMIN,
      requestedAt: START.toString(),
      expiresAt: START.add({ hours: 168 }).toString(),
      decidedBy: null,
      decidedAt: null,
      decisionReason: null,
      journalId: null,
    });
    expect(calls).toEqual([
      {
        name: 'issue',
        input: {
          customerAccountId: CUSTOMER,
          amount: { amount: 6000n, currency },
          reasonCode: 'goodwill',
          note: 'parcel lost',
          idempotencyKey: 'issue-key-0001',
        },
      },
    ]);
    // A malformed amount reaches the use case as missing, which refuses it.
    await send('post', '/wallet/admin/credits', session, { ...issueBody, amount: '-1' });
    expect(calls[1]).toMatchObject({ input: { amount: undefined } });
  });

  it('refuses a write without CSRF, with a stray field, not as JSON, and from a customer', async () => {
    await boot();
    const session = sessionOf('admin');
    prove('wallet.credit.issue');
    expect(
      (await send('post', '/wallet/admin/credits', { cookie: session.cookie }, issueBody)).status,
    ).toBe(403);
    const extra = await send('post', '/wallet/admin/credits', session, {
      ...issueBody,
      source: 'refund',
    });
    expect(extra.status).toBe(400);
    expect(extra.body).toMatchObject({
      details: { fields: [{ path: 'source', code: 'unknown-field' }] },
    });
    const text = await http()
      .post('/wallet/admin/credits')
      .set({ 'x-market-id': code, ...panelHeaders(code, 'admin'), ...session })
      .set('content-type', 'text/plain')
      .send('x');
    expect(text.status).toBe(415);
    const shopper = sessionOf('customer');
    const asCustomer = await send('post', '/wallet/admin/credits', shopper, issueBody, 'customer');
    expect([401, 403, 404]).toContain(asCustomer.status);
    expect(calls).toEqual([]);
  });

  it("settles a customer's credit with a closed body, and passes on what its code must be given for", async () => {
    await boot();
    const session = sessionOf('admin');
    const path = `/wallet/admin/customers/${CUSTOMER}/settlements`;
    const body = {
      promo: '300',
      refund: '700',
      currency,
      refundOutcome: 'paid-back',
      paymentReference: 're_3Nx9',
      ticketRef: 'SUP-1042',
      customerAgreed: true,
      idempotencyKey: 'settle-key-0001',
    };
    expect((await send('post', path, { cookie: session.cookie }, body)).status).toBe(403);
    const stray = await send('post', path, session, { ...body, customerAccountId: ADMIN });
    expect(stray.body).toMatchObject({
      details: { fields: [{ path: 'customerAccountId', code: 'unknown-field' }] },
    });
    const shopper = await send('post', path, sessionOf('customer'), body, 'customer');
    expect([401, 403, 404]).toContain(shopper.status);
    expect(calls).toEqual([]);

    const settled = {
      id: REQUEST,
      customerAccountId: CUSTOMER,
      currency,
      refundOutcome: 'paid-back',
      paymentReference: 're_3Nx9',
      ticketRef: 'SUP-1042',
      kind: 'settle',
      creditRequestId: null,
      takeBackReason: null,
      status: 'settled',
      approvalReason: null,
      requestedBy: ADMIN,
      expiresAt: null,
      decidedBy: null,
      decidedAt: null,
      decisionReason: null,
    };
    next = ok({ ...settled, promo: 300n, refund: 700n, requestedAt: START });
    const created = await send('post', path, session, body);
    expect(created.status).toBe(201);
    expect(created.headers['cache-control']).toBe('no-store');
    expect(created.body).toEqual({
      ...settled,
      promo: '300',
      refund: '700',
      requestedAt: START.toString(),
    });
    expect(calls).toEqual([{ name: 'settle', input: { customerAccountId: CUSTOMER, ...body } }]);
    next = err({ code: 'second-factor.required', actionKey: SETTLE, subject: `${CUSTOMER}:ab` });
    expect(await send('post', path, session, body)).toMatchObject({
      status: 403,
      body: { details: { actionKey: SETTLE, subject: `${CUSTOMER}:ab` } },
    });
    for (const refused of [
      'wallet.balance-changed',
      'wallet.credit-held',
      'wallet.settlement-pending',
      'wallet.payment-reference-used',
    ]) {
      next = err({ code: refused });
      const answer = await send('post', path, session, body);
      expect(answer.status).toBe(409);
      expect(answer.body).toMatchObject({ code: refused });
    }
  });

  it('shows, approves and rejects the settlements that wait for a second admin', async () => {
    await boot();
    const session = sessionOf('admin');
    const base = '/wallet/admin/settlements';
    const row = {
      id: REQUEST,
      customerAccountId: CUSTOMER,
      currency,
      promo: 0n,
      refund: 700n,
      refundOutcome: 'given-up',
      paymentReference: null,
      ticketRef: 'SUP-1042',
      kind: 'settle',
      creditRequestId: null,
      takeBackReason: null,
      status: 'pending',
      approvalReason: 'issue-cap',
      requestedBy: ADMIN,
      requestedAt: START,
      expiresAt: START.add({ hours: 24 }),
      decidedBy: null,
      decidedAt: null,
      decisionReason: null,
    };
    const people = { customerName: 'Sara', customerEmail: 's@example.test', requestedByName: null };
    next = ok({
      entries: [
        { ...row, ...people, credit: null, own: false, canDecide: true, walletAccountId: 'secret' },
        {
          ...row,
          ...people,
          kind: 'take-back',
          creditRequestId: REQUEST,
          takeBackReason: 'duplicate',
          credit: { given: 900n, takenBack: 0n, left: 800n },
          own: false,
          canDecide: true,
        },
      ],
      more: false,
      names: 'shown',
    });
    const listed = await send('get', `${base}/waiting`, session);
    expect(listed.status).toBe(200);
    expect(listed.headers['cache-control']).toBe('no-store');
    expect(listed.body).toMatchObject({
      entries: [
        { refund: '700', ...people, kind: 'settle', credit: null, canDecide: true },
        {
          kind: 'take-back',
          creditRequestId: REQUEST,
          takeBackReason: 'duplicate',
          credit: { given: '900', takenBack: '0', left: '800' },
        },
      ],
    });
    expect(JSON.stringify(listed.body)).not.toContain('secret');

    next = ok({ ...row, status: 'approved', decidedBy: ADMIN, decidedAt: START });
    const approve = `${base}/${REQUEST}/approve`;
    // The release before sends no kind; the body holds nothing else.
    expect(calls).toEqual([{ name: 'waiting', input: {} }]);
    calls.length = 0;
    expect((await send('post', approve, session, {})).status).toBe(200);
    expect((await send('post', approve, session, { kind: 'settle', x: 1 })).status).toBe(400);
    const approved = await send('post', approve, session, { kind: 'take-back' });
    expect(approved.status).toBe(200);
    expect(calls.map(({ input }) => input)).toEqual([
      { settlementId: REQUEST },
      { settlementId: REQUEST, kind: 'take-back' },
    ]);
    expect(approved.body).toMatchObject({ status: 'approved', decidedAt: START.toString() });
    const reject = `${base}/${REQUEST}/reject`;
    expect((await send('post', reject, session, { reasonCode: 'policy', x: 1 })).status).toBe(400);
    next = ok({ ...row, status: 'rejected', decisionReason: 'policy' });
    const rejected = await send('post', reject, session, { reasonCode: 'policy' });
    expect(rejected.body).toMatchObject({ decisionReason: 'policy' });
    expect(calls).toEqual([
      { name: 'approve-settlement', input: { settlementId: REQUEST } },
      { name: 'approve-settlement', input: { settlementId: REQUEST, kind: 'take-back' } },
      { name: 'reject-settlement', input: { settlementId: REQUEST, reasonCode: 'policy' } },
    ]);
    const noCsrf = { cookie: session.cookie };
    expect((await send('post', `${base}/${REQUEST}/approve`, noCsrf, {})).status).toBe(403);
    for (const [refusal, status] of [
      ['wallet.settlement-not-found', 404],
      ['wallet.settlement-decided', 409],
      ['wallet.settlement-expired', 409],
    ] as const) {
      next = err({ code: refusal });
      const answer = await send('post', `${base}/${REQUEST}/approve`, session, {});
      expect(answer.body).toEqual({ statusCode: status, code: refusal });
    }
  });

  it('approves and rejects with a proof of wallet.credit.approve', async () => {
    await boot();
    const session = sessionOf('admin');
    const approvePath = `/wallet/admin/credit-requests/${REQUEST}/approve`;
    const rejectPath = `/wallet/admin/credit-requests/${REQUEST}/reject`;
    prove('wallet.credit.issue');
    const noProof = await send('post', approvePath, session, {});
    expect(noProof.body).toEqual({
      statusCode: 403,
      code: 'second-factor.required',
      details: { actionKey: 'wallet.credit.approve' },
    });
    prove('wallet.credit.approve');
    next = ok({ ...view, status: 'approved', decidedBy: ADMIN, decidedAt: START });
    const approved = await send('post', approvePath, session, {});
    expect(approved.status).toBe(200);
    expect(approved.body).toMatchObject({ status: 'approved', decidedBy: ADMIN });
    const stray = await send('post', rejectPath, session, { reasonCode: 'duplicate', why: 'x' });
    expect(stray.status).toBe(400);
    next = ok({ ...view, status: 'rejected', decisionReason: 'duplicate' });
    const rejected = await send('post', rejectPath, session, { reasonCode: 'duplicate' });
    expect(rejected.status).toBe(200);
    expect(calls).toEqual([
      { name: 'approve', input: { requestId: REQUEST } },
      { name: 'reject', input: { requestId: REQUEST, reasonCode: 'duplicate' } },
    ]);
  });

  it.each([
    ['credit-requests', { creditRequestId: REQUEST }, { grantJournalId: null }],
    ['promotion-credits', { grantJournalId: REQUEST }, { creditRequestId: null }],
  ])('shows what is left and takes it back, by the id in the path: %s', async (of, named, none) => {
    await boot();
    const session = sessionOf('admin');
    const path = `/wallet/admin/${of}/${REQUEST}/take-back`;
    const standing = { ...named, ...none, currency, requestWaits: false };
    next = ok({ ...standing, amount: 900n, takenBack: 100n, left: 800n, alone: 500n });
    const shown = await send('get', path, session);
    expect(shown.status).toBe(200);
    expect(shown.headers['cache-control']).toBe('no-store');
    expect(shown.body).toEqual({
      ...standing,
      amount: '900',
      takenBack: '100',
      left: '800',
      alone: '500',
    });

    const body = {
      amount: '800',
      currency,
      reasonCode: 'misuse',
      idempotencyKey: 'take-back-0001',
    };
    calls.length = 0;
    expect((await send('post', path, { cookie: session.cookie }, body)).status).toBe(403);
    const stray = await send('post', path, session, { ...body, ...named });
    expect(stray.body).toMatchObject({
      details: { fields: [{ path: Object.keys(named)[0], code: 'unknown-field' }] },
    });
    expect(calls).toEqual([]);
    const taken = {
      id: REQUEST,
      customerAccountId: CUSTOMER,
      currency,
      refundOutcome: null,
      paymentReference: null,
      ticketRef: null,
      kind: 'take-back',
      ...named,
      ...none,
      takeBackReason: 'misuse',
      status: 'settled',
      approvalReason: null,
      requestedBy: ADMIN,
      expiresAt: null,
      decidedBy: null,
      decidedAt: null,
      decisionReason: null,
    };
    next = ok({ ...taken, promo: 800n, refund: 0n, requestedAt: START });
    const done = await send('post', path, session, body);
    expect(done.status).toBe(201);
    expect(done.body).toEqual({
      ...taken,
      promo: '800',
      refund: '0',
      requestedAt: START.toString(),
    });
    expect(calls).toEqual([{ name: 'take-back', input: { ...named, ...body } }]);
    next = err({ code: 'wallet.credit-request-not-found' });
    expect((await send('get', path, session)).status).toBe(404);
  });

  it('shows the figures above the list', async () => {
    await boot();
    next = ok({ currency, owed: 124000n, expiresSoon: 8500n, waiting: 5000n, waitingCount: 1 });
    const answer = await send('get', '/wallet/admin/credit-summary', sessionOf('admin'));
    expect(answer.status).toBe(200);
    expect(answer.headers['cache-control']).toBe('no-store');
    expect(answer.body).toEqual({
      currency,
      owed: '124000',
      expiresSoon: '8500',
      waiting: '5000',
      waitingCount: 1,
    });
  });

  it.each([
    ['wallet.approver-is-requester', 403],
    ['wallet.credit-request-not-found', 404],
    ['wallet.customer-not-found', 404],
    ['wallet.credit-request-decided', 409],
    ['wallet.credit-request-expired', 409],
    ['wallet.cap-exceeded', 409],
    ['wallet.paused', 409],
    ['wallet.frozen', 409],
    ['wallet.account-not-active', 409],
    ['idempotency.key-reused', 409],
    ['wallet.disabled', 404],
    ['wallet.unavailable', 503],
  ])('answers %s with %i', async (refusal, status) => {
    await boot();
    const session = sessionOf('admin');
    prove('wallet.credit.approve');
    next = err({ code: refusal });
    const res = await send('post', `/wallet/admin/credit-requests/${REQUEST}/approve`, session, {});
    expect(res.status).toBe(status);
    expect(res.body).toEqual({ statusCode: status, code: refusal });
  });

  /** The names a row carries, each its own field. */
  const PEOPLE = {
    customerName: 'Sara Karimi',
    customerEmail: 'sara@example.test',
    requestedByName: 'Omid',
    decidedByName: null,
  };

  it('reads the request list and a customer summary without a proof', async () => {
    await boot();
    const session = sessionOf('admin');
    next = ok({
      entries: [
        { ...view, ...PEOPLE, left: 5000n, takenBack: 1000n, actions: ['open', 'take-back'] },
      ],
      counts: { pending: 1, decided: 0, granted: 0, all: 1 },
      total: null,
      page: null,
      pageSize: 5,
      nextCursor: 'abc',
      names: 'shown',
      searchCapped: false,
    });
    const list = await send(
      'get',
      '/wallet/admin/credit-requests?status=decided&limit=5&cursor=abc',
      session,
    );
    expect(list.status).toBe(200);
    expect(list.headers['cache-control']).toBe('no-store');
    expect(list.body).toEqual({
      entries: [
        {
          id: REQUEST,
          customerAccountId: CUSTOMER,
          amount: '6000',
          currency,
          reasonCode: 'goodwill',
          note: 'parcel lost',
          status: 'pending',
          approvalReason: 'issue-cap',
          requestedBy: ADMIN,
          requestedAt: START.toString(),
          expiresAt: START.add({ hours: 168 }).toString(),
          decidedBy: null,
          decidedAt: null,
          decisionReason: null,
          journalId: null,
          ...PEOPLE,
          left: '5000',
          takenBack: '1000',
          actions: ['open', 'take-back'],
        },
      ],
      counts: { pending: 1, decided: 0, granted: 0, all: 1 },
      total: null,
      page: null,
      pageSize: 5,
      nextCursor: 'abc',
      names: 'shown',
      searchCapped: false,
    });
    next = ok({
      customerAccountId: CUSTOMER,
      customerName: 'Sara Karimi',
      customerEmail: null,
      currency,
      marketStatus: 'active',
      accountStatus: 'none',
      available: 0n,
      availablePromo: 0n,
      availableRefund: 0n,
      held: 0n,
      balanceCap: 50000n,
      roomUnderCap: 50000n,
      issueCap: 5000n,
      dailyCap: 50000n,
      usedToday: 1200n,
      settlementWaits: true,
    });
    const summary = await send('get', `/wallet/admin/customers/${CUSTOMER}`, session);
    expect(summary.status).toBe(200);
    expect(summary.body).toEqual({
      customerAccountId: CUSTOMER,
      customerName: 'Sara Karimi',
      customerEmail: null,
      currency,
      marketStatus: 'active',
      accountStatus: 'none',
      available: '0',
      availablePromo: '0',
      availableRefund: '0',
      held: '0',
      balanceCap: '50000',
      roomUnderCap: '50000',
      issueCap: '5000',
      dailyCap: '50000',
      usedToday: '1200',
      settlementWaits: true,
    });
    expect(calls).toEqual([
      { name: 'list', input: { status: 'decided', cursor: 'abc', limit: 5 } },
      { name: 'customer', input: { customerAccountId: CUSTOMER } },
    ]);
  });

  it('passes the super list query on, page numbers as numbers and a bad number as -1', async () => {
    await boot();
    const session = sessionOf('admin');
    next = ok({
      entries: [],
      counts: { pending: 0, decided: 0, granted: 0, all: 0 },
      total: 0,
      page: 2,
      pageSize: 10,
      nextCursor: null,
    });
    const list = await send(
      'get',
      '/wallet/admin/credit-requests?view=all&requestedBy=me&sort=amount&direction=asc&page=2&pageSize=10',
      session,
    );
    expect(list.status).toBe(200);
    expect(list.body).toMatchObject({ total: 0, page: 2, pageSize: 10 });
    await send('get', '/wallet/admin/credit-requests?page=x', session);
    expect(calls).toEqual([
      {
        name: 'list',
        input: {
          view: 'all',
          requestedBy: 'me',
          sort: 'amount',
          direction: 'asc',
          page: 2,
          pageSize: 10,
        },
      },
      { name: 'list', input: { page: -1 } },
    ]);
  });

  it('streams the export as an attachment and refuses an export over the cap with its total', async () => {
    await boot();
    const session = sessionOf('admin');
    // The controller reads the chunks with for await, which takes a plain list as well.
    next = ok({
      filename: 'credit-requests-2026-10-25.csv',
      contentType: 'text/csv; charset=utf-8',
      chunks: ['\uFEFFRequest ID\r\n', `${REQUEST}\r\n`],
    });
    const file = await send(
      'get',
      '/wallet/admin/credit-requests/export?view=decided&columns=note',
      session,
    );
    expect(file.status).toBe(200);
    expect(file.headers['content-disposition']).toBe(
      'attachment; filename="credit-requests-2026-10-25.csv"',
    );
    expect(file.headers['cache-control']).toBe('no-store');
    expect(file.headers['x-content-type-options']).toBe('nosniff');
    expect(file.text).toContain(REQUEST);
    expect(calls).toEqual([{ name: 'export', input: { view: 'decided', columns: 'note' } }]);
    next = err({ code: 'batch.too-large', max: 10000, total: 12000 });
    const big = await send('get', '/wallet/admin/credit-requests/export', session);
    expect(big.status).toBe(413);
    expect(big.body).toEqual({
      statusCode: 413,
      code: 'batch.too-large',
      details: { max: 10000, total: 12000 },
    });
    next = err({ code: 'wallet.credit-request-not-found' });
    const missing = await send(
      'get',
      `/wallet/admin/credit-requests/export?ids=${REQUEST}`,
      session,
    );
    expect(missing.status).toBe(404);
    expect(missing.headers['cache-control']).toBe('no-store');
    expect(calls.filter((c) => c.name === 'export')).toHaveLength(3);
  });
});
