import type { NestExpressApplication } from '@nestjs/platform-express';
import { err, money, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import { SeedRoles } from '../src/modules/identity/application/use-cases/seed-roles.use-case';
import type { AccountState } from '../src/modules/identity/domain/account';
import { openSession } from '../src/modules/identity/domain/session';
import { RandomSessionTokens } from '../src/modules/identity/infrastructure/sessions/random-session-tokens';
import { SellerConfirmPickup } from '../src/modules/ordering/application/use-cases/seller-confirm-pickup.use-case';
import { SellerDeliverOrder } from '../src/modules/ordering/application/use-cases/seller-deliver-order.use-case';
import { SellerListOrders } from '../src/modules/ordering/application/use-cases/seller-list-orders.use-case';
import { SellerMarkOrderReady } from '../src/modules/ordering/application/use-cases/seller-mark-order-ready.use-case';
import { SellerAcceptOrder } from '../src/modules/ordering/application/use-cases/seller-accept-order.use-case';
import { SellerMarkUnavailable } from '../src/modules/ordering/application/use-cases/seller-mark-unavailable.use-case';
import { SellerRejectOrder } from '../src/modules/ordering/application/use-cases/seller-reject-order.use-case';
import { SellerViewOrderDocument } from '../src/modules/ordering/application/use-cases/seller-view-order-document.use-case';
import { SellerViewOrderInvoices } from '../src/modules/ordering/application/use-cases/seller-view-order-invoices.use-case';
import { SellerViewOrderDocuments } from '../src/modules/ordering/application/use-cases/seller-view-order-documents.use-case';
import { SellerViewCounterOrders } from '../src/modules/ordering/application/use-cases/seller-view-counter-orders.use-case';
import { SellerViewWaitingOrders } from '../src/modules/ordering/application/use-cases/seller-view-waiting-orders.use-case';
import { SellerViewOrder } from '../src/modules/ordering/application/use-cases/seller-view-order.use-case';
import { sellerOrderDocument } from '../src/modules/ordering/domain/order-document';
import type { SellerOrderDetailView } from '../src/modules/ordering/domain/order-views';
import { ORDERING_STATUS } from '../src/modules/ordering/presentation/http-answers';
import { SHIPPING_STATUS } from '../src/modules/shipping/presentation/http-answers';
import { csrfTokenFor } from '../src/platform/call-context/csrf';
import { CLOCK } from '../src/platform/clock/clock.module';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import { current, SharedTestApps } from './support/shared-test-app';
import { panelHeaders, TEST_MARKETS } from './support/test-config';

// The seller order routes (list, one, ready, deliver) and the flat shipping fee routes (admin and
// seller) over HTTP: the real guards and controllers; the use cases are stubs, so this proves the
// session, the panel population, CSRF, the closed bodies, the status of each refusal, the answer
// shape and `no-store`. The use cases have their own specs.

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
const SELLER_ORDER = id<'SellerOrder'>(0xc020);
const ORDER = id<'Order'>(0xc021);
const fakes = new IdentityFakes();
const tokens = new RandomSessionTokens();

const detail = (currency: string, patch: object = {}) => ({
  actions: ['open'],
  sellerOrderId: SELLER_ORDER,
  orderId: ORDER,
  paidAt: START,
  sellerId: SELLER,
  subtotal: money(3000n, currency),
  shipping: money(500n, currency),
  discount: money(0n, currency),
  shippingDiscount: money(0n, currency),
  shippingTax: money(45n, currency),
  tax: money(273n, currency),
  total: money(3500n, currency),
  fulfilment: 'to-ship',
  carrier: null,
  trackingRef: null,
  shippedAt: null,
  deliveredAt: null,
  deliveryMethod: 'instant',
  deliveryWindow: null,
  readyAt: null,
  acceptedAt: START,
  acceptBy: null,
  cancelKind: null,
  rejectReason: null,
  stage: 'preparing',
  deliveryAttention: null,
  deliveryDelay: null,
  pickup: null,
  refunds: [],
  lines: [
    {
      lineId: id<'OrderLine'>(0xc030),
      offerId: id<'Offer'>(0xc001),
      variantId: id<'Variant'>(0xc002),
      quantity: 2,
      unitPrice: money(1500n, currency),
      lineAmount: money(3000n, currency),
      discount: money(0n, currency),
      taxInclusive: true,
      taxRateBps: 1000,
      taxCategoryCode: 'taxable',
      tax: money(273n, currency),
    },
  ],
  // The shop knows the customer by code and first name; anything more a view might carry (a
  // last name here) never reaches the body, which is built field by field.
  customer: { code: 'K7QM-2XTR', firstName: 'Sara', lastName: 'Khan' } as {
    code: string;
    firstName: string;
  },
  buyerNote: 'Ring twice',
  ...patch,
});

it('maps every refusal code of the shipping and seller order routes to its exact status', () => {
  expect(SHIPPING_STATUS).toEqual({
    // The address search with Mapbox: off without a key, a limit per person, and Mapbox down.
    'shipping.address-search-off': 404,
    'shipping.address-search-throttled': 429,
    'shipping.address-search-unavailable': 503,
    // The file and the mapping of a courier's invoice (delivery cost report, phase 3).
    'file.busy': 503,
    'file.cell-too-long': 422,
    'file.empty': 422,
    'file.formula-cell': 422,
    'file.no-rows': 422,
    'file.sheet-not-found': 422,
    'file.too-complex': 422,
    'file.too-large': 413,
    'file.too-many-columns': 422,
    'file.too-many-rows': 422,
    'file.unpacked-too-large': 413,
    'file.unreadable': 422,
    'file.unsupported-type': 415,
    'batch.too-large': 413,
    'shipping.courier-invoice-not-found': 404,
    'shipping.courier-invoice-number-taken': 409,
    'shipping.courier-invoice-no-lines': 422,
    'shipping.courier-invoice-rows-invalid': 422,
    'shipping.courier-invoice-header-missing': 422,
    'shipping.courier-invoice-kind-column-unsuitable': 422,
    'shipping.courier-invoice-line-not-found': 404,
    'shipping.courier-invoice-confirmed': 409,
    'shipping.courier-invoice-not-confirmed': 409,
    'shipping.courier-invoice-voided': 409,
    'shipping.courier-invoice-conflict': 409,
    'shipping.courier-invoice-undecided': 409,
    'shipping.courier-invoice-total-mismatch': 409,
    'shipping.courier-invoice-charge-taken': 409,
    'shipping.courier-invoice-gst-known': 409,
    'second-factor.required': 403,
    'second-factor.enrolment-required': 403,
    'validation.failed': 400,
    'shipping.seller-not-found': 404,
    'shipping.fleet-model-not-found': 404,
    'shipping.fleet-model-name-taken': 409,
    'shipping.fleet-model-conflict': 409,
    'system-requests.already-pending': 409,
    'shipping.fleet-selection-conflict': 409,
    'shipping.delivery-settings-conflict': 409,
    'shipping.unavailable': 503,
  });
  expect(ORDERING_STATUS['ordering.seller-order-not-found']).toBe(404);
  expect(ORDERING_STATUS['ordering.fulfilment-conflict']).toBe(409);
  expect(ORDERING_STATUS['ordering.delivery-quote-changed']).toBe(409);
  expect(ORDERING_STATUS['ordering.seller-order-not-accepted']).toBe(409);
  expect(ORDERING_STATUS['ordering.seller-order-accepted']).toBe(409);
  expect(ORDERING_STATUS['ordering.seller-order-cancelled']).toBe(409);
  expect(ORDERING_STATUS['ordering.cancel-too-late']).toBe(409);
});

describe.each(TEST_MARKETS)('seller orders over HTTP in market %s', (code) => {
  const currency = code === 'AU' ? 'AUD' : 'JPY';
  let app: NestExpressApplication | undefined;
  const apps = new SharedTestApps();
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
    ({ app } = await apps.get('stubbed', {
      panelOrigins: true,
      override: (builder) =>
        fakes
          .override(builder)
          .overrideProvider(CLOCK)
          .useValue(current(() => clock))
          .overrideProvider(SellerListOrders)
          .useValue(stub('list'))
          .overrideProvider(SellerViewCounterOrders)
          .useValue(stub('counter'))
          .overrideProvider(SellerViewWaitingOrders)
          .useValue(stub('waiting'))
          .overrideProvider(SellerViewOrder)
          .useValue(stub('view'))
          .overrideProvider(SellerViewOrderDocument)
          .useValue(stub('document'))
          .overrideProvider(SellerViewOrderInvoices)
          .useValue(stub('invoices'))
          .overrideProvider(SellerViewOrderDocuments)
          .useValue(stub('documents'))
          .overrideProvider(SellerMarkOrderReady)
          .useValue(stub('ready'))
          .overrideProvider(SellerAcceptOrder)
          .useValue(stub('accept'))
          .overrideProvider(SellerConfirmPickup)
          .useValue(stub('confirm-pickup'))
          .overrideProvider(SellerDeliverOrder)
          .useValue(stub('deliver'))
          .overrideProvider(SellerMarkUnavailable)
          .useValue(stub('unavailable'))
          .overrideProvider(SellerRejectOrder)
          .useValue(stub('reject')),
    }));
    await app.get(SeedRoles).execute(testCallContext(marketOf(), 'system', 'ship-seed-0001'), {});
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
  const seller = () => sessionOf('seller', 1);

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
  const ORDERS = '/ordering/seller/orders';

  beforeEach(() => {
    fakes.reset();
    clock = new FixedClock(START);
    calls = [];
    next = ok(detail(currency));
  });
  afterAll(() => apps.close());

  describe('seller orders', () => {
    it('lists the paid orders newest first with no-store and serialises money and instants', async () => {
      await boot();
      next = ok({ sellerOrders: [detail(currency)], nextCursor: '1.cursor' });

      const res = await call('get', 'seller', `${ORDERS}?limit=10&cursor=abc`, seller());

      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.body).toMatchObject({
        nextCursor: '1.cursor',
        sellerOrders: [
          {
            sellerOrderId: SELLER_ORDER,
            orderId: ORDER,
            paidAt: START.toString(),
            shipping: { amount: '500', currency },
            total: { amount: '3500', currency },
            fulfilment: 'to-ship',
            carrier: null,
            shippedAt: null,
            lines: [{ quantity: 2, lineAmount: { amount: '3000', currency } }],
          },
        ],
      });
      expect(calls).toEqual([{ name: 'list', input: { cursor: 'abc', limit: 10 } }]);
    });

    it('answers the Counter screen without the customer, an amount or a code', async () => {
      await boot();
      // More than the use case answers: whatever is added to it later must not reach the screen.
      const secret = {
        customer: { code: 'C-7', firstName: 'Amina' },
        buyerNote: 'Ring twice',
        shipTo: { line1: '1 Test Street' },
        total: { amount: 3500n, currency },
        pickup: { code: '123456' },
      };
      next = ok({
        manual: true,
        waiting: 1,
        now: START,
        ...secret,
        orders: [
          {
            sellerOrderId: SELLER_ORDER,
            reference: 'MP-7K3D-9QXA-1',
            method: 'same_day',
            acceptBy: START.add({ minutes: 20 }),
            ...secret,
            lines: [
              { productName: 'Lamb shoulder', variantLabel: '1 kg', quantity: 2, unitPrice: 1500n },
            ],
          },
        ],
      });
      const res = await call('get', 'seller', `${ORDERS}/counter`, seller());
      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.body).toEqual({
        acceptance: 'manual',
        waiting: 1,
        now: '2026-10-14T10:00:00Z',
        orders: [
          {
            sellerOrderId: SELLER_ORDER,
            reference: 'MP-7K3D-9QXA-1',
            deliveryMethod: 'same_day',
            acceptBy: '2026-10-14T10:20:00Z',
            lines: [{ productName: 'Lamb shoulder', variantLabel: '1 kg', quantity: 2 }],
          },
        ],
      });
      expect(calls).toEqual([{ name: 'counter', input: {} }]);

      next = err({ code: 'ordering.counter-screen-off' });
      const off = await call('get', 'seller', `${ORDERS}/counter`, seller());
      expect([off.status, (off.body as { code: string }).code]).toEqual([
        409,
        'ordering.counter-screen-off',
      ]);
    });

    it('accepts and rejects from the Counter screen, answering nothing of the order', async () => {
      await boot();
      const headers = seller();
      const path = `${ORDERS}/counter/${SELLER_ORDER}`;
      const accepted = await call('post', 'seller', `${path}/accept`, headers, {});
      expect([accepted.status, accepted.body]).toEqual([
        200,
        { sellerOrderId: SELLER_ORDER, answer: 'accepted' },
      ]);
      const rejected = await call('post', 'seller', `${path}/reject`, headers, {
        reason: 'closed',
      });
      expect([rejected.status, rejected.body]).toEqual([
        200,
        { sellerOrderId: SELLER_ORDER, answer: 'rejected' },
      ]);
      expect(calls).toEqual([
        { name: 'accept', input: { sellerOrderId: SELLER_ORDER } },
        { name: 'reject', input: { sellerOrderId: SELLER_ORDER, reason: 'closed' } },
      ]);
      expect((await call('post', 'seller', `${path}/accept`, headers, { x: 1 })).status).toBe(400);
      const { cookie } = headers;
      expect((await call('post', 'seller', `${path}/accept`, { cookie }, {})).status).toBe(403);
      next = err({ code: 'access.denied' });
      expect(
        (await call('post', 'seller', `${path}/reject`, headers, { reason: 'closed' })).status,
      ).toBe(403);
    });

    it('answers the waiting orders as counts and times, never an order', async () => {
      await boot();
      next = ok({
        manual: true,
        waiting: 2,
        repeating: 1,
        nearestAcceptBy: START.add({ minutes: 20 }),
        remindFrom: START.add({ minutes: 10 }),
        newestPaidAt: START,
        now: START,
      });
      const res = await call('get', 'seller', `${ORDERS}/waiting`, seller());
      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.body).toEqual({
        acceptance: 'manual',
        waiting: 2,
        repeating: 1,
        nearestAcceptBy: '2026-10-14T10:20:00Z',
        remindFrom: '2026-10-14T10:10:00Z',
        newestPaidAt: '2026-10-14T10:00:00Z',
        now: '2026-10-14T10:00:00Z',
      });
      expect(calls).toEqual([{ name: 'waiting', input: {} }]);

      next = err({ code: 'access.unavailable' });
      expect((await call('get', 'seller', `${ORDERS}/waiting`, seller())).status).toBe(503);
    });

    it('passes the page-mode query and answers the total, page and page size', async () => {
      await boot();
      next = ok({
        sellerOrders: [detail(currency)],
        nextCursor: null,
        paging: { mode: 'pages', total: 41, page: 2, pageSize: 20, hasNext: true },
      });

      const res = await call(
        'get',
        'seller',
        `${ORDERS}?page=2&pageSize=20&sort=total&direction=asc&from=2026-01-01T00:00:00Z&to=2026-02-01T00:00:00Z`,
        seller(),
      );

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ nextCursor: null, total: 41, page: 2, pageSize: 20 });
      expect(calls).toEqual([
        {
          name: 'list',
          input: {
            page: 2,
            pageSize: 20,
            sort: 'total',
            direction: 'asc',
            from: '2026-01-01T00:00:00Z',
            to: '2026-02-01T00:00:00Z',
          },
        },
      ]);
    });

    it('passes a malformed page number on as one the use case refuses, answering 400', async () => {
      await boot();
      next = err({
        code: 'validation.failed',
        fields: [{ path: 'page', code: 'range' }],
      });

      const res = await call('get', 'seller', `${ORDERS}?page=abc&pageSize=1e3`, seller());

      expect(res.status).toBe(400);
      expect(res.body).toMatchObject({
        code: 'validation.failed',
        details: { fields: [{ path: 'page', code: 'range' }] },
      });
      expect(calls).toEqual([{ name: 'list', input: { page: -1, pageSize: -1 } }]);
    });

    it('reads one order and maps not found, a bad id and a denial', async () => {
      await boot();
      const session = seller();

      const one = await call('get', 'seller', `${ORDERS}/${SELLER_ORDER}`, session);
      expect(one.status).toBe(200);
      // One order's page names the customer by code and first name only (2026-11-17), never
      // the delivery address.
      expect(one.body).toMatchObject({
        customer: { code: 'K7QM-2XTR', firstName: 'Sara' },
        buyerNote: 'Ring twice',
      });
      expect(one.body).not.toHaveProperty('shipTo');
      expect((one.body as { customer: object }).customer).toEqual({
        code: 'K7QM-2XTR',
        firstName: 'Sara',
      });
      expect(JSON.stringify(one.body)).not.toContain('Khan');
      expect(calls[0]).toEqual({ name: 'view', input: { sellerOrderId: SELLER_ORDER } });

      next = err({ code: 'ordering.seller-order-not-found' });
      const missing = await call('get', 'seller', `${ORDERS}/${SELLER_ORDER}`, session);
      expect(missing.status).toBe(404);
      expect(missing.body).toEqual({ statusCode: 404, code: 'ordering.seller-order-not-found' });
      next = err({
        code: 'validation.failed',
        fields: [{ path: 'sellerOrderId', code: 'format' }],
      });
      expect((await call('get', 'seller', `${ORDERS}/nope`, session)).status).toBe(400);
      next = err({ code: 'access.denied' });
      expect((await call('get', 'seller', ORDERS, session)).status).toBe(403);
    });

    it('answers the packing slips of a selection and refuses a body with other keys', async () => {
      await boot();
      const session = seller();
      next = ok({ documents: [], unavailable: [SELLER_ORDER] });
      const bulk = await call('post', 'seller', `${ORDERS}/documents`, session, {
        sellerOrderIds: [SELLER_ORDER],
      });
      expect(bulk.status).toBe(200);
      expect(bulk.headers['cache-control']).toBe('no-store');
      expect(bulk.body).toEqual({ documents: [], unavailable: [SELLER_ORDER] });
      expect(calls[0]).toEqual({ name: 'documents', input: { sellerOrderIds: [SELLER_ORDER] } });
      const extra = await call('post', 'seller', `${ORDERS}/documents`, session, {
        sellerOrderIds: [SELLER_ORDER],
        more: 1,
      });
      expect(extra.status).toBe(400);
      next = err({ code: 'validation.failed', fields: [{ path: 'sellerOrderIds', code: 'size' }] });
      expect(
        (await call('post', 'seller', `${ORDERS}/documents`, session, { sellerOrderIds: [] }))
          .status,
      ).toBe(400);
    });

    it('answers the invoice of one order of the shop, and maps its refusals', async () => {
      await boot();
      const session = seller();
      const route = `${ORDERS}/${SELLER_ORDER}/invoices`;
      next = ok([]);
      const none = await call('get', 'seller', route, session);
      expect(none.status).toBe(200);
      expect(none.headers['cache-control']).toBe('no-store');
      expect(none.body).toEqual({ invoices: [] });
      expect(calls[0]).toEqual({ name: 'invoices', input: { sellerOrderId: SELLER_ORDER } });
      next = err({ code: 'access.denied' });
      expect((await call('get', 'seller', route, session)).status).toBe(403);
    });

    it('answers the document of one order without the address, and maps its refusals', async () => {
      await boot();
      const session = seller();
      next = ok(sellerOrderDocument(detail(currency) as unknown as SellerOrderDetailView));

      const one = await call('get', 'seller', `${ORDERS}/${SELLER_ORDER}/document`, session);
      expect(one.status).toBe(200);
      expect(one.headers['cache-control']).toBe('no-store');
      expect(calls[0]).toEqual({ name: 'document', input: { sellerOrderId: SELLER_ORDER } });
      expect(one.body).toEqual({
        kind: 'order-confirmation',
        documentNumber: null,
        orderId: ORDER,
        sellerOrderId: SELLER_ORDER,
        paidAt: START.toString(),
        parts: [
          {
            sellerId: SELLER,
            lines: [
              {
                lineId: id<'OrderLine'>(0xc030),
                offerId: id<'Offer'>(0xc001),
                variantId: id<'Variant'>(0xc002),
                quantity: 2,
                unitPrice: { amount: '1500', currency },
                lineAmount: { amount: '3000', currency },
                discount: { amount: '0', currency },
                taxInclusive: true,
                taxRateBps: 1000,
                tax: { amount: '273', currency },
              },
            ],
            subtotal: { amount: '3000', currency },
            shipping: { amount: '500', currency },
            discount: { amount: '0', currency },
            shippingDiscount: { amount: '0', currency },
            shippingTax: { amount: '45', currency },
            tax: { amount: '273', currency },
            total: { amount: '3500', currency },
          },
        ],
        total: { amount: '3500', currency },
        // The seller is never told how the customer paid (marketing 3.1).
        payment: null,
        tax: { amount: '273', currency },
      });

      next = err({ code: 'ordering.seller-order-not-found' });
      const missing = await call('get', 'seller', `${ORDERS}/${SELLER_ORDER}/document`, session);
      expect(missing.status).toBe(404);
      next = err({ code: 'access.denied' });
      const denied = await call('get', 'seller', `${ORDERS}/${SELLER_ORDER}/document`, session);
      expect(denied.status).toBe(403);
    });

    it('marks an order ready from an empty body and answers the new state', async () => {
      await boot();
      const session = seller();
      next = ok(detail(currency, { readyAt: START }));

      const res = await call('post', 'seller', `${ORDERS}/${SELLER_ORDER}/ready`, session, {});

      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.body).toMatchObject({
        fulfilment: 'to-ship',
        deliveryMethod: 'instant',
        deliveryWindowStart: null,
        readyAt: START.toString(),
        deliveryAttention: null,
      });
      expect(calls).toEqual([{ name: 'ready', input: { sellerOrderId: SELLER_ORDER } }]);
    });

    it('serialises a scheduled order with its window as UTC instants', async () => {
      await boot();
      next = ok(
        detail(currency, {
          deliveryMethod: 'scheduled',
          deliveryWindow: { start: START.add({ hours: 24 }), end: START.add({ hours: 26 }) },
          deliveryAttention: 'no-carrier',
          deliveryDelay: {
            dueAt: START.add({ hours: 26 }),
            estimatedArrivalAt: START.add({ hours: 27 }),
            lateMinutes: 60,
            zone: 'Pacific/Chatham',
          },
        }),
      );

      const res = await call('get', 'seller', `${ORDERS}/${SELLER_ORDER}`, seller());

      expect(res.body).toMatchObject({
        deliveryMethod: 'scheduled',
        deliveryWindowStart: START.add({ hours: 24 }).toString(),
        deliveryWindowEnd: START.add({ hours: 26 }).toString(),
        deliveryAttention: 'no-carrier',
        deliveryDelay: {
          dueAt: START.add({ hours: 26 }).toString(),
          estimatedArrivalAt: START.add({ hours: 27 }).toString(),
          lateMinutes: 60,
          zone: 'Pacific/Chatham',
        },
      });
    });

    it('refuses ready without CSRF or a session, with a body field, and not as JSON', async () => {
      await boot();
      const session = seller();
      const path = `${ORDERS}/${SELLER_ORDER}/ready`;

      expect((await call('post', 'seller', path, { cookie: session.cookie }, {})).status).toBe(403);
      const extra = await call('post', 'seller', path, session, { carrier: 'Post' });
      expect(extra.status).toBe(400);
      expect(extra.body).toMatchObject({
        code: 'validation.failed',
        details: { fields: [{ path: 'carrier', code: 'unknown-field' }] },
      });
      const text = await http()
        .post(path)
        .set({ 'x-market-id': code, ...panelHeaders(code, 'seller'), ...session })
        .set('content-type', 'text/plain')
        .send('x');
      expect(text.status).toBe(415);
      expect(calls).toEqual([]);
    });

    it('confirms a pickup from a body of the code alone and answers the collected order', async () => {
      await boot();
      const session = seller();
      next = ok(
        detail(currency, {
          deliveryMethod: 'pickup',
          fulfilment: 'delivered',
          shippedAt: START,
          deliveredAt: START,
          readyAt: START,
        }),
      );

      const res = await call(
        'post',
        'seller',
        `${ORDERS}/${SELLER_ORDER}/confirm-pickup`,
        session,
        { code: '0427' },
      );

      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.body).toMatchObject({ fulfilment: 'delivered', carrier: null, pickup: null });
      // Also catches the code inside a longer string; hex digits and dashes around it mean a
      // UUID segment, which can hold the digits by chance.
      expect(JSON.stringify(res.body)).not.toMatch(/(?<![0-9a-f-])0427(?![0-9a-f-])/);
      expect(calls).toEqual([
        { name: 'confirm-pickup', input: { sellerOrderId: SELLER_ORDER, code: '0427' } },
      ]);
    });

    it('answers the tries left for a ready pickup, and never the code', async () => {
      await boot();
      next = ok(
        detail(currency, {
          deliveryMethod: 'pickup',
          readyAt: START,
          pickup: { attemptsLeft: 3, locked: false },
        }),
      );

      const res = await call('get', 'seller', `${ORDERS}/${SELLER_ORDER}`, seller());

      expect(res.body).toMatchObject({ pickup: { attemptsLeft: 3, locked: false } });
    });

    it('refuses confirm-pickup without CSRF, with an extra field, and not as JSON', async () => {
      await boot();
      const session = seller();
      const path = `${ORDERS}/${SELLER_ORDER}/confirm-pickup`;

      expect(
        (await call('post', 'seller', path, { cookie: session.cookie }, { code: '0427' })).status,
      ).toBe(403);
      const extra = await call('post', 'seller', path, session, { code: '0427', orderId: 'x' });
      expect(extra.status).toBe(400);
      expect(extra.body).toMatchObject({
        details: { fields: [{ path: 'orderId', code: 'unknown-field' }] },
      });
      const text = await http()
        .post(path)
        .set({ 'x-market-id': code, ...panelHeaders(code, 'seller'), ...session })
        .set('content-type', 'text/plain')
        .send('0427');
      expect(text.status).toBe(415);
      expect(calls).toEqual([]);
    });

    it('maps the confirm-pickup refusals: wrong code 422 with tries left, locked 423, conflict 409', async () => {
      await boot();
      const session = seller();
      const path = `${ORDERS}/${SELLER_ORDER}/confirm-pickup`;
      const post = () => call('post', 'seller', path, session, { code: '1111' });

      next = err({ code: 'ordering.pickup-code-invalid', attemptsLeft: 2 });
      const wrong = await post();
      expect(wrong.status).toBe(422);
      expect(wrong.body).toEqual({
        statusCode: 422,
        code: 'ordering.pickup-code-invalid',
        details: { attemptsLeft: 2 },
      });
      next = err({ code: 'ordering.pickup-code-locked' });
      const locked = await post();
      expect(locked.status).toBe(423);
      expect(locked.body).toEqual({ statusCode: 423, code: 'ordering.pickup-code-locked' });
      next = err({ code: 'ordering.fulfilment-conflict' });
      expect((await post()).status).toBe(409);
      next = err({ code: 'ordering.seller-order-not-found' });
      expect((await post()).status).toBe(404);
      next = err({
        code: 'validation.failed',
        fields: [{ path: 'code', code: 'format' }],
      });
      expect((await post()).status).toBe(400);
      next = err({ code: 'access.denied' });
      expect((await post()).status).toBe(403);
    });

    it('maps the ready refusals: bad id, not found (also another shop) and already shipped', async () => {
      await boot();
      const session = seller();
      const path = `${ORDERS}/${SELLER_ORDER}/ready`;

      next = err({
        code: 'validation.failed',
        fields: [{ path: 'sellerOrderId', code: 'format' }],
      });
      expect((await call('post', 'seller', path, session, {})).status).toBe(400);
      next = err({ code: 'ordering.seller-order-not-found' });
      expect((await call('post', 'seller', path, session, {})).status).toBe(404);
      next = err({ code: 'access.denied' });
      expect((await call('post', 'seller', path, session, {})).status).toBe(403);
      next = err({ code: 'ordering.fulfilment-conflict' });
      const conflict = await call('post', 'seller', path, session, {});
      expect(conflict.status).toBe(409);
      expect(conflict.body).toEqual({ statusCode: 409, code: 'ordering.fulfilment-conflict' });
    });

    it('accepts an order from an empty body, answers the new state, and maps the refusals', async () => {
      await boot();
      const session = seller();
      const path = `${ORDERS}/${SELLER_ORDER}/accept`;
      next = ok(detail(currency, { acceptedAt: START, acceptBy: START.add({ minutes: 30 }) }));

      const res = await call('post', 'seller', path, session, {});

      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.body).toMatchObject({
        acceptedAt: START.toString(),
        acceptBy: START.add({ minutes: 30 }).toString(),
        stage: 'preparing',
      });
      expect(calls).toEqual([{ name: 'accept', input: { sellerOrderId: SELLER_ORDER } }]);

      next = err({ code: 'ordering.seller-order-not-found' });
      expect((await call('post', 'seller', path, session, {})).status).toBe(404);
      next = err({ code: 'access.denied' });
      expect((await call('post', 'seller', path, session, {})).status).toBe(403);
      next = err({ code: 'ordering.seller-order-refunded' });
      const refunded = await call('post', 'seller', path, session, {});
      expect(refunded.status).toBe(409);
      expect(refunded.body).toEqual({ statusCode: 409, code: 'ordering.seller-order-refunded' });
    });

    it('refuses accept without CSRF, with a body field, and not as JSON', async () => {
      await boot();
      const session = seller();
      const path = `${ORDERS}/${SELLER_ORDER}/accept`;

      expect((await call('post', 'seller', path, { cookie: session.cookie }, {})).status).toBe(403);
      const extra = await call('post', 'seller', path, session, { reason: 'x' });
      expect(extra.status).toBe(400);
      expect(extra.body).toMatchObject({
        code: 'validation.failed',
        details: { fields: [{ path: 'reason', code: 'unknown-field' }] },
      });
      const text = await http()
        .post(path)
        .set({ 'x-market-id': code, ...panelHeaders(code, 'seller'), ...session })
        .set('content-type', 'text/plain')
        .send('x');
      expect(text.status).toBe(415);
      expect(calls).toEqual([]);
    });

    it('lists the refunds of the order, the units the shop marked unavailable included', async () => {
      await boot();
      next = ok(
        detail(currency, {
          refunds: [
            {
              refundId: id<'Refund'>(0xd001),
              requestedBy: 'seller',
              state: 'succeeded',
              reason: 'item-unavailable',
              amount: money(1500n, currency),
              shipping: null,
              lines: [{ orderLineId: id<'OrderLine'>(0xc030), quantity: 1 }],
              requestedAt: START,
              settledAt: START.add({ seconds: 2 }),
            },
          ],
        }),
      );

      const res = await call('get', 'seller', `${ORDERS}/${SELLER_ORDER}`, seller());

      expect((res.body as { refunds: unknown }).refunds).toEqual([
        {
          refundId: id<'Refund'>(0xd001),
          requestedBy: 'seller',
          state: 'succeeded',
          reason: 'item-unavailable',
          amount: { amount: '1500', currency },
          shipping: null,
          lines: [{ orderLineId: id<'OrderLine'>(0xc030), quantity: 1 }],
          requestedAt: START.toString(),
          settledAt: START.add({ seconds: 2 }).toString(),
        },
      ]);
    });

    it('marks units unavailable from a body of lines alone and answers the refund', async () => {
      await boot();
      const session = seller();
      const path = `${ORDERS}/${SELLER_ORDER}/unavailable`;
      const lines = [{ orderLineId: id<'OrderLine'>(0xc030), quantity: 1 }];
      next = ok({
        refundId: id<'Refund'>(0xd002),
        orderId: ORDER,
        sellerOrderId: SELLER_ORDER,
        state: 'succeeded',
        reason: 'item-unavailable',
        lossBearer: 'seller',
        lossReasonCode: null,
        amount: money(1500n, currency),
        tax: money(136n, currency),
        shipping: null,
        lines: [
          {
            orderLineId: id<'OrderLine'>(0xc030),
            quantity: 1,
            amount: money(1500n, currency),
            tax: money(136n, currency),
            taxRateBps: 1000,
            taxInclusive: true,
          },
        ],
        requestedAt: START,
        settledAt: START,
        creditNoteId: id<'CreditNote'>(0xd003),
      });

      const done = await call('post', 'seller', path, session, { lines, expectedRefunds: 0 });

      expect(done.status).toBe(200);
      expect(done.headers['cache-control']).toBe('no-store');
      expect(done.body).toMatchObject({
        refundId: id<'Refund'>(0xd002),
        state: 'succeeded',
        reason: 'item-unavailable',
        lossBearer: 'seller',
        amount: { amount: '1500', currency },
      });
      expect(calls).toEqual([
        { name: 'unavailable', input: { sellerOrderId: SELLER_ORDER, lines, expectedRefunds: 0 } },
      ]);

      // No CSRF, an amount or a reason of the seller's own, and not JSON: nothing is called.
      expect(
        (await call('post', 'seller', path, { cookie: session.cookie }, { lines })).status,
      ).toBe(403);
      for (const extra of [{ amount: '1500' }, { reason: 'other' }, { shippingAmount: '500' }]) {
        const refused = await call('post', 'seller', path, session, { lines, ...extra });
        expect(refused.status).toBe(400);
        expect(refused.body).toMatchObject({ code: 'validation.failed' });
      }
      const text = await http()
        .post(path)
        .set({ 'x-market-id': code, ...panelHeaders(code, 'seller'), ...session })
        .set('content-type', 'text/plain')
        .send('x');
      expect(text.status).toBe(415);
      expect(calls).toHaveLength(1);
    });

    it('maps the unavailable refusals', async () => {
      await boot();
      const session = seller();
      const path = `${ORDERS}/${SELLER_ORDER}/unavailable`;
      const lines = [{ orderLineId: id<'OrderLine'>(0xc030), quantity: 1 }];
      for (const [code, status] of [
        ['ordering.seller-order-not-found', 404],
        ['access.denied', 403],
        ['ordering.fulfilment-conflict', 409],
        ['ordering.refund-disabled', 409],
        ['ordering.refund-in-progress', 409],
        ['conflict.retry', 409],
        ['ordering.refund-rejected', 422],
        ['ordering.refund-tax-unknown', 422],
        ['ordering.refund-tax-unavailable', 503],
      ] as const) {
        next = err({ code });
        const res = await call('post', 'seller', path, session, { lines });
        expect([code, res.status]).toEqual([code, status]);
      }
      next = err({
        code: 'ordering.refund-exceeds',
        fields: [{ path: 'lines.0.quantity', code: 'exceeds' }],
      });
      const exceeds = await call('post', 'seller', path, session, { lines });
      expect(exceeds.status).toBe(422);
      expect(exceeds.body).toMatchObject({
        code: 'ordering.refund-exceeds',
        details: { fields: [{ path: 'lines.0.quantity', code: 'exceeds' }] },
      });
    });

    it('rejects an order with a reason from the list, answers the refund, and maps the refusals', async () => {
      await boot();
      const session = seller();
      const path = `${ORDERS}/${SELLER_ORDER}/reject`;
      next = ok({
        orderId: ORDER,
        sellerOrderId: SELLER_ORDER,
        cancelledAt: START,
        cancelKind: 'seller-rejected',
        rejectReason: 'closed',
        refund: {
          refundId: id<'Refund'>(0xd012),
          orderId: ORDER,
          sellerOrderId: SELLER_ORDER,
          state: 'succeeded',
          reason: 'seller-rejected',
          lossBearer: 'seller',
          lossReasonCode: null,
          amount: money(3500n, currency),
          tax: money(318n, currency),
          shipping: { amount: money(500n, currency), tax: money(45n, currency) },
          lines: [
            {
              orderLineId: id<'OrderLine'>(0xc030),
              quantity: 2,
              amount: money(3000n, currency),
              tax: money(273n, currency),
              taxRateBps: 1000,
              taxInclusive: true,
            },
          ],
          requestedAt: START,
          settledAt: START,
          creditNoteId: id<'CreditNote'>(0xd013),
        },
      });

      const done = await call('post', 'seller', path, session, { reason: 'closed' });

      expect(done.status).toBe(200);
      expect(done.headers['cache-control']).toBe('no-store');
      expect(done.body).toMatchObject({
        orderId: ORDER,
        sellerOrderId: SELLER_ORDER,
        cancelledAt: START.toString(),
        cancelKind: 'seller-rejected',
        rejectReason: 'closed',
        refund: {
          refundId: id<'Refund'>(0xd012),
          reason: 'seller-rejected',
          lossBearer: 'seller',
          amount: { amount: '3500', currency },
          shipping: { amount: { amount: '500', currency } },
        },
      });
      expect(calls).toEqual([
        { name: 'reject', input: { sellerOrderId: SELLER_ORDER, reason: 'closed' } },
      ]);

      // A repeat that moved no money answers no refund.
      next = ok({
        orderId: ORDER,
        sellerOrderId: SELLER_ORDER,
        cancelledAt: START,
        cancelKind: 'seller-rejected',
        rejectReason: 'closed',
        refund: null,
      });
      expect(
        (await call('post', 'seller', path, session, { reason: 'closed' })).body,
      ).toMatchObject({ refund: null });

      // No CSRF, a field off the closed list, and not JSON: nothing is called.
      expect(
        (await call('post', 'seller', path, { cookie: session.cookie }, { reason: 'closed' }))
          .status,
      ).toBe(403);
      const extra = await call('post', 'seller', path, session, { reason: 'closed', amount: '1' });
      expect(extra.status).toBe(400);
      expect(extra.body).toMatchObject({
        code: 'validation.failed',
        details: { fields: [{ path: 'amount', code: 'unknown-field' }] },
      });
      const text = await http()
        .post(path)
        .set({ 'x-market-id': code, ...panelHeaders(code, 'seller'), ...session })
        .set('content-type', 'text/plain')
        .send('x');
      expect(text.status).toBe(415);
      expect(calls).toHaveLength(2);

      for (const [refusal, status] of [
        ['ordering.seller-order-not-found', 404],
        ['access.denied', 403],
        ['ordering.seller-order-accepted', 409],
        ['ordering.cancel-too-late', 409],
        ['ordering.seller-order-cancelled', 409],
        ['ordering.refund-disabled', 409],
        ['ordering.refund-in-progress', 409],
        ['conflict.retry', 409],
        ['ordering.refund-rejected', 422],
        ['ordering.refund-tax-unavailable', 503],
      ] as const) {
        next = err({ code: refusal });
        const res = await call('post', 'seller', path, session, { reason: 'closed' });
        expect([refusal, res.status]).toEqual([refusal, status]);
      }
      next = err({ code: 'validation.failed', fields: [{ path: 'reason', code: 'value' }] });
      const bad = await call('post', 'seller', path, session, { reason: 'bored' });
      expect(bad.status).toBe(400);
      expect(bad.body).toMatchObject({ details: { fields: [{ path: 'reason', code: 'value' }] } });
    });

    it('marks a shipped order delivered from an empty body only', async () => {
      await boot();
      const session = seller();
      const path = `${ORDERS}/${SELLER_ORDER}/deliver`;
      next = ok(detail(currency, { fulfilment: 'delivered', deliveredAt: START }));

      const done = await call('post', 'seller', path, session, {});
      expect(done.status).toBe(200);
      expect(done.body).toMatchObject({ fulfilment: 'delivered', deliveredAt: START.toString() });
      expect(calls).toEqual([{ name: 'deliver', input: { sellerOrderId: SELLER_ORDER } }]);

      const extra = await call('post', 'seller', path, session, { carrier: 'x' });
      expect(extra.status).toBe(400);
      expect((await call('post', 'seller', path, { cookie: session.cookie }, {})).status).toBe(403);
      next = err({ code: 'ordering.fulfilment-conflict' });
      expect((await call('post', 'seller', path, session, {})).status).toBe(409);
      expect(calls).toHaveLength(2);
    });
  });

  describe('delivery area', () => {
    it('answers whether the Market delivers to a postcode, to a visitor with no session', async () => {
      await boot();
      const ask = (postcode: string) =>
        http()
          .get(`/shipping/delivery-area?postcode=${encodeURIComponent(postcode)}`)
          .set({ 'x-market-id': code });

      // AU's area is listed but not open for delivery until the owner opens it; ZZ's is open.
      const inside = await ask(code === 'AU' ? '4031' : '1000001');
      const outside = await ask(code === 'AU' ? '2000' : '3000000');
      const bad = await ask('x'.repeat(17));

      expect(inside.status).toBe(200);
      expect(inside.headers['cache-control']).toBe('no-store');
      expect(inside.body).toEqual({
        delivers: code === 'ZZ',
        region: code === 'AU' ? 'QLD' : 'ZA',
        // An area that is not open for delivery is not named.
        area: code === 'AU' ? null : 'zz-central',
      });
      expect(outside.body).toEqual({
        delivers: false,
        region: code === 'AU' ? 'NSW' : 'ZA',
        area: null,
      });
      expect(bad.status).toBe(400);
      expect(bad.body).toMatchObject({ code: 'validation.failed' });
    });
  });
});
