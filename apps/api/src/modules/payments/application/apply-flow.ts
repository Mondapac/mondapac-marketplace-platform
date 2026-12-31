import { Logger } from '@nestjs/common';
import { money, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';
import { StripeEventNotApplied } from '../../../platform/security-events/security-event-catalogue';
import type { PaymentFailure } from '../../ordering';
import { isDisputeEventType } from '../domain/dispute';
import { statusOf } from '../domain/connected-account';
import { ACCOUNT_LEFT_EVENT_TYPE } from '../domain/payout-change';
import { kindOfEvent } from '../domain/stripe-event-list';
import { isTransferEventType } from '../domain/transfer';
import { ownCardPaymentOrder } from './card-intent';
import { applyDisputeEvent } from './dispute-flow';
import { provesClosed } from './account-follow-up-flow';
import { storeAccountLeft, storeAccountRead } from './store-account-read';
import { applyTransferEvent } from './transfer-events';
import type { PaymentsDependencies } from './payments-dependencies';
import type { PaymentIntentSnapshot } from './ports/stripe-intent-reader';
import {
  isAccountEventType,
  isCardPaymentEventType,
  MAX_ATTEMPTS,
  type EventOutcome,
  type PendingEvent,
} from './ports/stripe-event-inbox';

/** Events applied per run; the next run takes the rest. */
export const APPLY_BATCH = 25;
const FIRST_RETRY_SECONDS = 10;
const LAST_RETRY_SECONDS = 3600;
/**
 * The least wait before an event taken by a run is due again: the scheduler's job lock is held for
 * as long, so a run that overlaps a slow one does not apply the same event at the same time.
 */
export const MIN_RETRY_SECONDS = 60;
const JOB = 'payments.apply-stripe-events';

const logger = new Logger('ApplyStripeEvents');

const CURRENCY = /^[a-z]{3}$/;

export interface ApplySummary {
  readonly applied: number;
  readonly retried: number;
  /** Events whose applying (or whose outcome's write) threw; each is logged and tried again. */
  readonly threw: number;
  /** Events that ended `rejected` or `failed`: ids and outcomes only, for the log. */
  readonly problems: readonly { readonly eventId: string; readonly outcome: EventOutcome }[];
}

export type ApplyFailure = AccessDenied;

/** The back-off after the n-th attempt: 10 s, doubling, at most an hour. */
export function retryDelaySeconds(attempts: number): number {
  return Math.min(LAST_RETRY_SECONDS, FIRST_RETRY_SECONDS * 2 ** Math.max(0, attempts - 1));
}

/** When the n-th attempt, taken now, may be tried again: the back-off, never under a minute. */
function nextAttemptAfter(now: Temporal.Instant, attempts: number): Temporal.Instant {
  const seconds = Math.max(MIN_RETRY_SECONDS, retryDelaySeconds(attempts));
  return now.add(Temporal.Duration.from({ seconds }));
}

export type Applied = EventOutcome | 'retry';

/** Maps ordering's answer: a temporary fault is a retry, any other refusal is final. */
function outcomeOf<T extends EventOutcome>(result: Result<T, PaymentFailure>): Applied {
  if (result.ok) return result.value;
  if (result.error.code === 'ordering.try-again') return 'retry';
  return result.error.code === 'access.denied' ? 'failed' : 'rejected';
}

/**
 * The account left the platform or was closed. Stripe is asked as well: it refuses to show an account
 * that is gone, and one it still shows must at least not be able to take payouts. An account it shows
 * as fit contradicts the event: tried again, and in the end left to an admin.
 */
async function applyAccountLeft(
  deps: PaymentsDependencies,
  context: CallContext,
  event: PendingEvent,
): Promise<Applied> {
  const { market } = context;
  const at = deps.clock.now();
  const read = await deps.connect.readAccount(event.objectId);
  if (!read.ok && read.error.code === 'payment.provider-unavailable') return 'retry';
  if (read.ok && statusOf(read.value, 'pending') === 'enabled') return 'retry';
  // A refused read alone does not say why. Without proof the account ends, but cannot be replaced.
  const closure = read.ok ? null : await deps.connect.closureOf(event.objectId);
  if (closure !== null && !closure.ok && closure.error.code === 'payment.provider-unavailable') {
    return 'retry';
  }
  const stored = await deps.unitOfWork.run<EventOutcome, { readonly code: 'conflict' }>(
    market,
    async () => {
      // By the account's id only. Every Market's endpoint gets the event of every account.
      const row = await deps.accounts.lockByRef(market, event.objectId, at);
      if (row === null) return ok('other-market');
      const closed = closure?.ok === true && provesClosed(closure.value, market, row.sellerId);
      const left = await storeAccountLeft(deps, context, row, at, closed, event.eventId);
      return left.ok ? ok('account-updated') : left;
    },
  );
  return stored.ok ? stored.value : 'retry';
}

/**
 * A connected-account event: the account is read again from Stripe and must carry this Market and
 * a seller that has this account stored (or, when the create call's answer was lost, a seller whose
 * row has no Stripe id yet, which then gets this one). Only what Stripe returns now is stored.
 */
async function applyAccountEvent(
  deps: PaymentsDependencies,
  context: CallContext,
  event: PendingEvent,
): Promise<Applied> {
  const market = context.market;
  if (event.type === ACCOUNT_LEFT_EVENT_TYPE) return applyAccountLeft(deps, context, event);
  const readAt = deps.clock.now();
  const read = await deps.connect.readAccount(event.objectId);
  if (!read.ok) return read.error.code === 'payment.provider-unavailable' ? 'retry' : 'rejected';
  const snapshot = read.value;
  const sellerId = snapshot.metadataSellerId;
  if (snapshot.id !== event.objectId || snapshot.metadataMarketId !== market.marketId) {
    return 'rejected';
  }
  if (sellerId === null) return 'rejected';
  const stored = await deps.unitOfWork.run<boolean, { readonly code: 'conflict' }>(
    market,
    async () => {
      let row = await deps.accounts.lockByRef(market, snapshot.id, readAt);
      if (row === null) {
        // A closed account that was replaced: whatever Stripe still says of it, the new one is untouched.
        if (await deps.accounts.isReplaced(market, snapshot.id)) return ok(false);
        const bySeller = await deps.accounts.find(market, sellerId);
        if (bySeller === null || bySeller.accountRef !== null) return ok(false);
        await deps.accounts.linkRef(market, sellerId, snapshot.id, readAt);
        row = await deps.accounts.findByRef(market, snapshot.id);
        if (row === null || row.sellerId !== sellerId) return ok(false);
      }
      if (row.sellerId !== sellerId) return ok(false);
      const kept = await storeAccountRead(deps, context, row, snapshot, readAt, {
        kind: 'webhook',
        eventId: event.eventId,
        type: event.type,
      });
      if (!kept.ok) return kept;
      return ok(true);
    },
  );
  if (!stored.ok) return 'retry';
  return stored.value ? 'account-updated' : 'rejected';
}

/**
 * A PaymentIntent event of a card payment made on the MondaPac page: the PaymentIntent is read
 * again from Stripe and must be one of this server's mode and Market, made by that flow, with an order
 * id; only what Stripe returns now is acted on, never the webhook payload. Ordering confirms or
 * cancels the order.
 */
async function applyCardPaymentEvent(
  deps: PaymentsDependencies,
  context: CallContext,
  event: PendingEvent,
  attempt: number,
): Promise<Applied> {
  const read = await deps.reader.readPaymentIntent(event.objectId);
  if (!read.ok) return read.error.code === 'payment.provider-unavailable' ? 'retry' : 'rejected';
  const intent = read.value;
  const orderId = ownCardPaymentOrder(intent, event.objectId, context.market, deps.liveMode);
  if (orderId === null) return 'rejected';
  switch (event.type) {
    case 'payment_intent.amount_capturable_updated':
      return confirmHeld(deps, context, intent, orderId, attempt);
    case 'payment_intent.payment_failed':
    case 'payment_intent.canceled':
      return cancelEmpty(deps, context, intent, orderId);
    default:
      return 'ignored';
  }
}

/** Has ordering confirm the order of a PaymentIntent, read now, that holds or took the money. */
export async function confirmHeld(
  deps: PaymentsDependencies,
  context: CallContext,
  intent: PaymentIntentSnapshot,
  orderId: string,
  attempt: number,
): Promise<Applied> {
  // Held: what can be captured. Already captured (a confirm that took the money and then
  // stopped, Hassan's finding): what was received, so ordering finds the same total and
  // finishes the confirmation instead of the order waiting with the money taken. Any other
  // state (cancelled since) is not a hold.
  const amount =
    intent.status === 'requires_capture'
      ? intent.amountCapturable
      : intent.status === 'succeeded'
        ? intent.amountReceived
        : null;
  if (amount === null) return 'ignored';
  if (!CURRENCY.test(intent.currency) || amount <= 0n) return 'rejected';
  return outcomeOf(
    await deps.ordering.confirmPayment(context, {
      orderId,
      paymentIntentId: intent.id,
      amount: money(amount, intent.currency.toUpperCase()),
      // Read from Stripe now: ordering voids a hold that is not an accepted card.
      card: { methodType: intent.paymentMethodType ?? '', brand: intent.cardBrand },
      captured: intent.status === 'succeeded',
      attempt,
    }),
  );
}

/** Has ordering cancel the order of a PaymentIntent, read now, that failed or was cancelled. */
export async function cancelEmpty(
  deps: PaymentsDependencies,
  context: CallContext,
  intent: PaymentIntentSnapshot,
  orderId: string,
): Promise<Applied> {
  // Only a PaymentIntent that really holds nothing: never one that holds or took the money.
  if (intent.status !== 'requires_payment_method' && intent.status !== 'canceled') {
    return 'ignored';
  }
  return outcomeOf(
    await deps.ordering.cancelPayment(context, { orderId, cause: 'payment-failed' }),
  );
}

/**
 * One stored event, by its kind; each kind reads its object again from Stripe and acts only on
 * what Stripe returns now, never on the webhook payload. A type no longer kept (a
 * `checkout.session.*` event stored before the hosted page was removed, hold-without-card PR5) is
 * logged and ignored, never retried: no order waits on one.
 */
async function applyOne(
  deps: PaymentsDependencies,
  context: CallContext,
  event: PendingEvent,
  attempt: number,
): Promise<Applied> {
  if (isAccountEventType(event.type)) {
    return applyAccountEvent(deps, context, event);
  }
  if (isDisputeEventType(event.type)) {
    return applyDisputeEvent(deps, context, event);
  }
  if (isTransferEventType(event.type)) {
    return applyTransferEvent(deps, context, event);
  }
  if (isCardPaymentEventType(event.type)) {
    return applyCardPaymentEvent(deps, context, event, attempt);
  }
  logger.warn({
    msg: `${JOB}.retired-type`,
    eventId: event.eventId,
    type: event.type as string,
    marketId: context.market.marketId,
    correlationId: context.correlationId,
  });
  return 'ignored';
}

/**
 * An event nobody applies any more tells the admins, in the unit that writes its outcome
 * (accounting 1.5): given up, or a card payment that was refused, because an order may then wait
 * with the money taken. The kind and the outcome only: the page Stripe events shows which one.
 */
async function alertNotApplied(
  deps: PaymentsDependencies,
  context: CallContext,
  event: PendingEvent,
  outcome: EventOutcome,
): Promise<void> {
  if (outcome !== 'failed' && !(outcome === 'rejected' && isCardPaymentEventType(event.type))) {
    return;
  }
  await deps.securityEvents.record(
    context,
    StripeEventNotApplied.event({ payload: { kind: kindOfEvent(event.type), outcome } }),
  );
}

/** The log line of an event whose applying, or whose outcome's write, threw. */
function logThrown(
  context: CallContext,
  event: PendingEvent,
  attempts: number,
  step: 'apply' | 'finish',
  error: unknown,
): void {
  // Ids and the error's name, code, SQLSTATE and frames only (the `err` serializer): never the
  // event's body, the error's message (a database error can quote column values) or order data.
  logger.error({
    msg: `${JOB}.threw`,
    step,
    eventId: event.eventId,
    type: event.type,
    attempts,
    marketId: context.market.marketId,
    correlationId: context.correlationId,
    err: error,
  });
}

/**
 * `apply-stripe-events`: the stored events of this Market that are due, oldest first, one at a
 * time, each on its own so that one event can never hold up the others (FE-20261125 per-event
 * error isolation). An event is first taken (`claim`, in a unit of its own: one more attempt, and
 * the next attempt set), then applied; an error it throws is logged and counts as a retry, never
 * as `rejected` or `ignored`. So an event that throws, or kills the process, only moves itself
 * back in the queue, and after {@link MAX_ATTEMPTS} it is marked `failed` (also without applying
 * it, when a run finds it already taken that many times). An admin may put a failed event back
 * (accounting 1.5): its tries are then counted from there. Ordering's confirm and cancel are
 * idempotent, so an event applied twice changes nothing the second time. Only a `claim` that
 * throws (the database is unreachable) stops the run, after logging the problems found so far.
 */
export async function applyStripeEvents(
  deps: PaymentsDependencies,
  context: CallContext,
): Promise<Result<ApplySummary, ApplyFailure>> {
  const market = context.market;
  const due = await deps.unitOfWork.run<PendingEvent[], never>(
    market,
    async () => ok(await deps.inbox.due(market, deps.clock.now(), APPLY_BATCH)),
    { readOnly: true },
  );
  if (!due.ok) return due;
  let applied = 0;
  let retried = 0;
  let threw = 0;
  const problems: { eventId: string; outcome: EventOutcome }[] = [];
  /** Writes the outcome of the attempt this run holds; false when it was not written. */
  const finish = async (event: PendingEvent, outcome: EventOutcome, attempts: number) => {
    try {
      const done = await deps.unitOfWork.run<boolean, never>(market, async () => {
        const at = deps.clock.now();
        const written = await deps.inbox.finish(market, event.eventId, outcome, at, attempts);
        if (written) await alertNotApplied(deps, context, event, outcome);
        return ok(written);
      });
      return done.ok && done.value;
    } catch (error) {
      // Tried again after its delay; ordering is idempotent, so the outcome stays the same.
      threw += 1;
      logThrown(context, event, attempts, 'finish', error);
      return false;
    }
  };
  for (const event of due.value) {
    // The attempts of this round only; `attempts` itself keeps growing, as the runs' fence.
    const triesBefore = event.attempts - event.attemptsBase;
    if (triesBefore >= MAX_ATTEMPTS) {
      // Taken that many times and never finished: it stopped every attempt half-way.
      if (await finish(event, 'failed', event.attempts)) {
        applied += 1;
        problems.push({ eventId: event.eventId, outcome: 'failed' });
      }
      continue;
    }
    const attempts = event.attempts + 1;
    const tries = triesBefore + 1;
    let claimed: boolean;
    try {
      const taken = await deps.unitOfWork.run<boolean, never>(market, async () =>
        ok(
          await deps.inbox.claim(
            market,
            event.eventId,
            event.attempts,
            nextAttemptAfter(deps.clock.now(), tries),
          ),
        ),
      );
      claimed = taken.ok && taken.value;
    } catch (error) {
      // The database cannot be written: no event can be taken, so the run stops and the
      // scheduler logs it. What this run found already is logged first, so it is not lost.
      for (const problem of problems) {
        logger.error({
          msg: `${JOB}.${problem.outcome}`,
          marketId: market.marketId,
          correlationId: context.correlationId,
          ...problem,
        });
      }
      throw error;
    }
    // Another run took this attempt (or finished the event): it is theirs.
    if (!claimed) continue;
    let result: Applied;
    try {
      result = await applyOne(deps, context, event, tries);
    } catch (error) {
      threw += 1;
      logThrown(context, event, attempts, 'apply', error);
      result = 'retry';
    }
    const outcome: Applied = result === 'retry' && tries >= MAX_ATTEMPTS ? 'failed' : result;
    if (outcome === 'retry') {
      // Its next attempt was set when it was taken.
      retried += 1;
      continue;
    }
    if (!(await finish(event, outcome, attempts))) continue;
    applied += 1;
    if (outcome === 'rejected' || outcome === 'failed') {
      problems.push({ eventId: event.eventId, outcome });
    }
  }
  return ok({ applied, retried, threw, problems });
}
