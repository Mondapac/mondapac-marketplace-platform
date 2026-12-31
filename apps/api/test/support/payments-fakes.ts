import { createHmac } from 'node:crypto';
import { encodePayload, err, money, ok, Temporal as TemporalValue } from '@mondapac/shared-kernel';
import type {
  AuditEntry,
  CallContext,
  MarketContext,
  PendingEvent as OutboxEvent,
  Result,
  Temporal,
} from '@mondapac/shared-kernel';
import type {
  DisputeRecord,
  DisputeStore,
  OrdersDisputeQuery,
  OrdersDisputeSort,
} from '../../src/modules/payments/application/ports/dispute-store';
import type {
  DisputeSnapshot,
  StripeDisputeReader,
} from '../../src/modules/payments/application/ports/stripe-dispute-reader';
import type { DisputeState } from '../../src/modules/payments/domain/dispute';
import { PAYMENTS_EVENTS } from '../../src/modules/payments/domain/events';
import type { OutboxWriter } from '../../src/platform/events/outbox-writer';
import {
  MAX_ATTEMPTS,
  type EventOutcome,
  type PendingEvent,
  type ReceivedEvent,
  type StripeEventInbox,
} from '../../src/modules/payments/application/ports/stripe-event-inbox';
import type {
  AttentionWindow,
  StripeEventListStore,
} from '../../src/modules/payments/application/ports/stripe-event-list.store';
import {
  kindOfEvent,
  STRIPE_EVENT_VIEWS,
  type ListedStripeEvent,
  type StripeEventCursor,
  type StripeEventFilter,
  needsReview,
  type StripeEventRerun,
  type StripeEventReview,
  type StripeEventSort,
  type StripeEventView,
} from '../../src/modules/payments/domain/stripe-event-list';
import type {
  DueFeeRead,
  FeeBackfill,
  FeeRead,
  FeeStore,
  FeeSubject,
  NewFeeRead,
} from '../../src/modules/payments/application/ports/fee-store';
import type { FeeCharge } from '../../src/modules/payments/domain/fee-charge';
import type {
  PaymentFeeSnapshot,
  PaymentIntentSnapshot,
  ReadFailure,
  StripeIntentReader,
} from '../../src/modules/payments/application/ports/stripe-intent-reader';
import type {
  AppliedSchedule,
  ConnectedAccountRecord,
  ConnectedAccountStore,
  NewPayoutChange,
  PayoutChangeRecord,
} from '../../src/modules/payments/application/ports/connected-account-store';
import type {
  PayoutAccountReport,
  PayoutAccountReportStore,
} from '../../src/modules/payments/application/ports/payout-account-report-store';
import type { ReportResolution } from '../../src/modules/payments/domain/payout-account-report';
import { laterOf } from '../../src/modules/payments/domain/payout-change';
import type {
  AccountClosure,
  CloseFailure,
  ConnectFailure,
  ConnectGateway,
  NormalPayoutSchedule,
  PayoutSchedule,
} from '../../src/modules/payments/application/ports/connect-gateway';
import type {
  OnboardingUrls,
  PaymentsPolicy,
  TransferLimits,
} from '../../src/modules/payments/application/ports/payments-policy';
import type {
  PlatformBalance,
  StripeTransferGateway,
  TransferCreateAnswer,
  TransferReadFailure,
  TransferSnapshot,
} from '../../src/modules/payments/application/ports/transfer-gateway';
import type { TransferPermitStore } from '../../src/modules/payments/application/ports/transfer-permit-store';
import type { TransferPermit } from '../../src/modules/payments/domain/transfer-permit';
import type {
  TransferChange,
  TransferRecord,
  TransferStore,
} from '../../src/modules/payments/application/ports/transfer-store';
import { hmacPrefix } from '../../src/modules/payments/domain/external-account';
import type { TransferState } from '../../src/modules/payments/domain/transfer';
import { HmacExternalAccountKeyring } from '../../src/modules/payments/infrastructure/hmac-external-account-keyring';
import type {
  AccountSnapshot,
  AccountStatus,
} from '../../src/modules/payments/domain/connected-account';
import type { AuditWriter } from '../../src/platform/audit/audit-writer';
import { PAYMENTS_AUDIT_ACTIONS } from '../../src/modules/payments/domain/audit';
import type { ConfirmSecondFactorFailure, IdentityFacade } from '../../src/modules/identity';
import type {
  AuthorisedPayment,
  UnconfirmedPayment,
  AccountComparisonRequest,
  CapturedPaymentsRequest,
  ComparablePayments,
  OrderingFacade,
  PaymentFailure,
} from '../../src/modules/ordering';

// In-memory ports of payments for the use-case spec and the HTTP spec, and a signer that builds
// the `Stripe-Signature` header exactly as Stripe's test mode does.

export const TEST_WEBHOOK_SECRET = 'whsec_test0secret0for0specs';

/** `t=<seconds>,v1=<HMAC-SHA256 of "<t>.<body>">`, as Stripe signs a webhook. */
export function stripeSignatureHeader(
  body: string | Buffer,
  at: Temporal.Instant,
  secret = TEST_WEBHOOK_SECRET,
): string {
  const t = Math.floor(at.epochMilliseconds / 1000);
  const v1 = createHmac('sha256', secret).update(`${t}.`).update(body).digest('hex');
  return `t=${t},v1=${v1}`;
}

/**
 * A Stripe event body of a PaymentIntent of the card payment on the MondaPac page (tagged
 * `card-intent`), as the webhook receives it.
 */
export function cardPaymentEvent(fields: {
  readonly id?: string;
  readonly type?: string;
  readonly livemode?: boolean;
  readonly account?: string;
  readonly intentId?: string;
  readonly marketId?: string;
}): Record<string, unknown> {
  return {
    id: fields.id ?? 'evt_test_0001',
    object: 'event',
    type: fields.type ?? 'payment_intent.amount_capturable_updated',
    livemode: fields.livemode ?? false,
    ...(fields.account === undefined ? {} : { account: fields.account }),
    data: {
      object: {
        id: fields.intentId ?? 'pi_test_0001',
        object: 'payment_intent',
        metadata: {
          market_id: fields.marketId ?? 'AU',
          order_id: 'from-payload-not-trusted',
          payment_flow: 'card-intent',
        },
      },
    },
  };
}

/**
 * A Stripe event body of a hosted Checkout session: no longer kept since the hosted page was
 * removed (hold-without-card PR5), so a delivery of one is acknowledged and never stored.
 */
export function checkoutSessionEvent(fields: {
  readonly id?: string;
  readonly type?: string;
  readonly marketId?: string;
}): Record<string, unknown> {
  return {
    id: fields.id ?? 'evt_test_0001',
    object: 'event',
    type: fields.type ?? 'checkout.session.completed',
    livemode: false,
    data: {
      object: {
        id: 'cs_test_0001',
        object: 'checkout.session',
        metadata: { market_id: fields.marketId ?? 'AU', order_id: 'from-payload-not-trusted' },
      },
    },
  };
}

interface Row extends PendingEvent {
  readonly market: string;
  nextAttemptAt: Temporal.Instant;
  processedAt: Temporal.Instant | null;
  outcome: EventOutcome | null;
}

export class MemoryInbox implements StripeEventInbox {
  readonly rows = new Map<string, Row>();
  record(market: MarketContext, event: ReceivedEvent) {
    const key = `${market.marketId}/${event.eventId}`;
    if (this.rows.has(key)) return Promise.resolve('duplicate' as const);
    this.rows.set(key, {
      ...event,
      market: market.marketId,
      attempts: 0,
      attemptsBase: 0,
      nextAttemptAt: event.receivedAt,
      processedAt: null,
      outcome: null,
    });
    return Promise.resolve('recorded' as const);
  }
  due(market: MarketContext, now: Temporal.Instant, limit: number) {
    return Promise.resolve(
      [...this.rows.values()]
        .filter(
          (r) =>
            r.market === market.marketId &&
            r.processedAt === null &&
            r.nextAttemptAt.epochMilliseconds <= now.epochMilliseconds,
        )
        // As the database orders the queue: next attempt first, then the event id.
        .sort(
          (a, b) =>
            a.nextAttemptAt.epochMilliseconds - b.nextAttemptAt.epochMilliseconds ||
            (a.eventId < b.eventId ? -1 : a.eventId > b.eventId ? 1 : 0),
        )
        .slice(0, limit)
        .map(({ eventId, type, objectId, receivedAt, attempts, attemptsBase }) => ({
          eventId,
          type,
          objectId,
          receivedAt,
          attempts,
          attemptsBase,
        })),
    );
  }
  /** Set to make the next `claim` throw (the database is unreachable). */
  claimError: Error | null = null;
  /** Set to make the next `finish` throw once. */
  finishError: Error | null = null;
  claim(market: MarketContext, eventId: string, expected: number, next: Temporal.Instant) {
    if (this.claimError !== null) return Promise.reject(this.claimError);
    const row = this.rows.get(`${market.marketId}/${eventId}`);
    if (row === undefined || row.processedAt !== null || row.attempts !== expected) {
      return Promise.resolve(false);
    }
    this.rows.set(`${market.marketId}/${eventId}`, {
      ...row,
      attempts: expected + 1,
      nextAttemptAt: next,
    });
    return Promise.resolve(true);
  }
  finish(
    market: MarketContext,
    eventId: string,
    outcome: EventOutcome,
    at: Temporal.Instant,
    attempts: number,
  ) {
    if (this.finishError !== null) {
      const error = this.finishError;
      this.finishError = null;
      return Promise.reject(error);
    }
    const row = this.rows.get(`${market.marketId}/${eventId}`);
    if (row === undefined || row.processedAt !== null || row.attempts !== attempts) {
      return Promise.resolve(false);
    }
    row.processedAt = at;
    row.outcome = outcome;
    return Promise.resolve(true);
  }
  get(market: string, eventId: string): Row | undefined {
    return this.rows.get(`${market}/${eventId}`);
  }
}

/** The admin's reads of a {@link MemoryInbox}, and putting an event back in it. */
export class MemoryStripeEventList implements StripeEventListStore {
  readonly reruns: (StripeEventRerun & { readonly marketId: string })[] = [];
  readonly reviews: (StripeEventReview & { readonly marketId: string })[] = [];
  /** Runs before the event is put back (another admin, or a worker, was first). */
  beforePutBack: () => void = () => undefined;

  constructor(private readonly inbox: MemoryInbox) {}

  private listed(row: Row): ListedStripeEvent {
    const review = this.reviews.find(
      (one) => one.marketId === row.market && one.eventId === row.eventId,
    );
    return { ...row, reviewedAt: review?.reviewedAt ?? null };
  }
  private matching(market: MarketContext, view: StripeEventView, window: AttentionWindow) {
    const before = (a: Temporal.Instant, b: Temporal.Instant) =>
      a.epochMilliseconds < b.epochMilliseconds;
    return [...this.inbox.rows.values()].filter((row) => {
      if (row.market !== market.marketId) return false;
      switch (view) {
        case 'attention':
          return row.processedAt === null
            ? before(row.receivedAt, window.staleBefore)
            : (row.outcome === 'failed' && !before(row.processedAt, window.failedSince)) ||
                needsReview(this.listed(row));
        case 'failed':
          return row.outcome === 'failed';
        case 'waiting':
          return row.processedAt === null;
        case 'refused':
          return row.outcome === 'rejected';
        case 'rerun':
          return row.attemptsBase > 0;
      }
    });
  }
  private filtered(market: MarketContext, filter: StripeEventFilter, window: AttentionWindow) {
    return this.matching(market, filter.view, window).filter(
      (row) =>
        (filter.kind === null || kindOfEvent(row.type) === filter.kind) &&
        (filter.reference === null || [row.eventId, row.objectId].includes(filter.reference)) &&
        (filter.from === null ||
          row.receivedAt.epochMilliseconds >= filter.from.epochMilliseconds) &&
        (filter.to === null || row.receivedAt.epochMilliseconds < filter.to.epochMilliseconds),
    );
  }
  page(
    market: MarketContext,
    filter: StripeEventFilter,
    window: AttentionWindow,
    sort: StripeEventSort,
    offset: number,
    limit: number,
    after: StripeEventCursor | null = null,
  ): Promise<ListedStripeEvent[]> {
    const sign = sort.direction === 'asc' ? 1 : -1;
    const rows = this.filtered(market, filter, window).sort(
      (a, b) =>
        sign *
        (a.receivedAt.epochMilliseconds - b.receivedAt.epochMilliseconds ||
          (a.eventId < b.eventId ? -1 : 1)),
    );
    const start =
      after === null ? offset : rows.findIndex((row) => row.eventId === after.eventId) + 1;
    return Promise.resolve(rows.slice(start, start + limit).map((row) => this.listed(row)));
  }
  count(market: MarketContext, filter: StripeEventFilter, window: AttentionWindow) {
    return Promise.resolve(this.filtered(market, filter, window).length);
  }
  countByView(market: MarketContext, window: AttentionWindow) {
    return Promise.resolve(
      Object.fromEntries(
        STRIPE_EVENT_VIEWS.map((view) => [view, this.matching(market, view, window).length]),
      ) as Record<StripeEventView, number>,
    );
  }
  byIds(market: MarketContext, eventIds: readonly string[]): Promise<ListedStripeEvent[]> {
    return Promise.resolve(
      [...this.inbox.rows.values()]
        .filter((row) => row.market === market.marketId && eventIds.includes(row.eventId))
        .map((row) => this.listed(row)),
    );
  }
  rerunsOf(market: MarketContext, eventId: string) {
    return Promise.resolve(
      this.reruns
        .filter((rerun) => rerun.marketId === market.marketId && rerun.eventId === eventId)
        .toReversed(),
    );
  }
  putBack(market: MarketContext, rerun: StripeEventRerun) {
    this.beforePutBack();
    const key = `${market.marketId}/${rerun.eventId}`;
    const row = this.inbox.rows.get(key);
    if (row?.outcome !== 'failed' || row.attempts !== rerun.attemptsBefore) {
      return Promise.resolve(false);
    }
    const attempts = Math.max(rerun.attemptsBefore, MAX_ATTEMPTS) + 1;
    this.inbox.rows.set(key, {
      ...row,
      attempts,
      attemptsBase: attempts,
      nextAttemptAt: rerun.requestedAt,
      processedAt: null,
      outcome: null,
    });
    this.reruns.push({ ...rerun, marketId: market.marketId });
    return Promise.resolve(true);
  }
  reviewOf(market: MarketContext, eventId: string) {
    return Promise.resolve(
      this.reviews.find((one) => one.marketId === market.marketId && one.eventId === eventId) ??
        null,
    );
  }
  /** Runs before the review is stored (another admin was first). */
  beforeReview: () => void = () => undefined;
  async addReview(market: MarketContext, review: StripeEventReview) {
    this.beforeReview();
    if ((await this.reviewOf(market, review.eventId)) !== null) return false;
    this.reviews.push({ ...review, marketId: market.marketId });
    return true;
  }
}

export class FakeIntentReader implements StripeIntentReader {
  readonly intentReads: string[] = [];
  intentAnswer: Result<PaymentIntentSnapshot, ReadFailure> = err({
    code: 'payment.provider-unavailable',
  });
  readPaymentIntent(intentId: string) {
    this.intentReads.push(intentId);
    return Promise.resolve(this.intentAnswer);
  }
  readonly feeReads: string[] = [];
  /** The answer per PaymentIntent; without one Stripe cannot be reached. */
  readonly feeAnswers = new Map<string, Result<PaymentFeeSnapshot, ReadFailure>>();
  readPaymentFee(intentId: string): Promise<Result<PaymentFeeSnapshot, ReadFailure>> {
    this.feeReads.push(intentId);
    return Promise.resolve(
      this.feeAnswers.get(intentId) ?? err({ code: 'payment.provider-unavailable' }),
    );
  }
}

export class FakeOrderingFacade implements OrderingFacade {
  readonly confirms: { context: CallContext; payment: AuthorisedPayment }[] = [];
  readonly cancels: { orderId: string; cause: string }[] = [];
  confirmAnswer: Result<'confirmed' | 'already-confirmed' | 'voided', PaymentFailure> =
    ok('confirmed');
  cancelAnswer: Result<'cancelled' | 'ignored', PaymentFailure> = ok('cancelled');
  confirmPayment(context: CallContext, payment: AuthorisedPayment) {
    this.confirms.push({ context, payment });
    return Promise.resolve(this.confirmAnswer);
  }
  cancelPayment(
    _context: CallContext,
    request: { readonly orderId: string; readonly cause: 'expired' | 'payment-failed' },
  ) {
    this.cancels.push({ ...request });
    return Promise.resolve(this.cancelAnswer);
  }
  /** What `claimUnconfirmedPayments` hands out next; each once. */
  unconfirmed: UnconfirmedPayment[] = [];
  claimUnconfirmedPayments() {
    return Promise.resolve(ok(this.unconfirmed.splice(0)));
  }
  orderNotice(): ReturnType<OrderingFacade['orderNotice']> {
    return Promise.resolve(err({ code: 'ordering.order-not-found' }));
  }
  waitingOrderCounts(): ReturnType<OrderingFacade['waitingOrderCounts']> {
    return Promise.resolve(ok(new Map()));
  }
  shipmentNotice(): ReturnType<OrderingFacade['shipmentNotice']> {
    return Promise.resolve(err({ code: 'ordering.order-not-found' }));
  }
  refundNotice(): ReturnType<OrderingFacade['refundNotice']> {
    return Promise.resolve(err({ code: 'ordering.refund-not-found' }));
  }
  firstPaidOrders(): ReturnType<OrderingFacade['firstPaidOrders']> {
    return Promise.resolve(ok(new Map()));
  }
  /** The PaymentIntent of each paid order, by order id. */
  readonly payments = new Map<string, string | null>();
  orderPaymentRef(
    _context: CallContext,
    orderId: string,
  ): ReturnType<OrderingFacade['orderPaymentRef']> {
    const paymentIntentId = this.payments.get(orderId);
    return Promise.resolve(
      paymentIntentId === undefined
        ? err({ code: 'ordering.order-not-found' })
        : ok({
            orderId,
            paymentIntentId,
            withoutCard: this.withoutCard.has(orderId),
            confirmed: true,
          }),
    );
  }
  /** Orders store credit paid in full. */
  readonly withoutCard = new Set<string>();
  readonly capturedRequests: CapturedPaymentsRequest[] = [];
  capturedPayments(
    _context: CallContext,
    request: CapturedPaymentsRequest,
  ): ReturnType<OrderingFacade['capturedPayments']> {
    this.capturedRequests.push(request);
    const all = [...this.payments]
      .map(([orderId, paymentIntentId]) => ({
        orderId,
        paymentIntentId,
        withoutCard: this.withoutCard.has(orderId),
      }))
      .filter(({ orderId }) => request.after === null || orderId > request.after)
      .sort((a, b) => (a.orderId < b.orderId ? -1 : 1));
    const items = all.slice(0, request.limit);
    const next = all.length > request.limit ? (items.at(-1)?.orderId ?? null) : null;
    return Promise.resolve(ok({ items, next }));
  }
  ownOrderStatuses(): ReturnType<OrderingFacade['ownOrderStatuses']> {
    return Promise.resolve(ok([]));
  }

  /** What `comparablePayments` answers, by order id. */
  readonly comparable = new Map<string, ComparablePayments>();
  comparablePayments(
    _context: CallContext,
    { orderId }: AccountComparisonRequest,
  ): ReturnType<OrderingFacade['comparablePayments']> {
    const refs = this.comparable.get(orderId);
    return Promise.resolve(
      refs === undefined ? err({ code: 'ordering.order-not-found' }) : ok(refs),
    );
  }
  compareOrderContact(): ReturnType<OrderingFacade['compareOrderContact']> {
    return Promise.resolve(ok({ address: 'unknown', phone: 'unknown' }));
  }

  deliveredSellerOrderFacts(): ReturnType<OrderingFacade['deliveredSellerOrderFacts']> {
    return Promise.resolve(err({ code: 'ordering.order-not-found' }));
  }

  deliveredPaidGoods(): ReturnType<OrderingFacade['deliveredPaidGoods']> {
    return Promise.resolve(ok({ items: [], next: null }));
  }

  sellerOrderCustomerNames(): ReturnType<OrderingFacade['sellerOrderCustomerNames']> {
    return Promise.resolve(ok([]));
  }

  ownOpenObligations(): ReturnType<OrderingFacade['ownOpenObligations']> {
    return Promise.resolve(ok({ openOrders: 0, pendingRefunds: 0 }));
  }

  openObligationsOf(): ReturnType<OrderingFacade['openObligationsOf']> {
    return Promise.resolve(ok({ openOrders: 0, pendingRefunds: 0 }));
  }

  adminOpenObligationsOf(): ReturnType<OrderingFacade['adminOpenObligationsOf']> {
    return Promise.resolve(ok({ openOrders: 0, pendingRefunds: 0 }));
  }

  adminCustomerPayments(): ReturnType<OrderingFacade['adminCustomerPayments']> {
    return Promise.resolve(ok({ rows: [], total: 0, paid: [] }));
  }

  adminCustomerOrderIds(): ReturnType<OrderingFacade['adminCustomerOrderIds']> {
    return Promise.resolve(ok([]));
  }

  adminOrderAccountOf(): ReturnType<OrderingFacade['adminOrderAccountOf']> {
    return Promise.resolve(err({ code: 'ordering.order-not-found' as const }));
  }

  myDeliveredSellerOrders(): ReturnType<OrderingFacade['myDeliveredSellerOrders']> {
    return Promise.resolve(ok([]));
  }

  customerOrderStats(): ReturnType<OrderingFacade['customerOrderStats']> {
    return Promise.resolve(err({ code: 'validation.failed' }));
  }

  customerOrderAccounts(): ReturnType<OrderingFacade['customerOrderAccounts']> {
    return Promise.resolve(ok({ accountIds: [] }));
  }

  ownOpenOrdersBetween(): ReturnType<OrderingFacade['ownOpenOrdersBetween']> {
    return Promise.resolve(ok({ orders: [], more: false }));
  }

  sellerHealthCounts(): ReturnType<OrderingFacade['sellerHealthCounts']> {
    return Promise.resolve(ok([]));
  }

  sellerOrdersPlacedIn(): ReturnType<OrderingFacade['sellerOrdersPlacedIn']> {
    return Promise.resolve(ok(0));
  }

  customerSellerStats(): ReturnType<OrderingFacade['customerSellerStats']> {
    return Promise.resolve(ok([]));
  }

  customerAudienceFacts(): ReturnType<OrderingFacade['customerAudienceFacts']> {
    return Promise.resolve(ok({ orderedAt: [], offers: [], deliveryQuotes: [] }));
  }

  sellerCustomerOrders(): ReturnType<OrderingFacade['sellerCustomerOrders']> {
    return Promise.resolve(ok({ items: [], total: 0 }));
  }
}

/** A connected-account event body, as the Connect endpoint receives it. */
export function accountEvent(fields: {
  readonly id?: string;
  readonly type?:
    | 'account.updated'
    | 'capability.updated'
    | 'balance_settings.updated'
    | 'account.external_account.created'
    | 'account.external_account.updated'
    | 'account.external_account.deleted'
    | 'account.application.deauthorized';
  readonly livemode?: boolean;
  readonly account?: string | null;
  readonly marketId?: string;
}): Record<string, unknown> {
  const account = fields.account === undefined ? 'acct_test_0001' : fields.account;
  const capability = fields.type === 'capability.updated';
  const external = fields.type?.startsWith('account.external_account.') === true;
  const balanceSettings = fields.type === 'balance_settings.updated';
  const left = fields.type === 'account.application.deauthorized';
  return {
    id: fields.id ?? 'evt_test_acct_0001',
    object: 'event',
    type: fields.type ?? 'account.updated',
    livemode: fields.livemode ?? false,
    ...(account === null ? {} : { account }),
    data: {
      object: capability
        ? { id: 'transfers', object: 'capability', account }
        : balanceSettings
          ? {
              object: 'balance_settings',
              payments: { payouts: { schedule: { interval: 'daily' } } },
            }
          : external
            ? { id: 'ba_test_0001', object: 'bank_account', account }
            : left
              ? { id: 'ca_test_0001', object: 'application', name: 'Mondapac' }
              : {
                  id: account,
                  object: 'account',
                  metadata: {
                    market_id: fields.marketId ?? 'AU',
                    seller_id: 'from-payload-not-trusted',
                  },
                },
    },
  };
}

export const TEST_CONNECT_WEBHOOK_SECRET = 'whsec_test0connect0for0specs';

export class MemoryAccountStore implements ConnectedAccountStore {
  readonly rows = new Map<string, ConnectedAccountRecord & { market: string }>();
  readonly changes: (NewPayoutChange & { market: string; sellerId: string })[] = [];
  private key = (market: MarketContext, sellerId: string) => `${market.marketId}/${sellerId}`;
  find(market: MarketContext, sellerId: string) {
    return Promise.resolve(this.rows.get(this.key(market, sellerId)) ?? null);
  }
  findByRef(market: MarketContext, accountRef: string) {
    return Promise.resolve(
      [...this.rows.values()].find(
        (row) => row.market === market.marketId && row.accountRef === accountRef,
      ) ?? null,
    );
  }
  lockByRef(market: MarketContext, accountRef: string) {
    return this.findByRef(market, accountRef);
  }
  now: Temporal.Instant | null = null;
  insert(market: MarketContext, sellerId: string, at?: Temporal.Instant) {
    const key = this.key(market, sellerId);
    if (this.rows.has(key)) return Promise.resolve(false);
    this.rows.set(key, {
      market: market.marketId,
      sellerId,
      accountRef: null,
      status: 'not-started',
      detailsSubmitted: false,
      transfersActive: false,
      payoutsEnabled: false,
      requirementsDue: 0,
      requirementsPastDue: false,
      lastReadAt: null,
      createdAt: at ?? this.now ?? TemporalValue.Instant.from('2026-10-14T10:00:00Z'),
      coolingOffUntil: null,
      payoutsPausedUntil: null,
      payoutScheduleApplied: null,
      payoutScheduleRevision: 0,
      lastChangeId: null,
      externalAccountHmac: null,
      accountSeq: 1,
      closedAt: null,
      firstBankPending: false,
    });
    return Promise.resolve(true);
  }
  linkRef(market: MarketContext, sellerId: string, accountRef: string) {
    const row = this.rows.get(this.key(market, sellerId));
    if (row === undefined || row.accountRef !== null) return Promise.resolve(false);
    this.rows.set(this.key(market, sellerId), { ...row, accountRef });
    return Promise.resolve(true);
  }
  applyRead(
    market: MarketContext,
    sellerId: string,
    snapshot: AccountSnapshot,
    status: AccountStatus,
    readAt: Temporal.Instant,
  ) {
    const row = this.rows.get(this.key(market, sellerId));
    if (
      row === undefined ||
      row.accountRef !== snapshot.id ||
      (row.lastReadAt !== null && row.lastReadAt.epochMilliseconds >= readAt.epochMilliseconds)
    ) {
      return Promise.resolve(false);
    }
    this.rows.set(this.key(market, sellerId), {
      ...row,
      status,
      detailsSubmitted: snapshot.detailsSubmitted,
      transfersActive: snapshot.transfersActive,
      payoutsEnabled: snapshot.payoutsEnabled,
      requirementsDue: snapshot.requirementsDue,
      requirementsPastDue: snapshot.requirementsPastDue,
      lastReadAt: readAt,
    });
    return Promise.resolve(true);
  }
  recordsOf(market: MarketContext, sellerIds: readonly string[]) {
    const map = new Map<string, ConnectedAccountRecord>();
    for (const id of sellerIds) {
      const row = this.rows.get(this.key(market, id));
      if (row !== undefined) map.set(id, row);
    }
    return Promise.resolve(map as ReadonlyMap<string, ConnectedAccountRecord>);
  }
  recordChange(
    market: MarketContext,
    sellerId: string,
    change: NewPayoutChange,
    expectedLastChangeId: string | null,
    until: Temporal.Instant | null,
  ) {
    const row = this.rows.get(this.key(market, sellerId));
    if (
      change.sourceEventId !== null &&
      this.changes.some(
        (c) => c.market === market.marketId && c.sourceEventId === change.sourceEventId,
      )
    ) {
      return Promise.resolve('duplicate' as const);
    }
    if (row === undefined || row.lastChangeId !== expectedLastChangeId) {
      return Promise.resolve('conflict' as const);
    }
    this.rows.set(this.key(market, sellerId), {
      ...row,
      lastChangeId: change.id,
      coolingOffUntil: until,
      payoutsPausedUntil: laterOf(until, row.payoutsPausedUntil),
      ...(change.externalAccountHmac === undefined
        ? {}
        : { externalAccountHmac: change.externalAccountHmac }),
      ...(change.kind === 'replaced' ? { firstBankPending: false } : {}),
    });
    this.changes.push({ ...change, market: market.marketId, sellerId });
    return Promise.resolve('recorded' as const);
  }
  markClosed(
    market: MarketContext,
    { sellerId, accountRef }: { readonly sellerId: string; readonly accountRef: string },
    closed: boolean,
    at: Temporal.Instant,
  ) {
    const row = this.rows.get(this.key(market, sellerId));
    const before = row?.status === 'rejected';
    if (
      row === undefined ||
      row.accountRef !== accountRef ||
      (before && (!closed || row.closedAt !== null))
    ) {
      return Promise.resolve('already' as const);
    }
    this.rows.set(this.key(market, sellerId), {
      ...row,
      status: 'rejected',
      transfersActive: false,
      payoutsEnabled: false,
      lastReadAt: at,
      closedAt: closed ? at : row.closedAt,
    });
    return Promise.resolve(before ? ('confirmed' as const) : ('ended' as const));
  }
  /** The closed accounts that were replaced, as the database keeps them. */
  readonly replaced: { market: string; sellerId: string; accountRef: string; by: string }[] = [];
  replaceClosed(
    market: MarketContext,
    closed: ConnectedAccountRecord,
    by: string,
    at: Temporal.Instant,
  ) {
    const key = this.key(market, closed.sellerId);
    const row = this.rows.get(key);
    if (row === undefined || row.accountRef === null || row.closedAt === null) {
      return Promise.resolve(false);
    }
    this.replaced.push({
      market: market.marketId,
      sellerId: closed.sellerId,
      accountRef: row.accountRef,
      by,
    });
    this.rows.set(key, {
      ...row,
      accountSeq: row.accountSeq + 1,
      accountRef: null,
      status: 'not-started',
      closedAt: null,
      firstBankPending: true,
      externalAccountHmac: null,
      detailsSubmitted: false,
      transfersActive: false,
      payoutsEnabled: false,
      requirementsDue: 0,
      requirementsPastDue: false,
      lastReadAt: null,
      payoutScheduleApplied: null,
      createdAt: at,
    });
    return Promise.resolve(true);
  }
  isReplaced(market: MarketContext, accountRef: string) {
    return Promise.resolve(
      this.replaced.some((r) => r.market === market.marketId && r.accountRef === accountRef),
    );
  }
  movePause(
    market: MarketContext,
    sellerId: string,
    from: Temporal.Instant | null,
    until: Temporal.Instant,
  ) {
    const row = this.rows.get(this.key(market, sellerId));
    if (
      row === undefined ||
      row.payoutsPausedUntil?.epochMilliseconds !== from?.epochMilliseconds
    ) {
      return Promise.resolve(false);
    }
    this.rows.set(this.key(market, sellerId), { ...row, payoutsPausedUntil: until });
    return Promise.resolve(true);
  }
  /** Seller ids whose row was locked for a transfer, in order (the unit that reserved it). */
  readonly locks: string[] = [];
  lockForTransfer(market: MarketContext, sellerId: string) {
    this.locks.push(sellerId);
    return Promise.resolve(this.rows.get(this.key(market, sellerId)) ?? null);
  }
  stampExternalAccountHmac(
    market: MarketContext,
    sellerId: string,
    expected: string | null,
    next: string,
  ) {
    const row = this.rows.get(this.key(market, sellerId));
    // The same rule as the repository: a different value under one key version needs a change.
    if (expected !== null && expected !== next && hmacPrefix(expected) === hmacPrefix(next)) {
      return Promise.resolve('needs-change' as const);
    }
    if (row === undefined || row.externalAccountHmac !== expected) {
      return Promise.resolve('conflict' as const);
    }
    this.rows.set(this.key(market, sellerId), { ...row, externalAccountHmac: next });
    return Promise.resolve('stamped' as const);
  }
  changesOf(market: MarketContext, sellerId: string, limit: number) {
    // Newest first; ids rise with time, so the later one wins a tie, as the database orders it.
    const mine: PayoutChangeRecord[] = this.changes
      .filter((c) => c.market === market.marketId && c.sellerId === sellerId)
      .map((c, index) => ({ c, index }))
      .sort(
        (a, b) =>
          b.c.detectedAt.epochMilliseconds - a.c.detectedAt.epochMilliseconds || b.index - a.index,
      )
      .map(({ c }) => c)
      .slice(0, limit);
    return Promise.resolve(mine);
  }
  markRepause(market: MarketContext, sellerId: string) {
    const row = this.rows.get(this.key(market, sellerId));
    if (row === undefined) return Promise.resolve(false);
    this.rows.set(this.key(market, sellerId), {
      ...row,
      payoutScheduleApplied: 'normal',
      payoutScheduleRevision: row.payoutScheduleRevision + 1,
    });
    return Promise.resolve(true);
  }
  dueForScheduleSync(market: MarketContext, now: Temporal.Instant, limit: number) {
    const at = now.epochMilliseconds;
    return Promise.resolve(
      [...this.rows.values()]
        .filter((row) => {
          if (row.market !== market.marketId || row.accountRef === null) return false;
          if (row.status === 'rejected') return false;
          const paused =
            row.payoutsPausedUntil !== null && row.payoutsPausedUntil.epochMilliseconds > at;
          const applied = row.payoutScheduleApplied ?? 'normal';
          return paused ? applied !== 'manual' : applied === 'manual';
        })
        .slice(0, limit),
    );
  }
  markScheduleApplied(
    market: MarketContext,
    sellerId: string,
    applied: AppliedSchedule,
    _at: Temporal.Instant,
    expected: { lastChangeId: string; revision: number },
  ) {
    const row = this.rows.get(this.key(market, sellerId));
    if (
      row === undefined ||
      row.lastChangeId !== expected.lastChangeId ||
      row.payoutScheduleRevision !== expected.revision
    ) {
      return Promise.resolve(false);
    }
    this.rows.set(this.key(market, sellerId), { ...row, payoutScheduleApplied: applied });
    return Promise.resolve(true);
  }
  bumpScheduleRevision(market: MarketContext, sellerId: string, expectedRevision: number) {
    const row = this.rows.get(this.key(market, sellerId));
    if (row === undefined || row.payoutScheduleRevision !== expectedRevision) {
      return Promise.resolve(false);
    }
    this.rows.set(this.key(market, sellerId), {
      ...row,
      payoutScheduleRevision: expectedRevision + 1,
    });
    return Promise.resolve(true);
  }
}

/** The reports over the changes of a {@link MemoryAccountStore}; each step is written once, as in the database. */
export class MemoryReportStore implements PayoutAccountReportStore {
  readonly rows: (PayoutAccountReport & { market: string })[] = [];
  constructor(private readonly accounts: MemoryAccountStore = new MemoryAccountStore()) {}
  changeOf(market: MarketContext, sellerId: string, changeId: string) {
    return Promise.resolve(
      this.accounts.changes.find(
        (c) => c.market === market.marketId && c.sellerId === sellerId && c.id === changeId,
      ) ?? null,
    );
  }
  ofChanges(market: MarketContext, sellerId: string, changeIds: readonly string[]) {
    return Promise.resolve(
      this.rows.filter(
        (r) =>
          r.market === market.marketId && r.sellerId === sellerId && changeIds.includes(r.changeId),
      ),
    );
  }
  openOf(market: MarketContext, sellerId: string) {
    return Promise.resolve(
      this.rows.filter(
        (r) => r.market === market.marketId && r.sellerId === sellerId && r.resolvedAt === null,
      ),
    );
  }
  insert(market: MarketContext, report: Parameters<PayoutAccountReportStore['insert']>[1]) {
    if (
      this.rows.some(
        (r) =>
          r.market === market.marketId &&
          r.changeId === report.changeId &&
          r.channel === report.channel,
      )
    ) {
      return Promise.resolve(false);
    }
    this.rows.push({
      ...report,
      market: market.marketId,
      withdrawnAt: null,
      pauseEndedAt: null,
      resolution: null,
      resolvedAt: null,
    });
    return Promise.resolve(true);
  }
  #step(
    market: MarketContext,
    reportId: string,
    free: (row: PayoutAccountReport) => boolean,
    change: Partial<PayoutAccountReport>,
  ) {
    const index = this.rows.findIndex((r) => r.market === market.marketId && r.id === reportId);
    const row = this.rows[index];
    if (row === undefined || row.resolvedAt !== null || !free(row)) return Promise.resolve(false);
    this.rows[index] = { ...row, ...change };
    return Promise.resolve(true);
  }
  withdraw(market: MarketContext, reportId: string, _by: string, at: Temporal.Instant) {
    return this.#step(market, reportId, (r) => r.withdrawnAt === null, { withdrawnAt: at });
  }
  resolve(
    market: MarketContext,
    reportId: string,
    resolution: ReportResolution,
    _by: string,
    at: Temporal.Instant,
  ) {
    return this.#step(market, reportId, () => true, { resolution, resolvedAt: at });
  }
  notePauseEnded(market: MarketContext, reportId: string, at: Temporal.Instant) {
    return this.#step(market, reportId, (r) => r.pauseEndedAt === null, { pauseEndedAt: at });
  }
  /** The reports whose end of the pause the admins were told of ahead. */
  readonly endingNoted = new Set<string>();
  endingSoon(market: MarketContext, now: Temporal.Instant, until: Temporal.Instant, limit: number) {
    return Promise.resolve(
      this.rows
        .filter((r) => {
          const row = this.accounts.rows.get(`${market.marketId}/${r.sellerId}`);
          const end = row?.payoutsPausedUntil?.epochMilliseconds ?? 0;
          return (
            r.market === market.marketId &&
            r.resolvedAt === null &&
            r.pauseEndedAt === null &&
            !this.endingNoted.has(r.id) &&
            row?.status !== 'rejected' &&
            end > now.epochMilliseconds &&
            end <= until.epochMilliseconds
          );
        })
        .slice(0, limit),
    );
  }
  notePauseEnding(_market: MarketContext, reportId: string) {
    const first = !this.endingNoted.has(reportId);
    this.endingNoted.add(reportId);
    return Promise.resolve(first);
  }
}

export class FakeConnectGateway implements ConnectGateway {
  readonly creates: {
    idempotencyKey: string;
    country: string;
    marketId: string;
    sellerId: string;
  }[] = [];
  readonly links: { accountRef: string; kind: string; returnUrl: string; refreshUrl: string }[] =
    [];
  readonly reads: string[] = [];
  createAnswer: Result<{ accountRef: string }, ConnectFailure> = ok({
    accountRef: 'acct_test_0001',
  });
  linkAnswer: Result<{ url: string }, ConnectFailure> = ok({
    url: 'https://connect.stripe.test/setup/s/abc',
  });
  readAnswer: Result<AccountSnapshot, ConnectFailure> = err({
    code: 'payment.provider-unavailable',
  });
  createAccount(request: {
    idempotencyKey: string;
    country: string;
    marketId: string;
    sellerId: string;
    contactEmail: string;
  }) {
    this.creates.push({ ...request });
    return Promise.resolve(this.createAnswer);
  }
  createAccountLink(request: {
    accountRef: string;
    kind: 'onboarding' | 'update';
    returnUrl: string;
    refreshUrl: string;
  }) {
    this.links.push({ ...request });
    return Promise.resolve(this.linkAnswer);
  }
  readAccount(accountRef: string) {
    this.reads.push(accountRef);
    return Promise.resolve(this.readAnswer);
  }
  /** What Stripe says of the account itself; the default is an account the key cannot see. */
  closureAnswer: Result<AccountClosure, ConnectFailure> = err({
    code: 'payment.provider-rejected',
  });
  balanceAnswer: Result<boolean, ConnectFailure> = ok(false);
  closeAnswer: Result<void, CloseFailure> = ok(undefined);
  readonly closes: string[] = [];
  /** Runs when a close is asked for, for what Stripe does although its answer is lost. */
  onClose: () => void = () => undefined;
  closureOf() {
    return Promise.resolve(this.closureAnswer);
  }
  hasBalance() {
    return Promise.resolve(this.balanceAnswer);
  }
  closeAccount(accountRef: string) {
    this.closes.push(accountRef);
    this.onClose();
    return Promise.resolve(this.closeAnswer);
  }
  readonly schedules: { accountRef: string; schedule: PayoutSchedule; idempotencyKey: string }[] =
    [];
  scheduleAnswer: Result<void, ConnectFailure> = ok(undefined);
  setPayoutSchedule(accountRef: string, schedule: PayoutSchedule, idempotencyKey: string) {
    this.schedules.push({ accountRef, schedule, idempotencyKey });
    return Promise.resolve(this.scheduleAnswer);
  }
}

export class StaticPaymentsPolicy implements PaymentsPolicy {
  constructor(
    private readonly country: string | null = 'AU',
    private readonly urls: OnboardingUrls | null = {
      returnUrl: 'https://seller.test/payout-account?stripe=return',
      refreshUrl: 'https://seller.test/payout-account?stripe=refresh',
    },
    private readonly coolingOffHours = 24,
    private readonly schedule: NormalPayoutSchedule | null = 'daily',
    private readonly currency = 'AUD',
    private readonly limits: TransferLimits | null = {
      maxTransferAmount: money(500_000n, 'AUD'),
      dailyTransferAlertThreshold: money(2_000_000n, 'AUD'),
      sendLeaseSeconds: 120,
    },
  ) {}
  marketCurrency() {
    return this.currency;
  }
  isMarket(marketId: string) {
    return marketId === 'AU' || marketId === 'ZZ';
  }
  marketTimeZone() {
    return 'Australia/Brisbane';
  }
  transferLimits() {
    return this.limits;
  }
  bankChangeCoolingOffHours() {
    return this.coolingOffHours;
  }
  normalPayoutSchedule() {
    return this.schedule;
  }
  connectedAccountCountry() {
    return this.country;
  }
  onboardingUrls() {
    return this.urls;
  }
}

/** Collects audit rows, checked against the payments catalogue as the writer does. */
export class RecordingPaymentsAudit implements AuditWriter {
  readonly rows: (AuditEntry & { readonly actorKind: string })[] = [];
  record(context: CallContext, entry: AuditEntry): Promise<void> {
    const definition = PAYMENTS_AUDIT_ACTIONS.find((d) => d.action === entry.action);
    if (definition === undefined) throw new Error(`audit: unknown action ${entry.action}`);
    if (!definition.actors.includes(context.actor.kind))
      throw new Error('audit: actor not allowed');
    if (definition.targetType !== entry.targetType) throw new Error('audit: target type');
    this.rows.push({ ...entry, actorKind: context.actor.kind });
    return Promise.resolve();
  }
}

/**
 * The identity facade as payments uses it: whether the signed-in seller has two-step sign-in on,
 * a code check that accepts one code (the `valid` field) and answers the configured refusal
 * otherwise, and the Seller Owner's own address (`ownerEmail`, null for none). `checks` records
 * the codes presented, in order.
 */
export class FakeIdentityFacade implements Pick<
  IdentityFacade,
  'describeActor' | 'confirmSecondFactor' | 'ownOwnerEmail'
> {
  secondFactorActive = true;
  ownerEmail: string | null = 'owner@seller.example';
  ownerEmailDenied = false;
  valid = '123456';
  failure: ConfirmSecondFactorFailure | null = null;
  readonly checks: string[] = [];
  describeActor(context: CallContext) {
    const actor = context.actor;
    if (actor.kind !== 'authenticated')
      return Promise.resolve(err({ code: 'access.denied' as const }));
    return Promise.resolve(
      ok({
        accountId: actor.accountId,
        population: actor.population,
        sellerId: actor.sellerId,
        roleId: null,
        permissionKeys: [],
        sellerAccessState: 'approved',
        secondFactorActive: this.secondFactorActive,
      }),
    );
  }
  ownOwnerEmail() {
    if (this.ownerEmailDenied) return Promise.resolve(err({ code: 'access.denied' as const }));
    return Promise.resolve(ok(this.ownerEmail));
  }
  confirmSecondFactor(_context: CallContext, code: string) {
    this.checks.push(code);
    if (this.failure !== null) return Promise.resolve(err(this.failure));
    return Promise.resolve(
      code === this.valid ? ok(undefined) : err({ code: 'second-factor.invalid' as const }),
    );
  }
}

/** A dispute event body, as the platform endpoint receives it. */
export function disputeEvent(fields: {
  readonly id?: string;
  readonly type?: string;
  readonly disputeId?: string;
  readonly livemode?: boolean;
}): Record<string, unknown> {
  return {
    id: fields.id ?? 'evt_test_dp_0001',
    object: 'event',
    type: fields.type ?? 'charge.dispute.created',
    livemode: fields.livemode ?? false,
    data: {
      object: {
        id: fields.disputeId ?? 'dp_test_0001',
        object: 'dispute',
        charge: 'ch_test_0001',
        payment_intent: 'pi_test_0001',
        amount: 3000,
        reason: 'fraudulent',
        status: 'needs_response',
      },
    },
  };
}

export class FakeDisputeReader implements StripeDisputeReader {
  readonly reads: string[] = [];
  answer: Result<DisputeSnapshot, ReadFailure> = err({ code: 'payment.provider-unavailable' });
  readDispute(disputeId: string) {
    this.reads.push(disputeId);
    return Promise.resolve(this.answer);
  }
}

/** `payments.disputes` in memory, with the guards of the database: version and read order. */
export class MemoryDisputeStore implements DisputeStore {
  readonly rows = new Map<string, DisputeRecord & { readonly market: string }>();
  findByOrders(market: MarketContext, orderIds: readonly string[]) {
    return Promise.resolve(
      [...this.rows.values()]
        .filter((r) => r.market === market.marketId && orderIds.includes(r.orderId))
        .sort((a, b) => a.openedAt.epochMilliseconds - b.openedAt.epochMilliseconds)
        .map(strip),
    );
  }
  findByRefs(market: MarketContext, refs: readonly string[]) {
    return Promise.resolve(
      [...this.rows.values()]
        .filter((r) => r.market === market.marketId && refs.includes(r.providerDisputeId))
        .map(strip),
    );
  }
  movedIn(
    market: MarketContext,
    move: 'withdrawn' | 'reinstated',
    { from, to }: { readonly from: Temporal.Instant; readonly to: Temporal.Instant },
    after: { readonly at: Temporal.Instant; readonly id: string } | null,
    limit: number,
  ) {
    const within = (at: Temporal.Instant | null) =>
      at !== null &&
      at.epochMilliseconds >= from.epochMilliseconds &&
      at.epochMilliseconds < to.epochMilliseconds;
    const key = (r: DisputeRecord) => {
      const at = move === 'withdrawn' ? r.fundsWithdrawnAt : r.fundsReinstatedAt;
      return `${String(at!.epochMilliseconds).padStart(16, '0')} ${r.id}`;
    };
    return Promise.resolve(
      [...this.rows.values()]
        .filter((r) => r.market === market.marketId)
        .filter((r) =>
          move === 'withdrawn'
            ? within(r.fundsWithdrawnAt)
            : within(r.fundsReinstatedAt) && !within(r.fundsWithdrawnAt),
        )
        .map(strip)
        .sort((a, b) => (key(a) < key(b) ? -1 : 1))
        .filter(
          (r) =>
            after === null ||
            key(r) > `${String(after.at.epochMilliseconds).padStart(16, '0')} ${after.id}`,
        )
        .slice(0, limit),
    );
  }
  withdrawnAfter(market: MarketContext, after: string | null, limit: number) {
    return Promise.resolve(
      [...this.rows.values()]
        .filter(
          (r) =>
            r.market === market.marketId && r.fundsWithdrawn && (after === null || r.id > after),
        )
        .sort((a, b) => (a.id < b.id ? -1 : 1))
        .slice(0, limit)
        .map(strip),
    );
  }
  findByOrder(market: MarketContext, orderId: string) {
    return Promise.resolve(
      [...this.rows.values()]
        .filter((r) => r.market === market.marketId && r.orderId === orderId)
        .sort((a, b) => a.openedAt.epochMilliseconds - b.openedAt.epochMilliseconds)
        .map(strip),
    );
  }
  #ofOrders(market: MarketContext, query: OrdersDisputeQuery) {
    return [...this.rows.values()].filter(
      (r) =>
        r.market === market.marketId &&
        query.orderIds.includes(r.orderId) &&
        (query.statuses === null || query.statuses.includes(r.status)) &&
        (query.from === null || r.openedAt.epochMilliseconds >= query.from.epochMilliseconds) &&
        (query.to === null || r.openedAt.epochMilliseconds < query.to.epochMilliseconds),
    );
  }
  pageOfOrders(
    market: MarketContext,
    query: OrdersDisputeQuery,
    order: { readonly sort: OrdersDisputeSort; readonly direction: 'asc' | 'desc' },
    window: { readonly offset: number; readonly limit: number },
  ) {
    const sign = order.direction === 'asc' ? 1 : -1;
    const key = (r: DisputeRecord): number =>
      order.sort === 'amount'
        ? Number(r.amountMinor)
        : order.sort === 'due'
          ? (r.evidenceDueBy?.epochMilliseconds ?? Number.MAX_SAFE_INTEGER)
          : r.openedAt.epochMilliseconds;
    return Promise.resolve(
      this.#ofOrders(market, query)
        .map(strip)
        .sort((a, b) => sign * (key(a) - key(b) || (a.id < b.id ? -1 : 1)))
        .slice(window.offset, window.offset + window.limit),
    );
  }
  countOfOrders(market: MarketContext, query: OrdersDisputeQuery) {
    return Promise.resolve(this.#ofOrders(market, query).length);
  }
  findByRef(market: MarketContext, providerDisputeId: string) {
    const row = [...this.rows.values()].find(
      (r) => r.market === market.marketId && r.providerDisputeId === providerDisputeId,
    );
    return Promise.resolve(row === undefined ? null : strip(row));
  }
  insert(market: MarketContext, record: DisputeRecord) {
    if (
      [...this.rows.values()].some(
        (r) => r.market === market.marketId && r.providerDisputeId === record.providerDisputeId,
      )
    ) {
      return Promise.resolve('conflict' as const);
    }
    this.rows.set(`${market.marketId}/${record.id}`, { ...record, market: market.marketId });
    return Promise.resolve('inserted' as const);
  }
  update(
    market: MarketContext,
    id: string,
    expectedVersion: number,
    next: DisputeState,
    readAt: Temporal.Instant,
  ) {
    const key = `${market.marketId}/${id}`;
    const row = this.rows.get(key);
    if (
      row === undefined ||
      row.version !== expectedVersion ||
      row.lastReadAt.epochMilliseconds > readAt.epochMilliseconds
    ) {
      return Promise.resolve(false);
    }
    this.rows.set(key, {
      ...row,
      ...next,
      updatedAt: readAt,
      lastReadAt: readAt,
      version: expectedVersion + 1,
    });
    return Promise.resolve(true);
  }
  findMany(market: MarketContext, ids: readonly string[]) {
    return Promise.resolve(
      ids.flatMap((id) => {
        const row = this.rows.get(`${market.marketId}/${id}`);
        return row === undefined ? [] : [strip(row)];
      }),
    );
  }
}

const strip = (row: DisputeRecord & { readonly market: string }): DisputeRecord => {
  const { market, ...record } = row;
  void market;
  return record;
};

interface MemoryFeeRead extends FeeRead {
  readonly nextAttemptAt: Temporal.Instant;
  readonly readAt: Temporal.Instant | null;
}

/** `payments.fee_charges`, `fee_reads` and `fee_backfill` in memory, each keyed by Market. */
/** One keyset page of rows whose time is in `[from, to)`, as the stores read a day. */
function pageInWindow<R extends { readonly id: string }>(
  rows: readonly R[],
  at: (row: R) => Temporal.Instant | null,
  { from, to }: { readonly from: Temporal.Instant; readonly to: Temporal.Instant },
  after: { readonly at: Temporal.Instant; readonly id: string } | null,
  limit: number,
): R[] {
  const ms = (row: R) => at(row)?.epochMilliseconds ?? Number.NaN;
  return rows
    .filter((row) => ms(row) >= from.epochMilliseconds && ms(row) < to.epochMilliseconds)
    .sort((a, b) => ms(a) - ms(b) || (a.id < b.id ? -1 : 1))
    .filter(
      (row) =>
        after === null ||
        ms(row) > after.at.epochMilliseconds ||
        (ms(row) === after.at.epochMilliseconds && row.id > after.id),
    )
    .slice(0, limit);
}

export class MemoryFeeStore implements FeeStore {
  readonly reads = new Map<string, MemoryFeeRead>();
  readonly charges = new Map<string, FeeCharge>();
  readonly backfills = new Map<string, FeeBackfill>();
  #key = (market: MarketContext, subject: FeeSubject) =>
    `${market.marketId}/${subject.kind}/${subject.subjectId}`;
  #of<T>(map: ReadonlyMap<string, T>, market: MarketContext): T[] {
    return [...map].flatMap(([key, row]) => (key.startsWith(`${market.marketId}/`) ? [row] : []));
  }
  enqueue(market: MarketContext, reads: readonly NewFeeRead[], at: Temporal.Instant) {
    let added = 0;
    for (const read of reads) {
      const key = this.#key(market, read);
      if (this.reads.has(key)) continue;
      added += 1;
      this.reads.set(key, {
        ...read,
        state: read.providerRef === null ? 'failed' : 'pending',
        attempts: 0,
        nextAttemptAt: at,
        readAt: null,
      });
    }
    return Promise.resolve(added);
  }
  chargesNamed(
    market: MarketContext,
    {
      ids,
      providerRefs,
    }: { readonly ids: readonly string[]; readonly providerRefs: readonly string[] },
  ) {
    return Promise.resolve(
      this.#of(this.charges, market).filter(
        (charge) => ids.includes(charge.id) || providerRefs.includes(charge.providerBalanceTxnRef),
      ),
    );
  }
  chargesIn(
    market: MarketContext,
    window: { readonly from: Temporal.Instant; readonly to: Temporal.Instant },
    after: { readonly at: Temporal.Instant; readonly id: string } | null,
    limit: number,
  ) {
    return Promise.resolve(
      pageInWindow(this.#of(this.charges, market), (row) => row.chargedAt, window, after, limit),
    );
  }
  due(market: MarketContext, now: Temporal.Instant, limit: number) {
    return Promise.resolve(
      this.#of(this.reads, market)
        .filter(
          (r): r is MemoryFeeRead & DueFeeRead =>
            r.state === 'pending' && r.nextAttemptAt.epochMilliseconds <= now.epochMilliseconds,
        )
        .sort(
          (a, b) =>
            a.nextAttemptAt.epochMilliseconds - b.nextAttemptAt.epochMilliseconds ||
            (a.subjectId < b.subjectId ? -1 : 1),
        )
        .slice(0, limit),
    );
  }
  #update(market: MarketContext, subject: FeeSubject, change: Partial<MemoryFeeRead>) {
    const key = this.#key(market, subject);
    this.reads.set(key, { ...this.reads.get(key)!, ...change });
    return Promise.resolve(true);
  }
  claim(market: MarketContext, subject: FeeSubject, expected: number, next: Temporal.Instant) {
    const row = this.reads.get(this.#key(market, subject));
    if (row?.state !== 'pending' || row.attempts !== expected) return Promise.resolve(false);
    return this.#update(market, subject, { attempts: expected + 1, nextAttemptAt: next });
  }
  markRead(market: MarketContext, subject: FeeSubject, at: Temporal.Instant) {
    const row = this.reads.get(this.#key(market, subject));
    if (row === undefined || row.state === 'read') return Promise.resolve(false);
    return this.#update(market, subject, { state: 'read', readAt: at });
  }
  reopen(market: MarketContext, subject: FeeSubject, at: Temporal.Instant) {
    const row = this.reads.get(this.#key(market, subject));
    if (row?.state !== 'read') return Promise.resolve(false);
    return this.#update(market, subject, {
      state: 'pending',
      attempts: 0,
      nextAttemptAt: at,
      readAt: null,
    });
  }
  markFailed(market: MarketContext, subject: FeeSubject) {
    const row = this.reads.get(this.#key(market, subject));
    if (row?.state !== 'pending') return Promise.resolve(false);
    return this.#update(market, subject, { state: 'failed' });
  }
  insertCharge(market: MarketContext, charge: FeeCharge) {
    const key = `${market.marketId}/${charge.providerBalanceTxnRef}`;
    if (this.charges.has(key)) return Promise.resolve('duplicate' as const);
    this.charges.set(key, charge);
    return Promise.resolve('inserted' as const);
  }
  chargesOfOrders(market: MarketContext, orderIds: readonly string[]) {
    return Promise.resolve(
      this.#of(this.charges, market).filter((charge) => orderIds.includes(charge.orderId)),
    );
  }
  readsOfOrders(market: MarketContext, orderIds: readonly string[]): Promise<FeeRead[]> {
    return Promise.resolve(
      this.#of(this.reads, market).filter((read) => orderIds.includes(read.orderId)),
    );
  }
  findBackfill(market: MarketContext) {
    return Promise.resolve(this.backfills.get(market.marketId) ?? null);
  }
  startBackfill(
    market: MarketContext,
    previous: Temporal.Instant | null,
    window: { readonly from: Temporal.Instant | null; readonly to: Temporal.Instant },
  ) {
    const last = this.backfills.get(market.marketId);
    const mine =
      previous === null
        ? last === undefined
        : last !== undefined && last.finishedAt !== null && last.windowTo.equals(previous);
    if (mine) {
      this.backfills.set(market.marketId, {
        windowFrom: window.from,
        windowTo: window.to,
        after: null,
        finishedAt: null,
      });
    }
    return Promise.resolve(mine);
  }
  advanceBackfill(
    market: MarketContext,
    current: FeeBackfill,
    after: string | null,
    at: Temporal.Instant,
  ) {
    const last = this.backfills.get(market.marketId);
    if (last === undefined || last.finishedAt !== null || last.after !== current.after) {
      return Promise.resolve(false);
    }
    this.backfills.set(
      market.marketId,
      after === null ? { ...last, finishedAt: at } : { ...last, after },
    );
    return Promise.resolve(true);
  }
}

/** Collects payments events, each checked against its catalogue definition as the writer does. */
export class RecordingPaymentsOutbox implements OutboxWriter {
  readonly events: OutboxEvent[] = [];
  append(_context: CallContext, events: readonly OutboxEvent[]): Promise<void> {
    for (const event of events) {
      const definition = PAYMENTS_EVENTS.find((d) => d.type === event.type);
      if (definition === undefined) throw new Error(`outbox: unknown type ${event.type}`);
      const checked = encodePayload(definition.fields, event.payload, {
        isKnownPermissionKey: () => false,
      });
      if (!checked.ok) throw new Error(`outbox: ${JSON.stringify(checked.error)}`);
      this.events.push(event);
    }
    return Promise.resolve();
  }
}

/** The hash keys of the specs: version 1 and 2, as `PAYMENTS_EXTERNAL_ACCOUNT_HMAC_KEY_K<n>` would be. */
export const TEST_HMAC_KEYS = {
  1: 'k1-test-key-0123456789abcdefghijklmnopqrstuv',
  2: 'k2-test-key-0123456789abcdefghijklmnopqrstuv',
} as const;

export const testKeyring = (
  keys: Readonly<Record<number, string>> = TEST_HMAC_KEYS,
  current: number | null = 1,
) => new HmacExternalAccountKeyring(keys, current);

/** `payments.transfer_executions` in memory, with the guards of the database. */
export class MemoryTransferStore implements TransferStore {
  readonly rows = new Map<string, TransferRecord & { readonly market: string }>();
  private key = (market: MarketContext, instructionKey: string) =>
    `${market.marketId}/${instructionKey}`;
  findByKey(market: MarketContext, instructionKey: string) {
    const row = this.rows.get(this.key(market, instructionKey));
    return Promise.resolve(row === undefined ? null : stripMarket(row));
  }
  findById(market: MarketContext, id: string) {
    const row = [...this.rows.values()].find(
      (candidate) => candidate.market === market.marketId && candidate.id === id,
    );
    return Promise.resolve(row === undefined ? null : stripMarket(row));
  }
  /** The number of `findManyByKey` statements, to prove a batch is one. */
  manyReads = 0;
  findManyByKey(market: MarketContext, instructionKeys: readonly string[]) {
    this.manyReads += 1;
    return Promise.resolve(
      instructionKeys.flatMap((k) => {
        const row = this.rows.get(this.key(market, k));
        return row === undefined ? [] : [stripMarket(row)];
      }),
    );
  }
  findManyByProviderRef(market: MarketContext, providerRefs: readonly string[]) {
    return Promise.resolve(
      [...this.rows.values()]
        .filter(
          (row) =>
            row.market === market.marketId &&
            row.providerTransferRef !== null &&
            providerRefs.includes(row.providerTransferRef),
        )
        .map(stripMarket),
    );
  }
  executedIn(
    market: MarketContext,
    window: { readonly from: Temporal.Instant; readonly to: Temporal.Instant },
    after: { readonly at: Temporal.Instant; readonly id: string } | null,
    limit: number,
  ) {
    return Promise.resolve(
      pageInWindow(
        [...this.rows.values()].filter((row) => row.market === market.marketId).map(stripMarket),
        (row) => row.executedAt,
        window,
        after,
        limit,
      ),
    );
  }
  insert(market: MarketContext, record: TransferRecord) {
    const key = this.key(market, record.instructionKey);
    if (this.rows.has(key)) return Promise.resolve('conflict' as const);
    this.rows.set(key, { ...record, market: market.marketId });
    return Promise.resolve('inserted' as const);
  }
  insertTombstone(
    market: MarketContext,
    tombstone: { id: string; instructionKey: string; at: Temporal.Instant },
  ) {
    return this.insert(market, {
      id: tombstone.id,
      instructionKey: tombstone.instructionKey,
      sellerId: null,
      accountRef: null,
      amountMinor: null,
      currency: null,
      reference: null,
      state: 'abandoned',
      providerTransferRef: null,
      failureCode: null,
      reversedMinor: 0n,
      sendCount: 0,
      leaseUntil: null,
      abandonedAt: tombstone.at,
      fenceBreachedAt: null,
      executedAt: null,
      createdAt: tombstone.at,
      updatedAt: tombstone.at,
      version: 1,
    });
  }
  change(
    market: MarketContext,
    id: string,
    from: { state: TransferState; version: number },
    change: TransferChange,
    at: Temporal.Instant,
  ) {
    const row = [...this.rows.values()].find((r) => r.market === market.marketId && r.id === id);
    if (row === undefined || row.state !== from.state || row.version !== from.version) {
      return Promise.resolve(false);
    }
    this.rows.set(this.key(market, row.instructionKey), {
      ...row,
      state: change.state,
      providerTransferRef: change.providerTransferRef ?? row.providerTransferRef,
      failureCode: change.failureCode ?? row.failureCode,
      executedAt: change.executedAt ?? row.executedAt,
      abandonedAt: change.abandonedAt ?? row.abandonedAt,
      fenceBreachedAt: change.fenceBreachedAt ?? row.fenceBreachedAt,
      reversedMinor: change.reversedMinor ?? row.reversedMinor,
      updatedAt: at,
      version: row.version + 1,
    });
    return Promise.resolve(true);
  }
  sendingPastLease(market: MarketContext, now: Temporal.Instant, limit: number) {
    return Promise.resolve(
      [...this.rows.values()]
        .filter(
          (r) =>
            r.market === market.marketId &&
            r.state === 'sending' &&
            r.leaseUntil !== null &&
            r.leaseUntil.epochMilliseconds <= now.epochMilliseconds,
        )
        .slice(0, limit)
        .map(stripMarket),
    );
  }
  executedTotal(
    market: MarketContext,
    currency: string,
    from: Temporal.Instant,
    to: Temporal.Instant,
  ) {
    return Promise.resolve(
      [...this.rows.values()]
        .filter(
          (r) =>
            r.market === market.marketId &&
            r.state === 'executed' &&
            r.currency === currency &&
            r.executedAt !== null &&
            r.executedAt.epochMilliseconds >= from.epochMilliseconds &&
            r.executedAt.epochMilliseconds < to.epochMilliseconds,
        )
        .reduce((total, r) => total + (r.amountMinor ?? 0n), 0n),
    );
  }
}

/** `payments.transfer_permits` in memory: append only, the newest of a key counts. */
export class MemoryTransferPermitStore implements TransferPermitStore {
  readonly rows: (TransferPermit & { readonly market: string })[] = [];
  newestOf(market: MarketContext, instructionKey: string) {
    const row = this.rows.findLast(
      (permit) => permit.market === market.marketId && permit.instructionKey === instructionKey,
    );
    return Promise.resolve(row ?? null);
  }
  insert(market: MarketContext, permit: TransferPermit) {
    if (permit.amountMinor <= permit.limitMinor) {
      throw new Error('transfer_permits: the amount is within the limit');
    }
    this.rows.push({ ...permit, market: market.marketId });
    return Promise.resolve();
  }
}

const stripMarket = (row: TransferRecord & { readonly market: string }): TransferRecord => {
  const { market, ...record } = row;
  void market;
  return record;
};

/** Stripe's transfers API: the answers are set by the spec, every call is recorded. */
export class FakeTransferGateway implements StripeTransferGateway {
  isAvailable = true;
  readonly creates: {
    destination: string;
    amountMinor: bigint;
    currency: string;
    transferGroup: string;
    key: string;
    payoutId: string;
    marketId: string;
  }[] = [];
  readonly lists: string[] = [];
  readonly reads: string[] = [];
  createAnswer: TransferCreateAnswer = { kind: 'created', ref: 'tr_test_0001' };
  listAnswer: Result<readonly TransferSnapshot[], TransferReadFailure> = ok([]);
  readAnswer: Result<TransferSnapshot, TransferReadFailure> = err({
    code: 'payment.provider-unavailable',
  });
  available() {
    return this.isAvailable;
  }
  createTransfer(request: FakeTransferGateway['creates'][number]) {
    this.creates.push({ ...request });
    return Promise.resolve(this.createAnswer);
  }
  listTransfersByGroup(group: string) {
    this.lists.push(group);
    return Promise.resolve(this.listAnswer);
  }
  readTransfer(transferId: string) {
    this.reads.push(transferId);
    return Promise.resolve(this.readAnswer);
  }
  readonly balances: string[] = [];
  balanceAnswer: Result<PlatformBalance, TransferReadFailure> = err({
    code: 'payment.provider-unavailable',
  });
  readBalance(currency: string) {
    this.balances.push(currency);
    return Promise.resolve(this.balanceAnswer);
  }
}
