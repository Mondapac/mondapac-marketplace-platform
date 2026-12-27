import { Temporal } from '@mondapac/shared-kernel';
import type { Id } from '@mondapac/shared-kernel';
import type { ActivityAward, AwardState } from './activities';
import { keptPoints, type GivenAt, type OrderPoints, type OrderPointsState } from './order-points';
import type { ShopPoints } from './shop-points';

// The ledger of points (R19). Every change of an account is one entry; the account always equals its
// last entry. The database holds the same rules with checks and triggers.

export type EntryKind = 'PENDING' | 'FINAL' | 'REVERSAL' | 'SPEND' | 'EXPIRY' | 'CORRECTION';

/** A buyer's points: `pending` can still be sent back with a refund, `available` is usable. */
export interface PointsAccount {
  readonly accountId: Id<'Account'>;
  readonly pending: bigint;
  readonly available: bigint;
  /** The number of the last entry; 0 without one. */
  readonly lastSeq: bigint;
  /** The buyer was erased: nothing is written any more. */
  readonly closedAt: Temporal.Instant | null;
  /** The last purchase, or when points were last given by hand: unused points end months after it. */
  readonly activeAt: Temporal.Instant;
  /** When the usable points end, once that is near; see `points-life.ts`. */
  readonly endsAt: Temporal.Instant | null;
  /** Points that ended unused and whose purchase was not refunded since; null: none ever ended. */
  readonly ended: { readonly points: bigint; readonly at: Temporal.Instant } | null;
}

/** The two sides of an invite: who invited, and the friend. Their place is the `sourceStep`. */
export const INVITE_SIDES = ['referrer', 'friend'] as const;
export type InviteSide = (typeof INVITE_SIDES)[number];

/** Where the points of an invite come from: a rewarded referral of promotions. */
export interface InviteSource {
  readonly referralId: Id<'Referral'>;
  readonly side: InviteSide;
}

/** Where an entry of a purchase comes from. */
export interface PurchaseSource extends GivenAt {
  readonly orderId: Id<'Order'>;
  readonly sellerOrderId: Id<'SellerOrder'>;
}

export interface PointEntry {
  readonly accountId: Id<'Account'>;
  readonly seq: bigint;
  readonly kind: EntryKind;
  readonly pendingDelta: bigint;
  readonly availableDelta: bigint;
  readonly pendingAfter: bigint;
  readonly availableAfter: bigint;
  /** Tells entries of one kind and source apart, so the same fact is never written twice. */
  readonly sourceStep: bigint;
  /** Null, with no redemption, award, correction, invite or shop either: the account itself. */
  readonly purchase: PurchaseSource | null;
  /** Of a SPEND only: what the points were turned into. */
  readonly redemptionId: Id<'LoyaltyRedemption'> | null;
  /** Of a PENDING, FINAL or REVERSAL that no purchase gave: the activity or mission. */
  readonly awardId: Id<'LoyaltyActivityAward'> | null;
  /** Of a CORRECTION: what an admin did by hand. */
  readonly correctionId: Id<'LoyaltyPointCorrection'> | null;
  /** Of a PENDING and its FINAL: one side of a rewarded invite. */
  readonly invite: InviteSource | null;
  /** Of a PENDING, FINAL or REVERSAL a shop pays for: the part of the order they came with. */
  readonly shopPart: Id<'SellerOrder'> | null;
}

interface Change {
  readonly kind: EntryKind;
  readonly pending?: bigint;
  readonly available?: bigint;
  /** Of a purchase or a redemption; an entry of the account itself takes its own `seq`. */
  readonly step?: bigint;
  readonly purchase?: PurchaseSource;
  readonly redemptionId?: Id<'LoyaltyRedemption'>;
  readonly awardId?: Id<'LoyaltyActivityAward'>;
  readonly correctionId?: Id<'LoyaltyPointCorrection'>;
  readonly invite?: InviteSource;
  readonly shopPart?: Id<'SellerOrder'>;
}

export interface Movement {
  readonly account: PointsAccount;
  readonly entries: readonly PointEntry[];
}

/** The next entry of an account. Throws when it would break the ledger: a fault, never an outcome. */
function append({ account, entries }: Movement, change: Change): Movement {
  if (account.closedAt !== null) throw new Error('loyalty: the points account is closed');
  const { kind, pending = 0n, available = 0n, step, purchase } = change;
  const seq = account.lastSeq + 1n;
  const after = {
    pending: account.pending + pending,
    available: account.available + available,
  };
  if (after.pending < 0n) throw new Error('loyalty: more pending points taken than there are');
  if (after.available < 0n && available < 0n && kind !== 'REVERSAL') {
    throw new Error('loyalty: only a reversal takes points below zero');
  }
  return {
    account: { ...account, ...after, lastSeq: seq },
    entries: [
      ...entries,
      {
        accountId: account.accountId,
        seq,
        kind,
        pendingDelta: pending,
        availableDelta: available,
        pendingAfter: after.pending,
        availableAfter: after.available,
        sourceStep: step ?? seq,
        purchase: purchase ?? null,
        redemptionId: change.redemptionId ?? null,
        awardId: change.awardId ?? null,
        correctionId: change.correctionId ?? null,
        invite: change.invite ?? null,
        shopPart: change.shopPart ?? null,
      },
    ],
  };
}

/**
 * Takes back usable points that were given at `givenAt`. What of them ended unused is not there any
 * more: as much of the end is undone first, or a refund would take the same points a second time.
 * Which points were used and which ended is not known, so the ended ones count first, for the buyer.
 */
function takeBack(before: Movement, change: Change, givenAt: Temporal.Instant | null): Movement {
  const movement = append(before, change);
  const { ended } = movement.account;
  const taken = -(change.available ?? 0n);
  if (ended === null || givenAt === null || Temporal.Instant.compare(givenAt, ended.at) > 0) {
    return movement;
  }
  const undone = taken < ended.points ? taken : ended.points;
  if (undone <= 0n) return movement;
  const { account, entries } = append(movement, { kind: 'EXPIRY', available: undone });
  return { account: { ...account, ended: { ...ended, points: ended.points - undone } }, entries };
}

const sourceOf = (part: OrderPoints): PurchaseSource => ({
  orderId: part.orderId,
  sellerOrderId: part.sellerOrderId,
  programVersion: part.programVersion,
  plan: part.plan,
  rate: part.rate,
});

/** The points of an order's parts go in as pending. */
export function giveOrderPoints(account: PointsAccount, parts: readonly OrderPoints[]): Movement {
  return parts.reduce<Movement>(
    (movement, part) =>
      append(movement, {
        kind: 'PENDING',
        pending: part.given,
        step: 0n,
        purchase: sourceOf(part),
      }),
    { account, entries: [] },
  );
}

/** What is known of a part now. */
export interface PartFacts {
  /** The goods given back by refunds that succeeded, in all. */
  readonly refundedGoods: bigint;
  /** The payment was lost in a dispute: the points go as with a full refund. */
  readonly disputeLost: boolean;
  /** `true`: delivered, its refund window is over and nothing is open. Else: when to look again. */
  readonly final: true | { readonly checkAt: Temporal.Instant };
}

export interface Settlement extends Movement {
  readonly part: OrderPoints;
}

/** How many of a part's points its refunds and its dispute take back, all in all. */
export function reversedBy(
  { given, goods }: Pick<OrderPoints, 'given' | 'goods'>,
  { disputeLost, refundedGoods }: Pick<PartFacts, 'disputeLost' | 'refundedGoods'>,
): bigint {
  return disputeLost ? given : given - keptPoints(given, goods, refundedGoods);
}

interface Held {
  readonly given: bigint;
  readonly reversed: bigint;
  readonly state: OrderPointsState;
  readonly settledAt: Temporal.Instant | null;
}

/**
 * Takes back what is `due` in all and makes the rest final when nothing can come back any more.
 * Repeating it with the same or older facts changes nothing, and what was taken back never returns by
 * itself.
 */
function bringInLine<T extends Held>(
  before: Movement,
  held: T,
  due: bigint,
  final: boolean,
  source: Pick<Change, 'purchase' | 'shopPart'>,
  now: Temporal.Instant,
): Movement & { readonly held: T } {
  if (held.state === 'ENDED' || before.account.closedAt !== null) return { ...before, held };
  const waiting = held.state === 'WAITING';
  const reversed = due > held.reversed ? due : held.reversed;
  const taken = reversed - held.reversed;
  const left = held.given - reversed;

  let movement = before;
  if (taken > 0n) {
    const reversal: Change = {
      kind: 'REVERSAL',
      ...(waiting ? { pending: -taken } : { available: -taken }),
      step: reversed,
      ...source,
    };
    movement = waiting ? append(movement, reversal) : takeBack(movement, reversal, held.settledAt);
  }
  if (!waiting) return { ...movement, held: { ...held, reversed } };
  if (left === 0n) {
    return { ...movement, held: { ...held, reversed, state: 'ENDED', settledAt: now } };
  }
  if (!final) return { ...movement, held: { ...held, reversed } };
  return {
    ...append(movement, { kind: 'FINAL', pending: -left, available: left, step: 0n, ...source }),
    held: { ...held, reversed, state: 'FINAL', settledAt: now },
  };
}

/**
 * Brings a part's points in line with what is known: takes back the refunded share, and makes the
 * rest final when nothing can come back any more.
 */
export function settleOrderPoints(
  account: PointsAccount,
  part: OrderPoints,
  facts: PartFacts,
  now: Temporal.Instant,
): Settlement {
  if (part.state === 'ENDED' || account.closedAt !== null) return { account, part, entries: [] };
  const { held, ...movement } = bringInLine(
    { account, entries: [] },
    part,
    reversedBy(part, facts),
    facts.final === true,
    { purchase: sourceOf(part) },
    now,
  );
  const checkAt =
    held.state !== 'WAITING' ? null : facts.final === true ? part.checkAt : facts.final.checkAt;
  return { ...movement, part: { ...held, checkAt } };
}

/** The extra points of shops go in as pending, after what `before` wrote. */
export const giveShopPoints = (before: Movement, all: readonly ShopPoints[]): Movement =>
  all.reduce(
    (movement, { sellerOrderId, given }) =>
      append(movement, { kind: 'PENDING', pending: given, step: 0n, shopPart: sellerOrderId }),
    before,
  );

/** How many of a shop's extra points have to be gone, all in all; with its part they all go. */
export const shopPointsDue = (
  shop: Pick<ShopPoints, 'given' | 'goods'>,
  partState: OrderPointsState,
  facts: Pick<PartFacts, 'disputeLost' | 'refundedGoods'>,
): bigint => (partState === 'ENDED' ? shop.given : reversedBy(shop, facts));

/** Brings a shop's extra points in line with their part and with the refunds of their own goods. */
export function settleShopPoints(
  before: Movement,
  shop: ShopPoints,
  partState: OrderPointsState,
  facts: Pick<PartFacts, 'disputeLost' | 'refundedGoods'>,
  now: Temporal.Instant,
): Movement & { readonly shop: ShopPoints } {
  const due = shopPointsDue(shop, partState, facts);
  if (partState === 'WAITING' && due <= shop.reversed) return { ...before, shop };
  const { held, ...movement } = bringInLine(
    before,
    shop,
    due,
    partState === 'FINAL',
    { shopPart: shop.sellerOrderId },
    now,
  );
  return { ...movement, shop: held };
}

/** The points of activities and missions go in as pending, after what `before` wrote. */
export const giveActivityPoints = (before: Movement, awards: readonly ActivityAward[]): Movement =>
  awards.reduce(
    (movement, { id, points }) =>
      append(movement, { kind: 'PENDING', pending: BigInt(points), step: 0n, awardId: id }),
    before,
  );

/** Brings the points of an activity to where it stands; nothing when it is there already. */
export function moveActivityPoints(
  before: Movement,
  award: ActivityAward,
  standing: AwardState,
  now: Temporal.Instant,
): Movement & { readonly award: ActivityAward } {
  if (award.state === 'ENDED' || award.state === standing || standing === 'WAITING') {
    return { ...before, award };
  }
  const points = BigInt(award.points);
  const change: Change =
    standing === 'FINAL'
      ? { kind: 'FINAL', pending: -points, available: points, step: 0n }
      : {
          kind: 'REVERSAL',
          ...(award.state === 'WAITING' ? { pending: -points } : { available: -points }),
          step: points,
        };
  return {
    ...(award.state === 'FINAL'
      ? takeBack(before, { ...change, awardId: award.id }, award.settledAt)
      : append(before, { ...change, awardId: award.id })),
    award: { ...award, state: standing, settledAt: now },
  };
}

/** What a redemption takes and gives back. */
type Spent = { readonly id: Id<'LoyaltyRedemption'>; readonly points: number };

/** A reward's points are taken; the caller has checked that they are there. */
export const takePoints = (account: PointsAccount, { id, points }: Spent): Movement =>
  append(
    { account, entries: [] },
    { kind: 'SPEND', available: -BigInt(points), step: 0n, redemptionId: id },
  );

/** No reward could be made: its points go back. An end that was near is written anew, 30 days ahead. */
export const givePointsBack = (account: PointsAccount, { id, points }: Spent): Movement =>
  append(
    { account: { ...account, endsAt: null }, entries: [] },
    { kind: 'SPEND', available: BigInt(points), step: 1n, redemptionId: id },
  );

/** An admin gives or takes points by hand; the caller has checked that enough are there. */
export const correctPoints = (
  account: PointsAccount,
  { id, points }: { readonly id: Id<'LoyaltyPointCorrection'>; readonly points: number },
): Movement =>
  append(
    { account, entries: [] },
    { kind: 'CORRECTION', available: BigInt(points), step: 0n, correctionId: id },
  );

/**
 * The points of one side of a rewarded invite, usable at once: the order they rest on can no longer be
 * returned, so nothing takes them back.
 */
export function giveInvitePoints(
  account: PointsAccount,
  { referralId, side, points }: InviteSource & { readonly points: number },
): Movement {
  const given = BigInt(points);
  const source = { step: BigInt(INVITE_SIDES.indexOf(side)), invite: { referralId, side } };
  return append(append({ account, entries: [] }, { kind: 'PENDING', pending: given, ...source }), {
    kind: 'FINAL',
    pending: -given,
    available: given,
    ...source,
  });
}

/** Nothing was bought for too long: the usable points end, and the account goes on. */
export function endPoints(account: PointsAccount, now: Temporal.Instant): Movement {
  if (account.closedAt !== null || account.available <= 0n) return { account, entries: [] };
  const ended = append({ account, entries: [] }, { kind: 'EXPIRY', available: -account.available });
  const points = (account.ended?.points ?? 0n) + account.available;
  return { ...ended, account: { ...ended.account, endsAt: null, ended: { points, at: now } } };
}

/** The buyer was erased (R22): what is left ends and the account closes; a shortage stays. */
export function closeAccount(account: PointsAccount, now: Temporal.Instant): Movement {
  if (account.closedAt !== null) return { account, entries: [] };
  const available = account.available > 0n ? account.available : 0n;
  const ended =
    account.pending + available === 0n
      ? { account, entries: [] }
      : append(
          { account, entries: [] },
          { kind: 'EXPIRY', pending: -account.pending, available: -available },
        );
  return { account: { ...ended.account, closedAt: now, endsAt: null }, entries: ended.entries };
}
