import { MarketCommissionReader } from '../../src/modules/commission-payouts/application/market-commission-reader';
import { PrismaCommissionDocumentRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-commission-document.repository';
import { PrismaMarketCommissionRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-market-commission.repository';
import {
  FakeOrderGoods,
  FakeOrderProducts,
  FakePromotions,
} from '../support/ordering-promotions-fakes';
import {
  testAreas,
  testAcceptance,
  testPaymentWindow,
  testPickupDays,
} from '../support/ordering-policy';
import { FakeStepUp } from '../support/reviews-fakes';
import { money, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, PendingEvent } from '@mondapac/shared-kernel';
import {
  FixedClock,
  testAuthenticatedActor,
  testCallContext,
} from '@mondapac/shared-kernel/testing';
import { Client } from 'pg';
import type { OrderingDependencies } from '../../src/modules/ordering/application/checkout-flow';
import {
  adminRefund,
  sellerUnavailableRefund,
} from '../../src/modules/ordering/application/refund-flow';
import {
  removeRefundLimit,
  setRefundLimit,
  viewRefundLimits,
} from '../../src/modules/ordering/application/refund-limits-flow';
import { AdminCustomerRefunds } from '../../src/modules/ordering/application/use-cases/admin-customer-refunds.use-case';
import { AdminCustomerRefundsList } from '../../src/modules/ordering/application/use-cases/admin-customer-refunds-list.use-case';
import { AdminRefundOrder } from '../../src/modules/ordering/application/use-cases/admin-refund-order.use-case';
import { SellerMarkUnavailable } from '../../src/modules/ordering/application/use-cases/seller-mark-unavailable.use-case';
import { SellerRejectOrder } from '../../src/modules/ordering/application/use-cases/seller-reject-order.use-case';
import { CustomerCancelSellerOrder } from '../../src/modules/ordering/application/use-cases/customer-cancel-seller-order.use-case';
import { SellerAcceptOrder } from '../../src/modules/ordering/application/use-cases/seller-accept-order.use-case';
import { RemindUnansweredOrders } from '../../src/modules/ordering/application/use-cases/remind-unanswered-orders.use-case';
import { ExpireUnansweredOrders } from '../../src/modules/ordering/application/use-cases/expire-unanswered-orders.use-case';
import {
  cancelOverdueSellerOrder,
  cancelUncollectedPickup,
  expireUnansweredSellerOrder,
} from '../../src/modules/ordering/application/part-cancel-flow';
import { CancelUncollectedPickups } from '../../src/modules/ordering/application/use-cases/cancel-uncollected-pickups.use-case';
import { SellerConfirmPickup } from '../../src/modules/ordering/application/use-cases/seller-confirm-pickup.use-case';
import { CancelUnreadyOrders } from '../../src/modules/ordering/application/use-cases/cancel-unready-orders.use-case';
import type { CalculateTax } from '../../src/modules/tax/application/use-cases/calculate-tax.use-case';
import type { CategoryRates } from '../../src/modules/tax/application/use-cases/category-rates.use-case';
import { ReverseRefundTax } from '../../src/modules/tax/application/use-cases/reverse-refund-tax.use-case';
import { ReverseRefundTaxForSystem } from '../../src/modules/tax/application/use-cases/reverse-refund-tax-for-system.use-case';
import { TaxFacadeImplementation } from '../../src/modules/tax/presentation/tax.facade';
import type { AcceptanceRules } from '../../src/modules/ordering/domain/acceptance';
import type { AdminNoteDependencies } from '../../src/modules/ordering/application/admin-note-flow';
import { AdminAddOrderNote } from '../../src/modules/ordering/application/use-cases/admin-add-order-note.use-case';
import { AdminListOrderNotes } from '../../src/modules/ordering/application/use-cases/admin-list-order-notes.use-case';
import { PrismaMoneyCheckReader } from '../../src/modules/ordering/infrastructure/prisma-money-check.reader';
import { PrismaAdminOrderNoteRepository } from '../../src/modules/ordering/infrastructure/prisma-admin-order-notes';
import type { SellerNoteDependencies } from '../../src/modules/ordering/application/seller-note-flow';
import { SellerAddOrderNote } from '../../src/modules/ordering/application/use-cases/seller-add-order-note.use-case';
import { SellerListOrderNotes } from '../../src/modules/ordering/application/use-cases/seller-list-order-notes.use-case';
import { AdminViewOrderActivity } from '../../src/modules/ordering/application/use-cases/admin-view-order-activity.use-case';
import { SellerViewOrderActivity } from '../../src/modules/ordering/application/use-cases/seller-view-order-activity.use-case';
import { PrismaSellerOrderNoteRepository } from '../../src/modules/ordering/infrastructure/prisma-seller-order-notes';
import { AdminCancelOrder } from '../../src/modules/ordering/application/use-cases/admin-cancel-order.use-case';
import { AdminViewOrder } from '../../src/modules/ordering/application/use-cases/admin-view-order.use-case';
import { SellerMarkOrderReady } from '../../src/modules/ordering/application/use-cases/seller-mark-order-ready.use-case';
import { RecordShipments } from '../../src/modules/ordering/application/use-cases/record-shipments.use-case';
import type { CommissionPayoutsDependencies } from '../../src/modules/commission-payouts/application/commission-payouts-dependencies';
import { RecordRefund } from '../../src/modules/commission-payouts/application/use-cases/record-refund.use-case';
import { RecordSellerOrderPaid } from '../../src/modules/commission-payouts/application/use-cases/record-seller-order-paid.use-case';
import { totalsOf, type LedgerKind } from '../../src/modules/commission-payouts/domain/ledger';
import { PayoutTermsResolver } from '../../src/modules/commission-payouts/application/payout-terms-resolver';
import { ConfigPayoutTermsPolicy } from '../../src/modules/commission-payouts/infrastructure/config-payout-terms-policy';
import { PrismaEligibilityAnchorRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-eligibility-anchor.repository';
import { PrismaPayoutHoldRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-payout-hold.repository';
import { PrismaPayoutCursorRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-payout-cursor.repository';
import { PrismaSellerSettingRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-seller-setting.repository';
import { ConfigCommissionPolicy } from '../../src/modules/commission-payouts/infrastructure/config-commission-policy';
import { PrismaCommissionRewardRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-commission-reward.repository';
import { PrismaLedgerRepository } from '../../src/modules/commission-payouts/infrastructure/prisma-ledger.repository';
import { RecordLedger } from '../../src/modules/ordering/application/use-cases/record-ledger.use-case';
import { RecordRefundLedger } from '../../src/modules/ordering/application/use-cases/record-refund-ledger.use-case';
import { DeliveredPaidGoodsQuery } from '../../src/modules/ordering/application/use-cases/delivered-paid-goods.use-case';
import { DeliveredSellerOrderFactsQuery } from '../../src/modules/ordering/application/use-cases/delivered-seller-order-facts.use-case';
import type { DeliveredPaidGoodsCursor } from '../../src/modules/ordering/domain/paid-goods';
import { CustomerAudienceFactsQuery } from '../../src/modules/ordering/application/use-cases/customer-audience-facts.use-case';
import { CustomerSellerStatsQuery } from '../../src/modules/ordering/application/use-cases/customer-seller-stats.use-case';
import { SellerCustomerOrdersQuery } from '../../src/modules/ordering/application/use-cases/seller-customer-orders.use-case';
import { ConfirmPayment } from '../../src/modules/ordering/application/use-cases/confirm-payment.use-case';
import { SettleRefunds } from '../../src/modules/ordering/application/use-cases/settle-refunds.use-case';
import { LOSS_BEARERS, LOSS_REASON_CODES } from '../../src/modules/ordering/domain/reason-codes';
import { REFUND_REASONS } from '../../src/modules/ordering/domain/refund';
import { ORDERING_AUDIT_ACTIONS } from '../../src/modules/ordering/domain/audit';
import type { OrderState } from '../../src/modules/ordering/domain/order';
import { ConfigOrderingPolicy } from '../../src/modules/ordering/infrastructure/config-ordering-policy';
import { PrismaOrderRepository } from '../../src/modules/ordering/infrastructure/prisma-order.repository';
import { PrismaPickupCodeRepository } from '../../src/modules/ordering/infrastructure/prisma-pickup-code.repository';
import { PrismaRefundRepository } from '../../src/modules/ordering/infrastructure/prisma-refund.repository';
import { PrismaCustomerPaymentsReader } from '../../src/modules/ordering/infrastructure/prisma-customer-payments.reader';
import { AuditActionCatalogue } from '../../src/platform/audit/audit-action-catalogue';
import type { AuditWriter } from '../../src/platform/audit/audit-writer';
import { createUseCaseGate } from '../../src/platform/authz/use-case-gate';
import { NO_PERMISSION_KEYS } from '../../src/platform/events/outbox-writer';
import { UuidV7IdGenerator } from '../../src/platform/ids/uuid-v7-id-generator';
import { loadMarketConfigs } from '../../src/platform/market-config/market-config';
import { MarketRegistry } from '../../src/platform/market-config/market-registry';
import { PersistenceModule } from '../../src/platform/persistence/persistence.module';
import {
  FakeCreditGuard,
  FakeOrderWallet,
  AllowAllDeliveryMethods,
  FakeAdminNoteCipher,
  FakeCart,
  FakeCommission,
  FakeCommissionRewards,
  FakeCustomers,
  FakeGateway,
  FakeInventory,
  FakeLabels,
  FakeShipping,
  FakeShipToCipher,
  FakeTax,
  FakePlatformDiscountTax,
  FakeTaxCategories,
  FakeAttemptLimits,
  FakePickupVault,
  FakeSellerZones,
  FakeStoreSchedules,
  FakeReferences,
  testReference,
  FakeOrderSources,
} from '../support/ordering-fakes';
import { TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS, TEST_MARKETS } from '../support/test-config';
import { createPersistence, marketOf, type Persistence } from './persistence-support';
import {
  shipmentStage,
  type ShipmentListFilter,
} from '../../src/modules/ordering/domain/admin-shipment-list';
import { PrismaAdminShipmentListReader } from '../../src/modules/ordering/infrastructure/prisma-admin-shipment-list.reader';

import { migrationDatabaseUrl, orderingRefundsTestDatabaseUrl } from './test-database';
import { FixedServiceAreaReader } from '../../src/platform/market-config/service-area-reader';
import { FakeTaxTopics } from '../support/fake-tax-topics';
import {
  FakeCommissionCategories,
  MemoryOfferCategories,
} from '../support/commission-payouts-fakes';
import { FakeCommissionTax } from '../support/fake-commission-tax';

const NO_SHIPMENT_FILTER: ShipmentListFilter = {
  ids: null,
  stage: null,
  reference: null,
  trackingRef: null,
  deliveryMethod: null,
  attention: null,
  cancelKind: null,
  fleet: null,
  sellerId: null,
  paidFrom: null,
  paidTo: null,
  shippedFrom: null,
  shippedTo: null,
  parties: null,
};

// Refunds of a paid seller order by an admin on PostgreSQL, as the application role, for both
// Market fixtures (tax step 3): off by the Market switch until it is turned on; the refund is
// written (and audited) before Stripe is called and settles succeeded (with a credit note) only on
// Stripe's `succeeded`, failed (the refunded sum goes back down), or pending (the worker reads a
// refund Stripe made back by id, and retries an unanswered one with the same key); the tax
// reversed sums exactly to the frozen tax; nothing is ever refunded past what was taken; and the
// database refuses what the app must never do: change amounts, touch a credit note, re-open a
// settled refund, or move the refunded sum away from its refunds.

const T0 = Temporal.Instant.from('2026-10-19T10:00:00Z');
const markets = new MarketRegistry(loadMarketConfigs(TEST_MARKET_CONFIG_DIRS, TEST_MARKET_IDS));

/**
 * The Market configuration with `tax.refundCredit.enabled` turned on in every test Market (AU has
 * it on since 30 Nov 2026; the ZZ fixture keeps it off).
 */
class RefundsOn extends ConfigOrderingPolicy {
  override refundsEnabled(): boolean {
    return true;
  }
}

/** The same with the switch off in every test Market. */
class RefundsOff extends ConfigOrderingPolicy {
  override refundsEnabled(): boolean {
    return false;
  }
}

describe.each(TEST_MARKETS)('refunds in market %s (database)', (code) => {
  const market = marketOf(code);
  const inclusive = code === 'AU';
  const currency = inclusive ? 'AUD' : 'JPY';
  const clock = new FixedClock(T0);
  const ids = new UuidV7IdGenerator(clock);
  const gate = createUseCaseGate(markets, { check: () => Promise.resolve({ allowed: true }) });
  let db: Persistence;
  let sql: Client;
  let gateway: FakeGateway;
  let deps: OrderingDependencies;
  /** The refund-limit changes spend an admin two-step code (BUG-006): always fresh here. */
  const limitDeps = () => ({ ...deps, stepUp: new FakeStepUp() });
  /**
   * The real tax facade over this file's real gate, as the worker wires it: the automatic cancels
   * (expired, not ready, not collected) call it as the system actor (ops batch 2 found every one
   * refused, `ordering.refund-tax-unavailable`, while the fake let them through).
   */
  const realTax = () =>
    new TaxFacadeImplementation(
      {} as CalculateTax,
      new ReverseRefundTax(gate),
      {} as CategoryRates,
      new ReverseRefundTaxForSystem(gate),
    );
  let commission: FakeCommission;
  let admin: CallContext;
  let system: CallContext;
  let audit: AuditWriter;
  /** The admin in a Login as Seller session: refused by every money and note flow. */
  const actingAsAdmin = () =>
    ({
      ...admin,
      actor: { ...admin.actor, actingAs: { accountId: ids.next<'Account'>(), sellerId: null } },
    }) as unknown as CallContext;
  /** An admin of the other test Market, holding an id of this one. */
  const otherMarketAdmin = () => {
    const elsewhere = marketOf(TEST_MARKETS.find((other) => other !== code)!);
    return testCallContext(
      elsewhere,
      testAuthenticatedActor(elsewhere, {
        population: 'admin',
        accountId: ids.next<'Account'>(),
        sessionId: ids.next<'Session'>(),
        sellerId: null,
      }),
    );
  };

  beforeAll(async () => {
    db = createPersistence({ databaseUrl: orderingRefundsTestDatabaseUrl() });
    sql = new Client({ connectionString: orderingRefundsTestDatabaseUrl() });
    await sql.connect();
    admin = testCallContext(
      market,
      testAuthenticatedActor(market, {
        population: 'admin',
        accountId: ids.next<'Account'>(),
        sessionId: ids.next<'Session'>(),
        sellerId: null,
      }),
    );
    system = testCallContext(market, 'system');
    const catalogue = new AuditActionCatalogue();
    catalogue.register('ordering', ORDERING_AUDIT_ACTIONS);
    catalogue.seal();
    audit = PersistenceModule.auditWriterFor('ordering').useFactory(
      catalogue,
      ids,
      clock,
      NO_PERMISSION_KEYS,
    ) as AuditWriter;
  });
  afterAll(async () => {
    await db.close();
    await sql.end();
  });
  /**
   * The seller orders this file created. The ledger steps (`RecordLedger`, `RecordRefundLedger`)
   * work through a Market-wide queue, and other spec files write paid seller orders and refunds
   * into the same database at the same time: unscoped, a step here would record (or count a
   * refusal on) another file's rows, and another file could find its own queued row already taken.
   */
  const owned = new Set<string>();
  /** Larger than every queue a run builds, so filtering after the read drops none of ours. */
  const QUEUE_SCAN = 100_000;
  /** The two repositories, with their ledger queues narrowed to `owned`, in the same order. */
  const ownLedgerQueues = (orders: PrismaOrderRepository, refunds: PrismaRefundRepository) => {
    const ownOrders = Object.create(orders) as PrismaOrderRepository;
    ownOrders.findUnrecordedLedger = async (m, limit) =>
      (await orders.findUnrecordedLedger(m, QUEUE_SCAN))
        .filter((r) => owned.has(r.sellerOrder.id))
        .slice(0, limit);
    const ownRefunds = Object.create(refunds) as PrismaRefundRepository;
    ownRefunds.findUnrecordedLedger = async (m, limit) =>
      (await refunds.findUnrecordedLedger(m, QUEUE_SCAN))
        .filter((r) => owned.has(r.refund.sellerOrderId))
        .slice(0, limit);
    return { orders: ownOrders, refunds: ownRefunds };
  };
  beforeEach(() => {
    gateway = new FakeGateway();
    commission = new FakeCommission();
    deps = {
      unitOfWork: db.unitOfWork,
      ...ownLedgerQueues(
        new PrismaOrderRepository(db.service),
        new PrismaRefundRepository(db.service),
      ),
      gateway,
      wallet: new FakeOrderWallet(),
      identity: new FakeCreditGuard(),
      policy: new RefundsOn(
        markets,
        new FixedServiceAreaReader(testAreas),
        testAcceptance,
        testPickupDays(markets),
        testPaymentWindow,
      ),
      cart: new FakeCart(),
      customers: new FakeCustomers(),
      shipTo: new FakeShipToCipher(),
      inventory: new FakeInventory(),
      shipping: new FakeShipping(),
      commission,
      commissionRewards: new FakeCommissionRewards(),
      tax: new FakeTax(),
      taxCategories: new FakeTaxCategories('taxable'),
      platformDiscountTax: new FakePlatformDiscountTax(),
      products: new FakeOrderProducts(),
      goods: new FakeOrderGoods(),
      orderSources: new FakeOrderSources(),
      promotions: new FakePromotions(),
      outbox: { append: () => Promise.resolve() },
      audit,
      ids,
      clock,
      labels: new FakeLabels(),
      deliveryMethods: new AllowAllDeliveryMethods(),
      pickupCodes: new PrismaPickupCodeRepository(db.service),
      pickupVault: new FakePickupVault(),
      sellerZones: new FakeSellerZones(),
      storeSchedules: new FakeStoreSchedules(),
      references: new FakeReferences(),
      attempts: new FakeAttemptLimits(),
    };
  });

  // AU: 3 × 11.00 with 3.00 GST inside, delivery 5.50 with 0.50 inside (total 38.50).
  // ZZ: 3 × 1000 with 451 tax on top, delivery 500 with 75 on top (total 4026).
  const unit = 1100n;
  const lineTax = inclusive ? 300n : 451n;
  const shipping = inclusive ? 550n : 500n;
  const shippingTax = inclusive ? 50n : 75n;
  const total = inclusive ? 3300n + 550n : 3300n + 451n + 500n + 75n;

  interface PartOptions {
    readonly sellerId?: Id<'Seller'>;
    /** The discounts the order was placed with (package T2): the seller funds the line's. */
    readonly discounts?: { readonly line: bigint; readonly shipping: bigint };
    /** The buyer's delivery method (seller accept flow part B2 tests pickups). */
    readonly deliveryMethod?: 'instant' | 'pickup';
    /** The platform's carrier delivers: the part keeps the delivery quote it was charged by. */
    readonly courier?: boolean;
    /** The delivery fee before its discount; the file's own fee unless given. */
    readonly fee?: { readonly amount: bigint; readonly tax: bigint };
    /** The line's tax; the file's own unless given. */
    readonly tax?: bigint;
  }

  /** One seller's part of an order: one line of three units. */
  const partOf = (position: number, options: PartOptions) => {
    const {
      sellerId = ids.next<'Seller'>(),
      discounts = { line: 0n, shipping: 0n },
      deliveryMethod = 'instant',
      courier = false,
      fee = { amount: shipping, tax: shippingTax },
      tax = lineTax,
    } = options;
    const sellerOrderId = ids.next<'SellerOrder'>();
    const lineId = ids.next<'OrderLine'>();
    owned.add(sellerOrderId);
    const sellerOrder: OrderState['sellerOrders'][number] = {
      id: sellerOrderId,
      sellerId,
      position,
      subtotal: 3300n,
      shipping: fee.amount,
      discount: discounts.line,
      shippingDiscount: discounts.shipping,
      freeDeliveryReason: null,
      shippingTaxRateBps: inclusive ? 1000 : 1500,
      shippingTax: fee.tax,
      shippingTaxInclusive: inclusive,
      sellerRegistered: null,
      registrationPeriodId: null,
      total:
        3300n + fee.amount + (inclusive ? 0n : tax + fee.tax) - discounts.line - discounts.shipping,
      fulfilment: 'to-ship',
      carrier: null,
      trackingRef: null,
      shippedAt: null,
      deliveredAt: null,
      inventoryRecordedAt: null,
      cancelledAt: null,
      ledgerState: 'pending',
      deliveryMethod,
      deliveryWindow: null,
      readyAt: null,
      readyPrepMinutes: null,
      acceptedAt: null,
      acceptBy: null,
      acceptTargetAt: null,
      readyDeadlineAt: null,
      collectDeadlineAt: null,
      cancelKind: null,
      rejectReason: null,
      deliveryAttention: null,
      buyerFirst: null,
      deliveryQuote: courier
        ? {
            quoteId: ids.next(),
            fleet: 'mondapac_drive',
            quoteAmount: fee.amount - 50n,
            marginAmount: 50n,
            parcel: null,
            quotedAt: T0,
            expiresAt: T0.add({ minutes: 15 }),
          }
        : null,
    };
    const line: OrderState['lines'][number] = {
      id: lineId,
      sellerOrderId,
      offerId: ids.next<'Offer'>(),
      variantId: ids.next<'Variant'>(),
      quantity: 3,
      unitPrice: money(unit, currency),
      lineAmount: 3300n,
      discountAmount: discounts.line,
      discountSellerShare: discounts.line,
      discountPlatformShare: 0n,
      taxInclusive: inclusive,
      reservationLineId: ids.next<'ReservationLine'>(),
      commissionRateBps: 1500,
      commissionRateReason: 'standard',
      exclusiveSeller: false,
      taxRateBps: inclusive ? 1000 : 1500,
      taxAmount: tax,
      taxCategoryCode: inclusive ? 'taxable' : 'zz_standard',
    };
    return { sellerOrder, line, ids: { sellerOrderId, sellerId, lineId } };
  };

  /** A paid order of one part per entry; answers each part's ids, in order. */
  const paidParts = async (
    options: readonly PartOptions[],
    pay = true,
    accountId: Id<'Account'> = ids.next<'Account'>(),
  ) => {
    const orderId = ids.next<'Order'>();
    const parts = options.map((part, index) => partOf(index + 1, part));
    const order: OrderState = {
      id: orderId,
      reference: testReference(),
      marketId: market.marketId,
      accountId,
      status: 'pending-payment',
      cancelReason: null,
      paymentState: 'none',
      total: money(
        parts.reduce((sum, part) => sum + part.sellerOrder.total, 0n),
        currency,
      ),
      reservationId: ids.next<'Reservation'>(),
      stripeIdempotencyKey: `checkout-${orderId}`,
      stripePaymentIntentId: null,
      paymentExpiresAt: T0.add({ minutes: 30 }),
      createdAt: T0,
      confirmedAt: null,
      cancelledAt: null,
      version: 1,
      taxStrategyId: null,
      platformRegistered: null,
      platformRegistrationPeriodId: null,
      shipToSealed: null,
      sellerOrders: parts.map((part) => part.sellerOrder),
      lines: parts.map((part) => part.line),
    };
    const stored = await db.unitOfWork.run(market, async () => {
      await deps.orders.insert(market, order);
      return ok(undefined);
    });
    if (!stored.ok) throw new Error('could not store the order');
    const answer = parts.map((part) => ({ orderId, ...part.ids }));
    if (!pay) return answer;
    const confirmed = await new ConfirmPayment(gate, deps).execute(system, {
      captured: false,
      attempt: 1,
      orderId,
      paymentIntentId: `pi_${orderId.replaceAll('-', '')}`,
      card: { methodType: 'card', brand: 'visa' },
      amount: order.total,
    });
    if (!confirmed.ok) throw new Error(`could not confirm: ${confirmed.error.code}`);
    gateway.refunds.length = 0;
    return answer;
  };

  /** A paid order of one seller with one line of three units; answers its ids. */
  const paidOrder = async (
    sellerId: Id<'Seller'> = ids.next<'Seller'>(),
    pay = true,
    accountId: Id<'Account'> = ids.next<'Account'>(),
    discounts: PartOptions['discounts'] = { line: 0n, shipping: 0n },
    deliveryMethod: PartOptions['deliveryMethod'] = 'instant',
  ) => (await paidParts([{ sellerId, discounts, deliveryMethod }], pay, accountId))[0]!;

  const refund = (
    o: { orderId: Id<'Order'>; sellerOrderId: Id<'SellerOrder'>; lineId: Id<'OrderLine'> },
    quantity: number,
    shippingAmount?: string,
    use: OrderingDependencies = deps,
    loss: { lossBearer?: unknown; lossReasonCode?: unknown } = {},
  ) =>
    new AdminRefundOrder(gate, use).execute(admin, {
      orderId: o.orderId,
      sellerOrderId: o.sellerOrderId,
      lines: quantity === 0 ? [] : [{ orderLineId: o.lineId, quantity }],
      shippingAmount,
      reason: 'damaged',
      ...loss,
    });

  /** The seller order's refunded-in-full mark (admin Shipments list, Refunded stage). */
  const inFull = async (sellerOrderId: string) =>
    (
      await sql.query<{ refunded_in_full: boolean }>(
        'SELECT refunded_in_full FROM ordering.seller_orders WHERE market_id = $1 AND id = $2',
        [market.marketId, sellerOrderId],
      )
    ).rows[0]?.refunded_in_full;
  const rowsOf = async (sellerOrderId: string) => ({
    refunded: (
      await sql.query<{ refunded_amount: string }>(
        'SELECT refunded_amount FROM ordering.seller_orders WHERE market_id = $1 AND id = $2',
        [market.marketId, sellerOrderId],
      )
    ).rows[0]?.refunded_amount,
    refunds: (
      await sql.query<{
        id: string;
        state: string;
        gross_amount: string;
        tax_amount: string;
        stripe_refund_id: string | null;
      }>(
        `SELECT id, state, gross_amount, tax_amount, stripe_refund_id FROM ordering.refunds
          WHERE market_id = $1 AND seller_order_id = $2 ORDER BY requested_at, id`,
        [market.marketId, sellerOrderId],
      )
    ).rows,
    notes: (
      await sql.query<{ gross_amount: string; tax_amount: string }>(
        `SELECT gross_amount, tax_amount FROM ordering.credit_notes
          WHERE market_id = $1 AND seller_order_id = $2 ORDER BY issued_at, id`,
        [market.marketId, sellerOrderId],
      )
    ).rows,
  });

  it('refuses while the Market switch is off: nothing written, Stripe never called', async () => {
    const o = await paidOrder();
    const off = {
      ...deps,
      policy: new RefundsOff(
        markets,
        new FixedServiceAreaReader(testAreas),
        testAcceptance,
        testPickupDays(markets),
        testPaymentWindow,
      ),
    };

    const result = await refund(o, 1, undefined, off);

    expect(result).toEqual({ ok: false, error: { code: 'ordering.refund-disabled' } });
    expect(gateway.refunds).toHaveLength(0);
    expect(await rowsOf(o.sellerOrderId)).toEqual({ refunded: '0', refunds: [], notes: [] });
    const settled = await new SettleRefunds(gate, off).execute(system, {});
    expect(settled).toEqual(ok({ succeeded: 0, failed: 0, stuck: [] }));
  });

  it('reads the refunds of a day, and by name, for the nightly money check', async () => {
    const reader = new PrismaMoneyCheckReader(db.service);
    const elsewhere = marketOf(TEST_MARKETS.find((other) => other !== code)!);
    const value = async <T>(target: typeof market, work: () => Promise<T>): Promise<T> => {
      const read = await db.unitOfWork.run<T, never>(target, async () => ok(await work()), {
        readOnly: true,
      });
      if (!read.ok) throw new Error('unit failed');
      return read.value;
    };
    const o = await paidOrder();
    const done = await refund(o, 1);
    if (!done.ok) throw new Error('refund');
    gateway.refundFails = { code: 'payment.provider-rejected' };
    await refund(o, 1);
    gateway.refundFails = null;
    const { refunds } = await rowsOf(o.sellerOrderId);
    const [ended, refused] = [
      refunds.find(({ state }) => state === 'succeeded')!,
      refunds.find(({ state }) => state === 'failed')!,
    ];
    const { rows } = await sql.query<{ settled_at: Date }>(
      'SELECT settled_at FROM ordering.refunds WHERE market_id = $1 AND id = $2',
      [market.marketId, ended.id],
    );
    const at = Temporal.Instant.fromEpochMilliseconds(rows[0]!.settled_at.getTime());
    const ofDay = (from: Temporal.Instant, to: Temporal.Instant, target = market) =>
      value(target, () =>
        reader.cardRefundsOfDay(target, { window: { from, to }, after: null }),
      ).then(({ items }) => items.filter(({ orderId }) => orderId === o.orderId));
    expect(await ofDay(at, at.add({ hours: 24 }))).toEqual([
      expect.objectContaining({
        refundId: ended.id,
        cardState: 'succeeded',
        cardMinor: BigInt(ended.gross_amount),
        stripeRefundId: ended.stripe_refund_id,
      }),
    ]);
    expect(await ofDay(at.subtract({ hours: 24 }), at)).toEqual([]);
    const named = (target: typeof market) =>
      value(target, () =>
        reader.cardRefunds(target, {
          ids: [refused.id],
          providerRefs: [ended.stripe_refund_id!],
        }),
      );
    expect((await named(market)).map(({ cardState }) => cardState).sort()).toEqual([
      'failed',
      'succeeded',
    ]);
    expect(await named(elsewhere)).toEqual([]);
  });

  it('announces each refund Stripe confirmed, once, with ids only, and none it refused', async () => {
    const written: PendingEvent[] = [];
    const recording: OrderingDependencies = {
      ...deps,
      outbox: {
        append: (_context, events) => {
          written.push(...events);
          return Promise.resolve();
        },
      },
    };
    const o = await paidOrder();

    const done = await refund(o, 1, undefined, recording);
    expect(done.ok).toBe(true);
    expect(written).toEqual([
      expect.objectContaining({
        type: 'ordering.refund-succeeded.v1',
        payload: {
          orderId: o.orderId,
          sellerOrderId: o.sellerOrderId,
          refundId: done.ok ? done.value.refundId : '',
        },
      }),
    ]);

    gateway.refundFails = { code: 'payment.provider-rejected' };
    expect((await refund(o, 1, undefined, recording)).ok).toBe(false);
    expect(written).toHaveLength(1);
  });

  it('refunds in parts from the frozen values and reverses exactly the frozen tax', async () => {
    const o = await paidOrder();

    const first = await refund(o, 1, (shipping / 2n).toString());
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const firstLineTax = inclusive ? 100n : 151n; // 451 over 3: 151, 150, 150
    const halfShippingGross = shipping / 2n;
    // The shipping as paid is the fee plus its tax when the fee excluded it (ZZ: 575).
    const shippingGross = inclusive ? shipping : shipping + shippingTax;
    const halfShippingTax =
      (shippingTax * halfShippingGross * 2n + shippingGross) / (shippingGross * 2n);
    expect(first.value).toMatchObject({
      state: 'succeeded',
      tax: money(firstLineTax + halfShippingTax, currency),
      lines: [{ orderLineId: o.lineId, quantity: 1, tax: money(firstLineTax, currency) }],
    });
    expect(first.value.creditNoteId).not.toBeNull();
    expect(gateway.refunds[0]).toMatchObject({
      paymentIntentId: `pi_${o.orderId.replaceAll('-', '')}`,
      amount: first.value.amount.amount,
      idempotencyKey: `refund-${first.value.refundId}`,
    });

    // More than is left is refused; the rest goes back and the sums close exactly.
    expect(await refund(o, 3)).toMatchObject({
      ok: false,
      error: { code: 'ordering.refund-exceeds' },
    });
    const restShipping = shippingGross - halfShippingGross;
    const rest = await refund(o, 2, restShipping.toString());
    expect(rest.ok).toBe(true);

    const rows = await rowsOf(o.sellerOrderId);
    expect(rows.refunded).toBe(total.toString());
    expect(rows.refunds.map((r) => r.state)).toEqual(['succeeded', 'succeeded']);
    const taxBack = rows.notes.reduce((sum, n) => sum + BigInt(n.tax_amount), 0n);
    const grossBack = rows.notes.reduce((sum, n) => sum + BigInt(n.gross_amount), 0n);
    expect(taxBack).toBe(lineTax + shippingTax);
    expect(grossBack).toBe(total);
    expect(await refund(o, 0, '1')).toMatchObject({ error: { code: 'ordering.refund-exceeds' } });
  });

  it('gives back what the buyer paid for a discounted order: the net line and the net delivery (package T2)', async () => {
    const o = await paidOrder(ids.next<'Seller'>(), true, ids.next<'Account'>(), {
      line: 300n,
      shipping: 50n,
    });
    const paid = total - 350n;
    // The delivery as paid: the fee less its discount, plus its tax when the fee excluded it.
    const netShippingGross = shipping - 50n + (inclusive ? 0n : shippingTax);

    expect(await refund(o, 3, (netShippingGross + 1n).toString())).toMatchObject({
      ok: false,
      error: { code: 'ordering.refund-exceeds' },
    });
    const all = await refund(o, 3, netShippingGross.toString());
    expect(all.ok).toBe(true);
    if (!all.ok) return;
    // Every unit gives back its share of the line after the discount, never its price before.
    expect(all.value.amount).toEqual(money(paid, currency));
    expect((await rowsOf(o.sellerOrderId)).refunded).toBe(paid.toString());
    expect(await inFull(o.sellerOrderId)).toBe(true);
    expect(await refund(o, 0, '1')).toMatchObject({ error: { code: 'ordering.refund-exceeds' } });
  });

  it('refunds goods of a few cents unit by unit, never more tax than money', async () => {
    // 4 cents paid for three units with 4 cents of tax on the price before the discount.
    const [o] = await paidParts([{ discounts: { line: 3296n, shipping: 0n }, tax: 4n }]);
    for (let unitNo = 0; unitNo < 3; unitNo += 1) expect((await refund(o!, 1)).ok).toBe(true);
    const { refunds } = await rowsOf(o!.sellerOrderId);
    expect(refunds.map((r) => [r.gross_amount, r.tax_amount]).sort()).toEqual(
      inclusive
        ? [
            ['1', '1'],
            ['1', '1'],
            ['2', '2'],
          ]
        : [
            ['2', '1'],
            ['3', '1'],
            ['3', '2'],
          ],
    );
  });

  it("lists a customer's refunds across their orders, newest first, and none of anyone else's", async () => {
    const mine = await paidOrder();
    const theirs = await paidOrder();
    expect((await refund(mine, 1)).ok).toBe(true);
    expect((await refund(mine, 1)).ok).toBe(true);
    expect((await refund(theirs, 1)).ok).toBe(true);
    const owner = await sql.query<{ account_id: string }>(
      'SELECT account_id FROM ordering.orders WHERE market_id = $1 AND id = $2',
      [market.marketId, mine.orderId],
    );
    const accountId = owner.rows[0]!.account_id;
    const read = await new AdminCustomerRefunds(gate, deps).execute(admin, { accountId });
    if (!read.ok) throw new Error('read refused');
    expect(read.value.refunds).toHaveLength(2);
    const stamps = read.value.refunds.map((r) => r.requestedAt);
    expect([...stamps].sort().reverse()).toEqual(stamps);
    expect(read.value.refunds.every((r) => r.creditNoteId !== null)).toBe(true);
    // A customer id of the other Market, or one with no orders, has none.
    const none = await new AdminCustomerRefunds(gate, deps).execute(otherMarketAdmin(), {
      accountId,
    });
    expect(none).toEqual({ ok: true, value: { refunds: [] } });
  });

  it("pages a customer's refunds as a super list: filters, sorts, both paging modes (phase 2b)", async () => {
    const mine = await paidOrder();
    const theirs = await paidOrder();
    expect((await refund(mine, 1)).ok).toBe(true);
    expect((await refund(mine, 2)).ok).toBe(true);
    expect((await refund(theirs, 1)).ok).toBe(true);
    const owner = await sql.query<{ account_id: string }>(
      'SELECT account_id FROM ordering.orders WHERE market_id = $1 AND id = $2',
      [market.marketId, mine.orderId],
    );
    const accountId = owner.rows[0]!.account_id;
    const list = new AdminCustomerRefundsList(gate, deps);
    const page = await list.execute(admin, { accountId, sort: 'amount', direction: 'asc' });
    if (!page.ok) throw new Error('read refused');
    expect(page.value.total).toBe(2);
    const amounts = page.value.items.map((r) => r.amount.amount);
    expect([...amounts].sort((a, b) => (a < b ? -1 : 1))).toEqual(amounts);
    expect(page.value.items.every((r) => r.amount.currency === currency)).toBe(true);
    const failedOnly = await list.execute(admin, { accountId, filters: { state: ['failed'] } });
    expect(failedOnly.ok && failedOnly.value.total).toBe(0);
    const later = await list.execute(admin, {
      accountId,
      filters: { from: T0.add({ hours: 24 * 365 }).toString() },
    });
    expect(later.ok && later.value.items).toEqual([]);
    const prevNext = await list.execute(admin, { accountId, pageSize: 1, paging: 'prev-next' });
    expect(prevNext.ok && { n: prevNext.value.items.length, next: prevNext.value.hasNext }).toEqual(
      {
        n: 1,
        next: true,
      },
    );
    // Another Market's admin sees none of them.
    const none = await list.execute(otherMarketAdmin(), { accountId });
    expect(none.ok && none.value.total).toBe(0);
  });

  it("reads a customer's orders as payments with the paid total, in its own Market only (phase 2b)", async () => {
    const paid = await paidOrder();
    const unpaid = await paidOrder(undefined, false);
    const reader = new PrismaCustomerPaymentsReader(db.service);
    const accountOf = async (orderId: string) =>
      (
        await sql.query<{ account_id: string }>(
          'SELECT account_id FROM ordering.orders WHERE market_id = $1 AND id = $2',
          [market.marketId, orderId],
        )
      ).rows[0]!.account_id as Id<'Account'>;
    const read = async <T>(target: typeof market, work: () => Promise<T>): Promise<T> => {
      const result = await db.unitOfWork.run(target, async () => ok(await work()));
      if (!result.ok) throw new Error('unit failed');
      return result.value;
    };
    const payer = await accountOf(paid.orderId);
    const query = { accountId: payer, paymentStates: null, statuses: null, from: null, to: null };

    const rows = await read(market, () =>
      reader.page(market, query, { sort: 'created', direction: 'desc' }, { offset: 0, limit: 10 }),
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      orderId: paid.orderId,
      paymentState: 'captured',
      amount: money(total, currency),
      providerPaymentId: `pi_${paid.orderId.replaceAll('-', '')}`,
    });
    expect(await read(market, () => reader.count(market, query))).toBe(1);
    expect(
      await read(market, () => reader.count(market, { ...query, paymentStates: ['none'] })),
    ).toBe(0);
    // The order status filter and the created-between instants, each matching and not.
    expect(
      await read(market, () => reader.count(market, { ...query, statuses: [rows[0]!.status] })),
    ).toBe(1);
    expect(
      await read(market, () => reader.count(market, { ...query, statuses: ['pending-payment'] })),
    ).toBe(0);
    const created = rows[0]!.createdAt;
    const around = { from: created.subtract({ minutes: 1 }), to: created.add({ minutes: 1 }) };
    expect(await read(market, () => reader.count(market, { ...query, ...around }))).toBe(1);
    const between = await read(market, () =>
      reader.page(
        market,
        { ...query, ...around },
        { sort: 'created', direction: 'desc' },
        { offset: 0, limit: 10 },
      ),
    );
    expect(between.map((row) => row.orderId)).toEqual([paid.orderId]);
    // `to` is exclusive and `from` inclusive.
    expect(await read(market, () => reader.count(market, { ...query, to: created }))).toBe(0);
    expect(await read(market, () => reader.count(market, { ...query, from: created }))).toBe(1);
    expect(await read(market, () => reader.paidTotals(market, payer))).toEqual([
      money(total, currency),
    ]);
    expect(await read(market, () => reader.orderIds(market, payer, 10))).toEqual([paid.orderId]);

    const waiting = await accountOf(unpaid.orderId);
    expect(await read(market, () => reader.paidTotals(market, waiting))).toEqual([]);
    const pending = await read(market, () =>
      reader.page(
        market,
        { ...query, accountId: waiting },
        { sort: 'amount', direction: 'asc' },
        { offset: 0, limit: 10 },
      ),
    );
    expect(pending.map((row) => [row.paymentState, row.providerPaymentId])).toEqual([
      ['none', null],
    ]);

    const elsewhere = marketOf(TEST_MARKETS.find((other) => other !== code)!);
    expect(await read(elsewhere, () => reader.count(elsewhere, query))).toBe(0);
    expect(await read(elsewhere, () => reader.paidTotals(elsewhere, payer))).toEqual([]);
  });

  it('records a refused Stripe refund as failed and lowers the refunded sum again', async () => {
    const o = await paidOrder();
    gateway.refundFails = { code: 'payment.provider-rejected' };

    expect(await refund(o, 1)).toEqual({ ok: false, error: { code: 'ordering.refund-rejected' } });

    const rows = await rowsOf(o.sellerOrderId);
    expect(rows.refunded).toBe('0');
    expect(rows.refunds.map((r) => r.state)).toEqual(['failed']);
    expect(rows.notes).toEqual([]);
    // The failed refund does not count: all three units can still be refunded.
    gateway.refundFails = null;
    expect((await refund(o, 3)).ok).toBe(true);
  });

  it('tells reviews which delivered offers were refunded and whether it was a Pickup (reviews v2 PR 1b)', async () => {
    const accountId = ids.next<'Account'>();
    const delivered = async (o: { sellerOrderId: Id<'SellerOrder'> }) =>
      sql.query(
        `UPDATE ordering.seller_orders
            SET fulfilment = 'delivered', carrier = 'Australia Post',
                shipped_at = now() - interval '2 hours', delivered_at = now() - interval '1 hour'
          WHERE market_id = $1 AND id = $2`,
        [market.marketId, o.sellerOrderId],
      );
    const kept = await paidOrder(undefined, true, accountId);
    const refunded = await paidOrder(undefined, true, accountId, undefined, 'pickup');
    const failed = await paidOrder(undefined, true, accountId);
    expect((await refund(refunded, 1)).ok).toBe(true);
    gateway.refundFails = { code: 'payment.provider-rejected' };
    expect((await refund(failed, 1)).ok).toBe(false);
    gateway.refundFails = null;
    // A shipping-only refund gives back no item: the offer still counts.
    expect((await refund(kept, 0, '100')).ok).toBe(true);
    for (const o of [kept, refunded, failed]) await delivered(o);
    const read = await db.unitOfWork.run(market, async () =>
      ok(
        await deps.orders.deliveredSellerOrdersOf(market, accountId, {
          deliveredSince: Temporal.Instant.from(new Date(Date.now() - 86_400_000).toISOString()),
          sellerOrderId: null,
          limit: 10,
        }),
      ),
    );
    if (!read.ok) throw new Error('read failed');
    const of = (o: { sellerOrderId: Id<'SellerOrder'> }) =>
      read.value.find((row) => row.sellerOrderId === o.sellerOrderId);
    expect(of(kept)).toMatchObject({ pickup: false, refundedOfferIds: [] });
    expect(of(refunded)).toMatchObject({ pickup: true });
    expect(of(refunded)!.refundedOfferIds).toEqual(of(refunded)!.offerIds);
    expect(of(failed)).toMatchObject({ pickup: false, refundedOfferIds: [] });
  });

  it('pages the delivered orders with what the buyer paid for goods and got back (buyer club, memberships PR 1.1)', async () => {
    // A time of this test's own, so no other delivered order is in the span.
    const from = Temporal.Instant.from(inclusive ? '2031-01-01T00:00:00Z' : '2032-01-01T00:00:00Z');
    const deliver = (o: { sellerOrderId: Id<'SellerOrder'> }, hours: number) =>
      sql.query(
        `UPDATE ordering.seller_orders
            SET fulfilment = 'delivered', carrier = 'Australia Post', shipped_at = $3,
                delivered_at = $3
          WHERE market_id = $1 AND id = $2`,
        [market.marketId, o.sellerOrderId, from.add({ hours }).toString()],
      );
    const accountId = ids.next<'Account'>();
    // Discounted, one unit and some delivery refunded for damage; a pickup; one with a failed
    // refund and one of the delivery alone.
    const first = await paidOrder(undefined, true, accountId, { line: 300n, shipping: 50n });
    const pickup = await paidOrder(undefined, true, accountId, undefined, 'pickup');
    const whole = await paidOrder(undefined, true, accountId);
    const waiting = await paidOrder(undefined, true, accountId);
    const back = await refund(first, 1, '100');
    if (!back.ok) throw new Error(back.error.code);
    gateway.refundFails = { code: 'payment.provider-rejected' };
    expect((await refund(whole, 1)).ok).toBe(false);
    gateway.refundFails = null;
    expect((await refund(whole, 0, '100')).ok).toBe(true);
    await deliver(first, 1);
    await deliver(pickup, 2);
    await deliver(whole, 2); // the same instant: the id decides

    const page = async (after: DeliveredPaidGoodsCursor | null, limit: number) => {
      const read = await new DeliveredPaidGoodsQuery(gate, deps).execute(system, {
        from,
        to: from.add({ hours: 24 }),
        after,
        limit,
      });
      if (!read.ok) throw new Error(read.error.code);
      return read.value;
    };
    const all = await page(null, 10);
    expect(all.next).toBeNull();
    const taxOnTop = inclusive ? 0n : lineTax;
    expect(all.items).toMatchObject([
      {
        orderId: first.orderId,
        sellerOrderId: first.sellerOrderId,
        customerAccountId: accountId,
        currency,
        paidGoods: 3000n + taxOnTop,
        refunds: [{ amount: back.value.amount.amount - 100n, reason: 'damaged' }],
      },
      ...[pickup, whole]
        .sort((a, b) => (a.sellerOrderId < b.sellerOrderId ? -1 : 1))
        .map((o) => ({
          sellerOrderId: o.sellerOrderId,
          paidGoods: 3300n + taxOnTop,
          refunds: [],
        })),
    ]);
    expect(all.items.some((item) => item.sellerOrderId === waiting.sellerOrderId)).toBe(false);

    const walked: string[] = [];
    let after: DeliveredPaidGoodsCursor | null = null;
    do {
      const next = await page(after, 1);
      walked.push(...next.items.map((item) => item.sellerOrderId));
      after = next.next;
    } while (after !== null);
    expect(walked).toEqual(all.items.map((item) => item.sellerOrderId));

    // The same amounts one by one, as the events read them.
    const facts = await new DeliveredSellerOrderFactsQuery(gate, deps).execute(system, first);
    expect(facts).toMatchObject({
      ok: true,
      value: { paidGoods: all.items[0]!.paidGoods, paidGoodsRefunds: all.items[0]!.refunds },
    });
  });

  it('marks the seller order refunded in full only when the refunds reach its total', async () => {
    const o = await paidOrder();
    const allShipping = (inclusive ? shipping : shipping + shippingTax).toString();
    expect((await refund(o, 1)).ok).toBe(true);
    expect(await inFull(o.sellerOrderId)).toBe(false);

    // A refused refund of the rest gives its gross back: still not in full.
    gateway.refundFails = { code: 'payment.provider-rejected' };
    expect(await refund(o, 2, allShipping)).toEqual({
      ok: false,
      error: { code: 'ordering.refund-rejected' },
    });
    expect(await inFull(o.sellerOrderId)).toBe(false);

    gateway.refundFails = null;
    expect((await refund(o, 2, allShipping)).ok).toBe(true);
    expect((await rowsOf(o.sellerOrderId)).refunded).toBe(total.toString());
    expect(await inFull(o.sellerOrderId)).toBe(true);
  });

  it('keeps an unknown answer pending, blocks a second refund, and the worker settles it with the same key', async () => {
    const o = await paidOrder();
    gateway.refundFails = { code: 'payment.provider-unavailable' };

    const pending = await refund(o, 1);
    expect(pending.ok && pending.value.state).toBe('pending');
    expect(await refund(o, 1)).toEqual({
      ok: false,
      error: { code: 'ordering.refund-in-progress' },
    });

    gateway.refundFails = null;
    // Too young: the request's own call may still be running.
    expect(await new SettleRefunds(gate, deps).execute(system, {})).toEqual(
      ok({ succeeded: 0, failed: 0, stuck: [] }),
    );
    const later = { ...deps, clock: new FixedClock(T0.add({ minutes: 2 })) };
    const settled = await new SettleRefunds(gate, later).execute(system, {});
    expect(settled.ok && settled.value.succeeded).toBeGreaterThanOrEqual(1);
    const keys = gateway.refunds.map((r) => r.idempotencyKey);
    expect(new Set(keys).size).toBe(1);
    expect((await rowsOf(o.sellerOrderId)).notes).toHaveLength(1);
  });

  it('finds nothing when an admin names another order, and audits each request and outcome', async () => {
    const o = await paidOrder();
    expect(
      await new AdminRefundOrder(gate, deps).execute(admin, {
        orderId: ids.next<'Order'>(),
        sellerOrderId: o.sellerOrderId,
        lines: [{ orderLineId: o.lineId, quantity: 1 }],
        shippingAmount: undefined,
        reason: 'not-received',
      }),
    ).toEqual({ ok: false, error: { code: 'ordering.seller-order-not-found' } });

    const done = await refund(o, 1);
    if (!done.ok) throw new Error('refund');
    const rows = await sql.query<{ action: string; actor_type: string; after: unknown }>(
      `SELECT action, actor_type, after FROM platform.audit_log
        WHERE market_id = $1 AND target_type = 'ordering.refund' AND target_id = $2
        ORDER BY occurred_at, action`,
      [market.marketId, done.value.refundId],
    );
    expect(rows.rows.map((r) => [r.action, r.actor_type])).toEqual([
      ['ordering.refund.requested', 'USER'],
      ['ordering.refund.settled', 'USER'],
    ]);
    expect(rows.rows[0]!.after).toMatchObject({
      sellerOrderId: o.sellerOrderId,
      amount: { amount: done.value.amount.amount.toString(), currency },
      reason: 'damaged',
      lossBearer: 'seller',
      lineCount: 1,
    });
    expect(rows.rows[1]!.after).toEqual({
      outcome: 'succeeded',
      creditNoteId: done.value.creditNoteId,
    });
  });

  it('keeps a refund Stripe made but has not finished pending, then reads it back by id', async () => {
    const o = await paidOrder();
    gateway.refundAnswers = 'pending';

    const pending = await refund(o, 1);
    expect(pending.ok && pending.value.state).toBe('pending');
    const before = await rowsOf(o.sellerOrderId);
    expect(before.notes).toEqual([]);
    expect(before.refunds[0]?.stripe_refund_id).toMatch(/^re_test_/);

    // Still pending at Stripe: nothing changes; then it succeeds and the credit note is written.
    const later = { ...deps, clock: new FixedClock(T0.add({ minutes: 2 })) };
    gateway.readAnswers = 'pending';
    expect(await new SettleRefunds(gate, later).execute(system, {})).toEqual(
      ok({ succeeded: 0, failed: 0, stuck: [] }),
    );
    gateway.readAnswers = 'succeeded';
    const settled = await new SettleRefunds(gate, later).execute(system, {});
    expect(settled.ok && settled.value.succeeded).toBeGreaterThanOrEqual(1);
    // Read back by id, never asked for a second time.
    expect(gateway.refunds).toHaveLength(1);
    expect(gateway.statusReads).toContain(before.refunds[0]!.stripe_refund_id);
    const after = await rowsOf(o.sellerOrderId);
    expect(after.refunds.map((r) => r.state)).toEqual(['succeeded']);
    expect(after.notes).toHaveLength(1);
  });

  it('records a refund Stripe made that then failed as failed, keeping its Stripe id', async () => {
    const o = await paidOrder();
    gateway.refundAnswers = 'failed';

    expect(await refund(o, 2)).toEqual({ ok: false, error: { code: 'ordering.refund-rejected' } });

    const rows = await rowsOf(o.sellerOrderId);
    expect(rows.refunded).toBe('0');
    expect(rows.refunds.map((r) => [r.state, r.stripe_refund_id !== null])).toEqual([
      ['failed', true],
    ]);
    expect(rows.notes).toEqual([]);
  });

  it('writes nothing when the refunded sum moved since it was read (stale)', async () => {
    const o = await paidOrder();
    const repository = new PrismaRefundRepository(db.service);
    const first = await refund(o, 1);
    if (!first.ok) throw new Error('refund');
    const reserved = await db.unitOfWork.run(market, async () =>
      ok(
        await repository.reserve(
          market,
          {
            id: ids.next<'Refund'>(),
            orderId: o.orderId,
            sellerOrderId: o.sellerOrderId,
            sellerId: o.sellerId,
            currency,
            gross: 1n,
            credit: 0n,
            tax: 0n,
            shipping: null,
            reason: 'other',
            lossBearer: 'seller',
            lossReasonCode: null,
            actor: { population: 'admin', accountId: ids.next<'Account'>() },
            state: 'pending',
            stripeIdempotencyKey: `refund-${ids.next()}`,
            stripeRefundId: null,
            cardSettledAt: null,
            attempts: 0,
            requestedAt: T0,
            settledAt: null,
            lines: [],
          },
          0n,
        ),
      ),
    );
    expect(reserved).toEqual(ok('stale'));
    expect((await rowsOf(o.sellerOrderId)).refunds).toHaveLength(1);
  });

  it('never lets the app role change a refund amount or a credit note', async () => {
    // `sql` connects as the application role.
    for (const statement of [
      'UPDATE ordering.refunds SET gross_amount = 1',
      'UPDATE ordering.refund_lines SET tax_amount = 0',
      'UPDATE ordering.credit_notes SET gross_amount = 1',
      'DELETE FROM ordering.credit_notes',
      'DELETE FROM ordering.refunds',
    ]) {
      await expect(sql.query(statement)).rejects.toThrow(/permission denied/);
    }
  });

  it('refuses re-opening a settled refund, lowering attempts or moving the refunded sum alone', async () => {
    const o = await paidOrder();
    const done = await refund(o, 1);
    if (!done.ok) throw new Error('refund');
    const scope = [market.marketId, done.value.refundId];
    for (const statement of [
      `UPDATE ordering.refunds SET state = 'pending', settled_at = NULL WHERE market_id = $1 AND id = $2`,
      `UPDATE ordering.refunds SET attempts = attempts + 1 WHERE market_id = $1 AND id = $2`,
    ]) {
      await expect(sql.query(statement, scope)).rejects.toThrow(/settled refund never changes/);
    }
    await expect(
      sql.query(
        'UPDATE ordering.seller_orders SET refunded_amount = 0 WHERE market_id = $1 AND id = $2',
        [market.marketId, o.sellerOrderId],
      ),
    ).rejects.toThrow(/refunded_amount differs from its refunds/);
    expect((await rowsOf(o.sellerOrderId)).refunded).toBe(done.value.amount.amount.toString());
  });

  it('refuses more units on a refund line than its order line has, and pending attempts going down', async () => {
    const o = await paidOrder();
    gateway.refundFails = { code: 'payment.provider-unavailable' };
    const pending = await refund(o, 1);
    if (!pending.ok) throw new Error('refund');
    const scope = [market.marketId, pending.value.refundId];
    await sql.query(
      'UPDATE ordering.refunds SET attempts = 3 WHERE market_id = $1 AND id = $2',
      scope,
    );
    await expect(
      sql.query('UPDATE ordering.refunds SET attempts = 2 WHERE market_id = $1 AND id = $2', scope),
    ).rejects.toThrow(/attempts only grow/);
    await expect(
      sql.query(
        `INSERT INTO ordering.refund_lines (market_id, tenant_id, refund_id, seller_order_id,
           order_line_id, quantity, line_quantity, units_before, gross_amount, tax_amount,
           tax_rate_bps, tax_inclusive)
         VALUES ($1, $2, $3, $4, $5, 2, 3, 2, 100, 0, 0, true)`,
        [market.marketId, market.tenantId, pending.value.refundId, o.sellerOrderId, ids.next()],
      ),
    ).rejects.toThrow(/refund_lines_quantity_check/);
  });

  it("writes every credit note with its own refund's amounts, currency and ids", async () => {
    const mismatched = await sql.query(
      `SELECT c.id FROM ordering.credit_notes c
         JOIN ordering.refunds r ON r.market_id = c.market_id AND r.id = c.refund_id
        WHERE c.market_id = $1 AND (r.state <> 'succeeded' OR c.gross_amount <> r.gross_amount
          OR c.tax_amount <> r.tax_amount OR c.currency <> r.currency
          OR c.order_id <> r.order_id OR c.seller_id <> r.seller_id)`,
      [market.marketId],
    );
    const notes = await sql.query('SELECT 1 FROM ordering.credit_notes WHERE market_id = $1', [
      market.marketId,
    ]);
    expect(notes.rowCount).toBeGreaterThan(0);
    expect(mismatched.rows).toEqual([]);
  });

  it('keeps a refund Stripe may have made pending when a later call is refused (rotated key)', async () => {
    const made = await paidOrder();
    gateway.refundAnswers = 'pending';
    const first = await refund(made, 1);
    if (!first.ok) throw new Error('refund');
    const unknown = await paidOrder();
    gateway.refundFails = { code: 'payment.provider-unavailable' };
    const second = await refund(unknown, 1);
    if (!second.ok) throw new Error('refund');

    // The worker's read-back and retry are refused: neither refund fails or frees its units.
    gateway.refundFails = { code: 'payment.provider-rejected' };
    const later = { ...deps, clock: new FixedClock(T0.add({ minutes: 2 })) };
    expect(await new SettleRefunds(gate, later).execute(system, {})).toEqual(
      ok({ succeeded: 0, failed: 0, stuck: [] }),
    );
    for (const o of [made, unknown]) {
      const rows = await rowsOf(o.sellerOrderId);
      expect(rows.refunds.map((r) => r.state)).toEqual(['pending']);
      expect(rows.refunded).toBe(rows.refunds[0]!.gross_amount);
    }
    gateway.refundFails = null;
    expect((await new SettleRefunds(gate, later).execute(system, {})).ok).toBe(true);
  });

  it('refuses a refund in an acting-as session', async () => {
    const o = await paidOrder();
    const actingAs = {
      ...admin,
      actor: { ...admin.actor, actingAs: { accountId: ids.next<'Account'>(), sellerId: null } },
    } as unknown as CallContext;

    // The flow itself, past the gate: the refusal is the acting-as check, not the context.
    const result = await adminRefund(deps, actingAs, {
      orderId: o.orderId,
      sellerOrderId: o.sellerOrderId,
      lines: [{ orderLineId: o.lineId, quantity: 1 }],
      shippingAmount: undefined,
      reason: 'damaged',
    });

    expect(result).toEqual({ ok: false, error: { code: 'access.denied' } });
    expect(gateway.refunds).toHaveLength(0);
  });

  it('refuses changing a kept Stripe id, or failing a refund without lowering the sum', async () => {
    const o = await paidOrder();
    gateway.refundAnswers = 'pending';
    const pending = await refund(o, 1);
    if (!pending.ok) throw new Error('refund');
    const scope = [market.marketId, pending.value.refundId];
    await expect(
      sql.query(
        `UPDATE ordering.refunds SET stripe_refund_id = 're_test_other' WHERE market_id = $1 AND id = $2`,
        scope,
      ),
    ).rejects.toThrow(/Stripe refund id never changes/);
    await expect(
      sql.query(
        `UPDATE ordering.refunds SET state = 'failed', settled_at = now() WHERE market_id = $1 AND id = $2`,
        scope,
      ),
    ).rejects.toThrow(/refunded_amount differs from its refunds/);
  });
  describe('units the seller marks unavailable (decision 6)', () => {
    const sellerOf = (sellerId: Id<'Seller'>, actingAs = false) => {
      const context = testCallContext(
        market,
        testAuthenticatedActor(market, {
          population: 'seller',
          accountId: ids.next<'Account'>(),
          sessionId: ids.next<'Session'>(),
          sellerId,
        }),
      );
      return actingAs
        ? ({
            ...context,
            actor: {
              ...context.actor,
              actingAs: { accountId: ids.next<'Account'>(), sellerId },
            },
          } as unknown as CallContext)
        : context;
    };
    const unavailable = (
      o: { sellerOrderId: Id<'SellerOrder'>; sellerId: Id<'Seller'>; lineId: Id<'OrderLine'> },
      quantity: number,
      expectedRefunds = 0,
      as: CallContext = sellerOf(o.sellerId),
    ) =>
      new SellerMarkUnavailable(gate, deps).execute(as, {
        sellerOrderId: o.sellerOrderId,
        lines: [{ orderLineId: o.lineId, quantity }],
        expectedRefunds,
      });
    /**
     * Two requests on one seller order (or one seller), in turn at the lock that decides which
     * goes through, and neither ever waits on a lock in PostgreSQL. A waiter on a lock that a
     * paused unit of this Jest worker holds has only the role's lock_timeout (3 s): sent at once,
     * a pause of the worker longer than that while the first held the lock ended the second with
     * 55P03 on CI (main 85ed013, 19 Dec 2026).
     *
     * So the first to reach the refund's tax step goes on and stops in its writing unit right
     * after it took the lock: the seller's guard row (`guardSellerRefunds`, a seller refund) or the
     * seller order's row (`markSellerOrderCancelled`, a rejection, cancel or expiry). The other
     * stops at the tax step, its read already done (both read before either writes) and its
     * writing unit not yet open. Then an outside take of that row, with no wait, must end with
     * 55P03 (the first's unit holds it); the first commits and settles, and only then does the
     * other go on.
     * Each request gets `wrap`, which puts the two stops into the dependencies it runs with.
     * `together` starts both at once; otherwise the second starts once the first holds the lock.
     * Answers the results in the order of `requests`, and which of the two went first.
     */
    const inTurn = async <A, B>(
      lock:
        | { readonly at: 'guard'; readonly sellerId: Id<'Seller'> }
        | { readonly at: 'cancel'; readonly sellerOrderId: Id<'SellerOrder'> },
      requests: readonly [
        (wrap: (use: OrderingDependencies) => OrderingDependencies) => Promise<A>,
        (wrap: (use: OrderingDependencies) => OrderingDependencies) => Promise<B>,
      ],
      together: boolean,
    ): Promise<{ readonly results: readonly [A, B]; readonly first: 0 | 1 }> => {
      const signal = () => {
        let fire!: () => void;
        const fired = new Promise<void>((resolve) => (fire = resolve));
        return { fire, fired };
      };
      const firstHolds = signal();
      const firstGo = signal();
      const otherParked = signal();
      const otherGo = signal();

      // The refund's tax step runs once per request, before its writing unit opens (refund-flow
      // executeRefund, part-cancel-flow): the second call is the other request, parked there.
      let atTax = 0;
      let atLock = 0;
      /** After the real step: the first to take the lock stops holding it until told to go. */
      const holdFirst = async <R>(step: () => Promise<R>): Promise<R> => {
        const taken = await step();
        atLock += 1;
        if (atLock === 1) {
          firstHolds.fire();
          await firstGo.fired;
        }
        return taken;
      };
      const wrap = (use: OrderingDependencies): OrderingDependencies => {
        const tax = Object.create(use.tax) as typeof use.tax;
        tax.reverseRefundTax = async (...args) => {
          atTax += 1;
          if (atTax === 2) {
            otherParked.fire();
            await otherGo.fired;
          }
          return use.tax.reverseRefundTax(...args);
        };
        if (lock.at === 'guard') {
          const refunds = Object.create(use.refunds) as typeof use.refunds;
          refunds.guardSellerRefunds = (...args) =>
            holdFirst(() => use.refunds.guardSellerRefunds(...args));
          return { ...use, tax, refunds };
        }
        const orders = Object.create(use.orders) as typeof use.orders;
        orders.markSellerOrderCancelled = (...args) =>
          holdFirst(() => use.orders.markSellerOrderCancelled(...args));
        return { ...use, tax, orders };
      };

      const one = requests[0](wrap).then((result) => ({ index: 0 as const, result }));
      if (!together) await firstHolds.fired;
      const two = requests[1](wrap).then((result) => ({ index: 1 as const, result }));
      await Promise.all([firstHolds.fired, otherParked.fired]);

      // The first's unit holds the row: the guard row made (not yet committed) or locked by its
      // update, or the seller order's row locked by the cancel stamp.
      const tryLock = async () => {
        await sql.query('BEGIN');
        try {
          await sql.query("SET LOCAL lock_timeout = '1ms'");
          if (lock.at === 'guard') {
            await sql.query(
              `INSERT INTO ordering.seller_refund_guards
                 (market_id, tenant_id, seller_id, checked_at, last_alerted_at, alerts)
               VALUES ($1, $2, $3, now(), NULL, 0) ON CONFLICT DO NOTHING`,
              [market.marketId, market.tenantId, lock.sellerId],
            );
            await sql.query(
              `SELECT 1 FROM ordering.seller_refund_guards
                WHERE market_id = $1 AND seller_id = $2 FOR UPDATE`,
              [market.marketId, lock.sellerId],
            );
          } else {
            await sql.query(
              'SELECT 1 FROM ordering.seller_orders WHERE market_id = $1 AND id = $2 FOR UPDATE',
              [market.marketId, lock.sellerOrderId],
            );
          }
          return 'free';
        } catch (error) {
          if ((error as { code?: string }).code === '55P03') return 'held';
          throw error;
        } finally {
          await sql.query('ROLLBACK');
        }
      };
      expect(await tryLock()).toBe('held');

      firstGo.fire();
      const first = (await Promise.race([one, two])).index;
      otherGo.fire();
      const [a, b] = await Promise.all([one, two]);
      return { results: [a.result, b.result], first };
    };
    /** One unit marked unavailable on a seller order, with the dependencies given. */
    const refundOne = (
      use: OrderingDependencies,
      sellerId: Id<'Seller'>,
      o: { sellerOrderId: Id<'SellerOrder'>; lineId: Id<'OrderLine'> },
    ) =>
      new SellerMarkUnavailable(gate, use).execute(sellerOf(sellerId), {
        sellerOrderId: o.sellerOrderId,
        lines: [{ orderLineId: o.lineId, quantity: 1 }],
        expectedRefunds: 0,
      });
    const storedOf = async (refundId: string) =>
      (
        await sql.query<{
          actor_population: string;
          reason: string;
          loss_bearer: string;
          shipping_gross_amount: string;
        }>(
          `SELECT actor_population, reason, loss_bearer, shipping_gross_amount FROM ordering.refunds
            WHERE market_id = $1 AND id = $2`,
          [market.marketId, refundId],
        )
      ).rows[0];

    /** Sets the Market default (`sellerId` null) or a seller's own cap over the version in force. */
    const setCap = async (sellerId: Id<'Seller'> | null, maxCount: number, maxAmount: string) => {
      const read = await viewRefundLimits(deps, admin, { sellerId });
      if (!read.ok) throw new Error(`could not read the caps: ${read.error.code}`);
      const current = sellerId === null ? read.value.marketDefault : read.value.own;
      const set = await setRefundLimit(limitDeps(), admin, {
        sellerId,
        maxCount,
        maxAmount,
        expectedVersion: current?.version ?? 0,
      });
      if (!set.ok) throw new Error(`could not set the cap: ${set.error.code}`);
      return set.value;
    };
    // A generous Market default: the tests below that are not about the caps never reach it.
    beforeEach(async () => {
      await setCap(null, 1000, '9999999999');
    });

    it('refunds the units at once, borne by the seller, and keeps the shipping while some is left', async () => {
      const o = await paidOrder();

      const result = await unavailable(o, 1);

      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.value).toMatchObject({
        state: 'succeeded',
        reason: 'item-unavailable',
        lossBearer: 'seller',
        lossReasonCode: null,
        shipping: null,
        amount: money(inclusive ? 1100n : 1100n + 151n, currency),
        lines: [{ orderLineId: o.lineId, quantity: 1 }],
      });
      expect(result.value.creditNoteId).not.toBeNull();
      expect(gateway.refunds).toHaveLength(1);
      expect(await storedOf(result.value.refundId)).toEqual({
        actor_population: 'seller',
        reason: 'item-unavailable',
        loss_bearer: 'seller',
        shipping_gross_amount: '0',
      });
      // The seller order's page lists it.
      const listed = await db.unitOfWork.run(
        market,
        async () => ok(await deps.refunds.listOfSellerOrder(market, o.sellerOrderId, o.sellerId)),
        { readOnly: true },
      );
      expect(listed.ok && listed.value.map((r) => [r.actor.population, r.reason])).toEqual([
        ['seller', 'item-unavailable'],
      ]);
      // Another shop reads none of them.
      const foreign = await db.unitOfWork.run(
        market,
        async () =>
          ok(await deps.refunds.listOfSellerOrder(market, o.sellerOrderId, ids.next<'Seller'>())),
        { readOnly: true },
      );
      expect(foreign).toEqual(ok([]));
      // The customer's refund email reads it by id; an unknown id reads nothing.
      const byId = await db.unitOfWork.run(
        market,
        async () =>
          ok([
            await deps.refunds.findById(market, result.value.refundId as never),
            await deps.refunds.findById(market, ids.next<'Refund'>()),
          ]),
        { readOnly: true },
      );
      expect(byId.ok && byId.value.map((r) => r && [r.id, r.reason, r.actor.population])).toEqual([
        [result.value.refundId, 'item-unavailable', 'seller'],
        null,
      ]);
    });

    it('refuses a repeat of a request that went through (lost answer, second click)', async () => {
      const o = await paidOrder();
      expect((await unavailable(o, 1)).ok).toBe(true);

      // The page showed no refund when both were sent: the second finds one and refunds nothing.
      const repeat = await unavailable(o, 1, 0);

      expect(repeat).toEqual({ ok: false, error: { code: 'conflict.retry' } });
      expect(gateway.refunds).toHaveLength(1);
      expect((await rowsOf(o.sellerOrderId)).refunds).toHaveLength(1);
    });

    it('gives the whole seller order back, shipping included, once nothing is left to send', async () => {
      const o = await paidOrder();
      expect((await unavailable(o, 1)).ok).toBe(true);

      const rest = await unavailable(o, 2, 1);

      expect(rest.ok).toBe(true);
      if (!rest.ok) return;
      const shippingGross = inclusive ? shipping : shipping + shippingTax;
      expect(rest.value.shipping?.amount).toEqual(money(shippingGross, currency));
      const rows = await rowsOf(o.sellerOrderId);
      expect(rows.refunded).toBe(total.toString());
      const taxBack = rows.notes.reduce((sum, n) => sum + BigInt(n.tax_amount), 0n);
      expect(taxBack).toBe(lineTax + shippingTax);
      // Nothing is left: more units are refused.
      expect(await unavailable(o, 1, 2)).toMatchObject({
        ok: false,
        error: { code: 'ordering.refund-exceeds' },
      });
    });

    it("finds another shop's seller order exactly as an unknown one, and writes nothing", async () => {
      const o = await paidOrder();

      const result = await unavailable(o, 1, 0, sellerOf(ids.next<'Seller'>()));

      expect(result).toEqual({ ok: false, error: { code: 'ordering.seller-order-not-found' } });
      expect(gateway.refunds).toHaveLength(0);
      expect((await rowsOf(o.sellerOrderId)).refunds).toEqual([]);
    });

    it('refuses once the order is ready, also when it became ready after it was read', async () => {
      const ready = await paidOrder();
      await sql.query(
        'UPDATE ordering.seller_orders SET ready_at = now() WHERE market_id = $1 AND id = $2',
        [market.marketId, ready.sellerOrderId],
      );
      expect(await unavailable(ready, 1)).toEqual({
        ok: false,
        error: { code: 'ordering.fulfilment-conflict' },
      });

      // The ready signal lands between the read and the write: the guarded write refuses it.
      const racing = await paidOrder();
      const late = Object.create(deps.refunds) as PrismaRefundRepository;
      late.findSellerTarget = async (m, so, seller) => {
        const target = await deps.refunds.findSellerTarget(m, so, seller);
        await sql.query(
          'UPDATE ordering.seller_orders SET ready_at = now() WHERE market_id = $1 AND id = $2',
          [market.marketId, racing.sellerOrderId],
        );
        return target;
      };
      const result = await sellerUnavailableRefund(
        { ...deps, refunds: late },
        sellerOf(racing.sellerId),
        {
          sellerOrderId: racing.sellerOrderId,
          lines: [{ orderLineId: racing.lineId, quantity: 1 }],
          expectedRefunds: 0,
        },
      );
      expect(result).toEqual({ ok: false, error: { code: 'conflict.retry' } });
      expect(gateway.refunds).toHaveLength(0);
      expect(await rowsOf(racing.sellerOrderId)).toMatchObject({ refunded: '0', refunds: [] });
    });

    it('waits for a ready signal holding the row, then refuses (two transactions)', async () => {
      const o = await paidOrder();
      const other = new Client({ connectionString: orderingRefundsTestDatabaseUrl() });
      await other.connect();
      try {
        // Mark-ready's unit holds the seller order's row lock while the refund is written.
        await other.query('BEGIN');
        await other.query(
          'UPDATE ordering.seller_orders SET ready_at = now() WHERE market_id = $1 AND id = $2',
          [market.marketId, o.sellerOrderId],
        );
        const holder = (await other.query<{ pid: number }>('SELECT pg_backend_pid() AS pid'))
          .rows[0]!.pid;
        const pending = unavailable(o, 1);
        // Wait until the refund's write is blocked behind this transaction (it read without a lock).
        for (let tries = 0; ; tries += 1) {
          const blocked = await sql.query<{ n: string }>(
            'SELECT count(*) AS n FROM pg_stat_activity WHERE $1 = ANY(pg_blocking_pids(pid))',
            [holder],
          );
          if (blocked.rows[0]!.n !== '0') break;
          if (tries > 200) throw new Error('the refund never waited on the row lock');
          await new Promise((resolve) => setTimeout(resolve, 25));
        }
        await other.query('COMMIT');

        expect(await pending).toEqual({ ok: false, error: { code: 'conflict.retry' } });
      } finally {
        await other.end();
      }
      expect(gateway.refunds).toHaveLength(0);
      expect(await rowsOf(o.sellerOrderId)).toMatchObject({ refunded: '0', refunds: [] });
      // Read again, it is ready: only an admin can refund it now.
      expect(await unavailable(o, 1)).toEqual({
        ok: false,
        error: { code: 'ordering.fulfilment-conflict' },
      });
    });

    it('lets one of two requests sent at once through, never both', async () => {
      const o = await paidOrder();
      const request = (wrap: (use: OrderingDependencies) => OrderingDependencies) =>
        refundOne(wrap(deps), o.sellerId, o);

      // Both read the seller order before either writes; the second writes after the first.
      const { results: both } = await inTurn(
        { at: 'guard', sellerId: o.sellerId },
        [request, request],
        true,
      );

      expect(both.filter((r) => r.ok)).toHaveLength(1);
      const refused = both.find((r) => !r.ok);
      expect(refused).toMatchObject({ ok: false });
      expect(['conflict.retry', 'ordering.refund-in-progress']).toContain(
        refused && !refused.ok ? refused.error.code : null,
      );
      const rows = await rowsOf(o.sellerOrderId);
      expect(rows.refunds).toHaveLength(1);
      expect(gateway.refunds).toHaveLength(1);
    });

    it('refuses an acting-as session, an admin, and while the Market switch is off', async () => {
      const o = await paidOrder();
      const input = {
        sellerOrderId: o.sellerOrderId,
        lines: [{ orderLineId: o.lineId, quantity: 1 }],
        expectedRefunds: 0,
      };
      const denied = { ok: false, error: { code: 'access.denied' } };

      expect(await sellerUnavailableRefund(deps, sellerOf(o.sellerId, true), input)).toEqual(
        denied,
      );
      expect(await sellerUnavailableRefund(deps, admin, input)).toEqual(denied);
      const off = {
        ...deps,
        policy: new RefundsOff(
          markets,
          new FixedServiceAreaReader(testAreas),
          testAcceptance,
          testPickupDays(markets),
          testPaymentWindow,
        ),
      };
      expect(await sellerUnavailableRefund(off, sellerOf(o.sellerId), input)).toEqual({
        ok: false,
        error: { code: 'ordering.refund-disabled' },
      });
      expect(gateway.refunds).toHaveLength(0);
    });

    it('is closed in the database: a seller refund only for unavailable units on the seller', async () => {
      const o = await paidOrder();
      const done = await refund(o, 1);
      if (!done.ok) throw new Error('refund');
      const insert = (actor: string, reason: string, bearer: string, code: string | null) =>
        sql.query(
          `INSERT INTO ordering.refunds (id, market_id, tenant_id, order_id, seller_order_id, seller_id,
             currency, gross_amount, tax_amount, shipping_gross_amount, shipping_tax_amount, reason,
             actor_population, actor_account_id, state, stripe_idempotency_key, requested_at,
             loss_bearer, loss_reason_code)
           SELECT $1, market_id, tenant_id, order_id, seller_order_id, seller_id, currency, 1, 0, 0, 0,
                  $2, $3, actor_account_id, 'failed', $4, now(), $5, $6
             FROM ordering.refunds WHERE market_id = $7 AND id = $8`,
          [
            ids.next(),
            reason,
            actor,
            `k-${ids.next()}`,
            bearer,
            code,
            market.marketId,
            done.value.refundId,
          ],
        );
      await expect(insert('seller', 'damaged', 'seller', null)).rejects.toThrow(
        /refunds_seller_actor_check/,
      );
      await expect(insert('seller', 'item-unavailable', 'platform', 'goodwill')).rejects.toThrow(
        /refunds_seller_actor_check/,
      );
      await expect(insert('admin', 'item-unavailable', 'seller', null)).rejects.toThrow(
        /refunds_seller_actor_check/,
      );
      await expect(insert('customer', 'item-unavailable', 'seller', null)).rejects.toThrow(
        /refunds_seller_actor_check/,
      );
      await expect(insert('robot', 'item-unavailable', 'seller', null)).rejects.toThrow(
        /refunds_actor_population_check/,
      );
    });

    describe('the seller rejects, the buyer cancels (seller accept flow, phase 1)', () => {
      /** The acceptance step on (the fixtures keep it off): a paid order waits for its seller. */
      class AcceptanceOn extends RefundsOn {
        override async acceptanceRules(c: CallContext): Promise<AcceptanceRules | null> {
          const rules = await super.acceptanceRules(c);
          return rules === null ? null : { ...rules, enabled: true };
        }
      }
      /** The cancellation events written (a refund Stripe confirmed writes its own too). */
      let written: PendingEvent[];
      let events: PendingEvent[];
      beforeEach(() => {
        written = [];
        events = [];
        deps = {
          ...deps,
          policy: new AcceptanceOn(
            markets,
            new FixedServiceAreaReader(testAreas),
            testAcceptance,
            testPickupDays(markets),
            testPaymentWindow,
          ),
          outbox: {
            append: (_context, pending) => {
              written.push(...pending);
              events.push(
                ...pending.filter((e) => e.type === 'ordering.seller-order-cancelled.v1'),
              );
              return Promise.resolve();
            },
          },
        };
      });
      const customerOf = (accountId: Id<'Account'>) =>
        testCallContext(
          market,
          testAuthenticatedActor(market, {
            population: 'customer',
            accountId,
            sessionId: ids.next<'Session'>(),
            sellerId: null,
          }),
        );
      /** A paid order waiting for its seller, with the buyer's account. */
      const waiting = async () => {
        const accountId = ids.next<'Account'>();
        const o = await paidOrder(undefined, true, accountId);
        written.length = 0;
        events.length = 0;
        return { ...o, accountId };
      };
      const reject = (
        o: { sellerOrderId: Id<'SellerOrder'>; sellerId: Id<'Seller'> },
        reason: unknown = 'closed',
        as: CallContext = sellerOf(o.sellerId),
        use: OrderingDependencies = deps,
      ) => new SellerRejectOrder(gate, use).execute(as, { sellerOrderId: o.sellerOrderId, reason });
      const cancel = (
        o: { orderId: Id<'Order'>; sellerOrderId: Id<'SellerOrder'>; accountId: Id<'Account'> },
        as: CallContext = customerOf(o.accountId),
        use: OrderingDependencies = deps,
      ) =>
        new CustomerCancelSellerOrder(gate, use).execute(as, {
          orderId: o.orderId,
          sellerOrderId: o.sellerOrderId,
        });
      const accept = (o: { sellerOrderId: Id<'SellerOrder'>; sellerId: Id<'Seller'> }) =>
        new SellerAcceptOrder(gate, deps).execute(sellerOf(o.sellerId), {
          sellerOrderId: o.sellerOrderId,
        });
      const partOf = async (sellerOrderId: string) =>
        (
          await sql.query<{
            cancelled_at: Date | null;
            cancel_kind: string | null;
            reject_reason: string | null;
            accepted_at: Date | null;
            accept_by: Date | null;
            auto_cancel_applies: boolean;
          }>(
            `SELECT cancelled_at, cancel_kind, reject_reason, accepted_at, accept_by, auto_cancel_applies
               FROM ordering.seller_orders
              WHERE market_id = $1 AND id = $2`,
            [market.marketId, sellerOrderId],
          )
        ).rows[0]!;
      const refundRowOf = async (sellerOrderId: string) =>
        (
          await sql.query<{
            actor_population: string;
            reason: string;
            loss_bearer: string;
            loss_reason_code: string | null;
            gross_amount: string;
            shipping_gross_amount: string;
          }>(
            `SELECT actor_population, reason, loss_bearer, loss_reason_code, gross_amount,
                    shipping_gross_amount
               FROM ordering.refunds WHERE market_id = $1 AND seller_order_id = $2`,
            [market.marketId, sellerOrderId],
          )
        ).rows;

      it('rejects an order waiting for its seller: all of it back, shipping included, on the seller', async () => {
        const o = await waiting();
        expect((await partOf(o.sellerOrderId)).accepted_at).toBeNull();

        const result = await reject(o, 'over-capacity');

        expect(result.ok && result.value).toMatchObject({
          orderId: o.orderId,
          sellerOrderId: o.sellerOrderId,
          cancelledAt: T0,
          cancelKind: 'seller-rejected',
          rejectReason: 'over-capacity',
          refund: {
            state: 'succeeded',
            reason: 'seller-rejected',
            lossBearer: 'seller',
            lossReasonCode: null,
          },
        });
        expect(await partOf(o.sellerOrderId)).toMatchObject({
          cancel_kind: 'seller-rejected',
          reject_reason: 'over-capacity',
          accepted_at: null,
        });
        expect((await partOf(o.sellerOrderId)).cancelled_at).not.toBeNull();
        expect(await refundRowOf(o.sellerOrderId)).toEqual([
          {
            actor_population: 'seller',
            reason: 'seller-rejected',
            loss_bearer: 'seller',
            loss_reason_code: null,
            gross_amount: total.toString(),
            shipping_gross_amount: (shipping + (inclusive ? 0n : shippingTax)).toString(),
          },
        ]);
        expect(await inFull(o.sellerOrderId)).toBe(true);
        expect(gateway.refunds).toHaveLength(1);
        expect(written.map((e) => e.type)).toEqual([
          'ordering.seller-order-cancelled.v1',
          'ordering.refund-succeeded.v1',
        ]);
        // One event, ids and the kind only, after the acceptance's and the delivery's versions.
        expect(events).toHaveLength(1);
        expect(events[0]).toMatchObject({
          type: 'ordering.seller-order-cancelled.v1',
          aggregateId: o.sellerOrderId,
          aggregateVersion: 5,
        });
        expect(events[0]!.payload).toEqual({
          orderId: o.orderId,
          sellerOrderId: o.sellerOrderId,
          sellerId: o.sellerId,
          kind: 'seller-rejected',
        });
        // Its stock goes back to inventory: the release worker's queue holds it.
        const queue = await db.unitOfWork.run(
          market,
          async () => ok(await deps.orders.findStockToRelease(market, 100_000)),
          { readOnly: true },
        );
        expect(queue.ok && queue.value.some((r) => r.sellerOrder.id === o.sellerOrderId)).toBe(
          true,
        );
      });

      it('answers a repeat with the same rejection, refunding once', async () => {
        const o = await waiting();
        const first = await reject(o, 'unavailable');
        expect(first.ok).toBe(true);

        const again = await reject(o, 'other');

        expect(again.ok && again.value).toMatchObject({
          cancelKind: 'seller-rejected',
          rejectReason: 'unavailable',
          refund: null,
        });
        expect(await refundRowOf(o.sellerOrderId)).toHaveLength(1);
        expect(gateway.refunds).toHaveLength(1);
        expect(events).toHaveLength(1);
      });

      it('is not held by the caps on seller refunds, nor counted by them', async () => {
        const o = await waiting();
        await sql.query(
          'DELETE FROM ordering.seller_refund_limits WHERE market_id = $1 AND seller_id IS NULL',
          [market.marketId],
        );

        expect((await reject(o)).ok).toBe(true);
        expect(await refundRowOf(o.sellerOrderId)).toHaveLength(1);
      });

      it('refuses a reason off the list, another shop, an acting-as session, an admin and the switch off', async () => {
        const o = await waiting();
        const fields = (code: string) => ({
          ok: false,
          error: { code: 'validation.failed', fields: [{ path: 'reason', code }] },
        });
        expect(await reject(o, 'broken')).toEqual(fields('value'));
        expect(await reject(o, null)).toEqual(fields('required'));
        expect(await reject(o, 'closed', sellerOf(ids.next<'Seller'>()))).toEqual({
          ok: false,
          error: { code: 'ordering.seller-order-not-found' },
        });
        const denied = { ok: false, error: { code: 'access.denied' } };
        expect(await reject(o, 'closed', sellerOf(o.sellerId, true))).toEqual(denied);
        expect(await reject(o, 'closed', admin)).toEqual(denied);
        expect(await reject(o, 'closed', customerOf(o.accountId))).toEqual(denied);
        const off = {
          ...deps,
          policy: new RefundsOff(
            markets,
            new FixedServiceAreaReader(testAreas),
            testAcceptance,
            testPickupDays(markets),
            testPaymentWindow,
          ),
        };
        expect(await reject(o, 'closed', sellerOf(o.sellerId), off)).toEqual({
          ok: false,
          error: { code: 'ordering.refund-disabled' },
        });
        expect(gateway.refunds).toHaveLength(0);
        expect((await partOf(o.sellerOrderId)).cancelled_at).toBeNull();
        expect(events).toEqual([]);
      });

      it('refuses once the seller accepted (units can still be marked unavailable), and once ready', async () => {
        const o = await waiting();
        expect((await accept(o)).ok).toBe(true);

        expect(await reject(o)).toEqual({
          ok: false,
          error: { code: 'ordering.seller-order-accepted' },
        });

        await sql.query(
          'UPDATE ordering.seller_orders SET ready_at = now() WHERE market_id = $1 AND id = $2',
          [market.marketId, o.sellerOrderId],
        );
        expect(await reject(o)).toEqual({ ok: false, error: { code: 'ordering.cancel-too-late' } });
        expect(gateway.refunds).toHaveLength(0);
        expect(await refundRowOf(o.sellerOrderId)).toEqual([]);
      });

      it('rolls back when the seller accepts between the read and the write', async () => {
        const o = await waiting();
        const late = Object.create(deps.refunds) as PrismaRefundRepository;
        late.findSellerTarget = async (m, so, seller) => {
          const target = await deps.refunds.findSellerTarget(m, so, seller);
          await sql.query(
            'UPDATE ordering.seller_orders SET accepted_at = now() WHERE market_id = $1 AND id = $2',
            [market.marketId, o.sellerOrderId],
          );
          return target;
        };

        expect(await reject(o, 'closed', sellerOf(o.sellerId), { ...deps, refunds: late })).toEqual(
          { ok: false, error: { code: 'ordering.seller-order-accepted' } },
        );
        expect(await partOf(o.sellerOrderId)).toMatchObject({
          cancelled_at: null,
          cancel_kind: null,
        });
        expect(await refundRowOf(o.sellerOrderId)).toEqual([]);
        expect(gateway.refunds).toHaveLength(0);
        expect(events).toEqual([]);
      });

      it('lets the buyer cancel their own part free until ready, accepted or not', async () => {
        for (const accepted of [false, true]) {
          const o = await waiting();
          if (accepted) expect((await accept(o)).ok).toBe(true);
          events.length = 0;

          const result = await cancel(o);

          expect(result.ok && result.value).toMatchObject({
            cancelKind: 'customer',
            rejectReason: null,
            refund: { state: 'succeeded', reason: 'customer-cancelled', lossBearer: 'seller' },
          });
          expect(await partOf(o.sellerOrderId)).toMatchObject({
            cancel_kind: 'customer',
            reject_reason: null,
          });
          expect(await refundRowOf(o.sellerOrderId)).toMatchObject([
            {
              actor_population: 'customer',
              reason: 'customer-cancelled',
              loss_bearer: 'seller',
              gross_amount: total.toString(),
            },
          ]);
          expect(events.map((e) => e.payload)).toEqual([
            {
              orderId: o.orderId,
              sellerOrderId: o.sellerOrderId,
              sellerId: o.sellerId,
              kind: 'customer',
            },
          ]);
          // A repeat answers the same cancellation and moves no more money.
          const again = await cancel(o);
          expect(again.ok && again.value).toMatchObject({ cancelKind: 'customer', refund: null });
          expect(await refundRowOf(o.sellerOrderId)).toHaveLength(1);
        }
      });

      it("finds another customer's order, or another order's part, exactly as an unknown order", async () => {
        const o = await waiting();
        const other = await waiting();
        const notFound = { ok: false, error: { code: 'ordering.order-not-found' } };

        expect(await cancel(o, customerOf(ids.next<'Account'>()))).toEqual(notFound);
        expect(await cancel({ ...o, sellerOrderId: other.sellerOrderId })).toEqual(notFound);
        expect(await cancel(o, sellerOf(o.sellerId))).toEqual({
          ok: false,
          error: { code: 'access.denied' },
        });
        expect(gateway.refunds).toHaveLength(0);
        expect((await partOf(o.sellerOrderId)).cancelled_at).toBeNull();
      });

      it('refuses the buyer from ready on, and after the seller rejected it', async () => {
        const ready = await waiting();
        expect((await accept(ready)).ok).toBe(true);
        await sql.query(
          'UPDATE ordering.seller_orders SET ready_at = now() WHERE market_id = $1 AND id = $2',
          [market.marketId, ready.sellerOrderId],
        );
        expect(await cancel(ready)).toEqual({
          ok: false,
          error: { code: 'ordering.cancel-too-late' },
        });

        const rejected = await waiting();
        expect((await reject(rejected)).ok).toBe(true);
        expect(await cancel(rejected)).toEqual({
          ok: false,
          error: { code: 'ordering.seller-order-cancelled' },
        });
        expect(await refundRowOf(rejected.sellerOrderId)).toHaveLength(1);
      });

      it('lets one of a rejection and a cancel sent at once through, never both', async () => {
        const o = await waiting();

        // Both read the seller order before either writes; the second writes after the first.
        const { results: both } = await inTurn(
          { at: 'cancel', sellerOrderId: o.sellerOrderId },
          [
            (wrap) => reject(o, 'closed', sellerOf(o.sellerId), wrap(deps)),
            (wrap) => cancel(o, customerOf(o.accountId), wrap(deps)),
          ],
          true,
        );

        expect(both.filter((r) => r.ok)).toHaveLength(1);
        const refused = both.find((r) => !r.ok);
        expect(['conflict.retry', 'ordering.seller-order-cancelled']).toContain(
          refused && !refused.ok ? refused.error.code : null,
        );
        expect(await refundRowOf(o.sellerOrderId)).toHaveLength(1);
        expect(gateway.refunds).toHaveLength(1);
      });

      /**
       * Dependencies whose first read of the seller order or its refund target stops until the
       * test says go: the other action runs to the end in that gap, so the loser's two reads see
       * different states, the interleaving the race above meets only now and then.
       */
      const pausedAfterFirstRead = (base: OrderingDependencies) => {
        let reached!: () => void;
        let go!: () => void;
        const atGap = new Promise<void>((resolve) => (reached = resolve));
        const resume = new Promise<void>((resolve) => (go = resolve));
        let first = true;
        const hook = <T extends object>(target: T, names: readonly string[]): T =>
          new Proxy(target, {
            get(t, key, receiver) {
              const value: unknown = Reflect.get(t, key, receiver);
              if (typeof value !== 'function') return value;
              const fn = value as (...args: unknown[]) => Promise<unknown>;
              if (!names.includes(key as string)) return fn.bind(t);
              return async (...args: unknown[]) => {
                const out = await fn.apply(t, args);
                if (first) {
                  first = false;
                  reached();
                  await resume;
                }
                return out;
              };
            },
          });
        return {
          deps: {
            ...base,
            orders: hook(base.orders, ['findById', 'findForSeller']),
            refunds: hook(base.refunds, ['findTarget', 'findSellerTarget']),
          },
          atGap,
          go,
        };
      };

      it.each([
        ['a rejection lands', 'the buyer', 'ordering.seller-order-cancelled'],
        ['the buyer cancels', 'the seller', 'ordering.seller-order-cancelled'],
        ['the buyer cancels', 'the buyer again', 'the same answer'],
      ] as const)(
        'when %s between the two reads of %s, answers the loser cancelled, never refund-in-progress',
        async (winner, loser, expected) => {
          const o = await waiting();
          // Stripe holds the winner's refund pending: the loser's second read meets it so, as it
          // does on any refund in the moment between the winner's unit and Stripe's answer.
          gateway.refundAnswers = 'pending';
          const paused = pausedAfterFirstRead(deps);
          const late =
            loser === 'the seller'
              ? reject(o, 'closed', sellerOf(o.sellerId), paused.deps)
              : cancel(o, customerOf(o.accountId), paused.deps);
          await paused.atGap;
          expect((winner === 'a rejection lands' ? await reject(o) : await cancel(o)).ok).toBe(
            true,
          );
          paused.go();
          const answer = await late;

          if (expected === 'the same answer') {
            expect(answer.ok && answer.value).toMatchObject({
              cancelKind: 'customer',
              refund: null,
            });
          } else {
            expect(answer).toEqual({ ok: false, error: { code: expected } });
          }
          expect(await refundRowOf(o.sellerOrderId)).toHaveLength(1);
          expect(gateway.refunds).toHaveLength(1);
        },
      );

      it('is closed in the database: who cancelled, the reason, and the refund actor', async () => {
        const o = await waiting();
        const set = (assignments: string) =>
          sql.query(
            `UPDATE ordering.seller_orders SET ${assignments} WHERE market_id = $1 AND id = $2`,
            [market.marketId, o.sellerOrderId],
          );
        await expect(set(`cancel_kind = 'customer'`)).rejects.toThrow(
          /seller_orders_cancel_kind_check/,
        );
        await expect(set(`cancelled_at = now()`)).rejects.toThrow(
          /seller_orders_cancel_kind_check/,
        );
        await expect(set(`cancelled_at = now(), cancel_kind = 'robot'`)).rejects.toThrow(
          /seller_orders_cancel_kind_check/,
        );
        await expect(
          set(`cancelled_at = now(), cancel_kind = 'customer', reject_reason = 'closed'`),
        ).rejects.toThrow(/seller_orders_reject_reason_check/);
        await expect(set(`cancelled_at = now(), cancel_kind = 'seller-rejected'`)).rejects.toThrow(
          /seller_orders_reject_reason_check/,
        );
        await expect(
          set(
            `cancelled_at = now(), cancel_kind = 'seller-rejected', reject_reason = 'closed', accepted_at = now()`,
          ),
        ).rejects.toThrow(/seller_orders_rejected_unaccepted_check/);

        expect((await cancel(o)).ok).toBe(true);
        const [stored] = (
          await sql.query<{ id: string }>(
            'SELECT id FROM ordering.refunds WHERE market_id = $1 AND seller_order_id = $2',
            [market.marketId, o.sellerOrderId],
          )
        ).rows;
        const insert = (actor: string, reason: string, bearer: string) =>
          sql.query(
            `INSERT INTO ordering.refunds (id, market_id, tenant_id, order_id, seller_order_id, seller_id,
               currency, gross_amount, tax_amount, shipping_gross_amount, shipping_tax_amount, reason,
               actor_population, actor_account_id, state, stripe_idempotency_key, requested_at,
               loss_bearer, loss_reason_code)
             SELECT $1, market_id, tenant_id, order_id, seller_order_id, seller_id, currency, 1, 0, 0, 0,
                    $2, $3, actor_account_id, 'failed', $4, now(), $5, NULL
               FROM ordering.refunds WHERE market_id = $6 AND id = $7`,
            [ids.next(), reason, actor, `k-${ids.next()}`, bearer, market.marketId, stored!.id],
          );
        await expect(insert('customer', 'damaged', 'seller')).rejects.toThrow(
          /refunds_seller_actor_check/,
        );
        await expect(insert('customer', 'customer-cancelled', 'platform')).rejects.toThrow(
          /refunds_(seller_actor|loss_pair)_check/,
        );
        await expect(insert('admin', 'customer-cancelled', 'seller')).rejects.toThrow(
          /refunds_seller_actor_check/,
        );
        await expect(insert('admin', 'seller-rejected', 'seller')).rejects.toThrow(
          /refunds_seller_actor_check/,
        );
        await expect(insert('seller', 'customer-cancelled', 'seller')).rejects.toThrow(
          /refunds_seller_actor_check/,
        );
      });

      describe('the acceptance deadline (seller accept flow, phase 2)', () => {
        /** Past the deadline of every waiting order: an instant order waits 30 minutes. */
        const after = () => ({ ...deps, clock: new FixedClock(T0.add({ hours: 3 })) });
        const expire = (
          o: { orderId: Id<'Order'>; sellerOrderId: Id<'SellerOrder'> },
          use: OrderingDependencies = after(),
        ) =>
          expireUnansweredSellerOrder(use, system, {
            orderId: o.orderId,
            sellerOrderId: o.sellerOrderId,
          });
        /** Runs the job's use case until the order is no longer waiting (other tests' rows too). */
        const sweepUntilAnswered = async (
          sellerOrderId: string,
          use: OrderingDependencies = after(),
        ) => {
          for (let run = 0; run < 40; run += 1) {
            const result = await new ExpireUnansweredOrders(gate, use).execute(system, {});
            expect(result.ok).toBe(true);
            if ((await partOf(sellerOrderId)).cancelled_at !== null) return result;
            if (result.ok && result.value.expired === 0 && result.value.answered === 0) {
              return result;
            }
          }
          return null;
        };

        it('cancels an order its seller never answered: all of it back, on the seller, by the platform', async () => {
          const o = await waiting();

          const result = await expire(o);

          expect(result.ok && result.value).toMatchObject({
            orderId: o.orderId,
            sellerOrderId: o.sellerOrderId,
            cancelKind: 'expired',
            rejectReason: null,
            refund: {
              state: 'succeeded',
              reason: 'acceptance-expired',
              lossBearer: 'seller',
              lossReasonCode: null,
            },
          });
          expect(await partOf(o.sellerOrderId)).toMatchObject({
            cancel_kind: 'expired',
            reject_reason: null,
            accepted_at: null,
          });
          expect(await refundRowOf(o.sellerOrderId)).toEqual([
            {
              actor_population: 'system',
              reason: 'acceptance-expired',
              loss_bearer: 'seller',
              loss_reason_code: null,
              gross_amount: total.toString(),
              shipping_gross_amount: (shipping + (inclusive ? 0n : shippingTax)).toString(),
            },
          ]);
          const [account] = (
            await sql.query<{ actor_account_id: string | null }>(
              'SELECT actor_account_id FROM ordering.refunds WHERE market_id = $1 AND seller_order_id = $2',
              [market.marketId, o.sellerOrderId],
            )
          ).rows;
          expect(account!.actor_account_id).toBeNull();
          expect(await inFull(o.sellerOrderId)).toBe(true);
          expect(gateway.refunds).toHaveLength(1);
          expect(events).toHaveLength(1);
          expect(events[0]!.payload).toEqual({
            orderId: o.orderId,
            sellerOrderId: o.sellerOrderId,
            sellerId: o.sellerId,
            kind: 'expired',
          });
          // The seller and the buyer read it back as expired, the refund asked for by the platform.
          const view = await db.unitOfWork.run(
            market,
            async () => ok(await deps.refunds.listForOrder(market, o.orderId)),
            { readOnly: true },
          );
          expect(view.ok && view.value.map((e) => e.refund.actor)).toEqual([
            { population: 'system', accountId: null },
          ]);
        });

        it('never cancels before the deadline, nor an order the seller accepted', async () => {
          const o = await waiting();
          expect(await expire(o, deps)).toEqual({
            ok: false,
            error: { code: 'ordering.acceptance-not-due' },
          });
          expect((await accept(o)).ok).toBe(true);

          expect(await expire(o)).toEqual({
            ok: false,
            error: { code: 'ordering.seller-order-accepted' },
          });
          expect(await partOf(o.sellerOrderId)).toMatchObject({ cancelled_at: null });
          expect(await refundRowOf(o.sellerOrderId)).toEqual([]);
          expect(gateway.refunds).toHaveLength(0);
        });

        it('never queues an order the core could not refund: the database keeps the PaymentIntent of a card', async () => {
          const o = await waiting();
          const queued = async () => {
            const due = await db.unitOfWork.run(
              market,
              async () =>
                ok(await deps.orders.findAcceptanceExpired(market, after().clock.now(), 100_000)),
              { readOnly: true },
            );
            return due.ok && due.value.some((r) => r.sellerOrderId === o.sellerOrderId);
          };
          expect(await queued()).toBe(true);
          // Such an order would be refused for ever and starve the batch.
          await expect(
            sql.query(
              'UPDATE ordering.orders SET stripe_payment_intent_id = NULL WHERE market_id = $1 AND id = $2',
              [market.marketId, o.orderId],
            ),
          ).rejects.toMatchObject({ constraint: 'orders_captured_source_check' });
          expect(await queued()).toBe(true);
          expect((await expire(o)).ok).toBe(true);
          expect(await queued()).toBe(false);
        });

        it('lets the acceptance win when the seller accepts between the read and the write', async () => {
          const o = await waiting();
          const late = Object.create(deps.refunds) as PrismaRefundRepository;
          late.findTarget = async (m, so, order) => {
            const target = await deps.refunds.findTarget(m, so, order);
            await sql.query(
              'UPDATE ordering.seller_orders SET accepted_at = now() WHERE market_id = $1 AND id = $2',
              [market.marketId, o.sellerOrderId],
            );
            return target;
          };

          expect(await expire(o, { ...after(), refunds: late })).toEqual({
            ok: false,
            error: { code: 'ordering.seller-order-accepted' },
          });
          expect(await partOf(o.sellerOrderId)).toMatchObject({
            cancelled_at: null,
            cancel_kind: null,
          });
          expect(await refundRowOf(o.sellerOrderId)).toEqual([]);
          expect(gateway.refunds).toHaveLength(0);
          expect(events).toEqual([]);
        });

        it('lets one of an expiry and a rejection sent at once through, never both', async () => {
          const o = await waiting();
          // Both read the seller order before either writes; the second writes after the first.
          const {
            results: [expired, rejected],
          } = await inTurn(
            { at: 'cancel', sellerOrderId: o.sellerOrderId },
            [
              (wrap) => expire(o, wrap(after())),
              (wrap) => reject(o, 'closed', sellerOf(o.sellerId), wrap(deps)),
            ],
            true,
          );

          expect([expired.ok, rejected.ok].filter(Boolean)).toHaveLength(1);
          expect(await refundRowOf(o.sellerOrderId)).toHaveLength(1);
          expect(gateway.refunds).toHaveLength(1);
          expect(events).toHaveLength(1);
        });

        it('is the job: expires every unanswered order once, and a second run refunds nothing more', async () => {
          const o = await waiting();
          const answered = await waiting();
          expect((await accept(answered)).ok).toBe(true);

          const result = await sweepUntilAnswered(o.sellerOrderId, { ...after(), tax: realTax() });

          expect(result?.ok).toBe(true);
          expect(await partOf(o.sellerOrderId)).toMatchObject({ cancel_kind: 'expired' });
          expect(await partOf(answered.sellerOrderId)).toMatchObject({ cancelled_at: null });
          const again = await new ExpireUnansweredOrders(gate, after()).execute(system, {});
          expect(again.ok).toBe(true);
          expect(await refundRowOf(o.sellerOrderId)).toHaveLength(1);
          expect(await refundRowOf(answered.sellerOrderId)).toEqual([]);
        });

        it('holds an order whose seller cannot answer, and never moves a deadline back', async () => {
          const o = await waiting();
          const schedules = new FakeStoreSchedules();
          schedules.down = true;
          const policy = new (class extends RefundsOn {
            override async acceptanceRules(context: CallContext) {
              const rules = await super.acceptanceRules(context);
              return rules === null ? null : { ...rules, storeHoursEnabled: true };
            }
          })(
            markets,
            new FixedServiceAreaReader(testAreas),
            testAcceptance,
            testPickupDays(markets),
            testPaymentWindow,
          );
          const blocked = { ...after(), storeSchedules: schedules, policy };
          const deadlineOf = async () =>
            (
              await sql.query<{ accept_by: Date; next_accept_by: Date }>(
                `SELECT s.accept_by, o.next_accept_by FROM ordering.seller_orders s
                   JOIN ordering.orders o ON o.market_id = s.market_id AND o.id = s.order_id
                  WHERE s.market_id = $1 AND s.id = $2`,
                [market.marketId, o.sellerOrderId],
              )
            ).rows[0]!;

          // Other tests' rows wait too: run until this one has moved.
          const until = T0.add({ hours: 3, minutes: 35 }).epochMilliseconds;
          for (let run = 0; run < 40; run += 1) {
            const swept = await new ExpireUnansweredOrders(gate, blocked).execute(system, {});
            expect(swept).toMatchObject({ ok: true, value: { expired: 0, skipped: [] } });
            if ((await deadlineOf()).accept_by.getTime() === until) break;
          }
          expect((await deadlineOf()).accept_by.getTime()).toBe(until);
          expect((await deadlineOf()).next_accept_by.getTime()).toBeLessThanOrEqual(until);
          expect(await partOf(o.sellerOrderId)).toMatchObject({ cancelled_at: null });

          const move = (deadline: 'accept' | 'ready', to: Temporal.Instant, of = o.sellerOrderId) =>
            db.unitOfWork.run(market, async () =>
              ok(await deps.orders.postponeDeadline(market, of, deadline, to)),
            );
          expect(await move('accept', T0.add({ hours: 1 }))).toEqual(ok('stale'));
          expect(await move('ready', T0.add({ hours: 9 }))).toEqual(ok('stale'));
          expect((await accept(o)).ok).toBe(true);
          expect(await move('accept', T0.add({ hours: 9 }))).toEqual(ok('stale'));
          expect(await move('ready', T0.add({ hours: 9 }))).toEqual(ok('saved'));

          // The hold before the ready deadline reads the pickups only: a courier collects the other.
          const accountId = ids.next<'Account'>();
          const pickup = await paidOrder(undefined, true, accountId, undefined, 'pickup');
          expect((await accept(pickup)).ok).toBe(true);
          const pickupsDue = async (hours: number) => {
            const read = await db.unitOfWork.run(
              market,
              async () =>
                ok(await deps.orders.findPickupsReadyDueBy(market, T0.add({ hours }), 10_000)),
              { readOnly: true },
            );
            if (!read.ok) throw new Error('read');
            return read.value
              .map(({ sellerOrderId }) => sellerOrderId)
              .filter((id) => id === pickup.sellerOrderId || id === o.sellerOrderId);
          };
          // Without a stored deadline it is not one of them.
          expect(await pickupsDue(10)).toEqual([]);
          expect(await move('ready', T0.add({ hours: 9 }), pickup.sellerOrderId)).toEqual(
            ok('saved'),
          );
          expect(await pickupsDue(8)).toEqual([]);
          expect(await pickupsDue(10)).toEqual([pickup.sellerOrderId]);
        });

        describe('the acceptance reminder', () => {
          /** `minutes` after payment: an instant order waits 30, and the reminder lead is 10. */
          const at = (minutes: number) => ({
            ...deps,
            clock: new FixedClock(T0.add({ minutes })),
          });
          const dueSoon = () =>
            written.filter((e) => e.type === 'ordering.seller-order-acceptance-due-soon.v1');
          const remindedAtOf = async (sellerOrderId: string) =>
            (
              await sql.query<{ accept_reminded_at: Date | null }>(
                'SELECT accept_reminded_at FROM ordering.seller_orders WHERE market_id = $1 AND id = $2',
                [market.marketId, sellerOrderId],
              )
            ).rows[0]!.accept_reminded_at;

          it('reminds an unanswered order once, inside the lead time, with ids only', async () => {
            const o = await waiting();
            await new RemindUnansweredOrders(gate, at(5)).execute(system, {});
            expect(dueSoon()).toHaveLength(0);
            expect(await remindedAtOf(o.sellerOrderId)).toBeNull();

            await new RemindUnansweredOrders(gate, at(21)).execute(system, {});
            const mine = dueSoon().filter((e) => e.aggregateId === o.sellerOrderId);
            expect(mine).toHaveLength(1);
            expect(mine[0]).toMatchObject({
              aggregateVersion: 6,
              payload: { orderId: o.orderId, sellerOrderId: o.sellerOrderId, sellerId: o.sellerId },
            });
            expect(await remindedAtOf(o.sellerOrderId)).not.toBeNull();

            // Later runs, even two at once, say nothing more.
            await Promise.all([
              new RemindUnansweredOrders(gate, at(22)).execute(system, {}),
              new RemindUnansweredOrders(gate, at(22)).execute(system, {}),
            ]);
            expect(dueSoon().filter((e) => e.aggregateId === o.sellerOrderId)).toHaveLength(1);
          });

          it('never reminds an answered order, or one whose deadline has passed', async () => {
            const accepted = await waiting();
            expect((await accept(accepted)).ok).toBe(true);
            const late = await waiting();
            await new RemindUnansweredOrders(gate, at(21)).execute(system, {});
            await new RemindUnansweredOrders(gate, at(60)).execute(system, {});
            const ids = dueSoon().map((e) => e.aggregateId);
            expect(ids).not.toContain(accepted.sellerOrderId);
            // The first run (minute 21) reminded the one still waiting; minute 60 is past its deadline.
            expect(ids.filter((id) => id === late.sellerOrderId)).toHaveLength(1);
            expect(await remindedAtOf(accepted.sellerOrderId)).toBeNull();
          });

          it('is off at 0 minutes, and an order with no deadline is never reminded (CHECK)', async () => {
            const off = {
              ...at(21),
              policy: new (class extends AcceptanceOn {
                override async acceptanceRules(c: CallContext) {
                  const rules = await super.acceptanceRules(c);
                  return rules === null ? null : { ...rules, reminderMinutes: 0 };
                }
              })(
                markets,
                new FixedServiceAreaReader(testAreas),
                testAcceptance,
                testPickupDays(markets),
                testPaymentWindow,
              ),
            };
            const o = await waiting();
            await new RemindUnansweredOrders(gate, off).execute(system, {});
            expect(await remindedAtOf(o.sellerOrderId)).toBeNull();
            await expect(
              sql.query(
                `UPDATE ordering.seller_orders SET accept_by = NULL, accept_reminded_at = now()
                  WHERE market_id = $1 AND id = $2`,
                [market.marketId, o.sellerOrderId],
              ),
            ).rejects.toThrow(/seller_orders_accept_reminded_check/);
          });
        });

        it('does nothing while the refund switch is off, and refuses any caller but the system', async () => {
          const o = await waiting();
          const off = {
            ...after(),
            policy: new RefundsOff(
              markets,
              new FixedServiceAreaReader(testAreas),
              testAcceptance,
              testPickupDays(markets),
              testPaymentWindow,
            ),
          };
          // Nothing is cancelled; the due orders (this one, and any an earlier test left due) are
          // counted for the job's warning (BUG-F02).
          const held = await new ExpireUnansweredOrders(gate, off).execute(system, {});
          expect(held).toMatchObject({
            ok: true,
            value: { expired: 0, answered: 0, skipped: [] },
          });
          expect(held.ok && held.value.heldRefundsOff).toBeGreaterThanOrEqual(1);
          expect(await expire(o, off)).toEqual({
            ok: false,
            error: { code: 'ordering.refund-disabled' },
          });
          expect(
            await expireUnansweredSellerOrder(after(), sellerOf(o.sellerId), {
              orderId: o.orderId,
              sellerOrderId: o.sellerOrderId,
            }),
          ).toEqual({ ok: false, error: { code: 'access.denied' } });
          expect(await partOf(o.sellerOrderId)).toMatchObject({ cancelled_at: null });
        });

        it('is closed in the database: only an order never accepted, and the platform has no account', async () => {
          const o = await waiting();
          await expect(
            sql.query(
              `UPDATE ordering.seller_orders SET cancelled_at = now(), cancel_kind = 'expired',
                      accepted_at = now() WHERE market_id = $1 AND id = $2`,
              [market.marketId, o.sellerOrderId],
            ),
          ).rejects.toThrow(/seller_orders_expired_unaccepted_check/);
          await expect(
            sql.query(
              `UPDATE ordering.seller_orders SET cancelled_at = now(), cancel_kind = 'expired',
                      reject_reason = 'closed' WHERE market_id = $1 AND id = $2`,
              [market.marketId, o.sellerOrderId],
            ),
          ).rejects.toThrow(/seller_orders_reject_reason_check/);

          expect((await expire(o)).ok).toBe(true);
          const [stored] = (
            await sql.query<{ id: string }>(
              'SELECT id FROM ordering.refunds WHERE market_id = $1 AND seller_order_id = $2',
              [market.marketId, o.sellerOrderId],
            )
          ).rows;
          const insert = (actor: string, reason: string, account: 'none' | 'some') =>
            sql.query(
              `INSERT INTO ordering.refunds (id, market_id, tenant_id, order_id, seller_order_id, seller_id,
                 currency, gross_amount, tax_amount, shipping_gross_amount, shipping_tax_amount, reason,
                 actor_population, actor_account_id, state, stripe_idempotency_key, requested_at,
                 loss_bearer, loss_reason_code)
               SELECT $1, market_id, tenant_id, order_id, seller_order_id, seller_id, currency, 1, 0, 0, 0,
                      $2, $3, $4::uuid, 'failed', $5, now(), 'seller', NULL
                 FROM ordering.refunds WHERE market_id = $6 AND id = $7`,
              [
                ids.next(),
                reason,
                actor,
                account === 'none' ? null : ids.next(),
                `k-${ids.next()}`,
                market.marketId,
                stored!.id,
              ],
            );
          await expect(insert('system', 'acceptance-expired', 'some')).rejects.toThrow(
            /refunds_actor_account_check/,
          );
          await expect(insert('admin', 'other', 'none')).rejects.toThrow(
            /refunds_actor_account_check/,
          );
          await expect(insert('system', 'damaged', 'none')).rejects.toThrow(
            /refunds_seller_actor_check/,
          );
          await expect(insert('admin', 'acceptance-expired', 'some')).rejects.toThrow(
            /refunds_seller_actor_check/,
          );
          await expect(insert('seller', 'acceptance-expired', 'some')).rejects.toThrow(
            /refunds_seller_actor_check/,
          );
        });
      });

      describe('the ready deadline (seller accept flow, phase 2, decision Q4)', () => {
        /** Past every Market's grace (AU 24 hours, ZZ 36) after an acceptance at T0. */
        const late = () => ({ ...deps, clock: new FixedClock(T0.add({ hours: 37 })) });
        const overdue = (
          o: { orderId: Id<'Order'>; sellerOrderId: Id<'SellerOrder'> },
          use: OrderingDependencies = late(),
        ) =>
          cancelOverdueSellerOrder(use, system, {
            orderId: o.orderId,
            sellerOrderId: o.sellerOrderId,
          });
        /** An accepted order not ready yet. */
        const accepted = async () => {
          const o = await waiting();
          expect((await accept(o)).ok).toBe(true);
          written.length = 0;
          events.length = 0;
          return o;
        };

        it('cancels an accepted order still not ready past its grace: all of it back, on the seller, by the platform', async () => {
          const o = await accepted();

          const result = await overdue(o);

          expect(result.ok && result.value).toMatchObject({
            cancelKind: 'not-ready',
            rejectReason: null,
            refund: {
              state: 'succeeded',
              reason: 'not-ready-in-time',
              lossBearer: 'seller',
              lossReasonCode: null,
            },
          });
          expect(await partOf(o.sellerOrderId)).toMatchObject({ cancel_kind: 'not-ready' });
          expect((await partOf(o.sellerOrderId)).accepted_at).not.toBeNull();
          expect(await refundRowOf(o.sellerOrderId)).toEqual([
            {
              actor_population: 'system',
              reason: 'not-ready-in-time',
              loss_bearer: 'seller',
              loss_reason_code: null,
              gross_amount: total.toString(),
              shipping_gross_amount: (shipping + (inclusive ? 0n : shippingTax)).toString(),
            },
          ]);
          expect(events.map((e) => e.payload)).toEqual([
            {
              orderId: o.orderId,
              sellerOrderId: o.sellerOrderId,
              sellerId: o.sellerId,
              kind: 'not-ready',
            },
          ]);
        });

        it('never cancels before the grace has passed, an order never accepted, or one that is ready', async () => {
          const o = await accepted();
          const early = { ...deps, clock: new FixedClock(T0.add({ hours: 23 })) };
          expect(await overdue(o, early)).toEqual({
            ok: false,
            error: { code: 'ordering.ready-not-due' },
          });
          const unanswered = await waiting();
          expect(await overdue(unanswered)).toEqual({
            ok: false,
            error: { code: 'ordering.ready-not-due' },
          });
          await sql.query(
            'UPDATE ordering.seller_orders SET ready_at = now() WHERE market_id = $1 AND id = $2',
            [market.marketId, o.sellerOrderId],
          );
          expect(await overdue(o)).toEqual({
            ok: false,
            error: { code: 'ordering.cancel-too-late' },
          });
          expect(await refundRowOf(o.sellerOrderId)).toEqual([]);
          expect(await refundRowOf(unanswered.sellerOrderId)).toEqual([]);
          expect(gateway.refunds).toHaveLength(0);
        });

        it('holds an order accepted at payment, the acceptance step off, to the same deadline (one process)', async () => {
          const on = deps;
          deps = {
            ...deps,
            policy: new RefundsOn(
              markets,
              new FixedServiceAreaReader(testAreas),
              testAcceptance,
              testPickupDays(markets),
              testPaymentWindow,
            ),
          };
          const o = await paidOrder();
          deps = on;
          written.length = 0;
          events.length = 0;
          expect(await partOf(o.sellerOrderId)).toMatchObject({ accept_by: null });
          expect((await partOf(o.sellerOrderId)).accepted_at).not.toBeNull();
          const early = { ...deps, clock: new FixedClock(T0.add({ hours: 23 })) };
          expect(await overdue(o, early)).toEqual({
            ok: false,
            error: { code: 'ordering.ready-not-due' },
          });

          const result = await overdue(o);

          expect(result.ok && result.value).toMatchObject({ cancelKind: 'not-ready' });
          expect(await partOf(o.sellerOrderId)).toMatchObject({ cancel_kind: 'not-ready' });
          expect(await refundRowOf(o.sellerOrderId)).toHaveLength(1);
        });

        it('lets the ready mark win when the seller marks ready between the read and the write', async () => {
          const o = await accepted();
          const racing = Object.create(deps.refunds) as PrismaRefundRepository;
          racing.findTarget = async (m, so, order) => {
            const target = await deps.refunds.findTarget(m, so, order);
            await sql.query(
              'UPDATE ordering.seller_orders SET ready_at = now() WHERE market_id = $1 AND id = $2',
              [market.marketId, o.sellerOrderId],
            );
            return target;
          };

          expect(await overdue(o, { ...late(), refunds: racing })).toEqual({
            ok: false,
            error: { code: 'ordering.cancel-too-late' },
          });
          expect(await partOf(o.sellerOrderId)).toMatchObject({ cancelled_at: null });
          expect(await refundRowOf(o.sellerOrderId)).toEqual([]);
          expect(events).toEqual([]);
        });

        it('is the job: cancels every overdue order once, and leaves the ones still in time', async () => {
          const o = await accepted();
          for (let run = 0; run < 40; run += 1) {
            const result = await new CancelUnreadyOrders(gate, {
              ...late(),
              tax: realTax(),
            }).execute(system, {});
            expect(result.ok).toBe(true);
            if ((await partOf(o.sellerOrderId)).cancelled_at !== null) break;
            if (result.ok && result.value.expired === 0 && result.value.answered === 0) break;
          }
          expect(await partOf(o.sellerOrderId)).toMatchObject({ cancel_kind: 'not-ready' });
          const inTime = await accepted();
          const again = await new CancelUnreadyOrders(gate, {
            ...deps,
            clock: new FixedClock(T0.add({ hours: 1 })),
          }).execute(system, {});
          expect(again.ok).toBe(true);
          expect(await partOf(inTime.sellerOrderId)).toMatchObject({ cancelled_at: null });
          expect(await refundRowOf(o.sellerOrderId)).toHaveLength(1);
        });

        /**
         * A seller order paid before the automatic cancels existed, as 20261130100000 left it:
         * accepted at its payment time, no deadline, and not marked.
         */
        const paidBeforeAutoCancel = async () => {
          const o = await accepted();
          expect(await partOf(o.sellerOrderId)).toMatchObject({ auto_cancel_applies: true });
          await sql.query(
            `UPDATE ordering.seller_orders
                SET accepted_at = paid_at, accept_by = NULL, accept_target_at = NULL,
                    accept_reminded_at = NULL, auto_cancel_applies = false
              WHERE market_id = $1 AND id = $2`,
            [market.marketId, o.sellerOrderId],
          );
          return o;
        };

        it('never cancels a seller order paid before the automatic cancels existed (owner decision: only new orders)', async () => {
          const old = await paidBeforeAutoCancel();
          const fresh = await accepted();

          for (let run = 0; run < 40; run += 1) {
            const result = await new CancelUnreadyOrders(gate, late()).execute(system, {});
            expect(result.ok).toBe(true);
            if ((await partOf(fresh.sellerOrderId)).cancelled_at !== null) break;
            if (result.ok && result.value.expired === 0 && result.value.answered === 0) break;
          }
          // The new order is held to its deadline; the old one, past it by far, is left alone.
          expect(await partOf(fresh.sellerOrderId)).toMatchObject({ cancel_kind: 'not-ready' });
          expect(await partOf(old.sellerOrderId)).toMatchObject({
            cancelled_at: null,
            cancel_kind: null,
          });
          const calls = gateway.refunds.length;
          const forced = await overdue(old);
          expect(forced.ok).toBe(false);
          expect(gateway.refunds).toHaveLength(calls);
          expect(await partOf(old.sellerOrderId)).toMatchObject({ cancelled_at: null });
          expect(await refundRowOf(old.sellerOrderId)).toEqual([]);
          // Closed in the database too: the platform's cancel kinds only on a marked order.
          for (const kind of ['not-ready', 'expired']) {
            await expect(
              sql.query(
                `UPDATE ordering.seller_orders
                    SET cancelled_at = now(), cancel_kind = $3,
                        accepted_at = CASE WHEN $3 = 'expired' THEN NULL ELSE accepted_at END
                  WHERE market_id = $1 AND id = $2`,
                [market.marketId, old.sellerOrderId, kind],
              ),
            ).rejects.toThrow(/seller_orders_auto_cancel_applies_check/);
          }
        });

        it('marks a seller order for the automatic cancels only once it is paid', async () => {
          const o = await waiting();
          expect(await partOf(o.sellerOrderId)).toMatchObject({ auto_cancel_applies: true });
          await expect(
            sql.query(
              `UPDATE ordering.seller_orders SET paid_at = NULL, accepted_at = NULL, accept_by = NULL,
                      accept_target_at = NULL, accept_reminded_at = NULL
                WHERE market_id = $1 AND id = $2`,
              [market.marketId, o.sellerOrderId],
            ),
          ).rejects.toThrow(/seller_orders_auto_cancel_paid_check/);
        });

        it('is closed in the database: only an accepted order, and the reason only for the platform', async () => {
          const o = await waiting();
          await expect(
            sql.query(
              `UPDATE ordering.seller_orders SET cancelled_at = now(), cancel_kind = 'not-ready'
                WHERE market_id = $1 AND id = $2`,
              [market.marketId, o.sellerOrderId],
            ),
          ).rejects.toThrow(/seller_orders_not_ready_accepted_check/);
          const a = await accepted();
          expect((await overdue(a)).ok).toBe(true);
          const [stored] = (
            await sql.query<{ id: string }>(
              'SELECT id FROM ordering.refunds WHERE market_id = $1 AND seller_order_id = $2',
              [market.marketId, a.sellerOrderId],
            )
          ).rows;
          const insert = (actor: string, bearer: string) =>
            sql.query(
              `INSERT INTO ordering.refunds (id, market_id, tenant_id, order_id, seller_order_id, seller_id,
                 currency, gross_amount, tax_amount, shipping_gross_amount, shipping_tax_amount, reason,
                 actor_population, actor_account_id, state, stripe_idempotency_key, requested_at,
                 loss_bearer, loss_reason_code)
               SELECT $1, market_id, tenant_id, order_id, seller_order_id, seller_id, currency, 1, 0, 0, 0,
                      'not-ready-in-time', $2, $3::uuid, 'failed', $4, now(), $5,
                      CASE WHEN $5 = 'platform' THEN 'goodwill' END
                 FROM ordering.refunds WHERE market_id = $6 AND id = $7`,
              [
                ids.next(),
                actor,
                actor === 'system' ? null : ids.next(),
                `k-${ids.next()}`,
                bearer,
                market.marketId,
                stored!.id,
              ],
            );
          await expect(insert('admin', 'seller')).rejects.toThrow(/refunds_seller_actor_check/);
          await expect(insert('seller', 'seller')).rejects.toThrow(/refunds_seller_actor_check/);
          await expect(insert('system', 'platform')).rejects.toThrow(/refunds_seller_actor_check/);
        });
      });

      describe('the uncollected pickup (seller accept flow, phase 2, part B2)', () => {
        /** Ready one hour after T0; past every Market's grace (AU 24 hours, ZZ 36) after that. */
        const readyAt = T0.add({ hours: 1 });
        const late = () => ({ ...deps, clock: new FixedClock(readyAt.add({ hours: 37 })) });
        const uncollected = (
          o: { orderId: Id<'Order'>; sellerOrderId: Id<'SellerOrder'> },
          use: OrderingDependencies = late(),
        ) =>
          cancelUncollectedPickup(use, system, {
            orderId: o.orderId,
            sellerOrderId: o.sellerOrderId,
          });
        const readyRow = async (sellerOrderId: string) =>
          (
            await sql.query<{
              fulfilment: string;
              ready_at: Date | null;
              cancelled_at: Date | null;
              cancel_kind: string | null;
              stock_released_at: Date | null;
            }>(
              `SELECT fulfilment, ready_at, cancelled_at, cancel_kind, stock_released_at
                 FROM ordering.seller_orders WHERE market_id = $1 AND id = $2`,
              [market.marketId, sellerOrderId],
            )
          ).rows[0]!;
        /** A paid pickup order waiting for its seller, with the buyer's account. */
        const pickupOrder = async () => {
          const accountId = ids.next<'Account'>();
          const o = await paidOrder(undefined, true, accountId, undefined, 'pickup');
          return { ...o, accountId };
        };
        /** An accepted pickup order, marked ready at `readyAt`, with the buyer's code 4242. */
        const waitingPickup = async () => {
          const o = await pickupOrder();
          expect((await accept(o)).ok).toBe(true);
          await sql.query(
            `UPDATE ordering.seller_orders SET ready_at = $3
              WHERE market_id = $1 AND id = $2`,
            [market.marketId, o.sellerOrderId, new Date(readyAt.epochMilliseconds)],
          );
          await db.unitOfWork.run(market, async () => {
            await deps.pickupCodes.insert(market, {
              sellerOrderId: o.sellerOrderId,
              hash: `hash:${o.accountId}:${o.sellerOrderId}:4242`,
              sealed: `sealed:${o.sellerOrderId}:4242`,
              failedAttempts: 0,
              lockedAt: null,
              issuedAt: readyAt,
            });
            return ok(undefined);
          });
          written.length = 0;
          events.length = 0;
          return o;
        };
        const handOver = (
          o: { sellerOrderId: Id<'SellerOrder'>; sellerId: Id<'Seller'> },
          use: OrderingDependencies = late(),
        ) =>
          new SellerConfirmPickup(gate, use).execute(sellerOf(o.sellerId), {
            sellerOrderId: o.sellerOrderId,
            code: '4242',
          });

        it('cancels a ready pickup not collected past its grace: all of it back, on the seller, by the platform', async () => {
          const o = await waitingPickup();

          const result = await uncollected(o);

          expect(result.ok && result.value).toMatchObject({
            cancelKind: 'uncollected',
            rejectReason: null,
            refund: {
              state: 'succeeded',
              reason: 'not-collected',
              lossBearer: 'seller',
              lossReasonCode: null,
            },
          });
          expect(await readyRow(o.sellerOrderId)).toMatchObject({
            fulfilment: 'to-ship',
            cancel_kind: 'uncollected',
          });
          expect((await readyRow(o.sellerOrderId)).ready_at).not.toBeNull();
          expect(await refundRowOf(o.sellerOrderId)).toEqual([
            {
              actor_population: 'system',
              reason: 'not-collected',
              loss_bearer: 'seller',
              loss_reason_code: null,
              gross_amount: total.toString(),
              shipping_gross_amount: (shipping + (inclusive ? 0n : shippingTax)).toString(),
            },
          ]);
          expect(events.map((e) => e.payload)).toEqual([
            {
              orderId: o.orderId,
              sellerOrderId: o.sellerOrderId,
              sellerId: o.sellerId,
              kind: 'uncollected',
            },
          ]);
          // Its stock goes back like every cancel's: the worker's queue holds it.
          const queued = await db.unitOfWork.run(
            market,
            async () => ok(await deps.orders.findStockToRelease(market, 500)),
            { readOnly: true },
          );
          expect(queued.ok && queued.value.map((r) => r.sellerOrder.id)).toContain(o.sellerOrderId);
        });

        it('kills the pickup code: the right code no longer hands it over, and no try is counted', async () => {
          const o = await waitingPickup();
          expect((await uncollected(o)).ok).toBe(true);

          expect(await handOver(o)).toEqual({
            ok: false,
            error: { code: 'ordering.fulfilment-conflict' },
          });
          expect(await readyRow(o.sellerOrderId)).toMatchObject({
            fulfilment: 'to-ship',
            cancel_kind: 'uncollected',
          });
          const [code] = (
            await sql.query<{ failed_attempts: number }>(
              'SELECT failed_attempts FROM ordering.pickup_codes WHERE seller_order_id = $1',
              [o.sellerOrderId],
            )
          ).rows;
          expect(code?.failed_attempts).toBe(0);
        });

        it('never cancels before the grace has passed, a pickup not ready, another method, or one collected', async () => {
          const o = await waitingPickup();
          const early = { ...deps, clock: new FixedClock(readyAt.add({ hours: 23 })) };
          expect(await uncollected(o, early)).toEqual({
            ok: false,
            error: { code: 'ordering.collect-not-due' },
          });
          // Accepted, not ready: nothing waits for a buyer.
          const preparing = await pickupOrder();
          expect((await accept(preparing)).ok).toBe(true);
          expect(await uncollected(preparing)).toEqual({
            ok: false,
            error: { code: 'ordering.pickup-not-waiting' },
          });
          // A ready instant order is the carrier's, never the buyer's to collect.
          const instant = await waiting();
          expect((await accept(instant)).ok).toBe(true);
          await sql.query(
            'UPDATE ordering.seller_orders SET ready_at = $3 WHERE market_id = $1 AND id = $2',
            [market.marketId, instant.sellerOrderId, new Date(readyAt.epochMilliseconds)],
          );
          expect(await uncollected(instant)).toEqual({
            ok: false,
            error: { code: 'ordering.pickup-not-waiting' },
          });
          // Collected in time with the buyer's code.
          expect((await handOver(o, early)).ok).toBe(true);
          expect(await uncollected(o)).toEqual({
            ok: false,
            error: { code: 'ordering.cancel-too-late' },
          });
          for (const one of [o, preparing, instant]) {
            expect(await refundRowOf(one.sellerOrderId)).toEqual([]);
          }
          expect(gateway.refunds).toHaveLength(0);
        });

        it('lets the handover win when the buyer collects between the read and the write', async () => {
          const o = await waitingPickup();
          const racing = Object.create(deps.refunds) as PrismaRefundRepository;
          racing.findTarget = async (m, so, order) => {
            const target = await deps.refunds.findTarget(m, so, order);
            // The seller types the buyer's code meanwhile: the handover commits first (the stamp
            // `saveFulfilment` writes, on another connection).
            await sql.query(
              `UPDATE ordering.seller_orders
                  SET fulfilment = 'delivered', shipped_at = now(), delivered_at = now()
                WHERE market_id = $1 AND id = $2`,
              [market.marketId, o.sellerOrderId],
            );
            return target;
          };

          expect(await uncollected(o, { ...late(), refunds: racing })).toEqual({
            ok: false,
            error: { code: 'ordering.cancel-too-late' },
          });
          expect(await readyRow(o.sellerOrderId)).toMatchObject({
            fulfilment: 'delivered',
            cancelled_at: null,
          });
          expect(await refundRowOf(o.sellerOrderId)).toEqual([]);
          expect(events).toEqual([]);
        });

        it('lets the cancel win when the seller types the code after it committed', async () => {
          const o = await waitingPickup();
          // The handover read the order open, then the cancel committed before its write (the code
          // is digested between the two units).
          const racingVault = Object.create(deps.pickupVault) as typeof deps.pickupVault;
          racingVault.digest = async (m, account, id, code) => {
            expect((await uncollected(o)).ok).toBe(true);
            return deps.pickupVault.digest(m, account, id, code);
          };

          const answer = await handOver(o, { ...late(), pickupVault: racingVault });

          expect(answer).toEqual({ ok: false, error: { code: 'ordering.fulfilment-conflict' } });
          expect(await readyRow(o.sellerOrderId)).toMatchObject({
            fulfilment: 'to-ship',
            cancel_kind: 'uncollected',
          });
          expect(await refundRowOf(o.sellerOrderId)).toHaveLength(1);
        });

        it('is the job: cancels every uncollected pickup once, and leaves the ones still in time', async () => {
          const o = await waitingPickup();
          for (let run = 0; run < 40; run += 1) {
            const result = await new CancelUncollectedPickups(gate, {
              ...late(),
              tax: realTax(),
            }).execute(system, {});
            expect(result.ok).toBe(true);
            if ((await readyRow(o.sellerOrderId)).cancelled_at !== null) break;
            if (result.ok && result.value.expired === 0 && result.value.answered === 0) break;
          }
          expect(await readyRow(o.sellerOrderId)).toMatchObject({ cancel_kind: 'uncollected' });
          const inTime = await waitingPickup();
          const again = await new CancelUncollectedPickups(gate, {
            ...deps,
            clock: new FixedClock(readyAt.add({ hours: 2 })),
          }).execute(system, {});
          expect(again.ok).toBe(true);
          expect(await readyRow(inTime.sellerOrderId)).toMatchObject({ cancelled_at: null });
          expect(await refundRowOf(o.sellerOrderId)).toHaveLength(1);
        });

        it('never cancels a ready pickup paid before the automatic cancels existed (owner decision: only new orders)', async () => {
          // As 20261130100000 and 20261130190000 left it: accepted at its payment time, not marked.
          const old = await waitingPickup();
          await sql.query(
            `UPDATE ordering.seller_orders
                SET accepted_at = paid_at, accept_by = NULL, accept_target_at = NULL,
                    accept_reminded_at = NULL, auto_cancel_applies = false
              WHERE market_id = $1 AND id = $2`,
            [market.marketId, old.sellerOrderId],
          );
          const fresh = await waitingPickup();
          for (let run = 0; run < 40; run += 1) {
            const result = await new CancelUncollectedPickups(gate, late()).execute(system, {});
            expect(result.ok).toBe(true);
            if ((await readyRow(fresh.sellerOrderId)).cancelled_at !== null) break;
            if (result.ok && result.value.expired === 0 && result.value.answered === 0) break;
          }
          expect(await readyRow(fresh.sellerOrderId)).toMatchObject({ cancel_kind: 'uncollected' });
          expect(await readyRow(old.sellerOrderId)).toMatchObject({
            cancelled_at: null,
            cancel_kind: null,
          });
          // Named directly, the guarded stamp still refuses it: nothing written, Stripe never called.
          const calls = gateway.refunds.length;
          expect((await uncollected(old)).ok).toBe(false);
          expect(gateway.refunds).toHaveLength(calls);
          expect(await readyRow(old.sellerOrderId)).toMatchObject({ cancelled_at: null });
          expect(await refundRowOf(old.sellerOrderId)).toEqual([]);
          // The buyer can still collect it with the code.
          expect((await handOver(old)).ok).toBe(true);
          // Closed in the database too.
          const other = await waitingPickup();
          await sql.query(
            'UPDATE ordering.seller_orders SET auto_cancel_applies = false WHERE market_id = $1 AND id = $2',
            [market.marketId, other.sellerOrderId],
          );
          await expect(
            sql.query(
              `UPDATE ordering.seller_orders SET cancelled_at = now(), cancel_kind = 'uncollected'
                WHERE market_id = $1 AND id = $2`,
              [market.marketId, other.sellerOrderId],
            ),
          ).rejects.toThrow(/seller_orders_auto_cancel_applies_check/);
        });

        it('is closed in the database: only an accepted ready pickup, never another ready order, and the reason only for the platform', async () => {
          const instant = await waiting();
          expect((await accept(instant)).ok).toBe(true);
          await sql.query(
            'UPDATE ordering.seller_orders SET ready_at = now() WHERE market_id = $1 AND id = $2',
            [market.marketId, instant.sellerOrderId],
          );
          await expect(
            sql.query(
              `UPDATE ordering.seller_orders SET cancelled_at = now(), cancel_kind = 'uncollected'
                WHERE market_id = $1 AND id = $2`,
              [market.marketId, instant.sellerOrderId],
            ),
          ).rejects.toThrow(/seller_orders_uncollected_pickup_check/);
          // Any other kind still never cancels a ready order.
          await expect(
            sql.query(
              `UPDATE ordering.seller_orders SET cancelled_at = now(), cancel_kind = 'not-ready'
                WHERE market_id = $1 AND id = $2`,
              [market.marketId, instant.sellerOrderId],
            ),
          ).rejects.toThrow(/seller_orders_cancelled_check/);
          const unready = await pickupOrder();
          await expect(
            sql.query(
              `UPDATE ordering.seller_orders SET cancelled_at = now(), cancel_kind = 'uncollected'
                WHERE market_id = $1 AND id = $2`,
              [market.marketId, unready.sellerOrderId],
            ),
          ).rejects.toThrow(/seller_orders_uncollected_pickup_check/);
          const a = await waitingPickup();
          expect((await uncollected(a)).ok).toBe(true);
          const [stored] = (
            await sql.query<{ id: string }>(
              'SELECT id FROM ordering.refunds WHERE market_id = $1 AND seller_order_id = $2',
              [market.marketId, a.sellerOrderId],
            )
          ).rows;
          const insert = (actor: string, bearer: string) =>
            sql.query(
              `INSERT INTO ordering.refunds (id, market_id, tenant_id, order_id, seller_order_id, seller_id,
                 currency, gross_amount, tax_amount, shipping_gross_amount, shipping_tax_amount, reason,
                 actor_population, actor_account_id, state, stripe_idempotency_key, requested_at,
                 loss_bearer, loss_reason_code)
               SELECT $1, market_id, tenant_id, order_id, seller_order_id, seller_id, currency, 1, 0, 0, 0,
                      'not-collected', $2, $3::uuid, 'failed', $4, now(), $5,
                      CASE WHEN $5 = 'platform' THEN 'goodwill' END
                 FROM ordering.refunds WHERE market_id = $6 AND id = $7`,
              [
                ids.next(),
                actor,
                actor === 'system' ? null : ids.next(),
                `k-${ids.next()}`,
                bearer,
                market.marketId,
                stored!.id,
              ],
            );
          await expect(insert('admin', 'seller')).rejects.toThrow(/refunds_seller_actor_check/);
          await expect(insert('customer', 'seller')).rejects.toThrow(/refunds_seller_actor_check/);
          await expect(insert('system', 'platform')).rejects.toThrow(/refunds_seller_actor_check/);
        });

        it('is due exactly at the ready mark plus the grace, and answers a repeat with the same cancellation', async () => {
          const o = await waitingPickup();
          const grace = (await deps.policy.acceptanceRules(system))!.readyGraceHours;
          const before = {
            ...deps,
            clock: new FixedClock(readyAt.add({ hours: grace }).subtract({ milliseconds: 1 })),
          };
          expect(await uncollected(o, before)).toEqual({
            ok: false,
            error: { code: 'ordering.collect-not-due' },
          });
          const exactly = { ...deps, clock: new FixedClock(readyAt.add({ hours: grace })) };
          const first = await uncollected(o, exactly);
          expect(first.ok && first.value.cancelKind).toBe('uncollected');
          const stripeCalls = gateway.refunds.length;

          const again = await uncollected(o);

          expect(again.ok && again.value).toMatchObject({
            sellerOrderId: o.sellerOrderId,
            cancelKind: 'uncollected',
            refund: null,
          });
          expect(await refundRowOf(o.sellerOrderId)).toHaveLength(1);
          expect(gateway.refunds).toHaveLength(stripeCalls);
        });

        it('holds each Market to its own grace (AU 24 hours, ZZ 36)', async () => {
          class GraceByMarket extends AcceptanceOn {
            override async acceptanceRules(c: CallContext): Promise<AcceptanceRules | null> {
              const rules = await super.acceptanceRules(c);
              return rules === null
                ? null
                : { ...rules, readyGraceHours: c.market.marketId === 'AU' ? 24 : 36 };
            }
          }
          const o = await waitingPickup();
          const at30 = {
            ...deps,
            policy: new GraceByMarket(
              markets,
              new FixedServiceAreaReader(testAreas),
              testAcceptance,
              testPickupDays(markets),
              testPaymentWindow,
            ),
            clock: new FixedClock(readyAt.add({ hours: 30 })),
          };

          const result = await new CancelUncollectedPickups(gate, at30).execute(system, {});

          expect(result.ok).toBe(true);
          expect((await readyRow(o.sellerOrderId)).cancel_kind).toBe(
            code === 'AU' ? 'uncollected' : null,
          );
          expect(await uncollected(o, at30)).toEqual(
            code === 'AU'
              ? expect.objectContaining({ ok: true })
              : { ok: false, error: { code: 'ordering.collect-not-due' } },
          );
        });

        it('does nothing while the Market switch is off: no cancel, Stripe never called', async () => {
          const o = await waitingPickup();
          const off = {
            ...late(),
            policy: new RefundsOff(
              markets,
              new FixedServiceAreaReader(testAreas),
              testAcceptance,
              testPickupDays(markets),
              testPaymentWindow,
            ),
          };

          expect(await uncollected(o, off)).toEqual({
            ok: false,
            error: { code: 'ordering.refund-disabled' },
          });
          expect(await new CancelUncollectedPickups(gate, off).execute(system, {})).toEqual(
            ok({ expired: 0, answered: 0, skipped: [] }),
          );
          expect(await readyRow(o.sellerOrderId)).toMatchObject({ cancelled_at: null });
          expect(gateway.refunds).toHaveLength(0);
        });

        it('leaves an order with a refund waiting for Stripe out of the batch, so it never starves the due ones', async () => {
          const stuck = await waitingPickup();
          gateway.refundAnswers = 'pending';
          expect((await refund({ ...stuck, lineId: stuck.lineId }, 1)).ok).toBe(true);
          gateway.refundAnswers = 'succeeded';
          expect(await uncollected(stuck)).toEqual({
            ok: false,
            error: { code: 'ordering.refund-in-progress' },
          });
          const due = await waitingPickup();

          const found = await db.unitOfWork.run(
            market,
            async () =>
              ok(
                await deps.orders.findPickupUncollected(
                  market,
                  readyAt.add({ hours: 37 }),
                  24,
                  500,
                ),
              ),
            { readOnly: true },
          );

          const ids = found.ok ? found.value.map((e) => e.sellerOrderId) : [];
          expect(ids).toContain(due.sellerOrderId);
          expect(ids).not.toContain(stuck.sellerOrderId);
        });

        it('keeps the cancel when Stripe refuses the refund: the code stays dead, an admin refunds by hand', async () => {
          const o = await waitingPickup();
          gateway.refundFails = { code: 'payment.provider-rejected' };

          const result = await uncollected(o);

          gateway.refundFails = null;
          expect(result.ok && result.value).toMatchObject({
            cancelKind: 'uncollected',
            refund: { state: 'failed', reason: 'not-collected' },
          });
          expect(await readyRow(o.sellerOrderId)).toMatchObject({ cancel_kind: 'uncollected' });
          expect(await handOver(o)).toEqual({
            ok: false,
            error: { code: 'ordering.fulfilment-conflict' },
          });
          // Never cancelled twice: the job leaves it to an admin.
          const run = await new CancelUncollectedPickups(gate, late()).execute(system, {});
          expect(run.ok).toBe(true);
          expect((await refundRowOf(o.sellerOrderId)).map((r) => r.reason)).toEqual([
            'not-collected',
          ]);
        });
      });
    });

    describe('the caps on seller refunds (Hassan F2; owner decision 2026-11-11)', () => {
      let events: PendingEvent[];
      beforeEach(() => {
        events = [];
        deps = {
          ...deps,
          outbox: {
            append: (_context, pending) => {
              events.push(...pending);
              return Promise.resolve();
            },
          },
        };
      });
      const alerts = () =>
        events.filter((e) => e.type === 'ordering.seller-refund-limit-reached.v1');

      it('refuses every seller refund while no cap is set, and moves no money', async () => {
        const o = await paidOrder();
        await sql.query(
          'DELETE FROM ordering.seller_refund_limits WHERE market_id = $1 AND seller_id IS NULL',
          [market.marketId],
        );

        expect(await unavailable(o, 1)).toEqual({
          ok: false,
          error: { code: 'ordering.refund-limit-unset' },
        });
        expect(gateway.refunds).toHaveLength(0);
        expect((await rowsOf(o.sellerOrderId)).refunds).toHaveLength(0);
        // The admins are told to set one (Hassan), once a day.
        expect((await unavailable(o, 1)).ok).toBe(false);
        expect(alerts()).toHaveLength(1);
        expect(alerts()[0]).toMatchObject({ payload: { sellerId: o.sellerId, limit: 'unset' } });
      });

      it('refuses a refund past the count in 24 hours and alerts the admins once a day', async () => {
        const sellerId = ids.next<'Seller'>();
        await setCap(sellerId, 1, '9999999999');
        const first = await paidOrder(sellerId);
        const second = await paidOrder(sellerId);
        expect((await unavailable(first, 1)).ok).toBe(true);

        const refused = await unavailable(second, 1);
        const again = await unavailable(second, 1);

        const reached = {
          ok: false,
          error: { code: 'ordering.refund-limit-reached', limit: 'count' },
        };
        expect(refused).toEqual(reached);
        expect(again).toEqual(reached);
        expect((await rowsOf(second.sellerOrderId)).refunds).toHaveLength(0);
        expect(gateway.refunds).toHaveLength(1);
        expect(alerts()).toHaveLength(1);
        expect(alerts()[0]).toMatchObject({
          aggregateId: sellerId,
          aggregateVersion: 1,
          payload: { sellerId, limit: 'count' },
        });
        // Another shop is counted on its own.
        expect((await unavailable(await paidOrder(), 1)).ok).toBe(true);
      });

      it('refuses a refund that would pass the amount, and counts only the last 24 hours', async () => {
        const sellerId = ids.next<'Seller'>();
        // One unit fits; a second would pass the amount.
        await setCap(sellerId, 10, (unit + unit / 2n).toString());
        const o = await paidOrder(sellerId);
        expect((await unavailable(o, 1)).ok).toBe(true);

        expect(await unavailable(o, 1, 1)).toEqual({
          ok: false,
          error: { code: 'ordering.refund-limit-reached', limit: 'amount' },
        });
        expect(alerts()).toHaveLength(1);

        // A day later the first refund has left the window.
        const later = new FixedClock(T0.add({ hours: 24, seconds: 1 }));
        const nextDay = { ...deps, clock: later };
        const refundedNextDay = await new SellerMarkUnavailable(gate, nextDay).execute(
          sellerOf(sellerId),
          {
            sellerOrderId: o.sellerOrderId,
            lines: [{ orderLineId: o.lineId, quantity: 1 }],
            expectedRefunds: 1,
          },
        );
        expect(refundedNextDay.ok).toBe(true);
      });

      it('counts two refunds sent at once one after the other: never both past the cap', async () => {
        const sellerId = ids.next<'Seller'>();
        await setCap(sellerId, 1, '9999999999');
        const a = await paidOrder(sellerId);
        const b = await paidOrder(sellerId);

        const { results: both } = await inTurn(
          { at: 'guard', sellerId },
          [
            (wrap) => refundOne(wrap(deps), sellerId, a),
            (wrap) => refundOne(wrap(deps), sellerId, b),
          ],
          true,
        );

        expect(both.filter((r) => r.ok)).toHaveLength(1);
        expect(both.find((r) => !r.ok)).toEqual({
          ok: false,
          error: { code: 'ordering.refund-limit-reached', limit: 'count' },
        });
        expect(gateway.refunds).toHaveLength(1);
      });

      it("holds a new seller's guard row through the first refund's unit, and the second then counts it", async () => {
        const sellerId = ids.next<'Seller'>();
        await setCap(sellerId, 1, '9999999999');
        const a = await paidOrder(sellerId);
        const b = await paidOrder(sellerId);
        // The first refund stops right after it made and locked the seller's guard row; an
        // outside insert and lock of the row then ends with 55P03 (the row is held), and the
        // second, sent then, goes on only once the first committed. That the guard counts only
        // after it locked the row is read in guardSellerRefunds, not timed here: a second unit
        // waiting on the lock would again depend on this worker never pausing for 3 s.
        const {
          results: [first, second],
          first: went,
        } = await inTurn(
          { at: 'guard', sellerId },
          [
            (wrap) => refundOne(wrap(deps), sellerId, a),
            (wrap) => refundOne(wrap(deps), sellerId, b),
          ],
          false,
        );

        expect(went).toBe(0);
        expect(first.ok).toBe(true);
        expect(second).toEqual({
          ok: false,
          error: { code: 'ordering.refund-limit-reached', limit: 'count' },
        });
        expect(gateway.refunds).toHaveLength(1);
      });

      it("uses the seller's own cap over the default, and the default again once it is removed", async () => {
        const sellerId = ids.next<'Seller'>();
        const own = await setCap(sellerId, 1, '9999999999');
        expect(own).toMatchObject({ sellerId, inForce: 'own', own: { maxCount: 1, version: 1 } });
        expect(own.marketDefault).toMatchObject({ maxCount: 1000 });
        expect(own.own?.maxAmount).toEqual(money(9999999999n, currency));

        // A stale edit (another admin changed it first) is refused.
        expect(
          await setRefundLimit(limitDeps(), admin, {
            sellerId,
            maxCount: 2,
            maxAmount: '100',
            expectedVersion: 0,
          }),
        ).toEqual({ ok: false, error: { code: 'conflict.retry' } });
        expect(
          await removeRefundLimit(limitDeps(), admin, { sellerId, expectedVersion: 2 }),
        ).toEqual({
          ok: false,
          error: { code: 'conflict.retry' },
        });

        const removed = await removeRefundLimit(limitDeps(), admin, {
          sellerId,
          expectedVersion: 1,
        });
        expect(removed.ok && removed.value).toMatchObject({ inForce: 'market', own: null });
        expect(
          await removeRefundLimit(limitDeps(), admin, { sellerId, expectedVersion: 1 }),
        ).toEqual({
          ok: false,
          error: { code: 'ordering.refund-limit-not-found' },
        });
        const o = await paidOrder(sellerId);
        expect((await unavailable(o, 1)).ok).toBe(true);
        expect((await unavailable(o, 1, 1)).ok).toBe(true);

        const audited = await sql.query<{ action: string }>(
          `SELECT action FROM platform.audit_log
            WHERE market_id = $1 AND target_type = 'ordering.seller-refund-limit'
              AND $2 IN (after->>'sellerId', before->>'sellerId')
            ORDER BY action`,
          [market.marketId, sellerId],
        );
        expect(audited.rows.map((r) => r.action)).toEqual([
          'ordering.refund-limit.removed',
          'ordering.refund-limit.set',
        ]);
      });

      it('refuses a cap out of range and a seller id that is not one, writing nothing', async () => {
        expect(
          await setRefundLimit(limitDeps(), admin, {
            sellerId: 'nope',
            maxCount: 0,
            maxAmount: '0',
            expectedVersion: -1,
          }),
        ).toEqual({
          ok: false,
          error: {
            code: 'validation.failed',
            fields: [
              { path: 'sellerId', code: 'format' },
              { path: 'maxCount', code: 'range' },
              { path: 'maxAmount', code: 'range' },
              { path: 'expectedVersion', code: 'range' },
            ],
          },
        });
        const seller = sellerOf(ids.next<'Seller'>());
        expect(
          await setRefundLimit(limitDeps(), seller, {
            sellerId: null,
            maxCount: 5,
            maxAmount: '100',
            expectedVersion: 0,
          }),
        ).toEqual({ ok: false, error: { code: 'access.denied' } });
      });

      it('is closed in the database: counts, amounts and one default per Market', async () => {
        const insert = (sellerId: string | null, count: number, amount: string) =>
          sql.query(
            `INSERT INTO ordering.seller_refund_limits
               (id, market_id, tenant_id, seller_id, max_count, max_amount, currency, version, updated_at, updated_by_account_id)
             VALUES ($1, $2, $3, $4, $5, $6, $7, 1, now(), $8)`,
            [
              ids.next(),
              market.marketId,
              market.tenantId,
              sellerId,
              count,
              amount,
              currency,
              ids.next(),
            ],
          );
        await expect(insert(ids.next(), 0, '100')).rejects.toThrow(
          /seller_refund_limits_max_count_check/,
        );
        await expect(insert(ids.next(), 1001, '100')).rejects.toThrow(
          /seller_refund_limits_max_count_check/,
        );
        await expect(insert(ids.next(), 5, '0')).rejects.toThrow(
          /seller_refund_limits_max_amount_check/,
        );
        await expect(insert(null, 5, '100')).rejects.toThrow(/seller_refund_limits_default_key/);
        const sellerId = ids.next();
        await insert(sellerId, 5, '100');
        await expect(insert(sellerId, 6, '100')).rejects.toThrow(/seller_refund_limits_seller_key/);
      });
    });
  });

  describe('who bears the loss', () => {
    it('stores the seller by default, and the platform with its reason code, both audited', async () => {
      const o = await paidOrder();
      const bySeller = await refund(o, 1);
      // The refunds of one seller order are made one after the other, so their instants differ.
      const later = { ...deps, clock: new FixedClock(T0.add({ seconds: 5 })) };
      const byPlatform = await refund(o, 1, undefined, later, {
        lossBearer: 'platform',
        lossReasonCode: 'carrier-loss',
      });
      if (!bySeller.ok || !byPlatform.ok) throw new Error('refund');
      expect(bySeller.value).toMatchObject({ lossBearer: 'seller', lossReasonCode: null });
      expect(byPlatform.value).toMatchObject({
        lossBearer: 'platform',
        lossReasonCode: 'carrier-loss',
      });
      const stored = await sql.query<{
        id: string;
        loss_bearer: string;
        loss_reason_code: string | null;
      }>(
        `SELECT id, loss_bearer, loss_reason_code FROM ordering.refunds
          WHERE market_id = $1 AND seller_order_id = $2 ORDER BY requested_at, id`,
        [market.marketId, o.sellerOrderId],
      );
      expect(stored.rows.map((r) => [r.loss_bearer, r.loss_reason_code])).toEqual([
        ['seller', null],
        ['platform', 'carrier-loss'],
      ]);
      const audited = await sql.query<{ after: unknown }>(
        `SELECT after FROM platform.audit_log
          WHERE market_id = $1 AND target_id = $2 AND action = 'ordering.refund.requested'`,
        [market.marketId, byPlatform.value.refundId],
      );
      expect(audited.rows[0]!.after).toMatchObject({
        lossBearer: 'platform',
        lossReasonCode: 'carrier-loss',
      });
    });

    it('refuses a platform refund without a reason code, and a code for a seller refund', async () => {
      const o = await paidOrder();
      expect(await refund(o, 1, undefined, deps, { lossBearer: 'platform' })).toEqual({
        ok: false,
        error: {
          code: 'validation.failed',
          fields: [{ path: 'lossReasonCode', code: 'required' }],
        },
      });
      expect(await refund(o, 1, undefined, deps, { lossReasonCode: 'goodwill' })).toMatchObject({
        ok: false,
        error: { fields: [{ path: 'lossReasonCode', code: 'unexpected' }] },
      });
      expect(await refund(o, 1, undefined, deps, { lossBearer: 'customer' })).toMatchObject({
        ok: false,
        error: { fields: [{ path: 'lossBearer', code: 'value' }] },
      });
      expect((await rowsOf(o.sellerOrderId)).refunds).toEqual([]);
    });

    it('is closed in the database: a bearer from the list, a code exactly for the platform', async () => {
      const o = await paidOrder();
      const done = await refund(o, 1);
      if (!done.ok) throw new Error('refund');
      const insert = (bearer: string, reason: string | null) =>
        sql.query(
          `INSERT INTO ordering.refunds (id, market_id, tenant_id, order_id, seller_order_id, seller_id,
             currency, gross_amount, tax_amount, shipping_gross_amount, shipping_tax_amount, reason,
             actor_population, actor_account_id, state, stripe_idempotency_key, requested_at,
             loss_bearer, loss_reason_code)
           SELECT $1, market_id, tenant_id, order_id, seller_order_id, seller_id, currency, 1, 0, 0, 0,
                  'other', 'admin', actor_account_id, 'pending', $2, now(), $3, $4
             FROM ordering.refunds WHERE market_id = $5 AND id = $6`,
          [ids.next(), `k-${ids.next()}`, bearer, reason, market.marketId, done.value.refundId],
        );
      await expect(insert('customer', null)).rejects.toThrow(/refunds_loss_bearer_check/);
      await expect(insert('platform', null)).rejects.toThrow(/refunds_loss_pair_check/);
      await expect(insert('seller', 'goodwill')).rejects.toThrow(/refunds_loss_pair_check/);
      await expect(insert('platform', 'because')).rejects.toThrow(/refunds_loss_reason_code_check/);
    });
  });

  describe('the seller ledger step', () => {
    /** Writes the paid seller orders into the ledger, 20 at a time, until none is left. */
    const recordPaid = async () => {
      for (let run = 0; run < 50; run += 1) {
        const result = await new RecordLedger(gate, deps).execute(system, {});
        if (!result.ok) throw new Error('ledger step refused');
        if (result.value.recorded === 0 && result.value.failed.length === 0) return;
      }
    };
    const step = () => new RecordRefundLedger(gate, deps).execute(system, {});
    /** Runs the step until it has nothing of this file's left to do (earlier tests leave refunds). */
    const drain = async () => {
      for (let run = 0; run < 20; run += 1) {
        const result = await step();
        if (!result.ok) throw new Error('step refused');
        if (result.value.recorded === 0 && result.value.failed.length === 0) return;
      }
    };
    const marker = async (refundId: string) =>
      (
        await sql.query<{ ledger_recorded_at: Date | null; ledger_attempts: number }>(
          'SELECT ledger_recorded_at, ledger_attempts FROM ordering.refunds WHERE market_id = $1 AND id = $2',
          [market.marketId, refundId],
        )
      ).rows[0]!;

    it('waits for the seller order paid facts, then sends the refund ids and numbers once', async () => {
      const o = await paidOrder();
      const done = await refund(o, 2, (shipping / 2n).toString());
      if (!done.ok) throw new Error('refund');

      await drain();
      expect(commission.refundsRecorded.map((r) => r.refundId)).not.toContain(done.value.refundId);
      expect((await marker(done.value.refundId)).ledger_recorded_at).toBeNull();

      await recordPaid();
      await drain();
      const sent = commission.refundsRecorded.find((r) => r.refundId === done.value.refundId);
      const shippingGross = inclusive ? shipping : shipping + shippingTax;
      expect(sent).toMatchObject({
        orderId: o.orderId,
        sellerOrderId: o.sellerOrderId,
        sellerId: o.sellerId,
        currency,
        lossBearer: 'seller',
        lines: [{ orderLineId: o.lineId, lineQuantity: 3, unitsBefore: 0, units: 2 }],
        shipping: { refundedBefore: 0n, refundedAfter: shipping / 2n, charge: shippingGross },
      });
      expect(sent?.settledAt.epochMilliseconds).toBe(T0.epochMilliseconds);
      expect((await marker(done.value.refundId)).ledger_recorded_at).not.toBeNull();
      // Marked once: another run sends nothing again.
      const count = commission.refundsRecorded.length;
      await drain();
      expect(commission.refundsRecorded).toHaveLength(count);
    });

    it('sends the cumulative units and shipping of a second partial refund', async () => {
      const o = await paidOrder();
      await recordPaid();
      const half = shipping / 2n;
      const first = await refund(o, 1, half.toString());
      const later = { ...deps, clock: new FixedClock(T0.add({ seconds: 5 })) };
      const second = await refund(o, 1, half.toString(), later);
      if (!first.ok || !second.ok) throw new Error('refund');
      await drain();
      const second_ = commission.refundsRecorded.find((r) => r.refundId === second.value.refundId);
      expect(second_?.lines).toEqual([
        { orderLineId: o.lineId, lineQuantity: 3, unitsBefore: 1, units: 1 },
      ]);
      expect(second_?.shipping).toMatchObject({ refundedBefore: half, refundedAfter: half * 2n });
    });

    it('marks a platform-borne refund handled too, with the bearer for commission-payouts to see', async () => {
      const o = await paidOrder();
      await recordPaid();
      const done = await refund(o, 1, undefined, deps, {
        lossBearer: 'platform',
        lossReasonCode: 'goodwill',
      });
      if (!done.ok) throw new Error('refund');
      await drain();
      expect(
        commission.refundsRecorded.find((r) => r.refundId === done.value.refundId)?.lossBearer,
      ).toBe('platform');
      expect((await marker(done.value.refundId)).ledger_recorded_at).not.toBeNull();
    });

    it('counts each refusal, reports a stuck refund once at five, and still records the rest', async () => {
      const o = await paidOrder();
      await recordPaid();
      const stuck = await refund(o, 1);
      const other = await paidOrder();
      await recordPaid();
      const fine = await refund(other, 1);
      if (!stuck.ok || !fine.ok) throw new Error('refund');
      commission.refundFails = { code: 'commission-payouts.ledger-inconsistent' };
      commission.refundFailOnly = stuck.value.refundId;

      const reported: unknown[] = [];
      for (let run = 0; run < 6; run += 1) {
        const result = await step();
        if (!result.ok) throw new Error('step refused');
        reported.push(...result.value.stuck.filter((s) => s.refundId === stuck.value.refundId));
      }
      expect(reported).toEqual([
        {
          refundId: stuck.value.refundId,
          attempts: 5,
          code: 'commission-payouts.ledger-inconsistent',
        },
      ]);
      expect(await marker(stuck.value.refundId)).toMatchObject({
        ledger_recorded_at: null,
        ledger_attempts: 6,
      });
      expect((await marker(fine.value.refundId)).ledger_recorded_at).not.toBeNull();

      // Once the ledger accepts it, it is recorded.
      commission.refundFails = null;
      await drain();
      expect((await marker(stuck.value.refundId)).ledger_recorded_at).not.toBeNull();
    });

    it('marks a refund of a seller order that never reached the ledger, without sending it', async () => {
      const o = await paidOrder();
      const done = await refund(o, 1);
      if (!done.ok) throw new Error('refund');
      await sql.query(
        `UPDATE ordering.seller_orders SET ledger_state = 'not-applicable' WHERE market_id = $1 AND id = $2`,
        [market.marketId, o.sellerOrderId],
      );
      await drain();
      expect(commission.refundsRecorded.map((r) => r.refundId)).not.toContain(done.value.refundId);
      expect((await marker(done.value.refundId)).ledger_recorded_at).not.toBeNull();
    });

    it('lets a settled refund take its ledger marker once, never clear it, and never a pending one', async () => {
      const o = await paidOrder();
      await recordPaid();
      const done = await refund(o, 1);
      if (!done.ok) throw new Error('refund');
      const scope = [market.marketId, done.value.refundId];
      await expect(
        sql.query(
          'UPDATE ordering.refunds SET ledger_attempts = ledger_attempts + 1 WHERE market_id = $1 AND id = $2',
          scope,
        ),
      ).resolves.toBeDefined();
      await sql.query(
        'UPDATE ordering.refunds SET ledger_recorded_at = now() WHERE market_id = $1 AND id = $2',
        scope,
      );
      await expect(
        sql.query(
          'UPDATE ordering.refunds SET ledger_recorded_at = NULL WHERE market_id = $1 AND id = $2',
          scope,
        ),
      ).rejects.toThrow(/ledger marker never changes/);
      await expect(
        sql.query(
          'UPDATE ordering.refunds SET ledger_attempts = 0 WHERE market_id = $1 AND id = $2',
          scope,
        ),
      ).rejects.toThrow(/ledger attempts only grow/);
      await expect(
        sql.query(
          'UPDATE ordering.refunds SET gross_amount = gross_amount WHERE market_id = $1 AND id = $2',
          scope,
        ),
      ).rejects.toThrow(/permission denied/);

      gateway.refundFails = { code: 'payment.provider-unavailable' };
      const pending = await refund(o, 1);
      if (!pending.ok) throw new Error('refund');
      await expect(
        sql.query(
          'UPDATE ordering.refunds SET ledger_recorded_at = now() WHERE market_id = $1 AND id = $2',
          [market.marketId, pending.value.refundId],
        ),
      ).rejects.toThrow(/refunds_ledger_check|only a settled refund reaches the ledger/);
    });
  });
  describe('with the real seller ledger', () => {
    let real: OrderingDependencies;
    let ledger: PrismaLedgerRepository;
    let announced: string[];

    beforeEach(() => {
      announced = [];
      ledger = new PrismaLedgerRepository(db.service);
      const sellerSettings = new PrismaSellerSettingRepository(db.service);
      const marketNumbers = new PrismaMarketCommissionRepository(db.service);
      const ledgerDeps: CommissionPayoutsDependencies = {
        unitOfWork: db.unitOfWork,
        ledger,
        documents: new PrismaCommissionDocumentRepository(db.service),
        rewards: new PrismaCommissionRewardRepository(db.service),
        policy: new ConfigCommissionPolicy(markets, new FakeTaxTopics()),
        commissionTax: new FakeCommissionTax(),
        categories: new FakeCommissionCategories(),
        offerCategories: new MemoryOfferCategories(),
        marketCommission: new MarketCommissionReader(
          new ConfigCommissionPolicy(markets, new FakeTaxTopics()),
          marketNumbers,
        ),
        sellerSettings,
        terms: new PayoutTermsResolver(
          new ConfigPayoutTermsPolicy(markets),
          marketNumbers,
          sellerSettings,
        ),
        anchors: new PrismaEligibilityAnchorRepository(db.service),
        holds: new PrismaPayoutHoldRepository(db.service),
        disputes: { decisionsForSeller: () => Promise.resolve([]) },
        sellers: {
          exists: () => Promise.resolve(true),
          inPayoutReview: () => Promise.resolve(false),
        },
        // Only the ledger paths run here: the payout schedule and the step-up are not used. The
        // outbox records each posting's `commission-payouts.ledger-recorded.v1` (PR 11).
        cursors: new PrismaPayoutCursorRepository(db.service),
        outbox: {
          append: (_context, events) => {
            announced.push(...events.map((event) => event.type));
            return Promise.resolve();
          },
        },
        authorisation: { check: () => Promise.reject(new Error('not used')) },
        stepUp: { consume: () => Promise.reject(new Error('not used')) },
        names: { namesOf: () => Promise.reject(new Error('not used')) },
        audit,
        review: {
          openReview: () => Promise.reject(new Error('not used')),
          closeReview: () => Promise.reject(new Error('not used')),
          areaPolicy: () => Promise.reject(new Error('not used')),
        },
        ids,
        clock,
      };
      real = {
        ...deps,
        commission: {
          commissionRates: () => Promise.reject(new Error('not used')),
          recordSellerOrderPaid: (context, paid) =>
            new RecordSellerOrderPaid(gate, ledgerDeps).execute(context, paid),
          recordRefund: (context, facts) =>
            new RecordRefund(gate, ledgerDeps).execute(context, facts),
          recordSellerOrderDelivered: () => Promise.reject(new Error('not used')),
          sellerLostDisputes: () => Promise.reject(new Error('not used')),
          ownCommissionOn: () => Promise.reject(new Error('not used')),
          ownCommissionsOn: () => Promise.reject(new Error('not used')),
          recordSellerCashback: () => Promise.reject(new Error('not used')),
          sellerOrderPayoutAnchor: () => Promise.reject(new Error('not used')),
          recordSellerCashbackReturn: () => Promise.reject(new Error('not used')),
          recordSellerPoints: () => Promise.reject(new Error('not used')),
          sellerOrderRelease: () => Promise.reject(new Error('not used')),
          sellerOrdersLostToDisputes: () => Promise.reject(new Error('not used')),
        },
      };
    });

    const settle = async () => {
      for (let run = 0; run < 50; run += 1) {
        const paid = await new RecordLedger(gate, real).execute(system, {});
        const done = await new RecordRefundLedger(gate, real).execute(system, {});
        if (!paid.ok || !done.ok) throw new Error('step refused');
        expect(done.value.failed).toEqual([]);
        if (paid.value.recorded === 0 && done.value.recorded === 0) return;
      }
    };
    const kinds = async (o: { sellerOrderId: string; sellerId: Id<'Seller'> }) => {
      const rows = await value(() => ledger.list(market, o.sellerId, { limit: 100, after: null }));
      const by = (kind: LedgerKind) =>
        rows.filter((r) => r.kind === kind).reduce((n, r) => n + r.amount.amount, 0n);
      return { rows, by };
    };
    const value = <T>(work: () => Promise<T>) =>
      db.unitOfWork
        .run(market, async () => ok(await work()))
        .then((r) => {
          if (!r.ok) throw new Error('unit failed');
          return r.value;
        });
    const later = (seconds: number) => ({ ...real, clock: new FixedClock(T0.add({ seconds })) });
    const charge = inclusive ? shipping : shipping + shippingTax;

    it('reverses the sale, the commission and the delivery fee exactly over three partial refunds', async () => {
      const o = await paidOrder();
      const half = charge / 2n;
      const a = await refund(o, 1, half.toString(), later(0));
      const b = await refund(o, 1, undefined, later(5));
      const c = await refund(o, 1, (charge - half).toString(), later(10));
      if (!a.ok || !b.ok || !c.ok) throw new Error('refund');
      await settle();

      const { rows, by } = await kinds(o);
      expect(by('sale')).toBe(3300n);
      expect(by('refund-sale')).toBe(by('sale'));
      expect(by('refund-commission')).toBe(by('commission'));
      expect(by('refund-shipping')).toBe(by('shipping'));
      expect(by('shipping')).toBe(shipping);
      // Three refunds, each with its own sale and commission row; two with a shipping row.
      expect(rows.filter((r) => r.kind === 'refund-sale')).toHaveLength(3);
      expect(rows.filter((r) => r.kind === 'refund-commission')).toHaveLength(3);
      expect(rows.filter((r) => r.kind === 'refund-shipping')).toHaveLength(2);
      expect(
        rows.filter((r) => r.kind === 'refund-commission').every((r) => r.rateBps === 1500),
      ).toBe(true);
      const sums = await value(() => ledger.sums(market, o.sellerId));
      expect(totalsOf(Object.fromEntries(sums.map((x) => [x.kind, x.amount]))).balance).toBe(0n);
    });

    it('leaves the seller its whole share when the platform bears the loss', async () => {
      const o = await paidOrder();
      const platform = await refund(o, 1, undefined, later(0), {
        lossBearer: 'platform',
        lossReasonCode: 'platform-error',
      });
      const seller = await refund(o, 1, undefined, later(5));
      if (!platform.ok || !seller.ok) throw new Error('refund');
      await settle();

      const { rows, by } = await kinds(o);
      // Only the second unit is the seller's loss: the share of unit 2 on the cumulative scale.
      expect(rows.filter((r) => r.kind === 'refund-sale')).toHaveLength(1);
      expect(rows.find((r) => r.kind === 'refund-sale')?.sourceId).toBe(seller.value.refundId);
      expect(by('refund-sale')).toBe(1100n);
      // The platform refund is still marked handled.
      const marks = await sql.query<{ ledger_recorded_at: Date | null }>(
        'SELECT ledger_recorded_at FROM ordering.refunds WHERE market_id = $1 AND id = $2',
        [market.marketId, platform.value.refundId],
      );
      expect(marks.rows[0]!.ledger_recorded_at).not.toBeNull();
    });

    it('records nothing twice when the step runs again, and lets a balance go negative', async () => {
      const o = await paidOrder();
      const whole = await refund(o, 3, charge.toString());
      if (!whole.ok) throw new Error('refund');
      await settle();
      const before = (await kinds(o)).rows.length;
      const postings = announced.length;
      expect(postings).toBeGreaterThan(0);
      await settle();
      expect((await kinds(o)).rows).toHaveLength(before);
      // A replay that inserts nothing announces nothing.
      expect(announced).toHaveLength(postings);
      // A debit with nothing against it (here a
      // dispute debit added by hand) takes the balance below zero.
      await sql.query(
        `INSERT INTO commission_payouts.ledger_entries (id, market_id, tenant_id, seller_id, order_id,
           seller_order_id, kind, amount, currency, source_id, occurred_at, recorded_at)
         VALUES ($1, $2, $3, $4, $5, $6, 'dispute-debit', 100, $7, $8, now(), now())`,
        [
          ids.next(),
          market.marketId,
          market.tenantId,
          o.sellerId,
          o.orderId,
          o.sellerOrderId,
          currency,
          ids.next(),
        ],
      );
      const sums = await value(() => ledger.sums(market, o.sellerId));
      expect(totalsOf(Object.fromEntries(sums.map((x) => [x.kind, x.amount]))).balance).toBe(-100n);
    });

    describe('the delivery fee when the platform delivers', () => {
      // The seller's share of the goods: the sale less 15 % of the sale without its tax.
      const goodsShare = 3300n - (inclusive ? 450n : 495n);
      const balance = async (o: { sellerId: Id<'Seller'> }) => {
        const sums = await value(() => ledger.sums(market, o.sellerId));
        return totalsOf(Object.fromEntries(sums.map((x) => [x.kind, x.amount]))).balance;
      };
      /** What the payout run would pay for the seller order. */
      const payable = async (o: { sellerOrderId: string; sellerId: Id<'Seller'> }) =>
        (await value(() => ledger.netBySellerOrder(market, o.sellerId, currency))).find(
          (row) => row.sellerOrderId === o.sellerOrderId,
        )?.net;
      const freeDelivery = {
        courier: true,
        discounts: { line: 0n, shipping },
        ...(inclusive ? {} : { fee: { amount: shipping, tax: 0n } }),
      };
      const pickup = { deliveryMethod: 'pickup' as const, fee: { amount: 0n, tax: 0n } };
      const shippingRows = async (o: { sellerOrderId: string; sellerId: Id<'Seller'> }) =>
        (await kinds(o)).rows.filter((r) => r.kind === 'shipping' || r.kind === 'refund-shipping');

      it('gives each seller of one order its goods only: courier, free delivery and pickup', async () => {
        const parts = await paidParts([{ courier: true }, freeDelivery, pickup]);
        await settle();
        for (const o of parts) {
          expect(await shippingRows(o)).toEqual([]);
          expect(await balance(o)).toBe(goodsShare);
          expect(await payable(o)).toBe(goodsShare);
        }
      });

      it('refunds a courier order in parts, fee included, down to exactly zero', async () => {
        const o = (await paidParts([{ courier: true }]))[0]!;
        await settle();
        const half = charge / 2n;
        const a = await refund(o, 1, half.toString(), later(0));
        const b = await refund(o, 0, (charge - half).toString(), later(5));
        if (!a.ok || !b.ok) throw new Error('refund');
        await settle();
        // One unit of three is back; the fee moved nothing.
        expect(await balance(o)).toBe((goodsShare * 2n) / 3n);
        const c = await refund(o, 2, undefined, later(10));
        if (!c.ok) throw new Error('refund');
        await settle();
        expect(await shippingRows(o)).toEqual([]);
        expect(await balance(o)).toBe(0n);
      });

      it('leaves nothing with the seller once the goods, or a free delivery order, are refunded', async () => {
        const [courier, free, other] = await paidParts([
          { courier: true },
          freeDelivery,
          { courier: true },
        ]);
        await settle();
        for (const o of [courier!, free!]) {
          expect((await refund(o, 3)).ok).toBe(true);
        }
        await settle();
        expect(await balance(courier!)).toBe(0n);
        expect(await balance(free!)).toBe(0n);
        expect(await balance(other!)).toBe(goodsShare);
      });

      it('keeps the goods share, without the fee, when the platform bears a full refund', async () => {
        const o = (await paidParts([{ courier: true }]))[0]!;
        const done = await refund(o, 3, charge.toString(), later(0), {
          lossBearer: 'platform',
          lossReasonCode: 'carrier-loss',
        });
        expect(done.ok).toBe(true);
        await settle();
        expect(await balance(o)).toBe(goodsShare);
      });

      it('handles a refund of the fee alone when every line was free (no ledger rows at all)', async () => {
        const o = (
          await paidParts([{ courier: true, discounts: { line: 3300n, shipping: 0n }, tax: 0n }])
        )[0]!;
        const done = await refund(o, 0, charge.toString());
        if (!done.ok) throw new Error('refund');
        await settle();
        expect((await kinds(o)).rows).toEqual([]);
        const marks = await sql.query<{ ledger_recorded_at: Date | null }>(
          'SELECT ledger_recorded_at FROM ordering.refunds WHERE market_id = $1 AND id = $2',
          [market.marketId, done.value.refundId],
        );
        expect(marks.rows[0]!.ledger_recorded_at).not.toBeNull();
      });

      it('still reverses the fee of a courier order recorded before this rule', async () => {
        const o = (await paidParts([{ courier: true }]))[0]!;
        // As the old ledger step sent it: the fee as the seller's.
        const old: OrderingDependencies = {
          ...real,
          commission: {
            ...real.commission,
            recordSellerOrderPaid: (context, paid) =>
              real.commission.recordSellerOrderPaid(context, { ...paid, shipping }),
          },
        };
        const recorded = await new RecordLedger(gate, old).execute(system, {});
        expect(recorded).toMatchObject({ ok: true, value: { failed: [] } });
        expect(await balance(o)).toBe(goodsShare + shipping);
        const half = charge / 2n;
        const a = await refund(o, 1, half.toString(), later(0));
        const b = await refund(o, 2, (charge - half).toString(), later(5));
        if (!a.ok || !b.ok) throw new Error('refund');
        await settle();
        expect((await kinds(o)).by('refund-shipping')).toBe(shipping);
        expect(await balance(o)).toBe(0n);
      });
    });
  });

  describe('cancel and refund (order detail decision 1)', () => {
    const cancel = (orderId: Id<'Order'>, use: OrderingDependencies = deps, reason = 'other') =>
      new AdminCancelOrder(gate, use).execute(admin, { orderId, reason });
    const seller = (sellerId: Id<'Seller'>) =>
      testCallContext(
        market,
        testAuthenticatedActor(market, {
          population: 'seller',
          accountId: ids.next<'Account'>(),
          sessionId: ids.next<'Session'>(),
          sellerId,
        }),
      );
    const readyAt = async (sellerOrderId: string) =>
      (
        await sql.query<{ ready_at: Date | null }>(
          'SELECT ready_at FROM ordering.seller_orders WHERE market_id = $1 AND id = $2',
          [market.marketId, sellerOrderId],
        )
      ).rows[0]?.ready_at;

    it('is refused in an acting-as session and from another Market, writing nothing', async () => {
      const o = await paidOrder();
      expect(
        await new AdminCancelOrder(gate, deps).execute(actingAsAdmin(), {
          orderId: o.orderId,
          reason: 'other',
        }),
      ).toEqual({ ok: false, error: { code: 'access.denied' } });
      expect(
        await new AdminCancelOrder(gate, deps).execute(otherMarketAdmin(), {
          orderId: o.orderId,
          reason: 'other',
        }),
      ).toEqual({ ok: false, error: { code: 'ordering.order-not-found' } });
      expect(gateway.refunds).toHaveLength(0);
      expect((await rowsOf(o.sellerOrderId)).refunds).toHaveLength(0);
    });

    it('refunds every unit and the whole delivery fee in one step, audited, and lists them on the page', async () => {
      const o = await paidOrder();
      const shipments = new PrismaAdminShipmentListReader(db.service);
      const stageCounts = () =>
        db.unitOfWork.run(market, async () => ok(await shipments.countByStage(market)), {
          readOnly: true,
        });
      const before = await stageCounts();
      if (!before.ok) throw new Error('shipment counts failed');

      const done = await cancel(o.orderId);

      if (!done.ok) throw new Error(`cancel: ${done.error.code}`);
      expect(done.value.refunds).toHaveLength(1);
      expect(done.value.refunds[0]).toMatchObject({
        sellerOrderId: o.sellerOrderId,
        state: 'succeeded',
        reason: 'other',
        lossBearer: 'seller',
        amount: { amount: total, currency },
        lines: [{ orderLineId: o.lineId, quantity: 3 }],
      });
      expect(gateway.refunds.map((r) => r.amount)).toEqual([total]);
      expect((await rowsOf(o.sellerOrderId)).refunded).toBe(total.toString());
      // The Shipments list moves it from To prepare to Cancelled (it is still a paid order; a
      // cancellation wins over the refund in full, seller accept flow phase 5).
      expect(await inFull(o.sellerOrderId)).toBe(true);
      const listed = await db.unitOfWork.run(
        market,
        async () =>
          ok(
            await shipments.page(
              market,
              { ...NO_SHIPMENT_FILTER, reference: o.sellerOrderId },
              { key: 'paid', direction: 'desc' },
              0,
              10,
            ),
          ),
        { readOnly: true },
      );
      if (!listed.ok) throw new Error('shipments read failed');
      expect(listed.value.map(shipmentStage)).toEqual(['cancelled']);
      expect(listed.value[0]).toMatchObject({ cancelKind: 'admin', rejectReason: null });
      const tab = await db.unitOfWork.run(
        market,
        async () =>
          ok(
            await shipments.page(
              market,
              { ...NO_SHIPMENT_FILTER, reference: o.sellerOrderId, stage: 'to-prepare' },
              { key: 'paid', direction: 'desc' },
              0,
              10,
            ),
          ),
        { readOnly: true },
      );
      expect(tab.ok && tab.value).toEqual([]);
      // The Cancelled tab finds it (also by who cancelled it), and the counts move it from To
      // prepare to Cancelled; the Refunded tab no longer holds it.
      const refundedTab = await db.unitOfWork.run(
        market,
        async () =>
          ok(
            await shipments.page(
              market,
              {
                ...NO_SHIPMENT_FILTER,
                reference: o.sellerOrderId,
                stage: 'cancelled',
                cancelKind: 'admin',
              },
              { key: 'paid', direction: 'desc' },
              0,
              10,
            ),
          ),
        { readOnly: true },
      );
      if (!refundedTab.ok) throw new Error('shipments read failed');
      expect(refundedTab.value.map((r) => r.sellerOrderId)).toEqual([o.sellerOrderId]);
      const after = await stageCounts();
      if (!after.ok) throw new Error('shipment counts failed');
      expect(after.value.cancelled).toBe(before.value.cancelled + 1);
      expect(after.value.refunded).toBe(before.value.refunded);
      expect(after.value.toPrepare).toBe(before.value.toPrepare - 1);
      const audit = await sql.query<{ action: string; after: unknown }>(
        `SELECT action, after FROM platform.audit_log
          WHERE market_id = $1 AND target_type = 'ordering.order' AND target_id = $2`,
        [market.marketId, o.orderId],
      );
      expect(audit.rows).toEqual([
        {
          action: 'ordering.order.cancel-requested',
          after: {
            amount: { amount: total.toString(), currency },
            reason: 'other',
            lossBearer: 'seller',
            lossReasonCode: null,
            refundCount: 1,
          },
        },
      ]);
      const page = await new AdminViewOrder(gate, deps).execute(admin, { orderId: o.orderId });
      if (!page.ok) throw new Error('page');
      expect(page.value.refundsEnabled).toBe(true);
      expect(page.value.sellerOrders[0]!.sellerOrderId).toBe(o.sellerOrderId);
      expect(page.value.refunds.map((r) => [r.refundId, r.state, r.creditNoteId])).toEqual([
        [done.value.refunds[0]!.refundId, 'succeeded', done.value.refunds[0]!.creditNoteId],
      ]);

      expect(await cancel(o.orderId)).toEqual({
        ok: false,
        error: { code: 'ordering.cancel-nothing-left' },
      });
    });

    it('gives back only what earlier refunds left', async () => {
      const o = await paidOrder();
      const first = await refund(o, 1);
      if (!first.ok) throw new Error('refund');

      const done = await cancel(o.orderId);

      if (!done.ok) throw new Error(`cancel: ${done.error.code}`);
      expect(done.value.refunds[0]!.lines).toEqual([
        expect.objectContaining({ orderLineId: o.lineId, quantity: 2 }),
      ]);
      expect(BigInt(done.value.refunds[0]!.amount.amount) + BigInt(first.value.amount.amount)).toBe(
        total,
      );
    });

    it('is refused once a seller marked its part ready, writing nothing', async () => {
      const o = await paidOrder();
      const ready = await new SellerMarkOrderReady(gate, deps).execute(seller(o.sellerId), {
        sellerOrderId: o.sellerOrderId,
      });
      if (!ready.ok) throw new Error(`ready: ${ready.error.code}`);

      expect(await cancel(o.orderId)).toEqual({
        ok: false,
        error: { code: 'ordering.cancel-too-late' },
      });
      expect(await rowsOf(o.sellerOrderId)).toEqual({ refunded: '0', refunds: [], notes: [] });
      expect(gateway.refunds).toHaveLength(0);
    });

    it('rolls every refund back when a seller marks ready between the read and the write', async () => {
      const o = await paidOrder();
      const orders = deps.orders;
      let reads = 0;
      const racing = Object.create(orders) as typeof orders;
      racing.findById = async (m, id) => {
        const found = await orders.findById(m, id);
        reads += 1;
        // The seller's ready mark commits right after the cancellation's first read.
        if (reads === 1) {
          await sql.query(
            `UPDATE ordering.seller_orders SET ready_at = now() WHERE market_id = $1 AND id = $2`,
            [market.marketId, o.sellerOrderId],
          );
        }
        return found;
      };

      expect(await cancel(o.orderId, { ...deps, orders: racing })).toEqual({
        ok: false,
        error: { code: 'ordering.cancel-too-late' },
      });
      expect(await rowsOf(o.sellerOrderId)).toEqual({ refunded: '0', refunds: [], notes: [] });
      expect(gateway.refunds).toHaveLength(0);
    });

    it('stops the seller marking a cancelled order ready, and the ready time stays empty', async () => {
      const o = await paidOrder();
      const done = await cancel(o.orderId);
      if (!done.ok) throw new Error(`cancel: ${done.error.code}`);

      const ready = await new SellerMarkOrderReady(gate, deps).execute(seller(o.sellerId), {
        sellerOrderId: o.sellerOrderId,
      });

      expect(ready).toEqual({ ok: false, error: { code: 'ordering.seller-order-refunded' } });
      expect(await readyAt(o.sellerOrderId)).toBeNull();
    });

    describe('the cancellation itself (BUG-017)', () => {
      const cancelledRow = async (sellerOrderId: string) =>
        (
          await sql.query<{ cancelled_at: Date | null; stock_released_at: Date | null }>(
            `SELECT cancelled_at, stock_released_at FROM ordering.seller_orders
              WHERE market_id = $1 AND id = $2`,
            [market.marketId, sellerOrderId],
          )
        ).rows[0];
      const fakeInventory = () => deps.inventory as FakeInventory;
      const record = () => new RecordShipments(gate, deps).execute(system, {});
      /**
       * Earlier tests of this file cancelled orders too (the deadline job many at once): all of
       * their stock goes back first.
       */
      const drain = async () => {
        for (let run = 0; run < 100; run += 1) {
          const done = await record();
          if (!done.ok || done.value.released === 0) return;
        }
      };

      it('stamps the seller order cancelled and the order pages show it cancelled, still paid', async () => {
        const o = await paidOrder();
        expect((await cancelledRow(o.sellerOrderId))?.cancelled_at).toBeNull();

        const done = await cancel(o.orderId);

        if (!done.ok) throw new Error(`cancel: ${done.error.code}`);
        expect((await cancelledRow(o.sellerOrderId))?.cancelled_at).toBeInstanceOf(Date);
        const page = await new AdminViewOrder(gate, deps).execute(admin, { orderId: o.orderId });
        if (!page.ok) throw new Error('page');
        expect(page.value.status).toBe('confirmed');
        expect(page.value.paymentState).toBe('captured');
        expect(page.value.cancelReason).toBe('admin-cancelled');
        expect(page.value.cancelledAt).not.toBeNull();
        expect(page.value.sellerOrders[0]!.cancelledAt).toEqual(page.value.cancelledAt);
        const activity = await new AdminViewOrderActivity(gate, deps).execute(admin, {
          orderId: o.orderId,
        });
        if (!activity.ok) throw new Error('activity');
        expect(activity.value.events.filter((e) => e.kind === 'order-cancelled')).toEqual([
          expect.objectContaining({ by: 'admin', reason: 'admin-cancelled' }),
        ]);
      });

      it('gives the stock back through the worker, once', async () => {
        await drain();
        const o = await paidOrder();
        const done = await cancel(o.orderId);
        if (!done.ok) throw new Error(`cancel: ${done.error.code}`);
        const before = fakeInventory().calls.length;

        const first = await record();

        expect(first).toMatchObject({ ok: true, value: { released: 1, failed: [] } });
        expect(fakeInventory().calls.slice(before)).toEqual([`cancel-line:${o.lineId}`]);
        expect((await cancelledRow(o.sellerOrderId))?.stock_released_at).toBeInstanceOf(Date);
        // Released once: the next run finds nothing.
        expect(await record()).toMatchObject({ ok: true, value: { released: 0, failed: [] } });
        expect(fakeInventory().calls.slice(before)).toEqual([`cancel-line:${o.lineId}`]);
      });

      it('leaves a seller order inventory refused for the next run', async () => {
        await drain();
        const o = await paidOrder();
        const done = await cancel(o.orderId);
        if (!done.ok) throw new Error(`cancel: ${done.error.code}`);
        const inventory = fakeInventory();
        inventory.cancelLineFails = { code: 'conflict.retry' };
        try {
          expect(await record()).toMatchObject({
            ok: true,
            value: {
              released: 0,
              failed: [{ sellerOrderId: o.sellerOrderId, code: 'conflict.retry' }],
            },
          });
          expect((await cancelledRow(o.sellerOrderId))?.stock_released_at).toBeNull();
        } finally {
          inventory.cancelLineFails = null;
        }
        expect(await record()).toMatchObject({ ok: true, value: { released: 1, failed: [] } });
      });

      it('keeps a cancelled order from being marked ready even after its refund failed', async () => {
        const o = await paidOrder();
        gateway.refundFails = { code: 'payment.provider-rejected' };
        const done = await cancel(o.orderId);
        gateway.refundFails = null;
        if (!done.ok) throw new Error(`cancel: ${done.error.code}`);
        expect(done.value.refunds.map((r) => r.state)).toEqual(['failed']);
        // The failed refund cleared refunded-in-full; the cancellation still holds.
        expect(await inFull(o.sellerOrderId)).toBe(false);

        const ready = await new SellerMarkOrderReady(gate, deps).execute(seller(o.sellerId), {
          sellerOrderId: o.sellerOrderId,
        });

        expect(ready).toEqual({ ok: false, error: { code: 'ordering.seller-order-refunded' } });
        expect(await readyAt(o.sellerOrderId)).toBeNull();
      });

      it('holds the rule in the database: only a to-ship order not ready is cancelled', async () => {
        const o = await paidOrder();
        await sql.query(
          `UPDATE ordering.seller_orders SET ready_at = now() WHERE market_id = $1 AND id = $2`,
          [market.marketId, o.sellerOrderId],
        );
        await expect(
          sql.query(
            `UPDATE ordering.seller_orders SET cancelled_at = now(), cancel_kind = 'admin'
              WHERE market_id = $1 AND id = $2`,
            [market.marketId, o.sellerOrderId],
          ),
        ).rejects.toThrow(/seller_orders_cancelled_check/);
        await expect(
          sql.query(
            `UPDATE ordering.seller_orders SET stock_released_at = now() WHERE market_id = $1 AND id = $2`,
            [market.marketId, o.sellerOrderId],
          ),
        ).rejects.toThrow(/seller_orders_stock_released_check/);
      });
    });

    it('still lets the seller mark ready after a partial refund', async () => {
      const o = await paidOrder();
      const first = await refund(o, 2);
      if (!first.ok) throw new Error('refund');

      const ready = await new SellerMarkOrderReady(gate, deps).execute(seller(o.sellerId), {
        sellerOrderId: o.sellerOrderId,
      });

      expect(ready.ok).toBe(true);
      expect(await readyAt(o.sellerOrderId)).not.toBeNull();
    });

    it('refuses while the switch is off, and a body off the closed lists', async () => {
      const o = await paidOrder();
      const off = {
        ...deps,
        policy: new RefundsOff(
          markets,
          new FixedServiceAreaReader(testAreas),
          testAcceptance,
          testPickupDays(markets),
          testPaymentWindow,
        ),
      };
      expect(await cancel(o.orderId, off)).toEqual({
        ok: false,
        error: { code: 'ordering.refund-disabled' },
      });
      expect(await cancel(o.orderId, deps, 'changed-mind')).toEqual({
        ok: false,
        error: { code: 'validation.failed', fields: [{ path: 'reason', code: 'value' }] },
      });
      expect(
        await new AdminCancelOrder(gate, deps).execute(admin, {
          orderId: o.orderId,
          reason: 'other',
          lossBearer: 'platform',
        }),
      ).toEqual({
        ok: false,
        error: {
          code: 'validation.failed',
          fields: [{ path: 'lossReasonCode', code: 'required' }],
        },
      });
      expect(await cancel(ids.next<'Order'>())).toEqual({
        ok: false,
        error: { code: 'ordering.order-not-found' },
      });
      expect(await rowsOf(o.sellerOrderId)).toEqual({ refunded: '0', refunds: [], notes: [] });
    });

    it('answers each refund Stripe refused as failed, and that part can be refunded by hand', async () => {
      const o = await paidOrder();
      gateway.refundFails = { code: 'payment.provider-rejected' };

      const done = await cancel(o.orderId);

      if (!done.ok) throw new Error(`cancel: ${done.error.code}`);
      expect(done.value.refunds.map((r) => r.state)).toEqual(['failed']);
      expect((await rowsOf(o.sellerOrderId)).refunded).toBe('0');
      gateway.refundFails = null;
      const again = await cancel(o.orderId);
      expect(again.ok && again.value.refunds.map((r) => r.state)).toEqual(['succeeded']);
    });
  });

  describe('admin notes (order detail decision 3)', () => {
    let cipher: FakeAdminNoteCipher;
    let labels: FakeLabels;
    let noteDeps: AdminNoteDependencies;
    beforeEach(() => {
      cipher = new FakeAdminNoteCipher();
      labels = new FakeLabels();
      noteDeps = {
        unitOfWork: db.unitOfWork,
        notes: new PrismaAdminOrderNoteRepository(db.service),
        cipher,
        audit,
        ids,
        clock,
        labels,
      };
    });
    const accountOf = async (orderId: string) =>
      (
        await sql.query<{ account_id: string }>(
          'SELECT account_id FROM ordering.orders WHERE market_id = $1 AND id = $2',
          [market.marketId, orderId],
        )
      ).rows[0]!.account_id as Id<'Account'>;

    it('stores only the sealed text, answers it to admins newest first with names, and audits id and length', async () => {
      const o = await paidOrder();
      const me = admin.actor.kind === 'authenticated' ? admin.actor.accountId : null;
      labels.staff.set(me!, 'Reza');
      const text = 'Customer called about the bread.\r\nسفارش را لغو کنید';

      const first = await new AdminAddOrderNote(gate, noteDeps).execute(admin, {
        orderId: o.orderId,
        body: `  ${text}  `,
      });
      clock.advance(Temporal.Duration.from({ minutes: 1 }));
      const second = await new AdminAddOrderNote(gate, noteDeps).execute(admin, {
        orderId: o.orderId,
        body: 'Second',
      });
      clock.set(T0);

      if (!first.ok || !second.ok) throw new Error('note');
      expect(first.value).toMatchObject({
        body: 'Customer called about the bread.\nسفارش را لغو کنید',
        authorName: 'Reza',
        byYou: true,
      });
      const stored = await sql.query<{ body_ciphertext: string }>(
        'SELECT body_ciphertext FROM ordering.admin_order_notes WHERE market_id = $1 AND order_id = $2',
        [market.marketId, o.orderId],
      );
      expect(stored.rows).toHaveLength(2);
      for (const row of stored.rows) {
        expect(row.body_ciphertext).toMatch(/^v1\.[A-Za-z0-9_-]+$/);
        expect(Buffer.from(row.body_ciphertext.slice(3), 'base64url').toString('utf8')).toMatch(
          new RegExp(`^${await accountOf(o.orderId)}:`),
        );
        expect(row.body_ciphertext).not.toContain('bread');
      }
      const listed = await new AdminListOrderNotes(gate, noteDeps).execute(admin, {
        orderId: o.orderId,
      });
      expect(listed.ok && listed.value.map((n) => n.body)).toEqual([
        'Second',
        'Customer called about the bread.\nسفارش را لغو کنید',
      ]);
      const audit = await sql.query<{ after: unknown }>(
        `SELECT after FROM platform.audit_log WHERE market_id = $1
          AND action = 'ordering.order.note-added' AND target_id = $2 ORDER BY occurred_at`,
        [market.marketId, o.orderId],
      );
      expect(audit.rows.map((r) => r.after)).toEqual([
        { noteId: first.value.noteId, length: 50 },
        { noteId: second.value.noteId, length: 6 },
      ]);
    });

    it('shows a note without its text once the customer was erased, and writes no new one', async () => {
      const o = await paidOrder();
      const written = await new AdminAddOrderNote(gate, noteDeps).execute(admin, {
        orderId: o.orderId,
        body: 'Called twice',
      });
      if (!written.ok) throw new Error('note');
      cipher.destroyed.add(await accountOf(o.orderId));

      const listed = await new AdminListOrderNotes(gate, noteDeps).execute(admin, {
        orderId: o.orderId,
      });
      expect(listed.ok && listed.value.map((n) => [n.noteId, n.body])).toEqual([
        [written.value.noteId, null],
      ]);
      expect(
        await new AdminAddOrderNote(gate, noteDeps).execute(admin, {
          orderId: o.orderId,
          body: 'Again',
        }),
      ).toEqual({ ok: false, error: { code: 'ordering.customer-erased' } });
    });

    it('refuses an unknown order, empty or long text and hidden characters, and a non-admin', async () => {
      const o = await paidOrder();
      const add = (body: unknown, orderId: string = o.orderId, who: CallContext = admin) =>
        new AdminAddOrderNote(gate, noteDeps).execute(who, { orderId, body });
      expect(await add('Hello', ids.next<'Order'>())).toEqual({
        ok: false,
        error: { code: 'ordering.order-not-found' },
      });
      expect(
        await new AdminListOrderNotes(gate, noteDeps).execute(admin, { orderId: ids.next() }),
      ).toEqual({ ok: false, error: { code: 'ordering.order-not-found' } });
      for (const [body, code] of [
        ['   ', 'required'],
        ['x'.repeat(2001), 'too-long'],
        ['a\u202Eb', 'format'],
        ['a\u0000b', 'format'],
        [42, 'type'],
      ] as const) {
        expect(await add(body)).toEqual({
          ok: false,
          error: { code: 'validation.failed', fields: [{ path: 'body', code }] },
        });
      }
      expect((await add('ok\u200Cای')).ok).toBe(true);
      expect((await add('x'.repeat(2000))).ok).toBe(true);
      expect(await add('Hello', o.orderId, system)).toEqual({
        ok: false,
        error: { code: 'access.denied' },
      });
      // An acting-as (Login as Seller) session neither reads nor writes notes.
      expect(await add('Hello', o.orderId, actingAsAdmin())).toEqual({
        ok: false,
        error: { code: 'access.denied' },
      });
      expect(
        await new AdminListOrderNotes(gate, noteDeps).execute(actingAsAdmin(), {
          orderId: o.orderId,
        }),
      ).toEqual({ ok: false, error: { code: 'access.denied' } });
      // Another Market's admin does not find this Market's order.
      expect(await add('Hello', o.orderId, otherMarketAdmin())).toEqual({
        ok: false,
        error: { code: 'ordering.order-not-found' },
      });
      expect(
        await new AdminListOrderNotes(gate, noteDeps).execute(otherMarketAdmin(), {
          orderId: o.orderId,
        }),
      ).toEqual({ ok: false, error: { code: 'ordering.order-not-found' } });
    });

    it('refuses a body in clear at the database (data design O7)', async () => {
      const o = await paidOrder();
      await expect(
        sql.query(
          `INSERT INTO ordering.admin_order_notes
             (id, market_id, tenant_id, order_id, author_account_id, body_ciphertext, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, now())`,
          [
            ids.next(),
            market.marketId,
            market.tenantId,
            o.orderId,
            ids.next(),
            'Customer called about the bread, plain text.',
          ],
        ),
      ).rejects.toThrow(/admin_order_notes_body_ciphertext_check/);
    });

    it('lets the app role insert and read notes, never change or remove one', async () => {
      const o = await paidOrder();
      const written = await new AdminAddOrderNote(gate, noteDeps).execute(admin, {
        orderId: o.orderId,
        body: 'Kept',
      });
      if (!written.ok) throw new Error('note');
      await expect(
        sql.query(
          `UPDATE ordering.admin_order_notes SET body_ciphertext = 'x' WHERE market_id = $1 AND id = $2`,
          [market.marketId, written.value.noteId],
        ),
      ).rejects.toThrow(/permission denied/);
      await expect(
        sql.query('DELETE FROM ordering.admin_order_notes WHERE market_id = $1 AND id = $2', [
          market.marketId,
          written.value.noteId,
        ]),
      ).rejects.toThrow(/permission denied/);
    });
  });

  describe('seller notes (order detail decision 3)', () => {
    let cipher: FakeAdminNoteCipher;
    let sellerNoteDeps: SellerNoteDependencies;
    beforeEach(() => {
      cipher = new FakeAdminNoteCipher();
      sellerNoteDeps = {
        unitOfWork: db.unitOfWork,
        notes: new PrismaSellerOrderNoteRepository(db.service),
        cipher,
        audit,
        ids,
        clock,
        labels: new FakeLabels(),
      };
    });
    const member = (sellerId: Id<'Seller'>) =>
      testCallContext(
        market,
        testAuthenticatedActor(market, {
          population: 'seller',
          accountId: ids.next<'Account'>(),
          sessionId: ids.next<'Session'>(),
          sellerId,
        }),
      );
    const addAs = (who: CallContext, sellerOrderId: string, body: unknown) =>
      new SellerAddOrderNote(gate, sellerNoteDeps).execute(who, { sellerOrderId, body });
    const listAs = (who: CallContext, sellerOrderId: string) =>
      new SellerListOrderNotes(gate, sellerNoteDeps).execute(who, { sellerOrderId });

    it("stores only the sealed text with the seller order's order and seller, newest first, audited by length", async () => {
      const o = await paidOrder();
      const shop = member(o.sellerId);
      const first = await addAs(shop, o.sellerOrderId, '  Wrap the bread separately  ');
      clock.advance(Temporal.Duration.from({ minutes: 1 }));
      const second = await addAs(shop, o.sellerOrderId, 'Packed');
      clock.set(T0);
      if (!first.ok || !second.ok) throw new Error('note');

      const stored = await sql.query<{
        order_id: string;
        seller_id: string;
        body_ciphertext: string;
      }>(
        'SELECT order_id, seller_id, body_ciphertext FROM ordering.seller_order_notes WHERE market_id = $1 AND seller_order_id = $2',
        [market.marketId, o.sellerOrderId],
      );
      expect(stored.rows).toHaveLength(2);
      for (const row of stored.rows) {
        expect(row).toMatchObject({ order_id: o.orderId, seller_id: o.sellerId });
        expect(row.body_ciphertext).toMatch(/^v1\.[A-Za-z0-9_-]+$/);
        expect(row.body_ciphertext).not.toContain('bread');
      }
      const listed = await listAs(member(o.sellerId), o.sellerOrderId);
      expect(listed.ok && listed.value.map((n) => n.body)).toEqual([
        'Packed',
        'Wrap the bread separately',
      ]);
      const rows = await sql.query<{ after: unknown }>(
        `SELECT after FROM platform.audit_log WHERE market_id = $1
          AND action = 'ordering.seller-order.note-added' AND target_id = $2 ORDER BY occurred_at`,
        [market.marketId, o.sellerOrderId],
      );
      expect(rows.rows.map((r) => r.after)).toEqual([
        { noteId: first.value.noteId, length: 25 },
        { noteId: second.value.noteId, length: 6 },
      ]);
      // The admins' notes are a separate list: none was written there.
      const adminNotes = await sql.query(
        'SELECT 1 FROM ordering.admin_order_notes WHERE market_id = $1 AND order_id = $2',
        [market.marketId, o.orderId],
      );
      expect(adminNotes.rows).toHaveLength(0);
    });

    it("answers another shop's, an unknown and another Market's seller order as not found", async () => {
      const o = await paidOrder();
      const other = member(ids.next<'Seller'>());
      expect(await addAs(other, o.sellerOrderId, 'Hello')).toEqual({
        ok: false,
        error: { code: 'ordering.seller-order-not-found' },
      });
      expect(await listAs(other, o.sellerOrderId)).toEqual({
        ok: false,
        error: { code: 'ordering.seller-order-not-found' },
      });
      expect(await addAs(member(o.sellerId), ids.next(), 'Hello')).toEqual({
        ok: false,
        error: { code: 'ordering.seller-order-not-found' },
      });
      const elsewhere = marketOf(TEST_MARKETS.find((m) => m !== code)!);
      const foreign = testCallContext(
        elsewhere,
        testAuthenticatedActor(elsewhere, {
          population: 'seller',
          accountId: ids.next<'Account'>(),
          sessionId: ids.next<'Session'>(),
          sellerId: o.sellerId,
        }),
      );
      expect(await addAs(foreign, o.sellerOrderId, 'Hello')).toEqual({
        ok: false,
        error: { code: 'ordering.seller-order-not-found' },
      });
    });

    it('refuses a body in clear, a note naming another seller, and any change or removal', async () => {
      const o = await paidOrder();
      const insert = (sellerId: string, body: string) =>
        sql.query(
          `INSERT INTO ordering.seller_order_notes
             (id, market_id, tenant_id, order_id, seller_order_id, seller_id, author_account_id, body_ciphertext, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now())`,
          [
            ids.next(),
            market.marketId,
            market.tenantId,
            o.orderId,
            o.sellerOrderId,
            sellerId,
            ids.next(),
            body,
          ],
        );
      await expect(insert(o.sellerId, 'Wrap the bread separately, plain text.')).rejects.toThrow(
        /seller_order_notes_body_ciphertext_check/,
      );
      await expect(insert(ids.next(), `v1.${'A'.repeat(60)}`)).rejects.toThrow(/foreign key/);
      const written = await addAs(member(o.sellerId), o.sellerOrderId, 'Kept');
      if (!written.ok) throw new Error('note');
      await expect(
        sql.query(
          `UPDATE ordering.seller_order_notes SET body_ciphertext = 'x' WHERE market_id = $1 AND id = $2`,
          [market.marketId, written.value.noteId],
        ),
      ).rejects.toThrow(/permission denied/);
      await expect(
        sql.query('DELETE FROM ordering.seller_order_notes WHERE market_id = $1 AND id = $2', [
          market.marketId,
          written.value.noteId,
        ]),
      ).rejects.toThrow(/permission denied/);
    });

    it('builds the activity of the paid order for the admin and of its own seller order for the seller', async () => {
      const o = await paidOrder();
      expect((await refund(o, 1)).ok).toBe(true);

      const all = await new AdminViewOrderActivity(gate, deps).execute(admin, {
        orderId: o.orderId,
      });
      if (!all.ok) throw new Error(all.error.code);
      expect(all.value.events.map((e) => e.kind)).toEqual([
        'order-placed',
        'order-paid',
        'refund-requested',
        'refund-succeeded',
      ]);
      expect(all.value.events[2]).toMatchObject({
        amount: { currency },
        reason: 'damaged',
        by: 'admin',
      });
      const own = await new SellerViewOrderActivity(gate, deps).execute(member(o.sellerId), {
        sellerOrderId: o.sellerOrderId,
      });
      if (!own.ok) throw new Error(own.error.code);
      expect(own.value.events.map((e) => e.kind)).toEqual([
        'order-paid',
        'refund-requested',
        'refund-succeeded',
      ]);
      expect(
        await new SellerViewOrderActivity(gate, deps).execute(member(ids.next<'Seller'>()), {
          sellerOrderId: o.sellerOrderId,
        }),
      ).toEqual({ ok: false, error: { code: 'ordering.seller-order-not-found' } });
    });

    it('answers a seller order whose order is not paid yet as not found, for notes and activity', async () => {
      const o = await paidOrder(ids.next<'Seller'>(), false);
      const shop = member(o.sellerId);
      const notFound = { ok: false, error: { code: 'ordering.seller-order-not-found' } };
      expect(await addAs(shop, o.sellerOrderId, 'Hello')).toEqual(notFound);
      expect(await listAs(shop, o.sellerOrderId)).toEqual(notFound);
      expect(
        await new SellerViewOrderActivity(gate, deps).execute(shop, {
          sellerOrderId: o.sellerOrderId,
        }),
      ).toEqual(notFound);
      const stored = await sql.query(
        'SELECT 1 FROM ordering.seller_order_notes WHERE market_id = $1 AND seller_order_id = $2',
        [market.marketId, o.sellerOrderId],
      );
      expect(stored.rows).toHaveLength(0);
    });
  });

  describe('per-seller totals and orders of one customer (customers management phase 3)', () => {
    const stats = (accountId: Id<'Account'>) =>
      new CustomerSellerStatsQuery(gate, deps).execute(system, { accountId });
    const sellerMember = (sellerId: Id<'Seller'>) =>
      testCallContext(
        market,
        testAuthenticatedActor(market, {
          population: 'seller',
          accountId: ids.next<'Account'>(),
          sessionId: ids.next<'Session'>(),
          sellerId,
        }),
      );

    it('nets succeeded refunds per seller, ignores failed ones and never goes below zero', async () => {
      const account = ids.next<'Account'>();
      const [kept, refunded] = [ids.next<'Seller'>(), ids.next<'Seller'>()].sort() as [
        Id<'Seller'>,
        Id<'Seller'>,
      ];
      const first = await paidOrder(kept, true, account);
      await paidOrder(kept, true, account);
      const whole = await paidOrder(refunded, true, account);
      // Another customer of the same seller and an unpaid order of this one do not count.
      await paidOrder(kept, true);
      await paidOrder(kept, false, account);

      const part = await refund(first, 1);
      if (!part.ok) throw new Error(`refund: ${part.error.code}`);
      gateway.refundFails = { code: 'payment.provider-rejected' };
      expect((await refund(first, 1)).ok).toBe(false);
      gateway.refundFails = null;
      const shippingGross = inclusive ? shipping : shipping + shippingTax;
      expect((await refund(whole, 3, shippingGross.toString())).ok).toBe(true);

      const answer = await stats(account);
      expect(answer.ok).toBe(true);
      if (!answer.ok) return;
      const plain = answer.value.map((row) => ({
        ...row,
        firstOrderAt: row.firstOrderAt.epochMilliseconds,
        lastOrderAt: row.lastOrderAt.epochMilliseconds,
      }));
      expect(plain).toEqual([
        {
          sellerId: kept,
          orderCount: 2,
          firstOrderAt: T0.epochMilliseconds,
          lastOrderAt: T0.epochMilliseconds,
          spentMinor: total * 2n - part.value.amount.amount,
          currency,
        },
        {
          sellerId: refunded,
          orderCount: 1,
          firstOrderAt: T0.epochMilliseconds,
          lastOrderAt: T0.epochMilliseconds,
          spentMinor: 0n,
          currency,
        },
      ]);
    });

    it('tells when and what a customer ordered in the last year, once per offer (PR 5.2)', async () => {
      const account = ids.next<'Account'>();
      const seller = ids.next<'Seller'>();
      const first = await paidOrder(seller, true, account);
      const second = await paidOrder(seller, true, account);
      // An unpaid order and another customer's do not count.
      await paidOrder(seller, false, account);
      await paidOrder(seller, true);
      const offersOf = async (orderId: string) =>
        (
          await sql.query<{ offer_id: string }>(
            'SELECT offer_id FROM ordering.order_lines WHERE order_id = $1',
            [orderId],
          )
        ).rows.map((line) => line.offer_id);
      const read = await new CustomerAudienceFactsQuery(gate, deps).execute(system, {
        accountId: account,
      });
      if (!read.ok) throw new Error(read.error.code);
      expect(read.value.orderedAt).toHaveLength(2);
      expect(read.value.offers.map((offer) => offer.offerId).sort()).toEqual(
        [
          ...new Set([...(await offersOf(first.orderId)), ...(await offersOf(second.orderId))]),
        ].sort(),
      );
      const none = { ok: true, value: { orderedAt: [], offers: [], deliveryQuotes: [] } };
      // More than a year later the same orders say nothing any more.
      const later = { ...deps, clock: new FixedClock(T0.add({ hours: 366 * 24 })) };
      expect(
        await new CustomerAudienceFactsQuery(gate, later).execute(system, { accountId: account }),
      ).toEqual(none);
      const elsewhere = marketOf(TEST_MARKETS.find((other) => other !== code)!);
      expect(
        await new CustomerAudienceFactsQuery(gate, deps).execute(
          testCallContext(elsewhere, 'system'),
          { accountId: account },
        ),
      ).toEqual(none);
      expect(
        (
          await new CustomerAudienceFactsQuery(gate, deps).execute(sellerMember(seller), {
            accountId: account,
          })
        ).ok,
      ).toBe(false);
    });

    it('answers nothing for another Market, and refuses a bad account id', async () => {
      const account = ids.next<'Account'>();
      await paidOrder(ids.next<'Seller'>(), true, account);
      const elsewhere = marketOf(TEST_MARKETS.find((other) => other !== code)!);
      expect(
        await new CustomerSellerStatsQuery(gate, deps).execute(
          testCallContext(elsewhere, 'system'),
          { accountId: account },
        ),
      ).toEqual({ ok: true, value: [] });
      expect(await stats('not-an-id' as Id<'Account'>)).toEqual({
        ok: false,
        error: { code: 'validation.failed' },
      });
    });

    it("lists only the calling seller's paid orders of that customer, paged", async () => {
      const account = ids.next<'Account'>();
      const shop = ids.next<'Seller'>();
      const a = await paidOrder(shop, true, account);
      const b = await paidOrder(shop, true, account);
      // The same customer at another seller, another customer here, and an unpaid order.
      await paidOrder(ids.next<'Seller'>(), true, account);
      await paidOrder(shop, true);
      await paidOrder(shop, false, account);
      const read = (page: number, pageSize: number, as = sellerMember(shop)) =>
        new SellerCustomerOrdersQuery(gate, deps).execute(as, {
          accountId: account,
          page,
          pageSize,
        });

      const all = await read(1, 20);
      expect(all.ok).toBe(true);
      if (!all.ok) return;
      expect(all.value.total).toBe(2);
      expect(all.value.items.map((item) => item.sellerOrderId).sort()).toEqual(
        [a.sellerOrderId, b.sellerOrderId].sort(),
      );
      expect(all.value.items[0]).toMatchObject({ total: money(total, currency) });
      expect(all.value.items[0]!.paidAt.epochMilliseconds).toBe(T0.epochMilliseconds);
      expect(
        JSON.stringify(all.value, (_k, v: unknown) => (typeof v === 'bigint' ? String(v) : v)),
      ).not.toContain(account);
      const one = await read(2, 1);
      expect(one.ok && one.value.items).toHaveLength(1);
      expect(one.ok && one.value.total).toBe(2);

      const stranger = await read(1, 20, sellerMember(ids.next<'Seller'>()));
      expect(stranger).toEqual({ ok: true, value: { total: 0, items: [] } });
      expect(await read(0, 20)).toEqual({ ok: false, error: { code: 'validation.failed' } });
      expect(await read(1, 0)).toEqual({ ok: false, error: { code: 'validation.failed' } });
      expect(
        await new SellerCustomerOrdersQuery(gate, deps).execute(admin, {
          accountId: account,
          page: 1,
          pageSize: 20,
        }),
      ).toEqual({ ok: false, error: { code: 'access.denied' } });
      const member = sellerMember(shop);
      const actingAs = {
        ...member,
        actor: { ...member.actor, actingAs: { accountId: ids.next<'Account'>(), sellerId: shop } },
      } as unknown as CallContext;
      expect(await read(1, 20, actingAs)).toEqual({
        ok: false,
        error: { code: 'access.denied' },
      });
    });
  });

  describe('an order paid partly with store credit (marketing 3.1b)', () => {
    let owner: Client;
    let wallet: FakeOrderWallet;
    let written: PendingEvent[];
    beforeAll(async () => {
      const url = new URL(migrationDatabaseUrl());
      url.pathname = new URL(orderingRefundsTestDatabaseUrl()).pathname;
      owner = new Client({ connectionString: url.toString() });
      await owner.connect();
    });
    afterAll(() => owner.end());
    beforeEach(() => {
      wallet = new FakeOrderWallet();
      written = [];
      deps = {
        ...deps,
        wallet,
        outbox: {
          append: (_context, events) => {
            written.push(...events);
            return Promise.resolve();
          },
        },
      };
    });

    /** Checkout cannot write credit yet: the owner role sets it on a paid order. */
    const withCredit = async (credit: bigint) => {
      const accountId = ids.next<'Account'>();
      const o = await paidOrder(ids.next<'Seller'>(), true, accountId);
      await setCredit(o, credit, credit);
      // The events of its payment are not what these tests look at.
      written = [];
      return { ...o, accountId };
    };
    const setCredit = async (
      o: { orderId: string; sellerOrderId: string },
      onOrder: bigint,
      onPart: bigint,
    ) => {
      await owner.query('UPDATE ordering.orders SET credit_amount = $2 WHERE id = $1', [
        o.orderId,
        onOrder,
      ]);
      await owner.query('UPDATE ordering.seller_orders SET credit_amount = $2 WHERE id = $1', [
        o.sellerOrderId,
        onPart,
      ]);
    };
    const creditOf = async (sellerOrderId: string) => {
      const part = await sql.query<{ refunded_amount: string; refunded_credit_amount: string }>(
        `SELECT refunded_amount, refunded_credit_amount FROM ordering.seller_orders
          WHERE market_id = $1 AND id = $2`,
        [market.marketId, sellerOrderId],
      );
      const refunds = await sql.query<{
        state: string;
        gross_amount: string;
        credit_amount: string;
        card_settled_at: Date | null;
        stripe_refund_id: string | null;
        attempts: number;
      }>(
        `SELECT state, gross_amount, credit_amount, card_settled_at, stripe_refund_id, attempts
           FROM ordering.refunds WHERE market_id = $1 AND seller_order_id = $2
          ORDER BY credit_amount, id`,
        [market.marketId, sellerOrderId],
      );
      return { ...part.rows[0]!, refunds: refunds.rows };
    };
    const everything = (o: Awaited<ReturnType<typeof withCredit>>, use = deps) =>
      refund(o, 3, (shipping + (inclusive ? 0n : shippingTax)).toString(), use);
    const worker = (after: Temporal.DurationLike) => ({
      ...deps,
      clock: new FixedClock(T0.add(after)),
    });
    const settleAt = async (after: Temporal.DurationLike) => {
      const run = await new SettleRefunds(gate, worker(after)).execute(system, {});
      if (!run.ok) throw new Error('settle');
      return run.value;
    };
    const eventsOf = (o: { orderId: string }) =>
      written.filter((e) => (e.payload as { orderId?: string }).orderId === o.orderId);
    /** What Stripe was asked to refund of this order (other tests leave pending refunds behind). */
    const byCard = (o: { orderId: string }) =>
      gateway.refunds.filter((r) => r.orderId === o.orderId);
    const mine = (o: { orderId: string }) =>
      wallet.returns.filter((r) => r.request.orderId === o.orderId);

    it('gives the card its part at once and the worker the credit, then one credit note for all', async () => {
      const o = await withCredit(1000n);
      const asked = await everything(o);

      expect(asked).toMatchObject({ ok: true, value: { state: 'pending', creditNoteId: null } });
      expect(byCard(o).map((r) => r.amount)).toEqual([total - 1000n]);
      // The request never touches the wallet: only the system actor may.
      expect(wallet.returns).toEqual([]);
      expect(await creditOf(o.sellerOrderId)).toMatchObject({
        refunded_amount: total.toString(),
        refunded_credit_amount: '1000',
        refunds: [
          { state: 'pending', credit_amount: '1000', card_settled_at: expect.any(Date) as Date },
        ],
      });
      expect(eventsOf(o)).toEqual([]);

      expect((await settleAt({ minutes: 2 })).succeeded).toBeGreaterThanOrEqual(1);
      expect(byCard(o)).toHaveLength(1);
      if (!asked.ok) throw new Error('refund');
      expect(mine(o)).toEqual([
        {
          actor: 'system',
          request: {
            customerAccountId: o.accountId,
            orderId: o.orderId,
            amount: money(1000n, currency),
            reasonCode: 'order-refund',
            idempotencyKey: `ordering:${asked.value.refundId}:credit-return`,
          },
        },
      ]);
      const rows = await rowsOf(o.sellerOrderId);
      expect(rows.refunds.map((r) => r.state)).toEqual(['succeeded']);
      expect(rows.notes.map((n) => n.gross_amount)).toEqual([total.toString()]);
      expect(await inFull(o.sellerOrderId)).toBe(true);
      expect(eventsOf(o).map((e) => e.type)).toEqual(['ordering.refund-succeeded.v1']);
      // Settled: a later run asks neither Stripe nor the wallet.
      await settleAt({ hours: 1 });
      expect(mine(o)).toHaveLength(1);
    });

    it('sends a part refund to the card first and settles it at once; the next one is credit only', async () => {
      // The card paid exactly one unit (with its tax, where it is on top).
      const o = await withCredit(0n);
      const first = await refund(o, 1);
      if (!first.ok) throw new Error('refund');
      const card = first.value.amount.amount;
      const p = await withCredit(total - card);

      expect(await refund(p, 1)).toMatchObject({ ok: true, value: { state: 'succeeded' } });
      expect(wallet.returns).toEqual([]);

      expect(await refund(p, 1)).toMatchObject({ ok: true, value: { state: 'pending' } });
      // At any age: there is no Stripe key that could be forgotten.
      await settleAt({ hours: 72 });
      expect(byCard(p)).toHaveLength(1);
      expect(mine(p)).toHaveLength(1);
      const after = await creditOf(p.sellerOrderId);
      expect(after.refunds.map((r) => [r.state, r.stripe_refund_id !== null])).toEqual([
        ['succeeded', true],
        ['succeeded', false],
      ]);
      expect(after.refunds[1]!.credit_amount).toBe(after.refunds[1]!.gross_amount);
      expect(after.refunded_credit_amount).toBe(after.refunds[1]!.gross_amount);
    });

    it('refunds an order credit paid in full without Stripe: a part, then the rest', async () => {
      const o = await withCredit(total);
      await owner.query(
        'UPDATE ordering.orders SET stripe_payment_intent_id = NULL WHERE id = $1',
        [o.orderId],
      );
      expect(await refund(o, 1)).toMatchObject({ ok: true, value: { state: 'pending' } });
      await settleAt({ minutes: 2 });
      expect(
        await refund(o, 2, (shipping + (inclusive ? 0n : shippingTax)).toString()),
      ).toMatchObject({ ok: true, value: { state: 'pending' } });
      await settleAt({ minutes: 4 });

      expect(byCard(o)).toEqual([]);
      expect(mine(o).reduce((sum, r) => sum + r.request.amount.amount, 0n)).toBe(total);
      expect(await creditOf(o.sellerOrderId)).toMatchObject({
        refunded_amount: total.toString(),
        refunded_credit_amount: total.toString(),
        refunds: [{ state: 'succeeded' }, { state: 'succeeded' }],
      });
      expect(await inFull(o.sellerOrderId)).toBe(true);
    });

    it('lets an admin cancel an order credit paid in full', async () => {
      const o = await withCredit(total);
      await owner.query(
        'UPDATE ordering.orders SET stripe_payment_intent_id = NULL WHERE id = $1',
        [o.orderId],
      );
      expect(
        await new AdminCancelOrder(gate, deps).execute(admin, {
          orderId: o.orderId,
          reason: 'other',
        }),
      ).toMatchObject({ ok: true, value: { refunds: [{ state: 'pending' }] } });
      await settleAt({ minutes: 2 });
      expect(byCard(o)).toEqual([]);
      expect(mine(o).map((r) => r.request.amount.amount)).toEqual([total]);
    });

    it('moves no credit when Stripe refuses the card part, and frees both sums', async () => {
      const o = await withCredit(1000n);
      gateway.refundAnswers = 'failed';
      expect(await everything(o)).toEqual({
        ok: false,
        error: { code: 'ordering.refund-rejected' },
      });
      expect(await creditOf(o.sellerOrderId)).toMatchObject({
        refunded_amount: '0',
        refunded_credit_amount: '0',
        refunds: [{ state: 'failed', card_settled_at: null }],
      });
      await settleAt({ minutes: 5 });
      expect(mine(o)).toEqual([]);
    });

    it('stays pending while the wallet does not answer, and goes on with the credit only, same key', async () => {
      const o = await withCredit(1000n);
      await everything(o);
      wallet.down = true;
      await settleAt({ minutes: 2 });
      expect((await creditOf(o.sellerOrderId)).refunds).toMatchObject([
        { state: 'pending', attempts: 1 },
      ]);
      wallet.down = false;
      wallet.refuses = { code: 'wallet.unavailable' };
      // Out of the queue until its time, so it never keeps a card refund waiting.
      await settleAt({ minutes: 3 });
      expect(mine(o)).toHaveLength(1);
      await settleAt({ minutes: 8 });
      wallet.refuses = null;
      // More than a day later: the card part is not asked for again, and cannot fail any more.
      gateway.refundFails = { code: 'payment.provider-rejected' };
      await settleAt({ hours: 30 });
      gateway.refundFails = null;
      expect(byCard(o)).toHaveLength(1);
      expect(new Set(mine(o).map((r) => r.request.idempotencyKey)).size).toBe(1);
      expect(mine(o)).toHaveLength(3);
      expect((await rowsOf(o.sellerOrderId)).refunds.map((r) => r.state)).toEqual(['succeeded']);
      expect(eventsOf(o).map((e) => e.type)).toEqual(['ordering.refund-succeeded.v1']);
    });

    it('waits longer and longer for a wallet that does not answer, and tells the admins once', async () => {
      const o = await withCredit(1000n);
      await everything(o);
      wallet.down = true;
      const asked: number[] = [];
      for (let minute = 2; minute <= 300; minute += 1) {
        const before = mine(o).length;
        await settleAt({ minutes: minute });
        if (mine(o).length > before) asked.push(minute);
        if (minute === 119) expect(eventsOf(o)).toEqual([]);
      }
      expect(asked).toEqual([2, 7, 14, 28, 56, 112, 172, 232, 292]);
      expect(eventsOf(o).map((e) => [e.type, e.payload])).toEqual([
        ['ordering.order-credit-stuck.v1', { orderId: o.orderId, step: 'refund' }],
      ]);
      expect(byCard(o)).toHaveLength(1);
      wallet.down = false;
      await settleAt({ hours: 7 });
      expect((await rowsOf(o.sellerOrderId)).refunds.map((r) => r.state)).toEqual(['succeeded']);
    });

    it('settles a card refund behind a full batch of refunds that wait for the wallet', async () => {
      for (let n = 0; n < 20; n += 1) await everything(await withCredit(1000n));
      const card = await paidOrder();
      gateway.refundFails = { code: 'payment.provider-unavailable' };
      await refund(card, 1);
      gateway.refundFails = null;
      wallet.down = true;
      for (const minutes of [2, 3, 4]) await settleAt({ minutes });
      expect(wallet.returns.length).toBeGreaterThanOrEqual(20);
      expect((await rowsOf(card.sellerOrderId)).refunds.map((r) => r.state)).toEqual(['succeeded']);
      wallet.down = false;
      for (const minutes of [10, 11]) await settleAt({ minutes });
    });

    it('asks a closed wallet once a day, tells the admins once, and never pays the card instead', async () => {
      const o = await withCredit(1000n);
      await everything(o);
      wallet.refuses = { code: 'wallet.account-not-active' };
      await settleAt({ minutes: 2 });
      await settleAt({ minutes: 3 });
      await settleAt({ hours: 23 });
      expect(mine(o)).toHaveLength(1);
      await settleAt({ hours: 25 });
      expect(mine(o)).toHaveLength(2);
      expect(eventsOf(o)).toHaveLength(1);
      expect(eventsOf(o)[0]).toMatchObject({
        type: 'ordering.order-credit-stuck.v1',
        payload: { orderId: o.orderId, step: 'refund' },
      });
      expect(byCard(o)).toHaveLength(1);
      expect(await refund(o, 1)).toMatchObject({
        ok: false,
        error: { code: 'ordering.refund-in-progress' },
      });
      // Opened again by a person: the next daily try finishes it.
      wallet.refuses = null;
      await settleAt({ hours: 50 });
      expect((await rowsOf(o.sellerOrderId)).refunds.map((r) => r.state)).toEqual(['succeeded']);
    });

    it('splits a cancelled order the same way', async () => {
      const o = await withCredit(1000n);
      const cancelled = await new AdminCancelOrder(gate, deps).execute(admin, {
        orderId: o.orderId,
        reason: 'other',
      });
      expect(cancelled).toMatchObject({ ok: true, value: { refunds: [{ state: 'pending' }] } });
      await settleAt({ minutes: 2 });
      expect(byCard(o).map((r) => r.amount)).toEqual([total - 1000n]);
      expect(mine(o).map((r) => r.request.amount.amount)).toEqual([1000n]);
    });

    it('is closed in the database: the sums, the parts and what a refund with credit may become', async () => {
      const o = await withCredit(1000n);
      await everything(o);
      const scope = [market.marketId, o.sellerOrderId];
      const refused = (statement: string, reason: RegExp, client = sql) =>
        expect(client.query(statement, scope)).rejects.toThrow(reason);
      const parts = 'UPDATE ordering.seller_orders SET';
      const row = 'UPDATE ordering.refunds SET';
      const where = 'WHERE market_id = $1 AND id = $2';
      const ofPart = 'WHERE market_id = $1 AND seller_order_id = $2';

      // The app role never changes what was frozen.
      await refused(`${parts} credit_amount = 0 ${where}`, /permission denied/);
      await refused(`${row} credit_amount = 0 ${ofPart}`, /permission denied/);
      await expect(sql.query('UPDATE ordering.orders SET credit_amount = 0')).rejects.toThrow(
        /permission denied/,
      );
      // More credit back than the credit paid; more card back than the card paid; a sum of its own.
      await refused(
        `${parts} refunded_credit_amount = 1001 ${where}`,
        /seller_orders_credit_amount_check/,
      );
      await refused(
        `${parts} refunded_credit_amount = 999 ${where}`,
        /seller_orders_credit_amount_check/,
      );
      await refused(
        `${parts} refunded_amount = refunded_amount - 1, refunded_credit_amount = 999,
           refunded_in_full = false ${where}`,
        /differs from its refunds/,
      );
      // The card part is settled: once, for good, and the refund cannot fail any more.
      await refused(`${row} card_settled_at = now() ${ofPart}`, /settled once/);
      await refused(
        `${row} state = 'failed', settled_at = now() ${ofPart}`,
        /refunds_credit_check/,
      );
      // A refund without credit has no card step of its own.
      const plain = await paidOrder();
      gateway.refundAnswers = 'pending';
      await refund(plain, 1);
      await expect(
        sql.query(`${row} card_settled_at = now() ${ofPart}`, [
          market.marketId,
          plain.sellerOrderId,
        ]),
      ).rejects.toThrow(/refunds_credit_check/);
      // Credit above the total.
      const q = await paidOrder();
      await expect(setCredit(q, total + 1n, total + 1n)).rejects.toThrow(
        /orders_credit_amount_check/,
      );
    });

    it('never succeeds in the database before the card part is settled', async () => {
      const o = await withCredit(1000n);
      gateway.refundAnswers = 'pending';
      await everything(o);
      await expect(
        sql.query(
          `UPDATE ordering.refunds SET state = 'succeeded', settled_at = now()
            WHERE market_id = $1 AND seller_order_id = $2`,
          [market.marketId, o.sellerOrderId],
        ),
      ).rejects.toThrow(/refunds_credit_check/);
    });

    it('refuses an order whose credit is not the credit of its parts', async () => {
      const o = await paidOrder();
      const copy = (table: string, changes: Record<string, string>) =>
        `INSERT INTO ordering.${table}
           SELECT (jsonb_populate_record(t, '${JSON.stringify(changes)}'::jsonb)).*
             FROM ordering.${table} t WHERE t.id = $1`;
      const place = async (onOrder: string, onPart: string) => {
        const orderId = ids.next();
        await owner.query('BEGIN');
        try {
          await owner.query(
            copy('orders', {
              id: orderId,
              reference: testReference(),
              stripe_idempotency_key: `checkout-${orderId}`,
              stripe_payment_intent_id: `pi_${orderId.replaceAll('-', '')}`,
              credit_amount: onOrder,
            }),
            [o.orderId],
          );
          await owner.query(
            copy('seller_orders', { id: ids.next(), order_id: orderId, credit_amount: onPart }),
            [o.sellerOrderId],
          );
          await owner.query('COMMIT');
        } catch (error) {
          await owner.query('ROLLBACK');
          throw error;
        }
      };
      await expect(place('500', '500')).resolves.toBeUndefined();
      for (const [onOrder, onPart] of [
        ['500', '499'],
        ['500', '0'],
        ['0', '500'],
      ] as const) {
        await expect(place(onOrder, onPart)).rejects.toThrow(/differs from its seller orders/);
      }
    });
  });
});

describe('the closed lists of refunds (database catalog)', () => {
  it('equal the CHECKs of ordering.refunds, value for value', async () => {
    const sql = new Client({ connectionString: orderingRefundsTestDatabaseUrl() });
    await sql.connect();
    try {
      const rows = await sql.query<{ conname: string; def: string }>(
        `SELECT c.conname, pg_get_constraintdef(c.oid) AS def FROM pg_constraint c
           JOIN pg_class t ON t.oid = c.conrelid JOIN pg_namespace n ON n.oid = t.relnamespace
          WHERE n.nspname = 'ordering' AND t.relname = 'refunds'
            AND c.conname IN ('refunds_loss_bearer_check', 'refunds_loss_reason_code_check',
              'refunds_reason_check')`,
      );
      const listOf = (name: string) =>
        [...(rows.rows.find((r) => r.conname === name)?.def ?? '').matchAll(/'([a-z-]+)'::text/g)]
          .map((m) => m[1])
          .sort();
      expect(listOf('refunds_loss_bearer_check')).toEqual([...LOSS_BEARERS].sort());
      expect(listOf('refunds_loss_reason_code_check')).toEqual([...LOSS_REASON_CODES].sort());
      expect(listOf('refunds_reason_check')).toEqual([...REFUND_REASONS].sort());
    } finally {
      await sql.end();
    }
  });
});
