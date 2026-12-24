import type { NestExpressApplication } from '@nestjs/platform-express';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import { FixedClock, testMarketContext } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import type { AccountState } from '../src/modules/identity/domain/account';
import { openSession } from '../src/modules/identity/domain/session';
import { RandomSessionTokens } from '../src/modules/identity/infrastructure/sessions/random-session-tokens';
import { AddCourierInvoice } from '../src/modules/shipping/application/use-cases/add-courier-invoice.use-case';
import { ReadCourierInvoiceFile } from '../src/modules/shipping/application/use-cases/read-courier-invoice-file.use-case';
import { csrfTokenFor } from '../src/platform/call-context/csrf';
import { CLOCK } from '../src/platform/clock/clock.module';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { createTestApp } from './support/test-app';
import { panelHeaders, TEST_MARKETS } from './support/test-config';

// The two uploads of a courier invoice over HTTP: the real guards, body parser and controller,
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
});
