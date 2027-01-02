import { readFileSync } from 'node:fs';
import path from 'node:path';
import { Logger } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import {
  ADMIN_NOTE_CIPHER,
  ADMIN_ORDER_NOTE_REPOSITORY,
} from '../src/modules/ordering/application/ports/admin-order-notes';
import { money, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { FixedClock, testCallContext, testMarketContext } from '@mondapac/shared-kernel/testing';
import request from 'supertest';
import { CART_CHECKOUT_FACADE } from '../src/modules/cart';
import { CUSTOMERS_CHECKOUT_FACADE } from '../src/modules/customers';
import { SeedRoles } from '../src/modules/identity/application/use-cases/seed-roles.use-case';
import type { AccountState } from '../src/modules/identity/domain/account';
import { IdentityFacadeImplementation } from '../src/modules/identity/presentation/identity.facade';
import { openSession } from '../src/modules/identity/domain/session';
import { RandomSessionTokens } from '../src/modules/identity/infrastructure/sessions/random-session-tokens';
import { INVENTORY_ORDERING_PORT } from '../src/modules/inventory/contracts/ordering-port';
import { CHECKOUT_GATEWAY } from '../src/modules/ordering/application/ports/checkout-gateway';
import { ORDER_REPOSITORY } from '../src/modules/ordering/application/ports/order.repository';
import {
  ADMIN_SHIPMENT_LIST_READER,
  type AdminShipmentListReader,
} from '../src/modules/ordering/application/ports/admin-shipment-list.reader';
import type { ShipmentListRecord } from '../src/modules/ordering/domain/admin-shipment-list';
import {
  ADMIN_DELIVERY_COST_LIST_READER,
  type AdminDeliveryCostListReader,
} from '../src/modules/ordering/application/ports/admin-delivery-cost-list.reader';
import type { DeliveryCostRecord } from '../src/modules/ordering/domain/admin-delivery-cost-list';
import { ORDER_STAGES } from '../src/modules/ordering/domain/fulfilment-stage';
import {
  ADMIN_DOCUMENT_LIST_READER,
  type AdminDocumentListReader,
} from '../src/modules/ordering/application/ports/admin-document-list.reader';
import type { DocumentListRecord } from '../src/modules/ordering/domain/admin-document-list';
import {
  ADMIN_REFUND_LIST_READER,
  type AdminRefundListReader,
} from '../src/modules/ordering/application/ports/admin-refund-list.reader';
import type { RefundListRecord } from '../src/modules/ordering/domain/admin-refund-list';
import { XLSX_CONTENT_TYPE } from '../src/platform/list-export';
import { PICKUP_CODE_REPOSITORY } from '../src/modules/ordering/application/ports/pickup-code.repository';
import { REFUND_REPOSITORY } from '../src/modules/ordering/application/ports/refund.repository';
import { PAYMENT_WINDOW_REPOSITORY } from '../src/modules/ordering/application/ports/payment-window.repository';
import { SHIP_TO_RETENTION_REPOSITORY } from '../src/modules/ordering/application/ports/ship-to-retention.repository';
import { PICKUP_CODE_VAULT } from '../src/modules/ordering/application/ports/pickup-code-vault';
import { SHIP_TO_CIPHER } from '../src/modules/ordering/application/ports/ship-to-cipher';
import { ORDERING_STATUS } from '../src/modules/ordering/presentation/http-answers';
import { COMMISSION_PAYOUTS_FACADE } from '../src/modules/commission-payouts';
import { SHIPPING_FACADE } from '../src/modules/shipping';
import { ORDER_TAX_CATEGORIES } from '../src/modules/ordering/application/ports/order-tax-categories';
import { TAX_FACADE } from '../src/modules/tax';
import { AUDIT_WRITER } from '../src/platform/audit/audit-writer';
import { csrfTokenFor } from '../src/platform/call-context/csrf';
import { CLOCK } from '../src/platform/clock/clock.module';
import {
  MARKET_SETTING_REPOSITORY,
  type MarketSettingRecord,
  type MarketSettingRepository,
} from '../src/modules/settings/application/ports/market-setting.repository';
import { PICKUP_ADDRESSES } from '../src/modules/ordering/application/ports/pickup-addresses';
import { SELLER_ZONES } from '../src/modules/ordering/application/ports/seller-zones';
import { STORE_SCHEDULES } from '../src/modules/ordering/application/ports/store-schedules';
import type { StoreSchedule } from '../src/modules/sellers';
import { SellersFacadeImplementation } from '../src/modules/sellers/presentation/sellers.facade';
import { OUTBOX_WRITER } from '../src/platform/events/outbox-writer';
import { PLATFORM_TENANT_ID } from '../src/platform/market-context/tenant';
import { UNIT_OF_WORK } from '../src/platform/unit-of-work/unit-of-work';
import { fakeHashOf, IdentityFakes } from './support/identity-fakes';
import {
  FakeCart,
  FakeCustomers,
  FakeGateway,
  FakeOrderWallet,
  FakeInventory,
  FakeCommission,
  FakeCommissionRewards,
  FakeTax,
  FakePlatformDiscountTax,
  FakeTaxCategories,
  FakePickupAddresses,
  FakePickupVault,
  FakeShipping,
  FakeShipToCipher,
  MemoryOrders,
  MemoryPickupCodes,
  MemoryRefundLimits,
  MemoryPaymentWindows,
  MemoryShipToRetention,
  TEST_DELIVERY_ADDRESS,
  FakeAdminNoteCipher,
  FakeSellerZones,
  FakeStoreSchedules,
  MemoryAdminNotes,
  OrderingAuditWriter,
} from './support/ordering-fakes';
import {
  FakeInvoicePartiesCipher,
  MemoryAdjustmentNotes,
  MemoryInvoices,
} from './support/invoicing-fakes';
import { ADJUSTMENT_NOTE_REPOSITORY } from '../src/modules/ordering/application/ports/adjustment-notes';
import {
  INVOICE_PARTIES_CIPHER,
  INVOICE_REPOSITORY,
} from '../src/modules/ordering/application/ports/invoicing';
import { FakeUnitOfWork } from './support/pricing-fakes';
import { STORE_PROFILE_REPOSITORY } from '../src/modules/sellers/application/ports/store-profile.repository';
import { InMemoryStoreProfiles } from '../src/modules/sellers/application/testing/in-memory-store-profiles';
import { current, SharedTestApps } from './support/shared-test-app';
import {
  FakeOrderGoods,
  FakeOrderProducts,
  FakePromotions,
  RecordingOrderingOutbox,
} from './support/ordering-promotions-fakes';
import { PROMOTIONS_FACADE } from '../src/modules/promotions';
import { OWN_SAVINGS_READER } from '../src/modules/ordering/application/ports/own-savings.reader';
import { WALLET_FACADE } from '../src/modules/wallet';
import { ORDER_GOODS } from '../src/modules/ordering/application/ports/order-goods';
import { ORDER_PRODUCTS } from '../src/modules/ordering/application/ports/order-products';
import { panelHeaders, TEST_MARKETS } from './support/test-config';
import { encodeCursor } from '../src/modules/ordering/application/read-flow';
import { ConfigOrderingPolicy } from '../src/modules/ordering/infrastructure/config-ordering-policy';

/** When the fixture cart lines came into the cart: before any order of a test. */
const CART_ADDED_AT = Temporal.Instant.from('2020-01-01T00:00:00Z');

// The checkout and order routes over HTTP: the real guards, controllers, gate and use cases; the
// order store, Stripe, inventory and the cart are in memory. Proves the session and CSRF rules,
// the closed body, no-store, the status of each refusal, Retry-After, that a customer never sees
// another's order, and the admin reads behind `ordering.order.view`.

const START = Temporal.Instant.from('2026-10-14T10:00:00Z');
const LIFETIME = { idleTimeoutSeconds: 3600, absoluteLifetimeSeconds: 7200 };
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};
/** The Market's stored settings by code; one without a row has its default. Only the read. */
class StoredSettings implements Pick<MarketSettingRepository, 'find' | 'list'> {
  readonly rows = new Map<string, MarketSettingRecord>();
  find(_market: MarketContext, code: string) {
    return Promise.resolve(this.rows.get(code) ?? null);
  }
  list() {
    return Promise.resolve([...this.rows.values()]);
  }
}

const CUSTOMER = id<'Account'>(0xa101);
const OTHER_CUSTOMER = id<'Account'>(0xa102);
const VIEWER = id<'Account'>(0xa001);
const NO_KEY = id<'Account'>(0xa003);
const REFUNDER = id<'Account'>(0xa009);
const NO_KEY_ROLE = id<'Role'>(0xc0f2);
const SELLER = id<'Seller'>(0xb020);
const OFFER = id<'Offer'>(0xc001);
const VARIANT = id<'Variant'>(0xc002);
const ADDRESS = id<'CustomerAddress'>(0xad01);
const CHECKOUT_TOKEN = 'ctoken_1UnitCheckoutToken';

interface Body {
  code: string;
  orderId: string;
  orders: unknown[];
  stages: Record<string, number>;
}
const body = (res: request.Response) => res.body as Body;

const fakes = new IdentityFakes();
const tokens = new RandomSessionTokens();

it('maps every refusal code of the ordering use cases to its exact status', () => {
  expect(ORDERING_STATUS).toEqual({
    'validation.failed': 400,
    'ordering.order-not-found': 404,
    'ordering.address-not-found': 422,
    'ordering.outside-delivery-area': 422,
    'ordering.cart-empty': 422,
    'ordering.delivery-method-unavailable': 422,
    'ordering.pickup-unavailable': 422,
    'ordering.cart-not-purchasable': 422,
    'ordering.stock-insufficient': 409,
    'ordering.cart-not-ready': 409,
    'conflict.retry': 409,
    'request.throttled': 429,
    'ordering.carrier-delivery-active': 409,
    'ordering.carrier-try-open': 409,
    'ordering.check-unavailable': 503,
    'ordering.counter-screen-off': 409,
    'ordering.delivery-quote-changed': 409,
    'ordering.price-changed': 409,
    'ordering.credit-changed': 409,
    'ordering.credit-locked': 409,
    'ordering.credit-confirmation-required': 409,
    'ordering.discount-code-not-applied': 422,
    'ordering.card-not-accepted': 422,
    'ordering.carrier-unavailable': 503,
    'ordering.card-declined': 402,
    'ordering.payment-in-progress': 409,
    'ordering.already-ordered': 409,
    'ordering.seller-order-not-accepted': 409,
    'ordering.seller-order-accepted': 409,
    'ordering.seller-order-cancelled': 409,
    'ordering.seller-order-not-found': 404,
    'ordering.fulfilment-conflict': 409,
    'ordering.seller-order-refunded': 409,
    'ordering.cancel-too-late': 409,
    'ordering.cancel-nothing-left': 409,
    'ordering.customer-erased': 409,
    'ordering.pickup-code-invalid': 422,
    'ordering.pickup-code-locked': 423,
    'ordering.payment-unavailable': 503,
    'ordering.refund-disabled': 409,
    'ordering.refund-not-allowed': 409,
    'ordering.refund-in-progress': 409,
    'ordering.refund-tax-unknown': 422,
    'ordering.refund-exceeds': 422,
    'ordering.refund-rejected': 422,
    'ordering.refund-tax-unavailable': 503,
    'ordering.refund-limit-reached': 409,
    'ordering.refund-limit-unset': 409,
    'ordering.refund-limit-not-found': 404,
    'ordering.document-not-available': 409,
    'batch.too-large': 413,
    'saved-filter.not-found': 404,
    'saved-filter.name-taken': 409,
    'saved-filter.limit-reached': 409,
    'saved-filter.shared-limit-reached': 409,
    'second-factor.required': 403,
    'second-factor.enrolment-required': 403,
    'ordering.search-unavailable': 503,
    'access.unavailable': 503,
  });
});

describe.each(TEST_MARKETS)('ordering routes over HTTP in market %s', (code) => {
  // Whether the Market's refund switch (tax.refundCredit.enabled) is on in its config: on in AU
  // since 30 Nov 2026 (owner decision), off in the ZZ fixture. Off answers 409 before anything is
  // read; on, the unknown order of these tests is not found. Stripe is never called either way.
  const refundsOn =
    (
      JSON.parse(
        readFileSync(
          path.join(
            __dirname,
            '..',
            '..',
            '..',
            code === 'AU' ? 'config/markets' : 'test/fixtures/markets',
            `${code}.json`,
          ),
          'utf8',
        ),
      ) as { tax?: { refundCredit?: { enabled?: boolean } } }
    ).tax?.refundCredit?.enabled === true;
  const currency = code === 'AU' ? 'AUD' : 'JPY';
  let app: NestExpressApplication;
  const apps = new SharedTestApps();
  let logLines: Array<Record<string, unknown>>;
  let orders: MemoryOrders;
  let gateway: FakeGateway;
  let inventory: FakeInventory;
  let cart: FakeCart;
  let shipping: FakeShipping;
  let promotions: FakePromotions;
  let wallet: FakeOrderWallet;
  let pickupCodes: MemoryPickupCodes;
  let notes: MemoryAdminNotes;
  let invoices: MemoryInvoices;
  let refundNotes: MemoryAdjustmentNotes;
  let pickupVault: FakePickupVault;
  let refundLimits: MemoryRefundLimits;
  let shipToRetention: MemoryShipToRetention;
  let paymentWindows: MemoryPaymentWindows;
  /** The admin Shipments list's rows, served in memory (the SQL is in the db spec). */
  let shipmentRows: ShipmentListRecord[];
  /** The admin Delivery costs list's rows, served in memory (the SQL is in the db spec). */
  let deliveryCostRows: DeliveryCostRecord[];
  /** The admin Invoices list's rows, served in memory (the SQL is in the db spec). */
  let documentRows: DocumentListRecord[];
  /** The admin Refunds list's rows, served in memory (the SQL is in the db spec). */
  let refundRows: RefundListRecord[];
  /** Ordering's audit rows, each checked against its definition. */
  let audit: OrderingAuditWriter;
  let customers: FakeCustomers;
  /** The fakes no test looks at, new for each test like the ones above. */
  const freshPorts = () => ({
    unitOfWork: new FakeUnitOfWork(),
    outbox: new RecordingOrderingOutbox(),
    shipToCipher: new FakeShipToCipher(),
    noteCipher: new FakeAdminNoteCipher(),
    storeProfiles: new InMemoryStoreProfiles(),
    tax: new FakeTax(),
    taxCategories: new FakeTaxCategories(code === 'AU' ? 'taxable' : 'zz_standard'),
    platformDiscountTax: new FakePlatformDiscountTax(),
    commission: new FakeCommission(),
    commissionRewards: new FakeCommissionRewards(),
    orderProducts: new FakeOrderProducts(),
    marketSettings: new StoredSettings(),
    // Sellers in UTC, where START (10:00 on a Wednesday) is inside the business hours.
    sellerZones: new FakeSellerZones('UTC'),
    storeSchedules: new FakeStoreSchedules(),
    pickupAddresses: new FakePickupAddresses(),
  });
  let ports: ReturnType<typeof freshPorts>;
  const clock = new FixedClock(START);
  const http = () => request(app.getHttpServer());
  const marketOf = () => testMarketContext(code, PLATFORM_TENANT_ID);

  beforeEach(async () => {
    fakes.reset();
    orders = new MemoryOrders();
    gateway = new FakeGateway();
    inventory = new FakeInventory();
    cart = new FakeCart();
    shipping = new FakeShipping();
    promotions = new FakePromotions();
    wallet = new FakeOrderWallet();
    pickupCodes = new MemoryPickupCodes();
    notes = new MemoryAdminNotes();
    invoices = new MemoryInvoices();
    refundNotes = new MemoryAdjustmentNotes(invoices);
    pickupVault = new FakePickupVault();
    refundLimits = new MemoryRefundLimits();
    shipToRetention = new MemoryShipToRetention();
    paymentWindows = new MemoryPaymentWindows();
    shipmentRows = [];
    deliveryCostRows = [];
    documentRows = [];
    const deliveryCostReader: AdminDeliveryCostListReader = {
      page: (_market, _filter, _sort, offset, limit) =>
        Promise.resolve(deliveryCostRows.slice(offset, offset + limit)),
      count: () => Promise.resolve(deliveryCostRows.length),
      countByTab: () =>
        Promise.resolve({
          all: deliveryCostRows.length,
          costOverCap: 1,
          inProgress: deliveryCostRows.length,
          delivered: 0,
          cancelled: 0,
        }),
    };
    const documentReader: AdminDocumentListReader = {
      page: (_market, _filter, _sort, offset, limit) =>
        Promise.resolve(documentRows.slice(offset, offset + limit)),
      count: () => Promise.resolve(documentRows.length),
      countByKind: () =>
        Promise.resolve({ orderConfirmations: documentRows.length, creditNotes: 0 }),
    };
    const shipmentReader: AdminShipmentListReader = {
      page: (_market, _filter, _sort, offset, limit) =>
        Promise.resolve(shipmentRows.slice(offset, offset + limit)),
      count: () => Promise.resolve(shipmentRows.length),
      countByStage: () =>
        Promise.resolve({
          awaitingAcceptance: 0,
          toPrepare: shipmentRows.length,
          ready: 0,
          shipped: 0,
          delivered: 0,
          cancelled: 0,
          refunded: 0,
          pickupWaiting: 0,
          attention: 0,
          costOverCap: 0,
          courier: { waiting: 0, problems: 0, booked: 0, 'on-the-way': 0, delivered: 0, all: 0 },
          pickup: { waiting: 0, collected: 0, uncollected: 0, all: 0 },
        }),
    };
    refundRows = [];
    const refundReader: AdminRefundListReader = {
      page: (_market, _filter, _sort, offset, limit) =>
        Promise.resolve(refundRows.slice(offset, offset + limit)),
      count: () => Promise.resolve(refundRows.length),
      countByState: () => Promise.resolve({ pending: 0, succeeded: refundRows.length, failed: 0 }),
    };
    audit = new OrderingAuditWriter();
    customers = new FakeCustomers();
    ports = freshPorts();
    customers.addresses.set(ADDRESS, { accountId: CUSTOMER, address: TEST_DELIVERY_ADDRESS });
    // The seller delivers for a flat 5.00.
    shipping.quotedTotals.set(SELLER, money(500n, currency));
    cart.lines = [
      {
        offerId: OFFER,
        variantId: VARIANT,
        quantity: 2,
        state: 'buyable',
        sellerId: SELLER,
        unitPrice: money(1500n, currency),
        taxInclusive: true,
        addedAt: CART_ADDED_AT,
      },
    ];
    ({ app, logLines } = await apps.get('stubbed', {
      panelOrigins: true,
      override: (builder) =>
        fakes
          .override(builder)
          .overrideProvider(CLOCK)
          .useValue(clock)
          .overrideProvider(UNIT_OF_WORK)
          .useValue(current(() => ports.unitOfWork))
          .overrideProvider(AUDIT_WRITER)
          .useValue(current(() => audit))
          .overrideProvider(OUTBOX_WRITER)
          .useValue(current(() => ports.outbox))
          .overrideProvider(ORDER_REPOSITORY)
          .useValue(current(() => orders))
          .overrideProvider(ADMIN_SHIPMENT_LIST_READER)
          .useValue(shipmentReader)
          .overrideProvider(ADMIN_DELIVERY_COST_LIST_READER)
          .useValue(deliveryCostReader)
          .overrideProvider(ADMIN_DOCUMENT_LIST_READER)
          .useValue(documentReader)
          .overrideProvider(ADMIN_REFUND_LIST_READER)
          .useValue(refundReader)
          .overrideProvider(CHECKOUT_GATEWAY)
          .useValue(current(() => gateway))
          .overrideProvider(INVENTORY_ORDERING_PORT)
          .useValue(current(() => inventory))
          .overrideProvider(CART_CHECKOUT_FACADE)
          .useValue(current(() => cart))
          .overrideProvider(CUSTOMERS_CHECKOUT_FACADE)
          .useValue(current(() => customers))
          .overrideProvider(SHIP_TO_CIPHER)
          .useValue(current(() => ports.shipToCipher))
          .overrideProvider(INVOICE_REPOSITORY)
          .useValue(current(() => invoices))
          .overrideProvider(ADJUSTMENT_NOTE_REPOSITORY)
          .useValue(current(() => refundNotes))
          .overrideProvider(INVOICE_PARTIES_CIPHER)
          .useValue(new FakeInvoicePartiesCipher())
          .overrideProvider(ADMIN_ORDER_NOTE_REPOSITORY)
          .useValue(current(() => notes))
          .overrideProvider(ADMIN_NOTE_CIPHER)
          .useValue(current(() => ports.noteCipher))
          .overrideProvider(STORE_PROFILE_REPOSITORY)
          .useValue(current(() => ports.storeProfiles))
          .overrideProvider(PICKUP_CODE_REPOSITORY)
          .useValue(current(() => pickupCodes))
          .overrideProvider(PICKUP_CODE_VAULT)
          .useValue(current(() => pickupVault))
          .overrideProvider(REFUND_REPOSITORY)
          .useValue(current(() => refundLimits.repository))
          .overrideProvider(SHIP_TO_RETENTION_REPOSITORY)
          .useValue(current(() => shipToRetention))
          .overrideProvider(PAYMENT_WINDOW_REPOSITORY)
          .useValue(current(() => paymentWindows))
          .overrideProvider(SHIPPING_FACADE)
          .useValue(current(() => shipping))
          .overrideProvider(TAX_FACADE)
          .useValue(current(() => ports.tax))
          .overrideProvider(ORDER_TAX_CATEGORIES)
          .useValue(current(() => ports.taxCategories))
          .overrideProvider(COMMISSION_PAYOUTS_FACADE)
          .useValue(current(() => ports.commission))
          .overrideProvider(PROMOTIONS_FACADE)
          .useValue(current(() => promotions))
          .overrideProvider(WALLET_FACADE)
          .useValue(current(() => wallet))
          .overrideProvider(OWN_SAVINGS_READER)
          .useValue({
            savingsOf: () => Promise.resolve({ goodsMinor: 4200n, deliveryMinor: 1500n }),
          })
          .overrideProvider(ORDER_GOODS)
          .useValue(new FakeOrderGoods())
          .overrideProvider(ORDER_PRODUCTS)
          .useValue(current(() => ports.orderProducts))
          // No stored Order acceptance settings: the defaults (checkout reads them).
          .overrideProvider(MARKET_SETTING_REPOSITORY)
          .useValue(current(() => ports.marketSettings))
          .overrideProvider(SELLER_ZONES)
          .useValue(current(() => ports.sellerZones))
          .overrideProvider(STORE_SCHEDULES)
          .useValue(current(() => ports.storeSchedules))
          .overrideProvider(PICKUP_ADDRESSES)
          .useValue(current(() => ports.pickupAddresses)),
    }));
  });
  afterAll(() => apps.close());

  const seedAccount = (accountId: Id<'Account'>, population: 'customer' | 'admin', label: string) =>
    fakes.seedAccount({
      id: accountId,
      marketId: code as AccountState['marketId'],
      population,
      email: { typed: `${label}@Example.com`, normalized: `${label}@example.com` },
      displayName: population === 'admin' ? `Name ${label}` : null,
      status: 'active',
      emailVerifiedAt: START,
      existingAccountNoticeAt: null,
      signedUpAt: START,
      createdAt: START,
      version: 1,
      credential: { passwordHash: fakeHashOf('x'), changedAt: START },
    });

  function session(accountId: Id<'Account'>, population: 'customer' | 'admin', n: number) {
    const issued = tokens.issue();
    void fakes.sessionRepository.add(
      marketOf(),
      openSession({
        id: id<'Session'>(0xf100 + n),
        marketId: code as AccountState['marketId'],
        accountId,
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

  const customer = (accountId: Id<'Account'> = CUSTOMER, n = 1) => {
    seedAccount(accountId, 'customer', `c${n}`);
    return session(accountId, 'customer', n);
  };
  /** Checkout as the buyer's page sends it: the card payment, with a test ConfirmationToken. */
  /** The tax adviser's example: goods of 33.00, of which the platform paid 8.00. */
  async function issueInvoiceOf(orderId: string): Promise<void> {
    const [seller] = orders.rows.get(orderId)!.sellerOrders;
    const line = {
      orderLineId: id<'OrderLine'>(0x9001),
      position: 1,
      productName: 'Olive oil',
      variantLabel: null,
      quantity: 1,
      unit: 3300n,
      amount: 3300n,
      discount: 0n,
      taxInclusive: true,
      taxRateBps: 1000,
      tax: 300n,
      gross: 3300n,
      platformPaid: 800n,
    };
    const invoiceId = id<'Invoice'>(0x9000);
    invoices.rows.push({
      id: invoiceId,
      orderId: orderId as Id<'Order'>,
      sellerOrderId: seller!.id,
      sellerId: seller!.sellerId,
      kind: 'tax-document',
      sequenceNumber: 1n,
      documentNumber: 'INV-000001',
      issuedAt: START,
      issuedOn: Temporal.PlainDate.from('2026-12-28'),
      zone: 'Australia/Brisbane',
      currency,
      orderTotal: 100_000n,
      buyerNamedFrom: 100_000n,
      partiesSealed: await new FakeInvoicePartiesCipher().seal(marketOf(), invoiceId, {
        seller: {
          legalName: 'Al Noor Pty Ltd',
          storeName: 'Al Noor',
          taxNumber: { scheme: 'abn', number: '51 824 753 556' },
        },
        buyerName: 'Maryam Rahimi',
      }),
      lines: [line],
      gross: 3300n,
      tax: 300n,
      platformPaid: 800n,
    });
    refundNotes.rows.push({
      id: id<'AdjustmentNote'>(0x9100),
      invoiceId,
      refundId: id<'Refund'>(0x9200),
      sellerOrderId: seller!.id,
      sellerId: seller!.sellerId,
      sequenceNumber: 1n,
      documentNumber: 'ADJ-000001',
      issuedAt: START,
      issuedOn: Temporal.PlainDate.from('2026-12-29'),
      zone: 'Australia/Brisbane',
      lines: [
        { orderLineId: line.orderLineId, quantity: 1, gross: 3300n, tax: 300n, platformPaid: 800n },
      ],
      gross: 3300n,
      tax: 300n,
      platformPaid: 800n,
      delivery: 990n,
    });
  }
  const checkout = (headers: Record<string, string>, body: unknown = { addressId: ADDRESS }) =>
    http()
      .post('/orders/pay')
      .set({ 'x-market-id': code, ...headers })
      .send({ confirmationToken: CHECKOUT_TOKEN, ...(body as object) });

  describe('pickup', () => {
    const PICKUP = { deliveryMethods: { [SELLER]: { method: 'pickup' } } };

    it('refuses a pickup from a seller without an approved pickup address with a coded 422', async () => {
      shipping.pickupApproved = new Set();

      const res = await checkout(customer(), { addressId: ADDRESS, ...PICKUP });

      expect(res.status).toBe(422);
      expect(res.body).toEqual({
        statusCode: 422,
        code: 'ordering.pickup-unavailable',
        details: { methodSellerIds: [SELLER] },
      });
      expect(orders.rows.size).toBe(0);
    });

    it('takes a pickup from a seller with an approved address, free of delivery fees', async () => {
      shipping.pickupApproved = new Set([SELLER]);

      const res = await checkout(customer(), { addressId: ADDRESS, ...PICKUP });

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ total: { amount: '3000', currency } });
      expect([...orders.rows.values()][0]!.sellerOrders[0]).toMatchObject({
        deliveryMethod: 'pickup',
        shipping: 0n,
      });
    });

    /** A paid pickup order the seller has marked ready, with a live code. */
    const readyPickup = async () => {
      shipping.pickupApproved = new Set([SELLER]);
      const headers = customer();
      const started = await checkout(headers, { addressId: ADDRESS, ...PICKUP });
      const order = orders.rows.get(body(started).orderId)!;
      const sellerOrder = order.sellerOrders[0]!;
      orders.rows.set(order.id, {
        ...order,
        status: 'confirmed',
        paymentState: 'captured',
        confirmedAt: START,
        sellerOrders: [{ ...sellerOrder, readyAt: START }],
      });
      const issued = await pickupVault.issue(marketOf(), CUSTOMER, sellerOrder.id);
      if (!issued.ok) throw new Error('no code');
      await pickupCodes.insert(marketOf(), {
        sellerOrderId: sellerOrder.id,
        hash: issued.value.hash,
        sealed: issued.value.sealed,
        failedAttempts: 1,
        lockedAt: null,
        issuedAt: START,
      });
      return { headers, orderId: order.id, pickupCode: issued.value.code };
    };

    it("shows the code and until when to collect on the buyer's own order only", async () => {
      const refundsOn = jest.spyOn(ConfigOrderingPolicy.prototype, 'refundsEnabled');
      refundsOn.mockReturnValue(true);
      const { headers, orderId, pickupCode } = await readyPickup();

      const own = await http()
        .get(`/orders/${orderId}`)
        .set({ 'x-market-id': code, ...headers });

      expect(own.status).toBe(200);
      expect(own.body).toMatchObject({
        pickupCodes: [{ sellerId: SELLER, code: pickupCode, attemptsLeft: 4, locked: false }],
        pickupDeadlines: [{ sellerId: SELLER, collectBy: START.add({ hours: 24 }).toString() }],
      });
      const foreign = await http()
        .get(`/orders/${orderId}`)
        .set({ 'x-market-id': code, ...customer(OTHER_CUSTOMER, 2) });
      expect(foreign.status).toBe(404);
      expect(JSON.stringify(foreign.body)).not.toContain(pickupCode);
      refundsOn.mockRestore();
    });

    it("answers the pickup address to the order's own buyer only, never stored or logged", async () => {
      const { headers, orderId } = await readyPickup();
      ports.pickupAddresses.lines.set(SELLER, ['12 Sample Street', 'Sunnybank QLD 4109']);
      const logged = (['log', 'warn', 'error'] as const).map((level) =>
        jest.spyOn(Logger.prototype, level).mockImplementation(() => undefined),
      );
      const read = (path: string, sent: Record<string, string> = {}) =>
        http()
          .get(path)
          .set({ 'x-market-id': code, ...sent });
      const path = `/orders/${orderId}/pickup-addresses`;

      const own = await read(path, headers);

      expect(own.status).toBe(200);
      expect(own.headers['cache-control']).toBe('no-store');
      expect(own.body).toEqual({
        pickupAddresses: [{ sellerId: SELLER, lines: ['12 Sample Street', 'Sunnybank QLD 4109'] }],
      });
      expect(JSON.stringify(logged.map((spy) => spy.mock.calls))).not.toContain('Sample Street');
      logged.forEach((spy) => spy.mockRestore());
      // The order itself never carries it: other pages read that answer.
      const order = await read(`/orders/${orderId}`, headers);
      expect(JSON.stringify(order.body)).not.toContain('Sample Street');

      expect((await read(path)).status).toBe(401);
      const stranger = customer(OTHER_CUSTOMER, 2);
      const foreign = await read(path, stranger);
      const unknown = await read(`/orders/${id<'Order'>(0xdead)}/pickup-addresses`, stranger);
      expect(foreign.status).toBe(404);
      expect(unknown.status).toBe(404);
      const withoutTrace = (sent: unknown) => ({
        ...(sent as Record<string, unknown>),
        correlationId: undefined,
      });
      expect(withoutTrace(foreign.body)).toEqual(withoutTrace(unknown.body));
      expect(ports.pickupAddresses.asked).toHaveLength(1);
    });

    it('gives the buyer a new code, and needs a session, CSRF and an empty body', async () => {
      const { headers, orderId, pickupCode } = await readyPickup();
      const path = `/orders/${orderId}/pickup/${SELLER}/regenerate`;

      const at = () => http().post(path).set({ 'x-market-id': code });
      expect((await at().send({})).status).toBe(401);
      expect((await at().set({ cookie: headers.cookie }).send({})).status).toBe(403);
      expect((await at().set(headers).send({ code: '1' })).status).toBe(400);
      const res = await at().set(headers).send({});

      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.body).toMatchObject({ sellerId: SELLER, attemptsLeft: 5, locked: false });
      expect(String((res.body as { code: unknown }).code)).toMatch(/^[0-9]{4}$/);
      expect(pickupCode).toMatch(/^[0-9]{4}$/);
      const stranger = await at().set(customer(OTHER_CUSTOMER, 2)).send({});
      expect(stranger.status).toBe(404);
    });

    it('answers what the buyer saved this year, no-store, and nothing without the credit part', async () => {
      const savings = (headers: Record<string, string>) =>
        http()
          .get('/orders/savings')
          .set({ 'x-market-id': code, ...headers });
      expect((await savings({})).status).toBe(401);
      const { cookie } = customer();
      wallet.promoSpent = { amount: 720n, currency };
      const res = await savings({ cookie });
      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.body).toEqual({
        year: START.toZonedDateTimeISO('UTC').year,
        currency,
        discountMinor: '4200',
        deliveryMinor: '1500',
        creditMinor: '720',
        totalMinor: '6420',
      });
      wallet.promoSpent = null;
      expect((await savings({ cookie })).body).toMatchObject({
        creditMinor: '0',
        totalMinor: '5700',
      });
      wallet.refuses = { code: 'wallet.unavailable' };
      const failed = await savings({ cookie });
      expect(failed.status).toBe(503);
      expect(body(failed).code).toBe('ordering.check-unavailable');
    });

    it("cancels one shop's part only for its own buyer, with a session, CSRF and an empty body", async () => {
      const { headers, orderId } = await readyPickup();
      const sellerOrderId = orders.rows.get(orderId)!.sellerOrders[0]!.id;
      const path = `/orders/${orderId}/seller-orders/${sellerOrderId}/cancel`;
      const refundsOn = jest.spyOn(ConfigOrderingPolicy.prototype, 'refundsEnabled');
      refundsOn.mockReturnValue(false);
      expect(
        (
          await http()
            .post(path)
            .set({ 'x-market-id': code, ...headers })
            .send({})
        ).body,
      ).toEqual({ statusCode: 409, code: 'ordering.refund-disabled' });
      refundsOn.mockReturnValue(true);

      const at = () => http().post(path).set({ 'x-market-id': code });
      expect((await at().send({})).status).toBe(401);
      expect((await at().set({ cookie: headers.cookie }).send({})).status).toBe(403);
      const extra = await at().set(headers).send({ reason: 'changed-mind' });
      expect(extra.status).toBe(400);
      expect(extra.body).toMatchObject({
        code: 'validation.failed',
        details: { fields: [{ path: 'reason', code: 'unknown-field' }] },
      });
      // Another buyer's order is not found.
      const stranger = await at().set(customer(OTHER_CUSTOMER, 2)).send({});
      expect(stranger.status).toBe(404);
      expect(stranger.body).toMatchObject({ code: 'ordering.order-not-found' });
      expect(stranger.headers['cache-control']).toBe('no-store');
      // The rest (ready, accepted, races, the refund) runs on PostgreSQL in ordering-refunds.
      expect(orders.rows.get(orderId)!.sellerOrders[0]!.cancelledAt).toBeNull();
      refundsOn.mockRestore();
    });
  });

  describe('delivery quotes', () => {
    const quotes = (headers: Record<string, string>, body: unknown = { addressId: ADDRESS }) =>
      http()
        .post('/orders/delivery-quotes')
        .set({ 'x-market-id': code, ...headers })
        .send(body as object);

    it('answers the methods and server-side prices of the basket for a saved address, no-store', async () => {
      const res = await quotes(customer());

      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toBe('no-store');
      const seller = (
        res.body as { sellers: { sellerId: string; methods: { method: string }[] }[] }
      ).sellers[0]!;
      expect(seller.sellerId).toBe(SELLER);
      expect(seller.methods.map((m) => m.method)).toEqual([
        'pickup',
        'instant',
        'same_day',
        'scheduled',
      ]);
      const instant = (
        res.body as { sellers: { methods: { method: string; price: unknown }[] }[] }
      ).sellers[0]!.methods.find((m) => m.method === 'instant');
      expect(instant?.price).toMatchObject({
        state: 'quoted',
        total: { amount: '500', currency },
        tax: { amount: '45', currency },
      });
      // The stops reach shipping from the saved address, never from the request.
      expect(shipping.quoteRequests).toHaveLength(1);
    });

    describe("with the Market's store hours setting (ADR-0064)", () => {
      const SWITCH = 'order-acceptance-store-hours';
      /** Open every day from 09:00 to 17:00 UTC; START is 10:00. */
      const store = (over: Partial<StoreSchedule> = {}): StoreSchedule => ({
        zone: 'UTC',
        weekOf: 'store',
        week: [1, 2, 3, 4, 5, 6, 7].map((startDay) => ({
          startDay,
          startMinute: 540,
          lengthMinutes: 480,
        })),
        specialDays: [],
        closedDays: null,
        shortStatus: null,
        version: 1,
        ...over,
      });
      const turnOn = () =>
        ports.marketSettings.rows.set(SWITCH, {
          code: SWITCH,
          value: 'on',
          version: 1,
          updatedAt: START,
          updatedBy: VIEWER,
        });
      const answerOf = async () => {
        shipping.pickupApproved = new Set([SELLER]);
        const res = await quotes(customer());
        expect(res.status).toBe(200);
        const seller = (
          res.body as {
            sellers: {
              methods: { method: string }[];
              scheduledOpenTimes: { start: string; end: string }[] | null;
              collectFrom: string | null;
            }[];
          }
        ).sellers[0]!;
        return { ...seller, methods: seller.methods.map((m) => m.method) };
      };

      it('answers the open times and the pickup time of an open store', async () => {
        turnOn();
        ports.storeSchedules.schedules.set(SELLER, store());
        const seller = await answerOf();
        expect(seller.methods).toEqual(['pickup', 'instant', 'same_day', 'scheduled']);
        const day = clock.now().toString().slice(0, 10);
        expect(seller.scheduledOpenTimes![0]).toEqual({
          start: clock.now().toString(),
          end: `${day}T17:00:00Z`,
        });
        expect(typeof seller.collectFrom).toBe('string');
      });

      it('leaves out pickup and the fast methods of a store closed for weeks', async () => {
        turnOn();
        const today = clock.now().toZonedDateTimeISO('UTC').toPlainDate();
        ports.storeSchedules.schedules.set(
          SELLER,
          store({
            closedDays: {
              firstDate: today,
              lastDate: today.add({ days: 20 }),
              startsAt: clock.now(),
              message: null,
            },
          }),
        );
        expect(await answerOf()).toMatchObject({
          methods: ['scheduled'],
          scheduledOpenTimes: [],
          collectFrom: null,
        });
      });

      it('answers no limit and reads no schedule while the setting is off, its default', async () => {
        const seller = await answerOf();
        expect(seller).toMatchObject({ scheduledOpenTimes: null, collectFrom: null });
        expect(ports.storeSchedules.calls).toEqual([]);
      });
    });

    it('needs a session and the CSRF token, and takes the address id only', async () => {
      const { cookie } = customer();

      expect((await quotes({})).status).toBe(401);
      expect((await quotes({ cookie })).status).toBe(403);
      const extra = await quotes(customer(), { addressId: ADDRESS, price: 1 });
      expect(extra.status).toBe(400);
      expect(extra.body).toMatchObject({
        code: 'validation.failed',
        details: { fields: [{ path: 'price', code: 'unknown-field' }] },
      });
      expect(shipping.quoteRequests).toEqual([]);
    });
  });

  describe('checkout', () => {
    it('takes the discounts promotions gives, and a discount code (promotions package T2)', async () => {
      promotions.lineDiscount = () => ({ sellerShare: 100n, platformShare: 0n });
      promotions.codes.add('SPRING10');

      const res = await checkout(customer(), { addressId: ADDRESS, code: '  SPRING10 ' });

      expect(res.status).toBe(200);
      const [order] = [...orders.rows.values()];
      const discount = order!.lines.reduce((sum, l) => sum + l.discountAmount, 0n);
      expect(discount).toBe(100n * BigInt(order!.lines.length));
      expect(res.body).toMatchObject({ total: { amount: String(3500n - discount), currency } });
      expect(promotions.quotes[0]!.request).toMatchObject({ code: 'SPRING10', testMode: false });
      expect(promotions.redeems).toHaveLength(1);
    });

    it('refuses a code that does not apply with a coded 422, and a bad code with 400', async () => {
      const notApplied = await checkout(customer(), { addressId: ADDRESS, code: 'NOPE' });
      expect(notApplied.status).toBe(422);
      expect(body(notApplied).code).toBe('ordering.discount-code-not-applied');
      expect(inventory.calls).not.toContain('reserve');

      const bad = await checkout(customer(), { addressId: ADDRESS, code: 'x'.repeat(65) });
      expect(bad.status).toBe(400);
      expect(bad.body).toMatchObject({
        code: 'validation.failed',
        details: { fields: [{ path: 'code' }] },
      });
      expect(orders.rows.size).toBe(0);
    });

    it('needs a session and the CSRF token', async () => {
      const { cookie } = customer();

      expect((await checkout({})).status).toBe(401);
      expect((await checkout({ cookie })).status).toBe(403);
      expect(orders.rows.size).toBe(0);
    });

    it('takes JSON with the checkout fields only', async () => {
      const headers = customer();

      const form = await http()
        .post('/orders/pay')
        .set({ 'x-market-id': code, ...headers, 'content-type': 'text/plain' })
        .send('x');
      const extra = await checkout(headers, { accountId: 'x' });

      expect(form.status).toBe(415);
      expect(extra.status).toBe(400);
      expect(extra.body).toMatchObject({
        code: 'validation.failed',
        details: { fields: [{ path: 'accountId', code: 'unknown-field' }] },
      });
      expect(inventory.calls).toEqual([]);
    });

    it("refuses a missing address and one that is not the customer's own", async () => {
      const headers = customer();

      const missing = await checkout(headers, {});
      const foreign = await checkout(headers, { addressId: id<'CustomerAddress'>(0xad02) });

      expect(missing.status).toBe(400);
      expect(missing.body).toMatchObject({
        code: 'validation.failed',
        details: { fields: [{ path: 'addressId', code: 'required' }] },
      });
      expect(foreign.status).toBe(422);
      expect(foreign.body).toEqual({ statusCode: 422, code: 'ordering.address-not-found' });
      expect(inventory.calls).toEqual([]);
      expect(orders.rows.size).toBe(0);
    });

    it('refuses an address the Market does not deliver to, before anything is reserved', async () => {
      const headers = customer();
      shipping.outside.add(TEST_DELIVERY_ADDRESS.postcode);

      const outside = await checkout(headers);

      expect(outside.status).toBe(422);
      expect(outside.body).toEqual({ statusCode: 422, code: 'ordering.outside-delivery-area' });
      expect(inventory.calls).toEqual([]);
      expect(orders.rows.size).toBe(0);
    });

    it("stores the buyer's delivery method per seller, and answers it with the order", async () => {
      const headers = customer();
      const whole = Math.floor(Date.now() / 1000) * 1000;
      const start = new Date(whole + 36 * 3_600_000).toISOString();
      const end = new Date(whole + 38 * 3_600_000).toISOString();

      const started = await checkout(headers, {
        addressId: ADDRESS,
        deliveryMethods: { [SELLER]: { method: 'scheduled', windowStart: start, windowEnd: end } },
      });
      expect(started.status).toBe(200);
      const stored = orders.rows.get(body(started).orderId)!;
      expect(stored.sellerOrders[0]).toMatchObject({ deliveryMethod: 'scheduled' });
      expect(stored.sellerOrders[0]!.deliveryWindow?.start.toString()).toBe(
        new Date(start).toISOString().replace(/\.000Z$/, 'Z'),
      );
      const one = await http()
        .get(`/orders/${body(started).orderId}`)
        .set({ 'x-market-id': code, cookie: headers.cookie });
      expect(one.body).toMatchObject({
        sellerOrders: [{ deliveryMethod: 'scheduled', readyAt: null, deliveryAttention: null }],
      });

      const bad = await checkout(headers, {
        addressId: ADDRESS,
        deliveryMethods: { [SELLER]: { method: 'drone' } },
      });
      expect(bad.status).toBe(400);
      expect(bad.body).toMatchObject({
        code: 'validation.failed',
        details: { fields: [{ path: `deliveryMethods.${SELLER}.method`, code: 'value' }] },
      });
    });

    it("keeps the customer's note to each seller with the order, and refuses a bad note", async () => {
      const headers = customer();
      const gone = id<'Seller'>(0xb0ff);

      const started = await checkout(headers, {
        addressId: ADDRESS,
        sellerNotes: { [SELLER]: '  Ring twice\r\nThanks 👩\u200d🍳  ', [gone]: 'Not in the cart' },
      });
      const one = await http()
        .get(`/orders/${body(started).orderId}`)
        .set({ 'x-market-id': code, cookie: headers.cookie });
      const long = await checkout(headers, {
        addressId: ADDRESS,
        sellerNotes: { [SELLER]: 'x'.repeat(201) },
      });
      const control = await checkout(headers, {
        addressId: ADDRESS,
        sellerNotes: { [SELLER]: 'bell\u0007' },
      });
      const hidden = await Promise.all(
        ['\u202edesrever', 'zero\u200bwidth', 'line\u2028sep'].map((note) =>
          checkout(headers, { addressId: ADDRESS, sellerNotes: { [SELLER]: note } }),
        ),
      );
      const notAnId = await checkout(headers, { addressId: ADDRESS, sellerNotes: { x: 'y' } });

      expect(started.status).toBe(200);
      // Trimmed, and the note to a seller that is not in the cart any more is dropped.
      expect(one.body).toMatchObject({
        sellerNotes: { [SELLER]: 'Ring twice\nThanks 👩\u200d🍳' },
      });
      expect(Object.keys((one.body as { sellerNotes: object }).sellerNotes)).toEqual([SELLER]);
      expect(long.status).toBe(400);
      expect(long.body).toMatchObject({
        details: { fields: [{ path: `sellerNotes.${SELLER}`, code: 'length' }] },
      });
      expect(control.body).toMatchObject({
        details: { fields: [{ path: `sellerNotes.${SELLER}`, code: 'format' }] },
      });
      // A bidi override, a zero-width space and a line separator would hide what the note says.
      for (const res of hidden) {
        expect(res.body).toMatchObject({
          details: { fields: [{ path: `sellerNotes.${SELLER}`, code: 'format' }] },
        });
      }
      expect(notAnId.body).toMatchObject({
        details: { fields: [{ path: 'sellerNotes', code: 'format' }] },
      });
      expect(orders.rows.size).toBe(1);
    });

    it('answers the refusals with their status and details', async () => {
      const headers = customer();

      cart.lines = [];
      const empty = await checkout(headers);
      cart.lines = [{ ...cart.lines[0]!, state: 'unavailable' } as never];
      cart.lines = [
        {
          offerId: OFFER,
          variantId: VARIANT,
          quantity: 1,
          state: 'unavailable',
          sellerId: SELLER,
          unitPrice: null,
          taxInclusive: null,
          addedAt: CART_ADDED_AT,
        },
      ];
      const unbuyable = await checkout(headers);
      cart.down = true;
      const down = await checkout(headers);
      cart.down = false;
      cart.lines = [
        {
          offerId: OFFER,
          variantId: VARIANT,
          quantity: 1,
          state: 'buyable',
          sellerId: SELLER,
          unitPrice: money(100n, currency),
          taxInclusive: true,
          addedAt: CART_ADDED_AT,
        },
      ];
      inventory.reserveFails = {
        code: 'inventory.insufficient',
        details: { lines: [{ offerId: OFFER, variantId: VARIANT, reason: 'not-enough' }] },
      };
      const stock = await checkout(headers);
      inventory.reserveFails = { code: 'request.throttled', retryAfterSeconds: 90 };
      const throttled = await checkout(headers);
      inventory.reserveFails = null;
      gateway.cardFails = { code: 'payment.provider-unavailable' };
      const payment = await checkout(headers);

      gateway.cardFails = null;
      shipping.quotedTotals.clear();
      const noFee = await checkout(headers);

      expect(
        [empty, unbuyable, down, stock, throttled, payment, noFee].map((r) => r.status),
      ).toEqual([422, 422, 503, 409, 429, 503, 422]);
      // No courier can carry the order: a coded 422 naming the sellers whose method is unavailable.
      expect(noFee.body).toMatchObject({
        statusCode: 422,
        code: 'ordering.delivery-method-unavailable',
      });
      expect(body(empty).code).toBe('ordering.cart-empty');
      // A cart that is not ready (a seller below its minimum order) is a 409 with the sellers.
      cart.notReady = {
        code: 'cart.not-ready',
        details: {
          sellers: [
            { sellerId: SELLER, reason: 'below-minimum', minimum: money(4000n, currency) },
            { sellerId: id<'Seller'>(0xb021), reason: 'check-unavailable', minimum: null },
          ],
        },
      };
      const notReady = await checkout(headers);
      cart.notReady = null;
      expect(notReady.status).toBe(409);
      expect(notReady.body).toEqual({
        statusCode: 409,
        code: 'ordering.cart-not-ready',
        details: {
          sellers: [
            { sellerId: SELLER, reason: 'below-minimum', minimum: { amount: '4000', currency } },
            { sellerId: id<'Seller'>(0xb021), reason: 'check-unavailable', minimum: null },
          ],
        },
      });
      expect(unbuyable.body).toMatchObject({
        code: 'ordering.cart-not-purchasable',
        details: { lineIndexes: [0] },
      });
      expect(stock.body).toMatchObject({
        code: 'ordering.stock-insufficient',
        details: { lines: [{ reason: 'not-enough' }] },
      });
      expect(throttled.headers['retry-after']).toBe('90');
      expect(body(payment).code).toBe('ordering.payment-unavailable');
      expect(JSON.stringify([stock.body, payment.body])).not.toMatch(/sk_|pi_|ctoken_|stripe/i);
    });
  });

  describe('checkout summary (BUG-054)', () => {
    const summary = (headers: Record<string, string>, payload: unknown = { addressId: ADDRESS }) =>
      http()
        .post('/orders/summary')
        .set({ 'x-market-id': code, ...headers })
        .send(payload as object);

    it('answers what Pay would charge, with the discounts, no-store, and reserves nothing', async () => {
      promotions.lineDiscount = () => ({ sellerShare: 100n, platformShare: 0n });

      const res = await summary(customer());

      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toBe('no-store');
      const body = res.body as { lines: { discount: { amount: string } }[] };
      const lines = body.lines;
      const off = 100 * lines.length;
      expect(res.body).toMatchObject({
        itemDiscount: { amount: String(off), currency },
        deliveryDiscount: { amount: '0', currency },
        total: { amount: String(3500 - off), currency },
      });
      expect(lines.every((line) => line.discount.amount === '100')).toBe(true);
      expect(orders.rows.size).toBe(0);
      expect(gateway.cardPayments).toEqual([]);
      expect(promotions.redeems).toEqual([]);
    });

    it("answers the customer's coupons with the saving, or the reason, of each", async () => {
      const terms = { cap: null, timeZone: 'Australia/Brisbane', limitedItems: false };
      promotions.coupons = [
        {
          ...terms,
          use: 'COUPON-A',
          code: null,
          reward: { kind: 'percent', bps: 1000 },
          endsAt: Temporal.Instant.from('2027-01-31T13:59:59Z'),
          outcome: { usable: true, saving: money(350n, currency) },
        },
        {
          ...terms,
          use: 'COUPON-B',
          code: null,
          reward: { kind: 'fixed', amount: money(500n, currency) },
          endsAt: null,
          outcome: { usable: false, reason: 'minimum-spend', remaining: money(1500n, currency) },
        },
      ];

      const res = await summary(customer());

      expect((res.body as { coupons: unknown }).coupons).toEqual([
        {
          ...terms,
          use: 'COUPON-A',
          code: null,
          reward: { kind: 'percent', bps: 1000, amount: null },
          endsAt: '2027-01-31T13:59:59Z',
          saving: { amount: '350', currency },
          reason: null,
          remaining: null,
        },
        {
          ...terms,
          use: 'COUPON-B',
          code: null,
          reward: { kind: 'fixed', bps: null, amount: { amount: '500', currency } },
          endsAt: null,
          saving: null,
          reason: 'minimum-spend',
          remaining: { amount: '1500', currency },
        },
      ]);
    });

    it('says what became of a code, and names each discount and nothing of who pays for it', async () => {
      promotions.lineDiscount = () => ({ sellerShare: 100n, platformShare: 0n });
      promotions.codes.add('SPRING10');

      const applied = await summary(customer(), { addressId: ADDRESS, code: 'SPRING10' });

      expect(applied.status).toBe(200);
      const { itemDiscount } = applied.body as { itemDiscount: object };
      expect(applied.body).toMatchObject({
        code: { status: 'applied', reason: null, remaining: null, retryAfterSeconds: null },
        discounts: [{ kind: 'code', sellerId: null, amount: itemDiscount }],
        discountCodes: true,
        credit: null,
      });
      expect(JSON.stringify(applied.body)).not.toMatch(/promotion-1|platformShare|sellerShare/);

      promotions.lineDiscount = () => null;
      promotions.refusals.set('SPEND50', { reason: 'minimum-spend', remaining: 1250n });
      const refused = await summary(customer(), { addressId: ADDRESS, code: 'SPEND50' });
      expect(refused.status).toBe(200);
      expect(refused.body).toMatchObject({
        code: {
          status: 'refused',
          reason: 'minimum-spend',
          remaining: { amount: '1250', currency },
          retryAfterSeconds: null,
        },
        discounts: [],
        total: { amount: '3500', currency },
      });
      const paid = await checkout(customer(), { addressId: ADDRESS, code: 'SPEND50' });
      expect(paid.status).toBe(422);
      expect(paid.body).toMatchObject({
        code: 'ordering.discount-code-not-applied',
        details: { reason: 'minimum-spend', remaining: { amount: '1250', currency } },
      });
    });

    it('answers a wrong code the same way until the shared limit, then only that it must wait', async () => {
      for (let n = 0; n < 10; n += 1) {
        const res = await summary(customer(), { code: `GUESS${n}` });
        expect(res.body).toMatchObject({
          code: { status: 'refused', reason: 'not-usable', remaining: null },
        });
      }
      promotions.codes.add('REAL');

      const over = await summary(customer(), { code: 'REAL' });
      expect(over.status).toBe(200);
      expect(over.body).toMatchObject({
        code: {
          status: 'refused',
          reason: 'too-many-attempts',
          retryAfterSeconds: expect.any(Number) as number,
        },
      });
      const paid = await checkout(customer(), { addressId: ADDRESS, code: 'REAL' });
      expect(paid.status).toBe(429);
      expect(Number(paid.headers['retry-after'])).toBeGreaterThan(0);
    });

    it('prices the goods only for the cart when no address is sent', async () => {
      promotions.lineDiscount = () => ({ sellerShare: 100n, platformShare: 0n });

      const res = await summary(customer(), {});

      expect(res.status).toBe(200);
      const body = res.body as { lines: unknown[]; delivery: { amount: string } };
      expect(body.delivery.amount).toBe('0');
      expect(res.body).toMatchObject({ itemDiscount: { amount: String(100 * body.lines.length) } });
      expect(orders.rows.size).toBe(0);
    });

    it('needs a customer session and the CSRF token, and takes a closed body', async () => {
      expect((await summary({})).status).toBe(401);
      const noCsrf = Object.fromEntries(
        Object.entries(customer()).filter(([name]) => name !== 'x-csrf-token'),
      );
      expect((await summary(noCsrf)).status).toBe(403);
      const extra = await summary(customer(), { addressId: ADDRESS, expectedTotal: '1' });
      expect(extra.status).toBe(400);
    });
  });

  describe('pay', () => {
    const TOKEN = 'ctoken_1UnitTestToken';
    const pay = (headers: Record<string, string>, payload: unknown = {}) =>
      http()
        .post('/orders/pay')
        .set({ 'x-market-id': code, ...headers })
        .send({ addressId: ADDRESS, confirmationToken: TOKEN, ...(payload as object) });

    it('authorises the card, answers no-store and holds the order until Stripe confirms', async () => {
      const res = await pay(customer(), { expectedTotal: { amount: '3500', currency } });

      expect(res.status).toBe(200);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.body).toEqual({
        orderId: expect.any(String) as string,
        status: 'authorised',
        clientSecret: null,
        payBy: expect.any(String) as string,
        total: { amount: '3500', currency },
      });
      expect([...orders.rows.values()][0]).toMatchObject({
        accountId: CUSTOMER,
        status: 'pending-payment',
        stripePaymentIntentId: 'pi_card_1',
      });
      expect(gateway.cardPayments).toHaveLength(1);
      expect(gateway.cardPayments[0]).toMatchObject({ confirmationToken: TOKEN });
      expect(inventory.reserved[0]?.clientOrigin).toBe('127.0.0.1');
    });

    it('hands the browser the client secret only when the bank asks for 3DS', async () => {
      gateway.cardStatus = 'requires-action';

      const res = await pay(customer());

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        status: 'requires-action',
        clientSecret: 'pi_card_1_secret_test',
      });
      expect(Object.keys(res.body as object).sort()).toEqual([
        'clientSecret',
        'orderId',
        'payBy',
        'status',
        'total',
      ]);
    });

    it('needs a customer session and the CSRF token, and an admin session is no customer', async () => {
      const { cookie } = customer();
      seedAccount(id<'Account'>(0xa0f1), 'admin', 'admin');
      const admin = session(id<'Account'>(0xa0f1), 'admin', 7);

      expect((await pay({})).status).toBe(401);
      expect((await pay({ cookie })).status).toBe(403);
      expect((await pay(admin)).status).toBe(401);
      expect(orders.rows.size).toBe(0);
      expect(gateway.cardPayments).toEqual([]);
      expect(gateway.tokenReads).toEqual([]);
    });

    it('takes JSON with a closed body only', async () => {
      const headers = customer();

      const form = await http()
        .post('/orders/pay')
        .set({ 'x-market-id': code, ...headers, 'content-type': 'text/plain' })
        .send('x');
      const extra = await pay(headers, { accountId: 'x' });
      const price = await pay(headers, { total: 1 });

      expect(form.status).toBe(415);
      expect(extra.status).toBe(400);
      expect(extra.body).toMatchObject({
        code: 'validation.failed',
        details: { fields: [{ path: 'accountId', code: 'unknown-field' }] },
      });
      expect(price.status).toBe(400);
      expect(inventory.calls).toEqual([]);
      expect(gateway.cardPayments).toEqual([]);
    });

    it('refuses a missing or malformed token before anything is reserved', async () => {
      const headers = customer();

      const missing = await pay(headers, { confirmationToken: undefined });
      const wrong = await pay(headers, { confirmationToken: 'pm_1234' });

      expect(missing.status).toBe(400);
      expect(missing.body).toMatchObject({
        details: { fields: [{ path: 'confirmationToken', code: 'required' }] },
      });
      expect(wrong.status).toBe(400);
      expect(wrong.body).toMatchObject({
        details: { fields: [{ path: 'confirmationToken', code: 'format' }] },
      });
      expect(inventory.calls).toEqual([]);
      expect(orders.rows.size).toBe(0);
    });

    it("refuses an address that is not the customer's own, and a card that is not Visa or Mastercard", async () => {
      const headers = customer();
      const foreign = await pay(headers, { addressId: id<'CustomerAddress'>(0xad02) });
      gateway.tokenFacts = { methodType: 'card', cardBrand: 'amex' };
      const amex = await pay(headers);

      expect(foreign.status).toBe(422);
      expect(foreign.body).toEqual({ statusCode: 422, code: 'ordering.address-not-found' });
      expect(amex.status).toBe(422);
      expect(body(amex).code).toBe('ordering.card-not-accepted');
      expect(gateway.cardPayments).toEqual([]);
      expect(orders.rows.size).toBe(0);
    });

    it('answers 409 with the total now when the price moved', async () => {
      const res = await pay(customer(), { expectedTotal: { amount: '1', currency } });

      expect(res.status).toBe(409);
      expect(res.body).toMatchObject({
        code: 'ordering.price-changed',
        details: { total: { amount: '3500', currency } },
      });
      expect(gateway.cardPayments).toEqual([]);
      expect(orders.rows.size).toBe(0);
    });

    it('pays partly with store credit: the summary, the payment and the refusals', async () => {
      const on = jest
        .spyOn(ConfigOrderingPolicy.prototype, 'storeCredit')
        .mockReturnValue({ minimumCardMinor: 50n });
      const until = Temporal.Instant.from('2026-10-16T10:00:00Z');
      const check = jest
        .spyOn(IdentityFacadeImplementation.prototype, 'creditSpendCheck')
        .mockResolvedValue(ok({ code: 'confirmation-required' }));
      try {
        const money = (minor: number) => ({ amount: String(minor), currency });
        wallet.spendable = { amount: 1200n, currency };
        const asked = await http()
          .post('/orders/summary')
          .set({ 'x-market-id': code, ...customer() })
          .send({ addressId: ADDRESS });
        expect(asked.body).toMatchObject({
          total: money(3500),
          credit: {
            available: money(1200),
            usable: money(1200),
            cardAmount: money(2300),
            held: money(0),
            confirmation: 'needed',
            lockedUntil: null,
          },
        });

        const seen = { useCredit: true, expectedTotal: money(3500) };
        const wrong = await pay(customer(), { ...seen, expectedCredit: money(1000) });
        expect(wrong.status).toBe(409);
        expect(wrong.body).toEqual({
          statusCode: 409,
          code: 'ordering.credit-changed',
          details: {
            credit: { available: money(1200), usable: money(1200), held: money(0) },
          },
        });
        const noCredit = await pay(customer(), seen);
        expect(noCredit.status).toBe(400);
        const noTotal = await pay(customer(), { useCredit: true, expectedCredit: money(1200) });
        expect(noTotal.status).toBe(400);
        expect(orders.rows.size).toBe(0);

        const right = { ...seen, expectedCredit: money(1200) };
        const unconfirmed = await pay(customer(), right);
        expect([unconfirmed.status, unconfirmed.body]).toEqual([
          409,
          { statusCode: 409, code: 'ordering.credit-confirmation-required' },
        ]);
        check.mockResolvedValue(ok({ code: 'locked', until }));
        const locked = await pay(customer(), right);
        expect([locked.status, locked.body]).toEqual([
          409,
          {
            statusCode: 409,
            code: 'ordering.credit-locked',
            details: { until: '2026-10-16T10:00:00Z' },
          },
        ]);
        expect(orders.rows.size).toBe(0);

        check.mockResolvedValue(ok({ code: 'allowed' }));
        const paid = await pay(customer(), right);
        expect(paid.status).toBe(200);
        expect(paid.body).toMatchObject({ total: money(3500) });
        expect(gateway.cardPayments).toEqual([expect.objectContaining({ amount: 2300n })]);
      } finally {
        on.mockRestore();
        check.mockRestore();
      }
    });

    it('answers 409 without any credit while the Market has not switched it on', async () => {
      wallet.spendable = { amount: 1200n, currency };
      const res = await pay(customer(), {
        useCredit: true,
        expectedTotal: { amount: '3500', currency },
        expectedCredit: { amount: '1200', currency },
      });
      expect(res.status).toBe(409);
      expect(res.body).toMatchObject({
        code: 'ordering.credit-changed',
        details: { credit: null },
      });
      expect(orders.rows.size).toBe(0);
    });

    it('answers 402 when the bank declines, with nothing charged and the stock released', async () => {
      gateway.cardFails = { code: 'payment.card-declined', paymentIntentId: 'pi_declined_1' };

      const res = await pay(customer());

      expect(res.status).toBe(402);
      expect(body(res).code).toBe('ordering.card-declined');
      expect(gateway.voided.map(([intent]) => intent)).toContain('pi_declined_1');
      expect(gateway.captured).toEqual([]);
      expect([...orders.rows.values()][0]).toMatchObject({ status: 'cancelled' });
    });

    it('answers 503 when Stripe cannot be reached, without a word of Stripe', async () => {
      gateway.cardFails = { code: 'payment.provider-unavailable' };

      const res = await pay(customer());

      expect(res.status).toBe(503);
      expect(body(res).code).toBe('ordering.payment-unavailable');
      expect(JSON.stringify(res.body)).not.toMatch(/sk_|pi_|ctoken|secret|stripe/i);
    });

    it('refuses a second Pay while the first card payment is still being made, with Retry-After', async () => {
      const headers = customer();
      // The first payment is still at Stripe when the second Pay arrives.
      const original = gateway.payByCard.bind(gateway);
      let release: (() => void) | null = null;
      gateway.payByCard = (request) =>
        new Promise((resolve) => {
          release = () => resolve(original(request));
        });
      const first = pay(headers).then((res) => res);
      for (let n = 0; n < 200 && release === null; n += 1)
        await new Promise((resolve) => setTimeout(resolve, 5));
      expect(release).not.toBeNull();

      const again = await pay(headers);

      expect(again.status).toBe(409);
      expect(body(again).code).toBe('ordering.payment-in-progress');
      expect(again.headers['retry-after']).toMatch(/^[1-9][0-9]*$/);
      expect(orders.rows.size).toBe(1);
      release!();
      expect((await first).status).toBe(200);
      expect(gateway.cardPayments).toHaveLength(1);
    });

    it('throttles after a few attempts with Retry-After', async () => {
      const headers = customer();
      gateway.cardFails = { code: 'payment.provider-unavailable' };

      const statuses: number[] = [];
      let last = await pay(headers);
      statuses.push(last.status);
      for (let i = 0; i < 8; i += 1) {
        last = await pay(headers);
        statuses.push(last.status);
      }

      expect(statuses.slice(0, 8)).toEqual(Array<number>(8).fill(503));
      expect(statuses[8]).toBe(429);
      expect(last.headers['retry-after']).toMatch(/^[1-9][0-9]*$/);
      expect(body(last).code).toBe('request.throttled');
    });

    it("counts one customer's attempts apart from another's", async () => {
      const first = customer();
      const second = customer(OTHER_CUSTOMER, 2);
      gateway.cardFails = { code: 'payment.provider-unavailable' };
      for (let i = 0; i < 9; i += 1) await pay(first);

      expect((await pay(first)).status).toBe(429);
      // The second customer has no saved address here: the refusal is the address, not the limit.
      const other = await pay(second);
      expect(other.status).toBe(422);
      expect(body(other).code).toBe('ordering.address-not-found');
    });

    it('never writes the token, the client secret or the card into the logs', async () => {
      gateway.cardStatus = 'requires-action';
      const res = await pay(customer());
      gateway.cardFails = { code: 'payment.card-declined', paymentIntentId: 'pi_declined_9' };
      await pay(customer());

      expect(res.status).toBe(200);
      expect(logLines.some((l) => l.msg === 'ordering.pay-by-card-route')).toBe(true);
      const all = JSON.stringify(logLines);
      expect(all).not.toContain(TOKEN);
      expect(all).not.toContain('_secret_');
      // The card patterns run on what was logged, without the logger's own changing fields: a
      // millisecond timestamp or a random correlation id can contain "4242" by chance.
      const logged = JSON.stringify(
        logLines.map((line) => {
          const { time, pid, hostname, correlationId, ...rest } = line;
          void [time, pid, hostname, correlationId];
          return rest;
        }),
      );
      expect(logged).not.toMatch(/ctoken_|visa|4242/i);
    });
  });

  describe('order reads', () => {
    it('tells the buyer the new time of a late delivery', async () => {
      const mine = customer();
      const order = orders.rows.get(body(await checkout(mine)).orderId)!;
      const part = { ...order.sellerOrders[0]!, acceptedAt: START };
      orders.rows.set(order.id, { ...order, status: 'confirmed', sellerOrders: [part] });
      shipping.delays.set(part.id, {
        dueAt: START,
        estimatedArrivalAt: START.add({ minutes: 25 }),
        lateMinutes: 25,
        zone: 'Pacific/Chatham',
      });

      const own = await http()
        .get(`/orders/${order.id}`)
        .set({ 'x-market-id': code, cookie: mine.cookie });

      expect(own.status).toBe(200);
      expect(own.body).toMatchObject({
        deliveryDelays: [
          {
            sellerId: SELLER,
            dueAt: START.toString(),
            estimatedArrivalAt: START.add({ minutes: 25 }).toString(),
            lateMinutes: 25,
            zone: 'Pacific/Chatham',
          },
        ],
      });
    });

    it("shows a customer their own orders and answers another's order as unknown", async () => {
      const mine = customer();
      const theirs = customer(OTHER_CUSTOMER, 2);
      const started = await checkout(mine);
      const orderId = body(started).orderId;

      const list = await http().get('/orders').set({ 'x-market-id': code, cookie: mine.cookie });
      const one = await http()
        .get(`/orders/${orderId}`)
        .set({ 'x-market-id': code, cookie: mine.cookie });
      const foreign = await http()
        .get(`/orders/${orderId}`)
        .set({ 'x-market-id': code, cookie: theirs.cookie });
      const unknown = await http()
        .get(`/orders/${id<'Order'>(0xbeef)}`)
        .set({ 'x-market-id': code, cookie: theirs.cookie });
      const theirList = await http()
        .get('/orders')
        .set({ 'x-market-id': code, cookie: theirs.cookie });
      const bad = await http()
        .get('/orders?limit=0')
        .set({ 'x-market-id': code, cookie: mine.cookie });

      expect(body(list).orders).toHaveLength(1);
      expect(list.headers['cache-control']).toBe('no-store');
      expect(one.status).toBe(200);
      expect(one.body).toMatchObject({
        orderId,
        status: 'pending-payment',
        paymentState: 'none',
        sellerOrders: [
          {
            sellerId: SELLER,
            shipping: { amount: '500', currency },
            total: { amount: '3500', currency },
            fulfilment: 'to-ship',
          },
        ],
      });
      // Each seller part and line carries its names (null here: no catalog or sellers fake).
      const part = (one.body as { sellerOrders: Record<string, unknown>[] }).sellerOrders[0]!;
      expect(part).toHaveProperty('storeName');
      // The buyer's own cancel route is keyed by it (seller accept flow, phase 4).
      expect(part.sellerOrderId).toMatch(/^[0-9a-f-]{36}$/u);
      expect((part.lines as Record<string, unknown>[])[0]).toHaveProperty('productName');
      // The address chosen at checkout, as copied onto the order.
      expect(one.body).toMatchObject({ shipTo: TEST_DELIVERY_ADDRESS });
      expect(body(list).orders[0]).not.toHaveProperty('shipTo');
      // Nothing of Stripe reaches the customer.
      expect(JSON.stringify(one.body)).not.toMatch(/pi_card|pi_test|idempotency|checkout-/);
      expect(foreign.status).toBe(404);
      expect(foreign.body).toEqual(unknown.body);
      expect(body(theirList).orders).toEqual([]);
      expect(bad.status).toBe(400);
    });

    it('gives a customer the document of their own paid order only, with no address', async () => {
      const mine = customer();
      const theirs = customer(OTHER_CUSTOMER, 2);
      const orderId = body(await checkout(mine)).orderId;
      const get = (headers: Record<string, string>) =>
        http()
          .get(`/orders/${orderId}/document`)
          .set({ 'x-market-id': code, cookie: headers.cookie! });

      const unpaid = await get(mine);
      const stored = orders.rows.get(orderId)!;
      orders.rows.set(orderId, { ...stored, status: 'confirmed', confirmedAt: START });
      const paid = await get(mine);
      const foreign = await get(theirs);

      expect(unpaid.status).toBe(409);
      expect(unpaid.body).toEqual({ statusCode: 409, code: 'ordering.document-not-available' });
      expect(paid.status).toBe(200);
      expect(paid.headers['cache-control']).toBe('no-store');
      expect(paid.body).toMatchObject({
        kind: 'order-confirmation',
        documentNumber: null,
        orderId,
        sellerOrderId: null,
        paidAt: START.toString(),
        total: { amount: '3500', currency },
        parts: [
          {
            sellerId: SELLER,
            shipping: { amount: '500', currency },
            lines: [{ quantity: 2, unitPrice: { amount: '1500', currency } }],
          },
        ],
      });
      expect(JSON.stringify(paid.body)).not.toMatch(/Rahman|Example Street|pi_card|pi_test/);
      expect(foreign.status).toBe(404);
      expect(foreign.body).toMatchObject({ code: 'ordering.order-not-found' });
    });

    it('gives a customer the invoices of their own order only', async () => {
      const mine = customer();
      const theirs = customer(OTHER_CUSTOMER, 2);
      const orderId = body(await checkout(mine)).orderId;
      const get = (headers: Record<string, string>, of: string = orderId) =>
        http().get(`/orders/${of}/invoices`).set({ 'x-market-id': code, cookie: headers.cookie! });
      expect((await get(mine)).body).toEqual({ invoices: [] });
      await issueInvoiceOf(orderId);

      const read = await get(mine);
      expect(read.status).toBe(200);
      expect(read.headers['cache-control']).toBe('no-store');
      expect(read.body).toMatchObject({
        invoices: [
          {
            kind: 'tax-document',
            documentNumber: 'INV-000001',
            orderId,
            issuedOn: '2026-12-28',
            seller: { legalName: 'Al Noor Pty Ltd', taxNumber: { scheme: 'abn' } },
            buyer: { state: 'named', name: 'Maryam Rahimi' },
            total: { amount: '3300', currency },
            platformPaid: { amount: '800', currency },
            buyerPaid: { amount: '2500', currency },
            notes: [
              {
                documentNumber: 'ADJ-000001',
                issuedOn: '2026-12-29',
                lines: [{ position: 1, tax: { amount: '300', currency } }],
                total: { amount: '3300', currency },
                buyerRefunded: { amount: '2500', currency },
                delivery: { amount: '990', currency },
              },
            ],
          },
        ],
      });
      expect((await get(theirs)).status).toBe(404);
      expect((await get(mine, 'x')).status).toBe(400);
      const nobody = await http().get(`/orders/${orderId}/invoices`).set({ 'x-market-id': code });
      expect(nobody.status).toBe(401);
      expect(JSON.stringify(logLines)).not.toMatch(/Maryam|Al Noor Pty/);
    });

    it('needs a session', async () => {
      expect((await http().get('/orders').set({ 'x-market-id': code })).status).toBe(401);
      const document = await http()
        .get(`/orders/${id<'Order'>(0xbeef)}/document`)
        .set({ 'x-market-id': code });
      expect(document.status).toBe(401);
    });
  });

  describe('admin reads', () => {
    const adminHeaders = (accountId: Id<'Account'>, n: number) => ({
      'x-market-id': code,
      ...panelHeaders(code, 'admin'),
      cookie: session(accountId, 'admin', n).cookie,
    });

    async function seedAdmins() {
      await app
        .get(SeedRoles)
        .execute(testCallContext(marketOf(), 'system', 'order-seed-0001'), {});
      const viewerRole = [...fakes.roles.values()].find(
        (r) => r.marketId === code && r.scope === 'platform' && r.seedCode === 'viewer',
      )!.id;
      fakes.seedRole({
        id: NO_KEY_ROLE,
        marketId: code as AccountState['marketId'],
        scope: 'platform',
        kind: 'custom',
        seedCode: null,
        seedVersion: null,
        sellerId: null,
        name: 'No order key',
        permissionKeys: ['identity.admin-account.view'],
        version: 1,
        createdAt: START,
      });
      [
        [VIEWER, viewerRole, 1],
        [NO_KEY, NO_KEY_ROLE, 2],
      ].forEach(([accountId, roleId, n]) => {
        seedAccount(accountId as Id<'Account'>, 'admin', `admin${n as number}`);
        fakes.seedAssignment({
          id: id<'RoleAssignment'>(0xe000 + (n as number)),
          marketId: code as AccountState['marketId'],
          accountId: accountId as Id<'Account'>,
          roleId: roleId as Id<'Role'>,
          assignedByAccountId: null,
          assignedAt: START,
          version: 1,
        });
      });
    }

    it('takes a search text on the admin list, refusing a bad length and showing the cap flag', async () => {
      await seedAdmins();
      await checkout(customer());

      const matched = await http()
        .get('/ordering/admin/orders?search=%20butcher%20&page=1')
        .set(adminHeaders(VIEWER, 31));
      const tooShort = await http()
        .get('/ordering/admin/orders?search=a')
        .set(adminHeaders(VIEWER, 32));
      const tooLong = await http()
        .get(`/ordering/admin/orders?search=${'x'.repeat(81)}`)
        .set(adminHeaders(VIEWER, 33));
      const noKey = await http()
        .get('/ordering/admin/orders?search=butcher')
        .set(adminHeaders(NO_KEY, 34));

      expect(matched.status).toBe(200);
      expect(body(matched)).toMatchObject({
        searchCapped: false,
        searchScope: 'customers-and-stores',
      });
      expect([tooShort, tooLong].map((r) => r.status)).toEqual([400, 400]);
      expect(body(tooShort)).toMatchObject({
        details: { fields: [{ path: 'search', code: 'length' }] },
      });
      expect(JSON.stringify(tooShort.body)).not.toContain('"a"');
      expect(noKey.status).toBe(403);
    });

    it("takes the stage chips and part filters on the admin list, with each order's parts and the stage counts", async () => {
      await seedAdmins();
      await checkout(customer());

      const listed = await http()
        .get(
          '/ordering/admin/orders?stage=needs-action&attention=any&deliveryMethod=pickup&sort=accept-by&direction=asc&page=1',
        )
        .set(adminHeaders(VIEWER, 35));
      const all = await http().get('/ordering/admin/orders').set(adminHeaders(VIEWER, 36));
      const badStage = await http()
        .get('/ordering/admin/orders?stage=everything')
        .set(adminHeaders(VIEWER, 37));
      const badRange = await http()
        .get('/ordering/admin/orders?paidFrom=2026-12-02T00:00:00Z&paidTo=2026-12-01T00:00:00Z')
        .set(adminHeaders(VIEWER, 38));
      const noKey = await http()
        .get('/ordering/admin/orders?stage=closed')
        .set(adminHeaders(NO_KEY, 39));

      expect(listed.status).toBe(200);
      // Every stage and group is counted (orders, over the whole Market), `all` included.
      expect(Object.keys(body(listed).stages).sort()).toEqual([...ORDER_STAGES, 'all'].sort());
      // A row carries its parts (the Sellers column) and its nearest open deadline.
      const row = (body(all).orders as Record<string, unknown>[])[0]!;
      expect(row['parts']).toEqual([
        expect.objectContaining({
          reference: String(row['reference']) + '-1',
          stage: null,
          acceptBy: null,
          collectBy: null,
        }),
      ]);
      expect(row['nextDeadline']).toBeNull();
      expect([badStage.status, badRange.status]).toEqual([400, 400]);
      expect(body(badStage)).toMatchObject({
        details: { fields: [{ path: 'stage', code: 'value' }] },
      });
      expect(body(badRange)).toMatchObject({
        details: { fields: [{ path: 'paidTo', code: 'range' }] },
      });
      expect(noKey.status).toBe(403);

      // The export has two modes: one row per order (default) or per seller part.
      const badMode = await http()
        .get('/ordering/admin/orders/export?mode=bogus')
        .set(adminHeaders(VIEWER, 40));
      const parts = await http()
        .get('/ordering/admin/orders/export?mode=parts&stage=closed&format=csv')
        .set(adminHeaders(VIEWER, 41));
      const orders = await http()
        .get('/ordering/admin/orders/export?mode=orders&stage=closed&format=csv')
        .set(adminHeaders(VIEWER, 42));
      expect(badMode.status).toBe(400);
      expect(body(badMode)).toMatchObject({
        details: { fields: [{ path: 'mode', code: 'value' }] },
      });
      expect(parts.status).toBe(200);
      expect(String(parts.headers['content-disposition'])).toContain('order-parts-');
      expect(orders.status).toBe(200);
      expect(String(orders.headers['content-disposition'])).toContain('orders-');
    });

    it('lists shipments behind ordering.order.view, in pages or Previous/Next', async () => {
      await seedAdmins();
      const row = (n: number): ShipmentListRecord => ({
        sellerOrderId: id<'SellerOrder'>(0x5000 + n),
        reference: 'MP-0000-0000-1',
        orderId: id<'Order'>(0x6000 + n),
        sellerId: SELLER,
        accountId: CUSTOMER,
        paidAt: START,
        deliveryMethod: 'instant',
        deliveryWindow: null,
        fulfilment: 'shipped',
        acceptedAt: START,
        acceptBy: null,
        cancelledAt: null,
        cancelKind: null,
        rejectReason: null,
        autoCancelApplies: true,
        readyAt: START,
        collectDeadlineAt: null,
        shippedAt: START,
        deliveredAt: null,
        carrier: 'Courier',
        trackingRef: 'JD 0123 4567',
        fleet: null,
        deliveryAttention: null,
        costOverCap: false,
        shipping: money(500n, currency),
        total: money(1500n, currency),
        refunded: money(0n, currency),
      });
      shipmentRows = [row(1), row(2), row(3)];
      // shipping's carrier progress, through the real adapter over the (fake) facade; an id the
      // page did not ask about is ignored.
      shipping.carrierProgress.set(id<'SellerOrder'>(0x5001), {
        fleet: 'uber_direct',
        progress: 'picked-up',
        carrierStatus: 'EN_ROUTE',
        updatedAt: START,
        proofOfDelivery: false,
        delay: {
          dueAt: START,
          estimatedArrivalAt: START.add({ minutes: 25 }),
          lateMinutes: 25,
          zone: 'Pacific/Chatham',
        },
      });
      shipping.carrierProgress.set(id<'SellerOrder'>(0x5fff), {
        fleet: 'uber_direct',
        progress: 'delivered',
        carrierStatus: 'DELIVERED',
        updatedAt: START,
        proofOfDelivery: true,
        delay: null,
      });

      const paged = await http()
        .get('/ordering/admin/shipments?page=1&pageSize=2')
        .set(adminHeaders(VIEWER, 41));
      const walked = await http()
        .get('/ordering/admin/shipments?limit=2')
        .set(adminHeaders(VIEWER, 42));
      const spaced = await http()
        .get('/ordering/admin/shipments?q=JD%200123%204567')
        .set(adminHeaders(VIEWER, 43));
      const bad = await http()
        .get('/ordering/admin/shipments?stage=lost&page=1&cursor=x')
        .set(adminHeaders(VIEWER, 44));
      const noKey = await http().get('/ordering/admin/shipments').set(adminHeaders(NO_KEY, 45));
      const customerTries = await http()
        .get('/ordering/admin/shipments')
        .set({ 'x-market-id': code, ...panelHeaders(code, 'admin'), cookie: customer().cookie });

      expect(paged.status).toBe(200);
      expect(paged.headers['cache-control']).toBe('no-store');
      expect(body(paged)).toMatchObject({
        total: 3,
        page: 1,
        pageSize: 2,
        nextCursor: null,
        counts: { toPrepare: 3, refunded: 0 },
        shipments: [
          {
            sellerOrderId: id<'SellerOrder'>(0x5001),
            stage: 'shipped',
            trackingRef: 'JD 0123 4567',
            shipping: { amount: '500', currency },
            actions: ['view-order', 'copy-tracking-reference'],
            carrier: 'Courier',
            carrierProgress: {
              progress: 'picked-up',
              carrierStatus: 'EN_ROUTE',
              updatedAt: START.toString(),
              proofOfDelivery: false,
              delay: {
                dueAt: START.toString(),
                estimatedArrivalAt: START.add({ minutes: 25 }).toString(),
                lateMinutes: 25,
                zone: 'Pacific/Chatham',
              },
              fleet: 'uber_direct',
            },
          },
          { sellerOrderId: id<'SellerOrder'>(0x5002), carrierProgress: null },
        ],
        carrierProgressAvailable: true,
      });
      expect(shipping.carrierProgressAsked[0]).toEqual([
        id<'SellerOrder'>(0x5001),
        id<'SellerOrder'>(0x5002),
      ]);
      expect(JSON.stringify(body(paged))).not.toContain(id<'SellerOrder'>(0x5fff));
      // An admin without shipping's key: the list still answers, the column is not available
      // and the seller's carrier stays.
      shipping.carrierProgressRefusal = 'access.denied';
      const denied = await http()
        .get('/ordering/admin/shipments?page=1&pageSize=2')
        .set(adminHeaders(VIEWER, 46));
      shipping.carrierProgressRefusal = 'shipping.unavailable';
      const down = await http()
        .get('/ordering/admin/shipments?page=1&pageSize=2')
        .set(adminHeaders(VIEWER, 47));
      shipping.carrierProgressRefusal = null;
      for (const res of [denied, down]) {
        expect(res.status).toBe(200);
        expect(body(res)).toMatchObject({
          carrierProgressAvailable: false,
          shipments: [{ carrier: 'Courier', carrierProgress: null }, { carrierProgress: null }],
        });
      }
      expect(walked.status).toBe(200);
      expect(body(walked)).toMatchObject({
        total: null,
        page: null,
        pageSize: 2,
        nextCursor: `${START.epochMilliseconds}.${id<'SellerOrder'>(0x5002)}`,
      });
      expect(spaced.status).toBe(200);
      expect(bad.status).toBe(400);
      expect(body(bad)).toMatchObject({
        details: {
          fields: [
            { path: 'page', code: 'with-cursor' },
            { path: 'cursor', code: 'format' },
            { path: 'stage', code: 'value' },
          ],
        },
      });
      expect(noKey.status).toBe(403);
      expect([401, 403]).toContain(customerTries.status);
      // The route logs its outcome, never the reference typed.
      const logged = logLines.filter((l) => l['msg'] === 'ordering.admin-list-shipments-route');
      expect(logged.length).toBeGreaterThanOrEqual(5);
      // A random correlation id (UUID), the time, the pid or the host name can hold "0123" by
      // chance, so those fields are left out of the digit check; the whole line must still never
      // hold the reference itself.
      const byChance = new Set(['correlationId', 'time', 'pid', 'hostname']);
      const withoutChanceFields = JSON.stringify(logged, (key, value: unknown) =>
        byChance.has(key) ? undefined : value,
      );
      expect(withoutChanceFields).not.toContain('0123');
      expect(JSON.stringify(logged)).not.toMatch(/JD( |%20|\+)0123/);
    });

    it('lists the delivery costs behind ordering.order.view, with shipping costs added and never failing on them', async () => {
      await seedAdmins();
      const row = (n: number): DeliveryCostRecord => ({
        sellerOrderId: id<'SellerOrder'>(0x9000 + n),
        reference: 'MP-0000-0000-1',
        orderId: id<'Order'>(0xa000 + n),
        sellerId: SELLER,
        accountId: CUSTOMER,
        paidAt: START,
        deliveryMethod: 'instant',
        fulfilment: 'to-ship',
        acceptedAt: START,
        readyAt: null,
        cancelledAt: null,
        deliveredAt: null,
        fleet: 'uber_direct',
        fleetPrice: money(1000n, currency),
        margin: money(300n, currency),
        buyerPaid: money(1300n, currency),
        total: money(5000n, currency),
        refunded: money(0n, currency),
        courierBooked: true,
        deliveryAttention: null,
        costOverCap: true,
      });
      deliveryCostRows = [row(1), row(2), row(3)];
      shipping.deliveryCosts.set(id<'SellerOrder'>(0x9001), {
        sellerOrderId: id<'SellerOrder'>(0x9001),
        fallbackFleet: 'zoom2u',
        bookedPrice: money(1900n, currency),
        absorbed: money(900n, currency),
        capMinor: 500,
        overCap: true,
        feesPaid: null,
        chargedPrice: null,
        chargedOther: null,
      });

      const paged = await http()
        .get('/ordering/admin/delivery-costs?page=1&pageSize=2')
        .set(adminHeaders(VIEWER, 61));
      const walked = await http()
        .get('/ordering/admin/delivery-costs?limit=2')
        .set(adminHeaders(VIEWER, 62));
      const bad = await http()
        .get('/ordering/admin/delivery-costs?tab=nope&sort=total&deliveryMethod=pickup')
        .set(adminHeaders(VIEWER, 63));
      const noKey = await http()
        .get('/ordering/admin/delivery-costs')
        .set(adminHeaders(NO_KEY, 64));
      const customerTries = await http()
        .get('/ordering/admin/delivery-costs')
        .set({ 'x-market-id': code, ...panelHeaders(code, 'admin'), cookie: customer().cookie });
      shipping.deliveryCostsRefusal = 'access.denied';
      const denied = await http()
        .get('/ordering/admin/delivery-costs?page=1&pageSize=2')
        .set(adminHeaders(VIEWER, 66));
      shipping.deliveryCostsRefusal = 'shipping.unavailable';
      const down = await http()
        .get('/ordering/admin/delivery-costs?page=1&pageSize=2')
        .set(adminHeaders(VIEWER, 67));
      shipping.deliveryCostsRefusal = null;

      expect(paged.status).toBe(200);
      expect(paged.headers['cache-control']).toBe('no-store');
      expect(body(paged)).toMatchObject({
        total: 3,
        page: 1,
        pageSize: 2,
        nextCursor: null,
        costsAvailable: true,
        counts: { all: 3, costOverCap: 1 },
        deliveryCosts: [
          {
            sellerOrderId: id<'SellerOrder'>(0x9001),
            stage: 'to-prepare',
            fleet: 'uber_direct',
            fleetPrice: { amount: '1000', currency },
            margin: { amount: '300', currency },
            buyerPaid: { amount: '1300', currency },
            costOverCap: true,
            extra: {
              fallbackFleet: 'zoom2u',
              absorbed: { amount: '900', currency },
              capMinor: 500,
              overCap: true,
              feesPaid: null,
            },
            // 1300 paid less 1900 for the booked fleet.
            net: { amount: '-600', currency },
            netStatus: 'known',
            actions: ['view-order'],
          },
          { sellerOrderId: id<'SellerOrder'>(0x9002), extra: { fallbackFleet: null } },
        ],
      });
      expect(body(walked)).toMatchObject({
        total: null,
        page: null,
        pageSize: 2,
        nextCursor: `${START.epochMilliseconds}.${id<'SellerOrder'>(0x9002)}`,
      });
      expect(bad.status).toBe(400);
      expect(body(bad)).toMatchObject({
        details: {
          fields: [
            { path: 'sort', code: 'value' },
            { path: 'tab', code: 'value' },
            { path: 'deliveryMethod', code: 'value' },
          ],
        },
      });
      expect(noKey.status).toBe(403);
      expect([401, 403]).toContain(customerTries.status);
      // Shipping's side is advisory: the list answers without it.
      for (const res of [denied, down]) {
        expect(res.status).toBe(200);
        expect(body(res)).toMatchObject({
          costsAvailable: false,
          deliveryCosts: [
            { extra: null, net: null },
            { extra: null, net: null },
          ],
        });
      }
    });

    it('lists order confirmations and credit notes behind ordering.order.view, unnumbered', async () => {
      await seedAdmins();
      const row = (n: number): DocumentListRecord => ({
        kind: 'order-confirmation',
        documentId: id<'SellerOrder'>(0x7000 + n),
        orderId: id<'Order'>(0x8000 + n),
        sellerOrderId: id<'SellerOrder'>(0x7000 + n),
        reference: 'MP-0000-0000-1',
        sellerId: SELLER,
        accountId: CUSTOMER,
        issuedAt: START,
        total: money(3850n, currency),
        tax: money(350n, currency),
        shipping: money(550n, currency),
        documentNumber: null,
        refundId: null,
        refundReason: null,
      });
      documentRows = [row(1), row(2), row(3)];

      const paged = await http()
        .get('/ordering/admin/documents?page=1&pageSize=2')
        .set(adminHeaders(VIEWER, 51));
      const walked = await http()
        .get('/ordering/admin/documents?kind=order-confirmation&limit=2')
        .set(adminHeaders(VIEWER, 52));
      const bad = await http()
        .get('/ordering/admin/documents?kind=tax-invoice&minAmount=1.5')
        .set(adminHeaders(VIEWER, 53));
      const noKey = await http().get('/ordering/admin/documents').set(adminHeaders(NO_KEY, 54));

      expect(paged.status).toBe(200);
      expect(paged.headers['cache-control']).toBe('no-store');
      expect(body(paged)).toMatchObject({
        total: 3,
        page: 1,
        pageSize: 2,
        nextCursor: null,
        counts: { orderConfirmations: 3, creditNotes: 0 },
        documents: [
          {
            kind: 'order-confirmation',
            documentId: id<'SellerOrder'>(0x7001),
            documentNumber: null,
            total: { amount: '3850', currency },
            actions: ['view-order', 'download-order-document'],
          },
          { documentId: id<'SellerOrder'>(0x7002) },
        ],
      });
      expect(body(walked)).toMatchObject({
        total: null,
        page: null,
        nextCursor: `${START.epochMilliseconds}.${id<'SellerOrder'>(0x7002)}`,
      });
      expect(bad.status).toBe(400);
      expect(body(bad)).toMatchObject({
        details: {
          fields: [
            { path: 'kind', code: 'value' },
            { path: 'minAmount', code: 'format' },
          ],
        },
      });
      expect(noKey.status).toBe(403);
      expect(
        logLines.filter((l) => l['msg'] === 'ordering.admin-list-documents-route').length,
      ).toBeGreaterThanOrEqual(3);
    });

    it('lists refunds behind ordering.order.view, in pages or Previous/Next', async () => {
      await seedAdmins();
      const row = (n: number): RefundListRecord => ({
        refundId: id<'Refund'>(0x9000 + n),
        orderId: id<'Order'>(0x9100 + n),
        sellerOrderId: id<'SellerOrder'>(0x9200 + n),
        reference: 'MP-0000-0000-1',
        sellerId: SELLER,
        accountId: CUSTOMER,
        gross: money(1100n, currency),
        tax: money(100n, currency),
        shippingGross: money(0n, currency),
        reason: 'damaged',
        actor: 'admin',
        state: 'succeeded',
        lossBearer: 'seller',
        lossReasonCode: null,
        stripeRefundId: `re_test${n}`,
        requestedAt: START,
        settledAt: START,
        ledgerRecordedAt: null,
        creditNoteId: id<'CreditNote'>(0x9300 + n),
      });
      refundRows = [row(1), row(2), row(3)];

      const paged = await http()
        .get('/ordering/admin/refunds?page=1&pageSize=2')
        .set(adminHeaders(VIEWER, 61));
      const walked = await http()
        .get('/ordering/admin/refunds?limit=2')
        .set(adminHeaders(VIEWER, 62));
      const byStripe = await http()
        .get('/ordering/admin/refunds?q=re_test1')
        .set(adminHeaders(VIEWER, 63));
      const bad = await http()
        .get('/ordering/admin/refunds?state=lost&limit=0')
        .set(adminHeaders(VIEWER, 64));
      const noKey = await http().get('/ordering/admin/refunds').set(adminHeaders(NO_KEY, 65));

      expect(paged.status).toBe(200);
      expect(paged.headers['cache-control']).toBe('no-store');
      expect(body(paged)).toMatchObject({
        total: 3,
        page: 1,
        pageSize: 2,
        nextCursor: null,
        counts: { succeeded: 3 },
        refunds: [
          {
            refundId: id<'Refund'>(0x9001),
            gross: { amount: '1100', currency },
            actions: ['view-order', 'copy-stripe-reference'],
          },
          { refundId: id<'Refund'>(0x9002) },
        ],
      });
      expect(body(walked)).toMatchObject({
        total: null,
        page: null,
        nextCursor: `${START.epochMilliseconds}.${id<'Refund'>(0x9002)}`,
      });
      expect(byStripe.status).toBe(200);
      expect(bad.status).toBe(400);
      expect(body(bad)).toMatchObject({
        details: {
          fields: [
            { path: 'limit', code: 'range' },
            { path: 'state', code: 'value' },
          ],
        },
      });
      expect(noKey.status).toBe(403);
      // The route logs its outcome, never the reference typed.
      const logged = logLines.filter((l) => l['msg'] === 'ordering.admin-list-refunds-route');
      expect(logged.length).toBeGreaterThanOrEqual(4);
      expect(JSON.stringify(logged)).not.toContain('re_test1');
    });

    it('lets a role with ordering.order.view list and read orders, and no other', async () => {
      await seedAdmins();
      const started = await checkout(customer());
      const orderId = body(started).orderId;

      const list = await http()
        .get('/ordering/admin/orders?status=pending-payment')
        .set(adminHeaders(VIEWER, 11));
      const one = await http()
        .get(`/ordering/admin/orders/${orderId}`)
        .set(adminHeaders(VIEWER, 12));
      const noKey = await http().get('/ordering/admin/orders').set(adminHeaders(NO_KEY, 13));
      const customerTries = await http()
        .get('/ordering/admin/orders')
        .set({ 'x-market-id': code, ...panelHeaders(code, 'admin'), cookie: customer().cookie });
      const unknown = await http()
        .get(`/ordering/admin/orders/${id<'Order'>(0xbeef)}`)
        .set(adminHeaders(VIEWER, 14));
      const badFilter = await http()
        .get('/ordering/admin/orders?status=shipped')
        .set(adminHeaders(VIEWER, 15));
      const paged = await http()
        .get('/ordering/admin/orders?page=1&pageSize=10&sort=total&direction=asc')
        .set(adminHeaders(VIEWER, 16));
      const tooDeep = await http()
        .get('/ordering/admin/orders?page=40001')
        .set(adminHeaders(VIEWER, 17));
      const strayPageSize = await http()
        .get('/ordering/admin/orders?pageSize=10')
        .set(adminHeaders(VIEWER, 18));

      const badSort = await http()
        .get('/ordering/admin/orders?page=1&sort=name')
        .set(adminHeaders(VIEWER, 19));
      const notANumber = await http()
        .get('/ordering/admin/orders?page=abc')
        .set(adminHeaders(VIEWER, 20));
      const pageAndCursor = await http()
        .get(`/ordering/admin/orders?page=1&cursor=${encodeCursor(START, id<'Order'>(1))}&limit=10`)
        .set(adminHeaders(VIEWER, 21));
      const backwards = await http()
        .get('/ordering/admin/orders?from=2026-02-01T00:00:00Z&to=2026-01-01T00:00:00Z')
        .set(adminHeaders(VIEWER, 22));

      expect([badSort, notANumber, pageAndCursor, backwards].map((r) => r.status)).toEqual([
        400, 400, 400, 400,
      ]);
      expect(body(pageAndCursor)).toMatchObject({
        details: { fields: [{ path: 'cursor' }, { path: 'limit' }] },
      });
      expect(paged.status).toBe(200);
      expect(body(paged)).toMatchObject({ total: 1, page: 1, pageSize: 10, nextCursor: null });
      expect(body(list)).toMatchObject({ total: null, page: null, pageSize: null });
      expect(tooDeep.status).toBe(400);
      expect(strayPageSize.status).toBe(400);
      expect(list.status).toBe(200);
      expect(list.headers['cache-control']).toBe('no-store');
      expect(body(list).orders).toHaveLength(1);
      // A card payment links its PaymentIntent at checkout, before it is confirmed.
      expect(one.body).toMatchObject({
        orderId,
        accountId: CUSTOMER,
        paymentIntentId: 'pi_card_1',
      });
      // The tax frozen at checkout, as minor-unit strings (goods 273 plus the 500 delivery fee's
      // 45, both inclusive), and the strategy (the built-in one).
      expect(one.body).toMatchObject({
        tax: { amount: '318', currency },
        taxStrategyId: null,
        sellerOrders: [
          {
            shippingTax: { amount: '45', currency },
            tax: { amount: '318', currency },
            lines: [{ taxRateBps: 1000 }],
          },
        ],
      });
      expect(noKey.status).toBe(403);
      expect(customerTries.status).toBeGreaterThanOrEqual(401);
      expect(customerTries.status).toBeLessThanOrEqual(403);
      expect(unknown.status).toBe(404);
      expect(badFilter.status).toBe(400);
    });

    it('exports the orders of the filter as a CSV attachment, for ordering.order.view only', async () => {
      await seedAdmins();
      const started = await checkout(customer());
      const orderId = body(started).orderId;

      const file = await http()
        .get('/ordering/admin/orders/export?status=pending-payment')
        .set(adminHeaders(VIEWER, 31));
      const empty = await http()
        .get('/ordering/admin/orders/export?status=cancelled')
        .set(adminHeaders(VIEWER, 32));
      const noKey = await http().get('/ordering/admin/orders/export').set(adminHeaders(NO_KEY, 33));
      const customerTries = await http()
        .get('/ordering/admin/orders/export')
        .set({ 'x-market-id': code, ...panelHeaders(code, 'admin'), cookie: customer().cookie });
      const paged = await http()
        .get('/ordering/admin/orders/export?page=1')
        .set(adminHeaders(VIEWER, 34));
      const xlsx = await http()
        .get('/ordering/admin/orders/export?format=pdf')
        .set(adminHeaders(VIEWER, 35));
      const sheet = await http()
        .get('/ordering/admin/orders/export?format=xlsx&columns=total,stores')
        .set(adminHeaders(VIEWER, 37));
      const picked = await http()
        .get(`/ordering/admin/orders/export?ids=${orderId}`)
        .set(adminHeaders(VIEWER, 38));
      const unknownId = await http()
        .get('/ordering/admin/orders/export?ids=0190a000-0000-7000-8000-00000000dead')
        .set(adminHeaders(VIEWER, 39));
      const badFilter = await http()
        .get('/ordering/admin/orders/export?status=shipped')
        .set(adminHeaders(VIEWER, 36));

      expect(file.status).toBe(200);
      expect(file.headers['content-type']).toContain('text/csv');
      expect(file.headers['content-disposition']).toMatch(
        /^attachment; filename="orders-\d{4}-\d{2}-\d{2}\.csv"$/,
      );
      expect(file.headers['cache-control']).toBe('no-store');
      expect(file.headers['x-content-type-options']).toBe('nosniff');
      const lines = String(file.text).replace('\uFEFF', '').split('\r\n').filter(Boolean);
      expect(lines[0]).toMatch(/^Order,Placed,Status,Payment,/);
      expect(lines).toHaveLength(2);
      // The Order column is the order's reference (MP-XXXX-XXXX), not its id (BUG-F05).
      const reference = lines[1]!.split(',')[0]!;
      expect(reference).toMatch(/^MP-[0-9A-Z]{4}-[0-9A-Z]{4}$/);
      expect(lines[1]).not.toContain(orderId);
      expect(String(empty.text).split('\r\n').filter(Boolean)).toHaveLength(1);
      expect(noKey.status).toBe(403);
      expect(customerTries.status).toBeGreaterThanOrEqual(401);
      expect(customerTries.status).toBeLessThanOrEqual(403);
      expect([paged, xlsx, badFilter].map((r) => r.status)).toEqual([400, 400, 400]);
      expect(body(paged)).toMatchObject({ details: { fields: [{ path: 'page' }] } });
      expect(sheet.status).toBe(200);
      expect(sheet.headers['content-type']).toContain('spreadsheetml');
      expect(sheet.headers['content-disposition']).toMatch(/\.xlsx"$/);
      expect(picked.status).toBe(200);
      const pickedLines = String(picked.text).replace('\uFEFF', '').split('\r\n').filter(Boolean);
      expect(pickedLines).toHaveLength(2);
      expect(pickedLines[1]!.startsWith(`${reference},`)).toBe(true);
      expect(unknownId.status).toBe(404);
    });

    it('exports shipments, refunds and documents as CSV or XLSX behind ordering.order.view', async () => {
      await seedAdmins();
      shipmentRows = [1, 2].map((n) => ({
        sellerOrderId: id<'SellerOrder'>(0x5000 + n),
        reference: 'MP-0000-0000-1',
        orderId: id<'Order'>(0x6000 + n),
        sellerId: SELLER,
        accountId: CUSTOMER,
        paidAt: START,
        deliveryMethod: 'instant',
        deliveryWindow: null,
        fulfilment: 'shipped',
        acceptedAt: START,
        acceptBy: null,
        cancelledAt: null,
        cancelKind: null,
        rejectReason: null,
        autoCancelApplies: true,
        readyAt: START,
        collectDeadlineAt: null,
        shippedAt: START,
        deliveredAt: null,
        carrier: 'Courier',
        trackingRef: `=TR${n}`,
        fleet: null,
        deliveryAttention: null,
        costOverCap: false,
        shipping: money(500n, currency),
        total: money(1500n, currency),
        refunded: money(0n, currency),
      }));
      refundRows = [];
      documentRows = [];

      const csv = await http()
        .get('/ordering/admin/shipments/export?columns=carrier,total&zone=UTC')
        .set(adminHeaders(VIEWER, 71));
      const xlsx = await http()
        .get('/ordering/admin/shipments/export?format=xlsx')
        .set(adminHeaders(VIEWER, 72))
        .buffer(true)
        .parse((res, done) => {
          const parts: Buffer[] = [];
          res.on('data', (part: Buffer) => parts.push(part));
          res.on('end', () => done(null, Buffer.concat(parts)));
        });
      const refunds = await http()
        .get('/ordering/admin/refunds/export')
        .set(adminHeaders(VIEWER, 73));
      const notes = await http()
        .get('/ordering/admin/documents/export?kind=credit-note')
        .set(adminHeaders(VIEWER, 74));
      const paged = await http()
        .get('/ordering/admin/shipments/export?page=2')
        .set(adminHeaders(VIEWER, 75));
      const tooMany = await http()
        .get(
          `/ordering/admin/refunds/export?ids=${Array.from({ length: 201 }, (_, n) =>
            id<'Refund'>(0xa000 + n),
          ).join(',')}`,
        )
        .set(adminHeaders(VIEWER, 76));
      const noKey = await http()
        .get('/ordering/admin/documents/export')
        .set(adminHeaders(NO_KEY, 77));
      const customerTries = await http()
        .get('/ordering/admin/shipments/export')
        .set({ 'x-market-id': code, ...panelHeaders(code, 'admin'), cookie: customer().cookie });

      expect(csv.status).toBe(200);
      expect(csv.headers['content-type']).toContain('text/csv');
      expect(csv.headers['content-disposition']).toMatch(
        /^attachment; filename="shipments-\d{4}-\d{2}-\d{2}\.csv"$/,
      );
      expect(csv.headers['cache-control']).toBe('no-store');
      expect(csv.headers['x-content-type-options']).toBe('nosniff');
      const lines = String(csv.text).replace('\uFEFF', '').split('\r\n').filter(Boolean);
      expect(lines[0]).toBe(
        'Order ID,Stage,Delivery problem,Carrier,Tracking reference,' +
          'Total (incl. tax),Total (incl. tax) currency',
      );
      // A typed reference that starts like a formula is defused.
      expect(lines[1]).toBe(
        `${id<'Order'>(0x6001)},shipped,,Courier,'=TR1,${currency === 'AUD' ? '15.00' : '1500'},${currency}`,
      );
      expect(lines).toHaveLength(3);
      expect(xlsx.status).toBe(200);
      expect(xlsx.headers['content-type']).toBe(XLSX_CONTENT_TYPE);
      expect(xlsx.headers['content-disposition']).toMatch(/filename="shipments-.*\.xlsx"$/);
      expect((xlsx.body as Buffer).subarray(0, 2).toString()).toBe('PK');
      expect(refunds.status).toBe(200);
      expect(refunds.headers['content-disposition']).toMatch(/filename="refunds-/);
      expect(notes.status).toBe(200);
      expect(notes.headers['content-disposition']).toMatch(/filename="credit-notes-/);
      expect(notes.headers['content-disposition']).not.toMatch(/invoice/i);
      expect(paged.status).toBe(400);
      expect(body(paged)).toMatchObject({ details: { fields: [{ path: 'page' }] } });
      expect(tooMany.status).toBe(413);
      expect(body(tooMany)).toMatchObject({ code: 'batch.too-large', details: { max: 200 } });
      expect(noKey.status).toBe(403);
      expect(customerTries.status).toBeGreaterThanOrEqual(401);
      expect(customerTries.status).toBeLessThanOrEqual(403);
      expect(
        logLines.filter((l) => l['msg'] === 'ordering.admin-export-shipments-route').length,
      ).toBeGreaterThanOrEqual(3);
    });

    it('writes customer name and email into an export only for an admin with the customer key', async () => {
      await seedAdmins();
      customer();
      const ORDERS_ONLY = id<'Account'>(0xa00b);
      const ordersOnlyRole = id<'Role'>(0xc0f3);
      fakes.seedRole({
        id: ordersOnlyRole,
        marketId: code as AccountState['marketId'],
        scope: 'platform',
        kind: 'custom',
        seedCode: null,
        seedVersion: null,
        sellerId: null,
        name: 'Orders, no customers',
        permissionKeys: ['ordering.order.view'],
        version: 1,
        createdAt: START,
      });
      seedAccount(ORDERS_ONLY, 'admin', 'admin11');
      fakes.seedAssignment({
        id: id<'RoleAssignment'>(0xe00b),
        marketId: code as AccountState['marketId'],
        accountId: ORDERS_ONLY,
        roleId: ordersOnlyRole,
        assignedByAccountId: null,
        assignedAt: START,
        version: 1,
      });
      shipmentRows = [
        {
          sellerOrderId: id<'SellerOrder'>(0x5001),
          reference: 'MP-0000-0000-1',
          orderId: id<'Order'>(0x6001),
          sellerId: SELLER,
          accountId: CUSTOMER,
          paidAt: START,
          deliveryMethod: 'instant',
          deliveryWindow: null,
          fulfilment: 'to-ship',
          acceptedAt: START,
          acceptBy: null,
          cancelledAt: null,
          cancelKind: null,
          rejectReason: null,
          autoCancelApplies: true,
          readyAt: null,
          collectDeadlineAt: null,
          shippedAt: null,
          deliveredAt: null,
          carrier: null,
          trackingRef: null,
          fleet: null,
          deliveryAttention: null,
          costOverCap: false,
          shipping: money(500n, currency),
          total: money(1500n, currency),
          refunded: money(0n, currency),
        },
      ];
      const route = '/ordering/admin/shipments/export?columns=customer';
      const withKey = await http().get(route).set(adminHeaders(VIEWER, 81));
      const withoutKey = await http().get(route).set(adminHeaders(ORDERS_ONLY, 82));

      const rowOf = (text: string) => text.replace('\uFEFF', '').split('\r\n').filter(Boolean)[1]!;
      expect([withKey.status, withoutKey.status]).toEqual([200, 200]);
      expect(rowOf(String(withKey.text))).toContain('c1@Example.com');
      expect(rowOf(String(withoutKey.text))).toBe(`${id<'Order'>(0x6001)},to-prepare,,,`);
    });

    it('gives a role with ordering.order.view the document of a paid order, and no other role', async () => {
      await seedAdmins();
      const orderId = body(await checkout(customer())).orderId;
      const route = `/ordering/admin/orders/${orderId}/document`;
      const unpaid = await http().get(route).set(adminHeaders(VIEWER, 31));
      const stored = orders.rows.get(orderId)!;
      orders.rows.set(orderId, { ...stored, status: 'confirmed', confirmedAt: START });
      const paid = await http().get(route).set(adminHeaders(VIEWER, 32));
      const noKey = await http().get(route).set(adminHeaders(NO_KEY, 33));

      expect(unpaid.status).toBe(409);
      expect(paid.status).toBe(200);
      expect(paid.headers['cache-control']).toBe('no-store');
      expect(paid.body).toMatchObject({
        kind: 'order-confirmation',
        documentNumber: null,
        orderId,
        tax: { amount: '318', currency },
      });
      expect(JSON.stringify(paid.body)).not.toMatch(/Rahman|Example Street/);
      expect(noKey.status).toBe(403);
    });

    it('gives a role with ordering.order.view the invoices of an order, and no other role', async () => {
      await seedAdmins();
      const ORDERS_ONLY = id<'Account'>(0xa00b);
      const ordersOnlyRole = id<'Role'>(0xc0f3);
      fakes.seedRole({
        id: ordersOnlyRole,
        marketId: code as AccountState['marketId'],
        scope: 'platform',
        kind: 'custom',
        seedCode: null,
        seedVersion: null,
        sellerId: null,
        name: 'Orders, no customers',
        permissionKeys: ['ordering.order.view'],
        version: 1,
        createdAt: START,
      });
      seedAccount(ORDERS_ONLY, 'admin', 'admin11');
      fakes.seedAssignment({
        id: id<'RoleAssignment'>(0xe00b),
        marketId: code as AccountState['marketId'],
        accountId: ORDERS_ONLY,
        roleId: ordersOnlyRole,
        assignedByAccountId: null,
        assignedAt: START,
        version: 1,
      });
      const orderId = body(await checkout(customer())).orderId;
      await issueInvoiceOf(orderId);
      const route = `/ordering/admin/orders/${orderId}/invoices`;
      const paid = await http().get(route).set(adminHeaders(ORDERS_ONLY, 34));
      expect(paid.status).toBe(200);
      // This role can see neither customers nor the business details of sellers.
      expect(paid.body).toMatchObject({
        invoices: [
          {
            documentNumber: 'INV-000001',
            seller: { legalName: null, storeName: 'Al Noor', taxNumber: null },
            buyer: { state: 'withheld', name: null },
            notes: [{ documentNumber: 'ADJ-000001' }],
          },
        ],
      });
      expect(JSON.stringify(paid.body)).not.toMatch(/Maryam|Pty Ltd|51 824/);
      // The yes of sellers (its key and its audit row: sellers' own specs) shows both.
      const details = jest
        .spyOn(SellersFacadeImplementation.prototype, 'reviewerBusinessDetails')
        .mockResolvedValue(ok({} as never));
      const named = await http().get(route).set(adminHeaders(ORDERS_ONLY, 37));
      expect(named.body).toMatchObject({
        invoices: [{ seller: { legalName: 'Al Noor Pty Ltd', taxNumber: { scheme: 'abn' } } }],
      });
      expect(details).toHaveBeenCalledTimes(1);
      details.mockRestore();
      expect((await http().get(route).set(adminHeaders(NO_KEY, 35))).status).toBe(403);
      const unknown = `/ordering/admin/orders/${id<'Order'>(0xbeef)}/invoices`;
      expect((await http().get(unknown).set(adminHeaders(VIEWER, 36))).status).toBe(404);
    });

    it('pages a customer’s refunds for ordering.order.view with customers.customers.view, and keeps the export behind the customers export key (phase 2b)', async () => {
      await seedAdmins();
      // A customer-page reader: the order view key and customers' view key (Viewer lacks the latter).
      const PAGE_READER = id<'Account'>(0xa00b);
      const PAGE_READER_ROLE = id<'Role'>(0xc0f3);
      fakes.seedRole({
        id: PAGE_READER_ROLE,
        marketId: code as AccountState['marketId'],
        scope: 'platform',
        kind: 'custom',
        seedCode: null,
        seedVersion: null,
        sellerId: null,
        name: 'Customer page reader',
        permissionKeys: ['ordering.order.view', 'customers.customers.view'],
        version: 1,
        createdAt: START,
      });
      seedAccount(PAGE_READER, 'admin', 'admin11');
      fakes.seedAssignment({
        id: id<'RoleAssignment'>(0xe00b),
        marketId: code as AccountState['marketId'],
        accountId: PAGE_READER,
        roleId: PAGE_READER_ROLE,
        assignedByAccountId: null,
        assignedAt: START,
        version: 1,
      });
      const route = `/ordering/admin/customers/${CUSTOMER}/refunds`;
      const csrf = (accountId: Id<'Account'>, n: number) => ({
        'x-market-id': code,
        ...panelHeaders(code, 'admin'),
        ...session(accountId, 'admin', n),
      });
      // The Viewer holds ordering.order.view but not customers.customers.view.
      const viewerOnly = await http().post(route).set(csrf(VIEWER, 46)).send({});
      expect(viewerOnly.status).toBe(403);
      const page = await http()
        .post(route)
        .set(csrf(PAGE_READER, 41))
        .send({ filters: { state: ['succeeded'] }, paging: 'pages' });
      expect(page.status).toBe(200);
      expect(page.headers['cache-control']).toBe('no-store');
      expect(page.body).toMatchObject({ items: [], total: 0, page: 1, paging: 'pages' });
      const noKey = await http().post(route).set(csrf(NO_KEY, 42)).send({});
      expect(noKey.status).toBe(403);
      const unknownField = await http()
        .post(route)
        .set(csrf(PAGE_READER, 43))
        .send({ accountId: 'x' });
      expect(unknownField.status).toBe(400);
      const noCsrf = await http().post(route).set(adminHeaders(PAGE_READER, 44)).send({});
      expect(noCsrf.status).toBe(403);
      // The reader holds no customers export key: the export is refused before any read.
      const exported = await http().post(`${route}/export`).set(csrf(PAGE_READER, 45)).send({});
      expect(exported.status).toBe(403);
    });

    it('refunds only for an admin with ordering.order.refund, and not while the Market switch is off', async () => {
      await seedAdmins();
      const rootRole = [...fakes.roles.values()].find(
        (r) => r.marketId === code && r.seedCode === 'platform-administrator',
      )!.id;
      seedAccount(REFUNDER, 'admin', 'admin9');
      fakes.seedAssignment({
        id: id<'RoleAssignment'>(0xe009),
        marketId: code as AccountState['marketId'],
        accountId: REFUNDER,
        roleId: rootRole,
        assignedByAccountId: null,
        assignedAt: START,
        version: 1,
      });
      const orderId = id<'Order'>(0xbe01);
      const route = `/ordering/admin/orders/${orderId}/seller-orders/${id<'SellerOrder'>(0xbe02)}/refunds`;
      const refundBody = {
        lines: [{ orderLineId: id<'OrderLine'>(0xbe03), quantity: 1 }],
        reason: 'damaged',
      };

      // A write: the session's CSRF token too.
      const writer = (accountId: Id<'Account'>, n: number) => ({
        'x-market-id': code,
        ...panelHeaders(code, 'admin'),
        ...session(accountId, 'admin', n),
      });
      const off = await http().post(route).set(writer(REFUNDER, 21)).send(refundBody);
      const noKey = await http().post(route).set(writer(VIEWER, 22)).send(refundBody);
      const noCsrf = await http().post(route).set(adminHeaders(REFUNDER, 24)).send(refundBody);
      const unknownField = await http()
        .post(route)
        .set(writer(REFUNDER, 23))
        .send({ ...refundBody, amount: '1' });

      // Off: nothing is read or sent to Stripe. On: the unknown seller order is not found.
      if (refundsOn) {
        expect(off.status).toBe(404);
        expect(off.body).toEqual({ statusCode: 404, code: 'ordering.seller-order-not-found' });
      } else {
        expect(off.status).toBe(409);
        expect(off.body).toEqual({ statusCode: 409, code: 'ordering.refund-disabled' });
      }
      expect(off.headers['cache-control']).toBe('no-store');
      expect(gateway.refunds).toHaveLength(0);
      expect(noKey.status).toBe(403);
      expect(noCsrf.body).toMatchObject({ code: 'request.csrf' });
      expect(unknownField.status).toBe(400);
    });

    /** The Platform Administrator (every key, the protected refund key included). */
    function seedRoot(accountId: Id<'Account'>, n: number) {
      const rootRole = [...fakes.roles.values()].find(
        (r) => r.marketId === code && r.seedCode === 'platform-administrator',
      )!.id;
      seedAccount(accountId, 'admin', `admin${n}`);
      fakes.seedAssignment({
        id: id<'RoleAssignment'>(0xe000 + n),
        marketId: code as AccountState['marketId'],
        accountId,
        roleId: rootRole,
        assignedByAccountId: null,
        assignedAt: START,
        version: 1,
      });
    }
    const writer = (accountId: Id<'Account'>, n: number) => ({
      'x-market-id': code,
      ...panelHeaders(code, 'admin'),
      ...session(accountId, 'admin', n),
    });

    it('cancels only for an admin with ordering.order.refund, and not while the Market switch is off', async () => {
      await seedAdmins();
      seedRoot(REFUNDER, 9);
      const route = `/ordering/admin/orders/${id<'Order'>(0xbe11)}/cancel`;
      const body = { reason: 'other' };

      const off = await http().post(route).set(writer(REFUNDER, 31)).send(body);
      const noKey = await http().post(route).set(writer(VIEWER, 32)).send(body);
      const noCsrf = await http().post(route).set(adminHeaders(REFUNDER, 34)).send(body);
      const unknownField = await http()
        .post(route)
        .set(writer(REFUNDER, 33))
        .send({ ...body, lines: [] });

      if (refundsOn) {
        expect(off.status).toBe(404);
        expect(off.body).toEqual({ statusCode: 404, code: 'ordering.order-not-found' });
      } else {
        expect(off.status).toBe(409);
        expect(off.body).toEqual({ statusCode: 409, code: 'ordering.refund-disabled' });
      }
      expect(off.headers['cache-control']).toBe('no-store');
      expect(gateway.refunds).toHaveLength(0);
      expect(noKey.status).toBe(403);
      expect(noCsrf.body).toMatchObject({ code: 'request.csrf' });
      expect(unknownField.status).toBe(400);
    });

    it('reads notes with ordering.order.view, writes them only with ordering.order.note', async () => {
      await seedAdmins();
      const WRITER = id<'Account'>(0xa00a);
      seedRoot(WRITER, 10);
      const orderId = id<'Order'>(0xbe21);
      notes.orders.set(orderId, id<'Account'>(0xc0de));
      const route = `/ordering/admin/orders/${orderId}/notes`;

      const written = await http()
        .post(route)
        .set(writer(WRITER, 41))
        .send({ body: 'Customer called <b>twice</b>' });
      const viewerWrites = await http().post(route).set(writer(VIEWER, 42)).send({ body: 'x' });
      const empty = await http().post(route).set(writer(WRITER, 43)).send({ body: '  ' });
      const extra = await http().post(route).set(writer(WRITER, 44)).send({ body: 'x', pin: true });
      const viewerReads = await http().get(route).set(adminHeaders(VIEWER, 45));
      const noKeyReads = await http().get(route).set(adminHeaders(NO_KEY, 46));
      const unknown = await http()
        .get(`/ordering/admin/orders/${id<'Order'>(0xbe22)}/notes`)
        .set(adminHeaders(VIEWER, 47));

      expect(written.status).toBe(201);
      expect(written.headers['cache-control']).toBe('no-store');
      expect(written.body).toMatchObject({
        body: 'Customer called <b>twice</b>',
        authorAccountId: WRITER,
        byYou: true,
      });
      expect(notes.rows[0]!.bodySealed).not.toContain('twice');
      expect(viewerWrites.status).toBe(403);
      expect(empty.body).toMatchObject({
        code: 'validation.failed',
        details: { fields: [{ path: 'body', code: 'required' }] },
      });
      expect(extra.status).toBe(400);
      expect(viewerReads.status).toBe(200);
      expect(viewerReads.body).toEqual({
        notes: [{ ...written.body, byYou: false }],
      });
      expect(noKeyReads.status).toBe(403);
      expect(unknown.status).toBe(404);
    });

    const LIMITS_ACTION = 'ordering.refund-limits.change';
    /** A fresh step-up proof of the admin session n for a refund-limit change. */
    const proveLimits = (n: number) =>
      fakes.stepUpProofs.set(`${code}|${id<'Session'>(0xf100 + n)}|${LIMITS_ACTION}`, clock.now());

    it('asks a fresh two-step code before any refund-limit change, saving nothing without one (BUG-006)', async () => {
      await seedStepUpAdmin();
      const seller = id<'Seller'>(0xbe11);
      const base = '/ordering/admin/refund-limits';
      const body = { maxCount: 3, maxAmount: '5000', expectedVersion: 0 };

      const noCodeDefault = await http().put(base).set(writer(REFUNDER, 50)).send(body);
      const noCodeOwn = await http()
        .put(`${base}/sellers/${seller}`)
        .set(writer(REFUNDER, 51))
        .send(body);
      // A proof for another action does not count.
      fakes.stepUpProofs.set(
        `${code}|${id<'Session'>(0xf100 + 52)}|${SHIP_TO_ACTION}`,
        clock.now(),
      );
      const otherAction = await http().put(base).set(writer(REFUNDER, 52)).send(body);
      const unchanged = await http().get(base).set(adminHeaders(REFUNDER, 53));
      proveLimits(54);
      const saved = await http().put(base).set(writer(REFUNDER, 54)).send(body);
      // The proof is spent: the same session must verify again for the next change.
      const again = await http()
        .put(base)
        .set(writer(REFUNDER, 54))
        .send({ ...body, maxCount: 4, expectedVersion: 1 });
      proveLimits(55);
      await http().put(`${base}/sellers/${seller}`).set(writer(REFUNDER, 55)).send(body);
      const removeNoCode = await http()
        .delete(`${base}/sellers/${seller}?expectedVersion=1`)
        .set(writer(REFUNDER, 56));

      const required = {
        statusCode: 403,
        code: 'second-factor.required',
        details: { actionKey: LIMITS_ACTION },
      };
      expect(noCodeDefault.status).toBe(403);
      expect(noCodeDefault.body).toEqual(required);
      expect(noCodeOwn.body).toEqual(required);
      expect(otherAction.body).toEqual(required);
      expect(unchanged.body).toMatchObject({ marketDefault: null, inForce: 'none' });
      expect(saved.status).toBe(200);
      expect(saved.body).toMatchObject({ marketDefault: { maxCount: 3, version: 1 } });
      expect(again.body).toEqual(required);
      expect(removeNoCode.body).toEqual(required);
      expect(audit.rows.map((r) => r.action)).toEqual([
        'ordering.refund-limit.set',
        'ordering.refund-limit.set',
      ]);
    });

    it('lets an admin with the refund-limit keys set the default and a seller’s own cap, audited', async () => {
      await seedStepUpAdmin();
      const seller = id<'Seller'>(0xbe10);
      const base = '/ordering/admin/refund-limits';

      const none = await http().get(`${base}?sellerId=${seller}`).set(adminHeaders(REFUNDER, 40));
      proveLimits(41);
      const setDefault = await http()
        .put(base)
        .set(writer(REFUNDER, 41))
        .send({ maxCount: 20, maxAmount: '50000', expectedVersion: 0 });
      proveLimits(42);
      const setOwn = await http()
        .put(`${base}/sellers/${seller}`)
        .set(writer(REFUNDER, 42))
        .send({ maxCount: 5, maxAmount: '10000', expectedVersion: 0 });
      proveLimits(43);
      const stale = await http()
        .put(`${base}/sellers/${seller}`)
        .set(writer(REFUNDER, 43))
        .send({ maxCount: 6, maxAmount: '10000', expectedVersion: 0 });
      const viewerSet = await http()
        .put(base)
        .set(writer(VIEWER, 44))
        .send({ maxCount: 1, maxAmount: '1', expectedVersion: 1 });
      proveLimits(45);
      const badBody = await http()
        .put(base)
        .set(writer(REFUNDER, 45))
        .send({ maxCount: 0, maxAmount: 5, expectedVersion: 1, extra: true });
      proveLimits(46);
      const removed = await http()
        .delete(`${base}/sellers/${seller}?expectedVersion=1`)
        .set(writer(REFUNDER, 46));
      proveLimits(47);
      const removedAgain = await http()
        .delete(`${base}/sellers/${seller}?expectedVersion=1`)
        .set(writer(REFUNDER, 47));
      const noKey = await http().get(base).set(adminHeaders(NO_KEY, 48));

      expect(none.status).toBe(200);
      expect(none.headers['cache-control']).toBe('no-store');
      expect(none.body).toEqual({
        currency,
        marketDefault: null,
        sellerId: seller,
        own: null,
        inForce: 'none',
      });
      expect(setDefault.status).toBe(200);
      expect(setDefault.body).toMatchObject({
        marketDefault: { maxCount: 20, maxAmount: { amount: '50000', currency }, version: 1 },
        inForce: 'market',
      });
      expect(setOwn.body).toMatchObject({
        sellerId: seller,
        own: { maxCount: 5, maxAmount: { amount: '10000', currency }, version: 1 },
        marketDefault: { maxCount: 20 },
        inForce: 'own',
      });
      expect(stale.status).toBe(409);
      expect(stale.body).toEqual({ statusCode: 409, code: 'conflict.retry' });
      expect(viewerSet.status).toBe(403);
      expect(badBody.status).toBe(400);
      expect(removed.status).toBe(200);
      expect(removed.body).toMatchObject({ own: null, inForce: 'market' });
      expect(removedAgain.status).toBe(404);
      expect(removedAgain.body).toEqual({
        statusCode: 404,
        code: 'ordering.refund-limit-not-found',
      });
      expect(noKey.status).toBe(403);
      expect(audit.rows.map((r) => r.action)).toEqual([
        'ordering.refund-limit.set',
        'ordering.refund-limit.set',
        'ordering.refund-limit.removed',
      ]);
    });

    const SHIP_TO_ACTION = 'ordering.ship-to-retention.change';
    /** The root admin with an active second factor (an admin step-up action always asks for a code). */
    async function seedStepUpAdmin() {
      await seedAdmins();
      seedRoot(REFUNDER, 9);
      fakes.factors.set(REFUNDER, {
        id: id<'SecondFactor'>(0xf309),
        marketId: code as AccountState['marketId'],
        accountId: REFUNDER,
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
    /** A fresh step-up proof of the admin session n for the ship-to retention change. */
    const proveShipTo = (n: number) =>
      fakes.stepUpProofs.set(`${code}|${id<'Session'>(0xf100 + n)}|${SHIP_TO_ACTION}`, clock.now());

    it('lets only an admin with ordering.ship-to-retention.manage and a fresh code set the ship-to retention', async () => {
      await seedStepUpAdmin();
      const ACTION = SHIP_TO_ACTION;
      const prove = proveShipTo;
      const base = '/ordering/admin/ship-to-retention';
      const body = { enabled: true, months: 24, expectedVersion: 0 };

      const initial = await http().get(base).set(adminHeaders(VIEWER, 60));
      const noCode = await http().put(base).set(writer(REFUNDER, 61)).send(body);
      prove(62);
      const saved = await http().put(base).set(writer(REFUNDER, 62)).send(body);
      prove(63);
      const stale = await http().put(base).set(writer(REFUNDER, 63)).send(body);
      const invalid: number[] = [];
      for (const [n, months] of [
        [64, 0],
        [65, 121],
        [66, 2.5],
      ] as const) {
        prove(n);
        invalid.push(
          (
            await http()
              .put(base)
              .set(writer(REFUNDER, n))
              .send({ ...body, months, expectedVersion: 1 })
          ).status,
        );
      }
      prove(67);
      const unknownField = await http()
        .put(base)
        .set(writer(REFUNDER, 67))
        .send({ ...body, expectedVersion: 1, purgeNow: true });
      const viewerSet = await http()
        .put(base)
        .set(writer(VIEWER, 68))
        .send({ ...body, expectedVersion: 1 });
      const noKey = await http().get(base).set(adminHeaders(NO_KEY, 69));
      const anonymous = await http().get(base).set({ 'x-market-id': code });
      const after = await http().get(base).set(adminHeaders(VIEWER, 70));

      expect(initial.status).toBe(200);
      expect(initial.headers['cache-control']).toBe('no-store');
      expect(initial.body).toEqual({
        enabled: false,
        months: 24,
        version: 0,
        updatedAt: null,
        updatedBy: null,
      });
      expect(noCode.status).toBe(403);
      expect(noCode.body).toEqual({
        statusCode: 403,
        code: 'second-factor.required',
        details: { actionKey: ACTION },
      });
      expect(saved.status).toBe(200);
      expect(saved.body).toEqual({
        enabled: true,
        months: 24,
        version: 1,
        updatedAt: clock.now().toString(),
        updatedBy: REFUNDER,
      });
      expect(stale.status).toBe(409);
      expect(stale.body).toEqual({ statusCode: 409, code: 'conflict.retry' });
      expect(invalid).toEqual([400, 400, 400]);
      expect(unknownField.status).toBe(400);
      expect(viewerSet.status).toBe(403);
      expect(noKey.status).toBe(403);
      expect(anonymous.status).toBe(401);
      expect(after.body).toMatchObject({ enabled: true, months: 24, version: 1 });
      expect(audit.rows.map((r) => r.action)).toEqual(['ordering.ship-to-retention.changed']);
      expect(
        logLines.some(
          (l) =>
            l.msg === 'ordering.admin-set-ship-to-retention-route' &&
            l.outcome === 'saved' &&
            typeof l.correlationId === 'string',
        ),
      ).toBe(true);
    });

    it('lets only an admin with ordering.payment-window.manage and a code for the change set the payment time limit', async () => {
      await seedStepUpAdmin();
      const ACTION = 'ordering.payment-window.change';
      const base = '/ordering/admin/payment-window';
      const body = { minutes: 45, reason: 'Bank checks take longer', expectedVersion: 0 };
      const prove = (n: number, subject: string) => {
        const key = `${code}|${id<'Session'>(0xf100 + n)}|${ACTION}`;
        fakes.stepUpProofs.set(key, clock.now());
        fakes.stepUpSubjects.set(key, subject);
      };
      const put = (admin: Id<'Account'>, n: number, change: object = {}) =>
        http()
          .put(base)
          .set(writer(admin, n))
          .send({ ...body, ...change });

      const initial = await http().get(base).set(adminHeaders(REFUNDER, 80));
      const noCode = await put(REFUNDER, 81);
      prove(82, '20:0');
      const otherChange = await put(REFUNDER, 82);
      prove(83, '45:0');
      const saved = await put(REFUNDER, 83);
      const stale = await put(REFUNDER, 84, { minutes: 20 });
      const tooLong = await put(REFUNDER, 85, { minutes: 61, expectedVersion: 1 });
      const stray = await put(REFUNDER, 86, { expectedVersion: 1, payBy: 'later' });
      const viewer = await put(VIEWER, 87, { minutes: 20, expectedVersion: 1 });
      const viewerRead = await http().get(base).set(adminHeaders(VIEWER, 88));

      expect(initial.headers['cache-control']).toBe('no-store');
      expect(initial.body).toEqual({
        minutes: 30,
        version: 0,
        minMinutes: 10,
        maxMinutes: 60,
        reason: null,
        stockHoldMinutes: expect.any(Number) as number,
        lastChanged: null,
      });
      for (const refused of [noCode, otherChange]) {
        expect(refused.body).toEqual({
          statusCode: 403,
          code: 'second-factor.required',
          details: { actionKey: ACTION },
        });
      }
      expect(saved.status).toBe(200);
      expect(saved.body).toMatchObject({ minutes: 45, version: 1, reason: body.reason });
      expect(stale.body).toEqual({ statusCode: 409, code: 'conflict.retry' });
      expect([tooLong.status, stray.status, viewer.status]).toEqual([400, 400, 403]);
      // A protected key: no default role reads it.
      expect(viewerRead.status).toBe(403);
      expect(audit.rows.map((r) => r.action)).toEqual(['ordering.payment-window.changed']);
    });

    it('answers a stale expectedVersion with 409 conflict.retry and months 0 with 400, saving nothing', async () => {
      await seedStepUpAdmin();
      const base = '/ordering/admin/ship-to-retention';
      proveShipTo(71);
      const first = await http()
        .put(base)
        .set(writer(REFUNDER, 71))
        .send({ enabled: false, months: 36, expectedVersion: 0 });
      proveShipTo(72);
      const stale = await http()
        .put(base)
        .set(writer(REFUNDER, 72))
        .send({ enabled: true, months: 12, expectedVersion: 0 });
      proveShipTo(73);
      const zero = await http()
        .put(base)
        .set(writer(REFUNDER, 73))
        .send({ enabled: true, months: 0, expectedVersion: 1 });
      const after = await http().get(base).set(adminHeaders(VIEWER, 74));

      expect(first.status).toBe(200);
      expect(stale.status).toBe(409);
      expect(stale.body).toEqual({ statusCode: 409, code: 'conflict.retry' });
      expect(zero.status).toBe(400);
      expect(zero.body).toEqual({
        statusCode: 400,
        code: 'validation.failed',
        details: { fields: [{ path: 'months', code: 'range' }] },
      });
      expect(after.body).toMatchObject({ enabled: false, months: 36, version: 1 });
      expect(audit.rows.map((r) => r.action)).toEqual(['ordering.ship-to-retention.changed']);
    });
  });
});
