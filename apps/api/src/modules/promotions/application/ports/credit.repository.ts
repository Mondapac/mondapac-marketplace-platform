import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type {
  ClawbackRecord,
  CreditKind,
  CreditRecord,
  ReferralFinding,
  ReferralHoldReason,
  ReferralRecord,
  ReferralReopening,
  ReferralRejectReason,
  ReferralStatus,
} from '../../domain/credit';

/** Where a page of credits ends: the creation instant and id of its last row. */
export interface CreditCursor {
  readonly createdAt: Temporal.Instant;
  readonly id: Id<'PromotionCredit'>;
}

/** The credits a promotion owes or has paid (`promotions.credit_issuances`). */
export interface CreditRepository {
  /**
   * `duplicate`: a credit of this kind already exists for the source (the repeat of an event).
   * A RECORDED credit has its own slot per kind and source, apart from the real ones (PENDING,
   * GRANTED, FAILED), so a test-mode record never keeps a real credit from being made.
   */
  insert(market: MarketContext, record: CreditRecord): Promise<'inserted' | 'duplicate'>;
  /** The credit of a source; a real one (not RECORDED) wins over a RECORDED one. */
  findBySource(
    market: MarketContext,
    kind: CreditKind,
    sourceId: string,
  ): Promise<CreditRecord | null>;
  /** Moves a PENDING credit to GRANTED or FAILED; false when it was not PENDING any more. */
  settle(
    market: MarketContext,
    id: Id<'PromotionCredit'>,
    result:
      | { readonly status: 'GRANTED'; readonly walletJournalId: string }
      | { readonly status: 'FAILED'; readonly failureCode: string },
    at: Temporal.Instant,
  ): Promise<boolean>;
  /**
   * PENDING credits for the grant job (customers phase 4c), at most `limit` of each: referral credits
   * a stopped run left behind (created at or before `stalledBefore`), and of cashback those whose wait has ended
   * (`grantAfter` at or before `now`), and those with no wait created at or before
   * `stalledBefore` (a stopped run). Oldest first.
   */
  listDue(
    market: MarketContext,
    now: Temporal.Instant,
    stalledBefore: Temporal.Instant,
    limit: number,
  ): Promise<readonly CreditRecord[]>;
  /**
   * Makes a waiting PENDING credit's amount final: sets it (never higher) and clears `grantAfter`,
   * so the wallet may be called. False when the credit is no longer PENDING or no longer waiting.
   */
  fixAmount(
    market: MarketContext,
    id: Id<'PromotionCredit'>,
    amountMinor: bigint,
  ): Promise<boolean>;
  /**
   * Moves a waiting PENDING credit's wait later (never earlier), so the grant job comes back to it
   * then (a payout hold, facts that cannot be read). False when it is not waiting, or already waits
   * as long.
   */
  postpone(
    market: MarketContext,
    id: Id<'PromotionCredit'>,
    until: Temporal.Instant,
  ): Promise<boolean>;
  /** The credit that a recipient's wallet grant holds; null when no settled credit names it. */
  findByWalletJournal(
    market: MarketContext,
    recipient: Id<'Account'>,
    walletJournalId: string,
  ): Promise<CreditRecord | null>;
  /** What was taken back of these credits (DONE clawbacks), by id; one without any is absent. */
  clawedBackOf(
    market: MarketContext,
    creditIds: readonly Id<'PromotionCredit'>[],
  ): Promise<ReadonlyMap<string, bigint>>;
  /** The clawbacks of one credit, by `seq` (customers phase 4c-2). */
  listClawbacks(
    market: MarketContext,
    creditId: Id<'PromotionCredit'>,
  ): Promise<readonly ClawbackRecord[]>;
  /**
   * Inserts a PENDING clawback; `duplicate` when the credit already has one for this refund or
   * take-back, or at this `seq` (another one counted from the same total: the caller tries again).
   */
  insertClawback(market: MarketContext, record: ClawbackRecord): Promise<'inserted' | 'duplicate'>;
  /** PENDING to DONE with what the wallet took; false when it was DONE already. */
  settleClawback(
    market: MarketContext,
    id: Id<'CreditClawback'>,
    result: { readonly clawedMinor: bigint; readonly walletJournalId: string | null },
    at: Temporal.Instant,
  ): Promise<boolean>;
  /** The money a promotion has reserved or paid: its PENDING and GRANTED credits. */
  reservedTotal(market: MarketContext, promotionId: Id<'Promotion'>): Promise<bigint>;
  /** PENDING and GRANTED credits of one promotion, optionally of one recipient. */
  countLive(
    market: MarketContext,
    promotionId: Id<'Promotion'>,
    recipient?: Id<'Account'>,
  ): Promise<number>;
  /** What a referrer really has of store credit under a promotion: GRANTED, less what was taken back. */
  referrerCreditTotal(
    market: MarketContext,
    promotionId: Id<'Promotion'>,
    referrerAccountId: Id<'Account'>,
  ): Promise<bigint>;
  /**
   * What one order has been credited by one kind (PENDING and GRANTED; a RECORDED test-mode credit
   * is not money): the cashback cap is per order.
   */
  creditedForOrder(market: MarketContext, orderId: Id<'Order'>, kind: CreditKind): Promise<bigint>;
  /** Newest first, `limit` rows after the cursor (keyset: the last row of the previous page). */
  listForPromotion(
    market: MarketContext,
    promotionId: Id<'Promotion'>,
    limit: number,
    after?: CreditCursor,
  ): Promise<readonly CreditRecord[]>;
  /**
   * One customer's PENDING cashback credits, newest first, at most `limit`, optionally of one order:
   * the display line "cashback X will be credited on date Y" (customers phase 4c).
   */
  listWaitingCashback(
    market: MarketContext,
    recipient: Id<'Account'>,
    limit: number,
    orderId?: Id<'Order'>,
  ): Promise<readonly CreditRecord[]>;
  /** One customer's credits across promotions, newest first (keyset), for the admin customer page. */
  listForRecipient(
    market: MarketContext,
    recipient: Id<'Account'>,
    limit: number,
    after?: CreditCursor,
  ): Promise<readonly CreditRecord[]>;
}

export const CREDIT_REPOSITORY = Symbol('PROMOTIONS_CREDIT_REPOSITORY');

export interface ReferralCodeRecord {
  readonly accountId: Id<'Account'>;
  readonly codeHash: string;
  readonly createdAt: Temporal.Instant;
}

/** What happens to an undecided referral. `costMinor`: null under a program without published terms. */
export type ReferralDecision =
  | {
      readonly status: 'QUALIFIED';
      readonly orderId: Id<'Order'>;
      readonly sellerOrderId: Id<'SellerOrder'>;
      readonly costMinor: bigint | null;
    }
  | {
      readonly status: 'HELD';
      readonly orderId: Id<'Order'>;
      readonly sellerOrderId: Id<'SellerOrder'>;
      readonly reasons: readonly ReferralHoldReason[];
    }
  | {
      readonly status: 'REJECTED';
      readonly reason: ReferralRejectReason;
      /** The order it was refused at: kept, so that a person can open it again. */
      readonly orderId: Id<'Order'>;
      readonly sellerOrderId: Id<'SellerOrder'>;
    }
  | { readonly status: 'EXPIRED' };

/** Referral codes and referrals (`promotions.referral_codes`, `promotions.referrals`). */
export interface ReferralRepository {
  findCode(market: MarketContext, accountId: Id<'Account'>): Promise<ReferralCodeRecord | null>;
  findCodeByHash(market: MarketContext, codeHash: string): Promise<ReferralCodeRecord | null>;
  /** `duplicate`: the customer already has a code or the hash is taken. */
  insertCode(market: MarketContext, record: ReferralCodeRecord): Promise<'inserted' | 'duplicate'>;

  /** The referral that a delivered seller order qualified, if any. */
  findQualifiedBySellerOrder(
    market: MarketContext,
    sellerOrderId: Id<'SellerOrder'>,
  ): Promise<ReferralRecord | null>;
  /** The referral of a new customer (a customer is referred once in a Market). */
  findByReferee(
    market: MarketContext,
    refereeAccountId: Id<'Account'>,
  ): Promise<ReferralRecord | null>;
  /** The referrals after a referred account id, by that id. */
  listAfter(
    market: MarketContext,
    after: Id<'Account'> | null,
    limit: number,
  ): Promise<readonly ReferralRecord[]>;
  /** `duplicate`: the customer was referred already. */
  insert(market: MarketContext, record: ReferralRecord): Promise<'inserted' | 'duplicate'>;
  /**
   * Moves a referral on from `from`: to a person, or to its decision; false when it is not in that
   * status any more. One refused out of WAITING keeps its order.
   */
  decide(
    market: MarketContext,
    id: Id<'Referral'>,
    decision: ReferralDecision,
    at: Temporal.Instant,
    from: 'PENDING' | 'WAITING',
  ): Promise<boolean>;
  /** A PENDING referral waits for the return period of its order; false when it is not PENDING. */
  startWaiting(
    market: MarketContext,
    id: Id<'Referral'>,
    order: { readonly orderId: Id<'Order'>; readonly sellerOrderId: Id<'SellerOrder'> },
    dueAt: Temporal.Instant,
  ): Promise<boolean>;
  /** The WAITING referrals to look at now, who is due longest first. */
  listDue(
    market: MarketContext,
    now: Temporal.Instant,
    limit: number,
  ): Promise<readonly ReferralRecord[]>;
  /** A WAITING referral is looked at again later. */
  postpone(market: MarketContext, id: Id<'Referral'>, until: Temporal.Instant): Promise<boolean>;
  /** The order of a WAITING referral was returned: it is PENDING again, for the friend's next order. */
  reopen(market: MarketContext, id: Id<'Referral'>): Promise<boolean>;
  find(market: MarketContext, id: Id<'Referral'>): Promise<ReferralRecord | null>;
  /**
   * An admin wants a HELD referral released, having seen its last look (`seenCheckAt`; null: there was
   * none). False when it is not HELD, or when another look ended since.
   */
  requestRelease(
    market: MarketContext,
    id: Id<'Referral'>,
    by: Id<'Account'>,
    seenCheckAt: Temporal.Instant | null,
    at: Temporal.Instant,
  ): Promise<boolean>;
  /**
   * Keeps what a look at a HELD referral found and ends the wish to release it that the look saw
   * (`requestedAt`; null: none). False when it is not HELD any more, or when an admin asked for the
   * release meanwhile: that wish must not be lost.
   */
  recordCheck(
    market: MarketContext,
    id: Id<'Referral'>,
    findings: readonly ReferralFinding[],
    requestedAt: Temporal.Instant | null,
    at: Temporal.Instant,
  ): Promise<boolean>;
  /** A person's decision on a HELD referral; false when it is not HELD any more. */
  decideHeld(
    market: MarketContext,
    id: Id<'Referral'>,
    decision:
      | { readonly status: 'QUALIFIED'; readonly costMinor: bigint | null }
      | { readonly status: 'REJECTED'; readonly reason: ReferralRejectReason },
    by: Id<'Account'>,
    at: Temporal.Instant,
  ): Promise<boolean>;
  /**
   * A refused referral waits for a person again, once: with its order, without a decision or a wish to
   * release it, and with `lastCheck` as its last look. False when it is not refused any more, was
   * opened again before, or has no order.
   */
  reopenRefused(
    market: MarketContext,
    refused: ReferralRecord,
    reopening: ReferralReopening,
    lastCheck: ReferralRecord['lastCheck'],
  ): Promise<boolean>;
  /** What the referrals rewarded under a promotion since `from` can cost in all. */
  costSince(
    market: MarketContext,
    promotionId: Id<'Promotion'>,
    from: Temporal.Instant,
  ): Promise<bigint>;
  /**
   * How many referrals of a referrer under a promotion are in this status. `notExpiredAt`: only
   * those whose window is still open at that instant (a PENDING referral past its window is
   * waiting to be marked EXPIRED, not pending in any useful sense).
   */
  countByReferrer(
    market: MarketContext,
    referrerAccountId: Id<'Account'>,
    promotionId: Id<'Promotion'>,
    status: ReferralStatus,
    notExpiredAt?: Temporal.Instant,
  ): Promise<number>;
  /** How many referrals of a promotion are in this status. */
  countByPromotion(
    market: MarketContext,
    promotionId: Id<'Promotion'>,
    status: ReferralStatus,
  ): Promise<number>;
  /** A referrer's referrals under any promotion that came to an order, newest first. */
  listOrderedByReferrer(
    market: MarketContext,
    referrerAccountId: Id<'Account'>,
    limit: number,
  ): Promise<readonly ReferralRecord[]>;
  /** A referrer's referrals, newest first. */
  listByReferrer(
    market: MarketContext,
    referrerAccountId: Id<'Account'>,
    limit: number,
  ): Promise<readonly ReferralRecord[]>;
}

export const REFERRAL_REPOSITORY = Symbol('PROMOTIONS_REFERRAL_REPOSITORY');
