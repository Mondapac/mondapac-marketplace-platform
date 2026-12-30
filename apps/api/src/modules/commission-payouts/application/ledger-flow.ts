import { err, money, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type {
  PaidSellerOrder,
  RefundedSellerOrder,
  SellerCashback,
  SellerCashbackReturn,
} from '../contracts/commission-payouts.facade';
import {
  commissionOn,
  commissionTaxFits,
  isRateBps,
  lineCommission,
  lineTaxBps,
  taxRateFits,
} from '../domain/commission';
import {
  isCredit,
  totalsOf,
  type LedgerEntry,
  type LedgerKind,
  type LedgerTotals,
} from '../domain/ledger';
import { isDifferenceBps } from '../domain/category-difference';
import type { LEDGER_POSTING_CAUSES } from '../domain/events';
import { LedgerRecorded } from '../domain/events';
import { reversalDelta, reverseLine, reverseShipping } from '../domain/reversal';
import type { CommissionPayoutsDependencies } from './commission-payouts-dependencies';
import type { LedgerPage } from './ports/ledger.repository';
import { sellerIdOf } from './rate-flow';
import { lockRewardsToReturn, lockRewardsToUse } from './reward-flow';

// The seller ledger (Phase 5 package 5): when a seller order is paid, one `sale` row per line,
// one `commission` row per line (on the line amount without GST, at the rate frozen at
// placement) and one `shipping` row for a non-zero delivery fee that is the seller's money (never
// the fee of an order the platform's carrier delivers). Rows are only ever inserted.
// The seller sees its own ledger; an admin sees any seller's of the Market.
// Package 6a: a succeeded refund the seller bears adds reversal rows (`refund-sale`,
// `refund-commission` per refunded line, `refund-shipping` for a shipping part), each worked out
// from the stored rows of the seller order, never from a price. A refund the platform bears
// posts nothing (owner decision Q-O2).
// Marketing plan PR 3.6: a reward the seller order holds lowers its commission rows, which keep the
// part not taken (`reward_amount`); a refund the seller bears gives its share of that part back.
// Tax section PR 3.4: an order that froze a tax on the commission gets one `commission-tax` row beside
// each commission row, and a refund one `refund-commission-tax` row beside each `refund-commission`.

export type LedgerFailure =
  | { readonly code: 'access.denied' }
  | {
      readonly code: 'validation.failed';
      readonly fields: readonly { path: string; code: string }[];
    }
  | { readonly code: 'commission-payouts.rate-unavailable' }
  /** The stored rows of the seller order are missing or do not fit the refund: nothing is posted. */
  | { readonly code: 'commission-payouts.ledger-inconsistent' };

export const DEFAULT_PAGE_SIZE = 50;
export const MAX_PAGE_SIZE = 100;
/** The most lines one seller order may bring (ordering caps a cart well below this). */
const MAX_LINES = 500;

export interface LedgerEntryView {
  readonly entryId: Id<'LedgerEntry'>;
  readonly orderId: Id<'Order'>;
  readonly sellerOrderId: Id<'SellerOrder'>;
  readonly orderLineId: Id<'OrderLine'> | null;
  readonly kind: LedgerKind;
  readonly direction: 'credit' | 'debit';
  readonly amount: bigint;
  readonly rateBps: number | null;
  readonly baseAmount: bigint | null;
  /** The part of the commission a reward took off (a reversal: gave back); null without one. */
  readonly rewardAmount: bigint | null;
  /** The refund (or dispute) a reversal row comes from; null for the original kinds. */
  readonly sourceId: string | null;
  readonly occurredAt: Temporal.Instant;
  readonly recordedAt: Temporal.Instant;
}

export interface LedgerView {
  readonly sellerId: Id<'Seller'>;
  readonly currency: string;
  readonly totals: LedgerTotals;
  readonly entries: readonly LedgerEntryView[];
  /** Pass back as `cursor` for the next page; null on the last page. */
  readonly nextCursor: string | null;
}

/** A page cursor is `<recorded-at ms>.<entry id>`: opaque to callers, checked on the way in. */
const encodeCursor = (recordedAt: Temporal.Instant, id: string): string =>
  `${recordedAt.epochMilliseconds}.${id}`;

function decodeCursor(value: string): LedgerPage['after'] | undefined {
  const match = /^([0-9]{1,15})\.([0-9a-f-]{36})$/.exec(value);
  const id = match === null ? null : parseId<'LedgerEntry'>(match[2]!);
  if (match === null || id === null || !id.ok) return undefined;
  return { recordedAt: Temporal.Instant.fromEpochMilliseconds(Number(match[1])), id: id.value };
}

export interface PageInput {
  readonly limit?: unknown;
  readonly cursor?: unknown;
}

function pageOf(input: PageInput | undefined): Result<LedgerPage, LedgerFailure> {
  const fields: { path: string; code: string }[] = [];
  let limit = DEFAULT_PAGE_SIZE;
  if (input?.limit !== undefined) {
    if (
      typeof input.limit === 'number' &&
      Number.isSafeInteger(input.limit) &&
      input.limit >= 1 &&
      input.limit <= MAX_PAGE_SIZE
    ) {
      limit = input.limit;
    } else fields.push({ path: 'limit', code: 'range' });
  }
  let after: LedgerPage['after'] = null;
  if (input?.cursor !== undefined) {
    const decoded = typeof input.cursor === 'string' ? decodeCursor(input.cursor) : undefined;
    if (decoded === undefined) fields.push({ path: 'cursor', code: 'format' });
    else after = decoded;
  }
  return fields.length > 0 ? err({ code: 'validation.failed', fields }) : ok({ limit, after });
}

const view = (entry: LedgerEntry): LedgerEntryView => ({
  entryId: entry.id,
  orderId: entry.orderId,
  sellerOrderId: entry.sellerOrderId,
  orderLineId: entry.orderLineId,
  kind: entry.kind,
  direction: isCredit(entry.kind) ? 'credit' : 'debit',
  amount: entry.amount.amount,
  rateBps: entry.rateBps,
  baseAmount: entry.baseAmount,
  rewardAmount: entry.rewardAmount ?? null,
  sourceId: entry.sourceId,
  occurredAt: entry.occurredAt,
  recordedAt: entry.recordedAt,
});

async function readLedger(
  deps: CommissionPayoutsDependencies,
  context: CallContext,
  sellerId: Id<'Seller'>,
  input: PageInput | undefined,
): Promise<Result<LedgerView, LedgerFailure>> {
  const page = pageOf(input);
  if (!page.ok) return page;
  const settings = deps.policy.settings(context.market);
  if (settings === null) return err({ code: 'commission-payouts.rate-unavailable' });
  const currency = settings.currency;
  return deps.unitOfWork.run<LedgerView, LedgerFailure>(
    context.market,
    async () => {
      const rows = await deps.ledger.list(context.market, sellerId, {
        limit: page.value.limit + 1,
        after: page.value.after,
      });
      const sums = await deps.ledger.sums(context.market, sellerId);
      const byKind: Partial<Record<LedgerKind, bigint>> = {};
      for (const sum of sums) if (sum.currency === currency) byKind[sum.kind] = sum.amount;
      const entries = rows.slice(0, page.value.limit);
      const last = entries[entries.length - 1];
      return ok({
        sellerId,
        currency,
        totals: totalsOf(byKind),
        entries: entries.map(view),
        nextCursor:
          rows.length > page.value.limit && last !== undefined
            ? encodeCursor(last.recordedAt, last.id)
            : null,
      });
    },
    { readOnly: true },
  );
}

/** The acting seller's own ledger and balance. */
export async function viewOwnLedger(
  deps: CommissionPayoutsDependencies,
  context: CallContext,
  input: PageInput,
): Promise<Result<LedgerView, LedgerFailure>> {
  const actor = context.actor;
  const sellerId =
    actor.kind === 'authenticated' && actor.population === 'seller'
      ? sellerIdOf(actor.sellerId)
      : null;
  if (sellerId === null) return err({ code: 'access.denied' });
  return readLedger(deps, context, sellerId, input);
}

/** An admin reads one seller's ledger and balance. An unknown seller has an empty ledger. */
export async function viewSellerLedger(
  deps: CommissionPayoutsDependencies,
  context: CallContext,
  input: PageInput & { readonly sellerId: unknown },
): Promise<Result<LedgerView, LedgerFailure>> {
  const actor = context.actor;
  if (actor.kind !== 'authenticated' || actor.population !== 'admin') {
    return err({ code: 'access.denied' });
  }
  const sellerId = sellerIdOf(input?.sellerId);
  if (sellerId === null) {
    return err({ code: 'validation.failed', fields: [{ path: 'sellerId', code: 'format' }] });
  }
  return readLedger(deps, context, sellerId, input);
}

const idOf = <K extends string>(value: unknown): Id<K> | null => {
  const parsed = typeof value === 'string' ? parseId<K>(value) : null;
  return parsed !== null && parsed.ok ? parsed.value : null;
};

const isAmount = (value: unknown): value is bigint =>
  typeof value === 'bigint' && value >= 0n && value <= 9_000_000_000_000_000n;

/** A line's standard rate: absent or null, or a rate never below the line's own. */
const standardRateFits = (standard: unknown, rateBps: number): boolean =>
  standard === undefined || standard === null || (isRateBps(standard) && standard >= rateBps);

/** Checks the facts ordering sends; anything malformed refuses the whole seller order. */
/** Absent or null: no difference was counted. */
const differenceFits = (value: unknown): boolean => value == null || isDifferenceBps(value);

function checkPaid(paid: PaidSellerOrder, currency: string): readonly string[] {
  const bad: string[] = [];
  if (idOf(paid?.orderId) === null) bad.push('orderId');
  if (idOf(paid?.sellerOrderId) === null) bad.push('sellerOrderId');
  if (idOf(paid?.sellerId) === null) bad.push('sellerId');
  if (paid?.currency !== currency) bad.push('currency');
  if (!isAmount(paid?.shipping)) bad.push('shipping');
  if (!(paid?.paidAt instanceof Temporal.Instant)) bad.push('paidAt');
  if (!commissionTaxFits(paid?.commissionTax)) bad.push('commissionTax');
  const lines = paid?.lines;
  if (!Array.isArray(lines) || lines.length === 0 || lines.length > MAX_LINES) {
    bad.push('lines');
    return bad;
  }
  const seen = new Set<string>();
  for (const line of lines as readonly PaidSellerOrder['lines'][number][]) {
    const lineId = idOf(line?.orderLineId);
    if (
      lineId === null ||
      seen.has(lineId) ||
      !isAmount(line.lineAmount) ||
      typeof line.taxInclusive !== 'boolean' ||
      !taxRateFits(line.taxRateBps) ||
      !isRateBps(line.commissionRateBps) ||
      !standardRateFits(line.commissionStandardRateBps, line.commissionRateBps) ||
      !differenceFits(line.commissionCategoryDifferenceBps)
    ) {
      bad.push('lines');
      break;
    }
    seen.add(lineId);
  }
  return bad;
}

/**
 * In the posting's unit, after rows were inserted: {@link LedgerRecorded}, ids and the cause only
 * (dashboards upgrade phase 3). A replay that inserted nothing publishes nothing.
 */
async function publishPosting(
  deps: CommissionPayoutsDependencies,
  context: CallContext,
  posting: {
    readonly sellerOrderId: Id<'SellerOrder'>;
    readonly sellerId: Id<'Seller'>;
    readonly orderId: Id<'Order'>;
    readonly cause: (typeof LEDGER_POSTING_CAUSES)[number];
    readonly sourceId: Id | null;
  },
): Promise<void> {
  const postingId = deps.ids.next<'LedgerPosting'>();
  await deps.outbox.append(context, [
    LedgerRecorded.record({
      aggregateId: postingId,
      aggregateVersion: 1,
      occurredAt: deps.clock.now(),
      payload: {
        postingId,
        sellerOrderId: posting.sellerOrderId,
        sellerId: posting.sellerId,
        orderId: posting.orderId,
        cause: posting.cause,
        sourceId: posting.sourceId,
      },
    }),
  ]);
}

/**
 * The system use case behind the facade: writes the ledger rows of one paid seller order, in one
 * unit. A seller order that already has rows writes nothing (`already-recorded`); the unique key
 * on (seller order, kind, line) is the second lock against a concurrent replay.
 */
export async function recordSellerOrderPaid(
  deps: CommissionPayoutsDependencies,
  context: CallContext,
  paid: PaidSellerOrder,
): Promise<Result<'recorded' | 'already-recorded', LedgerFailure>> {
  const settings = deps.policy.settings(context.market);
  if (settings === null) return err({ code: 'commission-payouts.rate-unavailable' });
  const bad = checkPaid(paid, settings.currency);
  if (bad.length > 0) {
    return err({
      code: 'validation.failed',
      fields: bad.map((path) => ({ path, code: 'value' })),
    });
  }
  const now = deps.clock.now();
  const common = {
    sellerId: paid.sellerId,
    orderId: paid.orderId,
    sellerOrderId: paid.sellerOrderId,
    occurredAt: paid.paidAt,
    recordedAt: now,
  };
  const entries: LedgerEntry[] = [];
  for (const line of paid.lines) {
    // A fully discounted line earns nothing and owes nothing: it writes no rows.
    if (line.lineAmount === 0n) continue;
    entries.push({
      ...common,
      id: deps.ids.next<'LedgerEntry'>(),
      orderLineId: line.orderLineId,
      kind: 'sale',
      amount: money(line.lineAmount, paid.currency),
      rateBps: null,
      baseAmount: null,
      sourceId: null,
    });
    // The line's own frozen tax rate (0 on a GST-free product), never a flat rate on every line.
    const { base, commission } = lineCommission({
      amount: line.lineAmount,
      taxInclusive: line.taxInclusive,
      taxBps: lineTaxBps(line.taxRateBps, settings.provisionalTaxRateBps),
      rateBps: line.commissionRateBps,
    });
    // A line lowered for the buyer's exclusive seller keeps what the seller saved: the commission
    // the standard rate would have taken on the same base, less what was taken.
    const standard = line.commissionStandardRateBps ?? null;
    entries.push({
      ...common,
      id: deps.ids.next<'LedgerEntry'>(),
      orderLineId: line.orderLineId,
      kind: 'commission',
      amount: money(commission, paid.currency),
      rateBps: line.commissionRateBps,
      baseAmount: base,
      sourceId: null,
      ...(line.commissionCategoryDifferenceBps == null
        ? {}
        : { categoryDifferenceBps: line.commissionCategoryDifferenceBps }),
      ...(standard === null
        ? {}
        : { standardRateBps: standard, savedAmount: commissionOn(base, standard) - commission }),
    });
  }
  if (paid.shipping > 0n) {
    entries.push({
      ...common,
      id: deps.ids.next<'LedgerEntry'>(),
      orderLineId: null,
      kind: 'shipping',
      amount: money(paid.shipping, paid.currency),
      rateBps: null,
      baseAmount: null,
      sourceId: null,
    });
  }
  return deps.unitOfWork.run<'recorded' | 'already-recorded', LedgerFailure>(
    context.market,
    async () => {
      // The rewards are locked before the ledger is read, as a release does: only one of them wins.
      const rewards = await lockRewardsToUse(deps, context.market, paid);
      if (await deps.ledger.hasSellerOrder(context.market, paid.sellerOrderId)) {
        return ok('already-recorded' as const);
      }
      const used = await rewards.use(commissionsOf(entries), now);
      const inserted = await deps.ledger.append(
        context.market,
        entries.flatMap((entry) => taxed(deps, paid, lowered(entry, used))),
      );
      // Another worker wrote the seller order since it was read above: its rows know no reward, so the
      // unit is undone, and the sweep gives back what the seller order holds.
      if (inserted === 0 && used.size > 0) {
        throw new Error('commission-payouts: the seller order was recorded without its rewards');
      }
      if (inserted > 0) {
        await publishPosting(deps, context, {
          sellerOrderId: paid.sellerOrderId,
          sellerId: paid.sellerId,
          orderId: paid.orderId,
          cause: 'paid',
          sourceId: null,
        });
      }
      return ok(inserted === 0 ? ('already-recorded' as const) : ('recorded' as const));
    },
  );
}

/** The commission of each line, as its row says it. */
const commissionsOf = (entries: readonly LedgerEntry[]): ReadonlyMap<Id<'OrderLine'>, bigint> =>
  new Map(
    entries.flatMap((entry) =>
      entry.kind === 'commission' && entry.orderLineId !== null
        ? [[entry.orderLineId, entry.amount.amount] as const]
        : [],
    ),
  );

/** A commission row less the reward its line uses, which the row keeps. */
function lowered(entry: LedgerEntry, used: ReadonlyMap<Id<'OrderLine'>, bigint>): LedgerEntry {
  const reward =
    entry.kind === 'commission' && entry.orderLineId !== null
      ? used.get(entry.orderLineId)
      : undefined;
  if (reward === undefined) return entry;
  const { amount, currency } = entry.amount;
  return { ...entry, amount: money(amount - reward, currency), rewardAmount: reward };
}

/**
 * A commission row with its tax row beside it, always both once the order froze a tax, also when it
 * rounds to 0 (ADR-0073 decision 7.2). Worked out on the commission really taken, after rewards.
 */
function taxed(
  deps: CommissionPayoutsDependencies,
  { commissionTax: terms }: PaidSellerOrder,
  entry: LedgerEntry,
): readonly LedgerEntry[] {
  if (terms === null || entry.kind !== 'commission') return [entry];
  const { amount, currency } = entry.amount;
  const { commission, tax } = deps.commissionTax.split(terms, amount);
  return [
    { ...entry, amount: money(commission, currency) },
    {
      id: deps.ids.next<'LedgerEntry'>(),
      sellerId: entry.sellerId,
      orderId: entry.orderId,
      sellerOrderId: entry.sellerOrderId,
      orderLineId: entry.orderLineId,
      kind: 'commission-tax',
      amount: money(tax, currency),
      rateBps: terms.rateBps,
      // Of a tiny commission the tax can round above it; the ledger refuses an amount above its base.
      baseAmount: commission > tax ? commission : tax,
      sourceId: null,
      occurredAt: entry.occurredAt,
      recordedAt: entry.recordedAt,
    },
  ];
}

const MAX_LINE_QUANTITY = 999;
const LOSS_BEARERS: readonly string[] = ['seller', 'platform'];

/** Checks the facts ordering sends for a refund; anything malformed refuses the whole refund. */
function checkRefund(refund: RefundedSellerOrder, currency: string): readonly string[] {
  const bad: string[] = [];
  if (idOf(refund?.refundId) === null) bad.push('refundId');
  if (idOf(refund?.orderId) === null) bad.push('orderId');
  if (idOf(refund?.sellerOrderId) === null) bad.push('sellerOrderId');
  if (idOf(refund?.sellerId) === null) bad.push('sellerId');
  if (refund?.currency !== currency) bad.push('currency');
  if (!LOSS_BEARERS.includes(refund?.lossBearer)) bad.push('lossBearer');
  if (!(refund?.settledAt instanceof Temporal.Instant)) bad.push('settledAt');
  const lines = refund?.lines;
  if (!Array.isArray(lines) || lines.length > MAX_LINES) {
    bad.push('lines');
  } else {
    const seen = new Set<string>();
    for (const line of lines as readonly RefundedSellerOrder['lines'][number][]) {
      const lineId = idOf(line?.orderLineId);
      if (
        lineId === null ||
        seen.has(lineId) ||
        !Number.isSafeInteger(line.lineQuantity) ||
        line.lineQuantity < 1 ||
        line.lineQuantity > MAX_LINE_QUANTITY ||
        !Number.isSafeInteger(line.unitsBefore) ||
        line.unitsBefore < 0 ||
        !Number.isSafeInteger(line.units) ||
        line.units < 1 ||
        line.unitsBefore + line.units > line.lineQuantity
      ) {
        bad.push('lines');
        break;
      }
      seen.add(lineId);
    }
  }
  const shipping = refund?.shipping;
  if (shipping !== null && shipping !== undefined) {
    if (
      !isAmount(shipping.refundedBefore) ||
      !isAmount(shipping.refundedAfter) ||
      !isAmount(shipping.charge) ||
      typeof shipping.platformDelivered !== 'boolean' ||
      shipping.refundedAfter <= shipping.refundedBefore ||
      shipping.refundedAfter > shipping.charge
    ) {
      bad.push('shipping');
    }
  } else if (shipping === undefined) bad.push('shipping');
  if (bad.length === 0 && refund.lines.length === 0 && (shipping ?? null) === null) {
    bad.push('lines');
  }
  return bad;
}

/**
 * A refund the platform pays for posts nothing, but the goods were not sold: what they were worth,
 * by the same reversal rule, is kept for the released sales. A line without a sale row is left out.
 */
async function recordPlatformBorne(
  deps: CommissionPayoutsDependencies,
  context: CallContext,
  refund: RefundedSellerOrder,
): Promise<Result<'nothing-to-post', LedgerFailure>> {
  if (refund.lines.length === 0) return ok('nothing-to-post');
  const { market } = context;
  return deps.unitOfWork.run<'nothing-to-post', LedgerFailure>(market, async () => {
    const stored = await deps.ledger.listSellerOrder(market, refund.sellerOrderId);
    if (stored.some((row) => row.sellerId !== refund.sellerId || row.orderId !== refund.orderId)) {
      return err({ code: 'commission-payouts.ledger-inconsistent' });
    }
    let goods = 0n;
    for (const line of refund.lines) {
      const sale = stored.find(
        (row) => row.kind === 'sale' && row.orderLineId === line.orderLineId,
      );
      if (sale === undefined) continue;
      goods += reversalDelta(
        sale.amount.amount,
        BigInt(line.unitsBefore),
        BigInt(line.unitsBefore + line.units),
        BigInt(line.lineQuantity),
      );
    }
    if (goods > 0n) {
      await deps.ledger.recordPlatformBorne(market, {
        refundId: refund.refundId,
        sellerId: refund.sellerId,
        orderId: refund.orderId,
        sellerOrderId: refund.sellerOrderId,
        goods: money(goods, refund.currency),
        settledAt: refund.settledAt,
        recordedAt: deps.clock.now(),
      });
    }
    return ok('nothing-to-post');
  });
}

/**
 * The system use case behind the facade: writes the reversal rows of one succeeded refund, in one
 * unit. Seller-borne refunds only: `platform` posts nothing (see recordPlatformBorne). Per refunded line a `refund-sale` and
 * a `refund-commission` row, for a shipping part a `refund-shipping` row, each the cumulative
 * proportional reversal of the stored row (see domain/reversal.ts). The stored `shipping` row
 * decides the shipping part: with none, an order the platform's carrier delivers reverses nothing
 * (the seller never got the fee) and any other order is refused. The rows are inserted with
 * ON CONFLICT DO NOTHING on (seller order, kind, line, refund), so a replay writes nothing.
 */
export async function recordRefund(
  deps: CommissionPayoutsDependencies,
  context: CallContext,
  refund: RefundedSellerOrder,
): Promise<Result<'recorded' | 'already-recorded' | 'nothing-to-post', LedgerFailure>> {
  const settings = deps.policy.settings(context.market);
  if (settings === null) return err({ code: 'commission-payouts.rate-unavailable' });
  const bad = checkRefund(refund, settings.currency);
  if (bad.length > 0) {
    return err({
      code: 'validation.failed',
      fields: bad.map((path) => ({ path, code: 'value' })),
    });
  }
  // The platform bears the loss: the seller keeps its full share and the ledger is untouched.
  if (refund.lossBearer === 'platform') return recordPlatformBorne(deps, context, refund);
  const inconsistent = err({ code: 'commission-payouts.ledger-inconsistent' } as const);
  return deps.unitOfWork.run<'recorded' | 'already-recorded' | 'nothing-to-post', LedgerFailure>(
    context.market,
    async () => {
      const rewards = await lockRewardsToReturn(deps, context.market, refund.sellerOrderId);
      const stored = await deps.ledger.listSellerOrder(context.market, refund.sellerOrderId);
      // Every line was free and the platform's carrier delivers: the paid flow wrote no rows, so a
      // refund of the delivery fee alone has nothing to reverse.
      if (
        stored.length === 0 &&
        refund.lines.length === 0 &&
        refund.shipping?.platformDelivered === true
      ) {
        return ok('nothing-to-post' as const);
      }
      const original = (kind: LedgerKind, lineId: Id<'OrderLine'> | null) =>
        stored.find(
          (row) => row.kind === kind && row.orderLineId === lineId && row.sourceId === null,
        );
      if (
        stored.length === 0 ||
        stored.some((row) => row.sellerId !== refund.sellerId || row.orderId !== refund.orderId)
      ) {
        return inconsistent;
      }
      const common = {
        sellerId: refund.sellerId,
        orderId: refund.orderId,
        sellerOrderId: refund.sellerOrderId,
        sourceId: refund.refundId,
        occurredAt: refund.settledAt,
        recordedAt: deps.clock.now(),
      };
      const entries: LedgerEntry[] = [];
      for (const line of refund.lines) {
        const sale = original('sale', line.orderLineId);
        const commission = original('commission', line.orderLineId);
        // A line with no stored rows is refused, not skipped: a fully discounted line (which wrote
        // none) cannot be told from a line that is not on this seller order, and nothing is
        // guessed (Hassan L2).
        if (
          sale === undefined ||
          commission === undefined ||
          commission.rateBps === null ||
          commission.baseAmount === null
        ) {
          return inconsistent;
        }
        const saved = commission.savedAmount ?? null;
        const tax = original('commission-tax', line.orderLineId);
        const reversed = reverseLine(
          {
            sale: sale.amount.amount,
            commission: commission.amount.amount,
            commissionBase: commission.baseAmount,
            saved,
            reward: commission.rewardAmount ?? null,
            tax: tax?.amount.amount ?? null,
          },
          line.unitsBefore,
          line.units,
          line.lineQuantity,
        );
        // A sale row is never zero; a share that rounds to zero writes none (the commission row
        // below is still written, and may be zero).
        if (reversed.sale > 0n) {
          entries.push({
            ...common,
            id: deps.ids.next<'LedgerEntry'>(),
            orderLineId: line.orderLineId,
            kind: 'refund-sale',
            amount: money(reversed.sale, refund.currency),
            rateBps: null,
            baseAmount: null,
          });
        }
        entries.push({
          ...common,
          id: deps.ids.next<'LedgerEntry'>(),
          orderLineId: line.orderLineId,
          kind: 'refund-commission',
          amount: money(reversed.commission, refund.currency),
          rateBps: commission.rateBps,
          baseAmount: reversed.base,
          // The part of the saving the refund gives back, in the same cumulative proportion.
          ...(saved === null || reversed.saved === undefined || commission.standardRateBps == null
            ? {}
            : { standardRateBps: commission.standardRateBps, savedAmount: reversed.saved }),
          ...(reversed.reward === undefined ? {} : { rewardAmount: reversed.reward }),
        });
        // From the stored row only, never from today's rate: no tax row, nothing to give back.
        if (tax !== undefined && reversed.tax !== undefined) {
          entries.push({
            ...common,
            id: deps.ids.next<'LedgerEntry'>(),
            orderLineId: line.orderLineId,
            kind: 'refund-commission-tax',
            amount: money(reversed.tax, refund.currency),
            rateBps: tax.rateBps,
            // Each is rounded by itself, so the tax can come a cent before its commission.
            baseAmount: reversed.commission > reversed.tax ? reversed.commission : reversed.tax,
          });
        }
      }
      if (refund.shipping !== null) {
        const row = original('shipping', null);
        if (row === undefined && !refund.shipping.platformDelivered) return inconsistent;
        const reversed =
          row === undefined
            ? 0n
            : reverseShipping(
                row.amount.amount,
                refund.shipping.refundedBefore,
                refund.shipping.refundedAfter,
                refund.shipping.charge,
              );
        if (reversed > 0n) {
          entries.push({
            ...common,
            id: deps.ids.next<'LedgerEntry'>(),
            orderLineId: null,
            kind: 'refund-shipping',
            amount: money(reversed, refund.currency),
            rateBps: null,
            baseAmount: null,
          });
        }
      }
      // Defensive cap (Hassan L2): the reversals of the other refunds plus this one never pass the
      // stored row. A double reversal (a wrong unitsBefore, a repeated line) stops here.
      const reversedBefore = new Map<string, bigint>();
      for (const row of stored) {
        if (row.sourceId === null || row.sourceId === refund.refundId) continue;
        const key = `${row.kind}/${row.orderLineId ?? ''}`;
        reversedBefore.set(key, (reversedBefore.get(key) ?? 0n) + row.amount.amount);
        const reward = `reward/${row.orderLineId ?? ''}`;
        reversedBefore.set(reward, (reversedBefore.get(reward) ?? 0n) + (row.rewardAmount ?? 0n));
      }
      const ORIGINAL_OF: Partial<Record<LedgerKind, LedgerKind>> = {
        'refund-sale': 'sale',
        'refund-commission': 'commission',
        'refund-commission-tax': 'commission-tax',
        'refund-shipping': 'shipping',
      };
      for (const entry of entries) {
        const row = original(ORIGINAL_OF[entry.kind]!, entry.orderLineId);
        const total =
          (reversedBefore.get(`${entry.kind}/${entry.orderLineId ?? ''}`) ?? 0n) +
          entry.amount.amount;
        if (row === undefined || total > row.amount.amount) return inconsistent;
        const reward =
          (reversedBefore.get(`reward/${entry.orderLineId ?? ''}`) ?? 0n) +
          (entry.rewardAmount ?? 0n);
        if (entry.rewardAmount != null && reward > (row.rewardAmount ?? 0n)) return inconsistent;
      }
      if (entries.length === 0) return ok('nothing-to-post' as const);
      const inserted = await deps.ledger.append(context.market, entries);
      if (inserted > 0) {
        await rewards.giveBack(refund.refundId, refund.lines, common.recordedAt);
        if (entries.some(({ kind }) => kind === 'refund-commission-tax')) {
          const { refundId, sellerId, sellerOrderId } = refund;
          const owed = { refundId, sellerId, sellerOrderId };
          await deps.documents.oweReturn(context.market, owed, common.recordedAt);
        }
        await publishPosting(deps, context, {
          sellerOrderId: refund.sellerOrderId,
          sellerId: refund.sellerId,
          orderId: refund.orderId,
          cause: 'refund',
          sourceId: refund.refundId,
        });
      }
      return ok(inserted === 0 ? ('already-recorded' as const) : ('recorded' as const));
    },
  );
}

/**
 * The system use case behind the facade (customers phase 4c): one `cashback-seller` debit on the
 * seller order the cashback was earned on, sourced by the promotions credit. Idempotent per credit
 * (the fact key carries the source). Refused, with nothing written, when the seller order is not in
 * the ledger yet or belongs to another seller.
 */
export async function recordSellerCashback(
  deps: CommissionPayoutsDependencies,
  context: CallContext,
  cashback: SellerCashback,
): Promise<Result<'recorded' | 'already-recorded', LedgerFailure>> {
  const settings = deps.policy.settings(context.market);
  if (settings === null) return err({ code: 'commission-payouts.rate-unavailable' });
  const fields: { path: string; code: string }[] = [];
  const idOk = (value: unknown) => typeof value === 'string' && parseId(value).ok;
  for (const path of ['creditId', 'orderId', 'sellerOrderId', 'sellerId'] as const) {
    if (!idOk(cashback?.[path])) fields.push({ path, code: 'format' });
  }
  if (typeof cashback?.amount !== 'bigint' || cashback.amount <= 0n) {
    fields.push({ path: 'amount', code: 'range' });
  }
  if (cashback?.currency !== settings.currency) fields.push({ path: 'currency', code: 'value' });
  if (!(cashback?.creditedAt instanceof Temporal.Instant)) {
    fields.push({ path: 'creditedAt', code: 'type' });
  }
  if (fields.length > 0) return err({ code: 'validation.failed', fields });
  const now = deps.clock.now();
  const entry: LedgerEntry = {
    id: deps.ids.next<'LedgerEntry'>(),
    sellerId: cashback.sellerId,
    orderId: cashback.orderId,
    sellerOrderId: cashback.sellerOrderId,
    orderLineId: null,
    kind: 'cashback-seller',
    amount: money(cashback.amount, cashback.currency),
    rateBps: null,
    baseAmount: null,
    sourceId: cashback.creditId,
    occurredAt: cashback.creditedAt,
    recordedAt: now,
  };
  return deps.unitOfWork.run<'recorded' | 'already-recorded', LedgerFailure>(
    context.market,
    async () => {
      // The seller order is the seller's, of that order, and the cashback is at most the goods
      // it was paid for (Hassan L-2).
      const rows = await deps.ledger.listSellerOrder(context.market, cashback.sellerOrderId);
      const sales = rows
        .filter((row) => row.kind === 'sale')
        .reduce((sum, row) => sum + row.amount.amount, 0n);
      if (
        rows.length === 0 ||
        rows.some(
          (row) => row.sellerId !== cashback.sellerId || row.orderId !== cashback.orderId,
        ) ||
        cashback.amount > sales
      ) {
        return err({ code: 'commission-payouts.ledger-inconsistent' } as const);
      }
      const inserted = await deps.ledger.append(context.market, [entry]);
      if (inserted > 0) {
        await publishPosting(deps, context, {
          sellerOrderId: cashback.sellerOrderId,
          sellerId: cashback.sellerId,
          orderId: cashback.orderId,
          cause: 'cashback',
          sourceId: cashback.creditId,
        });
      }
      return ok(inserted === 0 ? ('already-recorded' as const) : ('recorded' as const));
    },
  );
}

/**
 * `record-seller-cashback-return`: what a refund took back of a seller's cashback, credited back to
 * the seller (`refund-cashback-seller`, no line, the clawback as its source), in one unit under the
 * seller's cursor lock so two returns cannot both pass the bound. The cashback's own row must be
 * there for the same seller order, seller and order, and all returns of it at most its amount.
 */
export async function recordSellerCashbackReturn(
  deps: CommissionPayoutsDependencies,
  context: CallContext,
  returned: SellerCashbackReturn,
): Promise<Result<'recorded' | 'already-recorded', LedgerFailure>> {
  const settings = deps.policy.settings(context.market);
  if (settings === null) return err({ code: 'commission-payouts.rate-unavailable' });
  const fields: { path: string; code: string }[] = [];
  const idOk = (value: unknown) => typeof value === 'string' && parseId(value).ok;
  for (const path of ['clawbackId', 'creditId', 'orderId', 'sellerOrderId', 'sellerId'] as const) {
    if (!idOk(returned?.[path])) fields.push({ path, code: 'format' });
  }
  if (typeof returned?.amount !== 'bigint' || returned.amount <= 0n) {
    fields.push({ path: 'amount', code: 'range' });
  }
  if (returned?.currency !== settings.currency) fields.push({ path: 'currency', code: 'value' });
  if (!(returned?.returnedAt instanceof Temporal.Instant)) {
    fields.push({ path: 'returnedAt', code: 'type' });
  }
  if (fields.length > 0) return err({ code: 'validation.failed', fields });
  const now = deps.clock.now();
  const entry: LedgerEntry = {
    id: deps.ids.next<'LedgerEntry'>(),
    sellerId: returned.sellerId,
    orderId: returned.orderId,
    sellerOrderId: returned.sellerOrderId,
    orderLineId: null,
    kind: 'refund-cashback-seller',
    amount: money(returned.amount, returned.currency),
    rateBps: null,
    baseAmount: null,
    sourceId: returned.clawbackId,
    occurredAt: returned.returnedAt,
    recordedAt: now,
  };
  return deps.unitOfWork.run<'recorded' | 'already-recorded', LedgerFailure>(
    context.market,
    async () => {
      await deps.cursors.lock(context.market, returned.sellerId);
      const rows = await deps.ledger.listSellerOrder(context.market, returned.sellerOrderId);
      if (
        rows.some(
          (row) => row.kind === 'refund-cashback-seller' && row.sourceId === returned.clawbackId,
        )
      ) {
        return ok('already-recorded' as const);
      }
      const cashback = rows.find(
        (row) => row.kind === 'cashback-seller' && row.sourceId === returned.creditId,
      );
      const before = rows
        .filter((row) => row.kind === 'refund-cashback-seller')
        .reduce((sum, row) => sum + row.amount.amount, 0n);
      if (
        cashback === undefined ||
        rows.some(
          (row) => row.sellerId !== returned.sellerId || row.orderId !== returned.orderId,
        ) ||
        before + returned.amount > cashback.amount.amount
      ) {
        return err({ code: 'commission-payouts.ledger-inconsistent' } as const);
      }
      const inserted = await deps.ledger.append(context.market, [entry]);
      if (inserted > 0) {
        await publishPosting(deps, context, {
          sellerOrderId: returned.sellerOrderId,
          sellerId: returned.sellerId,
          orderId: returned.orderId,
          cause: 'cashback-return',
          sourceId: returned.clawbackId,
        });
      }
      return ok(inserted === 0 ? ('already-recorded' as const) : ('recorded' as const));
    },
  );
}
