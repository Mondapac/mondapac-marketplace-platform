import { Logger } from '@nestjs/common';
import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { EventDelivery } from '../../../platform/events/event-delivery';
import { PayoutAlert } from '../../../platform/security-events/security-event-catalogue';
import { BALANCE_TOO_LOW, moveTo, owesInvoice, type Payout } from '../domain/payout';
import type { PayoutDependencies } from './payout-dependencies';
import {
  alertFailure,
  MAX_UNRECORDED_FAILURES,
  PayoutFailuresUnrecordedError,
  type FailureCounts,
} from './payout-failures';
import { coversInstructing } from './payout-funding';
import { alertTransferUnmatched, applyUnownedTransfer } from './late-transfer-flow';
import { askAboutFenced, sendWithRecheck } from './payout-run-flow';
import { followSplit, reopenSlot, type Stale } from './split-flow';
import type { TransferLookup } from './ports/payout-gateways';
import type { VoidedPart } from './ports/payout.repository';
import type { TransferEventFailure, TransferEventOutcome } from './transfer-event';

// Settling the payouts payments has been asked to pay (package 6d; G2 3.6, 11). The money left
// the platform when payments created the transfer; what is left to learn is whether it was ever
// created (INSTRUCTING), and whether it arrived (INSTRUCTED). payments never re-sends: an unknown
// answer is asked again by key, and after `transferSendTimeout` the key is fenced with
// `abandonTransfer`; a fenced key waits out a quarantine and is asked once more before the payout
// is closed as NOT_SENT. The event `payments.transfer-changed.v1` is only a trigger: the state is
// read by key.
//
// An error at one payout never stops the pass: it is logged, an admin is alerted (`reconcile-failed`)
// and the others are settled. The payout keeps its state and is asked about again in the next pass,
// always under the same key.

const logger = new Logger('CommissionPayoutsReconcile');

const BATCH_SIZE = 100;
/** The least time between the fence and the second `abandonTransfer` (design 3.6, HP-4 fix 5). */
export const TRANSFER_ABANDON_QUARANTINE = Temporal.Duration.from({ minutes: 15 });
/** `transferSendTimeout` is at least twice payments' send lease (HP-4 fix 3). */
const SEND_TIMEOUT_LEASES = 2;
/** The cadence of the job; an alert is raised in the pass whose window contains its instant. */
export const RECONCILE_INTERVAL = Temporal.Duration.from({ minutes: 5 });
/** A part sent this long ago and not reported paid keeps the parts after it: an alert every day. */
export const PART_ALERT_AFTER = Temporal.Duration.from({ hours: 24 });
/**
 * A payout that cannot be settled is alerted about in one pass of each hour since its last change of
 * state; in the other passes the job is reported as failed.
 */
const FAILURE_ALERT_EVERY = Temporal.Duration.from({ hours: 1 });
/** For how long after it was voided the key of a part above the limit is looked at. */
const FENCE_LOOK_BACK = Temporal.Duration.from({ hours: 7 * 24 });

export interface ReconcileSummary {
  readonly asked: number;
  readonly paid: number;
  readonly failed: number;
  readonly instructed: number;
  readonly notSent: number;
  readonly fenced: number;
  readonly waiting: number;
  /** Payouts this pass could not settle because of an error. */
  readonly errors: number;
}

class Counts implements FailureCounts {
  asked = 0;
  paid = 0;
  failed = 0;
  instructed = 0;
  notSent = 0;
  fenced = 0;
  waiting = 0;
  errors = 0;
  /** Stripe refused for lack of balance: no other first call is made in this pass. */
  balanceTooLow = false;
  failureAlerts = 0;
  unrecorded = 0;
  /** Errors this pass raised no alert about: the job is reported as failed. */
  unalerted = 0;
}

type Settlement =
  | { readonly kind: 'executed'; readonly transferExecutionId: string }
  | { readonly kind: 'failed'; readonly transferExecutionId: string | null }
  | { readonly kind: 'sent'; readonly transferExecutionId: string }
  | { readonly kind: 'not-sent'; readonly code: string }
  | { readonly kind: 'fenced' };

/**
 * Applies what is now known about a payout's transfer, inside the caller's open unit and under the
 * seller's cursor lock. Answers the state the payout ended in, or `stale` when it moved meanwhile.
 */
async function settleInUnit(
  deps: PayoutDependencies,
  context: CallContext,
  payoutId: Id<'Payout'>,
  settlement: Settlement,
  now: Temporal.Instant,
): Promise<Result<Payout['state'], Stale>> {
  const { market } = context;
  const first = await deps.payouts.find(market, payoutId);
  if (first === null) return err({ code: 'stale' } as const);
  const locked = await deps.cursors.lock(market, first.sellerId);
  const current = await deps.payouts.find(market, payoutId);
  if (locked === null || current === null) return err({ code: 'stale' } as const);

  let payout = current;
  const step = async (next: Payout): Promise<boolean> => {
    if (!(await deps.payouts.change(market, payout, next))) return false;
    if (owesInvoice(next)) await deps.documents.oweInvoice(market, next, now);
    payout = next;
    return (await followSplit(deps, context, next, now)).ok;
  };
  switch (settlement.kind) {
    case 'executed':
    case 'failed':
    case 'sent': {
      if (payout.state === 'instructing') {
        const id = settlement.transferExecutionId;
        if (id === null) return err({ code: 'stale' } as const);
        if (!(await step(moveTo(payout, 'instructed', now, { transferExecutionId: id })))) {
          return err({ code: 'stale' } as const);
        }
      }
      if (payout.state === 'instructed' && settlement.kind === 'executed') {
        if (!(await step(moveTo(payout, 'paid', now)))) return err({ code: 'stale' } as const);
      } else if (payout.state === 'instructed' && settlement.kind === 'failed') {
        if (!(await step(moveTo(payout, 'failed', now, { outcomeCode: 'transfer-failed' })))) {
          return err({ code: 'stale' } as const);
        }
      }
      return ok(payout.state);
    }
    case 'not-sent': {
      if (payout.state !== 'instructing') return ok(payout.state);
      if (!(await step(moveTo(payout, 'not-sent', now, { outcomeCode: settlement.code })))) {
        return err({ code: 'stale' } as const);
      }
      await reopenSlot(deps, market, payout, now);
      return ok(payout.state);
    }
    case 'fenced': {
      // The key is fenced at payments; the payout stays INSTRUCTING and its items stay taken
      // until the quarantine pass closes it.
      if (payout.state !== 'instructing' || payout.abandonedAt !== null) return ok(payout.state);
      const next: Payout = {
        ...payout,
        abandonedAt: now,
        version: payout.version + 1,
      };
      if (!(await step(next))) return err({ code: 'stale' } as const);
      return ok(payout.state);
    }
  }
}

async function settle(
  deps: PayoutDependencies,
  context: CallContext,
  payout: Payout,
  settlement: Settlement,
): Promise<Payout['state'] | null> {
  const now = deps.clock.now();
  const done = await deps.unitOfWork.run(context.market, () =>
    settleInUnit(deps, context, payout.id, settlement, now),
  );
  return done.ok ? done.value : null;
}

/** `commission-payouts.reconcile-instructions`: one pass of the 5-minute job for the context's Market. */
export async function reconcileInstructions(
  deps: PayoutDependencies,
  context: CallContext,
): Promise<Result<ReconcileSummary, never>> {
  const market = context.market;
  const counts = new Counts();
  const limits = deps.payoutPolicy.limits(market);
  if (limits === null) return ok(summaryOf(counts));
  const sendTimeout = Temporal.Duration.from({
    seconds: SEND_TIMEOUT_LEASES * limits.sendLeaseSeconds,
  });

  await fenceVoidedPermits(deps, context, counts);
  await settleOpen(deps, context, counts, sendTimeout);

  const summary = summaryOf(counts);
  if (summary.asked > 0) {
    logger.log({
      msg: 'commission-payouts.reconcile-instructions',
      marketId: market.marketId,
      correlationId: context.correlationId,
      ...summary,
    });
  }
  const silent = counts.unrecorded + counts.unalerted;
  if (silent > 0) throw new PayoutFailuresUnrecordedError(silent);
  return ok(summary);
}

/** Settles the open payouts one by one with what payments says about their keys. */
async function settleOpen(
  deps: PayoutDependencies,
  context: CallContext,
  counts: Counts,
  sendTimeout: Temporal.Duration,
): Promise<void> {
  const market = context.market;

  const open = await deps.unitOfWork.run(
    market,
    async () =>
      ok(await deps.payouts.listByState(market, ['instructing', 'instructed'], BATCH_SIZE)),
    { readOnly: true },
  );
  if (!open.ok || open.value.length === 0) return;
  // Before payments is asked: a part also waits while payments does not answer.
  for (const payout of open.value) {
    try {
      await alertWaitingPart(deps, context, payout);
    } catch (error) {
      // Only the alert failed: the payout itself is still settled below.
      counts.unalerted += 1;
      logFailure(context, 'commission-payouts.reconcile.waiting-alert-failed', payout.id, error);
    }
  }
  const lookups = await deps.payments.lookup(
    context,
    open.value.map((payout) => payout.id),
  );
  if (lookups === 'unavailable') {
    counts.waiting += open.value.length;
    return;
  }
  const byKey = new Map(lookups.map((lookup) => [lookup.instructionKey, lookup]));
  // Read at most once in a pass, and only when a first call is to be made here.
  let covered: Promise<boolean> | null = null;
  const covers = async () =>
    !counts.balanceTooLow && (await (covered ??= coversInstructing(deps, context)));
  counts.asked = open.value.length;

  for (const payout of open.value) {
    const lookup = byKey.get(payout.id);
    if (lookup === undefined) {
      counts.waiting += 1;
      continue;
    }
    try {
      await reconcileOne(deps, context, payout, lookup, sendTimeout, covers, counts);
    } catch (error) {
      await recordFailure(deps, context, counts, payout, error);
    }
    if (counts.unrecorded >= MAX_UNRECORDED_FAILURES) return;
  }
}

const logFailure = (context: CallContext, msg: string, payoutId: string | null, err: unknown) =>
  logger.error({
    msg,
    marketId: context.market.marketId,
    correlationId: context.correlationId,
    payoutId,
    err,
  });

/** Logs what stopped one payout and alerts an admin, once an hour while it lasts. Never throws. */
async function recordFailure(
  deps: PayoutDependencies,
  context: CallContext,
  counts: Counts,
  payout: Payout,
  error: unknown,
): Promise<void> {
  counts.errors += 1;
  logFailure(context, 'commission-payouts.reconcile.payout-failed', payout.id, error);
  const waited = deps.clock.now().epochMilliseconds - payout.stateChangedAt.epochMilliseconds;
  const since = waited % FAILURE_ALERT_EVERY.total('milliseconds');
  const attempted =
    since < RECONCILE_INTERVAL.total('milliseconds') &&
    (await alertFailure(deps, context, logger, counts, {
      sellerId: payout.sellerId,
      payoutId: payout.id,
      reason: 'reconcile-failed',
    }));
  if (!attempted) counts.unalerted += 1;
}

/**
 * A part above the limit may hold an admin's permit at payments. When it is voided its key is given
 * up there, so no transfer can ever be made with that permit. Asked again in each pass until
 * payments has answered. An error at one key leaves the others, and never keeps the open payouts
 * from being settled.
 */
async function fenceVoidedPermits(
  deps: PayoutDependencies,
  context: CallContext,
  counts: Counts,
): Promise<void> {
  try {
    await fencePages(deps, context, counts);
  } catch (error) {
    counts.unalerted += 1;
    logFailure(context, 'commission-payouts.reconcile.fence-failed', null, error);
  }
}

async function fencePages(
  deps: PayoutDependencies,
  context: CallContext,
  counts: Counts,
): Promise<void> {
  const market = context.market;
  const since = deps.clock.now().subtract(FENCE_LOOK_BACK);
  const read = (after: VoidedPart | null) =>
    deps.unitOfWork.run<readonly VoidedPart[], never>(
      market,
      async () => ok(await deps.payouts.listVoidedParts(market, since, after, BATCH_SIZE)),
      { readOnly: true },
    );
  let page = await read(null);
  for (;;) {
    if (!page.ok) return;
    const keys = page.value.filter((part) => part.aboveLimit).map((part) => part.payoutId);
    const lookups = keys.length === 0 ? [] : await deps.payments.lookup(context, keys);
    if (lookups === 'unavailable') return;
    for (const lookup of lookups) {
      if (lookup.state !== 'none') continue;
      try {
        await deps.payments.abandon(context, lookup.instructionKey);
      } catch (error) {
        counts.unalerted += 1;
        const key = lookup.instructionKey;
        logFailure(context, 'commission-payouts.reconcile.fence-failed', key, error);
      }
    }
    if (page.value.length < BATCH_SIZE) return;
    page = await read(page.value.at(-1)!);
  }
}

/**
 * Later parts wait until this one is reported paid. After a day a person looks, and each day after
 * it again, so an alert that a missed pass did not raise comes a day later.
 */
async function alertWaitingPart(
  deps: PayoutDependencies,
  context: CallContext,
  payout: Payout,
): Promise<void> {
  if (payout.state !== 'instructed' || payout.split === null) return;
  if (payout.split.partNo === payout.split.partCount) return;
  const waited = deps.clock.now().epochMilliseconds - payout.stateChangedAt.epochMilliseconds;
  const period = PART_ALERT_AFTER.total('milliseconds');
  if (waited < period || waited % period >= RECONCILE_INTERVAL.total('milliseconds')) return;
  await deps.unitOfWork.run<true, never>(context.market, async () => {
    await deps.securityEvents.record(
      context,
      PayoutAlert.event({ payload: { sellerId: payout.sellerId, reason: 'part-waiting' } }),
    );
    return ok(true as const);
  });
}

const summaryOf = (counts: Counts): ReconcileSummary => ({
  asked: counts.asked,
  paid: counts.paid,
  failed: counts.failed,
  instructed: counts.instructed,
  notSent: counts.notSent,
  fenced: counts.fenced,
  waiting: counts.waiting,
  errors: counts.errors,
});

/**
 * Whether the transfer payments holds under the payout's key is the payout's own: the same amount
 * and currency. A record under the key with another amount (after `idempotency.key-reused`, say)
 * settles nothing (N-3).
 */
export const transferMatches = (payout: Payout, lookup: TransferLookup): boolean =>
  lookup.amountMinor === payout.transfer && lookup.currency === payout.currency;

async function raiseUnmatched(
  deps: PayoutDependencies,
  context: CallContext,
  payout: Payout,
): Promise<void> {
  await deps.unitOfWork.run<true, never>(context.market, async () => {
    await deps.securityEvents.record(
      context,
      PayoutAlert.event({ payload: { sellerId: payout.sellerId, reason: 'transfer-unmatched' } }),
    );
    return ok(true as const);
  });
}

async function reconcileOne(
  deps: PayoutDependencies,
  context: CallContext,
  payout: Payout,
  lookup: TransferLookup,
  sendTimeout: Temporal.Duration,
  covers: () => Promise<boolean>,
  counts: Counts,
): Promise<void> {
  const now = deps.clock.now();
  const executionId = lookup.transferExecutionId;
  if (
    (lookup.state === 'executed' || lookup.state === 'failed') &&
    !transferMatches(payout, lookup)
  ) {
    // Not this payout's transfer: nothing changes, a person looks.
    await raiseUnmatched(deps, context, payout);
    counts.waiting += 1;
    return;
  }
  if (lookup.state === 'executed' && executionId !== null) {
    const state = await settle(deps, context, payout, {
      kind: 'executed',
      transferExecutionId: executionId,
    });
    if (state === 'paid') counts.paid += 1;
    return;
  }
  if (lookup.state === 'failed') {
    const state = await settle(deps, context, payout, {
      kind: 'failed',
      transferExecutionId: executionId ?? payout.transferExecutionId,
    });
    if (state === 'failed') counts.failed += 1;
    return;
  }
  if (payout.state !== 'instructing') {
    counts.waiting += 1;
    return;
  }
  if (lookup.state === 'refused') {
    const state = await settle(deps, context, payout, {
      kind: 'not-sent',
      code: lookup.balanceTooLow === true ? BALANCE_TOO_LOW : 'transfer-refused',
    });
    if (state === 'not-sent') counts.notSent += 1;
    if (lookup.balanceTooLow === true) counts.balanceTooLow = true;
    return;
  }
  const since = payout.instructingAt ?? payout.stateChangedAt;
  const timedOut = Temporal.Instant.compare(since.add(sendTimeout), now) <= 0;

  // A fenced key waits out the quarantine, then is asked once more.
  if (payout.abandonedAt !== null || lookup.state === 'abandoned') {
    if (payout.abandonedAt === null) {
      await settle(deps, context, payout, { kind: 'fenced' });
      counts.fenced += 1;
      return;
    }
    if (Temporal.Instant.compare(payout.abandonedAt.add(TRANSFER_ABANDON_QUARANTINE), now) > 0) {
      counts.waiting += 1;
      return;
    }
    const answer = await deps.payments.abandon(context, payout.id);
    if (answer === 'unavailable' || answer.kind === 'in-flight' || answer.kind === 'abandoned') {
      counts.waiting += 1;
    } else if (answer.kind === 'already-sent') {
      await settle(deps, context, payout, {
        kind: 'sent',
        transferExecutionId: answer.transferExecutionId,
      });
      counts.instructed += 1;
    } else {
      const state = await settle(deps, context, payout, {
        kind: 'not-sent',
        code: 'payout-unwound',
      });
      if (state === 'not-sent') counts.notSent += 1;
    }
    return;
  }

  if (lookup.state === 'none' && !timedOut) {
    // payments never saw the key: the first call is still ours to make, when the platform's
    // balance covers it. If it does not until the timeout, the key is fenced and the slot reopens.
    if (!(await covers())) {
      counts.waiting += 1;
      return;
    }
    // As the run asks before it plans: a given-up transfer may have shown up since. While one is in
    // doubt, or was posted as a debt after this payout was planned without it, nothing is sent; past
    // the timeout this key is fenced and the run plans again.
    const fenced = await askAboutFenced(deps, context, payout.sellerId);
    if (
      fenced === 'unavailable' ||
      fenced.inDoubtSince !== null ||
      fenced.notClear.some(
        ({ postedAt }) => postedAt !== null && Temporal.Instant.compare(postedAt, since) >= 0,
      )
    ) {
      counts.waiting += 1;
      return;
    }
    const result = await sendWithRecheck(deps, context, payout, null);
    if (result === 'balance-too-low') counts.balanceTooLow = true;
    if (result === 'instructed') counts.instructed += 1;
    else if (result === 'not-sent' || result === 'balance-too-low') counts.notSent += 1;
    else counts.waiting += 1;
    return;
  }
  if (!timedOut) {
    counts.waiting += 1;
    return;
  }
  // Past the timeout and still not known to have been sent: fence the key.
  const answer = await deps.payments.abandon(context, payout.id);
  if (answer === 'unavailable' || answer.kind === 'in-flight') {
    counts.waiting += 1;
  } else if (answer.kind === 'already-sent') {
    await settle(deps, context, payout, {
      kind: 'sent',
      transferExecutionId: answer.transferExecutionId,
    });
    counts.instructed += 1;
  } else {
    await settle(deps, context, payout, { kind: 'fenced' });
    counts.fenced += 1;
  }
}

// ---------------------------------------------------------------------------------------------
// The consumer of payments.transfer-changed.v1

/**
 * `payments.transfer-changed.v1`: a trigger only. The payout the transfer belongs to is found by
 * the transfer id, its state is read by key, and the payout follows it (executed: PAID; failed:
 * FAILED). A transfer no payout owns is looked at by {@link applyUnownedTransfer}.
 */
export async function applyTransferChange(
  deps: PayoutDependencies,
  context: CallContext,
  input: {
    readonly delivery: EventDelivery;
    readonly transferExecutionId: unknown;
    readonly sellerId: unknown;
  },
): Promise<Result<TransferEventOutcome, TransferEventFailure>> {
  const executionId =
    typeof input?.transferExecutionId === 'string'
      ? parseId<'TransferExecution'>(input.transferExecutionId)
      : null;
  if (executionId === null || !executionId.ok) return err({ code: 'validation.failed' });
  const market = context.market;

  const found = await deps.unitOfWork.run(
    market,
    async () => ok(await deps.payouts.findByTransferExecution(market, executionId.value)),
    { readOnly: true },
  );
  if (!found.ok) return err({ code: 'commission-payouts.try-again' });
  const payout = found.value;
  if (payout === null) {
    return applyUnownedTransfer(deps, context, {
      delivery: input.delivery,
      transferExecutionId: executionId.value,
      sellerId: input.sellerId,
    });
  }

  const lookups = await deps.payments.lookup(context, [payout.id]);
  if (lookups === 'unavailable') return err({ code: 'commission-payouts.try-again' });
  const lookup = lookups.find((candidate) => candidate.instructionKey === payout.id);
  if (lookup === undefined) return err({ code: 'commission-payouts.try-again' });
  if (
    (lookup.transferExecutionId !== null && lookup.transferExecutionId !== executionId.value) ||
    ((lookup.state === 'executed' || lookup.state === 'failed') && !transferMatches(payout, lookup))
  ) {
    // The transfer the event names is not the one payments holds for this payout's key, or the
    // record under the key is not for this payout's amount.
    return alertTransferUnmatched(deps, context, input.delivery, payout.sellerId);
  }

  const settlement: Settlement | null =
    lookup.state === 'executed' && lookup.transferExecutionId !== null
      ? { kind: 'executed', transferExecutionId: lookup.transferExecutionId }
      : lookup.state === 'failed'
        ? { kind: 'failed', transferExecutionId: payout.transferExecutionId }
        : null;
  const now = deps.clock.now();
  const done = await deps.unitOfWork.runOnce<TransferEventOutcome, TransferEventFailure>(
    market,
    input.delivery,
    async () => {
      if (settlement === null) return ok('unchanged' as const);
      const settled = await settleInUnit(deps, context, payout.id, settlement, now);
      if (!settled.ok) return err({ code: 'commission-payouts.try-again' } as const);
      return ok(
        settled.value === 'paid'
          ? ('paid' as const)
          : settled.value === 'failed'
            ? ('failed' as const)
            : ('unchanged' as const),
      );
    },
  );
  if (!done.ok) return done;
  return ok(done.value.handled ? done.value.value : 'already-handled');
}
