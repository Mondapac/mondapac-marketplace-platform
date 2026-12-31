import { Logger } from '@nestjs/common';
import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { AccessDenied } from '../../../platform/authz';
import type { OrderPaymentRef } from '../../ordering';
import { FeeCharged } from '../domain/events';
import { feeRetrySeconds, MAX_REFUSED_FEE_READS, type FeeKind } from '../domain/fee-charge';
import type { PaymentsDependencies } from './payments-dependencies';
import type { DueFeeRead, FeeBackfill } from './ports/fee-store';
import type { BalanceTransactionFee } from './ports/stripe-intent-reader';

// Stripe's fees (net revenue PR 1.3; payments.md 4.10). The worker reads them after the money was
// captured, never the checkout. `ordering.order-paid.v1` queues a payment, a withdrawal queues its
// dispute, and a pass over ordering's captured payments queues the history and what an event missed.

/** Fees read per run, one Stripe call each: with a run every 30 s at most 3,000 an hour. */
export const FEE_READ_BATCH = 25;
/** A run starts no new Stripe call after this long. */
export const FEE_READ_RUN_SECONDS = 45;
/** Captured payments one page queues, and pages per run: with a run every 5 min 2,400 an hour. */
export const FEE_BACKFILL_PAGE = 100;
export const FEE_BACKFILL_PAGES = 2;
/** A finished pass is followed by the next one a day later, over the days since and one more. */
const PASS_EVERY_HOURS = 24;
const PASS_OVERLAP_HOURS = 24;

const JOB = 'payments.read-fees';
const logger = new Logger('ReadFees');

const secondsAfter = (at: Temporal.Instant, seconds: number): Temporal.Instant =>
  at.add(Temporal.Duration.from({ seconds }));

/**
 * Stores the fees of one subject, each once by its balance transaction with one
 * `payments.fee-charged.v1`, and marks the subject read. Runs inside the caller's unit. A fee of
 * zero is no fee. Returns how many are new.
 */
async function recordFees(
  deps: PaymentsDependencies,
  context: CallContext,
  subject: { readonly kind: FeeKind; readonly subjectId: string; readonly orderId: string },
  fees: readonly BalanceTransactionFee[],
  at: Temporal.Instant,
): Promise<number> {
  let recorded = 0;
  for (const fee of fees) {
    if (fee.amount === 0n) continue;
    const id = deps.ids.next<'FeeCharge'>();
    const disputeId = subject.kind === 'dispute' ? (subject.subjectId as Id<'Dispute'>) : null;
    const stored = await deps.fees.insertCharge(context.market, {
      id,
      kind: subject.kind,
      orderId: subject.orderId,
      disputeId,
      amountMinor: fee.amount,
      taxMinor: fee.tax,
      currency: fee.currency.toUpperCase(),
      providerBalanceTxnRef: fee.ref,
      chargedAt: fee.createdAt,
      recordedAt: at,
    });
    if (stored === 'duplicate') continue;
    recorded += 1;
    await deps.outbox.append(context, [
      FeeCharged.record({
        aggregateId: id,
        aggregateVersion: 1,
        occurredAt: at,
        payload: {
          feeChargeId: id,
          kind: subject.kind,
          orderId: subject.orderId as Id<'Order'>,
          disputeId,
        },
      }),
    ]);
  }
  await deps.fees.markRead(context.market, subject, at);
  return recorded;
}

/**
 * The fees of a dispute that withdrew money, in the unit that stores the dispute. Fees that could
 * not be understood (`fees` null) are queued, again when they were read before: the worker reads the
 * dispute, and the order's fees do not count as complete until then.
 */
export async function recordDisputeFees(
  deps: PaymentsDependencies,
  context: CallContext,
  dispute: { readonly id: string; readonly orderId: string; readonly providerDisputeId: string },
  fees: readonly BalanceTransactionFee[] | null,
  at: Temporal.Instant,
): Promise<void> {
  const subject = { kind: 'dispute' as const, subjectId: dispute.id, orderId: dispute.orderId };
  await deps.fees.enqueue(
    context.market,
    [{ ...subject, providerRef: dispute.providerDisputeId }],
    at,
  );
  if (fees === null) await deps.fees.reopen(context.market, subject, at);
  else await recordFees(deps, context, subject, fees, at);
}

export type EnqueueFeeReadFailure =
  | AccessDenied
  | { readonly code: 'validation.failed' }
  | { readonly code: 'ordering.order-not-found' };

/** Queues the processing fee of a paid order; repeat-safe, one row per order. */
export async function enqueueOrderFee(
  deps: PaymentsDependencies,
  context: CallContext,
  orderId: string,
): Promise<Result<void, EnqueueFeeReadFailure>> {
  const ref = await deps.ordering.orderPaymentRef(context, orderId);
  if (!ref.ok) return ref;
  return deps.unitOfWork.run<void, never>(context.market, async () => {
    await enqueuePayments(deps, context, [ref.value], deps.clock.now());
    return ok(undefined);
  });
}

/**
 * Queues the processing fees of paid orders, inside the caller's unit. An order that store credit
 * paid in full has nothing to read: its fee is known to be none at once. Returns how many are new.
 */
async function enqueuePayments(
  deps: PaymentsDependencies,
  context: CallContext,
  payments: readonly OrderPaymentRef[],
  at: Temporal.Instant,
): Promise<number> {
  const subjects = payments.map(({ orderId, paymentIntentId, withoutCard }) => ({
    kind: 'payment-processing' as const,
    subjectId: orderId,
    orderId,
    providerRef: paymentIntentId,
    withoutCard,
  }));
  const added = await deps.fees.enqueue(context.market, subjects, at);
  for (const subject of subjects) {
    if (subject.withoutCard) await deps.fees.markRead(context.market, subject, at);
  }
  return added;
}

export interface ReadFeesSummary {
  /** Subjects whose fee is known now, and the fees stored for them. */
  readonly read: number;
  readonly charges: number;
  /** Left for a later run: Stripe did not answer, refused, or has no transaction yet. */
  readonly retried: number;
  readonly threw: number;
  /** Given up in this run; the fee of these orders stays unknown. */
  readonly failed: readonly { readonly kind: FeeKind; readonly subjectId: string }[];
}

type FeeAnswer =
  | { readonly kind: 'fees'; readonly fees: readonly BalanceTransactionFee[] }
  | { readonly kind: 'not-yet' }
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'refused' };

/** Asks Stripe for one subject; what it returns must be about this order, Market and mode. */
async function askStripe(
  deps: PaymentsDependencies,
  context: CallContext,
  due: DueFeeRead,
): Promise<FeeAnswer> {
  const { marketId } = context.market;
  if (due.kind === 'payment-processing') {
    const answer = await deps.reader.readPaymentFee(due.providerRef);
    if (!answer.ok) return failureOf(answer.error.code);
    const payment = answer.value;
    if (
      payment.id !== due.providerRef ||
      payment.livemode !== deps.liveMode ||
      payment.metadataMarketId !== marketId ||
      payment.metadataOrderId !== due.orderId
    ) {
      return { kind: 'refused' };
    }
    return payment.fee === null ? { kind: 'not-yet' } : { kind: 'fees', fees: [payment.fee] };
  }
  const answer = await deps.disputeReader.readDispute(due.providerRef);
  if (!answer.ok) return failureOf(answer.error.code);
  const dispute = answer.value;
  if (
    dispute.id !== due.providerRef ||
    dispute.livemode !== deps.liveMode ||
    dispute.paymentIntent?.metadataMarketId !== marketId ||
    dispute.paymentIntent.metadataOrderId !== due.orderId ||
    dispute.fees === null
  ) {
    return { kind: 'refused' };
  }
  return { kind: 'fees', fees: dispute.fees };
}

const failureOf = (code: string): FeeAnswer =>
  code === 'payment.provider-unavailable' ? { kind: 'unavailable' } : { kind: 'refused' };

/**
 * `read-fees`: the queued fees of this Market that are due, one at a time. An attempt is taken in
 * a unit of its own before Stripe is called, so a read that throws only moves itself back. No
 * answer from Stripe ends the run (its limit, or an outage) and is tried for as long as it takes;
 * a missing balance transaction too; a definite refusal is `failed` after
 * {@link MAX_REFUSED_FEE_READS} attempts. No unit is open during a Stripe call.
 */
export async function readDueFees(
  deps: PaymentsDependencies,
  context: CallContext,
): Promise<Result<ReadFeesSummary, AccessDenied>> {
  const { market } = context;
  const stopAt = secondsAfter(deps.clock.now(), FEE_READ_RUN_SECONDS).epochMilliseconds;
  const due = await deps.unitOfWork.run<DueFeeRead[], never>(
    market,
    async () => ok(await deps.fees.due(market, deps.clock.now(), FEE_READ_BATCH)),
    { readOnly: true },
  );
  if (!due.ok) return due;
  let read = 0;
  let charges = 0;
  let retried = 0;
  let threw = 0;
  const failed: { kind: FeeKind; subjectId: string }[] = [];
  for (const item of due.value) {
    if (deps.clock.now().epochMilliseconds >= stopAt) break;
    const attempts = item.attempts + 1;
    const next = secondsAfter(deps.clock.now(), feeRetrySeconds(attempts));
    const claimed = await deps.unitOfWork.run<boolean, never>(market, async () =>
      ok(await deps.fees.claim(market, item, item.attempts, next)),
    );
    // Another run took this attempt.
    if (!claimed.ok || !claimed.value) continue;
    try {
      const answer = await askStripe(deps, context, item);
      if (answer.kind === 'fees') {
        const stored = await deps.unitOfWork.run<number, never>(market, async () =>
          ok(await recordFees(deps, context, item, answer.fees, deps.clock.now())),
        );
        if (stored.ok) charges += stored.value;
        read += 1;
      } else if (answer.kind === 'refused' && attempts >= MAX_REFUSED_FEE_READS) {
        const gaveUp = await deps.unitOfWork.run<boolean, never>(market, async () =>
          ok(await deps.fees.markFailed(market, item)),
        );
        if (gaveUp.ok && gaveUp.value) failed.push({ kind: item.kind, subjectId: item.subjectId });
      } else {
        retried += 1;
        if (answer.kind === 'unavailable') break;
      }
    } catch (error) {
      threw += 1;
      // Our ids and the error's name, code and frames only (the `err` serializer): no Stripe id.
      logger.error({
        msg: `${JOB}.threw`,
        kind: item.kind,
        subjectId: item.subjectId,
        attempts,
        marketId: market.marketId,
        correlationId: context.correlationId,
        err: error,
      });
    }
  }
  return ok({ read, charges, retried, threw, failed });
}

export interface BackfillFeesSummary {
  readonly pages: number;
  /** Payments and disputes queued that were not queued before. */
  readonly queued: number;
}

export type BackfillFeesFailure = AccessDenied | { readonly code: 'validation.failed' };

/** The pass to work on: the open one, the first one, or the next when a day has gone by. */
async function currentPass(
  deps: PaymentsDependencies,
  context: CallContext,
): Promise<FeeBackfill | null> {
  const { market } = context;
  const result = await deps.unitOfWork.run<FeeBackfill | null, never>(market, async () => {
    const now = deps.clock.now();
    const last = await deps.fees.findBackfill(market);
    if (last !== null && last.finishedAt === null) return ok(last);
    if (
      last !== null &&
      last.finishedAt !== null &&
      last.finishedAt.epochMilliseconds >
        now.subtract({ hours: PASS_EVERY_HOURS }).epochMilliseconds
    ) {
      return ok(null);
    }
    const window = {
      from: last === null ? null : last.windowTo.subtract({ hours: PASS_OVERLAP_HOURS }),
      to: now,
    };
    const started = await deps.fees.startBackfill(market, last?.windowTo ?? null, window, now);
    return ok(
      started ? { windowFrom: window.from, windowTo: now, after: null, finishedAt: null } : null,
    );
  });
  return result.ok ? result.value : null;
}

/** Queues every stored dispute that withdrew money, page by page. */
async function queueDisputes(deps: PaymentsDependencies, context: CallContext): Promise<number> {
  const { market } = context;
  let queued = 0;
  let after: string | null = null;
  do {
    const cursor: string | null = after;
    const page = await deps.unitOfWork.run<{ added: number; last: string | null }, never>(
      market,
      async () => {
        const rows = await deps.disputes.withdrawnAfter(market, cursor, FEE_BACKFILL_PAGE);
        const added = await deps.fees.enqueue(
          market,
          rows.map((row) => ({
            kind: 'dispute' as const,
            subjectId: row.id,
            orderId: row.orderId,
            providerRef: row.providerDisputeId,
          })),
          deps.clock.now(),
        );
        const full = rows.length === FEE_BACKFILL_PAGE;
        return ok({ added, last: full ? (rows.at(-1)?.id ?? null) : null });
      },
    );
    if (!page.ok) break;
    queued += page.value.added;
    after = page.value.last;
  } while (after !== null);
  return queued;
}

/**
 * `backfill-fees`: queues the next captured payments of the pass, at most
 * {@link FEE_BACKFILL_PAGES} pages, slower than the fees are read, so a long history never holds
 * up today's payments for long. Resumable: the page and the place of the pass are written in one
 * unit, and a subject is queued once whoever asks.
 */
export async function backfillFees(
  deps: PaymentsDependencies,
  context: CallContext,
): Promise<Result<BackfillFeesSummary, BackfillFeesFailure>> {
  const { market } = context;
  let pass = await currentPass(deps, context);
  if (pass === null) return ok({ pages: 0, queued: 0 });
  let queued = pass.after === null ? await queueDisputes(deps, context) : 0;
  let pages = 0;
  while (pass !== null && pages < FEE_BACKFILL_PAGES) {
    const current: FeeBackfill = pass;
    const page = await deps.ordering.capturedPayments(context, {
      window: { from: current.windowFrom, to: current.windowTo },
      after: current.after,
      limit: FEE_BACKFILL_PAGE,
    });
    if (!page.ok) return page;
    const moved = await deps.unitOfWork.run<number, { readonly code: 'conflict' }>(
      market,
      async () => {
        const now = deps.clock.now();
        const added = await enqueuePayments(deps, context, page.value.items, now);
        if (!(await deps.fees.advanceBackfill(market, current, page.value.next, now))) {
          return err({ code: 'conflict' });
        }
        return ok(added);
      },
    );
    // Another run moved the pass on: it is theirs.
    if (!moved.ok) break;
    pages += 1;
    queued += moved.value;
    pass = page.value.next === null ? null : { ...current, after: page.value.next };
  }
  return ok({ pages, queued });
}
