import { err, ok } from '@mondapac/shared-kernel';
import type { Id, Result, Temporal } from '@mondapac/shared-kernel';
import type { ApprovalMode } from './payout-terms';

// The payout (Phase 5 package 6d; G2 3.6): one transfer of the money of several delivered seller
// orders to a seller's connected account. This file is the state machine and the rules of
// creating and approving one; it reads and writes nothing. The id is the instruction key sent to
// payments: stored before any call, never reused (a retry after a failure is a new payout).

export const PAYOUT_STATES = [
  'pending',
  'awaiting-approval',
  'queued',
  'approved',
  'instructing',
  'instructed',
  'paid',
  'failed',
  'not-sent',
  'voided',
  'settled-by-netting',
] as const;
export type PayoutState = (typeof PAYOUT_STATES)[number];

/**
 * A seller has at most one payout in these states (the partial unique index). A `queued` part of a
 * split is not live, but it keeps every other payout of the seller out until its split has ended.
 */
export const LIVE_STATES: readonly PayoutState[] = [
  'pending',
  'awaiting-approval',
  'approved',
  'instructing',
];

/** States whose money counts as paid out to the seller (for the receivable). */
export const COUNTED_STATES: readonly PayoutState[] = [
  'instructing',
  'instructed',
  'paid',
  'settled-by-netting',
];

/** Live or queued, its money not counted as paid: what it nets is still to be kept back. */
export const UNSENT_NETTING_STATES: readonly PayoutState[] = [
  'pending',
  'awaiting-approval',
  'queued',
  'approved',
];

/** A payout that ended here did not pay: its seller orders are proposed again. */
export const FREEING_STATES: readonly PayoutState[] = ['voided', 'not-sent', 'failed'];

/** A payout that ended here did. */
const SETTLED_STATES: readonly PayoutState[] = ['paid', 'settled-by-netting'];
/** Mondapac owes the invoice for the commission of its orders (tax 3.5); without orders there is none. */
export const owesInvoice = ({ state, gross }: Pick<Payout, 'state' | 'gross'>): boolean =>
  SETTLED_STATES.includes(state) && gross > 0n;

const TRANSITIONS: Readonly<Record<PayoutState, readonly PayoutState[]>> = {
  pending: ['instructing', 'voided'],
  'awaiting-approval': ['approved', 'voided'],
  // A later part of a split: it starts when the part before it is paid.
  queued: ['approved', 'voided'],
  approved: ['instructing', 'voided'],
  instructing: ['instructed', 'not-sent'],
  instructed: ['paid', 'failed'],
  paid: [],
  failed: [],
  'not-sent': [],
  voided: [],
  'settled-by-netting': [],
};

export const canTransition = (from: PayoutState, to: PayoutState): boolean =>
  TRANSITIONS[from].includes(to);

export const isLive = (state: PayoutState): boolean => LIVE_STATES.includes(state);

export const isFinal = (state: PayoutState): boolean => TRANSITIONS[state].length === 0;

/**
 * Why a MANUAL payout waits for an admin: the seller's first payout, the terms say so, or it is more
 * than one transfer may carry (also what is left of such a payout that did not finish).
 */
export const APPROVAL_REASONS = ['first-payout', 'terms', 'above-limit'] as const;
export type ApprovalReason = (typeof APPROVAL_REASONS)[number];

/** What the admin says they checked before one transfer goes above the limit. */
export const ABOVE_LIMIT_REASONS = [
  'order-checked',
  'buyer-confirmed',
  'seller-confirmed',
] as const;
export type AboveLimitReason = (typeof ABOVE_LIMIT_REASONS)[number];

export const isAboveLimitReason = (value: unknown): value is AboveLimitReason =>
  typeof value === 'string' && (ABOVE_LIMIT_REASONS as readonly string[]).includes(value);

/** Our own outcome codes; payments' refusal codes are stored as given. */
export const OUTCOME_CODES = [
  /** The fence held and the quarantine pass found no transfer: nothing was sent. */
  'payout-unwound',
  /** payments reports the transfer failed after it was created. */
  'transfer-failed',
  /** payments reports the send refused (found by lookup, the code of the refusal unknown). */
  'transfer-refused',
  'voided.hold',
  'voided.amount-changed',
  'voided.access',
  'voided.account-not-ready',
  'voided.second-factor',
  'voided.business-id-recheck',
  /** The Market's limit per transfer is not the one the split (or the approval) was made for. */
  'voided.limit-changed',
  /** The seller's payout account changed after the approval of a split. */
  'voided.account-changed',
  /** It was not sent by the end of its approval (`approvalEndsAt`): it is planned again. */
  'voided.approval-expired',
  /** An earlier part of the split did not pay, so the later ones never start. */
  'voided.split-stopped',
] as const;
export type OutcomeCode = (typeof OUTCOME_CODES)[number];

/** payments' refusal of a transfer the platform's Stripe balance does not cover. */
export const BALANCE_TOO_LOW = 'payments.transfer.insufficient-platform-balance';

/**
 * Whether the slot of this payout still waits for a payout: it was not sent, for a reason that is
 * not the seller's own, or it was cancelled after its approval, perhaps after days of waiting for
 * money. The run makes a new payout for the same slot, and not a week later. For a split see
 * {@link splitLeavesSlotOpen}.
 */
export const leavesSlotOpen = (payout: Payout): boolean =>
  payout.split === null &&
  ((payout.state === 'not-sent' &&
    (payout.outcomeCode === BALANCE_TOO_LOW || payout.outcomeCode === 'payout-unwound')) ||
    (payout.state === 'voided' && payout.approval !== null));

/**
 * Whether the slot of a split still waits for a payout: the part that stopped it was cancelled. One
 * that was sent and refused has answered the slot (`followSplit`).
 */
export const splitLeavesSlotOpen = (parts: readonly Payout[]): boolean =>
  parts.find((part) => FREEING_STATES.includes(part.state))?.state === 'voided';

export interface PayoutItem {
  readonly sellerOrderId: Id<'SellerOrder'>;
  /** The seller order's net amount when taken, minor units, at least 1. */
  readonly amount: bigint;
}

export interface PayoutApproval {
  readonly approvedBy: Id<'Account'>;
  readonly approvedAt: Temporal.Instant;
  /** The amount the admin saw and echoed: always the transfer. */
  readonly approvedTransfer: bigint;
}

/**
 * The part a payout is of a split: the seller is owed more than one transfer may carry, so the money
 * goes in several payouts, one after the other, under one approval of the total.
 */
export interface PayoutSplit {
  readonly id: Id<'PayoutSplit'>;
  readonly partNo: number;
  readonly partCount: number;
  /** What all parts transfer together: the amount the admin approves. */
  readonly total: bigint;
  /** The limit per transfer the split was made for. */
  readonly limit: bigint;
}

export interface Payout {
  /** Also the instruction key. */
  readonly id: Id<'Payout'>;
  readonly sellerId: Id<'Seller'>;
  readonly currency: string;
  /** The sum of the items; zero for a payout that only gives money back. */
  readonly gross: bigint;
  /**
   * Kept back of what the seller owes. Below zero: given back on top of the items, because the
   * platform owed the seller (earlier payouts kept back too much, or a paid order is worth more now).
   */
  readonly netted: bigint;
  /** Gross less netted. */
  readonly transfer: bigint;
  readonly approvalMode: ApprovalMode;
  readonly approvalReason: ApprovalReason | null;
  readonly minimum: bigint;
  readonly slotAt: Temporal.Instant;
  readonly state: PayoutState;
  readonly approval: PayoutApproval | null;
  readonly transferExecutionId: string | null;
  readonly outcomeCode: string | null;
  readonly instructingAt: Temporal.Instant | null;
  readonly abandonedAt: Temporal.Instant | null;
  readonly createdAt: Temporal.Instant;
  readonly stateChangedAt: Temporal.Instant;
  readonly version: number;
  /** Null for a payout of one transfer within the limit. */
  readonly split: PayoutSplit | null;
  /** Why the admin let this one transfer go above the limit; null for every other payout. */
  readonly aboveLimitReason: AboveLimitReason | null;
}

export interface NewPayout {
  readonly id: Id<'Payout'>;
  readonly sellerId: Id<'Seller'>;
  readonly currency: string;
  readonly items: readonly PayoutItem[];
  readonly netted: bigint;
  readonly approvalMode: ApprovalMode;
  readonly firstPayout: boolean;
  /** An admin decides whatever the terms say: what is left of a split that did not finish. */
  readonly afterStoppedSplit?: boolean;
  readonly minimum: bigint;
  readonly slotAt: Temporal.Instant;
  readonly now: Temporal.Instant;
}

/**
 * A new payout, in the state the run creates it in (4.7 step 4): nothing to transfer settles by
 * netting at once; the seller's first payout, or any payout of a MANUAL seller, waits for an admin;
 * every other payout is instructed in the same unit.
 */
export function openPayout(input: NewPayout): Payout {
  const gross = input.items.reduce((sum, item) => sum + item.amount, 0n);
  const transfer = gross - input.netted;
  const isEmpty = gross === 0n && input.netted === 0n;
  if (isEmpty || transfer < 0n || input.items.some((i) => i.amount < 1n)) {
    throw new RangeError('openPayout: the amounts do not add up');
  }
  const settled = transfer === 0n;
  const reason = approvalReasonOf(input);
  const manual = !settled && reason !== null;
  const state: PayoutState = settled
    ? 'settled-by-netting'
    : manual
      ? 'awaiting-approval'
      : 'instructing';
  return {
    id: input.id,
    sellerId: input.sellerId,
    currency: input.currency,
    gross,
    netted: input.netted,
    transfer,
    approvalMode: manual ? 'MANUAL' : 'AUTO',
    approvalReason: manual ? reason : null,
    minimum: input.minimum,
    slotAt: input.slotAt,
    state,
    approval: null,
    transferExecutionId: null,
    outcomeCode: null,
    instructingAt: state === 'instructing' ? input.now : null,
    abandonedAt: null,
    createdAt: input.now,
    stateChangedAt: input.now,
    version: 1,
    split: null,
    aboveLimitReason: null,
  };
}

const approvalReasonOf = (
  input: Pick<NewPayout, 'firstPayout' | 'approvalMode' | 'afterStoppedSplit'>,
): ApprovalReason | null =>
  input.firstPayout
    ? 'first-payout'
    : input.approvalMode === 'MANUAL'
      ? 'terms'
      : input.afterStoppedSplit === true
        ? 'above-limit'
        : null;

// ---------------------------------------------------------------------------------------------
// More money than one transfer may carry

export interface SplitPart {
  readonly items: readonly PayoutItem[];
  readonly netted: bigint;
}

/**
 * The parts of a payout above the limit, from its items in the order they are paid (oldest first).
 * What the seller owes is taken from the first part. What the platform gives back goes out first and
 * is cut at the limit, as it is no order. A part takes the next seller order while its
 * transfer stays within the limit; a seller order is never cut, so one worth more than the limit is
 * a part of its own, above it.
 */
export function splitItems(
  items: readonly PayoutItem[],
  netted: bigint,
  limit: bigint,
): readonly SplitPart[] {
  const parts: SplitPart[] = [];
  let current: PayoutItem[] = [];
  let owed = netted;
  let transfer = -netted;
  while (transfer > limit) {
    parts.push({ items: [], netted: -limit });
    owed += limit;
    transfer -= limit;
  }
  for (const item of items) {
    // A part that transfers nothing yet takes the next one whatever it is worth.
    if (transfer > 0n && transfer + item.amount > limit) {
      parts.push({ items: current, netted: owed });
      current = [];
      owed = 0n;
      transfer = 0n;
    }
    current.push(item);
    transfer += item.amount;
  }
  if (transfer < 1n) throw new RangeError('splitItems: there is nothing to transfer');
  parts.push({ items: current, netted: owed });
  return parts;
}

export interface NewSplit extends Omit<NewPayout, 'id'> {
  readonly splitId: Id<'PayoutSplit'>;
  /** The Market's limit per transfer; what is transferred together is above it. */
  readonly limit: bigint;
  readonly nextId: () => Id<'Payout'>;
}

/**
 * A payout above the limit, as its parts: the first waits for an admin, the others wait their turn.
 * It is one part when a single seller order is worth more than the limit.
 */
export function openSplit(
  input: NewSplit,
): readonly { readonly payout: Payout; readonly items: readonly PayoutItem[] }[] {
  const { splitId, limit, nextId, ...plan } = input;
  const total = plan.items.reduce((sum, item) => sum + item.amount, 0n) - plan.netted;
  if (total <= limit) throw new RangeError('openSplit: the transfer is within the limit');
  const parts = splitItems(plan.items, plan.netted, limit);
  const approvalReason = approvalReasonOf(plan) ?? 'above-limit';
  return parts.map((part, index) => ({
    items: part.items,
    payout: {
      ...openPayout({ ...plan, ...part, id: nextId(), approvalMode: 'MANUAL' }),
      state: index === 0 ? 'awaiting-approval' : 'queued',
      approvalReason,
      split: { id: splitId, partNo: index + 1, partCount: parts.length, total, limit },
    },
  }));
}

/** Whether this payout is a part whose one transfer is above the limit. */
export const isAboveLimit = (payout: Payout): boolean =>
  payout.split !== null && payout.transfer > payout.split.limit;

export type ApproveRefusal =
  | { readonly code: 'commission-payouts.payout.not-awaiting-approval' }
  | { readonly code: 'commission-payouts.payout.amount-changed' };

/**
 * An admin approves a waiting payout with the transfer amount they saw (approval binds the
 * amount). Marks only: no money moves in the admin's request; the worker instructs it.
 */
export function approve(
  payout: Payout,
  echoed: bigint,
  admin: Id<'Account'>,
  now: Temporal.Instant,
): Result<Payout, ApproveRefusal> {
  if (payout.state !== 'awaiting-approval') {
    return err({ code: 'commission-payouts.payout.not-awaiting-approval' });
  }
  if (echoed !== payout.transfer) return err({ code: 'commission-payouts.payout.amount-changed' });
  return ok({
    ...payout,
    state: 'approved',
    approval: { approvedBy: admin, approvedAt: now, approvedTransfer: payout.transfer },
    stateChangedAt: now,
    version: payout.version + 1,
  });
}

export type ApproveSplitRefusal =
  ApproveRefusal | { readonly code: 'commission-payouts.payout.above-limit-reason-required' };

/**
 * An admin approves a split with the total they saw. The one approval is written on every part, so
 * each later part starts by itself. When a part is above the limit the admin says why; the reason is
 * written on those parts only.
 */
export function approveSplit(
  parts: readonly Payout[],
  echoed: bigint,
  reason: AboveLimitReason | null,
  admin: Id<'Account'>,
  now: Temporal.Instant,
): Result<readonly Payout[], ApproveSplitRefusal> {
  const [first, ...later] = parts;
  if (
    first?.split?.partNo !== 1 ||
    first.state !== 'awaiting-approval' ||
    parts.length !== first.split.partCount ||
    later.some((part) => part.state !== 'queued' || part.approval !== null)
  ) {
    return err({ code: 'commission-payouts.payout.not-awaiting-approval' });
  }
  const total = parts.reduce((sum, part) => sum + part.transfer, 0n);
  if (total !== first.split.total || echoed !== total) {
    return err({ code: 'commission-payouts.payout.amount-changed' });
  }
  if (reason === null && parts.some(isAboveLimit)) {
    return err({ code: 'commission-payouts.payout.above-limit-reason-required' });
  }
  return ok(
    parts.map((part) => ({
      ...part,
      ...(part === first ? { state: 'approved' as const, stateChangedAt: now } : {}),
      approval: { approvedBy: admin, approvedAt: now, approvedTransfer: part.transfer },
      aboveLimitReason: isAboveLimit(part) ? reason : null,
      version: part.version + 1,
    })),
  );
}

/** The payout in `to`, with `patch` applied; throws on a transition the machine does not have. */
export function moveTo(
  payout: Payout,
  to: PayoutState,
  now: Temporal.Instant,
  patch: Partial<
    Pick<Payout, 'transferExecutionId' | 'outcomeCode' | 'instructingAt' | 'abandonedAt'>
  > = {},
): Payout {
  if (!canTransition(payout.state, to)) {
    throw new RangeError(`moveTo: ${payout.state} -> ${to} is not a transition of a payout`);
  }
  return { ...payout, ...patch, state: to, stateChangedAt: now, version: payout.version + 1 };
}

// ---------------------------------------------------------------------------------------------
// What a seller is told

/** The reasons the seller view gives for a payout that is not on its way (design 5.4). */
export const BLOCK_REASONS = [
  'below-minimum',
  'awaiting-approval',
  'account-not-ready',
  'cooling-off',
  'payouts-paused',
  // Somebody said a change of the payout account was not theirs: an admin has to look first.
  'account-under-review',
  'zone-missing',
  'second-factor-required',
  'business-id-recheck',
  // Never on a cursor (its CHECK has no such value): worked out when the seller looks.
  'payouts-not-open',
] as const;
export type BlockReason = (typeof BLOCK_REASONS)[number];

export const isBlockReason = (value: unknown): value is BlockReason =>
  typeof value === 'string' && (BLOCK_REASONS as readonly string[]).includes(value);

/**
 * What a seller is shown for a definite refusal of payments (the codes as given, Ali PC). Those
 * about the seller's own account are specific; an amount above the limit waits for an admin; every other refusal
 * is the platform's to sort out and reads as a pause.
 */
export function blockReasonOfRefusal(code: string): BlockReason {
  switch (code) {
    case 'payments.transfer.account-not-ready':
      return 'account-not-ready';
    case 'payments.transfer.account-under-review':
      return 'account-under-review';
    case 'payments.transfer.cooling-off':
      return 'cooling-off';
    case 'payments.transfer.amount-out-of-range':
      return 'awaiting-approval';
    default:
      return 'payouts-paused';
  }
}

/**
 * What the last payout run found: every payout could go (`enough`), some wait for money (`short`),
 * or the platform's balance could not be read (`unreadable`), and then nothing was sent.
 */
export const FUNDING_OUTCOMES = ['enough', 'short', 'unreadable'] as const;
export type FundingOutcome = (typeof FUNDING_OUTCOMES)[number];
