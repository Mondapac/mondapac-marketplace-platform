import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext, Result, Temporal } from '@mondapac/shared-kernel';
import type { EventDelivery } from '../../../platform/events/event-delivery';
import { PayoutAlert } from '../../../platform/security-events/security-event-catalogue';
import { PayoutHoldPlaced } from '../domain/audit';
import type { Payout } from '../domain/payout';
import type { MoneyView } from './money-view';
import type { PayoutDependencies } from './payout-dependencies';
import { heldOrdersOf, HOLDS_READ_LIMIT, settlementOf, type Settlement } from './payout-planning';
import type { FencedPayout } from './ports/payout.repository';
import type { TransferEventFailure, TransferEventOutcome } from './transfer-event';

// A transfer that no payout owns (accounting 1.2; docs/design/domain/commission-payouts.md 4.11a).
// payments fences a send whose answer never came, and the payout ends as NOT_SENT: its seller
// orders are free and are paid again. When the transfer turns out to have been made after all, the
// seller has that money twice. The payout stays NOT_SENT; the transfer is posted to the journal as
// money the seller owes, and the next payouts keep it back. When Stripe takes (part of) the transfer
// back, that part is posted as returned and is owed no longer.

const TRY_AGAIN = { code: 'commission-payouts.try-again' } as const;

type Applied = Result<TransferEventOutcome, TransferEventFailure>;

/**
 * Runs `work` once for the delivery, in one unit. Without a delivery (the nightly money check found
 * the transfer) the journal itself is what keeps a second posting out.
 */
async function once(
  deps: PayoutDependencies,
  context: CallContext,
  delivery: EventDelivery | null,
  work: () => Promise<Applied>,
): Promise<Applied> {
  if (delivery === null) return deps.unitOfWork.run(context.market, work);
  const done = await deps.unitOfWork.runOnce<TransferEventOutcome, TransferEventFailure>(
    context.market,
    delivery,
    work,
  );
  if (!done.ok) return done;
  return ok(done.value.handled ? done.value.value : 'already-handled');
}

const alert = (
  deps: PayoutDependencies,
  context: CallContext,
  sellerId: Id<'Seller'>,
  reason: 'transfer-unmatched' | 'transfer-after-abandon' | 'seller-owed',
) => deps.securityEvents.record(context, PayoutAlert.event({ payload: { sellerId, reason } }));

/** The transfer is not the one any payout asked for: an admin looks, nothing is decided. */
export const alertTransferUnmatched = (
  deps: PayoutDependencies,
  context: CallContext,
  delivery: EventDelivery,
  sellerId: Id<'Seller'>,
): Promise<Applied> =>
  once(deps, context, delivery, async () => {
    await alert(deps, context, sellerId, 'transfer-unmatched');
    return ok('alerted');
  });

/**
 * Holds every payout of the seller until an admin has looked: the payout account changed after the
 * lost send, so the money may have gone to an account that was taken over. One hold per transfer.
 */
async function holdForReview(
  deps: PayoutDependencies,
  context: CallContext,
  sellerId: Id<'Seller'>,
  transferExecutionId: Id<'TransferExecution'>,
  now: Temporal.Instant,
): Promise<void> {
  const id = deps.ids.next<'PayoutHold'>();
  const placed = await deps.holds.insertIfAbsent(context.market, {
    id,
    sellerId,
    sellerOrderId: null,
    reason: 'admin-review',
    origin: 'system',
    sourceRef: transferExecutionId,
    placedBy: null,
    placedAt: now,
    releasedAt: null,
    releasedBy: null,
    releaseReason: null,
  });
  if (!placed) return;
  await deps.audit.record(
    context,
    PayoutHoldPlaced.entry(id, {
      after: {
        sellerId,
        sellerOrderId: null,
        reason: 'admin-review',
        sourceRef: transferExecutionId,
      },
    }),
  );
}

/**
 * Whether the payouts made since a late transfer was posted have settled what is out of it. One that
 * sent money first kept back all that the seller owed, unless a debt waited beside money under a hold.
 * What the others kept back may have paid another debt, so it counts only while the seller owes nothing
 * now. `now` is read with the holds, as the next payout reads it.
 */
const isSettledBy = (
  since: readonly { readonly netted: bigint; readonly transfer: bigint }[],
  outstanding: bigint,
  now: Settlement,
): boolean =>
  (now.heldGains === 0n && since.some(({ transfer }) => transfer > 0n)) ||
  (now.receivable === 0n && since.reduce((sum, { netted }) => sum + netted, 0n) >= outstanding);

/**
 * Asks payments once more, right before a payout keeps late transfers back, whether the seller's payout
 * account changed after they were asked for. A change can become known after the transfer's last event;
 * without this nobody would look, and the seller would pay for money a thief may have. `held`: a hold
 * was placed now. A transfer that had its hold, also a released one, is not asked about again.
 */
export async function reviewLateTransfers(
  deps: PayoutDependencies,
  context: CallContext,
  sellerId: Id<'Seller'>,
  posted: readonly FencedPayout[],
): Promise<'clear' | 'held' | 'unavailable'> {
  if (posted.length === 0) return 'clear';
  const { market } = context;
  const ids = posted.map(({ id }) => id);
  const read = await deps.unitOfWork.run(
    market,
    async () => {
      const late = await deps.payouts.lateTransfersOf(market, ids);
      const held = heldOrdersOf(
        await deps.holds.listForSeller(market, sellerId, {
          activeOnly: true,
          limit: HOLDS_READ_LIMIT,
        }),
      );
      const open: { readonly payout: Payout; readonly transferId: Id<'TransferExecution'> }[] = [];
      for (const payout of await deps.payouts.findMany(market, ids)) {
        const transfer = late.get(payout.id);
        // All of it came back, or payouts have kept it back already: nothing is kept for it any more.
        if (transfer === undefined || transfer.returned >= transfer.amount) continue;
        const since = await deps.payouts.countedSince(market, sellerId, transfer.postedAt);
        const now = await balanceOf(deps, market, payout, held);
        if (isSettledBy(since, transfer.amount - transfer.returned, now)) continue;
        const transferId = transfer.transferExecutionId as Id<'TransferExecution'>;
        const holds = await deps.holds.listBySource(market, 'admin-review', transferId);
        if (holds.length === 0) open.push({ payout, transferId });
      }
      return ok(open);
    },
    { readOnly: true },
  );
  if (!read.ok) return 'unavailable';
  const changed: Id<'TransferExecution'>[] = [];
  for (const { payout, transferId } of read.value) {
    const answer = await deps.payments.accountChangedSince(
      context,
      sellerId,
      payout.instructingAt ?? payout.createdAt,
    );
    if (answer === 'unavailable') return 'unavailable';
    if (answer) changed.push(transferId);
  }
  if (changed.length === 0) return 'clear';
  const placed = await deps.unitOfWork.run<true, typeof TRY_AGAIN>(market, async () => {
    if ((await deps.cursors.lock(market, sellerId)) === null) return err(TRY_AGAIN);
    for (const transferId of changed) {
      await holdForReview(deps, context, sellerId, transferId, deps.clock.now());
    }
    return ok(true as const);
  });
  return placed.ok ? 'held' : 'unavailable';
}

/** What the seller owes, or is owed beside the orders still to be paid, now; without `held`, held or not. */
async function balanceOf(
  deps: PayoutDependencies,
  market: MarketContext,
  payout: Payout,
  held: ReadonlySet<string> = new Set(),
): Promise<Settlement> {
  const nets = await deps.ledger.netBySellerOrder(market, payout.sellerId, payout.currency);
  const position = await deps.payouts.position(market, payout.sellerId);
  return settlementOf(nets, position, payout.currency, held);
}

/**
 * Posts what payments knows about the late transfer of a NOT_SENT payout and the journal does not:
 * the transfer itself, once, and what Stripe has taken back of it since the last return. An older
 * event that arrives later finds nothing left to post.
 */
async function postLate(
  deps: PayoutDependencies,
  context: CallContext,
  payout: Payout,
  transfer: { readonly id: Id<'TransferExecution'>; readonly reversed: bigint },
  accountChanged: boolean,
): Promise<Applied> {
  const { market } = context;
  const now = deps.clock.now();
  let late = await deps.payouts.findLateTransfer(market, payout.id);
  if (late !== null && late.transferExecutionId !== transfer.id) {
    await alert(deps, context, payout.sellerId, 'transfer-unmatched');
    return ok('alerted');
  }
  let posted = false;
  if (late === null) {
    await deps.payouts.postLateTransfer(market, payout, transfer.id, now);
    late = {
      transferExecutionId: transfer.id,
      amount: payout.transfer,
      returned: 0n,
      returns: 0,
      postedAt: now,
    };
    await alert(deps, context, payout.sellerId, 'transfer-after-abandon');
    posted = true;
  }
  // Also when the change became known only after the transfer was posted, while money is still out.
  if (accountChanged && (posted || transfer.reversed < late.amount)) {
    await holdForReview(deps, context, payout.sellerId, transfer.id, now);
  }
  const returned = transfer.reversed - late.returned;
  if (returned > 0n) {
    const before = (await balanceOf(deps, market, payout)).credit;
    await deps.payouts.postLateReturn(market, payout, late, returned, now);
    // The money was already kept back from a payout: the platform owes it, and the next one gives it back.
    if ((await balanceOf(deps, market, payout)).credit > before) {
      await alert(deps, context, payout.sellerId, 'seller-owed');
    }
    posted = true;
  }
  return ok(posted ? 'late-posted' : 'unchanged');
}

/**
 * `payments.transfer-changed.v1` for a transfer no payout holds. payments is asked for the transfer
 * by its id; its instruction key is the payout it was made for.
 *
 * - The payout is on its way (`instructing`), or took the transfer meanwhile: its acceptance is
 *   still committing, so the delivery is retried.
 * - Nothing was sent, or it is not known yet (refused, abandoned, reserved, sending): nothing to do.
 * - Executed, and the payout is `not-sent`: the transfer arrived late and is posted.
 * - Anything that does not agree (no such payout, another seller, amount or currency, a payout that
 *   was never sent): an alert, and nothing is posted. The money check, which comes without a
 *   delivery, has its own alert: it is told `unchanged`.
 */
export async function applyUnownedTransfer(
  deps: PayoutDependencies,
  context: CallContext,
  input: {
    readonly delivery: EventDelivery | null;
    readonly transferExecutionId: Id<'TransferExecution'>;
    readonly sellerId: unknown;
  },
): Promise<Applied> {
  const { market } = context;
  const { delivery, transferExecutionId } = input;
  const seller = typeof input.sellerId === 'string' ? parseId<'Seller'>(input.sellerId) : null;
  if (seller === null || !seller.ok) return err({ code: 'validation.failed' });

  const transfer = await deps.payments.transferOf(context, transferExecutionId);
  if (transfer === 'unavailable' || transfer === null) return err(TRY_AGAIN);
  if (transfer.state !== 'executed' && transfer.state !== 'failed') {
    return once(deps, context, delivery, () => Promise.resolve(ok('unchanged')));
  }
  const unmatched = (): Promise<Applied> =>
    delivery === null
      ? Promise.resolve(ok('unchanged'))
      : alertTransferUnmatched(deps, context, delivery, seller.value);

  const key = parseId<'Payout'>(transfer.instructionKey);
  if (!key.ok) return unmatched();
  const read = await deps.unitOfWork.run(
    market,
    async () => ok(await deps.payouts.find(market, key.value)),
    { readOnly: true },
  );
  if (!read.ok) return err(TRY_AGAIN);
  const payout = read.value;
  if (payout === null) return unmatched();
  if (payout.state === 'instructing' || payout.transferExecutionId === transferExecutionId) {
    return err(TRY_AGAIN);
  }
  if (
    transfer.state === 'failed' ||
    payout.state !== 'not-sent' ||
    transfer.sellerId !== payout.sellerId ||
    seller.value !== payout.sellerId ||
    transfer.amountMinor !== payout.transfer ||
    transfer.currency !== payout.currency ||
    transfer.reversedMinor > payout.transfer
  ) {
    return unmatched();
  }

  // Counted from when the transfer was asked for: the account it went to is the one of that moment.
  const accountChanged = await deps.payments.accountChangedSince(
    context,
    payout.sellerId,
    payout.instructingAt ?? payout.createdAt,
  );
  if (accountChanged === 'unavailable') return err(TRY_AGAIN);

  return once(deps, context, delivery, async () => {
    // The seller's lock: no payout is planned between the posting and what it changes.
    const locked = await deps.cursors.lock(market, payout.sellerId);
    const current = await deps.payouts.find(market, payout.id);
    if (locked === null || current?.state !== 'not-sent') return err(TRY_AGAIN);
    return postLate(
      deps,
      context,
      current,
      { id: transferExecutionId, reversed: transfer.reversedMinor },
      accountChanged,
    );
  });
}

/** The late transfer of a payout, for an admin. */
export interface LateTransferView {
  readonly amount: MoneyView;
  /** When it was posted, soon after payments learned of it. */
  readonly postedAt: Temporal.Instant;
  /** What Stripe took back of it. */
  readonly returned: MoneyView;
  /**
   * What the platform owes this seller in total, because payouts kept back more than the seller
   * owes now. One figure for the seller, not for this transfer; zero while none of it was taken back.
   */
  readonly sellerCredit: MoneyView;
  /**
   * The seller's payout account changed after this transfer was asked for, and the hold placed for
   * that is still active: the money may not have reached the seller.
   */
  readonly accountUnderReview: boolean;
}

/** Reads the late transfer of a payout inside the caller's open unit; null when there is none. */
export async function viewLateTransfer(
  deps: PayoutDependencies,
  market: MarketContext,
  payout: Payout,
): Promise<LateTransferView | null> {
  if (payout.state !== 'not-sent') return null;
  const late = await deps.payouts.findLateTransfer(market, payout.id);
  if (late === null) return null;
  const credit = late.returned > 0n ? (await balanceOf(deps, market, payout)).credit : 0n;
  const holds = await deps.holds.listBySource(market, 'admin-review', late.transferExecutionId);
  const { currency } = payout;
  return {
    amount: { amountMinor: late.amount, currency },
    postedAt: late.postedAt,
    returned: { amountMinor: late.returned, currency },
    sellerCredit: { amountMinor: credit, currency },
    accountUnderReview: holds.some((hold) => hold.releasedAt === null),
  };
}
