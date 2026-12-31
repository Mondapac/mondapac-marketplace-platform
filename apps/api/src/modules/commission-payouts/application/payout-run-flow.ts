import { Logger } from '@nestjs/common';
import { err, ok, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext, Result } from '@mondapac/shared-kernel';
import { PayoutAlert } from '../../../platform/security-events/security-event-catalogue';
import {
  BALANCE_TOO_LOW,
  blockReasonOfRefusal,
  moveTo,
  type BlockReason,
  type OutcomeCode,
  type Payout,
  type PayoutItem,
} from '../domain/payout';
import {
  APPROVAL_HOLDS_AT_LEAST,
  approvalEndsAt,
  isKnownZone,
  nextLookAt,
  UnusablePayoutTermsError,
} from '../domain/payout-schedule';
import type { DatedPayoutTerms } from '../domain/payout-settings';
import type { PayoutTerms } from '../domain/payout-terms';
import type { PayoutDependencies } from './payout-dependencies';
import {
  alertFailure,
  MAX_UNRECORDED_FAILURES,
  PayoutFailuresUnrecordedError,
  type FailureCounts,
} from './payout-failures';
import { reviewLateTransfers } from './late-transfer-flow';
import { PayoutFunding } from './payout-funding';
import {
  gateSeller,
  HOLDS_READ_LIMIT,
  planSeller,
  type GateAnswer,
  type SellerPlan,
} from './payout-planning';
import { reopenedSlot, waitingSlot } from './payout-slot';
import type { PayoutCursor } from './ports/payout-cursor.repository';
import type { FencedPayout } from './ports/payout.repository';
import {
  followSplit,
  makePayout,
  reopenSlot,
  stillToGo,
  transferLimit,
  type Stale,
} from './split-flow';

// The payout run (package 6d; G2 4.7). Every 15 minutes, for each hosted Market:
//   1. payouts waiting for an admin or approved are checked again (a hold or a changed amount
//      voids them; an approved one that still passes is instructed);
//   2. sellers whose slot has come (at most 100 per batch) are worked out: what is eligible, what
//      the receivable takes back, and a payout, a settlement by netting, or a reason not to pay;
//      The two go together in the order of their slots, so whoever waits longest is paid first;
//   3. after each commit, `instructTransfer` is called for the payouts that became INSTRUCTING.
// The platform's Stripe balance is read once, first (payout-funding.ts): a payout it does not cover
// waits, an approved one as it is and any other one unmade, with its slot open and its place kept.
// A seller owed more than one transfer may carry is paid in parts (see split-flow.ts).
// Nothing calls another module inside a unit. The planner reads in a read-only unit first; the
// write unit of a seller takes the cursor row lock before anything else, plans again and writes.
//
// An error at one seller never stops the run: it is logged, an admin is alerted (`run-failed`, at
// most 10 in a run) and the run goes on. The seller's slot stays open and is looked at again an hour later. This cannot
// pay twice: a payout that was made before the error is live and keeps every other one out, and a
// transfer whose answer was lost is left INSTRUCTING for the reconcile job, which asks by key.

const logger = new Logger('CommissionPayoutsRun');

const BATCH_SIZE = 100;
/** Batches per run: a run never works for more than this many sellers (5 x 100). */
const MAX_BATCHES = 5;
/** A seller blocked by something that can clear is looked at again after this long. */
export const RETRY_AFTER = Temporal.Duration.from({ hours: 1 });
/** A seller whose next slot could not be worked out is looked at again after this long. */
const REEVALUATE_AFTER = Temporal.Duration.from({ hours: 1 });
/** An approval that has waited this long is an alert (raised once, in the run that crosses it). */
export const APPROVAL_ALERT_AFTER = Temporal.Duration.from({ hours: 24 });
/** While a seller is held for a transfer nobody has accounted for, an alert is raised this often. */
const IN_DOUBT_ALERT_EVERY = Temporal.Duration.from({ hours: 24 });
/** The fenced payouts of a seller that are asked about, the newest first: payments' most per call. */
const FENCED_READ_LIMIT = 100;
/** The cadence of the run; an alert is raised in the run whose window contains its instant. */
export const RUN_INTERVAL = Temporal.Duration.from({ minutes: 15 });

export interface RunSummary {
  readonly evaluated: number;
  readonly created: number;
  readonly settledByNetting: number;
  readonly voided: number;
  readonly blocked: number;
  readonly skipped: number;
  readonly instructed: number;
  readonly notSent: number;
  readonly pendingAnswer: number;
  /** Payouts that are ready and wait for the platform's own money. */
  readonly waitingForBalance: number;
  readonly alerts: number;
  /** Sellers and waiting payouts this run could not finish because of an error. */
  readonly failed: number;
}

export type RunFailure = { readonly code: 'commission-payouts.terms-unavailable' };

export class Tally implements FailureCounts {
  evaluated = 0;
  created = 0;
  settledByNetting = 0;
  voided = 0;
  blocked = 0;
  skipped = 0;
  instructed = 0;
  notSent = 0;
  pendingAnswer = 0;
  waitingForBalance = 0;
  alerts = 0;
  failed = 0;
  /** `run-failed` alerts of this run. */
  failureAlerts = 0;
  /** Failures of which nothing could be written: the alert or, past the bound, the cursor. */
  unrecorded = 0;
  /** Payouts that became INSTRUCTING and still need `instructTransfer`. */
  summary(): RunSummary {
    return {
      evaluated: this.evaluated,
      created: this.created,
      settledByNetting: this.settledByNetting,
      voided: this.voided,
      blocked: this.blocked,
      skipped: this.skipped,
      instructed: this.instructed,
      notSent: this.notSent,
      pendingAnswer: this.pendingAnswer,
      waitingForBalance: this.waitingForBalance,
      alerts: this.alerts + this.failureAlerts,
      failed: this.failed,
    };
  }
}

/**
 * `commission-payouts.run-payouts`: one pass of the worker for the context's Market. The scheduler
 * hands in its system-actor context; the use case's rule is `system`.
 */
export async function runPayouts(
  deps: PayoutDependencies,
  context: CallContext,
): Promise<Result<RunSummary, RunFailure>> {
  const tally = new Tally();
  const now = deps.clock.now();

  const funding = await PayoutFunding.open(deps, context, now);
  try {
    await payInOrder(deps, context, funding, tally, now);
  } finally {
    await saveFunding(context, funding, tally);
  }

  const summary = tally.summary();
  logger.log({
    msg: 'commission-payouts.payout-run',
    marketId: context.market.marketId,
    correlationId: context.correlationId,
    ...summary,
  });
  if (tally.unrecorded > 0) throw new PayoutFailuresUnrecordedError(tally.unrecorded);
  return ok(summary);
}

/** Writes what the run found about the balance. When it cannot, the job is reported as failed. */
async function saveFunding(
  context: CallContext,
  funding: PayoutFunding,
  tally: Tally,
): Promise<void> {
  tally.waitingForBalance = funding.waitingCount;
  try {
    if (await funding.save()) tally.alerts += 1;
  } catch (error) {
    tally.unrecorded += 1;
    logger.error({
      msg: 'commission-payouts.payout-run.funding-check-failed',
      marketId: context.market.marketId,
      correlationId: context.correlationId,
      err: error,
    });
  }
}

async function readCursor(
  deps: PayoutDependencies,
  { market }: CallContext,
  sellerId: Id<'Seller'>,
): Promise<PayoutCursor | null> {
  const read = await deps.unitOfWork.run(
    market,
    async () => ok(await deps.cursors.find(market, sellerId)),
    { readOnly: true },
  );
  return read.ok ? read.value : null;
}

/** Every payout and seller of the run, the earliest slot first. */
async function payInOrder(
  deps: PayoutDependencies,
  context: CallContext,
  funding: PayoutFunding,
  tally: Tally,
  now: Temporal.Instant,
): Promise<void> {
  const waiting = await deps.unitOfWork.run(
    context.market,
    async () =>
      ok({
        unapproved: await deps.payouts.listByState(
          context.market,
          ['awaiting-approval'],
          BATCH_SIZE,
        ),
        approved: await deps.payouts.listApprovedBySlot(context.market, BATCH_SIZE),
      }),
    { readOnly: true },
  );
  // Unread, nobody knows who waits longest: nothing new is started.
  if (!waiting.ok) return;
  await revalidate(deps, context, waiting.value.unapproved, funding, tally, now);
  const approved = [...waiting.value.approved];
  // More may be approved than were read; a seller whose slot comes after theirs waits for them.
  const mayHoldMore = approved.length === BATCH_SIZE;
  const payApproved = async (until: Temporal.Instant) => {
    const after = approved.findIndex(({ slotAt }) => Temporal.Instant.compare(slotAt, until) > 0);
    const due = approved.splice(0, after === -1 ? approved.length : after);
    await revalidate(deps, context, due, funding, tally, now);
  };

  // A seller is looked at once in a run, also when it is still due afterwards (it waits for money,
  // or its cursor could not be moved).
  const seen = new Set<Id<'Seller'>>();
  for (let batch = 0; batch < MAX_BATCHES; batch += 1) {
    if (tally.unrecorded >= MAX_UNRECORDED_FAILURES) return;
    // Room for the sellers this run has seen: they may still be due, and are left out below.
    const limit = BATCH_SIZE + seen.size;
    const due = await deps.unitOfWork.run(
      context.market,
      async () =>
        ok(await deps.cursors.listDue(context.market, now, now.subtract(REEVALUATE_AFTER), limit)),
      { readOnly: true },
    );
    if (!due.ok) return;
    const cursors = due.value
      .filter(({ sellerId }) => !seen.has(sellerId))
      .slice(0, BATCH_SIZE)
      .sort((a, b) => Temporal.Instant.compare(a.nextSlotAt ?? now, b.nextSlotAt ?? now));
    if (cursors.length === 0) {
      if (approved.length === 0) return;
      // A payout that is voided here leaves its slot open: its seller is worked out in the next pass.
      await payApproved(now);
      if (mayHoldMore) return;
      continue;
    }
    for (const listed of cursors) {
      if (tally.unrecorded >= MAX_UNRECORDED_FAILURES) return;
      await payApproved(listed.nextSlotAt ?? now);
      if (mayHoldMore && approved.length === 0) return;
      seen.add(listed.sellerId);
      let cursor = listed;
      try {
        // A payout of this seller may have ended since the list was read, which moves the cursor.
        cursor = (await readCursor(deps, context, listed.sellerId)) ?? listed;
        await evaluateSeller(deps, context, cursor, funding, now, tally);
      } catch (error) {
        await recordFailure(deps, context, tally, now, {
          sellerId: cursor.sellerId,
          cursor,
          error,
        });
      }
    }
  }
}

// ---------------------------------------------------------------------------------------------
// A failure at one seller

interface SellerFailure {
  readonly sellerId: Id<'Seller'>;
  /** The payout the run was working on, when there was one. */
  readonly payoutId?: Id<'Payout'>;
  /** The cursor as the run read it: moved to the next look, unless it moved since. */
  readonly cursor?: PayoutCursor;
  readonly error: unknown;
  /** False when an earlier run has alerted about the same failure and it is too soon for another. */
  readonly alert?: boolean;
}

/**
 * Logs what stopped the run at one seller, alerts an admin and, when the seller's slot was being
 * worked out, looks at it again after {@link RETRY_AFTER}: the slot itself stays open. Never throws.
 */
async function recordFailure(
  deps: PayoutDependencies,
  context: CallContext,
  tally: Tally,
  now: Temporal.Instant,
  { sellerId, payoutId, cursor, error, alert = true }: SellerFailure,
): Promise<void> {
  const market = context.market;
  const about = {
    marketId: market.marketId,
    correlationId: context.correlationId,
    sellerId,
    payoutId,
  };
  tally.failed += 1;
  logger.error({ msg: 'commission-payouts.payout-run.seller-failed', ...about, err: error });
  // The alert first and in a unit of its own: what failed may be the seller's cursor lock.
  const alerting =
    alert &&
    (await alertFailure(deps, context, logger, tally, {
      sellerId,
      payoutId,
      reason: error instanceof UnusablePayoutTermsError ? 'terms-unavailable' : 'run-failed',
    }));
  if (cursor === undefined) return;
  try {
    // Not when it moved: then the failing step had committed, and that decision stands.
    await writeCursor(deps, context, cursor, now, {
      lastSlotAt: cursor.lastSlotAt,
      nextSlotAt: now.add(RETRY_AFTER),
      zone: cursor.zone,
      blockReason: cursor.blockReason,
    });
  } catch (failure) {
    // The seller is still due: the next run looks at it again. Without an alert of its own this is
    // the only sign that nothing can be written any more.
    if (!alerting) tally.unrecorded += 1;
    logger.error({ msg: 'commission-payouts.payout-run.cursor-failed', ...about, err: failure });
  }
}

/**
 * Sends a payout that has just become INSTRUCTING. An error here says nothing about the transfer,
 * so it counts as an answer that is not known: the payout stays INSTRUCTING and the reconcile job
 * asks payments by its key.
 */
async function sendFromRun(
  deps: PayoutDependencies,
  context: CallContext,
  payout: Payout,
  funding: PayoutFunding,
  tally: Tally,
  now: Temporal.Instant,
): Promise<void> {
  funding.spend(payout.transfer);
  try {
    const result = await sendWithRecheck(deps, context, payout, tally);
    if (result === 'not-sent') funding.giveBack(payout.transfer);
    else if (result === 'balance-too-low') funding.refused(payout.transfer);
  } catch (error) {
    tally.pendingAnswer += 1;
    const { sellerId, id: payoutId } = payout;
    await recordFailure(deps, context, tally, now, { sellerId, payoutId, error });
  }
}

// ---------------------------------------------------------------------------------------------
// One seller

/**
 * The terms a payout for `slot` is made with: those in force at the slot, so a change after the slot never
 * reaches it. A payout that waited keeps the place of its first unpaid slot, and a minimum that
 * went up meanwhile does not count against it. Only approval by an admin also counts from now on: it stops a
 * payout, and stopping must not wait for the next slot. No terms, or a value outside its limits: nothing is
 * paid (fail closed).
 */
function termsOfSlot(
  dated: DatedPayoutTerms,
  { place, slot, now }: Readonly<Record<'place' | 'slot' | 'now', Temporal.Instant>>,
): PayoutTerms | null {
  const [then, today] = [dated.atWaited(place, slot), dated.approvalModeAt(now)];
  if (then === null || today === null) return null;
  return today === 'MANUAL' ? { ...then, approvalMode: 'MANUAL' } : then;
}

/** The seller's own approved operating zone; null when it is missing, a draft or not a zone. */
const operatingZone = (
  found: { readonly zone: string; readonly provisional: boolean } | undefined,
): string | null =>
  found === undefined || found.provisional || !isKnownZone(found.zone) ? null : found.zone;

async function evaluateSeller(
  deps: PayoutDependencies,
  context: CallContext,
  cursor: PayoutCursor,
  funding: PayoutFunding,
  now: Temporal.Instant,
  tally: Tally,
): Promise<void> {
  const market = context.market;
  const sellerId = cursor.sellerId;
  tally.evaluated += 1;

  const settings = deps.policy.settings(market);
  const read = await deps.unitOfWork.run(
    market,
    async () => ok(await deps.terms.read(market, sellerId)),
    { readOnly: true },
  );
  if (!read.ok || settings === null) {
    tally.skipped += 1;
    return;
  }
  const dated = read.value;
  if (dated === null) throw new UnusablePayoutTermsError();

  // The zone is the seller's own approved operating zone: a missing or draft one means no payout
  // and an alert, never the Market's zone (ADR-0005).
  const zones = await deps.access.zones(context, [sellerId]);
  if (zones === 'unavailable') {
    tally.skipped += 1;
    return;
  }
  const zone = operatingZone(zones.get(sellerId));
  if (zone === null) {
    const alerted = await writeCursor(deps, context, cursor, now, {
      lastSlotAt: cursor.lastSlotAt,
      nextSlotAt: null,
      zone: null,
      blockReason: 'zone-missing',
      alert: true,
    });
    if (alerted) tally.alerts += 1;
    tally.blocked += 1;
    return;
  }

  const opened = await deps.unitOfWork.run(
    market,
    async () => ok(await reopenedSlot(deps, market, cursor)),
    { readOnly: true },
  );
  const fenced = await askAboutFenced(deps, context, sellerId);
  if (!opened.ok || fenced === 'unavailable') {
    tally.skipped += 1;
    return;
  }
  // A slot with a payout that sent its money after all is not paid again: the next slot is the first.
  const waits = opened.value;
  const reopened =
    waits !== null && fenced.notClear.some(({ slotAt }) => slotAt.equals(waits)) ? null : waits;
  const { inDoubtSince } = fenced;
  const waiting = waitingSlot(dated, zone, cursor, reopened, now);
  if (waiting === null && inDoubtSince === null) {
    // Nothing due: work out when the next slot is and look again then.
    await writeCursor(deps, context, cursor, now, {
      lastSlotAt: cursor.lastSlotAt,
      nextSlotAt: nextLookAt(dated, zone, now),
      zone,
      blockReason: cursor.blockReason === 'zone-missing' ? null : cursor.blockReason,
    });
    return;
  }

  const holdOpen = async (blockReason: BlockReason | null): Promise<void> => {
    tally.blocked += blockReason === null ? 0 : 1;
    await writeCursor(deps, context, cursor, now, {
      lastSlotAt: cursor.lastSlotAt,
      nextSlotAt: now.add(RETRY_AFTER),
      zone,
      blockReason,
    });
  };
  if (waiting === null || inDoubtSince !== null) {
    // The run asks again every hour; the seller is told nothing.
    if (inDoubtSince !== null) {
      const every = RETRY_AFTER.add(RUN_INTERVAL);
      await alertInDoubt(deps, context, sellerId, inDoubtSince, now, every, tally);
    }
    return holdOpen(null);
  }
  const { slot, place } = waiting;
  // Asked at this seller, not when the run began: an approval switched on meanwhile already counts.
  const terms = termsOfSlot(dated, { place, slot, now: deps.clock.now() });
  if (terms === null) throw new UnusablePayoutTermsError();
  const advance = async (blockReason: BlockReason | null): Promise<void> => {
    tally.blocked += blockReason === null ? 0 : 1;
    await writeCursor(deps, context, cursor, now, {
      // A slot that had opened again closes with this answer, so nothing is paid between two slots.
      lastSlotAt: waiting.isNew ? slot : now,
      nextSlotAt: nextLookAt(dated, zone, now),
      zone,
      blockReason,
    });
  };

  // The planner, outside the write unit. One live payout per seller: while one waits for an
  // approval or is on its way the next waits too (the slot stays open).
  const looked = await deps.unitOfWork.run<
    { readonly live: Payout | null; readonly plan: SellerPlan | null },
    never
  >(
    market,
    async () => {
      const live = await deps.payouts.findLive(market, sellerId);
      if (live !== null) return ok({ live, plan: null });
      const plan = await planSeller(
        deps,
        market,
        sellerId,
        settings.currency,
        terms.minimumMinor,
        now,
      );
      return ok({ live: null, plan });
    },
    { readOnly: true },
  );
  if (!looked.ok) return;
  if (looked.value.live !== null) {
    await holdOpen(looked.value.live.state === 'awaiting-approval' ? 'awaiting-approval' : null);
    return;
  }
  const plan = looked.value.plan!.plan;
  if (plan.sellerHeld) return holdOpen('payouts-paused');
  if (plan.eligible === 0n && plan.transfer === 0n) return advance(null);
  // A payout would keep a late transfer back: is it still sure that the seller had that money?
  const review = await reviewLateTransfers(deps, context, sellerId, fenced.posted);
  if (review === 'unavailable') {
    tally.skipped += 1;
    return;
  }
  if (review === 'held') {
    // The hold moved the cursor: the next run finds the seller held and says so.
    tally.blocked += 1;
    return;
  }

  let needsGate = false;
  const limit = transferLimit(deps, market, settings.currency);
  if (plan.transfer > 0n) {
    if (plan.belowMinimum) return advance('below-minimum');
    // Without the limit nobody can say in how many transfers the money goes.
    if (limit === null) {
      tally.skipped += 1;
      return;
    }
    needsGate = true;
    const gate = await gateSeller(deps, context, sellerId);
    if (gate.kind === 'unavailable') {
      tally.skipped += 1;
      return;
    }
    if (gate.kind === 'not-open') {
      // Not this seller's fault: no reason on the cursor. The seller's page says it (viewNextPayout).
      tally.skipped += 1;
      return holdOpen(null);
    }
    if (gate.kind === 'blocked') return holdOpen(gate.reason);
  }

  // The write unit: the cursor lock first, then the same plan again from the committed state.
  let transfer = 0n;
  const created = await deps.unitOfWork.run<Payout | null, Stale>(market, async () => {
    const locked = await deps.cursors.lock(market, sellerId);
    if (locked === null || movedSince(cursor, locked)) {
      return err({ code: 'stale' } as const);
    }
    if ((await deps.payouts.findLive(market, sellerId)) !== null) {
      return err({ code: 'stale' } as const);
    }
    const fresh = await planSeller(
      deps,
      market,
      sellerId,
      settings.currency,
      terms.minimumMinor,
      now,
    );
    const settles = fresh.plan.eligible > 0n && fresh.plan.transfer === 0n;
    const pays = fresh.plan.transfer > 0n && !fresh.plan.belowMinimum && needsGate;
    if (fresh.plan.sellerHeld || !(settles || pays)) return err({ code: 'stale' } as const);

    const payout = await makePayout(deps, market, {
      sellerId,
      currency: settings.currency,
      plan: fresh,
      terms,
      slotAt: place,
      now,
      limit,
      covers: (amount) => funding.covers(amount),
    });
    if (payout === null) {
      // No money for it: the slot stays open, and so does the seller's place.
      transfer = fresh.plan.transfer;
      await deps.cursors.save(
        market,
        sellerId,
        {
          lastSlotAt: locked.lastSlotAt,
          nextSlotAt: place,
          zone,
          blockReason: null,
          evaluatedAt: now,
        },
        now,
      );
      return ok(null);
    }
    // The slot of a split stays open until its last part is on its way.
    const split = payout.split !== null;
    await deps.cursors.save(
      market,
      sellerId,
      {
        lastSlotAt: split ? locked.lastSlotAt : slot,
        nextSlotAt: split ? now.add(RETRY_AFTER) : nextLookAt(dated, zone, now),
        zone,
        blockReason: payout.state === 'awaiting-approval' ? 'awaiting-approval' : null,
        evaluatedAt: now,
      },
      now,
    );
    return ok(payout);
  });
  if (!created.ok) {
    tally.skipped += 1;
    return;
  }
  const payout = created.value;
  if (payout === null) {
    // Made only when the limit is known (above).
    funding.wait(transfer, limit ?? transfer);
    return;
  }
  if (payout.state === 'settled-by-netting') tally.settledByNetting += 1;
  else tally.created += 1;
  // Sent now, not after the other sellers: the window between the checks and the send is the
  // re-check's own (design 4.7 step 5).
  if (payout.state === 'instructing') {
    await sendFromRun(deps, context, payout, funding, tally, now);
  }
}

/** What payments says about the seller's payouts whose key was fenced. */
interface FencedAnswer {
  /** Those with a transfer after all, posted or not, and those nobody can say it of. */
  readonly notClear: readonly FencedPayout[];
  /** Those whose transfer is posted as money the seller owes: the next payout keeps it back. */
  readonly posted: readonly FencedPayout[];
  /** Since when a transfer that is not accounted for may exist; null when there is none. */
  readonly inDoubtSince: Temporal.Instant | null;
}

/**
 * Asks payments once more about every payout of the seller whose key was fenced: a transfer that
 * shows up after the quarantine must not be paid again. Until it is posted as money the seller owes,
 * nothing may be planned or sent for the seller. One that failed after all sent nothing.
 */
export async function askAboutFenced(
  deps: PayoutDependencies,
  context: CallContext,
  sellerId: Id<'Seller'>,
): Promise<FencedAnswer | 'unavailable'> {
  const read = await deps.unitOfWork.run(
    context.market,
    async () => ok(await deps.payouts.listFenced(context.market, sellerId, FENCED_READ_LIMIT)),
    { readOnly: true },
  );
  if (!read.ok) return 'unavailable';
  const open = read.value.filter(({ postedAt }) => postedAt === null);
  const lookups =
    open.length === 0
      ? []
      : await deps.payments.lookup(
          context,
          open.map(({ id }) => id),
        );
  if (lookups === 'unavailable') return 'unavailable';
  const states = new Map(lookups.map((lookup) => [lookup.instructionKey, lookup.state]));
  const notClear = read.value.filter(({ id, postedAt }) => {
    const state = states.get(id);
    return postedAt !== null || (state !== 'abandoned' && state !== 'refused' && state !== 'none');
  });
  // The newest first, so the last one has been in doubt the longest.
  const doubtful = notClear.filter(
    ({ id, postedAt }) => postedAt === null && states.get(id) !== 'failed',
  );
  return {
    notClear,
    posted: read.value.filter(({ postedAt }) => postedAt !== null),
    inDoubtSince: doubtful.at(-1)?.endedAt ?? null,
  };
}

/**
 * payments alerts once when it finds such a transfer. While the seller is held for it, the run says
 * so again every day; `every` is how often this is asked.
 */
async function alertInDoubt(
  deps: PayoutDependencies,
  context: CallContext,
  sellerId: Id<'Seller'>,
  since: Temporal.Instant,
  now: Temporal.Instant,
  every: Temporal.Duration,
  tally: Tally,
): Promise<void> {
  const waited = now.epochMilliseconds - since.epochMilliseconds;
  const day = IN_DOUBT_ALERT_EVERY.total('milliseconds');
  if (waited < day || waited % day >= every.total('milliseconds')) return;
  if (await raiseAlert(deps, context, sellerId, 'transfer-unmatched')) tally.alerts += 1;
}

/**
 * Whether anybody else locked the cursor since it was read (a payout, or a change of the payout days): what
 * was worked out from it may be wrong then, and the next run works it out again.
 */
const movedSince = (read: PayoutCursor, locked: PayoutCursor): boolean =>
  locked.version !== read.version + 1 || !locked.lastSlotAt.equals(read.lastSlotAt);

interface CursorWrite {
  readonly lastSlotAt: Temporal.Instant;
  readonly nextSlotAt: Temporal.Instant | null;
  readonly zone: string | null;
  readonly blockReason: BlockReason | null;
  readonly alert?: boolean;
}

/**
 * Writes the cursor of a seller under its lock, unless it moved since the run read it. Answers
 * whether an alert was raised (a zone that is still missing alerts once, on the change).
 */
async function writeCursor(
  deps: PayoutDependencies,
  context: CallContext,
  read: PayoutCursor,
  now: Temporal.Instant,
  write: CursorWrite,
): Promise<boolean> {
  const market = context.market;
  const done = await deps.unitOfWork.run<boolean, Stale>(market, async () => {
    const locked = await deps.cursors.lock(market, read.sellerId);
    if (locked === null || movedSince(read, locked)) {
      return err({ code: 'stale' } as const);
    }
    await deps.cursors.save(
      market,
      read.sellerId,
      {
        lastSlotAt: write.lastSlotAt,
        nextSlotAt: write.nextSlotAt,
        zone: write.zone,
        blockReason: write.blockReason,
        evaluatedAt: now,
      },
      now,
    );
    const raise = write.alert === true && locked.blockReason !== 'zone-missing';
    if (raise) {
      await deps.securityEvents.record(
        context,
        PayoutAlert.event({ payload: { sellerId: read.sellerId, reason: 'zone-missing' } }),
      );
    }
    return ok(raise);
  });
  return done.ok && done.value;
}

// ---------------------------------------------------------------------------------------------
// Payouts that wait: for an admin's approval, or approved and for the checks at execution

async function revalidate(
  deps: PayoutDependencies,
  context: CallContext,
  waiting: readonly Payout[],
  funding: PayoutFunding,
  tally: Tally,
  now: Temporal.Instant,
): Promise<void> {
  for (const payout of waiting) {
    if (tally.unrecorded >= MAX_UNRECORDED_FAILURES) return;
    try {
      await revalidateOne(deps, context, payout, funding, tally, now);
    } catch (error) {
      // Checked again in every run, so a failure that lasts alerts in one run of each hour.
      const waited = now.epochMilliseconds - payout.stateChangedAt.epochMilliseconds;
      const alert = waited % RETRY_AFTER.total('milliseconds') < RUN_INTERVAL.total('milliseconds');
      const { sellerId, id: payoutId } = payout;
      await recordFailure(deps, context, tally, now, { sellerId, payoutId, error, alert });
    }
  }
}

/**
 * Whether the approval of a payout has ended ({@link approvalEndsAt}, by the seller's
 * dated schedule and the zone of now). A seller without an approved zone has no next slot to wait for: past the shortest
 * time an approval holds, it has ended too.
 */
async function approvalExpired(
  deps: PayoutDependencies,
  context: CallContext,
  { sellerId, approval }: Payout,
  now: Temporal.Instant,
): Promise<boolean | 'unavailable'> {
  if (approval === null) return false;
  const { approvedAt } = approval;
  if (Temporal.Instant.compare(now, approvedAt.add(APPROVAL_HOLDS_AT_LEAST)) < 0) return false;
  const read = await deps.unitOfWork.run(
    context.market,
    async () => ok(await deps.terms.read(context.market, sellerId)),
    { readOnly: true },
  );
  const zones = await deps.access.zones(context, [sellerId]);
  if (!read.ok || zones === 'unavailable') return 'unavailable';
  if (read.value === null) throw new UnusablePayoutTermsError();
  const zone = operatingZone(zones.get(sellerId));
  return (
    zone === null ||
    Temporal.Instant.compare(now, approvalEndsAt(read.value, zone, approvedAt)) >= 0
  );
}

async function revalidateOne(
  deps: PayoutDependencies,
  context: CallContext,
  payout: Payout,
  funding: PayoutFunding,
  tally: Tally,
  now: Temporal.Instant,
): Promise<void> {
  const market = context.market;
  const limit = transferLimit(deps, market, payout.currency);
  // An approved payout also passes the checks of the day it is instructed (design 4.6).
  const gate =
    payout.state === 'approved'
      ? await gateSeller(deps, context, payout.sellerId)
      : ({ kind: 'open' } as const);
  // An approved payout may wait, for the part before it or for money: the approval was for the
  // payout account of that moment.
  const accountChanged =
    payout.approval !== null
      ? await deps.payments.accountChangedSince(
          context,
          payout.sellerId,
          payout.approval.approvedAt,
        )
      : false;
  const expired = await approvalExpired(deps, context, payout, now);
  // The payout may stand in for an earlier one whose transfer has shown up since.
  const fenced =
    payout.state === 'approved'
      ? await askAboutFenced(deps, context, payout.sellerId)
      : { inDoubtSince: null, posted: [] };
  if (
    limit === null ||
    gate.kind === 'unavailable' ||
    gate.kind === 'not-open' ||
    accountChanged === 'unavailable' ||
    expired === 'unavailable' ||
    fenced === 'unavailable' ||
    // A hold it places voids this payout below.
    (await reviewLateTransfers(deps, context, payout.sellerId, fenced.posted)) === 'unavailable'
  ) {
    tally.skipped += 1;
    return;
  }
  const { inDoubtSince } = fenced;
  const maySend = inDoubtSince === null && funding.covers(payout.transfer);
  let remade = false;
  const outcome = await deps.unitOfWork.run<Payout, Stale>(market, async () => {
    const locked = await deps.cursors.lock(market, payout.sellerId);
    const current = await deps.payouts.findWithItems(market, payout.id);
    if (locked === null || current === null || current.payout.state !== payout.state) {
      return err({ code: 'stale' } as const);
    }
    const reason = await whyVoid(deps, market, current.payout, current.items, {
      gate,
      limit,
      accountChanged,
      expired,
      at: now,
    });
    const next =
      reason !== null
        ? moveTo(current.payout, 'voided', now, { outcomeCode: reason })
        : current.payout.state === 'approved' && maySend
          ? moveTo(current.payout, 'instructing', now, { instructingAt: now })
          : null;
    if (next === null) return ok(current.payout);
    if (!(await deps.payouts.change(market, current.payout, next))) {
      return err({ code: 'stale' } as const);
    }
    const followed = await followSplit(deps, context, next, now);
    if (!followed.ok) return followed;
    if (reason !== null && gate.kind === 'blocked') {
      // The seller does not see a voided payout, so the next one says what they have to do.
      const cursor = await deps.cursors.find(market, payout.sellerId);
      if (cursor === null) return err({ code: 'stale' } as const);
      const { lastSlotAt, nextSlotAt, zone } = cursor;
      const update = { lastSlotAt, nextSlotAt, zone, blockReason: gate.reason, evaluatedAt: now };
      await deps.cursors.save(market, payout.sellerId, update, now);
    }
    if (reason === 'voided.limit-changed' && next.split === null) {
      remade = await remake(deps, market, next, limit, now);
    }
    if (!remade) await reopenSlot(deps, market, next, now);
    return ok(next);
  });
  if (!outcome.ok) return;
  if (remade) tally.created += 1;
  if (outcome.value.state === 'voided') tally.voided += 1;
  if (outcome.value.state === 'instructing') {
    await sendFromRun(deps, context, outcome.value, funding, tally, now);
  }
  if (outcome.value.state === 'approved') {
    if (inDoubtSince === null) funding.wait(payout.transfer, limit, payout.id);
    else {
      const { sellerId } = payout;
      await alertInDoubt(deps, context, sellerId, inDoubtSince, now, RUN_INTERVAL, tally);
    }
  }
  if (
    outcome.value.state === 'awaiting-approval' &&
    isLongWaiting(outcome.value, now) &&
    (await raiseAlert(deps, context, payout.sellerId, 'approval-waiting'))
  ) {
    tally.alerts += 1;
  }
}

/**
 * A payout of one transfer that the limit no longer allows was voided: the same money is planned
 * again at once, in the same unit and for the same slot (which the schedule has passed), and an
 * admin decides. Answers whether a payout was made.
 */
async function remake(
  deps: PayoutDependencies,
  market: MarketContext,
  voided: Payout,
  limit: bigint,
  now: Temporal.Instant,
): Promise<boolean> {
  // The terms it was made with: they were right for its slot, and an admin decides in any case.
  const terms = {
    minimumMinor: voided.minimum,
    // The reason an admin was asked stays; that one is asked follows from `byAdmin` below.
    approvalMode: voided.approvalReason === 'terms' ? ('MANUAL' as const) : ('AUTO' as const),
    firstPayoutManual: voided.approvalReason === 'first-payout',
  };
  const plan = await planSeller(
    deps,
    market,
    voided.sellerId,
    voided.currency,
    terms.minimumMinor,
    now,
  );
  if (plan.plan.transfer === 0n || plan.plan.belowMinimum) return false;
  await makePayout(deps, market, {
    sellerId: voided.sellerId,
    currency: voided.currency,
    plan,
    terms,
    slotAt: voided.slotAt,
    now,
    limit,
    covers: () => false,
    byAdmin: true,
  });
  return true;
}

/** What is known, outside the unit, when a waiting payout is checked again. */
interface WaitingChecks {
  readonly gate: GateAnswer;
  /** The Market's limit per transfer now. */
  readonly limit: bigint;
  /** The payout account changed after the approval. */
  readonly accountChanged: boolean;
  /** The approval has ended. */
  readonly expired: boolean;
  readonly at: Temporal.Instant;
}

/**
 * Why a waiting payout must not go on, as the outcome code it is voided with, or null: a hold on
 * the seller or on one of its seller orders, a seller order worth less than when it was taken, a
 * limit per transfer it was not made for, an approval that has ended, or (once approved, at the moment it would be instructed) a
 * failed check. A part of a split answers for the parts after it too: the approval was for all.
 */
async function whyVoid(
  deps: PayoutDependencies,
  market: MarketContext,
  payout: Payout,
  own: readonly PayoutItem[],
  { gate, limit, accountChanged, expired, at }: WaitingChecks,
): Promise<OutcomeCode | null> {
  const { payouts, items } = await stillToGo(deps, market, payout, own);
  const holds = await deps.holds.listForSeller(market, payout.sellerId, {
    activeOnly: true,
    limit: HOLDS_READ_LIMIT,
  });
  const taken = new Set<string>(items.map((item) => item.sellerOrderId));
  if (holds.some((hold) => hold.sellerOrderId === null || taken.has(hold.sellerOrderId))) {
    return 'voided.hold';
  }
  const nets = new Map(
    (await deps.ledger.netBySellerOrder(market, payout.sellerId, payout.currency)).map((row) => [
      row.sellerOrderId,
      row.net,
    ]),
  );
  if (items.some((item) => (nets.get(item.sellerOrderId) ?? 0n) < item.amount)) {
    return 'voided.amount-changed';
  }
  // Before the approval the plan must fit the limit of today. After it, a transfer above the limit
  // goes only with the reason the admin gave for that very transfer.
  const limitHolds =
    payout.state === 'awaiting-approval'
      ? payout.split === null
        ? payout.transfer <= limit
        : payout.split.limit === limit
      : payouts.every((part) => part.transfer <= limit || part.aboveLimitReason !== null);
  if (!limitHolds) return 'voided.limit-changed';
  if (accountChanged) return 'voided.account-changed';
  if (expired) return 'voided.approval-expired';
  if (payout.state === 'approved' && payout.approval !== null) {
    // The admin approved one amount. Plan it again: a receivable that grew (or shrank) since
    // changes what would be transferred, and then the approval no longer covers it.
    const fresh = await planSeller(
      deps,
      market,
      payout.sellerId,
      payout.currency,
      payout.minimum,
      at,
    );
    const gross = payouts.reduce((sum, part) => sum + part.gross, 0n);
    const approved = payouts.reduce((sum, part) => sum + part.transfer, 0n);
    const givenBack = approved - gross;
    if (givenBack > 0n) {
      // More that is owed meanwhile waits for the next payout; less, and this one pays too much.
      if (givenBack > fresh.credit) return 'voided.amount-changed';
    } else {
      const netted = gross < fresh.receivable ? gross : fresh.receivable;
      if (gross - netted !== approved) return 'voided.amount-changed';
    }
  }
  if (payout.state === 'approved' && gate.kind === 'blocked') {
    switch (gate.reason) {
      case 'account-not-ready':
        return 'voided.account-not-ready';
      case 'second-factor-required':
        return 'voided.second-factor';
      case 'business-id-recheck':
        return 'voided.business-id-recheck';
      default:
        return 'voided.access';
    }
  }
  return null;
}

const isLongWaiting = (payout: Payout, now: Temporal.Instant): boolean => {
  const due = payout.stateChangedAt.add(APPROVAL_ALERT_AFTER);
  return (
    Temporal.Instant.compare(due, now) <= 0 &&
    Temporal.Instant.compare(due, now.subtract(RUN_INTERVAL)) > 0
  );
};

async function raiseAlert(
  deps: PayoutDependencies,
  context: CallContext,
  sellerId: Id<'Seller'>,
  reason: 'approval-waiting' | 'transfer-unmatched',
): Promise<boolean> {
  const done = await deps.unitOfWork.run<boolean, never>(context.market, async () => {
    await deps.securityEvents.record(context, PayoutAlert.event({ payload: { sellerId, reason } }));
    return ok(true);
  });
  return done.ok;
}

// ---------------------------------------------------------------------------------------------
// Sending

const KEY_REUSED = 'idempotency.key-reused';

/** `balance-too-low`: not sent, because Stripe said the platform's balance does not cover it. */
export type SendResult = 'instructed' | 'not-sent' | 'balance-too-low' | 'unknown';

/**
 * Design 4.7 step 5: the seller is asked about again, after the unit that made the payout
 * INSTRUCTING has committed and right before the call. Anything but a clear yes (a seller
 * suspended meanwhile, an answer that is missing or odd, `unavailable`) fences the key at payments
 * and closes the payout as NOT_SENT `payout-unwound`; nothing was sent, so there is no quarantine.
 * When the fence cannot be confirmed the payout stays INSTRUCTING for the reconcile job.
 */
export async function sendWithRecheck(
  deps: PayoutDependencies,
  context: CallContext,
  payout: Payout,
  tally: Tally | null,
): Promise<SendResult> {
  const eligible = await deps.access.eligible(context, [payout.sellerId]);
  if (eligible !== 'unavailable' && eligible.size === 1 && eligible.get(payout.sellerId) === true) {
    return sendTransfer(deps, context, payout, tally);
  }
  const answer = await deps.payments.abandon(context, payout.id);
  if (answer === 'unavailable' || answer.kind === 'in-flight') {
    if (tally !== null) tally.pendingAnswer += 1;
    return 'unknown';
  }
  const market = context.market;
  const now = deps.clock.now();
  const done = await deps.unitOfWork.run<'instructed' | 'not-sent', Stale>(market, async () => {
    const locked = await deps.cursors.lock(market, payout.sellerId);
    const current = await deps.payouts.find(market, payout.id);
    if (locked === null || current === null || current.state !== 'instructing') {
      return err({ code: 'stale' } as const);
    }
    const next =
      answer.kind === 'already-sent'
        ? moveTo(current, 'instructed', now, { transferExecutionId: answer.transferExecutionId })
        : moveTo(current, 'not-sent', now, { outcomeCode: 'payout-unwound' });
    if (!(await deps.payouts.change(market, current, next))) return err({ code: 'stale' } as const);
    const followed = await followSplit(deps, context, next, now);
    if (!followed.ok) return followed;
    if (next.state === 'not-sent') await reopenSlot(deps, market, next, now);
    return ok(next.state === 'instructed' ? ('instructed' as const) : ('not-sent' as const));
  });
  if (!done.ok) return 'unknown';
  if (tally !== null) {
    if (done.value === 'instructed') tally.instructed += 1;
    else tally.notSent += 1;
  }
  return done.value;
}

/**
 * Calls payments for a payout that is INSTRUCTING, after the unit that made it so has committed.
 * Accepted: INSTRUCTED with payments' transfer id. Refused: NOT_SENT with the code as given (the
 * seller sees the reason when it is one they can act on). Unknown (unavailable): nothing changes;
 * payments never re-sends, and the reconcile job asks by key and fences after the timeout.
 */
export async function sendTransfer(
  deps: PayoutDependencies,
  context: CallContext,
  payout: Payout,
  tally: Tally | null,
): Promise<SendResult> {
  const answer = await deps.payments.instruct(context, {
    instructionKey: payout.id,
    sellerId: payout.sellerId,
    amountMinor: payout.transfer,
    currency: payout.currency,
    reference: payout.id,
  });
  if (answer === 'unavailable') {
    if (tally !== null) tally.pendingAnswer += 1;
    return 'unknown';
  }
  const market = context.market;
  if (answer.kind === 'refused' && answer.code === KEY_REUSED) {
    // payments holds another record under this key, so a transfer may exist: not a definite
    // refusal. The payout stays INSTRUCTING for the reconcile job to settle, and a person looks.
    await deps.unitOfWork.run<true, never>(market, async () => {
      await deps.securityEvents.record(
        context,
        PayoutAlert.event({ payload: { sellerId: payout.sellerId, reason: 'transfer-refused' } }),
      );
      return ok(true as const);
    });
    if (tally !== null) tally.pendingAnswer += 1;
    return 'unknown';
  }
  const now = deps.clock.now();
  const done = await deps.unitOfWork.run<SendResult, Stale>(market, async () => {
    const locked = await deps.cursors.lock(market, payout.sellerId);
    const current = await deps.payouts.find(market, payout.id);
    if (locked === null || current === null || current.state !== 'instructing') {
      return err({ code: 'stale' } as const);
    }
    if (answer.kind === 'accepted') {
      const next = moveTo(current, 'instructed', now, {
        transferExecutionId: answer.transferExecutionId,
      });
      if (!(await deps.payouts.change(market, current, next)))
        return err({ code: 'stale' } as const);
      return ok('instructed' as const);
    }
    const next = moveTo(current, 'not-sent', now, { outcomeCode: answer.code.toLowerCase() });
    if (!(await deps.payouts.change(market, current, next))) return err({ code: 'stale' } as const);
    // The seller is told why, when the refusal is something they can act on; anything else goes to
    // the operators, also an amount above the limit, which no payout should have reached.
    // The platform's balance is not the seller's matter: the slot reopens and nothing is shown.
    const short = answer.code === BALANCE_TOO_LOW;
    const reason = short ? null : blockReasonOfRefusal(answer.code);
    await deps.cursors.save(
      market,
      payout.sellerId,
      {
        lastSlotAt: locked.lastSlotAt,
        nextSlotAt: locked.nextSlotAt,
        zone: locked.zone,
        blockReason: reason,
        evaluatedAt: now,
      },
      now,
    );
    const followed = await followSplit(deps, context, next, now);
    if (!followed.ok) return followed;
    await reopenSlot(deps, market, next, now);
    // A balance that is too low has an alert of its own, with the check of the run.
    if (
      reason === 'payouts-paused' ||
      reason === 'account-under-review' ||
      answer.code === 'payments.transfer.amount-out-of-range'
    ) {
      await deps.securityEvents.record(
        context,
        PayoutAlert.event({ payload: { sellerId: payout.sellerId, reason: 'transfer-refused' } }),
      );
    }
    return ok(short ? ('balance-too-low' as const) : ('not-sent' as const));
  });
  if (!done.ok) return 'unknown';
  if (tally !== null) {
    if (done.value === 'instructed') tally.instructed += 1;
    else tally.notSent += 1;
  }
  return done.value;
}
