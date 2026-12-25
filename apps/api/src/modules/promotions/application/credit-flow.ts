import { Logger } from '@nestjs/common';
import { err, money, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type { EventDelivery } from '../../../platform/events/event-delivery';
import {
  cashbackAmount,
  checkReferral,
  creditKey,
  keptPart,
  creditModeFor,
  type CreditMode,
  type CreditRecord,
  type ReferralRecord,
  type ReferralRejectReason,
} from '../domain/credit';
import type { PromotionRecord } from '../domain/promotion';
import type { PromotionsDependencies } from './promotions-dependencies';
import type { PromotionsSettings } from './ports/promotions-policy';
import type { DeliveredSellerOrderFacts } from './ports/order-facts';
import { publishCreditChanges, type ChangedCredit } from './credit-events';
import { locked } from './shared';

// Wallet credit after a delivery (promotions phase 3): cashback and the refer-a-friend reward.
// Both are triggered by `ordering.seller-order-delivered.v1` through the inbox, each by its own
// subscriber, and both are idempotent: the event is recorded in the inbox in the unit that settles
// the credit, the credit is one row per source (unique), and the wallet is called with a key
// derived from that source.
//
// The order of work, for each delivery:
//   1. read-only: the switch, the live promotions of the type, and any credit already made;
//   2. outside a unit: the order's facts (another module);
//   3. one unit: lock the promotion, check its limits, reserve the credit (PENDING) in the same
//      unit that spends no outside call;
//   4. outside a unit: the wallet, with the credit's idempotency key;
//   5. `runOnce`: settle the credit (GRANTED or FAILED) and record the event as handled.
// A crash anywhere repeats the delivery: step 1 finds the reserved credit and carries on from step
// 4, and the wallet answers the first result again for the same key.
//
// A credit already reserved (PENDING) is always finished, whatever the switch or the programs say
// now: the money was committed in a unit that has already run, so only NEW reservations are gated
// on the switch and on a live program.
//
// A real cashback waits for the seller order's payout release (commission-payouts' eligibility
// anchor; customers phase 4c, Hassan H-1): it is reserved PENDING with `grantAfter`, the delivery
// is handled, and the grant job (`grantDueCredits`) later fixes its amount (lowered by refunds made
// meanwhile, cancelled when nothing is left) and calls the wallet. A seller order already released
// is credited at once, as before.
//
// A test-mode promotion only records the intended credit (status RECORDED) and never calls the
// wallet; platform money in a Market whose tax ruling is not confirmed, and a test order, earn
// nothing (see `creditModeFor`). A RECORDED credit is a note, not a claim: it is chosen only when
// no real promotion applies, holds no budget, counts toward no limit, and (for a referral) leaves
// the referral PENDING, so a real program can still reward it later.
//
// Every change of a real credit (reserved, amount fixed, granted, failed) publishes
// `promotions.credit-changed.v1` in the unit that writes it (Net revenue PR 1.2); a unit that
// changed no row publishes nothing, and neither does a RECORDED note or a postponed wait.

const logger = new Logger('PromotionsCredits');

export type CreditFlowFailure =
  | { readonly code: 'validation.failed' }
  /** A temporary fault (a fact or the wallet is not available yet): the delivery is retried. */
  | { readonly code: 'promotions.try-again' };

export interface CreditFlowOutput {
  readonly outcome:
    | 'issued'
    | 'recorded'
    | 'failed'
    | 'nothing'
    | 'already-handled'
    | 'pending'
    /** The referral waits for a person. */
    | 'held'
    | 'rejected'
    | 'expired'
    /** A refund took part of a credited cashback back (customers phase 4c-2). */
    | 'clawed-back';
}

export interface DeliveryInput {
  readonly delivery: EventDelivery;
  readonly orderId: unknown;
  readonly sellerOrderId: unknown;
}

export const tryAgain = (): Result<never, CreditFlowFailure> =>
  err({ code: 'promotions.try-again' });

function idsOf(
  input: DeliveryInput,
): { orderId: Id<'Order'>; sellerOrderId: Id<'SellerOrder'> } | null {
  const orderId = typeof input?.orderId === 'string' ? parseId<'Order'>(input.orderId) : null;
  const sellerOrderId =
    typeof input?.sellerOrderId === 'string' ? parseId<'SellerOrder'>(input.sellerOrderId) : null;
  if (orderId === null || !orderId.ok || sellerOrderId === null || !sellerOrderId.ok) return null;
  return { orderId: orderId.value, sellerOrderId: sellerOrderId.value };
}

/** Records the event as handled with no work (nothing to do for it). */
export async function handled(
  deps: PromotionsDependencies,
  context: CallContext,
  delivery: EventDelivery,
  outcome: CreditFlowOutput['outcome'],
): Promise<Result<CreditFlowOutput, CreditFlowFailure>> {
  const marked = await deps.unitOfWork.runOnce(context.market, delivery, () =>
    Promise.resolve(ok(undefined)),
  );
  if (!marked.ok) return tryAgain();
  return ok({ outcome: marked.value.handled ? outcome : 'already-handled' });
}

/**
 * The settings while promotions are on. Off, or a Market without promotions settings, is "nothing
 * to do" (the event is handled); a switch that cannot be read is a fault (retry).
 */
async function switchState(
  deps: PromotionsDependencies,
  context: CallContext,
): Promise<'off' | 'fault' | PromotionsSettings> {
  const settings = deps.policy.settings(context.market);
  if (settings === null) return 'off';
  const row = await deps.unitOfWork.run(
    context.market,
    async () => ok(await deps.settings.find(context.market)),
    { readOnly: true },
  );
  if (!row.ok) return 'fault';
  return row.value !== null && row.value.status === 'active' ? settings : 'off';
}

const isLive = (record: PromotionRecord, now: Temporal.Instant): boolean =>
  record.status === 'ACTIVE' &&
  record.startsAt.epochMilliseconds <= now.epochMilliseconds &&
  (record.endsAt === null || record.endsAt.epochMilliseconds > now.epochMilliseconds);

function toWalletRequest(credit: CreditRecord) {
  return {
    accountId: credit.recipientAccountId,
    amount: money(credit.amountMinor, credit.currency),
    orderId: credit.orderId,
    idempotencyKey: credit.idempotencyKey,
  };
}

/**
 * The seller who pays a credit: the owner of a seller-funded cashback (customers phase 4c), else
 * null (the platform's money). `fault` when the promotion cannot be read: the delivery is retried.
 */
export async function sellerFunderOf(
  deps: PromotionsDependencies,
  context: CallContext,
  credit: CreditRecord,
): Promise<Id<'Seller'> | null | 'fault'> {
  if (credit.kind !== 'CASHBACK') return null;
  const read = await deps.unitOfWork.run(
    context.market,
    async () => ok(await deps.promotions.find(context.market, credit.promotionId)),
    { readOnly: true },
  );
  if (!read.ok || read.value === null) return 'fault';
  const promotion = read.value;
  return promotion.funding === 'SELLER' ? promotion.ownerSellerId : null;
}

/**
 * Calls the wallet for every PENDING credit, in order, outside any unit. A retryable refusal
 * stops the whole delivery (it is retried; the credits stay reserved); a final refusal settles
 * that credit as FAILED. Returns what to settle, or null when the delivery must be retried.
 */
async function grantPending(
  deps: PromotionsDependencies,
  context: CallContext,
  credits: readonly CreditRecord[],
): Promise<
  | readonly {
      readonly credit: ChangedCredit['credit'];
      readonly result:
        | { readonly status: 'GRANTED'; readonly walletJournalId: string }
        | { readonly status: 'FAILED'; readonly failureCode: string };
    }[]
  | null
> {
  const settlements = [];
  for (const credit of credits) {
    if (credit.status !== 'PENDING' || credit.grantAfter !== null) continue;
    // A seller's own cashback (customers phase 4c) is the seller's money: it is debited from the
    // payout of the same seller order once the wallet holds it, before the credit is settled.
    const funder = await sellerFunderOf(deps, context, credit);
    if (funder === 'fault') return null;
    const granted = await deps.walletCredit.grant(context, toWalletRequest(credit));
    if (granted.ok) {
      if (funder !== null) {
        const debited = await deps.sellerCashbackLedger.record(context, {
          creditId: credit.id,
          orderId: credit.orderId!,
          sellerOrderId: credit.sourceId as Id<'SellerOrder'>,
          sellerId: funder,
          amount: credit.amountMinor,
          currency: credit.currency,
          creditedAt: deps.clock.now(),
        });
        if (!debited) {
          logger.warn({
            msg: 'promotions.credit.seller-ledger-retry',
            creditId: credit.id,
            marketId: context.market.marketId,
            correlationId: context.correlationId,
          });
          return null;
        }
      }
      settlements.push({
        credit,
        result: { status: 'GRANTED' as const, walletJournalId: granted.value.journalId },
      });
    } else if (
      granted.error.retry &&
      !(funder !== null && granted.error.code === 'wallet.disabled')
    ) {
      logger.warn({
        msg: 'promotions.credit.wallet-retry',
        creditId: credit.id,
        code: granted.error.code,
        marketId: context.market.marketId,
        correlationId: context.correlationId,
      });
      return null;
    } else {
      settlements.push({
        credit,
        result: { status: 'FAILED' as const, failureCode: granted.error.code },
      });
    }
  }
  return settlements;
}

/**
 * Settles the credits in the caller's unit and publishes a change for each one that was still
 * PENDING (Net revenue PR 1.2).
 */
async function settleInUnit(
  deps: PromotionsDependencies,
  context: CallContext,
  settlements: Awaited<ReturnType<typeof grantPending>> & object,
  causedBy?: Id<'event'>,
): Promise<void> {
  const now = deps.clock.now();
  const changes: ChangedCredit[] = [];
  for (const { credit, result } of settlements) {
    if (await deps.credits.settle(context.market, credit.id, result, now)) {
      changes.push({ credit, change: result.status === 'GRANTED' ? 'granted' : 'failed' });
    }
  }
  await publishCreditChanges(deps, context, changes, causedBy);
}

/** Settles the credits and records the event, in the one `runOnce` unit. */
async function settleAndHandle(
  deps: PromotionsDependencies,
  context: CallContext,
  delivery: EventDelivery,
  settlements: Awaited<ReturnType<typeof grantPending>> & object,
  outcome: CreditFlowOutput['outcome'],
): Promise<Result<CreditFlowOutput, CreditFlowFailure>> {
  const marked = await deps.unitOfWork.runOnce(context.market, delivery, async () => {
    await settleInUnit(deps, context, settlements, delivery.eventId);
    return ok(undefined);
  });
  if (!marked.ok) return tryAgain();
  if (!marked.value.handled) return ok({ outcome: 'already-handled' });
  return ok({
    outcome: settlements.some((s) => s.result.status === 'FAILED') ? 'failed' : outcome,
  });
}

/** What the delivery reports for credits that need no wallet call (all settled or recorded). */
function outcomeOfSettled(credits: readonly CreditRecord[]): CreditFlowOutput['outcome'] {
  if (credits.some((c) => c.status === 'FAILED')) return 'failed';
  if (credits.some((c) => c.status === 'GRANTED')) return 'issued';
  if (credits.some((c) => c.status === 'RECORDED')) return 'recorded';
  return 'nothing';
}

/**
 * Finishes credits that were reserved by an earlier attempt: calls the wallet for the PENDING
 * ones and settles them, or records the event when nothing is left to do. Needs no switch and no
 * live program (see the header).
 */
async function finishReserved(
  deps: PromotionsDependencies,
  context: CallContext,
  delivery: EventDelivery,
  credits: readonly CreditRecord[],
): Promise<Result<CreditFlowOutput, CreditFlowFailure>> {
  if (credits.some((c) => c.status === 'PENDING' && c.grantAfter === null)) {
    const settlements = await grantPending(deps, context, credits);
    if (settlements === null) return tryAgain();
    return settleAndHandle(deps, context, delivery, settlements, 'issued');
  }
  // A credit that waits for the payout release is the grant job's now.
  if (credits.some((c) => c.status === 'PENDING'))
    return handled(deps, context, delivery, 'pending');
  return handled(deps, context, delivery, outcomeOfSettled(credits));
}

// ---------------------------------------------------------------------------------------------
// Cashback
// ---------------------------------------------------------------------------------------------

/**
 * The best cashback among the live promotions for this order, reserved in the caller's unit. A
 * real promotion (the wallet is credited) always wins over a test-mode one (the intended credit
 * is only recorded): the test-mode credit is made only when no real promotion applies.
 */
async function reserveCashback(
  deps: PromotionsDependencies,
  context: CallContext,
  settings: PromotionsSettings,
  live: readonly PromotionRecord[],
  facts: DeliveredSellerOrderFacts,
  exclusiveSellerId: Id<'Seller'> | null,
  waitUntil: Temporal.Instant | null,
  causedBy: Id<'event'>,
): Promise<Result<CreditRecord | null, CreditFlowFailure>> {
  const now = deps.clock.now();
  const goods = facts.goodsPaid.amount;
  // The Market's limits as they are now: a promotion made under wider limits is clamped.
  const limits = settings.rules.cashback ?? null;
  if (limits === null) return ok(null);
  interface Choice {
    readonly promotion: PromotionRecord;
    readonly amount: bigint;
    readonly mode: CreditMode;
  }
  const best: { REAL: Choice | null; RECORD: Choice | null } = { REAL: null, RECORD: null };
  // Locked in id order, so two handlers never wait on each other in a circle.
  for (const candidate of [...live].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
    const lock = await locked(() => deps.promotions.findForUpdate(context.market, candidate.id));
    if (!lock.ok) return tryAgain();
    const promotion = lock.value;
    if (
      promotion === null ||
      promotion.type !== 'CASHBACK' ||
      !isLive(promotion, now) ||
      promotion.currency !== settings.currency ||
      promotion.reward.kind !== 'PERCENT' ||
      promotion.capMinor === null
    ) {
      continue;
    }
    // A seller's own cashback (customers phase 4c) is for its exclusive customer, on its own seller
    // order only, and is the seller's money: the platform's tax ruling does not hold it back, and
    // its cap is per seller order (no other seller's cashback on the order counts against it).
    // The customer must be its exclusive customer both by the flag frozen at checkout and by the
    // attribution in force at placement (Hassan L-3).
    const sellerFunded = promotion.funding === 'SELLER';
    if (
      sellerFunded &&
      (promotion.ownerSellerId === null ||
        promotion.ownerSellerId !== facts.sellerId ||
        !facts.exclusiveSeller ||
        exclusiveSellerId !== promotion.ownerSellerId)
    ) {
      continue;
    }
    const mode = creditModeFor({
      promotionTestMode: promotion.testMode,
      orderIsTest: facts.testOrder,
      gstRulingConfirmed: sellerFunded || settings.rules.gstRulingConfirmed,
    });
    if (mode === 'SKIP') continue;
    if (
      promotion.maxTotalUses !== null &&
      (await deps.credits.countLive(context.market, promotion.id)) >= promotion.maxTotalUses
    ) {
      continue;
    }
    if (
      promotion.maxUsesPerCustomer !== null &&
      (await deps.credits.countLive(context.market, promotion.id, facts.customerAccountId)) >=
        promotion.maxUsesPerCustomer
    ) {
      continue;
    }
    const reserved = await deps.credits.reservedTotal(context.market, promotion.id);
    const amount = cashbackAmount({
      goodsPaid: goods,
      bps: Math.min(promotion.reward.bps, limits.maxBps),
      capMinor: promotion.capMinor < limits.maxCapMinor ? promotion.capMinor : limits.maxCapMinor,
      alreadyCreditedForOrder: sellerFunded
        ? 0n
        : await deps.credits.creditedForOrder(context.market, facts.orderId, 'CASHBACK'),
      minSpendMinor: promotion.minSpendMinor,
      budgetLeft:
        promotion.budgetMinor === null
          ? null
          : promotion.budgetMinor > reserved
            ? promotion.budgetMinor - reserved
            : 0n,
    });
    if (amount <= 0n) continue;
    // The larger credit for the customer; a tie goes to the smaller promotion id (already sorted).
    const current = best[mode];
    if (current === null || amount > current.amount) best[mode] = { promotion, amount, mode };
  }
  const chosen = best.REAL ?? best.RECORD;
  if (chosen === null) return ok(null);
  const record: CreditRecord = {
    id: deps.ids.next<'PromotionCredit'>(),
    promotionId: chosen.promotion.id,
    kind: 'CASHBACK',
    recipientAccountId: facts.customerAccountId,
    orderId: facts.orderId,
    sourceKind: 'SELLER_ORDER',
    sourceId: facts.sellerOrderId,
    amountMinor: chosen.amount,
    currency: settings.currency,
    status: chosen.mode === 'RECORD' ? 'RECORDED' : 'PENDING',
    failureCode: null,
    walletJournalId: null,
    idempotencyKey: creditKey('CASHBACK', facts.sellerOrderId),
    createdAt: now,
    settledAt: chosen.mode === 'RECORD' ? now : null,
    // Real money waits for the payout release (and while a hold covers the seller order), unless
    // that has passed already.
    grantAfter: chosen.mode === 'REAL' ? waitUntil : null,
    // What it was earned on (Hassan H-2): a refund lowers it pro rata from these, never from the
    // promotion's rate as it may be later.
    earnedOn: { reservedMinor: chosen.amount, goodsMinor: goods },
  };
  if ((await deps.credits.insert(context.market, record)) === 'duplicate') {
    return ok(await deps.credits.findBySource(context.market, 'CASHBACK', facts.sellerOrderId));
  }
  if (chosen.mode === 'REAL') {
    await publishCreditChanges(deps, context, [{ credit: record, change: 'reserved' }], causedBy);
  }
  return ok(record);
}

/**
 * `cashback-on-delivery`, for `ordering.seller-order-delivered.v1`: credits the customer's wallet
 * with the best live cashback promotion's percent of the goods the delivered seller order was paid
 * with, within the promotion's per-order cap, budget and limits. Once per seller order.
 */
export async function cashbackOnDelivery(
  deps: PromotionsDependencies,
  context: CallContext,
  input: DeliveryInput,
): Promise<Result<CreditFlowOutput, CreditFlowFailure>> {
  const ids = idsOf(input);
  if (ids === null) return err({ code: 'validation.failed' });
  const { market } = context;

  // A credit made by an earlier attempt is finished first, whatever the switch and the programs
  // say now. A RECORDED note does not count: a real promotion may still apply.
  const found = await deps.unitOfWork.run(
    market,
    async () => ok(await deps.credits.findBySource(market, 'CASHBACK', ids.sellerOrderId)),
    { readOnly: true },
  );
  if (!found.ok) return tryAgain();
  const existing = found.value;
  if (existing !== null && existing.status !== 'RECORDED') {
    return finishReserved(deps, context, input.delivery, [existing]);
  }
  const noted = (): Promise<Result<CreditFlowOutput, CreditFlowFailure>> =>
    handled(deps, context, input.delivery, existing === null ? 'nothing' : 'recorded');

  const settings = await switchState(deps, context);
  if (settings === 'fault') return tryAgain();
  if (settings === 'off') return noted();

  const live = await deps.unitOfWork.run(
    market,
    async () => ok(await deps.promotions.listLiveOfTypes(market, deps.clock.now(), ['CASHBACK'])),
    { readOnly: true },
  );
  if (!live.ok) return tryAgain();
  if (live.value.length === 0) return noted();
  const facts = await deps.orderFacts.read(context, ids);
  if (!facts.known) {
    logger.warn({
      msg: 'promotions.cashback.facts-unknown',
      sellerOrderId: ids.sellerOrderId,
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
    return tryAgain();
  }
  if (
    facts.value.sellerOrderId !== ids.sellerOrderId ||
    facts.value.orderId !== ids.orderId ||
    facts.value.goodsPaid.currency !== settings.currency
  ) {
    return noted();
  }
  // When the seller order's payout is released (the credit waits for it). Known only for a seller
  // order the seller ledger holds, by the seller that sold it; unknown is retried (the anchor is
  // written by ordering's own handler of the same event, which may not have run yet).
  const anchor = await deps.payoutAnchors.anchorOf(context, ids.sellerOrderId);
  if (!anchor.known) {
    logger.warn({
      msg: 'promotions.cashback.anchor-unknown',
      sellerOrderId: ids.sellerOrderId,
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
    return tryAgain();
  }
  if (anchor.value.sellerId !== facts.value.sellerId) return noted();
  // A chargeback already took the seller order's money: no cashback (Hassan M-2).
  if (anchor.value.disputeLost) return noted();
  // The credit waits for the release, and while a payout hold covers the seller order; the grant
  // job looks at it again then.
  const deliveredAt = deps.clock.now();
  const waitUntil =
    anchor.value.eligibleAt.epochMilliseconds > deliveredAt.epochMilliseconds
      ? anchor.value.eligibleAt
      : anchor.value.onHold
        ? deliveredAt
        : null;
  // A seller's own cashback needs the customer to be its exclusive customer when the order was
  // placed (customers phase 4c); asked once, only when such a cashback is live. Unknown is retried.
  let exclusiveSellerId: Id<'Seller'> | null = null;
  if (live.value.some((promotion) => promotion.funding === 'SELLER')) {
    const exclusive = await deps.exclusiveCustomers
      .exclusiveSellerOf(context, facts.value.customerAccountId, facts.value.placedAt)
      .catch(() => ({ known: false }) as const);
    if (!exclusive.known) return tryAgain();
    exclusiveSellerId = exclusive.value;
  }
  const reserved = await deps.unitOfWork.run(market, () =>
    reserveCashback(
      deps,
      context,
      settings,
      live.value,
      facts.value,
      exclusiveSellerId,
      waitUntil,
      input.delivery.eventId,
    ),
  );
  if (!reserved.ok) return reserved;
  if (reserved.value === null) return noted();
  return finishReserved(deps, context, input.delivery, [reserved.value]);
}

// ---------------------------------------------------------------------------------------------
// Refer a friend
// ---------------------------------------------------------------------------------------------

type Qualification =
  | {
      readonly kind: 'credits';
      readonly credits: readonly CreditRecord[];
      readonly mode: CreditMode;
    }
  | { readonly kind: 'decided'; readonly outcome: 'rejected' | 'expired' | 'held' }
  | { readonly kind: 'nothing' };

/** The terms a live referral program pays under. */
interface ReferralTerms {
  readonly mode: Exclude<CreditMode, 'SKIP'>;
  readonly limits: NonNullable<PromotionsSettings['rules']['referral']>;
  readonly referrerReward: bigint;
  readonly refereeReward: bigint;
  readonly maxPerReferrer: number;
}

/**
 * Whether this program may pay for this order now, or null: paused, ended or malformed, under the
 * minimum spend, or nothing to be paid yet. The referral then waits (it expires on its own).
 */
function termsFor(
  promotion: PromotionRecord | null,
  settings: PromotionsSettings,
  facts: DeliveredSellerOrderFacts,
  now: Temporal.Instant,
): ReferralTerms | null {
  // The Market's limits as they are now: a promotion made under wider limits is clamped.
  const limits = settings.rules.referral ?? null;
  if (
    limits === null ||
    promotion === null ||
    promotion.type !== 'REFERRAL' ||
    !isLive(promotion, now) ||
    promotion.currency !== settings.currency ||
    promotion.reward.kind !== 'FIXED' ||
    promotion.refereeRewardMinor === null ||
    promotion.maxUsesPerCustomer === null ||
    (promotion.minSpendMinor !== null && facts.goodsPaid.amount < promotion.minSpendMinor)
  ) {
    return null;
  }
  const mode = creditModeFor({
    promotionTestMode: promotion.testMode,
    orderIsTest: facts.testOrder,
    gstRulingConfirmed: settings.rules.gstRulingConfirmed,
  });
  if (mode === 'SKIP') return null;
  return {
    mode,
    limits,
    referrerReward: promotion.reward.amount,
    refereeReward: promotion.refereeRewardMinor,
    maxPerReferrer: promotion.maxUsesPerCustomer,
  };
}

/**
 * Decides a pending referral inside the caller's unit: a refusal when one card paid for both, the
 * promotion's caps, its budget, a hold for a person when the abuse check was not clear, then the two
 * credits (the referrer's and the new customer's) reserved together.
 * In test mode (RECORD) the intended credits are only noted and the referral is left PENDING: it
 * is not counted toward the referrer's cap, and a real program may still reward it.
 */
async function qualifyInUnit(
  deps: PromotionsDependencies,
  context: CallContext,
  settings: PromotionsSettings,
  referral: ReferralRecord,
  facts: DeliveredSellerOrderFacts,
  check: ReturnType<typeof checkReferral>,
  causedBy: Id<'event'>,
): Promise<Result<Qualification, CreditFlowFailure>> {
  const { market } = context;
  const now = deps.clock.now();
  const lock = await locked(() => deps.promotions.findForUpdate(market, referral.promotionId));
  if (!lock.ok) return tryAgain();
  const promotion = lock.value;
  const terms = termsFor(promotion, settings, facts, now);
  if (promotion === null || terms === null) return ok({ kind: 'nothing' });
  const { mode, limits } = terms;
  const record = mode === 'RECORD';
  // A test-mode run decides nothing about the referral, so it neither rejects nor qualifies it.
  const reject = async (reason: ReferralRejectReason) => {
    if (record) return ok({ kind: 'nothing' } as const);
    await deps.referrals.decide(market, referral.id, { status: 'REJECTED', reason }, now);
    return ok({ kind: 'decided', outcome: 'rejected' } as const);
  };
  if (check === 'same-card') return reject('SAME_PAYMENT');
  if (
    (await deps.referrals.countByReferrer(
      market,
      referral.referrerAccountId,
      promotion.id,
      'QUALIFIED',
    )) >= terms.maxPerReferrer ||
    (promotion.maxTotalUses !== null &&
      (await deps.referrals.countByPromotion(market, promotion.id, 'QUALIFIED')) >=
        promotion.maxTotalUses)
  ) {
    return reject('CAP_REACHED');
  }
  const referrerAmount =
    terms.referrerReward < limits.maxRewardMinor ? terms.referrerReward : limits.maxRewardMinor;
  const refereeAmount =
    terms.refereeReward < limits.maxRewardMinor ? terms.refereeReward : limits.maxRewardMinor;
  const reserved = await deps.credits.reservedTotal(market, promotion.id);
  if (
    promotion.budgetMinor !== null &&
    promotion.budgetMinor - reserved < referrerAmount + refereeAmount
  ) {
    return reject('BUDGET_EXHAUSTED');
  }
  if (check.length > 0) {
    // A person releases or refuses the referral; the caps and the budget are checked again then, so
    // nothing is reserved here. A test-mode run decides nothing.
    if (record) return ok({ kind: 'nothing' });
    const held = await deps.referrals.decide(
      market,
      referral.id,
      {
        status: 'HELD',
        orderId: facts.orderId,
        sellerOrderId: facts.sellerOrderId,
        reasons: check,
      },
      now,
    );
    return ok(held ? { kind: 'decided', outcome: 'held' } : { kind: 'nothing' });
  }
  if (!record) {
    const decided = await deps.referrals.decide(
      market,
      referral.id,
      { status: 'QUALIFIED', orderId: facts.orderId, sellerOrderId: facts.sellerOrderId },
      now,
    );
    if (!decided) return ok({ kind: 'nothing' });
  }
  const credit = (
    kind: 'REFERRER_REWARD' | 'REFEREE_REWARD',
    recipient: Id<'Account'>,
    amount: bigint,
  ): CreditRecord => ({
    id: deps.ids.next<'PromotionCredit'>(),
    promotionId: promotion.id,
    kind,
    recipientAccountId: recipient,
    orderId: facts.orderId,
    sourceKind: 'REFERRAL',
    sourceId: referral.id,
    amountMinor: amount,
    currency: settings.currency,
    status: record ? 'RECORDED' : 'PENDING',
    failureCode: null,
    walletJournalId: null,
    idempotencyKey: creditKey(kind, referral.id),
    createdAt: now,
    settledAt: record ? now : null,
    grantAfter: null,
    earnedOn: null,
  });
  const records = [
    credit('REFERRER_REWARD', referral.referrerAccountId, referrerAmount),
    credit('REFEREE_REWARD', referral.refereeAccountId, refereeAmount),
  ];
  // A note made by an earlier attempt (a crash before the event was recorded) stays as it is.
  const reservedNow: ChangedCredit[] = [];
  for (const entry of records) {
    const inserted = (await deps.credits.insert(market, entry)) === 'inserted';
    if (inserted && !record) reservedNow.push({ credit: entry, change: 'reserved' });
  }
  await publishCreditChanges(deps, context, reservedNow, causedBy);
  return ok({ kind: 'credits', credits: records, mode });
}

/**
 * Whether the referrer is the one source of the buyer. An account whose older row marketing has not
 * copied yet has no source: its referral stands, unless a shop's invite came before the code.
 */
async function broughtByReferrer(
  deps: PromotionsDependencies,
  context: CallContext,
  referral: ReferralRecord,
): Promise<'yes' | 'no' | 'unknown'> {
  const { refereeAccountId, referrerAccountId, createdAt } = referral;
  const source = await deps.accountSources.sourceOf(context, refereeAccountId);
  if (!source.ok) return 'unknown';
  if (source.value !== null) {
    return source.value.kind === 'FRIEND' && source.value.accountId === referrerAccountId
      ? 'yes'
      : 'no';
  }
  const seller = await deps.exclusiveCustomers.exclusiveSellerOf(
    context,
    refereeAccountId,
    createdAt,
  );
  if (!seller.known) return 'unknown';
  return seller.value === null ? 'yes' : 'no';
}

/**
 * `qualify-referral-on-delivery`, for `ordering.seller-order-delivered.v1`: when the delivered
 * seller order is a pending-referral customer's qualifying order, checks the abuse signals and
 * the promotion's limits and credits both the referrer and the new customer. Once per referral.
 */
export async function qualifyReferralOnDelivery(
  deps: PromotionsDependencies,
  context: CallContext,
  input: DeliveryInput,
): Promise<Result<CreditFlowOutput, CreditFlowFailure>> {
  const ids = idsOf(input);
  if (ids === null) return err({ code: 'validation.failed' });
  const { market } = context;

  // Credits reserved by an earlier attempt for the referral this seller order qualified are
  // finished first, whatever the switch and the programs say now.
  const earlier = await deps.unitOfWork.run(
    market,
    async () => {
      const qualified = await deps.referrals.findQualifiedBySellerOrder(market, ids.sellerOrderId);
      if (qualified === null) return ok([] as CreditRecord[]);
      return ok(
        (
          await Promise.all([
            deps.credits.findBySource(market, 'REFERRER_REWARD', qualified.id),
            deps.credits.findBySource(market, 'REFEREE_REWARD', qualified.id),
          ])
        ).flatMap((c) => (c === null ? [] : [c])),
      );
    },
    { readOnly: true },
  );
  if (!earlier.ok) return tryAgain();
  if (earlier.value.length > 0) {
    return finishReserved(deps, context, input.delivery, earlier.value);
  }

  const settings = await switchState(deps, context);
  if (settings === 'fault') return tryAgain();
  if (settings === 'off') return handled(deps, context, input.delivery, 'nothing');

  const live = await deps.unitOfWork.run(
    market,
    async () => ok(await deps.promotions.listLiveOfTypes(market, deps.clock.now(), ['REFERRAL'])),
    { readOnly: true },
  );
  if (!live.ok) return tryAgain();
  if (live.value.length === 0) return handled(deps, context, input.delivery, 'nothing');

  const facts = await deps.orderFacts.read(context, ids);
  if (!facts.known) {
    logger.warn({
      msg: 'promotions.referral.facts-unknown',
      sellerOrderId: ids.sellerOrderId,
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
    return tryAgain();
  }
  const order = facts.value;
  if (
    order.sellerOrderId !== ids.sellerOrderId ||
    order.orderId !== ids.orderId ||
    order.goodsPaid.currency !== settings.currency
  ) {
    return handled(deps, context, input.delivery, 'nothing');
  }

  const read = await deps.unitOfWork.run(
    market,
    async () => {
      const referral = await deps.referrals.findByReferee(market, order.customerAccountId);
      const credits =
        referral === null
          ? []
          : [
              await deps.credits.findBySource(market, 'REFERRER_REWARD', referral.id),
              await deps.credits.findBySource(market, 'REFEREE_REWARD', referral.id),
            ].flatMap((c) => (c === null ? [] : [c]));
      return ok({ referral, credits });
    },
    { readOnly: true },
  );
  if (!read.ok) return tryAgain();
  const referral = read.value.referral;
  if (referral === null) return handled(deps, context, input.delivery, 'nothing');

  // Guard: the referral and its credits are written in one unit, so a QUALIFIED referral here is a
  // legacy or manually repaired row; carry on from the wallet calls rather than skip it.
  if (referral.status === 'QUALIFIED') {
    if (referral.qualifyingSellerOrderId !== order.sellerOrderId) {
      return handled(deps, context, input.delivery, 'nothing');
    }
    const settlements = await grantPending(deps, context, read.value.credits);
    if (settlements === null) return tryAgain();
    return settleAndHandle(deps, context, input.delivery, settlements, 'issued');
  }
  if (referral.status !== 'PENDING') return handled(deps, context, input.delivery, 'nothing');

  const now = deps.clock.now();
  if (now.epochMilliseconds >= referral.expiresAt.epochMilliseconds) {
    const marked = await deps.unitOfWork.runOnce(market, input.delivery, async () => {
      await deps.referrals.decide(market, referral.id, { status: 'EXPIRED' }, now);
      return ok(undefined);
    });
    if (!marked.ok) return tryAgain();
    return ok({ outcome: marked.value.handled ? 'expired' : 'already-handled' });
  }
  const rejectReferral = async (reason: ReferralRejectReason) => {
    const marked = await deps.unitOfWork.runOnce(market, input.delivery, async () => {
      await deps.referrals.decide(market, referral.id, { status: 'REJECTED', reason }, now);
      return ok(undefined);
    });
    if (!marked.ok) return tryAgain();
    return ok({ outcome: marked.value.handled ? 'rejected' : 'already-handled' } as const);
  };
  // The qualifying order is one placed after the code was applied, by the new customer.
  if (order.placedAt.epochMilliseconds < referral.createdAt.epochMilliseconds) {
    return handled(deps, context, input.delivery, 'nothing');
  }

  // One buyer, one source (ADR-0065): nothing is paid to a referrer who did not bring the buyer.
  const broughtBy = await broughtByReferrer(deps, context, referral);
  if (broughtBy === 'unknown') return tryAgain();
  if (broughtBy === 'no') return rejectReferral('OTHER_SOURCE');

  // An order the program would not pay for is not compared (it costs reads of Stripe).
  const program = live.value.find((promotion) => promotion.id === referral.promotionId) ?? null;
  if (termsFor(program, settings, order, now) === null) {
    return handled(deps, context, input.delivery, 'pending');
  }

  // The abuse check (R16): one card for both is refused; a shared address or phone may be a family,
  // and what could not be compared is not a guess, so both wait for a person.
  const check = checkReferral(
    await deps.referralSignals.compare(context, {
      referrerAccountId: referral.referrerAccountId,
      refereeAccountId: referral.refereeAccountId,
      orderId: order.orderId,
    }),
  );

  const decided = await deps.unitOfWork.run(market, () =>
    qualifyInUnit(deps, context, settings, referral, order, check, input.delivery.eventId),
  );
  if (!decided.ok) return decided;
  const result = decided.value;
  if (result.kind === 'nothing') return handled(deps, context, input.delivery, 'pending');
  if (result.kind === 'decided') return handled(deps, context, input.delivery, result.outcome);
  if (result.mode === 'RECORD') return handled(deps, context, input.delivery, 'recorded');
  const settlements = await grantPending(deps, context, result.credits);
  if (settlements === null) return tryAgain();
  return settleAndHandle(deps, context, input.delivery, settlements, 'issued');
}

// ---------------------------------------------------------------------------------------------
// Credits waiting for the payout release (customers phase 4c)
// ---------------------------------------------------------------------------------------------

export const GRANT_DUE_BATCH = 100;
/** How long a cashback may stay PENDING with no wait before the job finishes it. */
export const STALLED_AFTER_MINUTES = 60;
/**
 * How long a waiting credit is put back when it cannot be finished now: facts that cannot be read
 * (an hour), or a payout hold on the seller order (six hours; a dispute takes weeks). A credit put
 * back is not due, so it never keeps newer credits out of a run (Hassan L-4).
 */
export const RETRY_AFTER_MINUTES = 60;
export const HELD_RECHECK_HOURS = 6;

export interface GrantDueReport {
  readonly issued: number;
  readonly failed: number;
  /** Credits whose facts could not be read now; put back for a later run. */
  readonly retried: number;
  /** Credits a payout hold covers; put back for a later run. */
  readonly held: number;
}

/** Settles credits in their own unit (no inbox: the grant job is not an event handler). */
async function settleOnly(
  deps: PromotionsDependencies,
  context: CallContext,
  settlements: Awaited<ReturnType<typeof grantPending>> & object,
): Promise<boolean> {
  const done = await deps.unitOfWork.run(context.market, async () => {
    await settleInUnit(deps, context, settlements);
    return ok(undefined);
  });
  return done.ok;
}

/**
 * Finishes one credit whose wait has ended: re-reads the seller order (what refunds gave back
 * since, and for a seller's own cashback whether the customer is still its exclusive customer),
 * fixes the amount (never higher; nothing left cancels it as FAILED), then calls the wallet and,
 * for the seller's money, the seller ledger, as the delivery handler does.
 */
async function grantOneDue(
  deps: PromotionsDependencies,
  context: CallContext,
  credit: CreditRecord,
): Promise<'issued' | 'failed' | 'retry' | 'held'> {
  const { market } = context;
  const settle = async (settlements: Awaited<ReturnType<typeof grantPending>> & object) =>
    (await settleOnly(deps, context, settlements))
      ? settlements.some((s) => s.result.status === 'FAILED')
        ? ('failed' as const)
        : ('issued' as const)
      : ('retry' as const);
  const grant = async (final: CreditRecord) => {
    const settlements = await grantPending(deps, context, [final]);
    return settlements === null ? ('retry' as const) : settle(settlements);
  };
  // No wait left: its amount is final and the wallet may already hold it (a run or a delivery
  // stopped before the settle), so it is only finished, never checked again or cancelled.
  if (credit.grantAfter === null) return grant(credit);

  const fail = (failureCode: string) =>
    settle([{ credit, result: { status: 'FAILED' as const, failureCode } }]);
  // Put back: the credit is not due again until then, so it never blocks the queue.
  const putBack = async (until: Temporal.Instant, outcome: 'retry' | 'held') => {
    await deps.unitOfWork
      .run(market, async () => ok(await deps.credits.postpone(market, credit.id, until)))
      .catch(() => null);
    logger.warn({
      msg: outcome === 'held' ? 'promotions.credit.grant-held' : 'promotions.credit.grant-retry',
      creditId: credit.id,
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
    return outcome;
  };
  const now = deps.clock.now();
  const retry = () => putBack(now.add({ minutes: RETRY_AFTER_MINUTES }), 'retry');
  if (credit.orderId === null) return fail('not-a-cashback');
  const sellerOrderId = credit.sourceId as Id<'SellerOrder'>;
  // The seller's money first: a chargeback that took it cancels the credit, a hold on it (a
  // dispute, a suspension) keeps the credit waiting (Hassan M-2).
  const anchor = await deps.payoutAnchors.anchorOf(context, sellerOrderId);
  if (!anchor.known) return retry();
  if (anchor.value.disputeLost) return fail('order-disputed');
  if (anchor.value.onHold) return putBack(now.add({ hours: HELD_RECHECK_HOURS }), 'held');
  const facts = await deps.orderFacts.read(context, { orderId: credit.orderId, sellerOrderId });
  if (!facts.known) return retry();
  if (anchor.value.sellerId !== facts.value.sellerId) return fail('not-anchored');
  const read = await deps.unitOfWork.run(
    market,
    async () => ok(await deps.promotions.find(market, credit.promotionId)),
    { readOnly: true },
  );
  if (!read.ok || read.value === null) return retry();
  const promotion = read.value;
  if (promotion.funding === 'SELLER') {
    if (!facts.value.exclusiveSeller || promotion.ownerSellerId !== facts.value.sellerId) {
      return fail('not-exclusive');
    }
    const exclusive = await deps.exclusiveCustomers
      .exclusiveSellerOf(context, facts.value.customerAccountId, facts.value.placedAt)
      .catch(() => ({ known: false }) as const);
    if (!exclusive.known) return retry();
    if (exclusive.value !== promotion.ownerSellerId) return fail('not-exclusive');
  }
  // What the goods kept now earn: the reserved amount pro rata to the goods it was earned on, never
  // more than was reserved. Never the promotion's rate as it is now: a seller who lowered it after
  // the delivery cannot cut what the customer earned (Hassan H-2). A cashback with no basis (made
  // before it was recorded) is kept as reserved.
  let amount = credit.amountMinor;
  if (facts.value.goodsPaid.currency !== credit.currency) return fail('currency-changed');
  if (credit.earnedOn !== null) {
    const earned = keptPart(credit.earnedOn, facts.value.goodsPaid.amount);
    if (earned < amount) amount = earned;
  }
  if (amount < 1n) return fail('order-refunded');
  const fixed = await deps.unitOfWork.run(market, async () => {
    const changed = await deps.credits.fixAmount(market, credit.id, amount);
    if (changed) await publishCreditChanges(deps, context, [{ credit, change: 'amount-fixed' }]);
    return ok(changed);
  });
  if (!fixed.ok || !fixed.value) return 'retry';
  return grant({ ...credit, amountMinor: amount, grantAfter: null });
}

/**
 * The grant job: the credits whose payout release has come, oldest first, each on its own, and
 * any cashback left PENDING with no wait for a while (a run or a delivery stopped between the
 * fix and the settle: its amount is final, and the wallet and the ledger answer a repeat with the
 * first result). Runs whatever the switch says: the money was committed when the credit was
 * reserved.
 */
export async function grantDueCredits(
  deps: PromotionsDependencies,
  context: CallContext,
): Promise<Result<GrantDueReport, CreditFlowFailure>> {
  const now = deps.clock.now();
  const due = await deps.unitOfWork.run(
    context.market,
    async () =>
      ok(
        await deps.credits.listDue(
          context.market,
          now,
          now.subtract({ minutes: STALLED_AFTER_MINUTES }),
          GRANT_DUE_BATCH,
        ),
      ),
    { readOnly: true },
  );
  if (!due.ok) return tryAgain();
  let issued = 0;
  let failed = 0;
  let retried = 0;
  let held = 0;
  for (const credit of due.value) {
    try {
      const outcome = await grantOneDue(deps, context, credit);
      if (outcome === 'issued') issued += 1;
      else if (outcome === 'failed') failed += 1;
      else if (outcome === 'held') held += 1;
      else retried += 1;
    } catch (error) {
      retried += 1;
      // A waiting credit that threw is put back too, so it does not stay at the front (Hassan L-7).
      if (credit.grantAfter !== null) {
        const until = deps.clock.now().add({ minutes: RETRY_AFTER_MINUTES });
        await deps.unitOfWork
          .run(context.market, async () =>
            ok(await deps.credits.postpone(context.market, credit.id, until)),
          )
          .catch(() => null);
      }
      logger.warn({
        msg: 'promotions.credit.grant-due-error',
        creditId: credit.id,
        marketId: context.market.marketId,
        correlationId: context.correlationId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return ok({ issued, failed, retried, held });
}
