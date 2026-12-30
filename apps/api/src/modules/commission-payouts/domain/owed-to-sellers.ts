import type { Temporal } from '@mondapac/shared-kernel';
import { BLOCKED_REASONS } from './held-money';

// The money sellers are owed, on the accounting Overview (accounting PR 2.1). Each seller's money
// falls in five parts that never count one amount twice. What a seller owes the platform is taken
// out of their own money only, in the order the payout run would take it: from what goes out first.

/** One seller's money that is not paid out, as the books add it up; minor units of one currency. */
export interface SellerBooks {
  /** Why the last payout run did not pay the seller, or null. */
  readonly blockReason: string | null;
  /** When the run looks at the seller next; now when that has passed or is not known. */
  readonly nextSlotAt: Temporal.Instant;
  /** An active hold over the whole seller. */
  readonly sellerHeld: boolean;
  /** Open seller orders with a hold of their own, at their full worth. */
  readonly heldOrders: bigint;
  /** Every other open seller order: due now, due by the next slot, and later or not delivered. */
  readonly dueNow: bigint;
  readonly dueBySlot: bigint;
  readonly later: bigint;
  /**
   * What the seller owes less what payouts kept back, before `underpaid`. Below zero: they kept back
   * too much.
   */
  readonly balance: bigint;
  /** What paid seller orders are worth more now than was paid for them. */
  readonly underpaid: bigint;
  /** The part of `underpaid` on seller orders with a hold of their own. */
  readonly underpaidHeld: bigint;
  /** What payouts that are not sent yet will keep back; what they give back counts below zero. */
  readonly liveNetted: bigint;
  /** What payouts gave back so far or, not sent yet, will give back: never below zero. */
  readonly givenBack: bigint;
  /** The transfers of the payouts not sent yet, and of those that wait for no approval. */
  readonly unsent: bigint;
  readonly toSend: bigint;
}

export interface OwedToSellers {
  /** Goes out in each seller's next payout. */
  readonly ready: bigint;
  /** Not due by the seller's next payout, or not delivered. */
  readonly waiting: bigint;
  /** In payouts that are made but not sent. */
  readonly inPayouts: bigint;
  /** Stopped by a hold: the Held money list's `held` view. */
  readonly held: bigint;
  /** Due, but the last run could not pay it: the Held money list's `blocked` view. */
  readonly blocked: bigint;
  /** What sellers owe the platform beyond their own money here. Never taken off the others. */
  readonly sellersOwe: bigint;
  /**
   * Owed to sellers, but in no part above: a paid order is worth more now and has a hold. It goes out
   * in the first payout after the release.
   */
  readonly notScheduled: bigint;
}

export const NOTHING_OWED: OwedToSellers = {
  ready: 0n,
  waiting: 0n,
  inPayouts: 0n,
  held: 0n,
  blocked: 0n,
  sellersOwe: 0n,
  notScheduled: 0n,
};

const atLeastZero = (amount: bigint): bigint => (amount > 0n ? amount : 0n);

export const isBlocked = (reason: string | null): boolean =>
  (BLOCKED_REASONS as readonly (string | null)[]).includes(reason);

/**
 * Who owes whom beside the seller orders still to be paid, as one signed figure: above zero the seller
 * owes, below zero the platform does. `owes` is what the seller owes less what payouts kept back (plus
 * what they gave back, `givenBack`); `gains` is what paid seller orders are worth more now.
 *
 * `heldGains`, the part of them under a hold, waits for the release: it is not paid and pays no debt.
 * But a part of it may have been given back before the hold came, and that is no debt of the seller.
 * Which order a payout gave money back for is not stored, so the seller is charged no more than what
 * they owe apart from what was given back, or than the whole account with the held orders shows. Where
 * both readings are possible the seller has the benefit: a debt up to the held amount may then wait for
 * the release.
 */
export function signedBalance(account: {
  readonly owes: bigint;
  readonly gains: bigint;
  readonly heldGains: bigint;
  readonly givenBack: bigint;
}): bigint {
  const whole = account.owes - account.gains;
  const withoutHeld = whole + account.heldGains;
  if (withoutHeld <= 0n) return withoutHeld;
  const ownDebt = account.owes - account.givenBack;
  const charged = withoutHeld < ownDebt ? withoutHeld : ownDebt;
  return atLeastZero(charged > whole ? charged : whole);
}

/**
 * The balance the payouts not sent yet leave: what they keep back is not taken off the seller's
 * other money too, and what they give back is not owed twice. Without what waits for a hold: that
 * money is not the seller's to use yet, so it pays none of their debts either.
 */
const balanceOf = (seller: SellerBooks): bigint =>
  signedBalance({
    owes: seller.balance - seller.liveNetted,
    gains: seller.underpaid,
    heldGains: seller.underpaidHeld,
    givenBack: seller.givenBack,
  });

function owedToSeller(seller: SellerBooks): OwedToSellers {
  const balance = balanceOf(seller);
  const credit = atLeastZero(-balance);
  let owes = atLeastZero(balance);
  const less = (amount: bigint): bigint => {
    const left = atLeastZero(amount - owes);
    owes = atLeastZero(owes - amount);
    return left;
  };
  const { dueNow, dueBySlot, later } = seller;
  const parts = { ready: 0n, waiting: 0n, held: seller.heldOrders, blocked: 0n };
  if (seller.sellerHeld) {
    parts.held += less(dueNow + dueBySlot + later) + credit;
  } else if (isBlocked(seller.blockReason)) {
    parts.blocked = less(dueNow) + credit;
    parts.waiting = less(dueBySlot + later);
  } else {
    parts.ready = less(dueNow + dueBySlot) + credit;
    parts.waiting = less(later);
  }
  return {
    ...parts,
    inPayouts: seller.unsent,
    sellersOwe: owes,
    notScheduled: seller.underpaidHeld,
  };
}

/** The money of all sellers, in its parts. */
export function owedToSellers(sellers: readonly SellerBooks[]): OwedToSellers {
  const total: { -readonly [K in keyof OwedToSellers]: bigint } = { ...NOTHING_OWED };
  for (const seller of sellers) {
    const own = owedToSeller(seller);
    for (const part of Object.keys(own) as (keyof OwedToSellers)[]) total[part] += own[part];
  }
  return total;
}

/** The five parts that make up the total. */
export const totalOwed = (owed: OwedToSellers): bigint =>
  owed.ready + owed.waiting + owed.inPayouts + owed.held + owed.blocked;

/**
 * An estimate of what the run before `before` needs: the due money of every seller it looks at, and
 * the payouts not sent that wait for no approval. A seller below the minimum is counted, as the
 * money due by then may lift them over it; any other seller the last run could not pay is not.
 */
export function neededBefore(sellers: readonly SellerBooks[], before: Temporal.Instant): bigint {
  let needed = 0n;
  for (const seller of sellers) {
    needed += seller.toSend;
    if (
      seller.sellerHeld ||
      (isBlocked(seller.blockReason) && seller.blockReason !== 'below-minimum') ||
      seller.nextSlotAt.epochNanoseconds >= before.epochNanoseconds
    ) {
      continue;
    }
    needed += atLeastZero(seller.dueNow + seller.dueBySlot - balanceOf(seller));
  }
  return needed;
}
