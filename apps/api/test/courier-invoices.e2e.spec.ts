import { Readable } from 'node:stream';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import { FixedClock, testMarketContext } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import type { AccountState } from '../src/modules/identity/domain/account';
import { openSession } from '../src/modules/identity/domain/session';
import { RandomSessionTokens } from '../src/modules/identity/infrastructure/sessions/random-session-tokens';
import { ConfirmCourierInvoice } from '../src/modules/shipping/application/use-cases/confirm-courier-invoice.use-case';
import { DecideCourierInvoiceLines } from '../src/modules/shipping/application/use-cases/decide-courier-invoice-lines.use-case';
import { EnterCourierInvoiceGst } from '../src/modules/shipping/application/use-cases/enter-courier-invoice-gst.use-case';
import { VoidCourierInvoice } from '../src/modules/shipping/application/use-cases/void-courier-invoice.use-case';
import { AddCourierInvoice } from '../src/modules/shipping/application/use-cases/add-courier-invoice.use-case';
import { ExportCourierInvoiceLines } from '../src/modules/shipping/application/use-cases/export-courier-invoice-lines.use-case';
import { ExportCourierInvoices } from '../src/modules/shipping/application/use-cases/export-courier-invoices.use-case';
import { ListCourierInvoiceLines } from '../src/modules/shipping/application/use-cases/list-courier-invoice-lines.use-case';
import { ListCourierInvoices } from '../src/modules/shipping/application/use-cases/list-courier-invoices.use-case';
import { ViewCourierInvoice } from '../src/modules/shipping/application/use-cases/view-courier-invoice.use-case';
import { ReadCourierInvoiceFile } from '../src/modules/shipping/application/use-cases/read-courier-invoice-file.use-case';
import { csrfTokenFor } from '../src/platform/call-context/csrf';
import { CLOCK } from '../src/platform/clock/clock.module';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { createTestApp } from './support/test-app';
import { panelHeaders, TEST_MARKETS } from './support/test-config';

// The uploads and the lists of courier invoices over HTTP: the real guards, body parser and controller,
// stubbed use cases. This proves the admin session, CSRF, the larger body of these routes, the
// closed body, the status of each refusal and `no-store`. The use cases have their own specs.

const START = Temporal.Instant.from('2026-12-24T02:00:00Z');
const LIFETIME = { idleTimeoutSeconds: 3600, absoluteLifetimeSeconds: 7200 };
const FILE_ROUTE = '/shipping/admin/courier-invoices/file-columns';
const ROUTE = '/shipping/admin/courier-invoices';
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
const ADMIN = id<'Account'>(0xa001);
const fakes = new IdentityFakes();
const tokens = new RandomSessionTokens();

describe.each(TEST_MARKETS)('courier invoice file over HTTP in market %s', (code) => {
  let app: NestExpressApplication;
  let next: unknown;
  let inputs: unknown[];
  let actors: string[];
  const view = { format: 'csv', rowCount: 1, columns: [], layout: null, kinds: null };
  const input = { fleet: 'uber_direct', data: 'QQ==' };

  const stub = {
    execute: (context: CallContext, body: unknown) => {
      actors.push(context.actor.kind);
      inputs.push(body);
      return Promise.resolve(next);
    },
  };

  beforeAll(async () => {
    ({ app } = await createTestApp({
      panelOrigins: true,
      override: (builder) =>
        fakes
          .override(builder)
          .overrideProvider(CLOCK)
          .useValue(new FixedClock(START))
          .overrideProvider(ReadCourierInvoiceFile)
          .useValue(stub)
          .overrideProvider(AddCourierInvoice)
          .useValue(stub)
          .overrideProvider(DecideCourierInvoiceLines)
          .useValue(stub)
          .overrideProvider(ConfirmCourierInvoice)
          .useValue(stub)
          .overrideProvider(VoidCourierInvoice)
          .useValue(stub)
          .overrideProvider(EnterCourierInvoiceGst)
          .useValue(stub)
          .overrideProvider(ListCourierInvoices)
          .useValue(stub)
          .overrideProvider(ExportCourierInvoices)
          .useValue(stub)
          .overrideProvider(ViewCourierInvoice)
          .useValue(stub)
          .overrideProvider(ListCourierInvoiceLines)
          .useValue(stub)
          .overrideProvider(ExportCourierInvoiceLines)
          .useValue(stub),
    }));
  });
  afterAll(() => app.close());
  beforeEach(() => {
    fakes.reset();
    inputs = [];
    actors = [];
    next = ok(view);
    fakes.seedAccount({
      id: ADMIN,
      marketId: code as AccountState['marketId'],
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
  });

  function session() {
    const issued = tokens.issue();
    void fakes.sessionRepository.add(
      testMarketContext(code, PLATFORM_TENANT_ID),
      openSession({
        id: id<'Session'>(0xf100),
        marketId: code as AccountState['marketId'],
        accountId: ADMIN,
        population: 'admin',
        sellerId: null,
        transport: 'cookie',
        lifetime: LIFETIME,
        now: START,
      }),
      issued.tokenHash,
    );
    return {
      cookie: `__Host-session-admin-${code}=${issued.token}`,
      'x-csrf-token': csrfTokenFor(issued.token),
    };
  }
  const send = (
    body: object,
    headers: Record<string, string> = session(),
    route: string = FILE_ROUTE,
  ) =>
    request(app.getHttpServer())
      .post(route)
      .set({ 'x-market-id': code, ...panelHeaders(code, 'admin'), ...headers })
      .send(body);

  it('takes a 5 MiB file and answers its columns, never cached', async () => {
    const data = 'A'.repeat(6_990_508);
    const res = await send({ ...input, data, kindColumn: 2 });
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body).toEqual(view);
    expect(inputs).toEqual([{ ...input, data, kindColumn: 2 }]);
  });

  it('needs the CSRF token of the session, and gives no admin to a request without one', async () => {
    const { cookie } = session();
    expect((await send(input, { cookie })).status).toBe(403);
    expect(inputs).toEqual([]);
    // The use case's own gate refuses this one (it is stubbed here).
    await send(input, {});
    await send(input);
    expect(actors).toEqual(['anonymous', 'authenticated']);
  });

  it('refuses a field it does not know', async () => {
    const res = await send({ ...input, fileName: 'invoice.csv' });
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({
      code: 'validation.failed',
      details: { fields: [{ path: 'fileName', code: 'unknown-field' }] },
    });
    expect(inputs).toEqual([]);
  });

  it.each([
    [{ code: 'access.denied' }, 403, undefined],
    [
      { code: 'validation.failed', fields: [{ path: 'fleet', code: 'invalid' }] },
      400,
      {
        fields: [{ path: 'fleet', code: 'invalid' }],
      },
    ],
    [{ code: 'file.too-large', maxBytes: 5 }, 413, { maxBytes: 5 }],
    [{ code: 'file.unsupported-type', detected: 'other' }, 415, { detected: 'other' }],
    [{ code: 'file.formula-cell', rowNumber: 3 }, 422, { rowNumber: 3 }],
    [{ code: 'file.busy', retryAfterSeconds: 4 }, 503, { retryAfterSeconds: 4 }],
    [{ code: 'shipping.courier-invoice-header-missing' }, 422, undefined],
    [{ code: 'shipping.courier-invoice-kind-column-unsuitable' }, 422, undefined],
    [{ code: 'shipping.unavailable' }, 503, undefined],
  ])('answers %j as %i', async (error, status, details) => {
    next = err(error);
    const res = await send(input);
    expect(res.status).toBe(status);
    expect(res.body).toEqual({ statusCode: status, code: error.code, ...(details && { details }) });
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['retry-after']).toBe(error.code === 'file.busy' ? '4' : undefined);
  });

  describe('adding the invoice', () => {
    const invoice = {
      fleet: 'uber_direct',
      number: 'INV-7',
      issuedOn: '2026-12-20',
      totalMinor: '4600',
      data: 'QQ==',
      mapping: {},
    };

    it('takes a 5 MiB file and answers the stored invoice with 201', async () => {
      const added = { id: ADMIN, lineCount: 3, undecidedCount: 1, skipped: [] };
      next = ok(added);
      const body = { ...invoice, data: 'A'.repeat(6_990_508) };
      const res = await send(body, session(), ROUTE);
      expect(res.status).toBe(201);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.body).toEqual(added);
      expect(inputs).toEqual([body]);
    });

    it('needs the CSRF token and refuses a field it does not know', async () => {
      const { cookie } = session();
      expect((await send(invoice, { cookie }, ROUTE)).status).toBe(403);
      expect((await send({ ...invoice, status: 'confirmed' }, session(), ROUTE)).status).toBe(400);
      expect(inputs).toEqual([]);
    });

    it.each([
      [
        {
          code: 'shipping.courier-invoice-rows-invalid',
          rows: [{ rowNumber: 3, code: 'amount-invalid' }],
          rowCount: 41,
        },
        422,
        { rows: [{ rowNumber: 3, code: 'amount-invalid' }], rowCount: 41 },
      ],
      [{ code: 'shipping.courier-invoice-no-lines' }, 422, undefined],
      [{ code: 'shipping.courier-invoice-number-taken' }, 409, undefined],
      [{ code: 'shipping.unavailable' }, 503, undefined],
    ])('answers %j as %i', async (error, status, details) => {
      next = err(error);
      const res = await send(invoice, session(), ROUTE);
      expect(res.status).toBe(status);
      expect(res.body).toEqual({
        statusCode: status,
        code: error.code,
        ...(details && { details }),
      });
    });
  });

  describe('deciding, confirming and voiding', () => {
    const state = { id: ADMIN, status: 'open', undecidedCount: 0, version: 2 };
    const at = (path: string) => `${ROUTE}/${ADMIN}/${path}`;

    it('hands each use case the invoice of the path with its body, never cached', async () => {
      const decided = { ...state, changedCount: 1, skipped: [{ code: 'matched', count: 2 }] };
      next = ok(decided);
      const body = { action: 'set-kind', kind: 'waiting', ids: [ADMIN] };
      const res = await send(body, session(), at('lines/decisions'));
      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.body).toEqual(decided);
      next = ok(state);
      const voided = await send({ version: 2, reason: 'Sent twice' }, session(), at('void'));
      expect(voided.body).toEqual(state);
      // No code is asked in front of it: only a confirmed invoice needs one, inside the use case.
      const gst = { version: 2, gstMinor: '91', reason: 'From the paper' };
      expect((await send(gst, session(), at('gst'))).body).toEqual(state);
      expect(inputs).toEqual([
        { ...body, invoiceId: ADMIN },
        { version: 2, reason: 'Sent twice', invoiceId: ADMIN },
        { ...gst, invoiceId: ADMIN },
      ]);
    });

    it('asks for a two-step code before Confirm reaches the use case', async () => {
      const res = await send({ version: 2 }, session(), at('confirm'));
      expect(res.status).toBe(403);
      expect(res.body).toMatchObject({
        code: expect.stringMatching(/^second-factor\./) as unknown,
        details: { actionKey: 'shipping.courier-invoice.confirm' },
      });
      expect(inputs).toEqual([]);
    });

    it.each(['lines/decisions', 'confirm', 'void', 'gst'])(
      '%s needs the CSRF token, and refuses a field it does not know',
      async (path) => {
        const { cookie } = session();
        expect((await send({}, { cookie }, at(path))).status).toBe(403);
        if (path !== 'confirm') {
          expect((await send({ invoiceId: ADMIN }, session(), at(path))).status).toBe(400);
        }
        expect(inputs).toEqual([]);
      },
    );

    it.each([
      [{ code: 'shipping.courier-invoice-not-found' }, 404, undefined],
      [{ code: 'shipping.courier-invoice-line-not-found' }, 404, undefined],
      [{ code: 'shipping.courier-invoice-confirmed' }, 409, undefined],
      [{ code: 'shipping.courier-invoice-not-confirmed' }, 409, undefined],
      [{ code: 'shipping.courier-invoice-voided' }, 409, undefined],
      [{ code: 'shipping.courier-invoice-conflict' }, 409, undefined],
      [{ code: 'shipping.courier-invoice-gst-known' }, 409, undefined],
      [{ code: 'shipping.courier-invoice-total-mismatch' }, 409, undefined],
      [
        { code: 'shipping.courier-invoice-undecided', undecidedCount: 3 },
        409,
        { undecidedCount: 3 },
      ],
      [
        {
          code: 'shipping.courier-invoice-charge-taken',
          rows: [{ rowNumber: 4, code: 'charge-taken' }],
          rowCount: 1,
        },
        409,
        { rows: [{ rowNumber: 4, code: 'charge-taken' }], rowCount: 1 },
      ],
      [
        { code: 'second-factor.required', actionKey: 'shipping.courier-invoice.void' },
        403,
        { actionKey: 'shipping.courier-invoice.void' },
      ],
      [{ code: 'access.unavailable' }, 503, undefined],
    ])('answers %j as %i', async (error, status, details) => {
      next = err(error);
      const res = await send({ version: 1, reason: 'x' }, session(), at('void'));
      expect(res.status).toBe(status);
      expect(res.body).toEqual({
        statusCode: status,
        code: error.code,
        ...(details && { details }),
      });
    });
  });

  describe('the lists', () => {
    const at = START.toString();
    const invoice = {
      id: ADMIN,
      fleet: 'uber_direct',
      number: 'INV-7',
      issuedOn: '2026-12-20',
      status: 'open',
      currency: 'AUD',
      totalMinor: 900n,
      fileTotalMinor: 900n,
      estimateMinor: 1000n,
      estimatedCount: 1,
      unknownEstimateCount: 0,
      lineCount: 1,
      undecidedCount: 1,
      periodFrom: null,
      periodTo: null,
      amountsIncludedGst: true,
      noGst: false,
      enteredGst: null,
      version: 1,
      createdAt: START,
      createdBy: ADMIN,
      updatedAt: START,
      updatedBy: ADMIN,
      confirmedAt: START,
      confirmedBy: ADMIN,
      voidedAt: null,
      voidedBy: null,
      voidReason: null,
    };
    const shownLine = {
      id: ADMIN,
      rowNumber: 2,
      courierReference: 'del_1',
      orderReference: null,
      kind: 'delivery',
      billedMinor: -900n,
      gstMinor: null,
      chargedOn: null,
      result: 'not-found',
      sellerOrderId: null,
      sellerOrderReference: null,
      estimateMinor: null,
      decision: null,
      decidedAt: null,
      decidedBy: null,
      fileKind: null,
    };
    // The booking's own id is never answered.
    const line = { ...shownLine, bookingId: null };
    const page = { page: 2, pageSize: 50, paging: 'pages', total: 51, hasNext: false };
    const get = (path: string) =>
      request(app.getHttpServer())
        .get(`${ROUTE}${path}`)
        .set({ 'x-market-id': code, ...panelHeaders(code, 'admin'), cookie: session().cookie });

    it('answers a page with its amounts as text, and reads the page numbers', async () => {
      const market = { currency: 'AUD', fleets: ['zoom2u'] };
      next = ok({ ...page, ...market, items: [invoice], counts: { all: 51 } });
      const res = await get('?view=all&page=2&pageSize=50');
      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(inputs).toEqual([{ view: 'all', page: 2, pageSize: 50 }]);
      expect(res.body).toMatchObject({ ...page, ...market, counts: { all: 51 } });
      expect(res.body).toHaveProperty('items.0.differenceMinor', '-100');
      expect(res.body).toHaveProperty('items.0.createdAt', at);
      expect(actors).toEqual(['authenticated']);
    });

    it('answers the header and the lines of one invoice; unknown stays null', async () => {
      const counted = { counts: { all: 1 }, decidedCount: 0, disputedCount: 0 };
      const lineGst = {
        knownMinor: 20n,
        unknownCount: 1,
        unknownChargesMinor: 900n,
        unknownCreditsMinor: 0n,
      };
      next = ok({ invoice, ...counted, lineGst, notOnInvoiceCount: null });
      const header = await get(`/${ADMIN}`);
      expect(header.body).toMatchObject({
        number: 'INV-7',
        notOnInvoiceCount: null,
        confirmedAt: at,
        voidReason: null,
        gst: {
          none: false,
          knownMinor: '20',
          unknownCount: 1,
          fromMinor: '20',
          toMinor: '920',
          entered: null,
        },
      });
      const enteredGst = { minor: 91n, at: START, by: ADMIN, reason: 'From the paper' };
      next = ok({
        invoice: { ...invoice, enteredGst },
        ...counted,
        lineGst,
        notOnInvoiceCount: null,
      });
      expect((await get(`/${ADMIN}`)).body).toHaveProperty('gst.entered', {
        ...enteredGst,
        minor: '91',
        at,
      });
      next = ok({ ...page, currency: 'AUD', items: [line], counts: { all: 1 } });
      const lines = await get(`/${ADMIN}/lines?page=x`);
      expect(inputs).toEqual([ADMIN, ADMIN, { invoiceId: ADMIN, query: { page: 'x' } }]);
      expect(lines.body).toEqual({
        ...page,
        currency: 'AUD',
        items: [{ ...shownLine, billedMinor: '-900' }],
        counts: { all: 1 },
      });
    });

    it.each(['/export', `/${ADMIN}/lines/export`])('sends %s as an attachment', async (path) => {
      next = ok({
        filename: 'x.csv',
        contentType: 'text/csv; charset=utf-8',
        chunks: Readable.from(['a,b\r\n']),
      });
      const res = await get(`${path}?format=csv`);
      expect(res.status).toBe(200);
      expect(res.text).toBe('a,b\r\n');
      expect(res.headers).toMatchObject({
        'content-disposition': 'attachment; filename="x.csv"',
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
      });
    });

    it('answers each refusal with its status', async () => {
      next = err({ code: 'shipping.courier-invoice-not-found' });
      for (const path of ['/x', '/x/lines', '/x/lines/export']) {
        expect((await get(path)).status).toBe(404);
      }
      next = err({ code: 'batch.too-large', max: 10_000, total: 10_001 });
      const large = await get('/export');
      expect(large.status).toBe(413);
      expect(large.body).toMatchObject({ details: { max: 10_000, total: 10_001 } });
    });
  });
});
