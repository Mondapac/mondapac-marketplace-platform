import { err, money, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import { MAX_AUDITED_PARTS, PayoutApproved } from '../domain/audit';
import {
  approve,
  approveSplit,
  isAboveLimit,
  isAboveLimitReason,
  type AboveLimitReason,
  type ApprovalReason,
  type BlockReason,
  type Payout,
  type PayoutItem,
  type PayoutState,
} from '../domain/payout';
import type { ApprovalMode } from '../domain/payout-terms';
import { COMMISSION_PAYOUTS_PAYOUT_APPROVE } from '../contracts/permissions';
import type { PayoutDependencies } from './payout-dependencies';
import { viewLateTransfer, type LateTransferView } from './late-transfer-flow';
import { startOfMarketDay } from './payout-planning';
import type { MoneyView } from './money-view';
import type { PayoutStep, PayoutWithItems } from './ports/payout.repository';
import { transferLimit } from './split-flow';
import { isActingAs, spendStepUp, type StepUpFailure } from './step-up';

// What an admin does with payouts (package 6d): list them, read one with what an approver needs,
// and approve one that waits. Approval marks the payout and binds the amount the admin saw (of a
// split, the total of its parts); the worker, not this request, instructs the transfer.

type Fields = readonly { path: string; code: string }[];

export type PayoutFailure =
  | { readonly code: 'access.denied' }
  | { readonly code: 'validation.failed'; readonly fields: Fields }
  /** Unknown, or another Market's, payout: byte-identical. */
  | { readonly code: 'commission-payouts.payout-not-found' }
  | { readonly code: 'commission-payouts.payout.not-awaiting-approval' }
  /** The amount the admin echoed is not the transfer amount now. */
  | { readonly code: 'commission-payouts.payout.amount-changed' }
  /** One transfer is above the limit: the admin must say what they checked. */
  | { readonly code: 'commission-payouts.payout.above-limit-reason-required' }
  /** The admin may approve payouts, but not permit a transfer above the limit. */
  | { readonly code: 'commission-payouts.payout.above-limit-not-allowed' }
  /** payments cannot permit the transfer: the seller has no payout account that is ready. */
  | { readonly code: 'commission-payouts.payout.account-not-ready' }
  | { readonly code: 'commission-payouts.unavailable' }
  /** The store search could not be resolved by sellers: refused, never every row. */
  | { readonly code: 'commission-payouts.search-unavailable' }
  | StepUpFailure;

export type { MoneyView };

export interface PayoutRowView {
  readonly payoutId: Id<'Payout'>;
  readonly sellerId: Id<'Seller'>;
  readonly storeName: string | null;
  readonly state: PayoutState;
  readonly gross: MoneyView;
  readonly netted: MoneyView;
  readonly transfer: MoneyView;
  readonly approvalMode: ApprovalMode;
  readonly approvalReason: ApprovalReason | null;
  readonly slotAt: Temporal.Instant;
  readonly outcomeCode: string | null;
  readonly createdAt: Temporal.Instant;
  readonly stateChangedAt: Temporal.Instant;
  /** The part this payout is of a split; null for a payout of one transfer within the limit. */
  readonly split: {
    readonly partNo: number;
    readonly partCount: number;
    readonly total: MoneyView;
  } | null;
}

export const splitViewOf = (payout: Payout): PayoutRowView['split'] =>
  payout.split === null
    ? null
    : {
        partNo: payout.split.partNo,
        partCount: payout.split.partCount,
        total: { amountMinor: payout.split.total, currency: payout.currency },
      };

export interface PayoutPartView {
  readonly payoutId: Id<'Payout'>;
  readonly partNo: number;
  readonly state: PayoutState;
  readonly netted: MoneyView;
  readonly transfer: MoneyView;
  readonly orderCount: number;
  /** One seller order worth more than the limit: this transfer needs the admin's reason. */
  readonly aboveLimit: boolean;
  readonly aboveLimitReason: AboveLimitReason | null;
}

/** A payout can hold over 10,000 seller orders: the detail never carries them all. */
export const PAYOUT_DETAIL_ITEMS = 100;

export interface PayoutDetailView extends PayoutRowView {
  readonly approval: {
    readonly approvedBy: Id<'Account'>;
    /** The admin's display name; null when it cannot be read. */
    readonly approvedByName: string | null;
    readonly approvedAt: Temporal.Instant;
    readonly approvedTransfer: MoneyView;
  } | null;
  /** The seller orders in the payout. */
  readonly orderCount: number;
  /** Mondapac's tax invoice for its commission can be opened. */
  readonly hasTaxInvoice: boolean;
  /**
   * The first {@link PAYOUT_DETAIL_ITEMS} of them, for a panel older than the orders list
   * (`payout-orders-flow`), which reads any number a page at a time.
   */
  readonly items: readonly {
    readonly sellerOrderId: Id<'SellerOrder'>;
    /** The order and its reference; null when the admin may not see orders or they cannot be read. */
    readonly orderId: Id<'Order'> | null;
    readonly reference: string | null;
    readonly amount: MoneyView;
  }[];
  /** From the seller's last payout evaluation; `unknown` before the first. */
  readonly accountReadiness: 'ready' | 'not-ready' | 'unknown';
  /** When the seller's payout account last changed; null when it never did or is not known. */
  readonly lastBankChangeAt: Temporal.Instant | null;
  /** False when payments could not say (or not to this admin): then the null above says nothing. */
  readonly bankChangeKnown: boolean;
  /** Every part of the split, in the order they are paid; empty for a payout of one transfer. */
  readonly parts: readonly PayoutPartView[];
  /** Every state the payout went through, the first one first. */
  readonly history: readonly {
    readonly state: PayoutState;
    readonly at: Temporal.Instant;
    /** The admin who approved, and their display name when it can be read; null for the system. */
    readonly admin: { readonly accountId: Id<'Account'>; readonly name: string | null } | null;
    readonly outcomeCode: string | null;
  }[];
  /** The transfer that arrived after this payout was given up as not sent; null for every other. */
  readonly lateTransfer: LateTransferView | null;
  readonly limits: {
    /** The most one transfer may be (Market config). */
    readonly perTransfer: MoneyView;
    /** What went to payments today (the Market's day) in all payouts. */
    readonly todayTotal: MoneyView;
    /** The daily total above which the platform alerts. */
    readonly dailyAlertLevel: MoneyView;
    readonly overDailyAlertLevel: boolean;
    readonly transferAboveLimit: boolean;
  } | null;
}

const adminOf = (context: CallContext) =>
  context.actor.kind === 'authenticated' && context.actor.population === 'admin'
    ? context.actor
    : null;

const moneyOf = (amountMinor: bigint, currency: string): MoneyView => ({ amountMinor, currency });

const rowOf = (payout: Payout, storeName: string | null): PayoutRowView => ({
  payoutId: payout.id,
  sellerId: payout.sellerId,
  storeName,
  state: payout.state,
  gross: moneyOf(payout.gross, payout.currency),
  netted: moneyOf(payout.netted, payout.currency),
  transfer: moneyOf(payout.transfer, payout.currency),
  approvalMode: payout.approvalMode,
  approvalReason: payout.approvalReason,
  slotAt: payout.slotAt,
  outcomeCode: payout.outcomeCode,
  createdAt: payout.createdAt,
  stateChangedAt: payout.stateChangedAt,
  split: splitViewOf(payout),
});

const idOf = <K extends string>(value: unknown): Id<K> | null => {
  const parsed = typeof value === 'string' ? parseId<K>(value) : null;
  return parsed !== null && parsed.ok ? parsed.value : null;
};

async function storeNames(
  deps: PayoutDependencies,
  context: CallContext,
  payouts: readonly Payout[],
): Promise<ReadonlyMap<Id<'Seller'>, string | null>> {
  const ids = [...new Set(payouts.map((payout) => payout.sellerId))];
  const names = ids.length === 0 ? new Map() : await deps.sellerNames.storeNames(context, ids);
  // A name that cannot be read degrades to the id; the payout is shown all the same.
  return names === 'unavailable' ? new Map() : names;
}

/** An admin reads one payout with its seller orders and what an approver needs to decide. */
export async function viewPayout(
  deps: PayoutDependencies,
  context: CallContext,
  input: { readonly payoutId: unknown },
): Promise<Result<PayoutDetailView, PayoutFailure>> {
  if (adminOf(context) === null) return err({ code: 'access.denied' });
  const payoutId = idOf<'Payout'>(input?.payoutId);
  if (payoutId === null) {
    return err({ code: 'validation.failed', fields: [{ path: 'payoutId', code: 'format' }] });
  }
  const market = context.market;
  const now = deps.clock.now();
  const limits = deps.payoutPolicy.limits(market);
  const found = await deps.unitOfWork.run<
    {
      readonly payout: Payout;
      readonly items: readonly PayoutItem[];
      readonly parts: readonly PayoutWithItems[];
      readonly blockReason: BlockReason | null;
      readonly evaluated: boolean;
      readonly today: bigint;
      readonly lateTransfer: LateTransferView | null;
      readonly history: readonly PayoutStep[];
      readonly hasTaxInvoice: boolean;
    },
    PayoutFailure
  >(
    market,
    async () => {
      const stored = await deps.payouts.findWithItems(market, payoutId);
      if (stored === null) return err({ code: 'commission-payouts.payout-not-found' } as const);
      const cursor = await deps.cursors.find(market, stored.payout.sellerId);
      const today =
        limits === null
          ? 0n
          : await deps.payouts.sumTransferredSince(
              market,
              startOfMarketDay(deps.payoutPolicy.marketTimeZone(market), now),
            );
      return ok({
        ...stored,
        parts:
          stored.payout.split === null
            ? []
            : await deps.payouts.findSplit(market, stored.payout.split.id),
        blockReason: cursor?.blockReason ?? null,
        evaluated: cursor?.evaluatedAt != null,
        today,
        lateTransfer: await viewLateTransfer(deps, market, stored.payout),
        history: await deps.payouts.listHistory(market, payoutId),
        hasTaxInvoice: await deps.payouts.hasCommissionInvoice(market, payoutId),
      });
    },
    { readOnly: true },
  );
  if (!found.ok) return found;
  const { payout, items, parts, blockReason, evaluated, today, lateTransfer, history } =
    found.value;
  const approvers = [payout.approval?.approvedBy, ...history.map(({ admin }) => admin)];
  const [names, bankChange, labels, admins] = await Promise.all([
    storeNames(deps, context, [payout]),
    deps.payments.lastAccountChange(context, payout.sellerId),
    deps.orderLabels.labelsOf(context, {
      sellerOrderIds: items.slice(0, PAYOUT_DETAIL_ITEMS).map((i) => i.sellerOrderId),
    }),
    deps.adminNames.namesOf(context, [...new Set(approvers.filter((admin) => admin != null))]),
  ]);
  const currency = payout.currency;
  return ok({
    ...rowOf(payout, names.get(payout.sellerId) ?? null),
    approval:
      payout.approval === null
        ? null
        : {
            approvedBy: payout.approval.approvedBy,
            approvedByName: admins.get(payout.approval.approvedBy) ?? null,
            approvedAt: payout.approval.approvedAt,
            approvedTransfer: moneyOf(payout.approval.approvedTransfer, currency),
          },
    orderCount: items.length,
    hasTaxInvoice: found.value.hasTaxInvoice,
    items: items.slice(0, PAYOUT_DETAIL_ITEMS).map((item) => ({
      sellerOrderId: item.sellerOrderId,
      orderId: labels.sellerOrders.get(item.sellerOrderId)?.orderId ?? null,
      reference: labels.sellerOrders.get(item.sellerOrderId)?.reference ?? null,
      amount: moneyOf(item.amount, currency),
    })),
    accountReadiness: !evaluated
      ? 'unknown'
      : blockReason === 'account-not-ready'
        ? 'not-ready'
        : 'ready',
    lastBankChangeAt: bankChange === 'unavailable' ? null : bankChange,
    bankChangeKnown: bankChange !== 'unavailable',
    parts: parts.map(({ payout: part, items: partItems }) => ({
      payoutId: part.id,
      partNo: part.split!.partNo,
      state: part.state,
      netted: moneyOf(part.netted, currency),
      transfer: moneyOf(part.transfer, currency),
      orderCount: partItems.length,
      aboveLimit: isAboveLimit(part),
      aboveLimitReason: part.aboveLimitReason,
    })),
    history: history.map(({ state, at, admin, code }) => ({
      state,
      at,
      admin: admin === null ? null : { accountId: admin, name: admins.get(admin) ?? null },
      outcomeCode: code,
    })),
    lateTransfer,
    limits:
      limits === null || limits.currency !== currency
        ? null
        : {
            perTransfer: moneyOf(limits.maxTransferMinor, currency),
            todayTotal: moneyOf(today, currency),
            dailyAlertLevel: moneyOf(limits.dailyAlertMinor, currency),
            overDailyAlertLevel:
              today + (payout.split?.total ?? payout.transfer) > limits.dailyAlertMinor,
            transferAboveLimit: payout.transfer > limits.maxTransferMinor,
          },
  });
}

const AMOUNT = /^[0-9]{1,15}$/;

export interface ApprovedPayoutView {
  readonly payoutId: Id<'Payout'>;
  readonly state: PayoutState;
  readonly transfer: MoneyView;
  readonly approvedBy: Id<'Account'>;
  readonly approvedAt: Temporal.Instant;
}

/**
 * What a two-step code of an approval is given for: this payout, this amount and this reason. The
 * same words are built here and in the unit that spends the code, from what is stored.
 */
const approvalSubject = (payout: Payout, reason: AboveLimitReason | null): string =>
  `${payout.id}:${payout.split?.total ?? payout.transfer}:${reason ?? 'none'}`;

/** The payout (or every part of its split) approved, checked against the limit of now. */
async function approvalOf(
  deps: PayoutDependencies,
  context: CallContext,
  payout: Payout,
  input: { readonly echoed: bigint; readonly reason: AboveLimitReason | null },
  admin: Id<'Account'>,
  now: Temporal.Instant,
): Promise<
  Result<{ readonly before: readonly Payout[]; readonly after: readonly Payout[] }, PayoutFailure>
> {
  const { echoed, reason } = input;
  const limit = transferLimit(deps, context.market, payout.currency);
  if (limit === null) return err({ code: 'commission-payouts.unavailable' });
  if (payout.split === null) {
    const approved = approve(payout, echoed, admin, now);
    if (!approved.ok) return approved;
    // The run plans it again in parts within minutes.
    if (payout.transfer > limit) return err({ code: 'commission-payouts.payout.amount-changed' });
    if (reason !== null) return err(unexpectedReason);
    return ok({ before: [payout], after: [approved.value] });
  }
  if (payout.split.partNo !== 1) {
    return err({ code: 'commission-payouts.payout.not-awaiting-approval' });
  }
  const before = (await deps.payouts.findSplit(context.market, payout.split.id)).map(
    (part) => part.payout,
  );
  const approved = approveSplit(before, echoed, reason, admin, now);
  if (!approved.ok) return approved;
  if (payout.split.limit !== limit) {
    return err({ code: 'commission-payouts.payout.amount-changed' });
  }
  if (reason !== null && !before.some(isAboveLimit)) return err(unexpectedReason);
  return ok({ before, after: approved.value });
}

const unexpectedReason = {
  code: 'validation.failed',
  fields: [{ path: 'aboveLimitReason', code: 'not-above-limit' }],
} as const;

/**
 * An admin approves a payout that waits for it, echoing the transfer amount they saw (minor units
 * as a string): the total of all parts when it is split. A different amount is `amount-changed`: the
 * payout was re-planned since. The step-up proof, given for this payout, amount and reason, is spent
 * only when the approval is going to be written.
 *
 * A transfer above the limit also needs payments' own permit, asked before the unit (payments is
 * another module) and with the same code, which it does not spend. A permit without the approval
 * moves nothing: only an approved payout is ever instructed.
 */
export async function approvePayout(
  deps: PayoutDependencies,
  context: CallContext,
  input: {
    readonly payoutId: unknown;
    readonly amountMinor: unknown;
    readonly aboveLimitReason?: unknown;
  },
): Promise<Result<ApprovedPayoutView, PayoutFailure>> {
  const actor = adminOf(context);
  if (actor === null || isActingAs(context)) return err({ code: 'access.denied' });
  const fields: { path: string; code: string }[] = [];
  const payoutId = idOf<'Payout'>(input?.payoutId);
  if (payoutId === null) fields.push({ path: 'payoutId', code: 'format' });
  const raw = input?.amountMinor;
  if (typeof raw !== 'string' || !AMOUNT.test(raw)) {
    fields.push({ path: 'amountMinor', code: typeof raw === 'string' ? 'format' : 'required' });
  }
  const given = input?.aboveLimitReason ?? null;
  if (given !== null && !isAboveLimitReason(given)) {
    fields.push({ path: 'aboveLimitReason', code: 'value' });
  }
  if (payoutId === null || fields.length > 0) return err({ code: 'validation.failed', fields });
  const wanted = { echoed: BigInt(raw as string), reason: given as AboveLimitReason | null };

  const market = context.market;
  const now = deps.clock.now();
  if (wanted.reason !== null) {
    const permitted = await permitParts(deps, context, payoutId, wanted, actor.accountId, now);
    if (!permitted.ok) return permitted;
  }
  return deps.unitOfWork.run<ApprovedPayoutView, PayoutFailure>(market, async () => {
    // The seller's money lock first, as every unit that moves a seller's money does.
    const first = await deps.payouts.find(market, payoutId);
    if (first === null) return err({ code: 'commission-payouts.payout-not-found' } as const);
    if ((await deps.cursors.lock(market, first.sellerId)) === null) {
      return err({ code: 'commission-payouts.payout-not-found' } as const);
    }
    const payout = await deps.payouts.find(market, payoutId);
    if (payout === null) return err({ code: 'commission-payouts.payout-not-found' } as const);
    const approval = await approvalOf(deps, context, payout, wanted, actor.accountId, now);
    if (!approval.ok) return approval;
    const { before, after } = approval.value;
    const spent = await spendStepUp(
      deps,
      context,
      COMMISSION_PAYOUTS_PAYOUT_APPROVE.key,
      approvalSubject(payout, wanted.reason),
    );
    if (!spent.ok) return err(spent.error);
    for (const [index, part] of before.entries()) {
      if (!(await deps.payouts.change(market, part, after[index]!))) {
        return err({ code: 'commission-payouts.payout.not-awaiting-approval' } as const);
      }
    }
    const { split } = payout;
    const approved = split?.total ?? payout.transfer;
    const listed = split === null ? [] : before.slice(0, MAX_AUDITED_PARTS);
    await deps.audit.record(
      context,
      PayoutApproved.entry(payout.id, {
        before: { state: 'awaiting-approval' },
        after: {
          sellerId: payout.sellerId,
          state: 'approved',
          transfer: money(approved, payout.currency),
          approvalReason: payout.approvalReason ?? 'terms',
          stepUpVerifiedAt: spent.value.verifiedAt,
          splitId: split?.id ?? null,
          limit: split === null ? null : money(split.limit, payout.currency),
          aboveLimitReason: wanted.reason,
          partCount: split?.partCount ?? null,
          partIds: listed.map((part) => part.id),
          partAmounts: listed.map((part) => money(part.transfer, part.currency)),
        },
      }),
    );
    return ok({
      payoutId: payout.id,
      state: 'approved' as const,
      transfer: moneyOf(approved, payout.currency),
      approvedBy: actor.accountId,
      approvedAt: now,
    });
  });
}

/** Asks payments to permit each transfer above the limit; the first refusal ends the approval. */
async function permitParts(
  deps: PayoutDependencies,
  context: CallContext,
  payoutId: Id<'Payout'>,
  wanted: { readonly echoed: bigint; readonly reason: AboveLimitReason | null },
  admin: Id<'Account'>,
  now: Temporal.Instant,
): Promise<Result<void, PayoutFailure>> {
  const market = context.market;
  const looked = await deps.unitOfWork.run<
    { readonly payout: Payout; readonly above: readonly Payout[] },
    PayoutFailure
  >(
    market,
    async () => {
      const payout = await deps.payouts.find(market, payoutId);
      if (payout === null) return err({ code: 'commission-payouts.payout-not-found' } as const);
      const approval = await approvalOf(deps, context, payout, wanted, admin, now);
      if (!approval.ok) return approval;
      return ok({ payout, above: approval.value.before.filter(isAboveLimit) });
    },
    { readOnly: true },
  );
  if (!looked.ok) return looked;
  const subject = approvalSubject(looked.value.payout, wanted.reason);
  for (const part of looked.value.above) {
    const answer = await deps.payments.permitAboveLimit(context, {
      instructionKey: part.id,
      sellerId: part.sellerId,
      amountMinor: part.transfer,
      currency: part.currency,
      reason: wanted.reason!,
      proofSubject: subject,
    });
    if (answer === 'unavailable') return err({ code: 'commission-payouts.unavailable' });
    switch (answer.kind) {
      case 'granted':
        break;
      case 'account-not-ready':
        return err({ code: 'commission-payouts.payout.account-not-ready' });
      case 'not-allowed':
        return err({ code: 'commission-payouts.payout.above-limit-not-allowed' });
      case 'step-up':
        return err({
          code: answer.code,
          actionKey: COMMISSION_PAYOUTS_PAYOUT_APPROVE.key,
          subject,
        });
    }
  }
  return ok(undefined);
}
