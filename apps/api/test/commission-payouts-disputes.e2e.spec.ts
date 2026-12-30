import { Readable } from 'node:stream';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import { CloseMoneyDifference } from '../src/modules/commission-payouts/application/use-cases/close-money-difference.use-case';
import { ExportMoneyDifferences } from '../src/modules/commission-payouts/application/use-cases/export-money-differences.use-case';
import { ListMoneyDifferences } from '../src/modules/commission-payouts/application/use-cases/list-money-differences.use-case';
import { ViewMoneyChecks } from '../src/modules/commission-payouts/application/use-cases/view-money-checks.use-case';
import { ViewMoneyDifference } from '../src/modules/commission-payouts/application/use-cases/view-money-difference.use-case';
import { AddDisputeNote } from '../src/modules/commission-payouts/application/use-cases/add-dispute-note.use-case';
import { ListDisputeOwnerCandidates } from '../src/modules/commission-payouts/application/use-cases/list-dispute-owner-candidates.use-case';
import { OpenDisputeEvidence } from '../src/modules/commission-payouts/application/use-cases/open-dispute-evidence.use-case';
import { RecordSellerAnswer } from '../src/modules/commission-payouts/application/use-cases/record-seller-answer.use-case';
import { RemindDisputeSeller } from '../src/modules/commission-payouts/application/use-cases/remind-dispute-seller.use-case';
import { SetDisputeOwner } from '../src/modules/commission-payouts/application/use-cases/set-dispute-owner.use-case';
import { ViewDisputeCaseWork } from '../src/modules/commission-payouts/application/use-cases/view-dispute-case-work.use-case';
import { ViewDisputeTotals } from '../src/modules/commission-payouts/application/use-cases/view-dispute-totals.use-case';
import { DecideDispute } from '../src/modules/commission-payouts/application/use-cases/decide-dispute.use-case';
import { ExportDisputes } from '../src/modules/commission-payouts/application/use-cases/export-disputes.use-case';
import { ListDisputes } from '../src/modules/commission-payouts/application/use-cases/list-disputes.use-case';
import { ListOwnDisputes } from '../src/modules/commission-payouts/application/use-cases/list-own-disputes.use-case';
import { ViewDispute } from '../src/modules/commission-payouts/application/use-cases/view-dispute.use-case';
import {
  ORDER_LABELS,
  type OrderLabels,
} from '../src/modules/commission-payouts/application/ports/order-labels';
import { SeedRoles } from '../src/modules/identity/application/use-cases/seed-roles.use-case';
import type { AccountState } from '../src/modules/identity/domain/account';
import { openSession } from '../src/modules/identity/domain/session';
import { RandomSessionTokens } from '../src/modules/identity/infrastructure/sessions/random-session-tokens';
import { AUTHENTICATOR, type Authenticator } from '../src/platform/authz/authenticator';
import { csrfTokenFor } from '../src/platform/call-context/csrf';
import { CLOCK } from '../src/platform/clock/clock.module';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { createTestApp } from './support/test-app';
import { panelHeaders, TEST_MARKETS } from './support/test-config';

// The dispute routes (package 8b) and the money check routes (accounting 1.4) over HTTP: the real guards and controllers; the use cases are
// stubs, so this proves the session, the panel population, CSRF, the closed body, the step-up
// guard, the refusal of an acting-as session, the status of each refusal and the answer shape
// (money as strings, instants as text, `no-store`). The use cases have their own spec.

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

const DISPUTE = id<'Dispute'>(0xd001);
const SELLER_ORDER = id<'SellerOrder'>(0xc020);
const ORDER = id<'Order'>(0xc021);
const ACTION = 'commission-payouts.dispute.attribute';

describe.each(TEST_MARKETS)('disputes over HTTP in market %s', (code) => {
  const currency = code === 'AU' ? 'AUD' : 'JPY';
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
          .overrideProvider(ListDisputes)
          .useValue(stub('list-disputes'))
          .overrideProvider(ExportDisputes)
          .useValue(stub('export-disputes'))
          .overrideProvider(ViewDispute)
          .useValue(stub('view-dispute'))
          .overrideProvider(DecideDispute)
          .useValue(stub('decide-dispute'))
          .overrideProvider(ViewMoneyChecks)
          .useValue(stub('view-money-checks'))
          .overrideProvider(ListMoneyDifferences)
          .useValue(stub('list-money-differences'))
          .overrideProvider(ExportMoneyDifferences)
          .useValue(stub('export-money-differences'))
          .overrideProvider(ViewMoneyDifference)
          .useValue(stub('view-money-difference'))
          .overrideProvider(CloseMoneyDifference)
          .useValue(stub('close-money-difference'))
          .overrideProvider(ListOwnDisputes)
          .useValue(stub('own-disputes'))
          .overrideProvider(AddDisputeNote)
          .useValue(stub('add-dispute-note'))
          .overrideProvider(ListDisputeOwnerCandidates)
          .useValue(stub('list-dispute-owner-candidates'))
          .overrideProvider(OpenDisputeEvidence)
          .useValue(stub('open-dispute-evidence'))
          .overrideProvider(RecordSellerAnswer)
          .useValue(stub('record-seller-answer'))
          .overrideProvider(RemindDisputeSeller)
          .useValue(stub('remind-dispute-seller'))
          .overrideProvider(SetDisputeOwner)
          .useValue(stub('set-dispute-owner'))
          .overrideProvider(ViewDisputeCaseWork)
          .useValue(stub('view-dispute-case-work'))
          .overrideProvider(ViewDisputeTotals)
          .useValue(stub('view-dispute-totals')),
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
  const prove = (action: string) =>
    fakes.stepUpProofs.set(`${code}|${id<'Session'>(0xf102)}|${action}`, clock.now());
  const seller = () => sessionOf('seller', 1);
  const admin = () => sessionOf('admin', 2);

  const call = (
    method: 'get' | 'post' | 'put' | 'delete',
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

  const LIST = '/commission-payouts/admin/disputes';
  const ONE = `${LIST}/${DISPUTE}`;
  const DECISION = `${ONE}/seller-orders/${SELLER_ORDER}/decision`;
  const OWN = '/commission-payouts/seller/disputes';
  const body = { bearer: 'seller', amountMinor: '250', reasonCode: 'no-delivery-proof' };
  const money = (amountMinor: bigint) => ({ amountMinor, currency });

  const listView = () => ({
    disputes: [
      {
        disputeId: DISPUTE,
        orderId: ORDER,
        orderReference: 'MP-7K3D-9QXA',
        sellers: [{ sellerId: SELLER, storeName: 'Alpha Store' }],
        reason: 'fraudulent',
        moneyState: 'withdrawn',
        status: 'needs_response',
        bucket: 'needs-response',
        evidenceDueBy: START,
        amount: money(2000n),
        openedAt: START,
        updatedAt: START,
        actions: ['open'],
        owner: { accountId: ADMIN, name: 'Dana Ali' },
      },
    ],
    counts: {
      all: 1,
      'needs-response': 1,
      'decision-needed': 0,
      'under-review': 0,
      won: 0,
      closed: 0,
    },
    total: null,
    page: null,
    pageSize: 10,
    nextCursor: null,
    searchCapped: false,
  });
  const detailView = () => ({
    disputeId: DISPUTE,
    orderId: ORDER,
    orderReference: null,
    providerDisputeId: 'dp_1',
    providerMode: 'test',
    amount: money(2000n),
    status: 'lost',
    inquiry: false,
    closed: true,
    outcome: 'lost',
    reason: 'fraudulent',
    evidenceDueBy: null,
    moneyState: 'withdrawn',
    bucket: 'decision-needed',
    needsReview: false,
    openedAt: START,
    sellerOrders: [
      {
        sellerOrderId: SELLER_ORDER,
        reference: 'MP-7K3D-9QXA-2',
        sellerId: SELLER,
        storeName: null,
        sellerShare: money(850n),
        recoverableCap: money(850n),
        holdActive: true,
        decision: 'allowed',
        decided: {
          bearer: 'seller',
          amount: money(100n),
          reasonCode: 'other',
          decidedBy: ADMIN,
          decidedByName: 'Dana Ali',
          decidedAt: START,
          reversal: {
            reasonCode: 'other',
            decidedBy: OWNER,
            decidedByName: null,
            decidedAt: START,
          },
        },
      },
    ],
    timeline: [{ kind: 'opened', at: START, sellerOrderId: null }],
  });
  const decisionView = () => ({
    disputeId: DISPUTE,
    sellerOrderId: SELLER_ORDER,
    sellerId: SELLER,
    bearer: 'seller',
    amount: money(250n),
    reasonCode: 'no-delivery-proof',
    reversal: false,
    decidedBy: ADMIN,
    decidedAt: START,
    holdsReleased: false,
    bucket: 'decision-needed',
  });

  beforeEach(() => {
    fakes.reset();
    clock = new FixedClock(START);
    calls = [];
    next = ok(null);
  });
  afterEach(async () => {
    await app?.close();
  });

  it('lists the cases for an admin, passing the filter, cursor and limit, with money as strings', async () => {
    await boot();
    next = ok(listView());
    const response = await call(
      'get',
      'admin',
      `${LIST}?filter=needs-response&limit=10&cursor=abc`,
      admin(),
    );
    expect(response.status).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.body).toEqual({
      counts: {
        all: 1,
        'needs-response': 1,
        'decision-needed': 0,
        'under-review': 0,
        won: 0,
        closed: 0,
      },
      disputes: [
        {
          disputeId: DISPUTE,
          orderId: ORDER,
          orderReference: 'MP-7K3D-9QXA',
          sellers: [{ sellerId: SELLER, storeName: 'Alpha Store' }],
          reason: 'fraudulent',
          moneyState: 'withdrawn',
          status: 'needs_response',
          bucket: 'needs-response',
          evidenceDueBy: START.toString(),
          amount: { amountMinor: '2000', currency },
          openedAt: START.toString(),
          updatedAt: START.toString(),
          actions: ['open'],
          owner: { accountId: ADMIN, name: 'Dana Ali' },
        },
      ],
      total: null,
      page: null,
      pageSize: 10,
      nextCursor: null,
      searchCapped: false,
    });
    expect(response.text).not.toContain('dp_');
    expect(calls).toEqual([
      { name: 'list-disputes', input: { filter: 'needs-response', cursor: 'abc', limit: 10 } },
    ]);
  });

  it('passes the super list query with page numbers as numbers', async () => {
    await boot();
    next = ok({ ...listView(), total: 1, page: 2, pageSize: 25 });
    const response = await call(
      'get',
      'admin',
      `${LIST}?view=won&money=withdrawn&search=alpha&sort=amount&direction=asc&page=2&pageSize=25`,
      admin(),
    );
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ total: 1, page: 2, pageSize: 25 });
    expect(calls).toEqual([
      {
        name: 'list-disputes',
        input: {
          view: 'won',
          money: 'withdrawn',
          search: 'alpha',
          sort: 'amount',
          direction: 'asc',
          page: 2,
          pageSize: 25,
        },
      },
    ]);
    next = err({ code: 'commission-payouts.search-unavailable' });
    expect((await call('get', 'admin', `${LIST}?search=alpha`, admin())).status).toBe(503);
  });

  it('streams the export as an attachment and refuses an export over the cap with its total', async () => {
    await boot();
    // The controller reads the chunks with for await, which takes a plain list as well.
    next = ok({
      filename: 'disputes-2026-11-02.csv',
      contentType: 'text/csv; charset=utf-8',
      chunks: ['\uFEFFDispute ID\r\n', `${DISPUTE}\r\n`],
    });
    const file = await call('get', 'admin', `${LIST}/export?view=won&columns=reason`, admin());
    expect(file.status).toBe(200);
    expect(file.headers['content-disposition']).toBe(
      'attachment; filename="disputes-2026-11-02.csv"',
    );
    expect(file.headers['cache-control']).toBe('no-store');
    expect(file.headers['x-content-type-options']).toBe('nosniff');
    expect(file.text).toContain(DISPUTE);
    expect(calls).toEqual([{ name: 'export-disputes', input: { view: 'won', columns: 'reason' } }]);
    next = err({ code: 'batch.too-large', max: 10000, total: 12000 });
    const big = await call('get', 'admin', `${LIST}/export`, admin());
    expect(big.status).toBe(413);
    expect(big.body).toEqual({
      statusCode: 413,
      code: 'batch.too-large',
      details: { max: 10000, total: 12000 },
    });
    next = err({ code: 'commission-payouts.dispute-not-found' });
    expect((await call('get', 'admin', `${LIST}/export?ids=${DISPUTE}`, admin())).status).toBe(404);
  });

  it("is bound to ordering's labels at start, and refuses a reference search by its reason", async () => {
    await boot();
    // The late-bound port reaches ordering's real use case, which refuses a caller without an actor.
    const labels = app!.get<OrderLabels>(ORDER_LABELS, { strict: false });
    const system = testCallContext(marketOf(), 'system', 'cp-labels-0001');
    expect(await labels.orderOf(system, 'MP-7K3D-9QXA')).toEqual({ kind: 'not-allowed' });
    next = err({ code: 'validation.failed', fields: [{ path: 'q', code: 'not-allowed' }] });
    for (const path of [`${LIST}?q=MP-7K3D-9QXA`, `${LIST}/export?q=MP-7K3D-9QXA`]) {
      const refused = await call('get', 'admin', path, admin());
      expect(refused.status).toBe(400);
      expect(refused.body).toMatchObject({
        details: { fields: [{ path: 'q', code: 'not-allowed' }] },
      });
    }
    next = err({ code: 'commission-payouts.search-unavailable' });
    for (const path of [`${LIST}?q=MP-7K3D-9QXA`, `${LIST}/export?q=MP-7K3D-9QXA`]) {
      expect((await call('get', 'admin', path, admin())).status).toBe(503);
    }
    expect(calls[0]).toMatchObject({ name: 'list-disputes', input: { q: 'MP-7K3D-9QXA' } });
  });

  it('shows one case with its seller orders and timeline', async () => {
    await boot();
    next = ok(detailView());
    const response = await call('get', 'admin', ONE, admin());
    expect(response.status).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.body).toMatchObject({
      disputeId: DISPUTE,
      orderReference: null,
      providerDisputeId: 'dp_1',
      providerMode: 'test',
      bucket: 'decision-needed',
      needsReview: false,
      evidenceDueBy: null,
      amount: { amountMinor: '2000', currency },
      sellerOrders: [
        {
          sellerOrderId: SELLER_ORDER,
          reference: 'MP-7K3D-9QXA-2',
          sellerShare: { amountMinor: '850', currency },
          recoverableCap: { amountMinor: '850', currency },
          holdActive: true,
          decision: 'allowed',
          decided: {
            bearer: 'seller',
            amount: { amountMinor: '100', currency },
            decidedByName: 'Dana Ali',
            reversal: { decidedBy: OWNER, decidedByName: null },
          },
        },
      ],
      timeline: [{ kind: 'opened', at: START.toString(), sellerOrderId: null }],
    });
    expect(calls).toEqual([{ name: 'view-dispute', input: { disputeId: DISPUTE } }]);
  });

  it('records a decision with a fresh proof and answers 201', async () => {
    await boot();
    next = ok(decisionView());
    const session = admin();
    prove(ACTION);
    const response = await call('post', 'admin', DECISION, session, body);
    expect(response.status).toBe(201);
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.body).toEqual({
      disputeId: DISPUTE,
      sellerOrderId: SELLER_ORDER,
      sellerId: SELLER,
      bearer: 'seller',
      amount: { amountMinor: '250', currency },
      reasonCode: 'no-delivery-proof',
      reversal: false,
      decidedBy: ADMIN,
      decidedAt: START.toString(),
      holdsReleased: false,
      bucket: 'decision-needed',
    });
    expect(calls).toEqual([
      {
        name: 'decide-dispute',
        input: {
          disputeId: DISPUTE,
          sellerOrderId: SELLER_ORDER,
          bearer: 'seller',
          amountMinor: '250',
          reasonCode: 'no-delivery-proof',
        },
      },
    ]);
  });

  it('answers second-factor.required to a decision without a fresh proof', async () => {
    await boot();
    next = ok(decisionView());
    const session = admin();
    const refused = await call('post', 'admin', DECISION, session, body);
    expect(refused.status).toBe(403);
    expect(refused.body).toEqual({
      statusCode: 403,
      code: 'second-factor.required',
      details: { actionKey: ACTION },
    });
    expect(calls).toEqual([]);
    prove(ACTION);
    expect((await call('post', 'admin', DECISION, session, body)).status).toBe(201);
  });

  it('refuses a decision in an acting-as session, proof or not', async () => {
    await boot();
    next = ok(decisionView());
    const session = admin();
    prove(ACTION);
    const authenticator = app!.get<Authenticator>(AUTHENTICATOR);
    const real = authenticator.authenticate.bind(authenticator);
    const spy = jest.spyOn(authenticator, 'authenticate').mockImplementation(async (m, c) => {
      const result = await real(m, c);
      return result.ok
        ? ok({ ...result.value, actingAs: { sellerId: '01990000-0000-7000-8000-0000000000aa' } })
        : result;
    });
    try {
      const refused = await call('post', 'admin', DECISION, session, body);
      // An acting-as session is not an admin session on an admin route: the exact answer.
      expect(refused.status).toBe(401);
      expect(refused.body).toEqual({ statusCode: 401, code: 'session.invalid' });
    } finally {
      spy.mockRestore();
    }
    expect(calls).toEqual([]);
  });

  it('refuses a decision without CSRF, and with a stray field', async () => {
    await boot();
    const session = admin();
    prove(ACTION);
    expect((await call('post', 'admin', DECISION, { cookie: session.cookie }, body)).status).toBe(
      403,
    );
    const stray = await call('post', 'admin', DECISION, session, { ...body, sellerId: SELLER });
    expect(stray.status).toBe(400);
    expect(stray.body).toMatchObject({
      details: { fields: [{ path: 'sellerId', code: 'unknown-field' }] },
    });
    expect(calls).toEqual([]);
  });

  it('maps the refusals of the dispute routes', async () => {
    await boot();
    const session = admin();
    prove(ACTION);
    const cases: [string, number, () => ReturnType<typeof call>][] = [
      ['validation.failed', 400, () => call('get', 'admin', `${LIST}?filter=x`, session)],
      ['commission-payouts.dispute-not-found', 404, () => call('get', 'admin', ONE, session)],
      [
        'commission-payouts.seller-order-not-found',
        404,
        () => call('post', 'admin', DECISION, session, body),
      ],
      [
        'commission-payouts.dispute.not-decidable',
        409,
        () => call('post', 'admin', DECISION, session, body),
      ],
      [
        'commission-payouts.dispute.already-decided',
        409,
        () => call('post', 'admin', DECISION, session, body),
      ],
      [
        'commission-payouts.dispute.amount-out-of-range',
        400,
        () => call('post', 'admin', DECISION, session, body),
      ],
      ['commission-payouts.unavailable', 503, () => call('get', 'admin', LIST, session)],
      ['access.denied', 403, () => call('get', 'admin', ONE, session)],
    ];
    for (const [refusal, status, run] of cases) {
      next = err({ code: refusal });
      const response = await run();
      expect([refusal, response.status]).toEqual([refusal, status]);
      expect((response.body as { code: string }).code).toBe(refusal);
    }
  });

  it('serves the seller only its own disputed seller orders, with a reason category and no provider data', async () => {
    await boot();
    next = ok([
      {
        sellerOrderId: SELLER_ORDER,
        orderId: ORDER,
        since: START,
        open: false,
        recoveredAmount: money(250n),
        reasonCategory: null,
        sellerDeadline: null,
      },
      {
        sellerOrderId: id<'SellerOrder'>(0xc099),
        orderId: id<'Order'>(0xc098),
        since: START.add({ hours: 1 }),
        open: true,
        recoveredAmount: null,
        reasonCategory: 'not-received',
        sellerDeadline: START.add({ hours: 48 }),
      },
    ]);
    const response = await call('get', 'seller', OWN, seller());
    expect(response.status).toBe(200);
    expect(response.headers['cache-control']).toBe('no-store');
    // Open ones first.
    expect(response.body).toEqual({
      disputes: [
        {
          sellerOrderId: id<'SellerOrder'>(0xc099),
          orderId: id<'Order'>(0xc098),
          since: START.add({ hours: 1 }).toString(),
          open: true,
          recoveredAmount: null,
          reasonCategory: 'not-received',
          sellerDeadline: START.add({ hours: 48 }).toString(),
        },
        {
          sellerOrderId: SELLER_ORDER,
          orderId: ORDER,
          since: START.toString(),
          open: false,
          recoveredAmount: { amountMinor: '250', currency },
          reasonCategory: null,
          sellerDeadline: null,
        },
      ],
    });
    expect(JSON.stringify(response.body)).not.toMatch(/dp_|evidence|product_/i);
    next = err({ code: 'access.denied' });
    expect((await call('get', 'seller', OWN, seller())).status).toBe(403);
  });

  describe('the work on a case (accounting PR 3.1)', () => {
    const PART = `${ONE}/seller-orders/${SELLER_ORDER}`;
    const amountOf = (amount: bigint) => ({ amount, currency });
    const NOTE = id<'DisputeNote'>(0xd101);
    /** Every route that changes something or opens the pack, with a right body and its input. */
    const WRITES = [
      ['put', `${ONE}/owner`, { owner: 'me', version: 0 }, 'set-dispute-owner', { version: 1 }],
      ['post', `${ONE}/notes`, { body: 'Hello' }, 'add-dispute-note', { noteId: NOTE }],
      ['post', `${PART}/answer`, { body: 'Hello' }, 'record-seller-answer', { noteId: NOTE }],
      ['post', `${PART}/reminder`, {}, 'remind-dispute-seller', { remindedAt: START }],
    ] as const;

    it('passes the ids and the body of each change on, and answers with no-store', async () => {
      await boot();
      for (const [method, path, payload, name, value] of WRITES) {
        calls = [];
        next = ok(value);
        const response = await call(method, 'admin', path, admin(), payload);
        expect([name, response.status]).toEqual([name, method === 'put' ? 200 : 201]);
        expect(response.headers['cache-control']).toBe('no-store');
        expect(response.body).toEqual(JSON.parse(JSON.stringify(value)));
        expect(calls).toEqual([
          {
            name,
            input: {
              disputeId: DISPUTE,
              ...(path.startsWith(PART) ? { sellerOrderId: SELLER_ORDER } : {}),
              ...payload,
            },
          },
        ]);
      }
    });

    it('refuses an unknown field, a missing CSRF token and a seller session before the use case', async () => {
      await boot();
      next = ok({});
      const routes = [...WRITES, ['post', `${ONE}/evidence-pack`, {}] as const];
      for (const [method, path, payload] of routes) {
        const extra = await call(method, 'admin', path, admin(), { ...payload, extra: 1 });
        expect([path, extra.status]).toEqual([path, 400]);
        const { cookie } = admin();
        expect((await call(method, 'admin', path, { cookie }, payload)).status).toBe(403);
        const other = await call(method, 'seller', path, seller(), payload);
        expect(other.status).toBeGreaterThanOrEqual(401);
        expect(other.status).toBeLessThanOrEqual(403);
      }
      expect(calls).toEqual([]);
    });

    it('answers the totals, the owners to choose from and the work with exactly their fields', async () => {
      await boot();
      next = ok({
        period: '90d',
        won: 3,
        lost: 1,
        winRateBps: 7500,
        amountLost: [amountOf(2000n)],
      });
      const path = '/commission-payouts/admin/dispute-totals?period=90d';
      const totals = await call('get', 'admin', path, admin());
      expect(totals.status).toBe(200);
      expect(totals.body).toEqual({
        period: '90d',
        won: 3,
        lost: 1,
        winRateBps: 7500,
        amountLost: [{ amountMinor: '2000', currency }],
      });

      const owner = { accountId: ADMIN, name: 'Dana Ali', isYou: true };
      next = ok([{ ...owner, email: 'dana@example.com' }]);
      const owners = await call(
        'get',
        'admin',
        '/commission-payouts/admin/dispute-owners',
        admin(),
      );
      expect(owners.body).toEqual({ admins: [owner] });

      next = ok({
        disputeId: DISPUTE,
        canFollowUp: true,
        canOpenEvidence: false,
        owner: { ...owner, version: 2 },
        notes: null,
        evidence: {
          order: { state: 'ready', paidAt: START },
          delivery: null,
          emails: { state: 'no-record', count: 0, lastSentAt: null },
          answers: [],
        },
      });
      const work = await call('get', 'admin', `${ONE}/work`, admin());
      expect(work.status).toBe(200);
      expect(work.body).toMatchObject({
        owner: { accountId: ADMIN, version: 2 },
        notes: null,
        evidence: { order: { paidAt: START.toString() }, emails: { state: 'no-record' } },
      });
      expect(calls.map((entry) => entry.input)).toEqual([
        { period: '90d' },
        {},
        { disputeId: DISPUTE },
      ]);
    });

    it('opens the pack by POST only, and tells a throttled admin when to try again', async () => {
      await boot();
      const path = `${ONE}/evidence-pack`;
      expect((await call('get', 'admin', path, admin())).status).toBe(404);
      next = ok({
        preparedAt: START,
        dispute: {
          disputeId: DISPUTE,
          providerDisputeId: 'dp_1',
          reason: 'fraudulent',
          amount: amountOf(2000n),
          openedAt: START,
          evidenceDueBy: null,
        },
        receipt: {
          orderId: ORDER,
          reference: 'MP-7K3D-9QXA',
          placedAt: START,
          paidAt: START,
          total: amountOf(2000n),
          tax: null,
          storeCredit: amountOf(0n),
          cardAmount: amountOf(2000n),
          parts: [],
          refunds: [],
        },
        buyer: null,
        deliveries: [],
        emails: [],
        sellerAnswers: [],
        gaps: ['buyer'],
      });
      const pack = await call('post', 'admin', path, admin(), {});
      expect(pack.status).toBe(200);
      expect(pack.headers['cache-control']).toBe('no-store');
      expect(pack.body).toMatchObject({ buyer: null, gaps: ['buyer'] });
      expect(calls).toEqual([{ name: 'open-dispute-evidence', input: { disputeId: DISPUTE } }]);

      next = err({ code: 'request.throttled', retryAfterSeconds: 90 });
      const throttled = await call('post', 'admin', path, admin(), {});
      expect(throttled.status).toBe(429);
      expect(throttled.headers['retry-after']).toBe('90');
    });

    it('gives each refusal its status', async () => {
      await boot();
      const run = () => call('post', 'admin', `${PART}/reminder`, admin(), {});
      for (const [code, status] of [
        ['access.denied', 403],
        ['commission-payouts.dispute-not-found', 404],
        ['commission-payouts.seller-order-not-found', 404],
        ['commission-payouts.version-conflict', 409],
        ['commission-payouts.customer-erased', 409],
        ['commission-payouts.dispute.closed', 409],
        ['commission-payouts.dispute.owner-not-allowed', 409],
        ['commission-payouts.dispute.reminded-recently', 409],
        ['commission-payouts.dispute.reminder-not-needed', 409],
        ['commission-payouts.unavailable', 503],
        ['access.unavailable', 503],
      ] as const) {
        next = err({ code });
        const response = await run();
        expect([code, response.status]).toEqual([code, status]);
        expect((response.body as { code: string }).code).toBe(code);
      }
    });
  });

  describe('the money checks (accounting 1.4)', () => {
    const CHECKS = '/commission-payouts/admin/money-checks';
    const DIFFERENCE = id<'MoneyDifference'>(0xe901);
    const CLOSE = `${CHECKS}/differences/${DIFFERENCE}/close`;
    const DAY = Temporal.PlainDate.from('2026-10-13');
    const row = () => ({
      id: DIFFERENCE,
      check: 'seller-transfers',
      kind: 'payout-amount',
      status: 'open',
      subjectType: 'payout',
      subjectRef: ORDER,
      providerRef: null,
      sellerIds: [SELLER],
      orderId: null,
      seller: { sellerId: SELLER, storeName: 'Alpha Store' },
      ours: { ...money(2000n), state: null },
      stripe: null,
      amount: money(2000n),
      firstDay: DAY,
      lastDay: DAY,
      foundAt: START,
      lastFoundAt: START,
      goneAt: null,
      closedAt: null,
      closedBy: null,
      closeReason: null,
      actions: ['open', 'close'],
    });
    const shown = {
      differenceId: DIFFERENCE,
      check: 'seller-transfers',
      kind: 'payout-amount',
      status: 'open',
      subjectType: 'payout',
      subjectRef: ORDER,
      providerRef: null,
      orderId: null,
      seller: { sellerId: SELLER, storeName: 'Alpha Store' },
      ours: { amountMinor: '2000', currency, state: null },
      other: null,
      amount: { amountMinor: '2000', currency },
      firstDay: '2026-10-13',
      lastDay: '2026-10-13',
      foundAt: START.toString(),
      lastFoundAt: START.toString(),
      clearedAt: null,
      closedAt: null,
      closeReason: null,
      actions: ['open', 'close'],
    };

    it('answers the summary, the list, the file and one difference, never cached', async () => {
      await boot();
      next = ok([
        {
          check: 'refunds',
          state: 'not-run',
          reason: 'no-key',
          lastRunAt: null,
          daysMissing: 31,
          daysLost: 0,
          truncated: false,
          openCount: 1,
          openAmounts: [money(5n)],
        },
      ]);
      const summary = await call('get', 'admin', CHECKS, admin());
      expect(summary.status).toBe(200);
      expect(summary.headers['cache-control']).toBe('no-store');
      expect(summary.body).toMatchObject({
        checks: [{ state: 'not-run', openAmounts: [{ amountMinor: '5', currency }] }],
      });

      next = ok({
        differences: [row()],
        counts: { open: 1, closed: 0, cleared: 0, all: 1 },
        total: 1,
        page: 1,
        pageSize: 25,
        nextCursor: null,
        searchCapped: false,
      });
      const listed = await call(
        'get',
        'admin',
        `${CHECKS}/differences?view=open&page=1&check=refunds`,
        admin(),
      );
      expect(listed.body).toMatchObject({ counts: { open: 1 }, differences: [shown], total: 1 });
      expect(listed.headers['cache-control']).toBe('no-store');

      next = ok({
        filename: 'money-differences-2026-10-14.csv',
        contentType: 'text/csv; charset=utf-8',
        chunks: Readable.from(['a,b\r\n']),
      });
      const file = await call('get', 'admin', `${CHECKS}/differences/export`, admin());
      expect(file.headers['content-disposition']).toContain('money-differences-2026-10-14.csv');
      expect(file.text).toBe('a,b\r\n');

      next = ok({
        ...row(),
        closedByName: null,
        holds: [{ holdId: id(0x71), sellerId: SELLER, storeName: 'Alpha Store', releasedAt: null }],
      });
      const one = await call('get', 'admin', `${CHECKS}/differences/${DIFFERENCE}`, admin());
      expect(one.body).toEqual({
        ...shown,
        closedBy: null,
        closedByName: null,
        holds: [{ holdId: id(0x71), sellerId: SELLER, storeName: 'Alpha Store', releasedAt: null }],
      });
      expect(calls).toEqual([
        { name: 'view-money-checks', input: {} },
        { name: 'list-money-differences', input: { view: 'open', page: 1, check: 'refunds' } },
        { name: 'export-money-differences', input: {} },
        { name: 'view-money-difference', input: { differenceId: DIFFERENCE } },
      ]);
    });

    it('closes only for an admin with the CSRF token, a proof and a closed body', async () => {
      await boot();
      next = ok({ differenceId: DIFFERENCE, reason: 'expected', closedAt: START });
      const reason = { reason: 'expected' };
      const session = admin();
      const refused = async (response: request.Test) => {
        const answer = await response;
        return [answer.status, (answer.body as { code: string }).code];
      };
      expect(
        await refused(call('post', 'admin', CLOSE, { cookie: session.cookie }, reason)),
      ).toEqual([403, 'request.csrf']);
      expect(
        await refused(call('post', 'admin', CLOSE, session, { ...reason, note: 'x' })),
      ).toEqual([400, 'validation.failed']);
      // The code is for this one difference: the use case checks it and names what it is asked for.
      const actionKey = 'commission-payouts.money-check.close';
      next = err({ code: 'second-factor.required', actionKey, subject: DIFFERENCE });
      const asked = await call('post', 'admin', CLOSE, session, reason);
      expect([asked.status, asked.body]).toEqual([
        403,
        {
          statusCode: 403,
          code: 'second-factor.required',
          details: { actionKey, subject: DIFFERENCE },
        },
      ]);
      calls.length = 0;
      next = ok({ differenceId: DIFFERENCE, reason: 'expected', closedAt: START });
      // Who may read is the use cases' own rule: their gate is tested in admin-money-check-flow.spec.
      const closed = await call('post', 'admin', CLOSE, session, reason);
      expect([closed.status, closed.body]).toEqual([
        200,
        { differenceId: DIFFERENCE, reason: 'expected', closedAt: START.toString() },
      ]);
      expect(calls).toEqual([
        { name: 'close-money-difference', input: { differenceId: DIFFERENCE, ...reason } },
      ]);
      for (const [code_, status] of [
        ['commission-payouts.money-difference-not-found', 404],
        ['commission-payouts.money-difference.not-open', 409],
        ['access.denied', 403],
      ] as const) {
        next = err({ code: code_ });
        expect(await refused(call('post', 'admin', CLOSE, session, reason))).toEqual([
          status,
          code_,
        ]);
      }
    });
  });
});
