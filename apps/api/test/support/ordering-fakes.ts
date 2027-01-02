import { paidByAnother } from '../../src/modules/ordering/domain/repeat-checkout';
import type { PlatformDiscountTaxRule } from '../../src/modules/ordering/application/ports/platform-discount-tax-rule';
import type { PlatformDiscountTax } from '../../src/modules/ordering/domain/discounts';
import type { StoreSchedules } from '../../src/modules/ordering/application/ports/store-schedules';
import { FacadeStoreSchedules } from '../../src/modules/ordering/infrastructure/facade-store-schedules';
import type { StoreSchedule, StoreScheduleAnswer } from '../../src/modules/sellers';
import type { PickupAddresses } from '../../src/modules/ordering/application/ports/pickup-addresses';
import type { SellerZones } from '../../src/modules/ordering/application/ports/seller-zones';
import type { OrderSources } from '../../src/modules/ordering/application/ports/order-sources';
import type { SellerOrderCustomerView } from '../../src/modules/ordering/domain/order-views';
import { randomInt } from 'node:crypto';
import {
  formatSellerOrderReference,
  newOrderReference,
  ORDER_REFERENCE_ALPHABET,
  type OrderReferenceCode,
  type OrderReferenceMatch,
} from '../../src/modules/ordering/domain/order-reference';
import type { OrderReferenceSource } from '../../src/modules/ordering/application/ports/order-reference-source';
import { err, ok } from '@mondapac/shared-kernel';
import type {
  AdminNoteCipher,
  AdminOrderNoteRepository,
  NoteKeyDestroyed,
  StoredAdminNote,
} from '../../src/modules/ordering/application/ports/admin-order-notes';
import type {
  SellerOrderNoteRepository,
  StoredSellerNote,
} from '../../src/modules/ordering/application/ports/seller-order-notes';
import type {
  AuditEntry,
  CallContext,
  Id,
  MarketContext,
  Money,
  Result,
} from '@mondapac/shared-kernel';
import { Temporal } from '@mondapac/shared-kernel';
import type { CreditSpendCheck, IdentityFacade } from '../../src/modules/identity';
import type {
  HoldResult,
  ReturnCreditRequest,
  SettleHoldRequest,
  SettleOwnHoldRequest,
  SpendableCredit,
  HoldOwnCreditRequest,
  WalletFacade,
  WalletFailure,
} from '../../src/modules/wallet';
import type { CartCheckoutFacade, CartCheckoutFailure, CheckoutLine } from '../../src/modules/cart';
import type {
  CustomersCheckoutFacade,
  DeliveryAddress,
  DeliveryAddressFailure,
  ExclusiveSellerAnswer,
  ExclusiveSellerFailure,
} from '../../src/modules/customers';
import type {
  CommissionPayoutsRewardsFacade,
  CommissionRewardsRequest,
  UsableReward,
  CommissionPayoutsFacade,
  CommissionPayoutsFailure,
  CommissionRateMap,
  ExclusiveBuyer,
  OfferCommissionRate,
  SellerOffers,
  PaidSellerOrder,
  RefundedSellerOrder,
  SellerOrderDelivered,
} from '../../src/modules/commission-payouts';
import type { AuditWriter } from '../../src/platform/audit/audit-writer';
import { ORDERING_AUDIT_ACTIONS } from '../../src/modules/ordering/domain/audit';
import type { RefundLimit } from '../../src/modules/ordering/domain/refund-limits';
import {
  isShipToPurgeable,
  type ShipToRetention,
  type ShipToSettlementFacts,
} from '../../src/modules/ordering/domain/ship-to-retention';
import type {
  ShipToPurgeCursor,
  ShipToRetentionRepository,
} from '../../src/modules/ordering/application/ports/ship-to-retention.repository';
import type { PaymentWindow } from '../../src/modules/ordering/domain/payment-window';
import type { PaymentWindowRepository } from '../../src/modules/ordering/application/ports/payment-window.repository';
import type { PaymentAttemptLimits } from '../../src/modules/ordering/application/ports/payment-attempt-limits';
import type {
  CardPaymentFailure,
  CheckoutGateway,
  ConfirmationTokenFacts,
  GatewayFailure,
  PayByCardRequest,
  PaymentIntentState,
  RefundAnswer,
} from '../../src/modules/ordering/application/ports/checkout-gateway';
import {
  orderUnitKey,
  type OrderCustomer,
  type OrderLabels,
  type OrderUnitKey,
  type OrderUnitLabel,
} from '../../src/modules/ordering/application/ports/order-labels';
import type {
  PaymentClaim,
  OrderFilter,
  OrderSort,
  OrderPage,
  OrderRepository,
  PartFacts,
  AccountSellerTotals,
  SellerListStage,
  SellerOrderFilter,
  SellerOrderSort,
  SellerOrderPage,
  SellerOrderCancellation,
  SellerOrderRecord,
} from '../../src/modules/ordering/application/ports/order.repository';
import type {
  Fulfilment,
  OrderState,
  SellerOrder,
  ShipTo,
} from '../../src/modules/ordering/domain/order';
import {
  ORDER_STAGES,
  type OrderStageCounts,
} from '../../src/modules/ordering/domain/fulfilment-stage';
import type {
  ShipToCipher,
  ShipToKeyDestroyed,
} from '../../src/modules/ordering/application/ports/ship-to-cipher';
import type {
  IssuedPickupCode,
  PickupCodeVault,
  PickupKeyDestroyed,
} from '../../src/modules/ordering/application/ports/pickup-code-vault';
import type {
  AcceptRecord,
  ReadyRecord,
} from '../../src/modules/ordering/domain/seller-health-counts';
import {
  paidGoodsOf,
  type DeliveredPaidGoods,
  type DeliveredPaidGoodsCursor,
  type PaidGoodsRefund,
} from '../../src/modules/ordering/domain/paid-goods';
import { reverseRefundTax } from '../../src/modules/tax/application/reverse-flow';
import { buyerFirstOf } from '../../src/modules/ordering/domain/buyer-first';
import { collectDeadlineOf, readyDeadlineOf } from '../../src/modules/ordering/domain/acceptance';
import type { PickupCodeRepository } from '../../src/modules/ordering/application/ports/pickup-code.repository';
import {
  PICKUP_MAX_FAILED_ATTEMPTS,
  pickupStatusOf,
  type PickupCodeRecord,
} from '../../src/modules/ordering/domain/pickup-code';
import type { DeliveryMethodPolicy } from '../../src/modules/ordering/application/ports/delivery-method-policy';
import type { DeliveryAttention } from '../../src/modules/ordering/domain/delivery-method';
import type { OrderTaxCategories } from '../../src/modules/ordering/application/ports/order-tax-categories';
import type { RefundRepository } from '../../src/modules/ordering/application/ports/refund.repository';
import type {
  SellerRegistration,
  TaxAnswer,
  TaxFacade,
  TaxFailure,
  TaxLineInput,
} from '../../src/modules/tax';
import type {
  CarrierBookingOutcome,
  CarrierDeliveryFailure,
  ClearCarrierAttemptFailure,
  CarrierDeliveryRequest,
  CarrierShipment,
  ChargeFailure,
  ChoiceRefusal,
  FleetFeeFailure,
  MethodQuote,
  PricedDelivery,
  QuotedDelivery,
  QuoteDropoff,
  QuoteFailure,
  QuoteSeller,
  SellerDeliveryAvailability,
  SellerDeliveryQuotes,
  ShippingFacade,
  ShippingFailure,
  AdminCarrierDetailView,
  CarrierProgressView,
  DeliveryCostView,
  DeliveryDelayView,
} from '../../src/modules/shipping';
import type {
  CarrierProgressAnswer,
  CarrierProgressReader,
} from '../../src/modules/ordering/application/ports/carrier-progress.reader';
import type { ShipmentCarrierProgress } from '../../src/modules/ordering/domain/admin-shipment-list';
import type {
  CommitFailure,
  InventoryOrderingPort,
  LineCommandFailure,
  ReserveFailure,
} from '../../src/modules/inventory/contracts/ordering-port';
import { parseId } from '@mondapac/shared-kernel';

// In-memory ports of ordering for the use-case spec and the HTTP spec: the order store, the
// payment gateway, inventory's ordering port and the cart's checkout facade.

const T0 = Temporal.Instant.from('2026-10-14T10:00:00Z');
const id = <T extends string>(n: number): Id<T> => {
  const parsed = parseId(`01990000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`);
  if (!parsed.ok) throw new Error('bad id');
  return parsed.value as Id<T>;
};

/**
 * The refund store for specs that never refund (the refund specs use the database): no seller
 * order has a refund (the order pages list none, the ready step finds no target); any write
 * is unexpected.
 */
class EmptyRefunds implements RefundRepository {
  findTarget() {
    return Promise.resolve(null);
  }
  listForOrder() {
    return Promise.resolve([]);
  }
  listForAccount() {
    return Promise.resolve([]);
  }
  pageForAccount() {
    return Promise.resolve([]);
  }
  countForAccount() {
    return Promise.resolve(0);
  }
  findSellerTarget() {
    return Promise.resolve(null);
  }
  listOfSellerOrder() {
    return Promise.resolve([]);
  }
  findById() {
    return Promise.resolve(null);
  }
  findByIds() {
    return Promise.resolve([]);
  }
  private unexpected(name: string): Promise<never> {
    return Promise.reject(new Error(`refunds.${name} not expected`));
  }
  reserve() {
    return this.unexpected('reserve');
  }
  markSucceeded() {
    return this.unexpected('markSucceeded');
  }
  markCardSettled() {
    return this.unexpected('markCardSettled');
  }
  postponeCredit() {
    return this.unexpected('postponeCredit');
  }
  markFailed() {
    return this.unexpected('markFailed');
  }
  countAttempt() {
    return this.unexpected('countAttempt');
  }
  findUnrecordedLedger() {
    return this.unexpected('findUnrecordedLedger');
  }
  countLedgerFailure() {
    return this.unexpected('countLedgerFailure');
  }
  markLedgerRecorded() {
    return this.unexpected('markLedgerRecorded');
  }
  findPending() {
    return this.unexpected('findPending');
  }
  findConfirmedSince() {
    return this.unexpected('findConfirmedSince');
  }
  findPaidTwin() {
    return this.unexpected('findPaidTwin');
  }
  claimPayment() {
    return this.unexpected('claimPayment');
  }
  hasClaimedUnit() {
    return this.unexpected('hasClaimedUnit');
  }
  queueForgottenPayments() {
    return this.unexpected('queueForgottenPayments');
  }
  findPaymentsToConfirm() {
    return this.unexpected('findPaymentsToConfirm');
  }
  findExpiredUnpaid() {
    return this.unexpected('findExpiredUnpaid');
  }
  guardSellerRefunds() {
    return this.unexpected('guardSellerRefunds');
  }
  noteRefundLimitAlert() {
    return this.unexpected('noteRefundLimitAlert');
  }
  findRefundLimits() {
    return Promise.resolve({ own: null, marketDefault: null });
  }
  saveRefundLimit() {
    return this.unexpected('saveRefundLimit');
  }
  removeRefundLimit() {
    return this.unexpected('removeRefundLimit');
  }
}
/** Identity's answer to "may this buyer spend store credit now" (marketing 3.1e): yes, unless set. */
export class FakeCreditGuard implements Pick<
  IdentityFacade,
  'creditSpendCheck' | 'ownAccountTiedToSeller' | 'customerLanguageOf'
> {
  /** The language the buyer keeps on the account; `languageDown` when identity cannot say. */
  language: string | null = null;
  languageDown = false;
  customerLanguageOf() {
    return this.languageDown
      ? Promise.reject(new Error('connection lost'))
      : Promise.resolve(ok(this.language));
  }

  /** The shops whose team the buyer belongs to; `down` when identity cannot say. */
  tiedTo: readonly Id<'Seller'>[] | 'down' = [];

  ownAccountTiedToSeller(
    _context: CallContext,
    sellerId: Id<'Seller'>,
    members: 'active' | 'ever' = 'active',
  ) {
    // Checkout must ask for removed members too.
    if (members !== 'ever') throw new Error('checkout asks with ever');
    return this.tiedTo === 'down'
      ? Promise.resolve(err({ code: 'access.unavailable' as const }))
      : Promise.resolve(ok(this.tiedTo.includes(sellerId)));
  }

  answer: CreditSpendCheck | 'denied' | 'down' = { code: 'allowed' };
  /** What each ask said about the Market's limit. */
  readonly aboveLimit: boolean[] = [];

  creditSpendCheck(_context: CallContext, input: { readonly aboveLimit: boolean }) {
    this.aboveLimit.push(input.aboveLimit);
    if (this.answer === 'down') return Promise.reject(new Error('connection lost'));
    return Promise.resolve(
      this.answer === 'denied' ? err({ code: 'access.denied' as const }) : ok(this.answer),
    );
  }
}

/**
 * The wallet as ordering calls it (marketing 3.1b): records each return and answers success, or the
 * refusal set in `refuses`, or no answer at all with `down`. A repeated key is recorded again.
 */
export class FakeOrderWallet implements Pick<
  WalletFacade,
  | 'captureHold'
  | 'releaseHold'
  | 'returnCredit'
  | 'ownSpendableCredit'
  | 'ownSpendConfirmLimit'
  | 'holdOwnCredit'
  | 'releaseOwnCredit'
  | 'ownPromoCreditSpent'
> {
  /** What the buyer's orders took of promo credit; null: the wallet is off. */
  promoSpent: Money | null = null;

  ownPromoCreditSpent(): Promise<Result<Money, WalletFailure>> {
    if (this.refuses !== null) return Promise.resolve(err(this.refuses));
    return Promise.resolve(
      this.promoSpent === null ? err({ code: 'wallet.disabled' }) : ok(this.promoSpent),
    );
  }

  /** Above this much in a day the buyer confirms again; null: the number could not be read. */
  confirmAbove: Money | null = { amount: 20000n, currency: 'AUD' };

  ownSpendConfirmLimit(): Promise<Result<Money, WalletFailure>> {
    return this.confirmAbove === null
      ? Promise.reject(new Error('connection lost'))
      : Promise.resolve(ok(this.confirmAbove));
  }

  /** What the buyer may spend (null: no hold is possible); holds and releases move it. */
  spendable: Money | null = null;
  /** The part of `spendable` that is promo credit. */
  promo = 0n;
  /** Runs before the next hold answers (another tab spending the credit meanwhile). */
  beforeHold: (() => void) | null = null;
  readonly heldRequests: HoldOwnCreditRequest[] = [];

  ownSpendableCredit(): Promise<Result<SpendableCredit | null, WalletFailure>> {
    if (this.down) return Promise.reject(new Error('connection lost'));
    if (this.spendable === null) return Promise.resolve(ok(null));
    const { currency } = this.spendable;
    const held = [...this.holds.values()]
      .filter((hold) => hold.status === 'held')
      .reduce((sum, hold) => sum + hold.amount.amount, 0n);
    return Promise.resolve(
      ok({
        spendable: this.spendable,
        withoutPromo: { amount: this.spendable.amount - this.promo, currency },
        held: { amount: held, currency },
      }),
    );
  }

  holdOwnCredit(
    _context: CallContext,
    request: HoldOwnCreditRequest,
  ): Promise<Result<HoldResult, WalletFailure>> {
    this.heldRequests.push(request);
    this.beforeHold?.();
    if (this.down) return Promise.reject(new Error('connection lost'));
    if (this.refuses !== null) return Promise.resolve(err(this.refuses));
    if (this.spendable === null || this.spendable.amount < request.amount.amount) {
      return Promise.resolve(err({ code: 'wallet.insufficient-funds' }));
    }
    this.spendable = {
      ...this.spendable,
      amount: this.spendable.amount - request.amount.amount,
    };
    this.holds.set(request.orderId, { amount: request.amount, status: 'held' });
    return Promise.resolve(
      ok({
        holdId: '0192b3c4-d5e6-7f80-91a2-b3c4d5e6f70a' as Id<'WalletHold'>,
        journalId: '0192b3c4-d5e6-7f80-91a2-b3c4d5e6f70b' as Id<'WalletJournal'>,
        amount: request.amount,
        status: 'held',
      }),
    );
  }

  async releaseOwnCredit(context: CallContext, request: SettleOwnHoldRequest) {
    const before = this.holds.get(request.orderId);
    const done = await this.settle(context, request, 'released');
    if (done.ok && before?.status === 'held' && this.spendable !== null) {
      this.spendable = {
        ...this.spendable,
        amount: this.spendable.amount + before.amount.amount,
      };
    }
    return done;
  }

  readonly returns: { readonly actor: string; readonly request: ReturnCreditRequest }[] = [];
  refuses: WalletFailure | null = null;
  down = false;
  /** The holds of the orders, as checkout places them. */
  readonly holds = new Map<string, { amount: Money; status: HoldResult['status'] }>();
  /** The steps asked for, as `<step>:<key>`. */
  readonly steps: string[] = [];

  private settle(
    context: CallContext,
    request: SettleOwnHoldRequest,
    step: 'captured' | 'released',
  ): Promise<Result<HoldResult, WalletFailure>> {
    this.steps.push(`${context.actor.kind}:${request.idempotencyKey}`);
    if (this.down) return Promise.reject(new Error('connection lost'));
    if (this.refuses !== null) return Promise.resolve(err(this.refuses));
    const hold = this.holds.get(request.orderId);
    if (hold === undefined) return Promise.resolve(err({ code: 'wallet.not-found' }));
    // The same key again answers the same.
    if (hold.status !== 'held' && hold.status !== step) {
      return Promise.resolve(err({ code: 'wallet.hold-not-held' }));
    }
    this.holds.set(request.orderId, { ...hold, status: step });
    return Promise.resolve(
      ok({
        holdId: '0192b3c4-d5e6-7f80-91a2-b3c4d5e6f70a' as Id<'WalletHold'>,
        journalId: '0192b3c4-d5e6-7f80-91a2-b3c4d5e6f70b' as Id<'WalletJournal'>,
        amount: hold.amount,
        status: step,
      }),
    );
  }

  captureHold(context: CallContext, request: SettleHoldRequest) {
    return this.settle(context, request, 'captured');
  }

  releaseHold(context: CallContext, request: SettleHoldRequest) {
    return this.settle(context, request, 'released');
  }

  returnCredit(context: CallContext, request: ReturnCreditRequest) {
    this.returns.push({ actor: context.actor.kind, request });
    if (this.down) return Promise.reject(new Error('connection lost'));
    if (this.refuses !== null) return Promise.resolve(err(this.refuses));
    const zero = { amount: 0n, currency: request.amount.currency };
    return Promise.resolve(
      ok({
        journalId: '0192b3c4-d5e6-7f80-91a2-b3c4d5e6f709' as Id<'WalletJournal'>,
        amount: request.amount,
        expired: zero,
        balance: { available: request.amount, held: zero },
      }),
    );
  }
}

/** The product every fake label names (tests need only a well-formed id). */
const PRODUCT_OF_LABELS = '0192b3c4-d5e6-7f80-91a2-b3c4d5e6f708' as Id<'Product'>;

export const NO_REFUNDS: RefundRepository = new EmptyRefunds();

/**
 * The caps on seller refunds in memory (decision 6; Hassan F2), with the other refund methods of
 * {@link NO_REFUNDS}: the admin routes read and write the caps only.
 */
export class MemoryRefundLimits {
  readonly rows = new Map<string, RefundLimit>();
  // Nest probes a provider for `then` and its lifecycle hooks: those answer undefined, never the
  // rejecting stand-ins of NO_REFUNDS (a `then` would make the provider look like a promise).
  readonly repository: RefundRepository = new Proxy(this as unknown as RefundRepository, {
    get: (target, name) =>
      name in target
        ? (target as unknown as Record<string | symbol, unknown>)[name]
        : typeof name === 'symbol' || name === 'then' || /^on[A-Z]/.test(name)
          ? undefined
          : (NO_REFUNDS as unknown as Record<string | symbol, unknown>)[name],
  });
  private key(sellerId: Id<'Seller'> | null) {
    return sellerId ?? 'default';
  }
  findRefundLimits(_m: MarketContext, sellerId: Id<'Seller'> | null) {
    return Promise.resolve({
      own: sellerId === null ? null : (this.rows.get(sellerId) ?? null),
      marketDefault: this.rows.get('default') ?? null,
    });
  }
  saveRefundLimit(_m: MarketContext, limit: RefundLimit, expectedVersion: number) {
    const key = this.key(limit.sellerId);
    if ((this.rows.get(key)?.version ?? 0) !== expectedVersion)
      return Promise.resolve('stale' as const);
    this.rows.set(key, { ...limit, version: expectedVersion + 1 });
    return Promise.resolve('saved' as const);
  }
  removeRefundLimit(_m: MarketContext, sellerId: Id<'Seller'>, expectedVersion: number) {
    if (this.rows.get(sellerId)?.version !== expectedVersion)
      return Promise.resolve('stale' as const);
    this.rows.delete(sellerId);
    return Promise.resolve('removed' as const);
  }
}

/** One order as the ship-to purge sees it: its sealed ship-to and the facts the rule reads. */
export interface ShipToOrder {
  readonly id: string;
  readonly marketId: string;
  shipTo: string | null;
  readonly facts: ShipToSettlementFacts;
}

/** The changes of the payment time limit per Market, in memory, oldest first. */
export class MemoryPaymentWindows implements PaymentWindowRepository {
  readonly rows = new Map<string, PaymentWindow[]>();
  /** Set to make the next reads fail. */
  down = false;

  latest(market: MarketContext) {
    if (this.down) return Promise.reject(new Error('the database is down'));
    return Promise.resolve(this.rows.get(market.marketId)?.at(-1) ?? null);
  }
  append(market: MarketContext, next: PaymentWindow) {
    const known = this.rows.get(market.marketId) ?? [];
    if (known.length !== next.version - 1) return Promise.resolve(false);
    this.rows.set(market.marketId, [...known, next]);
    return Promise.resolve(true);
  }
}

/** The ship-to retention setting per Market and the orders the purge clears, in memory. */
export class MemoryShipToRetention implements ShipToRetentionRepository {
  readonly settings = new Map<string, ShipToRetention>();
  readonly orders: ShipToOrder[] = [];
  /** Every batch asked: the limit and whether it had a cursor. */
  readonly batches: { limit: number; after: ShipToPurgeCursor | null }[] = [];

  find(market: MarketContext) {
    return Promise.resolve(this.settings.get(market.marketId) ?? null);
  }
  save(market: MarketContext, setting: ShipToRetention, expectedVersion: number) {
    if ((this.settings.get(market.marketId)?.version ?? 0) !== expectedVersion) {
      return Promise.resolve('stale' as const);
    }
    this.settings.set(market.marketId, { ...setting, version: expectedVersion + 1 });
    return Promise.resolve('saved' as const);
  }
  /** One walk by order id (the Prisma repository's two phases are its own business). */
  clearSettledShipTo(
    market: MarketContext,
    cutoff: Temporal.Instant,
    after: ShipToPurgeCursor | null,
    limit: number,
  ) {
    this.batches.push({ limit, after });
    const from = after?.orderId ?? null;
    const rows = this.orders
      .filter(
        (o) =>
          o.marketId === market.marketId &&
          o.shipTo !== null &&
          (from === null || o.id > from) &&
          isShipToPurgeable(o.facts, cutoff),
      )
      .sort((a, b) => (a.id < b.id ? -1 : 1))
      .slice(0, limit);
    for (const row of rows) row.shipTo = null;
    const last = rows.at(-1);
    return Promise.resolve({
      cleared: rows.length,
      next:
        rows.length < limit || last === undefined
          ? null
          : { phase: 'confirmed' as const, at: null, orderId: last.id },
    });
  }
}

/**
 * Collects ordering's audit rows (refunds, cancellations, notes), each checked against its
 * definition's actors and target type; any other module's action is refused.
 */
export class OrderingAuditWriter implements AuditWriter {
  readonly rows: AuditEntry[] = [];
  record(context: CallContext, entry: AuditEntry): Promise<void> {
    const definition = ORDERING_AUDIT_ACTIONS.find((d) => d.action === entry.action);
    if (definition === undefined) throw new Error(`audit: unknown action ${entry.action}`);
    if (!(definition.actors as readonly string[]).includes(context.actor.kind)) {
      throw new Error('audit: actor not allowed');
    }
    if (definition.targetType !== entry.targetType) throw new Error('audit: target type');
    this.rows.push(entry);
    return Promise.resolve();
  }
}

/** The audit writer of tests that write no refund, cancellation or note. */
export const NO_AUDIT: AuditWriter = {
  record: () => Promise.reject(new Error('audit.record not expected')),
};

/** As the repository's `reference` filter: an order or seller order id, or an order reference. */
function orderMatches(order: OrderState, match: OrderReferenceMatch): boolean {
  if (match.kind === 'id') {
    return order.id === match.id || order.sellerOrders.some((s) => s.id === match.id);
  }
  return (
    order.reference === match.code &&
    (match.position === null || order.sellerOrders.some((s) => s.position === match.position))
  );
}

function sellerOrderMatches(record: SellerOrderRecord, match: OrderReferenceMatch): boolean {
  if (match.kind === 'id') return record.sellerOrder.id === match.id || record.orderId === match.id;
  return (
    record.orderReference === match.code &&
    (match.position === null || record.sellerOrder.position === match.position)
  );
}

/**
 * Order references for tests: a counter written in the alphabet, so every order gets its own and
 * a test can predict them. `taken` makes the next answers repeat one code (a collision).
 */
export class FakeReferences implements OrderReferenceSource {
  private count = 0;
  private repeat: { code: OrderReferenceCode; times: number } | null = null;
  next(): OrderReferenceCode {
    if (this.repeat !== null && this.repeat.times > 0) {
      this.repeat.times -= 1;
      return this.repeat.code;
    }
    this.count += 1;
    return fakeReference(this.count);
  }
  /** The next `times` answers are `code`. */
  repeatNext(code: OrderReferenceCode, times: number): void {
    this.repeat = { code, times };
  }
}

/** The n-th test reference: `TEST` and n in 4 digits of the alphabet (`TEST0001`). */
export function fakeReference(n: number): OrderReferenceCode {
  let digits = '';
  let rest = n;
  for (let i = 0; i < 4; i += 1) {
    digits = ORDER_REFERENCE_ALPHABET[rest % 32]! + digits;
    rest = Math.floor(rest / 32);
  }
  return `TEST${digits}` as OrderReferenceCode;
}

export class MemoryOrders implements OrderRepository {
  readonly rows = new Map<string, OrderState>();
  insert(_m: MarketContext, order: OrderState): Promise<'inserted' | 'reference-taken'> {
    // As the unique index: one order per reference in the Market.
    const taken = [...this.rows.values()].some(
      (other) => other.marketId === order.marketId && other.reference === order.reference,
    );
    if (taken) return Promise.resolve('reference-taken');
    this.rows.set(order.id, order);
    return Promise.resolve('inserted');
  }
  findById(market: MarketContext, orderId: Id<'Order'>) {
    // As the database: an order of another Market is not found.
    const order = this.rows.get(orderId);
    return Promise.resolve(
      order !== undefined && order.marketId === market.marketId ? order : null,
    );
  }
  findByIds(market: MarketContext, orderIds: readonly Id<'Order'>[]) {
    return Promise.resolve(
      orderIds.flatMap((id) => {
        const order = this.rows.get(id);
        return order !== undefined && order.marketId === market.marketId ? [order] : [];
      }),
    );
  }
  findOwn(_m: MarketContext, orderId: Id<'Order'>, accountId: Id<'Account'>) {
    const order = this.rows.get(orderId);
    return Promise.resolve(order?.accountId === accountId ? order : null);
  }
  hasPaidOrder(_m: MarketContext, accountId: Id<'Account'>) {
    return Promise.resolve(
      [...this.rows.values()].some((o) => o.accountId === accountId && o.status === 'confirmed'),
    );
  }
  creditSpentSince(_m: MarketContext, accountId: Id<'Account'>, since: Temporal.Instant) {
    return Promise.resolve(
      [...this.rows.values()]
        .filter(
          (o) =>
            o.accountId === accountId &&
            o.status !== 'cancelled' &&
            Temporal.Instant.compare(o.createdAt, since) >= 0,
        )
        .reduce((sum, o) => sum + (o.credit ?? 0n), 0n),
    );
  }
  findExpiredUnpaid(_m: MarketContext, before: Temporal.Instant, limit: number) {
    return Promise.resolve(
      [...this.rows.values()]
        .filter(
          (o) =>
            o.status === 'pending-payment' &&
            o.paymentState === 'none' &&
            Temporal.Instant.compare(o.paymentExpiresAt, before) < 0,
        )
        .sort((a, b) => Temporal.Instant.compare(a.paymentExpiresAt, b.paymentExpiresAt))
        .slice(0, limit)
        .map((o) => o.id),
    );
  }
  /** When the worker looks at the payment of an order, and its tries so far. */
  readonly creditFinish = new Map<string, { at: Temporal.Instant; attempts: number }>();
  schedulePaymentFinish(_m: MarketContext, orderId: Id<'Order'>, at: Temporal.Instant) {
    this.creditFinish.set(orderId, { at, attempts: 0 });
    return Promise.resolve();
  }
  findPaymentsToFinish(_m: MarketContext, now: Temporal.Instant, limit: number) {
    return Promise.resolve(
      [...this.creditFinish]
        .filter(([orderId, { at }]) => {
          const order = this.rows.get(orderId);
          return (
            order?.status === 'pending-payment' &&
            order.paymentState === 'authorised' &&
            Temporal.Instant.compare(at, now) <= 0
          );
        })
        .slice(0, limit)
        .map(([orderId, { attempts }]) => ({ orderId: orderId as Id<'Order'>, attempts })),
    );
  }
  findPaymentsToConfirm(_m: MarketContext, now: Temporal.Instant, limit: number) {
    return Promise.resolve(
      [...this.creditFinish]
        .flatMap(([orderId, { at, attempts }]) => {
          const order = this.rows.get(orderId);
          return order?.status === 'pending-payment' &&
            order.paymentState === 'none' &&
            order.stripePaymentIntentId !== null &&
            Temporal.Instant.compare(at, now) <= 0
            ? [{ orderId: order.id, attempts, paymentIntentId: order.stripePaymentIntentId }]
            : [];
        })
        .slice(0, limit),
    );
  }
  /** The orders that claimed their cart; a claim counts only while its order is pending. */
  readonly claimed = new Set<string>();
  async claimPayment(market: MarketContext, order: OrderState): Promise<PaymentClaim> {
    if (await this.hasClaimedUnit(market, order.accountId, order.lines, order.id)) {
      return { kind: 'wait' };
    }
    const by = await this.findPaidTwin(market, order);
    if (by !== null) return { kind: 'paid', by };
    const now = this.rows.get(order.id);
    if (now?.status !== 'pending-payment' || now.paymentState !== 'authorised') {
      return { kind: 'wait' };
    }
    this.claimed.add(order.id);
    return { kind: 'claimed' };
  }
  hasClaimedUnit(
    _m: MarketContext,
    accountId: Id<'Account'>,
    units: readonly { readonly offerId: Id<'Offer'>; readonly variantId: Id<'Variant'> }[],
    except?: Id<'Order'>,
  ) {
    return Promise.resolve(
      [...this.rows.values()].some(
        (o) =>
          o.id !== except &&
          o.accountId === accountId &&
          o.status === 'pending-payment' &&
          this.claimed.has(o.id) &&
          o.lines.some((l) =>
            units.some((u) => u.offerId === l.offerId && u.variantId === l.variantId),
          ),
      ),
    );
  }
  queueForgottenPayments(_m: MarketContext, placedBefore: Temporal.Instant, at: Temporal.Instant) {
    for (const o of this.rows.values()) {
      if (
        o.status === 'pending-payment' &&
        o.stripePaymentIntentId !== null &&
        !this.creditFinish.has(o.id) &&
        Temporal.Instant.compare(o.createdAt, placedBefore) < 0
      ) {
        this.creditFinish.set(o.id, { at, attempts: 0 });
      }
    }
    return Promise.resolve();
  }
  claimPaymentFinish(
    _m: MarketContext,
    waiting: { readonly orderId: Id<'Order'>; readonly attempts: number },
    next: Temporal.Instant,
    paymentState: 'authorised' | 'none',
  ) {
    const order = this.rows.get(waiting.orderId);
    if (
      order?.status !== 'pending-payment' ||
      order.paymentState !== paymentState ||
      this.creditFinish.get(waiting.orderId)?.attempts !== waiting.attempts
    ) {
      return Promise.resolve(false);
    }
    this.creditFinish.set(waiting.orderId, { at: next, attempts: waiting.attempts + 1 });
    return Promise.resolve(true);
  }
  findPending(_m: MarketContext, accountId: Id<'Account'>) {
    return Promise.resolve(
      [...this.rows.values()].filter(
        (o) => o.accountId === accountId && o.status === 'pending-payment',
      ),
    );
  }
  findConfirmedSince(_m: MarketContext, accountId: Id<'Account'>, since: Temporal.Instant) {
    return Promise.resolve(
      [...this.rows.values()]
        .filter(
          (o) =>
            o.accountId === accountId &&
            o.status === 'confirmed' &&
            Temporal.Instant.compare(o.createdAt, since) >= 0,
        )
        .sort((a, b) => Temporal.Instant.compare(b.createdAt, a.createdAt))
        .slice(0, 20),
    );
  }
  findPaidTwin(_m: MarketContext, order: OrderState) {
    const own = [...this.rows.values()].filter((o) => o.accountId === order.accountId);
    return Promise.resolve(paidByAnother(order, own));
  }
  sellerTotalsOf(_m: MarketContext, accountId: Id<'Account'>) {
    const confirmed = [...this.rows.values()]
      .filter(
        (o) => o.accountId === accountId && o.status === 'confirmed' && o.confirmedAt !== null,
      )
      .sort((a, b) => a.confirmedAt!.epochMilliseconds - b.confirmedAt!.epochMilliseconds);
    const bySeller = new Map<string, AccountSellerTotals>();
    for (const order of confirmed) {
      for (const seller of order.sellerOrders) {
        const seen = bySeller.get(seller.sellerId);
        bySeller.set(seller.sellerId, {
          sellerId: seller.sellerId,
          orderCount: (seen?.orderCount ?? 0) + 1,
          firstConfirmedAt: seen?.firstConfirmedAt ?? order.confirmedAt!,
          lastConfirmedAt: order.confirmedAt!,
          grossMinor: (seen?.grossMinor ?? 0n) + seller.total,
          refundedMinor:
            (seen?.refundedMinor ?? 0n) + (this.refundedBySellerOrder.get(seller.id) ?? 0n),
          currency: order.total.currency,
        });
      }
    }
    return Promise.resolve(
      [...bySeller.values()].sort((a, b) => (a.sellerId < b.sellerId ? -1 : 1)),
    );
  }
  /** Succeeded refund gross per seller order, for `sellerTotalsOf` (tests set it). */
  readonly refundedBySellerOrder = new Map<string, bigint>();
  recentPurchasesOf(
    market: MarketContext,
    accountId: Id<'Account'>,
    since: Temporal.Instant,
    limit: number,
  ) {
    return Promise.resolve(
      [...this.rows.values()]
        .flatMap((o) =>
          o.marketId === market.marketId &&
          o.accountId === accountId &&
          o.status === 'confirmed' &&
          o.confirmedAt !== null &&
          o.confirmedAt.epochMilliseconds >= since.epochMilliseconds
            ? [
                {
                  confirmedAt: o.confirmedAt,
                  offerIds: o.lines.map((line) => line.offerId),
                  deliveryQuoteIds: o.sellerOrders.flatMap((s) =>
                    s.deliveryQuote == null ? [] : [s.deliveryQuote.quoteId],
                  ),
                },
              ]
            : [],
        )
        .sort((a, b) => b.confirmedAt.epochMilliseconds - a.confirmedAt.epochMilliseconds)
        .slice(0, limit),
    );
  }
  totalsOf(_m: MarketContext, accountId: Id<'Account'>) {
    const confirmed = [...this.rows.values()].filter(
      (o) => o.accountId === accountId && o.status === 'confirmed',
    );
    const times = confirmed.flatMap((o) => (o.confirmedAt === null ? [] : [o.confirmedAt]));
    times.sort((a, b) => a.epochMilliseconds - b.epochMilliseconds);
    return Promise.resolve({
      orderCount: confirmed.length,
      firstConfirmedAt: times[0] ?? null,
      lastConfirmedAt: times[times.length - 1] ?? null,
      spentMinor:
        confirmed.length === 0 ? null : confirmed.reduce((sum, o) => sum + o.total.amount, 0n),
      currency: confirmed[0]?.total.currency ?? null,
      refundCount: 0,
      refundedMinor: 0n,
    });
  }
  accountsWithConfirmedOrders(_m: MarketContext, after: Id<'Account'> | null, limit: number) {
    const ids = [
      ...new Set(
        [...this.rows.values()].filter((o) => o.status === 'confirmed').map((o) => o.accountId),
      ),
    ]
      .filter((id) => after === null || id > after)
      .sort();
    return Promise.resolve(ids.slice(0, limit));
  }
  countOwnTabs(_m: MarketContext, accountId: Id<'Account'>) {
    const paid = [...this.rows.values()].filter(
      (o) => o.accountId === accountId && o.confirmedAt !== null && o.status !== 'pending-payment',
    );
    const cancelled = paid.filter(
      (o) =>
        o.status === 'cancelled' ||
        (o.sellerOrders.length > 0 && o.sellerOrders.every((s) => s.cancelledAt !== null)),
    ).length;
    const delivered = paid.filter(
      (o) =>
        o.status === 'confirmed' &&
        o.sellerOrders.length > 0 &&
        o.sellerOrders.every((s) => s.fulfilment === 'delivered'),
    ).length;
    return Promise.resolve({
      all: paid.length,
      inProgress: paid.length - cancelled - delivered,
      delivered,
      cancelled,
    });
  }
  countOpenOf(_m: MarketContext, accountId: Id<'Account'>) {
    const openOrders = [...this.rows.values()].filter(
      (o) =>
        o.accountId === accountId &&
        (o.status === 'pending-payment' ||
          (o.status === 'confirmed' && o.sellerOrders.some((s) => s.fulfilment !== 'delivered'))),
    ).length;
    return Promise.resolve({ openOrders, pendingRefunds: 0 });
  }
  private newestFirst(rows: OrderState[], page: OrderPage) {
    return rows
      .sort(
        (a, b) =>
          b.createdAt.epochMilliseconds - a.createdAt.epochMilliseconds || b.id.localeCompare(a.id),
      )
      .filter(
        (o) =>
          page.after === null ||
          o.createdAt.epochMilliseconds < page.after.createdAt.epochMilliseconds ||
          (o.createdAt.epochMilliseconds === page.after.createdAt.epochMilliseconds &&
            o.id < page.after.id),
      )
      .slice(0, page.limit);
  }
  listOwn(_m: MarketContext, accountId: Id<'Account'>, page: OrderPage) {
    return Promise.resolve(
      this.newestFirst(
        [...this.rows.values()].filter((o) => o.accountId === accountId),
        page,
      ),
    );
  }
  private matching(filter: OrderFilter) {
    return [...this.rows.values()].filter(
      (o) =>
        (filter.status === null || o.status === filter.status) &&
        (filter.paymentState === null || o.paymentState === filter.paymentState) &&
        (filter.reference === null || orderMatches(o, filter.reference)) &&
        ((filter.sellerId === null && filter.fulfilment === null) ||
          o.sellerOrders.some(
            (s) =>
              (filter.sellerId === null || s.sellerId === filter.sellerId) &&
              (filter.fulfilment === null || s.fulfilment === filter.fulfilment),
          )) &&
        (filter.from === null || o.createdAt.epochMilliseconds >= filter.from.epochMilliseconds) &&
        (filter.to === null || o.createdAt.epochMilliseconds < filter.to.epochMilliseconds) &&
        (filter.parties === null ||
          filter.parties.accountIds.includes(o.accountId) ||
          o.sellerOrders.some((s) => filter.parties!.sellerIds.includes(s.sellerId))),
    );
  }
  listAll(_m: MarketContext, filter: OrderFilter, page: OrderPage) {
    return Promise.resolve(this.newestFirst(this.matching(filter), page));
  }
  pageAll(_m: MarketContext, filter: OrderFilter, sort: OrderSort, offset: number, limit: number) {
    const sign = sort.direction === 'asc' ? 1 : -1;
    const value = (o: OrderState) =>
      sort.key === 'total' ? Number(o.total.amount) : o.createdAt.epochMilliseconds; // queue keys: DB specs
    return Promise.resolve(
      this.matching(filter)
        .sort((a, b) => sign * (value(a) - value(b) || a.id.localeCompare(b.id)))
        .slice(offset, offset + limit),
    );
  }
  countMatching(_m: MarketContext, filter: OrderFilter) {
    return Promise.resolve(this.matching(filter).length);
  }
  countAll() {
    const all = [...this.rows.values()];
    const count = (status: OrderState['status']) => all.filter((o) => o.status === status).length;
    return Promise.resolve({
      pendingPayment: count('pending-payment'),
      confirmed: count('confirmed'),
      cancelled: count('cancelled'),
    });
  }
  /** The stage rules are the database's (test/db specs); the fake counts nothing per stage. */
  countStages() {
    return Promise.resolve(
      Object.fromEntries([...ORDER_STAGES, 'all'].map((stage) => [stage, 0])) as OrderStageCounts,
    );
  }
  partFactsOf(_m: MarketContext, orderIds: readonly Id<'Order'>[]) {
    const facts = new Map<Id<'SellerOrder'>, PartFacts>();
    for (const id of orderIds) {
      for (const part of this.rows.get(id)?.sellerOrders ?? []) {
        facts.set(part.id, { refundedInFull: false, autoCancelApplies: true, costOverCap: false });
      }
    }
    return Promise.resolve(facts);
  }
  save(_m: MarketContext, order: OrderState) {
    const stored = this.rows.get(order.id);
    if (stored === undefined || stored.version !== order.version)
      return Promise.resolve('stale' as const);
    // Like the real store, `save` leaves the fulfilment of the seller orders alone; the save that
    // confirms the order writes each seller order's acceptance (accepted at payment, or its
    // deadline), once.
    const confirming = order.status === 'confirmed' && stored.status !== 'confirmed';
    this.rows.set(order.id, {
      ...order,
      sellerOrders: confirming
        ? stored.sellerOrders.map((seller) => {
            const paid = order.sellerOrders.find((s) => s.id === seller.id);
            return paid === undefined
              ? seller
              : {
                  ...seller,
                  acceptedAt: paid.acceptedAt,
                  acceptBy: paid.acceptBy,
                  acceptTargetAt: paid.acceptTargetAt,
                  readyDeadlineAt: paid.readyDeadlineAt,
                };
          })
        : stored.sellerOrders,
      version: order.version + 1,
    });
    return Promise.resolve('saved' as const);
  }

  /** The buyer's first-order claims (market, tenant, account) and per seller, as the database. */
  readonly firstOrderClaims = new Map<string, Id<'Order'>>();
  readonly firstWithSellerClaims = new Map<string, Id<'Order'>>();
  claimBuyerFirst(market: MarketContext, order: OrderState) {
    if (order.status !== 'confirmed' || order.confirmedAt === null) return Promise.resolve(order);
    const buyer = `${market.marketId}|${market.tenantId}|${order.accountId}`;
    const paid = [...this.rows.values()]
      .filter(
        (row) =>
          row.marketId === market.marketId &&
          row.accountId === order.accountId &&
          row.status === 'confirmed' &&
          row.confirmedAt !== null,
      )
      .sort(
        (a, b) =>
          Temporal.Instant.compare(a.confirmedAt!, b.confirmedAt!) || a.id.localeCompare(b.id),
      );
    // ON CONFLICT DO NOTHING: the first claim stays.
    if (!this.firstOrderClaims.has(buyer)) {
      this.firstOrderClaims.set(buyer, paid[0]?.id ?? order.id);
    }
    const firstWithSeller = new Map<Id<'Seller'>, Id<'Order'>>();
    for (const sellerOrder of order.sellerOrders) {
      const key = `${buyer}|${sellerOrder.sellerId}`;
      if (!this.firstWithSellerClaims.has(key)) {
        const earliest = paid.find((row) =>
          row.sellerOrders.some((candidate) => candidate.sellerId === sellerOrder.sellerId),
        );
        this.firstWithSellerClaims.set(key, earliest?.id ?? order.id);
      }
      firstWithSeller.set(sellerOrder.sellerId, this.firstWithSellerClaims.get(key)!);
    }
    const flags = buyerFirstOf(order, {
      firstOrderId: this.firstOrderClaims.get(buyer)!,
      firstWithSeller,
    });
    const stored = this.rows.get(order.id);
    if (stored === undefined) return Promise.resolve(order);
    // Written once: known flags are kept.
    const withFlags = (sellerOrder: SellerOrder): SellerOrder =>
      sellerOrder.buyerFirst !== null
        ? sellerOrder
        : { ...sellerOrder, buyerFirst: flags.get(sellerOrder.id) ?? null };
    this.rows.set(order.id, { ...stored, sellerOrders: stored.sellerOrders.map(withFlags) });
    return Promise.resolve({ ...order, sellerOrders: order.sellerOrders.map(withFlags) });
  }

  private recordOf(order: OrderState, sellerOrder: SellerOrder): SellerOrderRecord {
    return {
      sellerOrder,
      orderId: order.id,
      orderReference: order.reference,
      accountId: order.accountId,
      shipToSealed: order.shipToSealed,
      currency: order.total.currency,
      confirmedAt: order.confirmedAt!,
      commissionTax: order.commissionTax ?? null,
      lines: order.lines.filter((line) => line.sellerOrderId === sellerOrder.id),
    };
  }
  private paid(sellerId: Id<'Seller'> | null): SellerOrderRecord[] {
    return [...this.rows.values()]
      .filter((order) => order.status === 'confirmed')
      .flatMap((order) =>
        order.sellerOrders
          .filter((seller) => sellerId === null || seller.sellerId === sellerId)
          .map((seller) => this.recordOf(order, seller)),
      );
  }
  private matches(r: SellerOrderRecord, filter: SellerOrderFilter): boolean {
    return (
      (filter.fulfilment === null || r.sellerOrder.fulfilment === filter.fulfilment) &&
      (filter.fulfilment !== 'to-ship' || r.sellerOrder.cancelledAt === null) &&
      fakeStageMatches(r, filter.stage ?? null) &&
      (filter.reference === undefined ||
        filter.reference === null ||
        sellerOrderMatches(r, filter.reference)) &&
      (filter.accountId == null || r.accountId === filter.accountId) &&
      (filter.from === null || Temporal.Instant.compare(r.confirmedAt, filter.from) >= 0) &&
      (filter.to === null || Temporal.Instant.compare(r.confirmedAt, filter.to) < 0)
    );
  }
  pageForSeller(
    _m: MarketContext,
    sellerId: Id<'Seller'>,
    filter: SellerOrderFilter,
    sort: SellerOrderSort,
    offset: number,
    limit: number,
  ) {
    const sign = sort.direction === 'asc' ? 1 : -1;
    const key = (r: SellerOrderRecord) =>
      sort.key === 'total' ? Number(r.sellerOrder.total) : r.confirmedAt.epochMilliseconds;
    return Promise.resolve(
      this.paid(sellerId)
        .filter((r) => this.matches(r, filter))
        .sort(
          (a, b) =>
            sign * (key(a) - key(b)) || sign * a.sellerOrder.id.localeCompare(b.sellerOrder.id),
        )
        .slice(offset, offset + limit),
    );
  }
  countMatchingForSeller(_m: MarketContext, sellerId: Id<'Seller'>, filter: SellerOrderFilter) {
    return Promise.resolve(this.paid(sellerId).filter((r) => this.matches(r, filter)).length);
  }
  listForSeller(
    _m: MarketContext,
    sellerId: Id<'Seller'>,
    filter: SellerOrderFilter,
    page: SellerOrderPage,
  ) {
    const after = page.after;
    return Promise.resolve(
      this.paid(sellerId)
        .filter((r) => this.matches(r, filter))
        .sort(
          (a, b) =>
            b.confirmedAt.epochMilliseconds - a.confirmedAt.epochMilliseconds ||
            b.sellerOrder.id.localeCompare(a.sellerOrder.id),
        )
        .filter(
          (r) =>
            after === null ||
            r.confirmedAt.epochMilliseconds < after.confirmedAt.epochMilliseconds ||
            (r.confirmedAt.epochMilliseconds === after.confirmedAt.epochMilliseconds &&
              r.sellerOrder.id < after.id),
        )
        .slice(0, page.limit),
    );
  }
  countForSeller(_m: MarketContext, sellerId: Id<'Seller'>) {
    const paid = this.paid(sellerId);
    const count = (step: Fulfilment, cancelled = false) =>
      paid.filter(
        (r) =>
          r.sellerOrder.fulfilment === step && (r.sellerOrder.cancelledAt !== null) === cancelled,
      ).length;
    return Promise.resolve({
      toShip: count('to-ship'),
      awaitingAcceptance: paid.filter(
        (r) =>
          r.sellerOrder.fulfilment === 'to-ship' &&
          r.sellerOrder.cancelledAt === null &&
          fakeStageMatches(r, 'awaiting-acceptance'),
      ).length,
      preparing: paid.filter(
        (r) =>
          r.sellerOrder.fulfilment === 'to-ship' &&
          r.sellerOrder.cancelledAt === null &&
          fakeStageMatches(r, 'preparing'),
      ).length,
      ready: paid.filter(
        (r) =>
          r.sellerOrder.fulfilment === 'to-ship' &&
          r.sellerOrder.cancelledAt === null &&
          fakeStageMatches(r, 'ready'),
      ).length,
      cancelled: count('to-ship', true),
      shipped: count('shipped'),
      delivered: count('delivered'),
    });
  }
  findForSeller(_m: MarketContext, sellerId: Id<'Seller'>, sellerOrderId: Id<'SellerOrder'>) {
    return Promise.resolve(
      this.paid(sellerId).find((record) => record.sellerOrder.id === sellerOrderId) ?? null,
    );
  }
  customerAccountsForSeller(
    _m: MarketContext,
    sellerId: Id<'Seller'>,
    sellerOrderIds: readonly Id<'SellerOrder'>[],
  ) {
    const wanted = new Set(sellerOrderIds);
    const accounts = new Map<Id<'SellerOrder'>, Id<'Account'>>();
    for (const order of this.rows.values()) {
      if (order.status !== 'confirmed') continue;
      for (const sellerOrder of order.sellerOrders) {
        if (sellerOrder.sellerId === sellerId && wanted.has(sellerOrder.id)) {
          accounts.set(sellerOrder.id, order.accountId);
        }
      }
    }
    return Promise.resolve(accounts);
  }
  openOrdersOfSeller(_m: MarketContext, sellerId: Id<'Seller'>, limit: number) {
    return Promise.resolve(
      [...this.rows.values()]
        .flatMap((order) =>
          order.status !== 'confirmed' || order.confirmedAt === null
            ? []
            : order.sellerOrders
                .filter(
                  (part) =>
                    part.sellerId === sellerId &&
                    part.fulfilment === 'to-ship' &&
                    part.cancelledAt === null,
                )
                .map((part) => ({
                  ...part,
                  reference: formatSellerOrderReference(order.reference, part.position),
                  paidAt: order.confirmedAt!,
                })),
        )
        .slice(0, limit),
    );
  }

  firstPaidAt(
    _m: MarketContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<string, Temporal.Instant>> {
    const first = new Map<string, Temporal.Instant>();
    for (const { sellerOrders, confirmedAt: paidAt } of this.rows.values()) {
      for (const { sellerId, cancelledAt } of sellerOrders) {
        if (!paidAt || cancelledAt || !sellerIds.includes(sellerId)) continue;
        const known = first.get(sellerId);
        if (known === undefined || paidAt.epochMilliseconds < known.epochMilliseconds) {
          first.set(sellerId, paidAt);
        }
      }
    }
    return Promise.resolve(first);
  }

  countOrdersPlacedIn(
    _m: MarketContext,
    spans: readonly { readonly from: Temporal.Instant; readonly to: Temporal.Instant }[],
  ): Promise<number> {
    const placed = [...this.rows.values()].filter(
      ({ status, createdAt }) =>
        status === 'confirmed' &&
        spans.some(
          ({ from, to }) =>
            Temporal.Instant.compare(createdAt, from) >= 0 &&
            Temporal.Instant.compare(createdAt, to) < 0,
        ),
    );
    return Promise.resolve(placed.length);
  }

  countPlacedIn(
    _m: MarketContext,
    sellerId: Id<'Seller'>,
    spans: readonly { readonly from: Temporal.Instant; readonly to: Temporal.Instant }[],
  ): Promise<number> {
    const placed = [...this.rows.values()].filter(
      (order) =>
        order.status === 'confirmed' &&
        order.sellerOrders.some((part) => part.sellerId === sellerId) &&
        spans.some(
          ({ from, to }) =>
            Temporal.Instant.compare(order.createdAt, from) >= 0 &&
            Temporal.Instant.compare(order.createdAt, to) < 0,
        ),
    );
    return Promise.resolve(placed.length);
  }

  sellerHealthRows(
    _m: MarketContext,
    sellerId: Id<'Seller'>,
    from: Temporal.Instant,
    to: Temporal.Instant,
    limit: number,
  ) {
    const inSpan = (at: Temporal.Instant) =>
      at.epochNanoseconds >= from.epochNanoseconds && at.epochNanoseconds < to.epochNanoseconds;
    const paidAt: Temporal.Instant[] = [];
    const ready: ReadyRecord[] = [];
    const accept: AcceptRecord[] = [];
    for (const order of this.rows.values()) {
      for (const sellerOrder of order.sellerOrders) {
        if (sellerOrder.sellerId !== sellerId || sellerOrder.acceptTargetAt === null) continue;
        const answeredAt =
          sellerOrder.acceptedAt ??
          (sellerOrder.cancelKind === 'expired' ? sellerOrder.cancelledAt : null);
        if (answeredAt !== null && inSpan(answeredAt)) {
          accept.push({
            answeredAt,
            acceptedAt: sellerOrder.acceptedAt,
            acceptTargetAt: sellerOrder.acceptTargetAt,
          });
        }
      }
      if (order.status !== 'confirmed' || order.confirmedAt === null) continue;
      for (const sellerOrder of order.sellerOrders) {
        if (sellerOrder.sellerId !== sellerId) continue;
        if (inSpan(order.confirmedAt)) paidAt.push(order.confirmedAt);
        if (
          sellerOrder.readyAt !== null &&
          sellerOrder.acceptedAt !== null &&
          inSpan(sellerOrder.readyAt)
        ) {
          ready.push({
            readyAt: sellerOrder.readyAt,
            acceptedAt: sellerOrder.acceptedAt,
            deliveryMethod: sellerOrder.deliveryMethod,
            deliveryWindow: sellerOrder.deliveryWindow,
            readyPrepMinutes: sellerOrder.readyPrepMinutes,
          });
        }
      }
    }
    if (paidAt.length > limit || ready.length > limit || accept.length > limit) {
      return Promise.reject(new RangeError('too many seller orders in the span'));
    }
    return Promise.resolve({ paidAt, ready, accept });
  }
  /** Tests: the offers of a seller order whose units a refund gave back (reviews v2 PR 1b). */
  readonly refundedOffersOf = new Map<Id<'SellerOrder'>, readonly Id<'Offer'>[]>();
  deliveredSellerOrdersOf(
    _m: MarketContext,
    accountId: Id<'Account'>,
    query: {
      readonly deliveredSince: Temporal.Instant;
      readonly sellerOrderId: Id<'SellerOrder'> | null;
      readonly limit: number;
    },
  ) {
    const found: {
      sellerOrderId: Id<'SellerOrder'>;
      sellerId: Id<'Seller'>;
      deliveredAt: Temporal.Instant;
      offerIds: Id<'Offer'>[];
      pickup: boolean;
      refundedOfferIds: Id<'Offer'>[];
    }[] = [];
    for (const order of this.rows.values()) {
      if (order.accountId !== accountId || order.status !== 'confirmed') continue;
      for (const sellerOrder of order.sellerOrders) {
        if (sellerOrder.fulfilment !== 'delivered' || sellerOrder.deliveredAt === null) continue;
        if (sellerOrder.deliveredAt.epochMilliseconds < query.deliveredSince.epochMilliseconds) {
          continue;
        }
        if (query.sellerOrderId !== null && sellerOrder.id !== query.sellerOrderId) continue;
        found.push({
          sellerOrderId: sellerOrder.id,
          sellerId: sellerOrder.sellerId,
          deliveredAt: sellerOrder.deliveredAt,
          offerIds: [
            ...new Set(
              order.lines.filter((l) => l.sellerOrderId === sellerOrder.id).map((l) => l.offerId),
            ),
          ],
          pickup: sellerOrder.deliveryMethod === 'pickup',
          refundedOfferIds: [...(this.refundedOffersOf.get(sellerOrder.id) ?? [])],
        });
      }
    }
    found.sort(
      (a, b) =>
        b.deliveredAt.epochMilliseconds - a.deliveredAt.epochMilliseconds ||
        b.sellerOrderId.localeCompare(a.sellerOrderId),
    );
    return Promise.resolve(found.slice(0, query.limit));
  }
  /** Tests: the refunds that `deliveredPaidGoods` reads of a seller order. */
  readonly paidGoodsRefundsBySellerOrder = new Map<Id<'SellerOrder'>, readonly PaidGoodsRefund[]>();
  deliveredPaidGoods(
    _m: MarketContext,
    query: {
      readonly from: Temporal.Instant;
      readonly to: Temporal.Instant;
      readonly after: DeliveredPaidGoodsCursor | null;
      readonly limit: number;
    },
  ): Promise<readonly DeliveredPaidGoods[]> {
    const place = (at: DeliveredPaidGoodsCursor) =>
      `${String(at.deliveredAt.epochMilliseconds).padStart(16, '0')}:${at.sellerOrderId}`;
    const found = [...this.rows.values()].flatMap((order) =>
      order.status !== 'confirmed'
        ? []
        : order.sellerOrders.flatMap((sellerOrder): DeliveredPaidGoods[] =>
            sellerOrder.fulfilment !== 'delivered' || sellerOrder.deliveredAt === null
              ? []
              : [
                  {
                    orderId: order.id,
                    sellerOrderId: sellerOrder.id,
                    customerAccountId: order.accountId,
                    deliveredAt: sellerOrder.deliveredAt,
                    currency: order.total.currency,
                    paidGoods: paidGoodsOf(
                      order.lines.filter((line) => line.sellerOrderId === sellerOrder.id),
                    ),
                    refunds: this.paidGoodsRefundsBySellerOrder.get(sellerOrder.id) ?? [],
                  },
                ],
          ),
    );
    return Promise.resolve(
      found
        .filter(
          (item) =>
            item.deliveredAt.epochMilliseconds >= query.from.epochMilliseconds &&
            item.deliveredAt.epochMilliseconds < query.to.epochMilliseconds &&
            (query.after === null || place(item) > place(query.after)),
        )
        .sort((a, b) => place(a).localeCompare(place(b)))
        .slice(0, query.limit),
    );
  }
  saveFulfilment(_m: MarketContext, sellerOrder: SellerOrder, from: Fulfilment) {
    for (const [orderId, order] of this.rows) {
      const index = order.sellerOrders.findIndex((seller) => seller.id === sellerOrder.id);
      if (index < 0) continue;
      const current = order.sellerOrders[index]!;
      if (current.fulfilment !== from || (from === 'to-ship' && current.cancelledAt !== null)) {
        return Promise.resolve('stale' as const);
      }
      const sellerOrders = order.sellerOrders.map((seller, i) =>
        i === index ? { ...sellerOrder, inventoryRecordedAt: seller.inventoryRecordedAt } : seller,
      );
      this.rows.set(orderId, { ...order, sellerOrders });
      return Promise.resolve('saved' as const);
    }
    return Promise.resolve('stale' as const);
  }
  private patchSeller(
    sellerOrder: SellerOrder,
    allowed: (current: SellerOrder) => boolean,
    apply: (current: SellerOrder) => SellerOrder,
  ) {
    for (const [orderId, order] of this.rows) {
      const index = order.sellerOrders.findIndex((seller) => seller.id === sellerOrder.id);
      if (index < 0) continue;
      const current = order.sellerOrders[index]!;
      if (!allowed(current)) return Promise.resolve('stale' as const);
      const sellerOrders = order.sellerOrders.map((seller, i) =>
        i === index ? apply(seller) : seller,
      );
      this.rows.set(orderId, { ...order, sellerOrders });
      return Promise.resolve('saved' as const);
    }
    return Promise.resolve('stale' as const);
  }
  saveReady(_m: MarketContext, sellerOrder: SellerOrder) {
    return this.patchSeller(
      sellerOrder,
      (current) =>
        current.fulfilment === 'to-ship' &&
        current.readyAt === null &&
        current.acceptedAt !== null &&
        current.cancelledAt === null,
      (current) => ({
        ...current,
        readyAt: sellerOrder.readyAt,
        collectDeadlineAt: sellerOrder.collectDeadlineAt,
      }),
    );
  }
  saveAccepted(_m: MarketContext, sellerOrder: SellerOrder) {
    if (sellerOrder.acceptedAt === null) return Promise.resolve('stale' as const);
    return this.patchSeller(
      sellerOrder,
      (current) =>
        current.fulfilment === 'to-ship' &&
        current.acceptedAt === null &&
        current.cancelledAt === null,
      (current) => ({
        ...current,
        acceptedAt: sellerOrder.acceptedAt,
        readyDeadlineAt: sellerOrder.readyDeadlineAt,
      }),
    );
  }
  saveAttention(_m: MarketContext, sellerOrder: SellerOrder) {
    return this.patchSeller(
      sellerOrder,
      (current) => current.fulfilment === 'to-ship' && current.deliveryAttention === null,
      (current) => ({ ...current, deliveryAttention: sellerOrder.deliveryAttention }),
    );
  }
  clearAttention(_m: MarketContext, sellerOrderId: Id<'SellerOrder'>, expected: DeliveryAttention) {
    return this.patchSeller(
      { id: sellerOrderId } as SellerOrder,
      (current) => current.deliveryAttention === expected,
      (current) => ({ ...current, deliveryAttention: null }),
    );
  }
  replaceAttention(
    _m: MarketContext,
    sellerOrderId: Id<'SellerOrder'>,
    expected: DeliveryAttention,
    next: DeliveryAttention,
  ) {
    return this.patchSeller(
      { id: sellerOrderId } as SellerOrder,
      (current) =>
        current.deliveryAttention === expected &&
        (current.fulfilment === 'to-ship' || current.fulfilment === 'shipped') &&
        (next === 'carrier-unknown' || current.cancelledAt === null),
      (current) => ({ ...current, deliveryAttention: next }),
    );
  }
  readonly fallbackOverCap = new Map<string, Temporal.Instant>();
  saveFallbackOverCap(_m: MarketContext, sellerOrderId: Id<'SellerOrder'>, at: Temporal.Instant) {
    if (this.fallbackOverCap.has(sellerOrderId)) return Promise.resolve('stale' as const);
    this.fallbackOverCap.set(sellerOrderId, at);
    return Promise.resolve('saved' as const);
  }
  readonly courierBooked = new Map<string, Temporal.Instant>();
  saveCourierBooked(_m: MarketContext, sellerOrderId: Id<'SellerOrder'>, at: Temporal.Instant) {
    if (this.courierBooked.has(sellerOrderId)) return Promise.resolve('stale' as const);
    this.courierBooked.set(sellerOrderId, at);
    return Promise.resolve('saved' as const);
  }
  saveCarrierProblem(_m: MarketContext, sellerOrder: SellerOrder) {
    return this.patchSeller(
      sellerOrder,
      (current) =>
        (current.fulfilment === 'to-ship' || current.fulfilment === 'shipped') &&
        current.cancelledAt === null &&
        (current.deliveryAttention === null ||
          current.deliveryAttention === 'carrier-exception' ||
          current.deliveryAttention === 'carrier-cancelled'),
      (current) => ({ ...current, deliveryAttention: sellerOrder.deliveryAttention }),
    );
  }
  findUnrecordedShipments(_m: MarketContext, limit: number) {
    return Promise.resolve(
      this.paid(null)
        .filter(
          (r) =>
            r.sellerOrder.fulfilment !== 'to-ship' && r.sellerOrder.inventoryRecordedAt === null,
        )
        .slice(0, limit),
    );
  }
  findUnrecordedLedger(_m: MarketContext, limit: number) {
    return Promise.resolve(
      this.paid(null)
        .filter((r) => r.sellerOrder.ledgerState === 'pending')
        .sort(
          (a, b) =>
            (this.ledgerFailures.get(a.sellerOrder.id) ?? 0) -
            (this.ledgerFailures.get(b.sellerOrder.id) ?? 0),
        )
        .slice(0, limit),
    );
  }
  ledgerFailures = new Map<string, number>();
  countLedgerFailure(_m: MarketContext, sellerOrderId: Id<'SellerOrder'>) {
    const attempts = (this.ledgerFailures.get(sellerOrderId) ?? 0) + 1;
    this.ledgerFailures.set(sellerOrderId, attempts);
    return Promise.resolve(attempts);
  }
  markLedgerRecorded(_m: MarketContext, sellerOrderId: Id<'SellerOrder'>) {
    let marked = false;
    for (const [orderId, order] of this.rows) {
      if (!order.sellerOrders.some((seller) => seller.id === sellerOrderId)) continue;
      marked = order.sellerOrders.some(
        (seller) => seller.id === sellerOrderId && seller.ledgerState === 'pending',
      );
      const sellerOrders = order.sellerOrders.map((seller) =>
        seller.id === sellerOrderId && seller.ledgerState === 'pending'
          ? { ...seller, ledgerState: 'recorded' as const }
          : seller,
      );
      this.rows.set(orderId, { ...order, sellerOrders });
    }
    return Promise.resolve(marked);
  }
  markCancelled(_m: MarketContext, orderId: Id<'Order'>, at: Temporal.Instant) {
    const order = this.rows.get(orderId);
    if (order === undefined) return Promise.resolve(0);
    let stamped = 0;
    const sellerOrders = order.sellerOrders.map((seller) => {
      if (
        seller.fulfilment !== 'to-ship' ||
        seller.readyAt !== null ||
        seller.cancelledAt !== null
      ) {
        return seller;
      }
      stamped += 1;
      return { ...seller, cancelledAt: at, cancelKind: 'admin' as const };
    });
    this.rows.set(orderId, { ...order, sellerOrders });
    return Promise.resolve(stamped);
  }
  markSellerOrderCancelled(
    _m: MarketContext,
    sellerOrderId: Id<'SellerOrder'>,
    cancellation: SellerOrderCancellation,
  ): Promise<'saved' | 'stale'> {
    const order = [...this.rows.values()].find((o) =>
      o.sellerOrders.some((s) => s.id === sellerOrderId),
    );
    if (order === undefined || order.confirmedAt === null) return Promise.resolve('stale');
    const seller = order.sellerOrders.find((s) => s.id === sellerOrderId)!;
    const uncollected = cancellation.kind === 'uncollected';
    if (
      seller.fulfilment !== 'to-ship' ||
      (uncollected
        ? seller.readyAt === null ||
          seller.deliveryMethod !== 'pickup' ||
          seller.acceptedAt === null
        : seller.readyAt !== null) ||
      seller.cancelledAt !== null ||
      ((cancellation.kind === 'seller-rejected' || cancellation.kind === 'expired') &&
        seller.acceptedAt !== null) ||
      (cancellation.kind === 'not-ready' && seller.acceptedAt === null)
    ) {
      return Promise.resolve('stale');
    }
    const cancelled: SellerOrder = {
      ...seller,
      cancelledAt: cancellation.at,
      cancelKind: cancellation.kind,
      rejectReason: cancellation.kind === 'seller-rejected' ? cancellation.rejectReason : null,
    };
    this.rows.set(order.id, {
      ...order,
      sellerOrders: order.sellerOrders.map((s) => (s.id === sellerOrderId ? cancelled : s)),
    });
    return Promise.resolve('saved');
  }
  findAcceptanceExpired(_m: MarketContext, now: Temporal.Instant, limit: number) {
    const due = [...this.rows.values()].flatMap((order) =>
      order.confirmedAt === null
        ? []
        : order.sellerOrders
            .filter(
              (s) =>
                s.acceptBy !== null &&
                Temporal.Instant.compare(s.acceptBy, now) <= 0 &&
                s.acceptedAt === null &&
                s.cancelledAt === null &&
                s.fulfilment === 'to-ship' &&
                s.readyAt === null,
            )
            .map((s) => ({
              orderId: order.id,
              sellerOrderId: s.id,
              sellerId: s.sellerId,
              acceptBy: s.acceptBy!,
            })),
    );
    due.sort(
      (a, b) =>
        Temporal.Instant.compare(a.acceptBy, b.acceptBy) ||
        (a.sellerOrderId < b.sellerOrderId ? -1 : 1),
    );
    return Promise.resolve(due.slice(0, limit));
  }
  postponeDeadline(
    _m: MarketContext,
    sellerOrderId: Id<'SellerOrder'>,
    deadline: 'accept' | 'ready',
    until: Temporal.Instant,
  ) {
    const order = [...this.rows.values()].find((o) =>
      o.sellerOrders.some((s) => s.id === sellerOrderId),
    );
    const part = order?.sellerOrders.find((s) => s.id === sellerOrderId);
    const field = deadline === 'accept' ? 'acceptBy' : 'readyDeadlineAt';
    const before = part?.[field] ?? null;
    if (
      order === undefined ||
      part === undefined ||
      part.cancelledAt !== null ||
      part.readyAt !== null ||
      (part.acceptedAt === null) !== (deadline === 'accept') ||
      (before === null ? deadline === 'accept' : Temporal.Instant.compare(before, until) >= 0)
    ) {
      return Promise.resolve('stale' as const);
    }
    this.rows.set(order.id, {
      ...order,
      sellerOrders: order.sellerOrders.map((s) =>
        s.id === sellerOrderId ? { ...s, [field]: until } : s,
      ),
    });
    return Promise.resolve('saved' as const);
  }
  findPickupsReadyDueBy(_m: MarketContext, until: Temporal.Instant, limit: number) {
    return Promise.resolve(
      [...this.rows.values()]
        .filter((order) => order.confirmedAt !== null)
        .flatMap((order) => order.sellerOrders)
        .filter(
          (s) =>
            s.deliveryMethod === 'pickup' &&
            s.readyDeadlineAt != null &&
            Temporal.Instant.compare(s.readyDeadlineAt, until) <= 0 &&
            s.acceptedAt !== null &&
            s.readyAt === null &&
            s.cancelledAt === null &&
            s.fulfilment === 'to-ship',
        )
        .sort((a, b) => Temporal.Instant.compare(a.readyDeadlineAt!, b.readyDeadlineAt!))
        .slice(0, limit)
        .map((s) => ({ sellerOrderId: s.id, sellerId: s.sellerId })),
    );
  }
  /** Seller orders reminded of their acceptance deadline (not a domain field). */
  readonly reminded = new Map<string, Temporal.Instant>();
  findAcceptanceDueSoon(
    _m: MarketContext,
    now: Temporal.Instant,
    leadMinutes: number,
    limit: number,
  ) {
    const until = now.add({ minutes: leadMinutes });
    const due = [...this.rows.values()].flatMap((order) =>
      order.confirmedAt === null
        ? []
        : order.sellerOrders
            .filter(
              (s) =>
                s.acceptBy !== null &&
                Temporal.Instant.compare(s.acceptBy, now) > 0 &&
                Temporal.Instant.compare(s.acceptBy, until) <= 0 &&
                s.acceptedAt === null &&
                s.cancelledAt === null &&
                s.fulfilment === 'to-ship' &&
                s.readyAt === null &&
                !this.reminded.has(s.id),
            )
            .map((s) => ({
              orderId: order.id,
              sellerOrderId: s.id,
              sellerId: s.sellerId,
              acceptBy: s.acceptBy!,
            })),
    );
    due.sort(
      (a, b) =>
        Temporal.Instant.compare(a.acceptBy, b.acceptBy) ||
        (a.sellerOrderId < b.sellerOrderId ? -1 : 1),
    );
    return Promise.resolve(
      due
        .slice(0, limit)
        .map(({ orderId, sellerOrderId, sellerId }) => ({ orderId, sellerOrderId, sellerId })),
    );
  }
  markAcceptReminded(_m: MarketContext, sellerOrderId: Id<'SellerOrder'>, now: Temporal.Instant) {
    const sellerOrder = [...this.rows.values()]
      .flatMap((order) => order.sellerOrders)
      .find((s) => s.id === sellerOrderId);
    if (
      sellerOrder === undefined ||
      sellerOrder.acceptBy === null ||
      Temporal.Instant.compare(sellerOrder.acceptBy, now) <= 0 ||
      sellerOrder.acceptedAt !== null ||
      sellerOrder.cancelledAt !== null ||
      sellerOrder.readyAt !== null ||
      this.reminded.has(sellerOrderId)
    ) {
      return Promise.resolve('stale' as const);
    }
    this.reminded.set(sellerOrderId, now);
    return Promise.resolve('saved' as const);
  }
  findReadyOverdue(_m: MarketContext, now: Temporal.Instant, graceHours: number, limit: number) {
    const due = [...this.rows.values()].flatMap((order) =>
      order.confirmedAt === null
        ? []
        : order.sellerOrders.flatMap((s) => {
            const deadline = readyDeadlineOf(s, graceHours);
            return s.acceptBy !== null &&
              deadline !== null &&
              Temporal.Instant.compare(deadline, now) <= 0 &&
              s.readyAt === null &&
              s.cancelledAt === null &&
              s.fulfilment === 'to-ship'
              ? [
                  {
                    orderId: order.id,
                    sellerOrderId: s.id,
                    sellerId: s.sellerId,
                    pickup: s.deliveryMethod === 'pickup',
                    acceptedAt: s.acceptedAt!,
                  },
                ]
              : [];
          }),
    );
    due.sort(
      (a, b) =>
        Temporal.Instant.compare(a.acceptedAt, b.acceptedAt) ||
        (a.sellerOrderId < b.sellerOrderId ? -1 : 1),
    );
    return Promise.resolve(due.slice(0, limit));
  }
  findPickupUncollected(
    _m: MarketContext,
    now: Temporal.Instant,
    graceHours: number,
    limit: number,
  ) {
    const due = [...this.rows.values()].flatMap((order) =>
      order.confirmedAt === null
        ? []
        : order.sellerOrders.flatMap((s) => {
            const deadline = collectDeadlineOf(s, graceHours);
            return s.acceptedAt !== null &&
              deadline !== null &&
              Temporal.Instant.compare(deadline, now) <= 0
              ? [{ orderId: order.id, sellerOrderId: s.id, readyAt: s.readyAt! }]
              : [];
          }),
    );
    due.sort(
      (a, b) =>
        Temporal.Instant.compare(a.readyAt, b.readyAt) ||
        (a.sellerOrderId < b.sellerOrderId ? -1 : 1),
    );
    return Promise.resolve(
      due.slice(0, limit).map(({ orderId, sellerOrderId }) => ({ orderId, sellerOrderId })),
    );
  }
  /** Seller orders whose stock the worker released (not a domain field). */
  readonly stockReleased = new Map<string, Temporal.Instant>();
  findStockToRelease(_m: MarketContext, limit: number) {
    return Promise.resolve(
      this.paid(null)
        .filter(
          (r) => r.sellerOrder.cancelledAt !== null && !this.stockReleased.has(r.sellerOrder.id),
        )
        .slice(0, limit),
    );
  }
  markStockReleased(_m: MarketContext, sellerOrderId: Id<'SellerOrder'>, at: Temporal.Instant) {
    if (!this.stockReleased.has(sellerOrderId)) this.stockReleased.set(sellerOrderId, at);
    return Promise.resolve();
  }
  markInventoryRecorded(_m: MarketContext, sellerOrderId: Id<'SellerOrder'>, at: Temporal.Instant) {
    for (const [orderId, order] of this.rows) {
      if (!order.sellerOrders.some((seller) => seller.id === sellerOrderId)) continue;
      const sellerOrders = order.sellerOrders.map((seller) =>
        seller.id === sellerOrderId && seller.inventoryRecordedAt === null
          ? { ...seller, inventoryRecordedAt: at }
          : seller,
      );
      this.rows.set(orderId, { ...order, sellerOrders });
    }
    return Promise.resolve();
  }
}

/**
 * The delivery quotes `ordering` charges at checkout (a seller without a quote has no courier) and
 * the delivery area: every postcode is delivered to except those in `outside`.
 */
export class FakeShipping implements ShippingFacade {
  /** What `carrierProgressOf` answers, by seller order id (an id not asked is answered too). */
  carrierProgress = new Map<Id<'SellerOrder'>, CarrierProgressView>();
  carrierProgressRefusal: ShippingFailure['code'] | null = null;
  /** Every id list `carrierProgressOf` was asked about. */
  carrierProgressAsked: (readonly Id<'SellerOrder'>[])[] = [];
  /** What `adminCarrierDetail` answers, by seller order id (an id without one answers null). */
  carrierDetails = new Map<Id<'SellerOrder'>, AdminCarrierDetailView>();
  carrierDetailRefusal: ShippingFailure['code'] | null = null;
  /** What `deliveryCostsOf` answers, by seller order id (an id not asked is answered too). */
  deliveryCosts = new Map<Id<'SellerOrder'>, DeliveryCostView>();
  deliveryCostsRefusal: ShippingFailure['code'] | null = null;
  /** Every id list `deliveryCostsOf` was asked about. */
  deliveryCostsAsked: (readonly Id<'SellerOrder'>[])[] = [];
  deliveryCostsOf(
    _c: CallContext,
    sellerOrderIds: readonly Id<'SellerOrder'>[],
  ): Promise<Result<ReadonlyMap<Id<'SellerOrder'>, DeliveryCostView>, ShippingFailure>> {
    this.deliveryCostsAsked.push(sellerOrderIds);
    if (this.deliveryCostsRefusal !== null) {
      return Promise.resolve(err({ code: this.deliveryCostsRefusal } as ShippingFailure));
    }
    return Promise.resolve(ok(this.deliveryCosts));
  }
  adminCarrierDetail(
    _c: CallContext,
    sellerOrderId: Id<'SellerOrder'>,
  ): Promise<Result<AdminCarrierDetailView | null, ShippingFailure>> {
    if (this.carrierDetailRefusal !== null) {
      return Promise.resolve(err({ code: this.carrierDetailRefusal } as ShippingFailure));
    }
    return Promise.resolve(ok(this.carrierDetails.get(sellerOrderId) ?? null));
  }
  carrierProgressOf(
    _c: CallContext,
    sellerOrderIds: readonly Id<'SellerOrder'>[],
  ): Promise<Result<ReadonlyMap<Id<'SellerOrder'>, CarrierProgressView>, ShippingFailure>> {
    this.carrierProgressAsked.push(sellerOrderIds);
    if (this.carrierProgressRefusal !== null) {
      return Promise.resolve(err({ code: this.carrierProgressRefusal } as ShippingFailure));
    }
    return Promise.resolve(ok(this.carrierProgress));
  }
  outside = new Set<string>();
  down = false;
  /** The sellers with an approved pickup address (delivery models, package 2). */
  pickupApproved = new Set<string>();
  /** Every seller id `pickupAvailability` was asked about. */
  pickupAsked: (readonly string[])[] = [];
  pickupDown = false;
  pickupAvailability(
    _c: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<Result<ReadonlySet<Id<'Seller'>>, ShippingFailure>> {
    this.pickupAsked.push(sellerIds);
    if (this.pickupDown) return Promise.resolve(err({ code: 'shipping.unavailable' }));
    return Promise.resolve(ok(new Set(sellerIds.filter((id) => this.pickupApproved.has(id)))));
  }
  /** The delivery choices `deliveryChoice` refuses, by `sellerId|method`, with the reason. */
  deliveryRefused = new Map<string, ChoiceRefusal>();
  deliveryChoiceDown = false;
  deliveryChoicesAsked: {
    readonly sellerId: string;
    readonly method: string;
    readonly window: { readonly start: string; readonly end: string } | null;
  }[] = [];
  deliveryAvailability(): Promise<
    Result<ReadonlyMap<Id<'Seller'>, SellerDeliveryAvailability>, ShippingFailure>
  > {
    return Promise.resolve(ok(new Map()));
  }
  deliveryChoice(
    _c: CallContext,
    request: {
      readonly sellerId: Id<'Seller'>;
      readonly method: string;
      readonly window: { readonly start: string; readonly end: string } | null;
    },
  ): Promise<
    Result<
      {
        readonly allowed: boolean;
        readonly reason: ChoiceRefusal | null;
        readonly readyPrepMinutes: number;
      },
      ShippingFailure
    >
  > {
    this.deliveryChoicesAsked.push(request);
    if (this.deliveryChoiceDown) return Promise.resolve(err({ code: 'shipping.unavailable' }));
    const reason = this.deliveryRefused.get(`${request.sellerId}|${request.method}`) ?? null;
    return Promise.resolve(ok({ allowed: reason === null, reason, readyPrepMinutes: 60 }));
  }
  priceDelivery(_c: CallContext, quote: Money): Promise<Result<PricedDelivery, ShippingFailure>> {
    return Promise.resolve(
      ok({ quote, margin: { amount: 0n, currency: quote.currency }, total: quote }),
    );
  }
  deliversTo(_c: CallContext, postcode: string): Promise<Result<boolean, ShippingFailure>> {
    if (this.down) return Promise.resolve(err({ code: 'shipping.unavailable' }));
    return Promise.resolve(ok(!this.outside.has(postcode)));
  }
  /**
   * The delivery quotes shipping gives (a seller without an entry has no courier: no-fleet). The
   * total is what `chargeDelivery` charges; `margins` is the part of it that is the platform's.
   */
  quotedTotals = new Map<string, Money>();
  margins = new Map<string, bigint>();
  /** Sellers whose quote the buyer saw has since moved to this total. */
  moved = new Map<string, Money>();
  /** The quote ids `chargeDelivery` does not know. */
  unknownQuoteIds = new Set<string>();
  /** Every charge request, as checkout sent it (the stops carry the saved address only). */
  chargeRequests: {
    readonly sellerId: string;
    readonly method: string;
    readonly quoteId: string | null;
    readonly dropoff: QuoteDropoff;
    readonly itemCount: number;
    readonly declaredValueMinor: number;
    readonly goods: QuoteSeller['goods'];
  }[] = [];
  quoteRequests: { readonly sellers: readonly QuoteSeller[]; readonly dropoff: QuoteDropoff }[] =
    [];
  /** The parcel shipping priced. */
  parcel: QuotedDelivery['parcel'] = null;
  private quoteSeq = 0;
  private quoteOf(sellerId: string, total: Money): QuotedDelivery {
    const margin = this.margins.get(sellerId) ?? 0n;
    this.quoteSeq += 1;
    return {
      quoteId:
        `00000000-0000-4000-8000-${String(this.quoteSeq).padStart(12, '0')}` as Id<'DeliveryQuote'>,
      fleet: 'fake_test',
      quote: { amount: total.amount - margin, currency: total.currency },
      margin: { amount: margin, currency: total.currency },
      total,
      parcel: this.parcel,
      etaMinutes: 45,
      quotedAt: Temporal.Instant.from('2026-01-01T00:00:00Z'),
      validUntil: Temporal.Instant.from('2026-01-01T00:10:00Z'),
    };
  }
  quoteDeliveries(
    _c: CallContext,
    request: { readonly sellers: readonly QuoteSeller[]; readonly dropoff: QuoteDropoff },
  ): Promise<Result<ReadonlyMap<Id<'Seller'>, SellerDeliveryQuotes>, QuoteFailure>> {
    this.quoteRequests.push(request);
    if (this.down) return Promise.resolve(err({ code: 'shipping.unavailable' }));
    return Promise.resolve(
      ok(
        new Map(
          request.sellers.map(({ sellerId }) => {
            const total = this.quotedTotals.get(sellerId);
            const quoted = (): MethodQuote =>
              total === undefined
                ? { kind: 'no-fleet' }
                : { kind: 'quoted', quote: this.quoteOf(sellerId, total) };
            const availability: SellerDeliveryAvailability = {
              sellerId,
              zone: 'Australia/Brisbane',
              methods: ['pickup', 'instant', 'same_day', 'scheduled'].map((method) =>
                method === 'pickup' && !this.pickupApproved.has(sellerId)
                  ? { method, available: false, reason: 'no-pickup-address' }
                  : { method, available: true, reason: null },
              ) as SellerDeliveryAvailability['methods'],
              sameDayCutoff: '12:00',
              scheduledDaysAhead: 7,
              scheduledWindowMinutes: 120,
            };
            return [
              sellerId,
              {
                availability,
                pickupPostcode: this.pickupApproved.has(sellerId) ? '4000' : null,
                quotes: { instant: quoted(), same_day: quoted(), scheduled: quoted() },
              },
            ] as const;
          }),
        ),
      ),
    );
  }
  chargeDelivery(
    _c: CallContext,
    request: {
      readonly seller: QuoteSeller;
      readonly method: string;
      readonly quoteId: string | null;
      readonly dropoff: QuoteDropoff;
    },
  ): Promise<Result<QuotedDelivery, ChargeFailure>> {
    const { seller } = request;
    this.chargeRequests.push({
      sellerId: seller.sellerId,
      method: request.method,
      quoteId: request.quoteId,
      dropoff: request.dropoff,
      itemCount: seller.itemCount,
      declaredValueMinor: seller.declaredValueMinor,
      goods: seller.goods,
    });
    if (this.down) return Promise.resolve(err({ code: 'shipping.unavailable' }));
    if (request.quoteId !== null && this.unknownQuoteIds.has(request.quoteId)) {
      return Promise.resolve(err({ code: 'shipping.quote-not-found' }));
    }
    const moved = this.moved.get(seller.sellerId);
    if (moved !== undefined) {
      return Promise.resolve(
        err({ code: 'shipping.quote-changed', quote: this.quoteOf(seller.sellerId, moved) }),
      );
    }
    const total = this.quotedTotals.get(seller.sellerId);
    if (total === undefined) return Promise.resolve(err({ code: 'shipping.quote-unavailable' }));
    return Promise.resolve(ok(this.quoteOf(seller.sellerId, total)));
  }
  /** The fees reported to the ledger. */
  fleetFees: { readonly fleet: string; readonly sellerOrderId: string; readonly amount: string }[] =
    [];
  recordFleetFee(
    _c: CallContext,
    report: {
      readonly fleet: string;
      readonly sellerOrderId: string;
      readonly reason: 'cancel' | 'waiting' | 'return' | 'other';
      readonly amount: string;
      readonly externalRef: string;
      readonly occurredAt: string;
    },
  ): Promise<Result<'recorded' | 'duplicate', FleetFeeFailure>> {
    this.fleetFees.push(report);
    return Promise.resolve(ok('recorded' as const));
  }
  /** What `bookCarrierDelivery` answers per seller order id; `no-carrier` when absent. */
  carrierBookings = new Map<string, Result<CarrierBookingOutcome, CarrierDeliveryFailure>>();
  /** Every booking request, as shipping received it (personal data of fixtures only). */
  carrierRequests: CarrierDeliveryRequest[] = [];
  /** The carrier delivery of each seller order id. */
  carrierShipments = new Map<string, CarrierShipment>();
  carrierDown = false;
  bookCarrierDelivery(
    _c: CallContext,
    request: CarrierDeliveryRequest,
  ): Promise<Result<CarrierBookingOutcome, CarrierDeliveryFailure>> {
    this.carrierRequests.push(request);
    return Promise.resolve(
      this.carrierBookings.get(request.sellerOrderId) ?? ok('no-carrier' as const),
    );
  }
  /** What `clearCarrierAttempt` answers, and what it was asked for. */
  clearAttemptAnswer: Result<'cleared', ClearCarrierAttemptFailure> = ok('cleared' as const);
  clearedAttempts: (readonly [string, unknown])[] = [];
  clearCarrierAttempt(_c: CallContext, sellerOrderId: string, asked: unknown) {
    this.clearedAttempts.push([sellerOrderId, asked]);
    return Promise.resolve(this.clearAttemptAnswer);
  }
  /** What `rebookCarrierDelivery` answers per seller order id; `no-carrier` when absent. */
  rebookAnswers = new Map<string, Result<CarrierBookingOutcome, CarrierDeliveryFailure>>();
  /** Every rebook request, as shipping received it. */
  rebookRequests: CarrierDeliveryRequest[] = [];
  rebookCarrierDelivery(
    _c: CallContext,
    request: CarrierDeliveryRequest,
  ): Promise<Result<CarrierBookingOutcome, CarrierDeliveryFailure>> {
    this.rebookRequests.push(request);
    return Promise.resolve(
      this.rebookAnswers.get(request.sellerOrderId) ?? ok('no-carrier' as const),
    );
  }
  carrierShipment(
    _c: CallContext,
    sellerOrderId: string,
  ): Promise<Result<CarrierShipment, CarrierDeliveryFailure>> {
    if (this.carrierDown) return Promise.resolve(err({ code: 'shipping.carrier-unavailable' }));
    const shipment = this.carrierShipments.get(sellerOrderId);
    return Promise.resolve(
      shipment === undefined ? err({ code: 'shipping.carrier-delivery-not-found' }) : ok(shipment),
    );
  }
  /** The tracking link of each seller order id; `trackingDown` makes the read fail. */
  trackingLinks = new Map<string, string>();
  trackingDown = false;
  /** The `orderId` of each `carrierTrackingLinks` call, in order. */
  trackingOrderIds: string[] = [];
  carrierTrackingLinks(
    _c: CallContext,
    orderId: string,
    sellerOrderIds: readonly string[],
  ): Promise<Result<ReadonlyMap<string, string>, ShippingFailure>> {
    this.trackingOrderIds.push(orderId);
    if (this.trackingDown) return Promise.resolve(err({ code: 'shipping.unavailable' }));
    return Promise.resolve(
      ok(
        new Map(
          sellerOrderIds.flatMap((id) => {
            const url = this.trackingLinks.get(id);
            return url === undefined ? [] : [[id, url] as const];
          }),
        ),
      ),
    );
  }
  /** The delay of each seller order id; `delaysDown` makes the read fail. */
  delays = new Map<string, DeliveryDelayView>();
  delaysDown = false;
  /** Each `deliveryDelays` call: who asked, about which order and parts. */
  delayReads: { population: string | null; orderId: string; ids: readonly string[] }[] = [];
  deliveryDelays(
    c: CallContext,
    orderId: string,
    ids: readonly string[],
  ): Promise<Result<ReadonlyMap<string, DeliveryDelayView>, ShippingFailure>> {
    const population = c.actor.kind === 'authenticated' ? c.actor.population : null;
    this.delayReads.push({ population, orderId, ids });
    if (this.delaysDown) return Promise.resolve(err({ code: 'shipping.unavailable' }));
    return Promise.resolve(ok(new Map([...this.delays].filter(([id]) => ids.includes(id)))));
  }
  /** The seller order ids `signalCarrierReady` was asked for, and its answer. */
  readySignals: string[] = [];
  readyAnswer: Result<'signalled' | 'not-needed', CarrierDeliveryFailure> = ok(
    'signalled' as const,
  );
  signalCarrierReady(_c: CallContext, sellerOrderId: string) {
    this.readySignals.push(sellerOrderId);
    return Promise.resolve(this.readyAnswer);
  }
  /** The seller order ids `cancelCarrierDelivery` was asked for, and its answer. */
  carrierCancels: string[] = [];
  cancelAnswer: Result<
    'cancelled' | 'not-cancellable' | 'none' | 'unknown',
    CarrierDeliveryFailure
  > = ok('none' as const);
  cancelCarrierDelivery(
    _c: CallContext,
    sellerOrderId: string,
  ): Promise<Result<'cancelled' | 'not-cancellable' | 'none' | 'unknown', CarrierDeliveryFailure>> {
    this.carrierCancels.push(sellerOrderId);
    return Promise.resolve(this.cancelAnswer);
  }
}

/** The commission rewards orders hold: what checkout asked for and what the sweep settled. */
export class FakeCommissionRewards implements Pick<
  CommissionPayoutsRewardsFacade,
  'holdCommissionRewards' | 'staleRewardHolds' | 'settleRewardHolds'
> {
  readonly held: CommissionRewardsRequest[] = [];
  /** `refused` and `down`: nothing is held; checkout goes on. */
  mode: 'ok' | 'refused' | 'down' = 'ok';
  stale: Id<'Order'>[] = [];
  staleRefused = false;
  readonly settled: { orderId: Id<'Order'>; outcome: 'cancelled' | 'confirmed' }[] = [];
  holdCommissionRewards(
    _c: CallContext,
    request: CommissionRewardsRequest,
  ): ReturnType<CommissionPayoutsRewardsFacade['holdCommissionRewards']> {
    if (this.mode === 'down') return Promise.reject(new Error('down'));
    if (this.mode === 'refused') return Promise.resolve(err({ code: 'access.denied' as const }));
    this.held.push(request);
    const heldMinor = request.sellerOrders
      .flatMap((one) => one.lines)
      .reduce((sum, line) => sum + line.quotedReward, 0n);
    return Promise.resolve(ok({ heldMinor }));
  }
  staleRewardHolds(
    _c: CallContext,
    query: { readonly limit: number; readonly after?: string },
  ): ReturnType<CommissionPayoutsRewardsFacade['staleRewardHolds']> {
    if (this.staleRefused) return Promise.resolve(err({ code: 'validation.failed' as const }));
    const { after, limit } = query;
    return Promise.resolve(
      ok(this.stale.filter((id) => after === undefined || id > after).slice(0, limit)),
    );
  }
  settleRewardHolds(
    _c: CallContext,
    request: { readonly orderId: Id<'Order'>; readonly outcome: 'cancelled' | 'confirmed' },
  ): ReturnType<CommissionPayoutsRewardsFacade['settleRewardHolds']> {
    this.settled.push(request);
    return Promise.resolve(
      ok(request.outcome === 'cancelled' ? ('released' as const) : ('nothing' as const)),
    );
  }
}

/**
 * The commission rates `ordering` freezes at checkout (a seller without an entry is on
 * `marketRateBps`) and the paid seller orders its worker sends to the ledger.
 */
export class FakeCommission implements CommissionPayoutsFacade {
  rates = new Map<string, number>();
  marketRateBps = 1500;
  /** When the general rate ends, because another is scheduled (ADR-0077). */
  validUntil: Temporal.Instant | null = null;
  down = false;
  recordFails: CommissionPayoutsFailure | null = null;
  recorded: PaidSellerOrder[] = [];
  /** The lower rate the exclusive seller's lines get (by seller), as commission-payouts decides. */
  exclusiveRates = new Map<string, number>();
  /** What a seller may use now of its commission rewards. */
  rewards = new Map<string, readonly UsableReward[]>();
  readonly exclusiveAsked: (ExclusiveBuyer | null)[] = [];
  /** The points of an Offer's category (ADR-0077), for a seller without a rate of its own. */
  categoryDifferences = new Map<string, number>();
  commissionRates(
    _c: CallContext,
    sellers: readonly SellerOffers[],
    exclusive: ExclusiveBuyer | null = null,
  ): Promise<Result<CommissionRateMap, CommissionPayoutsFailure>> {
    this.exclusiveAsked.push(exclusive);
    if (this.down) return Promise.resolve(err({ code: 'commission-payouts.rate-unavailable' }));
    return Promise.resolve(
      ok(
        new Map(
          sellers.map(({ sellerId, offerIds }) => {
            const own = this.rates.get(sellerId);
            const lowered =
              exclusive?.sellerId === sellerId ? this.exclusiveRates.get(sellerId) : undefined;
            const rateOf = (offerId: Id<'Offer'>): OfferCommissionRate => {
              const difference = own === undefined ? this.categoryDifferences.get(offerId) : null;
              const standard = own ?? this.marketRateBps + (difference ?? 0);
              return {
                rateBps: lowered ?? standard,
                standardRateBps: standard,
                categoryDifferenceBps: difference ?? null,
                reason: lowered === undefined ? 'standard' : 'exclusive',
              };
            };
            return [
              sellerId,
              {
                offers: new Map(offerIds.map((offerId) => [offerId, rateOf(offerId)])),
                source: own === undefined ? ('market' as const) : ('seller' as const),
                ...(own === undefined && this.validUntil !== null
                  ? { validUntil: this.validUntil }
                  : {}),
                ...(this.rewards.has(sellerId) ? { rewards: this.rewards.get(sellerId)! } : {}),
              },
            ] as const;
          }),
        ),
      ),
    );
  }
  /** Ordering never records a seller's cashback (promotions does). */
  recordSellerCashback(): Promise<never> {
    return Promise.reject(new Error('not used'));
  }
  /** Ordering never records a cashback return (promotions does). */
  recordSellerCashbackReturn(): Promise<never> {
    return Promise.reject(new Error('not used'));
  }
  /** Ordering never charges a seller for its points (loyalty does). */
  recordSellerPoints(): Promise<never> {
    return Promise.reject(new Error('not used'));
  }
  /** Ordering never asks for a payout anchor (promotions does). */
  sellerOrderPayoutAnchor(): Promise<never> {
    return Promise.reject(new Error('not used'));
  }
  /** Ordering never asks for a release (loyalty does). */
  sellerOrderRelease(): Promise<never> {
    return Promise.reject(new Error('not used'));
  }
  sellerOrdersLostToDisputes(): Promise<never> {
    return Promise.reject(new Error('not used'));
  }
  /** Ordering never asks for the seller's own commission preview. */
  ownCommissionOn(): Promise<never> {
    return Promise.reject(new Error('not used'));
  }
  ownCommissionsOn(): Promise<never> {
    return Promise.reject(new Error('not used'));
  }
  recordSellerOrderPaid(
    _c: CallContext,
    paid: PaidSellerOrder,
  ): Promise<Result<'recorded' | 'already-recorded', CommissionPayoutsFailure>> {
    if (this.recordFails !== null) return Promise.resolve(err(this.recordFails));
    if (this.recorded.some((r) => r.sellerOrderId === paid.sellerOrderId)) {
      return Promise.resolve(ok('already-recorded' as const));
    }
    this.recorded.push(paid);
    return Promise.resolve(ok('recorded' as const));
  }
  /** The refunds the worker sent to the ledger; `refundFails` makes the ledger refuse them. */
  refundsRecorded: RefundedSellerOrder[] = [];
  refundFails: CommissionPayoutsFailure | null = null;
  /** When set, only this refund is refused by `refundFails` (the others are recorded). */
  refundFailOnly: string | null = null;
  /** The deliveries sent to the anchor; `deliveredFails` makes commission-payouts refuse them. */
  delivered: SellerOrderDelivered[] = [];
  deliveredFails: CommissionPayoutsFailure | null = null;
  recordSellerOrderDelivered(
    _c: CallContext,
    delivered: SellerOrderDelivered,
  ): Promise<Result<'anchored' | 'already-anchored', CommissionPayoutsFailure>> {
    if (this.deliveredFails !== null) return Promise.resolve(err(this.deliveredFails));
    if (this.delivered.some((d) => d.sellerOrderId === delivered.sellerOrderId)) {
      return Promise.resolve(ok('already-anchored' as const));
    }
    this.delivered.push(delivered);
    return Promise.resolve(ok('anchored' as const));
  }
  sellerLostDisputes(
    _c: CallContext,
    _sellerId: Id<'Seller'>,
    windows: readonly { readonly from: Temporal.Instant; readonly to: Temporal.Instant }[],
  ) {
    return Promise.resolve(ok(windows.map(() => ({ lost: 0 }))));
  }
  recordRefund(
    _c: CallContext,
    refund: RefundedSellerOrder,
  ): Promise<
    Result<'recorded' | 'already-recorded' | 'nothing-to-post', CommissionPayoutsFailure>
  > {
    if (this.refundFails !== null && (this.refundFailOnly ?? refund.refundId) === refund.refundId) {
      return Promise.resolve(err(this.refundFails));
    }
    if (this.refundsRecorded.some((r) => r.refundId === refund.refundId)) {
      return Promise.resolve(ok('already-recorded' as const));
    }
    this.refundsRecorded.push(refund);
    return Promise.resolve(
      ok(refund.lossBearer === 'platform' ? ('nothing-to-post' as const) : ('recorded' as const)),
    );
  }
}

export class FakeGateway implements CheckoutGateway {
  captured: [string, string][] = [];
  voided: [string, string][] = [];
  captureFails: GatewayFailure | null = null;
  voidFails: GatewayFailure | null = null;
  capture(paymentIntentId: string, key: string) {
    if (this.captureFails !== null) return Promise.resolve(err(this.captureFails));
    this.captured.push([paymentIntentId, key]);
    return Promise.resolve(ok(true as const));
  }
  /** Where each PaymentIntent stands when read (`unpaid` unless a test says otherwise). */
  intentStates = new Map<string, PaymentIntentState>();
  intentReadFails: GatewayFailure | null = null;
  intentReads: string[] = [];
  paymentIntentState(paymentIntentId: string) {
    this.intentReads.push(paymentIntentId);
    if (this.intentReadFails !== null) return Promise.resolve(err(this.intentReadFails));
    return Promise.resolve(ok(this.intentStates.get(paymentIntentId) ?? ('unpaid' as const)));
  }
  voidAuthorisation(paymentIntentId: string, key: string) {
    if (this.voidFails !== null) return Promise.resolve(err(this.voidFails));
    this.voided.push([paymentIntentId, key]);
    return Promise.resolve(ok(true as const));
  }
  refunds: Parameters<CheckoutGateway['refund']>[0][] = [];
  refundFails: GatewayFailure | null = null;
  /** Where a refund Stripe makes stands (`succeeded` unless a test says otherwise). */
  refundAnswers: RefundAnswer['status'] = 'succeeded';
  /** The refund ids read back, and where each now stands. */
  statusReads: string[] = [];
  readAnswers: RefundAnswer['status'] = 'succeeded';
  refund(request: Parameters<CheckoutGateway['refund']>[0]) {
    this.refunds.push(request);
    if (this.refundFails !== null) return Promise.resolve(err(this.refundFails));
    // Stripe answers a repeated key with the same refund.
    return Promise.resolve(
      ok({
        refundId: `re_test_${request.idempotencyKey.replace(/[^A-Za-z0-9]/g, '')}`,
        status: this.refundAnswers,
      }),
    );
  }
  refundStatus(stripeRefundId: string) {
    this.statusReads.push(stripeRefundId);
    if (this.refundFails !== null) return Promise.resolve(err(this.refundFails));
    return Promise.resolve(ok({ refundId: stripeRefundId, status: this.readAnswers }));
  }
  /** The ConfirmationToken facts a read answers (a Visa card unless a test says otherwise). */
  tokenFacts: ConfirmationTokenFacts = { methodType: 'card', cardBrand: 'visa' };
  tokenReadFails: GatewayFailure | null = null;
  tokenReads: string[] = [];
  readConfirmationToken(confirmationToken: string) {
    this.tokenReads.push(confirmationToken);
    if (this.tokenReadFails !== null) return Promise.resolve(err(this.tokenReadFails));
    return Promise.resolve(ok(this.tokenFacts));
  }
  /** The card payments asked for, and how the next one ends. */
  cardPayments: PayByCardRequest[] = [];
  cardFails: CardPaymentFailure | null = null;
  cardStatus: 'authorised' | 'requires-action' = 'authorised';
  /** Runs while a card payment is on its way to Stripe (a webhook landing in that moment). */
  duringCardPayment: (() => Promise<void>) | null = null;
  /** The PaymentIntent ids a card payment answers: the prefix, then 1, 2, ... */
  intentPrefix = 'pi_card_';
  async payByCard(request: PayByCardRequest) {
    this.cardPayments.push(request);
    if (this.duringCardPayment !== null) await this.duringCardPayment();
    if (this.cardFails !== null) return err(this.cardFails);
    const paymentIntentId = `${this.intentPrefix}${this.cardPayments.length}`;
    return Promise.resolve(
      ok(
        this.cardStatus === 'authorised'
          ? { status: 'authorised' as const, paymentIntentId }
          : {
              status: 'requires-action' as const,
              paymentIntentId,
              clientSecret: `${paymentIntentId}_secret_test`,
            },
      ),
    );
  }
}

export class FakeInventory implements InventoryOrderingPort {
  calls: string[] = [];
  reserveFails: ReserveFailure | null = null;
  reserveFailuresLeft = 0;
  commitFails: CommitFailure | null = null;
  commitFailuresLeft = 0;
  releaseCommitted = false;
  reserved: Parameters<InventoryOrderingPort['reserve']>[1][] = [];
  committed: unknown[] = [];
  reserve(_c: CallContext, request: Parameters<InventoryOrderingPort['reserve']>[1]) {
    this.calls.push('reserve');
    if (this.reserveFails !== null) {
      if (this.reserveFails.code !== 'conflict.retry' || this.reserveFailuresLeft-- > 0) {
        return Promise.resolve(err(this.reserveFails));
      }
    }
    this.reserved.push(request);
    return Promise.resolve(
      ok({
        reservationId: id<'Reservation'>(0x700 + this.reserved.length),
        expiresAt: T0.add({ minutes: 15 }),
        lines: request.lines.map((line, index) => ({
          offerId: line.offerId,
          variantId: line.variantId,
          reservationLineId: id<'ReservationLine'>(0x800 + index),
        })),
      }),
    );
  }
  releaseReservation(_c: CallContext, request: { reservationId: string; cause: string }) {
    this.calls.push(`release:${request.cause}`);
    if (this.releaseCommitted) {
      return Promise.resolve(err({ code: 'inventory.reservation.committed' } as const));
    }
    return Promise.resolve(ok({ reservationId: request.reservationId as Id<'Reservation'> }));
  }
  releaseOwnReservation(_c: CallContext, request: { reservationId: string }) {
    this.calls.push('release-own');
    return Promise.resolve(ok({ reservationId: request.reservationId as Id<'Reservation'> }));
  }
  commitReservation(
    _c: CallContext,
    request: Parameters<InventoryOrderingPort['commitReservation']>[1],
  ) {
    this.calls.push('commit');
    if (this.commitFails !== null) {
      if (this.commitFails.code !== 'conflict.retry' || this.commitFailuresLeft-- > 0) {
        return Promise.resolve(err(this.commitFails));
      }
    }
    this.committed.push(request);
    return Promise.resolve(ok({ reservationId: request.reservationId as Id<'Reservation'> }));
  }
  cancelLineFails: LineCommandFailure | null = null;
  cancelCommittedLine(_c: CallContext, request: { orderLineId: string }) {
    this.calls.push(`cancel-line:${request.orderLineId}`);
    if (this.cancelLineFails !== null) return Promise.resolve(err(this.cancelLineFails));
    return Promise.resolve(ok({ orderLineId: request.orderLineId }));
  }
  shipped: string[] = [];
  shipmentFails: LineCommandFailure | null = null;
  recordShipment(_c: CallContext, request: { orderLineId: string }) {
    if (this.shipmentFails !== null) return Promise.resolve(err(this.shipmentFails));
    this.shipped.push(request.orderLineId);
    return Promise.resolve(ok({ orderLineId: request.orderLineId }));
  }
}

/** When {@link FakeCart} counts a cleared unit as added again: after every order of a test. */
const READDED_AT = Temporal.Instant.from('2100-01-01T00:00:00Z');

export class FakeCart implements CartCheckoutFacade {
  lines: readonly CheckoutLine[] = [];
  down = false;
  cleared: unknown[] = [];
  notReady: Extract<CartCheckoutFailure, { code: 'cart.not-ready' }> | null = null;
  checkoutLines(): Promise<Result<readonly CheckoutLine[], CartCheckoutFailure>> {
    if (this.notReady !== null) return Promise.resolve(err(this.notReady));
    return Promise.resolve(this.down ? err({ code: 'cart.check-unavailable' }) : ok(this.lines));
  }
  /**
   * A clear leaves the lines in place, as if the buyer added the same units again right after it
   * (so a test can check out the same cart again): they count as added after every order of a
   * test (FE-20261128-checkout-idempotency-key). `keepOrdered` models a clear that did not happen:
   * the lines keep their `addedAt`, so a checkout of them repeats the paid order.
   */
  keepOrdered = false;
  /** How many clears meet a cart write of the same moment (`conflict.stale`) first. */
  staleClears = 0;
  clearOrdered(
    _c: CallContext,
    request: { readonly units: readonly { offerId: string; variantId: string }[] },
  ) {
    this.cleared.push(request);
    if (this.staleClears > 0) {
      this.staleClears -= 1;
      return Promise.resolve(err({ code: 'conflict.stale' } as const));
    }
    if (!this.keepOrdered) {
      const ordered = new Set(request.units.map((u) => `${u.offerId}:${u.variantId}`));
      this.lines = this.lines.map((line) =>
        ordered.has(`${line.offerId}:${line.variantId}`) ? { ...line, addedAt: READDED_AT } : line,
      );
    }
    return Promise.resolve(ok({ removed: 1 }));
  }
}

/** Names by key; `fail` makes a lookup throw, as an adapter does on a refusal. */
export class FakeLabels implements OrderLabels {
  readonly units = new Map<string, OrderUnitLabel>();
  readonly stores = new Map<Id<'Seller'>, string>();
  readonly customers = new Map<Id<'Account'>, OrderCustomer>();
  readonly shortNames = new Map<Id<'Account'>, string>();
  readonly staff = new Map<Id<'Account'>, string>();
  /** `sellerId:accountId` → the code and first name that shop knows the customer by. */
  readonly sellerCustomers = new Map<string, SellerOrderCustomerView>();
  readonly fail = new Set<
    'units' | 'stores' | 'customers' | 'short-names' | 'staff' | 'seller-customers'
  >();
  readonly calls: { readonly lookup: string; readonly count: number }[] = [];
  /** What both searches answer for `capped`. */
  searchCapped = false;
  /** Makes the customer-name search answer as an admin without the customer key. */
  customerSearchDenied = false;

  unitLabelsOf(
    _context: CallContext,
    keys: readonly OrderUnitKey[],
  ): Promise<ReadonlyMap<string, OrderUnitLabel>> {
    this.calls.push({ lookup: 'units', count: keys.length });
    if (this.fail.has('units')) return Promise.reject(new Error('units'));
    return Promise.resolve(this.units);
  }

  storeNamesOf(
    _context: CallContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<Id<'Seller'>, string>> {
    this.calls.push({ lookup: 'stores', count: sellerIds.length });
    if (this.fail.has('stores')) return Promise.reject(new Error('stores'));
    return Promise.resolve(this.stores);
  }

  customersOf(
    _context: CallContext,
    accountIds: readonly Id<'Account'>[],
  ): Promise<ReadonlyMap<Id<'Account'>, OrderCustomer>> {
    this.calls.push({ lookup: 'customers', count: accountIds.length });
    if (this.fail.has('customers')) return Promise.reject(new Error('customers'));
    return Promise.resolve(this.customers);
  }

  maySeeCustomer() {
    this.calls.push({ lookup: 'customers', count: 1 });
    if (this.fail.has('customers')) return Promise.reject(new Error('customers'));
    return Promise.resolve(!this.customerSearchDenied);
  }

  customerAccountsMatching(
    _context: CallContext,
    term: string,
  ): Promise<{
    readonly accountIds: readonly Id<'Account'>[];
    readonly capped: boolean;
    readonly searched: boolean;
  }> {
    this.calls.push({ lookup: 'search-customers', count: 1 });
    if (this.fail.has('customers')) return Promise.reject(new Error('customers'));
    const needle = term.toLowerCase();
    const accountIds = [...this.customers]
      .filter(([, c]) => (c.displayName ?? '').toLowerCase().includes(needle))
      .map(([id]) => id);
    if (this.customerSearchDenied) {
      return Promise.resolve({ accountIds: [], capped: false, searched: false });
    }
    return Promise.resolve({ accountIds, capped: this.searchCapped, searched: true });
  }

  sellersMatching(
    _context: CallContext,
    term: string,
  ): Promise<{ readonly sellerIds: readonly Id<'Seller'>[]; readonly capped: boolean }> {
    this.calls.push({ lookup: 'search-stores', count: 1 });
    if (this.fail.has('stores')) return Promise.reject(new Error('stores'));
    const needle = term.toLowerCase();
    const sellerIds = [...this.stores]
      .filter(([, name]) => name.toLowerCase().includes(needle))
      .map(([id]) => id);
    return Promise.resolve({ sellerIds, capped: this.searchCapped });
  }

  customerShortNamesOf(
    _context: CallContext,
    accountIds: readonly Id<'Account'>[],
  ): Promise<ReadonlyMap<Id<'Account'>, string>> {
    this.calls.push({ lookup: 'short-names', count: accountIds.length });
    if (this.fail.has('short-names')) return Promise.reject(new Error('short-names'));
    return Promise.resolve(this.shortNames);
  }

  sellerCustomersOf(
    context: CallContext,
    accountIds: readonly Id<'Account'>[],
  ): Promise<ReadonlyMap<Id<'Account'>, SellerOrderCustomerView>> {
    this.calls.push({ lookup: 'seller-customers', count: accountIds.length });
    if (this.fail.has('seller-customers')) return Promise.reject(new Error('seller-customers'));
    const { actor } = context;
    const sellerId =
      actor.kind === 'authenticated' && typeof actor.sellerId === 'string' ? actor.sellerId : '';
    const found = new Map<Id<'Account'>, SellerOrderCustomerView>();
    for (const accountId of accountIds) {
      const customer = this.sellerCustomers.get(`${sellerId}:${accountId}`);
      if (customer !== undefined) found.set(accountId, customer);
    }
    return Promise.resolve(found);
  }

  staffNamesOf(
    _context: CallContext,
    accountIds: readonly Id<'Account'>[],
  ): Promise<ReadonlyMap<Id<'Account'>, string>> {
    this.calls.push({ lookup: 'staff', count: accountIds.length });
    if (this.fail.has('staff')) return Promise.reject(new Error('staff'));
    return Promise.resolve(this.staff);
  }

  /** Sets the label of one (Offer, Variant). */
  label(
    key: OrderUnitKey,
    productName: string,
    variantLabel: string | null,
    categoryId: Id<'Category'> | null = null,
    primaryImageId: Id<'ProductImage'> | null = null,
  ): void {
    this.units.set(orderUnitKey(key), {
      productName,
      variantLabel,
      categoryId,
      productId: PRODUCT_OF_LABELS,
      primaryImageId,
    });
  }
}

/**
 * The tax category of each Offer bought, as checkout reads it from catalog: `byOffer` first, then
 * `fallback` (a category code of the Market under test), a switch to fail, and the asked ids.
 */
/** The Market's rule on the tax of discounts the platform pays; `fail` is a rule that cannot be read. */
export class FakePlatformDiscountTax implements PlatformDiscountTaxRule {
  rule: PlatformDiscountTax = 'does-not-reduce';
  fail = false;
  calls = 0;
  inForce(): Promise<PlatformDiscountTax> {
    this.calls += 1;
    return this.fail ? Promise.reject(new Error('no rule')) : Promise.resolve(this.rule);
  }
}

export class FakeTaxCategories implements OrderTaxCategories {
  readonly byOffer = new Map<Id<'Offer'>, string>();
  /** Offers the catalog does not know (no published revision): absent from the answer. */
  readonly unknown = new Set<Id<'Offer'>>();
  fail = false;
  calls: (readonly Id<'Offer'>[])[] = [];

  constructor(private readonly fallback: string) {}

  categoriesOf(
    _context: CallContext,
    offerIds: readonly Id<'Offer'>[],
  ): Promise<ReadonlyMap<Id<'Offer'>, string>> {
    this.calls.push(offerIds);
    if (this.fail) return Promise.reject(new Error('taxCategories'));
    return Promise.resolve(
      new Map(
        offerIds
          .filter((id) => !this.unknown.has(id))
          .map((id) => [id, this.byOffer.get(id) ?? this.fallback] as const),
      ),
    );
  }
}

/**
 * The tax facade as checkout uses it: one flat rate for every line unless its category has its own
 * (half-up, inclusive or exclusive as the line says), the strategy id it answers, and switches to
 * fail or to change the facts between calls. As in the tax module, a seller who is not registered
 * charges 0, a seller without an entry has no period (taxed, unknown), and a platform's delivery
 * keeps the rate whatever the seller is.
 */
export class FakeTax implements TaxFacade {
  rateBps = 1000;
  /** A rate of its own for a category (a GST-free category at 0); others take `rateBps`. */
  readonly categoryRatesBps = new Map<string, number>();
  /** When set, the rate in force changes to this after the first call (a strategy activated). */
  rateAfterFirstCall: number | null = null;
  /** When set, calls after this many fail with `failure` (or tax.unavailable). */
  failAfterCalls: number | null = null;
  strategyId: TaxAnswer['strategyId'] = null;
  /** Each seller's registration; a seller not set here has no period. */
  readonly registered = new Map<string, SellerRegistration>();
  /** Mondapac's own registration; without a period it is unknown. */
  own: TaxAnswer['own'] = { registered: null, periodId: null };
  /** The tax on the commission now; null: none. */
  commission: TaxAnswer['commission'] = null;
  /** The rate of a delivery when it has its own; `rateBps` otherwise. */
  deliveryRateBps: number | null = null;
  /** Run after the first call answered: a fact that changed between the two calls of checkout. */
  afterFirstCall: (() => void) | null = null;
  failure: TaxFailure | null = null;
  /** Answer one line fewer than asked, as a broken tax module would. */
  dropLast = false;
  calls: (readonly TaxLineInput[])[] = [];
  /** Checkout does not ask for bare rates; a call is a bug in the test. */
  categoryRates(): ReturnType<TaxFacade['categoryRates']> {
    return Promise.reject(new Error('categoryRates is not used by checkout'));
  }
  /** The tax module's own arithmetic. */
  reverseRefundTax(
    _c: CallContext,
    input: Parameters<TaxFacade['reverseRefundTax']>[1],
  ): ReturnType<TaxFacade['reverseRefundTax']> {
    if (this.failure !== null) return Promise.resolve(err(this.failure));
    return Promise.resolve(reverseRefundTax(input));
  }
  calculateTax(
    _c: CallContext,
    lines: readonly TaxLineInput[],
  ): Promise<Result<TaxAnswer, TaxFailure>> {
    this.calls.push(lines);
    if (this.failure !== null && this.failAfterCalls === null) {
      return Promise.resolve(err(this.failure));
    }
    if (this.failAfterCalls !== null && this.calls.length > this.failAfterCalls) {
      return Promise.resolve(err(this.failure ?? { code: 'tax.unavailable' }));
    }
    const flat = this.rateBps;
    if (this.rateAfterFirstCall !== null && this.calls.length === 1) {
      this.rateBps = this.rateAfterFirstCall;
    }
    const halfUp = (n: bigint, d: bigint) => (n * 2n + d) / (d * 2n);
    const registrations = new Map(
      lines.flatMap(({ supplier }): [Id<'Seller'>, SellerRegistration][] =>
        supplier.kind === 'seller'
          ? [
              [
                supplier.sellerId,
                this.registered.get(supplier.sellerId) ?? { registered: null, periodId: null },
              ],
            ]
          : [],
      ),
    );
    const answer = Promise.resolve(
      ok({
        strategyId: this.strategyId,
        registrations,
        own: this.own,
        commission: this.commission,
        lines: (this.dropLast ? lines.slice(0, -1) : lines).map((line) => {
          const { supplier } = line;
          const unregistered =
            supplier.kind === 'seller' &&
            registrations.get(supplier.sellerId)!.registered === false;
          const own =
            line.categoryCode === null
              ? (this.deliveryRateBps ?? undefined)
              : this.categoryRatesBps.get(line.categoryCode);
          const rateBps = unregistered ? 0 : (own ?? flat);
          const rate = BigInt(rateBps);
          const tax = line.taxInclusive
            ? halfUp(line.amount * rate, 10_000n + rate)
            : halfUp(line.amount * rate, 10_000n);
          return line.taxInclusive
            ? { rateBps, tax, net: line.amount - tax, gross: line.amount }
            : { rateBps, tax, net: line.amount, gross: line.amount + tax };
        }),
      }),
    );
    if (this.calls.length === 1) this.afterFirstCall?.();
    return answer;
  }
}

/** A delivery address of the test customer's address book (personal-looking test data only). */
export const TEST_DELIVERY_ADDRESS: DeliveryAddress = {
  recipientFirstName: 'Aisha',
  recipientLastName: 'Rahman',
  phone: '0412345678',
  line1: '12 Example Street',
  line2: null,
  suburb: 'Sunnybank',
  region: 'QLD',
  postcode: '4109',
  deliveryNotes: 'Leave at the door',
  countryCode: 'AU',
};

/** The address books: each address belongs to one account; the caller must own it. */
export class FakeCustomers implements CustomersCheckoutFacade {
  readonly addresses = new Map<string, { accountId: string; address: DeliveryAddress }>();
  failure: DeliveryAddressFailure | null = null;
  readonly calls: unknown[] = [];
  /** The exclusive seller of each account (customers phase 4b); none when absent. */
  readonly exclusive = new Map<string, ExclusiveSellerAnswer>();
  exclusiveFailure: ExclusiveSellerFailure | null = null;
  exclusiveThrows = false;
  exclusiveReads = 0;

  ownExclusiveSeller(
    context: CallContext,
  ): Promise<Result<ExclusiveSellerAnswer | null, ExclusiveSellerFailure>> {
    this.exclusiveReads += 1;
    if (this.exclusiveThrows) return Promise.reject(new Error('customers unreachable'));
    if (this.exclusiveFailure !== null) return Promise.resolve(err(this.exclusiveFailure));
    const actor = context.actor;
    if (actor.kind !== 'authenticated' || actor.population !== 'customer') {
      return Promise.resolve(err({ code: 'access.denied' }));
    }
    return Promise.resolve(ok(this.exclusive.get(actor.accountId) ?? null));
  }

  deliveryAddress(
    context: CallContext,
    addressId: unknown,
  ): Promise<Result<DeliveryAddress, DeliveryAddressFailure>> {
    this.calls.push(addressId);
    if (this.failure !== null) return Promise.resolve(err(this.failure));
    const actor = context.actor;
    if (actor.kind !== 'authenticated' || actor.population !== 'customer') {
      return Promise.resolve(err({ code: 'access.denied' }));
    }
    if (typeof addressId !== 'string' || parseId(addressId).ok !== true) {
      return Promise.resolve(err({ code: 'validation.failed' }));
    }
    const found = this.addresses.get(addressId);
    return Promise.resolve(
      found === undefined || found.accountId !== actor.accountId
        ? err({ code: 'customers.address-not-found' })
        : ok(found.address),
    );
  }
}

/** Seals as readable JSON bound to the account; an erased account's key is destroyed. */
export class FakeShipToCipher implements ShipToCipher {
  readonly destroyed = new Set<string>();
  /** How many times an address was opened. */
  opened = 0;

  seal(_m: MarketContext, accountId: Id<'Account'>, shipTo: ShipTo) {
    return Promise.resolve(
      this.destroyed.has(accountId)
        ? err<ShipToKeyDestroyed>({ code: 'subject-key.destroyed' })
        : ok(`sealed:${accountId}:${JSON.stringify(shipTo)}`),
    );
  }

  open(_m: MarketContext, accountId: Id<'Account'>, sealed: string) {
    this.opened += 1;
    const prefix = `sealed:${accountId}:`;
    if (this.destroyed.has(accountId)) {
      return Promise.resolve(err<ShipToKeyDestroyed>({ code: 'subject-key.destroyed' }));
    }
    if (!sealed.startsWith(prefix)) throw new Error('sealed under another account');
    return Promise.resolve(ok(JSON.parse(sealed.slice(prefix.length)) as ShipTo));
  }
}

/**
 * Seals a note as `sealed:<account>:<base64 text>`, so a test can tell the stored value from the
 * text; an account in `destroyed` has lost its key.
 */
export class FakeAdminNoteCipher implements AdminNoteCipher {
  readonly destroyed = new Set<string>();

  /** `v1.` and the account and text in base64url: the sealed shape the database CHECK takes (O7). */
  seal(_m: MarketContext, accountId: Id<'Account'>, body: string) {
    return Promise.resolve(
      this.destroyed.has(accountId)
        ? err<NoteKeyDestroyed>({ code: 'subject-key.destroyed' })
        : ok(`v1.${Buffer.from(`${accountId}:${body}`, 'utf8').toString('base64url')}`),
    );
  }

  open(_m: MarketContext, accountId: Id<'Account'>, sealed: string) {
    if (this.destroyed.has(accountId)) {
      return Promise.resolve(err<NoteKeyDestroyed>({ code: 'subject-key.destroyed' }));
    }
    const plain = Buffer.from(sealed.replace(/^v1\./, ''), 'base64url').toString('utf8');
    const prefix = `${accountId}:`;
    if (!sealed.startsWith('v1.') || !plain.startsWith(prefix)) {
      throw new Error('sealed under another account');
    }
    return Promise.resolve(ok(plain.slice(prefix.length)));
  }
}

/** The admin notes of the memory store, keyed by order, with each order's customer. */
export class MemoryAdminNotes implements AdminOrderNoteRepository {
  readonly orders = new Map<string, Id<'Account'>>();
  readonly rows: StoredAdminNote[] = [];
  orderAccount(_m: MarketContext, orderId: Id<'Order'>) {
    return Promise.resolve(this.orders.get(orderId) ?? null);
  }
  insert(_m: MarketContext, note: StoredAdminNote) {
    this.rows.push(note);
    return Promise.resolve();
  }
  list(_m: MarketContext, orderId: Id<'Order'>, limit: number) {
    return Promise.resolve(
      this.rows
        .filter((row) => row.orderId === orderId)
        .reverse()
        .slice(0, limit),
    );
  }
}

/**
 * The sellers' notes of the memory store: each seller order known here has its order, seller and
 * customer; a note is listed only for the seller that owns the seller order.
 */
export class MemorySellerNotes implements SellerOrderNoteRepository {
  readonly sellerOrders = new Map<
    string,
    { orderId: Id<'Order'>; sellerId: Id<'Seller'>; accountId: Id<'Account'> }
  >();
  readonly rows: StoredSellerNote[] = [];
  sellerOrderOf(_m: MarketContext, sellerId: Id<'Seller'>, sellerOrderId: Id<'SellerOrder'>) {
    const found = this.sellerOrders.get(sellerOrderId);
    return Promise.resolve(
      found === undefined || found.sellerId !== sellerId
        ? null
        : { orderId: found.orderId, accountId: found.accountId },
    );
  }
  insert(_m: MarketContext, note: StoredSellerNote) {
    this.rows.push(note);
    return Promise.resolve();
  }
  list(_m: MarketContext, sellerId: Id<'Seller'>, sellerOrderId: Id<'SellerOrder'>, limit: number) {
    return Promise.resolve(
      this.rows
        .filter((row) => row.sellerOrderId === sellerOrderId && row.sellerId === sellerId)
        .reverse()
        .slice(0, limit),
    );
  }
}

/** The pickup codes of the memory store; failures count like the real, conditional increment. */
export class MemoryPickupCodes implements PickupCodeRepository {
  readonly rows = new Map<string, PickupCodeRecord>();
  find(_m: MarketContext, sellerOrderId: Id<'SellerOrder'>) {
    return Promise.resolve(this.rows.get(sellerOrderId) ?? null);
  }
  findMany(_m: MarketContext, sellerOrderIds: readonly Id<'SellerOrder'>[]) {
    const found = new Map<Id<'SellerOrder'>, PickupCodeRecord>();
    for (const id of sellerOrderIds) {
      const row = this.rows.get(id);
      if (row !== undefined) found.set(id, row);
    }
    return Promise.resolve(found);
  }
  insert(_m: MarketContext, record: PickupCodeRecord) {
    if (this.rows.has(record.sellerOrderId)) return Promise.resolve(false);
    this.rows.set(record.sellerOrderId, record);
    return Promise.resolve(true);
  }
  replace(_m: MarketContext, record: PickupCodeRecord) {
    if (!this.rows.has(record.sellerOrderId)) return Promise.resolve(false);
    this.rows.set(record.sellerOrderId, record);
    return Promise.resolve(true);
  }
  registerFailure(_m: MarketContext, sellerOrderId: Id<'SellerOrder'>, now: Temporal.Instant) {
    const row = this.rows.get(sellerOrderId);
    if (row === undefined) return Promise.resolve(null);
    const failedAttempts = Math.min(row.failedAttempts + 1, PICKUP_MAX_FAILED_ATTEMPTS);
    const next = {
      ...row,
      failedAttempts,
      lockedAt: row.lockedAt ?? (failedAttempts >= PICKUP_MAX_FAILED_ATTEMPTS ? now : null),
    };
    this.rows.set(sellerOrderId, next);
    return Promise.resolve(pickupStatusOf(next));
  }
}

/**
 * A readable stand-in for the pickup vault: the codes it issues come from a queue (`next`), the
 * hash is `hash:<account>:<seller order>:<code>` and the sealed copy `sealed:<seller order>:<code>`.
 * An erased account's key is destroyed.
 */
export class FakePickupVault implements PickupCodeVault {
  readonly destroyed = new Set<string>();
  /** The codes to issue, first to last; then 4242. */
  next: string[] = [];
  readonly issued: string[] = [];
  issue(_m: MarketContext, accountId: Id<'Account'>, sellerOrderId: Id<'SellerOrder'>) {
    if (this.destroyed.has(accountId)) {
      return Promise.resolve(err<PickupKeyDestroyed>({ code: 'subject-key.destroyed' }));
    }
    const code = this.next.shift() ?? '4242';
    this.issued.push(code);
    const issued: IssuedPickupCode = {
      code,
      hash: `hash:${accountId}:${sellerOrderId}:${code}`,
      sealed: `sealed:${sellerOrderId}:${code}`,
    };
    return Promise.resolve(ok(issued));
  }
  digest(
    _m: MarketContext,
    accountId: Id<'Account'>,
    sellerOrderId: Id<'SellerOrder'>,
    code: string,
  ) {
    return Promise.resolve(
      this.destroyed.has(accountId)
        ? err<PickupKeyDestroyed>({ code: 'subject-key.destroyed' })
        : ok(`hash:${accountId}:${sellerOrderId}:${code}`),
    );
  }
  reveal(
    _m: MarketContext,
    accountId: Id<'Account'>,
    sellerOrderId: Id<'SellerOrder'>,
    sealed: string,
  ) {
    if (this.destroyed.has(accountId)) {
      return Promise.resolve(err<PickupKeyDestroyed>({ code: 'subject-key.destroyed' }));
    }
    const prefix = `sealed:${sellerOrderId}:`;
    if (!sealed.startsWith(prefix)) throw new Error('sealed for another seller order');
    return Promise.resolve(ok(sealed.slice(prefix.length)));
  }
}

/** A {@link DeliveryMethodPolicy} for the unit tests of ordering: every method is allowed. */
export class AllowAllDeliveryMethods implements DeliveryMethodPolicy {
  allows(): Promise<boolean> {
    return Promise.resolve(true);
  }
  readyPrepMinutes(): Promise<number | null> {
    return Promise.resolve(60);
  }
}

/** Keeps what checkout told marketing of each placed order. */
export class FakeOrderSources implements OrderSources {
  readonly told: Parameters<OrderSources['record']>[1][] = [];
  record(_context: CallContext, order: Parameters<OrderSources['record']>[1]) {
    this.told.push(order);
    return Promise.resolve();
  }
}

/** Counts card payment attempts per subject, like the shared counters; `breaks` makes it fail. */
export class FakeAttemptLimits implements PaymentAttemptLimits {
  readonly counts = new Map<string, number>();
  breaks = false;
  count(subject: string) {
    if (this.breaks) return Promise.reject(new Error('counter down'));
    const count = (this.counts.get(subject) ?? 0) + 1;
    this.counts.set(subject, count);
    return Promise.resolve({ count, retryAfterSeconds: 120 });
  }
  giveBack(subject: string) {
    if (this.breaks) return Promise.reject(new Error('counter down'));
    this.counts.set(subject, Math.max(0, (this.counts.get(subject) ?? 0) - 1));
    return Promise.resolve();
  }
}

/**
 * The carrier progress of a page of seller orders (the admin Shipments list): answers from
 * `progress` (including any id not asked, which the flow must ignore), or as an admin without
 * shipping's key (`denied`), or throws (`fail`). Records each call and the moment it was made.
 */
export class FakeCarrierProgress implements CarrierProgressReader {
  readonly progress = new Map<Id<'SellerOrder'>, ShipmentCarrierProgress>();
  denied = false;
  fail = false;
  readonly calls: (readonly Id<'SellerOrder'>[])[] = [];
  /** Called before each answer, to note what else had happened by then. */
  onCall: () => void = () => undefined;
  progressOf(
    _context: CallContext,
    sellerOrderIds: readonly Id<'SellerOrder'>[],
  ): Promise<CarrierProgressAnswer> {
    this.calls.push(sellerOrderIds);
    this.onCall();
    if (this.fail) return Promise.reject(new Error('carrier-progress'));
    if (this.denied) return Promise.resolve({ available: false, progress: new Map() });
    return Promise.resolve({ available: true, progress: this.progress });
  }
}

/** A random order reference for a fixture (as checkout draws one): unique across a test run. */
export function testReference(): OrderReferenceCode {
  return newOrderReference((max) => randomInt(max));
}

/** Each seller's pickup address; none set is one that cannot be read. Records every ask. */
export class FakePickupAddresses implements PickupAddresses {
  readonly lines = new Map<string, readonly string[]>();
  readonly asked: ({ context: CallContext } & Parameters<PickupAddresses['linesOf']>[1])[] = [];
  linesOf(
    context: CallContext,
    request: Parameters<PickupAddresses['linesOf']>[1],
  ): Promise<readonly string[] | null> {
    this.asked.push({ context, ...request });
    return Promise.resolve(this.lines.get(request.sellerId) ?? null);
  }
}

/** Each seller's zone (the Market's by default); `down` makes every read throw. */
export class FakeSellerZones implements SellerZones {
  readonly zones = new Map<string, string>();
  down = false;
  constructor(private readonly fallback = 'Australia/Brisbane') {}
  zoneOf(_context: CallContext, sellerId: Id<'Seller'>): Promise<string> {
    if (this.down) return Promise.reject(new Error('sellers unavailable'));
    return Promise.resolve(this.zones.get(sellerId) ?? this.fallback);
  }
}

/** Each store's schedule, answered by the functions of the sellers contract, as in production. */
export class FakeStoreSchedules implements StoreSchedules {
  /** A seller without an entry follows `fallback`; `unreadable` fails that seller's read. */
  readonly schedules = new Map<string, StoreSchedule | 'no-approved-seller' | 'unreadable'>();
  readonly calls: (readonly Id<'Seller'>[])[] = [];
  down = false;
  constructor(private readonly fallback: StoreSchedule | null = null) {}
  hoursOf(context: CallContext, sellerIds: readonly Id<'Seller'>[]) {
    return this.facade(sellerIds).hoursOf(context, sellerIds);
  }
  unreadableOf(context: CallContext, sellerIds: readonly Id<'Seller'>[]) {
    return this.facade(sellerIds).unreadableOf(context, sellerIds);
  }
  private facade(sellerIds: readonly Id<'Seller'>[]) {
    this.calls.push(sellerIds);
    return new FacadeStoreSchedules({
      storeSchedulesOf: () =>
        Promise.resolve(
          this.down
            ? err({ code: 'sellers.unavailable' as const })
            : ok(
                new Map(
                  sellerIds.map((sellerId): [Id<'Seller'>, StoreScheduleAnswer] => {
                    const found = this.schedules.get(sellerId) ?? this.fallback;
                    if (found === null || found === 'unreadable') {
                      return [sellerId, { kind: 'unreadable' }];
                    }
                    return found === 'no-approved-seller'
                      ? [sellerId, { kind: found }]
                      : [sellerId, { kind: 'schedule', schedule: found }];
                  }),
                ),
              ),
        ),
    });
  }
}

/** The fake twin of the Prisma repository's stage `where` (SellerOrderFilter.stage). */
function fakeStageMatches(r: SellerOrderRecord, stage: SellerListStage | null): boolean {
  switch (stage) {
    case null:
      return true;
    case 'awaiting-acceptance':
      return r.sellerOrder.acceptedAt === null;
    case 'preparing':
      return r.sellerOrder.acceptedAt !== null && r.sellerOrder.readyAt === null;
    case 'ready':
      return r.sellerOrder.readyAt !== null;
    case 'closed':
      return r.sellerOrder.cancelledAt !== null;
  }
}
