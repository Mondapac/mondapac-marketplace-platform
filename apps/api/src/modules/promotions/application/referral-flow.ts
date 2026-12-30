import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import { openCodeTry, type CodeTry } from '../contracts/code-tries';
import type { ReferredCustomer } from '../contracts/promotions-referral.facade';
import type { ReferralRecord } from '../domain/credit';
import { type ReferralRules, taxAllows } from '../domain/promotion';
import {
  cappedReward,
  moneyValue,
  type ReferralCouponReward,
  type ReferralReward,
} from '../domain/referral-terms';
import type { PromotionsFailure } from './failures';
import { activeSettings } from './market-switch';
import { priceOf, type InvitePointsNow } from './ports/invite-points';
import type { PromotionsSettings } from './ports/promotions-policy';
import type { PromotionsDependencies } from './promotions-dependencies';
import { givesPoints, minFirstOrderOf, payFor, readProgram } from './referral-reward';

// The customer's side of refer a friend (promotions phase 3): a customer reads their own referral
// code, and a new customer applies someone else's; what a program gives is told before that. The
// code is derived from the pepper and the account (never stored; only its hash is) and shown again
// whenever the customer asks. The account is always the session's, never an input.

interface Customer {
  readonly accountId: Id<'Account'>;
}

function customerOf(context: CallContext): Customer | null {
  const actor = context.actor;
  if (actor.kind !== 'authenticated' || actor.population !== 'customer') return null;
  return { accountId: actor.accountId };
}

const subjectOf = (context: CallContext, accountId: Id<'Account'>): string =>
  `${context.market.marketId}|${accountId}`;

/** The program a new referral is made under. */
interface Offer {
  readonly promotionId: Id<'Promotion'>;
  /** Null for a program without published versions. */
  readonly termsId: Id<'ReferralTerms'> | null;
  readonly currency: string;
  readonly referrer: ReferralReward;
  readonly referee: ReferralReward;
  readonly minFirstOrderMinor: bigint;
  readonly maxRewarded: number;
  readonly qualifyWithinDays: number;
  /**
   * Nothing is really given: the program is being tried, or the Market has no tax ruling for the
   * platform's money (any more). Never offered to anybody.
   */
  readonly testMode: boolean;
  /** Not a test, but the Market has no tax ruling for the platform's money (any more). */
  readonly unpayable: boolean;
  /** It gives points and loyalty did not answer: nothing can be said of it now. */
  readonly unread: boolean;
}

/**
 * The program new invites are taken for: the newest published version while it is on. A Market that
 * never published one falls back to its first live REFERRAL promotion by id. Points nobody can use now
 * are promised to nobody: a real program that gives them is like none until they can. Inside a unit.
 */
async function offerOf(
  deps: PromotionsDependencies,
  context: CallContext,
  settings: PromotionsSettings,
  rules: ReferralRules,
  now: Temporal.Instant,
  points: InvitePointsNow,
): Promise<Offer | null> {
  const newest = await deps.referralTerms.latest(context.market);
  const unruled = !taxAllows(settings.rules, 'gifts-and-credit');
  if (newest !== null) {
    if (!newest.enabled || newest.currency !== settings.currency) return null;
    const givesAny = givesPoints(newest);
    if (givesAny && !newest.testMode && points.known && !points.open) return null;
    return {
      promotionId: newest.promotionId,
      termsId: newest.id,
      currency: newest.currency,
      referrer: cappedReward(newest.referrer, rules.maxRewardMinor, priceOf(points)),
      referee: cappedReward(newest.referee, rules.maxRewardMinor, priceOf(points)),
      minFirstOrderMinor: newest.minFirstOrderMinor,
      maxRewarded: Math.min(newest.maxRewardedPerReferrer, rules.maxRewardedPerReferrer),
      qualifyWithinDays: newest.qualifyWithinDays,
      testMode: newest.testMode || unruled,
      unpayable: !newest.testMode && unruled,
      unread: givesAny && !points.known,
    };
  }
  const credit = (creditMinor: bigint) =>
    cappedReward({ creditMinor, coupon: null, points: null }, rules.maxRewardMinor, null);
  const live = await deps.promotions.listLiveOfTypes(context.market, now, ['REFERRAL']);
  for (const promotion of live) {
    if (
      promotion.currency === settings.currency &&
      promotion.reward.kind === 'FIXED' &&
      promotion.refereeRewardMinor !== null
    ) {
      return {
        promotionId: promotion.id,
        termsId: null,
        currency: promotion.currency,
        referrer: credit(promotion.reward.amount),
        referee: credit(promotion.refereeRewardMinor),
        minFirstOrderMinor: promotion.minSpendMinor ?? 0n,
        maxRewarded: Math.min(
          promotion.maxUsesPerCustomer ?? rules.maxRewardedPerReferrer,
          rules.maxRewardedPerReferrer,
        ),
        qualifyWithinDays: rules.qualifyWithinDays,
        testMode: promotion.testMode || unruled,
        unpayable: !promotion.testMode && unruled,
        unread: false,
      };
    }
  }
  return null;
}

/** Whether new invites are taken now with real rewards. Inside a unit. */
export async function invitesOpen(
  deps: PromotionsDependencies,
  context: CallContext,
  settings: PromotionsSettings,
  points: InvitePointsNow,
): Promise<boolean> {
  const rules = settings.rules.referral ?? null;
  if (rules === null) return false;
  const offer = await offerOf(deps, context, settings, rules, deps.clock.now(), points);
  return offer !== null && !offer.testMode && !offer.unread;
}

/** Told only beside points: before the program opens its name is nobody's business. */
const nameOf = (points: InvitePointsNow, hasPoints: boolean): string | null =>
  points.known && hasPoints ? points.name : null;

/** A reward as a buyer is told of it: with what a coupon asks of an order. */
export interface OfferedReward {
  readonly creditMinor: bigint | null;
  readonly coupon:
    | (Pick<ReferralCouponReward, 'amountMinor' | 'days'> & {
        /** The least an order needs for the coupon; null: any order. */
        readonly minSpendMinor: bigint | null;
      })
    | null;
  /** How many points; null: none. */
  readonly points: number | null;
}

/** Inside a unit. */
async function offeredReward(
  deps: PromotionsDependencies,
  context: CallContext,
  { creditMinor, coupon, points: reward }: ReferralReward,
): Promise<OfferedReward> {
  const points = reward?.count ?? null;
  if (coupon === null) return { creditMinor, coupon: null, points };
  const { amountMinor, days, promotionId } = coupon;
  const promotion = await deps.promotions.find(context.market, promotionId);
  return {
    creditMinor,
    coupon: { amountMinor, days, minSpendMinor: promotion?.minSpendMinor ?? null },
    points,
  };
}

export interface MyReferralView {
  /** Null until the customer has an order of their own: only then may they invite. */
  readonly code: string | null;
  /** The money each side gets, minor units of `currency`: the store credit and the coupon together. */
  readonly referrerRewardMinor: bigint;
  readonly refereeRewardMinor: bigint;
  readonly referrer: OfferedReward;
  readonly referee: OfferedReward;
  readonly currency: string;
  /** The least the friend's first order must keep, in goods; 0: any order. */
  readonly minFirstOrderMinor: bigint;
  /** The days after joining in which that order must be delivered. */
  readonly qualifyWithinDays: number;
  /** Nothing is really given: the program is being tried. */
  readonly testMode: boolean;
  /** The most rewarded referrals the program allows one referrer. */
  readonly maxRewarded: number;
  readonly pending: number;
  readonly qualified: number;
  /** What the customer really got for friends: store credit given and coupons, together. */
  readonly earnedMinor: bigint;
  /** The points the customer earned with friends. */
  readonly earnedPoints: number;
  /** What buyers call the points; null when it is not known. */
  readonly pointsName: string | null;
}

/**
 * The customer's own referral code with the program's terms and their counts. The code is made on the
 * first ask after the customer's own first paid order (john, 25 Dec 2026): somebody who never ordered
 * has nothing a friend's order could be compared with, and a code that is not on file is nobody's.
 */
export async function viewMyReferral(
  deps: PromotionsDependencies,
  context: CallContext,
): Promise<Result<MyReferralView, PromotionsFailure>> {
  const customer = customerOf(context);
  if (customer === null) return err({ code: 'access.denied' });
  const switched = await activeSettings(deps, context);
  if (!switched.ok) return switched;
  const rules = switched.value.rules.referral ?? null;
  if (rules === null) return err({ code: 'promotions.not-found' });
  const now = deps.clock.now();
  const history = await deps.orderHistory.lastOrderAt(context, customer.accountId);
  const points = await deps.invitePoints.now(context);

  /** Inside the unit. Null when the code on file is another one. */
  const codeOnFile = async (): Promise<string | null> => {
    const code = deps.codeCrypto.referralCode(
      subjectOf(context, customer.accountId),
      rules.alphabet,
      rules.codeLength,
    );
    const hash = deps.codeCrypto.referralHash(code);
    const stored = await deps.referrals.findCode(context.market, customer.accountId);
    if (stored === null) {
      const inserted = await deps.referrals.insertCode(context.market, {
        accountId: customer.accountId,
        codeHash: hash,
        createdAt: now,
      });
      // The hash is taken by someone else: not expected for a 60-bit code; fail closed.
      if (inserted === 'duplicate') {
        const again = await deps.referrals.findCode(context.market, customer.accountId);
        if (again === null || again.codeHash !== hash) return null;
      }
    } else if (stored.codeHash !== hash) {
      // The pepper changed since the code was stored: the code on file cannot be shown.
      return null;
    }
    return code;
  };

  return deps.unitOfWork.run<MyReferralView, PromotionsFailure>(context.market, async () => {
    const program = await offerOf(deps, context, switched.value, rules, now, points);
    // Before the code: a Market without a program needs no key for codes.
    if (program === null) return err({ code: 'promotions.not-found' });
    if (program.unread || !deps.codeCrypto.available || !history.known)
      return err({ code: 'promotions.unavailable' });
    const hasOrdered = history.value !== null;
    const code = hasOrdered ? await codeOnFile() : null;
    if (hasOrdered && code === null) return err({ code: 'promotions.unavailable' });
    // A PENDING referral past its window is waiting to be marked EXPIRED: it is not pending.
    const mine = (status: ReferralRecord['status'], notExpiredAt?: Temporal.Instant) =>
      deps.referrals.countByReferrer(
        context.market,
        customer.accountId,
        program.promotionId,
        status,
        notExpiredAt,
      );
    const earnedPoints = await deps.referralPoints.earnedByReferrer(
      context.market,
      customer.accountId,
    );
    return ok({
      code,
      referrerRewardMinor: moneyValue(program.referrer),
      refereeRewardMinor: moneyValue(program.referee),
      referrer: await offeredReward(deps, context, program.referrer),
      referee: await offeredReward(deps, context, program.referee),
      currency: program.currency,
      minFirstOrderMinor: program.minFirstOrderMinor,
      qualifyWithinDays: program.qualifyWithinDays,
      testMode: program.testMode,
      maxRewarded: program.maxRewarded,
      // The buyer is told neither of the return period of the friend's order nor of a check: both
      // still show as pending.
      pending: (await mine('PENDING', now)) + (await mine('WAITING')) + (await mine('HELD')),
      qualified: await mine('QUALIFIED'),
      earnedMinor:
        (await deps.credits.referrerCreditTotal(
          context.market,
          program.promotionId,
          customer.accountId,
        )) + (await deps.coupons.referrerCouponTotal(context.market, customer.accountId)),
      earnedPoints,
      pointsName: nameOf(
        points,
        program.referrer.points !== null || program.referee.points !== null || earnedPoints > 0,
      ),
    });
  });
}

/** What a friend's invite gives a new customer, for the page an invite link opens. */
export interface ReferralOfferView {
  readonly refereeRewardMinor: bigint;
  readonly referee: OfferedReward;
  readonly pointsName: string | null;
  readonly currency: string;
  readonly minFirstOrderMinor: bigint;
  readonly qualifyWithinDays: number;
}

/**
 * The live program as a visitor may be told of it. Says nothing of any code: whether one exists is
 * answered to nobody. A program that gives nothing yet (test mode) is `not-found`, like none.
 */
export async function viewReferralOffer(
  deps: PromotionsDependencies,
  context: CallContext,
): Promise<Result<ReferralOfferView, PromotionsFailure>> {
  const switched = await activeSettings(deps, context);
  if (!switched.ok) return switched;
  const rules = switched.value.rules.referral ?? null;
  if (rules === null) return err({ code: 'promotions.not-found' });
  const now = deps.clock.now();
  const points = await deps.invitePoints.now(context);
  return deps.unitOfWork.run<ReferralOfferView, PromotionsFailure>(
    context.market,
    async () => {
      const program = await offerOf(deps, context, switched.value, rules, now, points);
      if (program === null || program.testMode) return err({ code: 'promotions.not-found' });
      if (program.unread || !deps.codeCrypto.available)
        return err({ code: 'promotions.unavailable' });
      return ok({
        refereeRewardMinor: moneyValue(program.referee),
        referee: await offeredReward(deps, context, program.referee),
        pointsName: nameOf(points, program.referee.points !== null),
        currency: program.currency,
        minFirstOrderMinor: program.minFirstOrderMinor,
        qualifyWithinDays: program.qualifyWithinDays,
      });
    },
    { readOnly: true },
  );
}

/**
 * How a customer's own invite stands. `waiting` also while the order can still be returned and while
 * a person looks at it, and `ended` for
 * whatever reason: the customer is never told of the check or of what it found.
 */
export type ReceivedInviteState = 'waiting' | 'rewarded' | 'ended';

export interface ReceivedInviteView {
  /**
   * The customer may still try a friend's code: a program is on, they have not ordered and nobody
   * brought them yet. Applying it checks more and has the last word.
   */
  readonly canJoin: boolean;
  /** The invite the customer joined by, under its own terms; null for none, or one in test mode. */
  readonly invite: {
    readonly state: ReceivedInviteState;
    readonly refereeRewardMinor: bigint;
    readonly referee: OfferedReward;
    readonly pointsName: string | null;
    readonly currency: string;
    readonly minFirstOrderMinor: bigint;
    /**
     * The instant by which the order must be delivered; null once there is no order left to place.
     * A past one beside `waiting`, or one to come beside `ended`, would tell of a check.
     */
    readonly expiresAt: Temporal.Instant | null;
  } | null;
}

const stateOf = (referral: ReferralRecord, now: Temporal.Instant): ReceivedInviteState => {
  if (referral.status === 'QUALIFIED') return 'rewarded';
  if (referral.status === 'WAITING' || referral.status === 'HELD') return 'waiting';
  // A PENDING one past its window is only waiting to be marked EXPIRED.
  return referral.status === 'PENDING' &&
    referral.expiresAt.epochMilliseconds > now.epochMilliseconds
    ? 'waiting'
    : 'ended';
};

/** The invite the signed-in customer came by, also after the program was switched off. */
export async function viewReceivedInvite(
  deps: PromotionsDependencies,
  context: CallContext,
): Promise<Result<ReceivedInviteView, PromotionsFailure>> {
  const customer = customerOf(context);
  if (customer === null) return err({ code: 'access.denied' });
  const switched = await activeSettings(deps, context);
  if (!switched.ok) return switched;
  const settings = switched.value;
  const rules = settings.rules.referral ?? null;
  if (rules === null) return ok({ canJoin: false, invite: null });
  const now = deps.clock.now();
  const points = await deps.invitePoints.now(context);

  type Read = { readonly joined: boolean; readonly live: boolean } & Pick<
    ReceivedInviteView,
    'invite'
  >;
  const read = await deps.unitOfWork.run<Read, PromotionsFailure>(
    context.market,
    async () => {
      const referral = await deps.referrals.findByReferee(context.market, customer.accountId);
      if (referral === null) {
        const offer = await offerOf(deps, context, settings, rules, now, points);
        const live =
          offer !== null && !offer.testMode && !offer.unread && deps.codeCrypto.available;
        return ok({ joined: false, live, invite: null });
      }
      const program = await readProgram(deps, context, referral, false);
      const pay =
        program === null
          ? null
          : payFor(program, settings, { testOrder: false }, now, priceOf(points));
      if (program === null || pay?.mode !== 'REAL') {
        return ok({ joined: true, live: false, invite: null });
      }
      const state = stateOf(referral, now);
      const isOpen =
        state === 'waiting' && referral.expiresAt.epochMilliseconds > now.epochMilliseconds;
      const referee = await offeredReward(deps, context, pay.referee);
      // Once rewarded: what was given then, not what the terms would give at today's price.
      const given =
        state === 'rewarded'
          ? await deps.referralPoints.pointsOf(context.market, referral.id, 'referee')
          : null;
      return ok({
        joined: true,
        live: false,
        invite: {
          state,
          refereeRewardMinor: moneyValue(pay.referee),
          referee: given === null ? referee : { ...referee, points: given },
          pointsName: nameOf(points, (given ?? referee.points) !== null),
          currency: settings.currency,
          minFirstOrderMinor: minFirstOrderOf(program),
          expiresAt: isOpen ? referral.expiresAt : null,
        },
      });
    },
    { readOnly: true },
  );
  if (!read.ok) return read;
  const { joined, live, invite } = read.value;
  if (joined || !live) return ok({ canJoin: false, invite });
  // Asked of the owners outside the unit; what cannot be read offers nothing.
  const history = await deps.orderHistory.lastOrderAt(context, customer.accountId);
  if (!history.known || history.value !== null) return ok({ canJoin: false, invite });
  const source = await deps.accountSources.ownSource(context);
  const canJoin = source.ok && (source.value === null || source.value.kind === 'FRIEND');
  return ok({ canJoin, invite });
}

/** What a referral says about who brought the buyer. */
export const referredOf = (referral: ReferralRecord): ReferredCustomer => ({
  accountId: referral.refereeAccountId,
  referrerAccountId: referral.referrerAccountId,
  appliedAt: referral.createdAt,
});

export interface ApplyReferralInput {
  readonly code?: unknown;
  /** Where the request comes from, for the attempt limit; null when it is not known. */
  readonly clientOrigin?: string | null;
}

export interface AppliedReferral {
  readonly status: 'PENDING';
  /** The instant by which the new customer's qualifying order must be delivered. */
  readonly expiresAt: Temporal.Instant;
}

/**
 * A new customer applies a referrer's code. It is refused (one answer, `referral-not-eligible`)
 * for the customer's own code, for a customer who has ordered before or whose history cannot be
 * read, for the code of a customer who has all the rewarded friends the program allows (the friend
 * would order for a reward nobody gets), and for a customer referred already or brought by a
 * shop's invite (its one source, ADR-0065; claimed from marketing before the referral is written);
 * an unknown or malformed code, and a Market with no live program, are `not-found`, so a refusal
 * does not say which codes exist.
 *
 * Every call that looks a code up is one try, counted before the look and by its own key; only a code
 * nobody has stays counted. A counter that cannot be read refuses the call (fail closed).
 */
export async function applyReferralCode(
  deps: PromotionsDependencies,
  context: CallContext,
  input: ApplyReferralInput,
): Promise<Result<AppliedReferral, PromotionsFailure>> {
  const customer = customerOf(context);
  if (customer === null) return err({ code: 'access.denied' });
  const switched = await activeSettings(deps, context);
  if (!switched.ok) return switched;
  const rules = switched.value.rules.referral ?? null;
  if (rules === null) return err({ code: 'promotions.not-found' });
  if (!deps.codeCrypto.available) return err({ code: 'promotions.unavailable' });

  const typed = typeof input?.code === 'string' ? input.code.trim().toUpperCase() : '';
  if (typed.length === 0 || typed.length > 64) {
    return err({ code: 'validation.failed', fields: [{ path: 'code', code: 'value' }] });
  }
  // A text that cannot be one of the Market's codes finds nothing, without a lookup.
  if (typed.length !== rules.codeLength || [...typed].some((ch) => !rules.alphabet.includes(ch))) {
    return err({ code: 'promotions.not-found' });
  }
  let attempt: CodeTry;
  try {
    attempt = await openCodeTry(
      deps.codeTries,
      {
        marketId: context.market.marketId,
        accountId: customer.accountId,
        origin: input.clientOrigin ?? null,
      },
      'friend-code',
    );
  } catch {
    return err({ code: 'promotions.unavailable' });
  }
  if (attempt.kind === 'throttled') {
    return err({ code: 'request.throttled', retryAfterSeconds: attempt.retryAfterSeconds });
  }
  // A failure on the way leaves the try counted: the stricter side.
  const applied = await applyCode(deps, context, switched.value, rules, customer, typed);
  await attempt.settle(applied === 'unknown-code');
  return applied === 'unknown-code' ? err({ code: 'promotions.not-found' }) : applied;
}

/** {@link applyReferralCode} for a text that can be a code. */
async function applyCode(
  deps: PromotionsDependencies,
  context: CallContext,
  settings: PromotionsSettings,
  rules: ReferralRules,
  customer: Customer,
  typed: string,
): Promise<Result<AppliedReferral, PromotionsFailure> | 'unknown-code'> {
  const hash = deps.codeCrypto.referralHash(typed);

  // The new customer has never ordered: asked of the owner before any unit opens.
  const history = await deps.orderHistory.lastOrderAt(context, customer.accountId);
  if (!history.known || history.value !== null) {
    return err({ code: 'promotions.referral-not-eligible' });
  }
  // Nor somebody who had an account here before and deleted it (R22).
  if (!(await deps.customerAccounts.isNewPerson(context))) {
    return err({ code: 'promotions.referral-not-eligible' });
  }

  // Who brought the account, before any look at the code. A customer whom a friend brought already
  // may only repeat that friend's code (an earlier try may have stopped half way).
  const source = await deps.accountSources.ownSource(context);
  if (!source.ok) return err({ code: 'promotions.unavailable' });
  const held = source.value;
  if (held !== null && held.kind !== 'FRIEND') {
    return err({ code: 'promotions.referral-not-eligible' });
  }

  const now = deps.clock.now();
  const points = await deps.invitePoints.now(context);
  const check = async (): Promise<
    Result<
      { readonly program: Offer; readonly referrer: Id<'Account'>; readonly isFull: boolean },
      PromotionsFailure | 'unknown-code'
    >
  > => {
    // The eligibility checks come before any look at the code, so a customer who may not apply
    // cannot use this route to learn which codes exist.
    if ((await deps.referrals.findByReferee(context.market, customer.accountId)) !== null) {
      return err({ code: 'promotions.referral-not-eligible' });
    }
    const program = await offerOf(deps, context, settings, rules, now, points);
    if (program === null) return err({ code: 'promotions.not-found' });
    if (program.unread) return err({ code: 'promotions.unavailable' });
    // A real program that may pay nothing now (its Market's tax ruling was taken back) takes nobody:
    // the invite would pay once the ruling is back. One in test mode does, and stays a test.
    if (program.unpayable) return err({ code: 'promotions.not-found' });
    const owner = await deps.referrals.findCodeByHash(context.market, hash);
    if (held !== null && owner?.accountId !== held.accountId) {
      return err({ code: 'promotions.referral-not-eligible' });
    }
    if (owner === null) return err('unknown-code');
    if (owner.accountId === customer.accountId) {
      return err({ code: 'promotions.referral-not-eligible' });
    }
    const count = (status: ReferralRecord['status']) =>
      deps.referrals.countByReferrer(context.market, owner.accountId, program.promotionId, status);
    // Friends whose order can still be returned have a place too: they come before this one.
    const placed = (await count('QUALIFIED')) + (await count('WAITING'));
    return ok({
      program,
      referrer: owner.accountId,
      isFull: placed >= program.maxRewarded,
    });
  };
  const refusalOf = (refusal: PromotionsFailure | 'unknown-code') =>
    refusal === 'unknown-code' ? refusal : err(refusal);

  // The source is claimed only for a code that would be accepted, and before the referral is
  // written; the unit then checks everything again.
  const expected = await deps.unitOfWork.run(context.market, check, { readOnly: true });
  if (!expected.ok) return refusalOf(expected.error);
  const { referrer, isFull } = expected.value;
  // One whose source is this friend already (an earlier try stopped half way) can join nobody else.
  if (isFull && held === null) return err({ code: 'promotions.referral-not-eligible' });
  const claimed = await deps.accountSources.claimOwn(context, {
    kind: 'FRIEND',
    accountId: referrer,
  });
  if (!claimed.ok) return err({ code: 'promotions.unavailable' });
  if (claimed.value === 'taken') return err({ code: 'promotions.referral-not-eligible' });
  // The first order may have been placed since the first look: it was not brought by the code.
  const later = await deps.orderHistory.lastOrderAt(context, customer.accountId);
  if (!later.known || later.value !== null) {
    return err({ code: 'promotions.referral-not-eligible' });
  }

  type Refusal = PromotionsFailure | 'unknown-code';
  const written = await deps.unitOfWork.run<AppliedReferral, Refusal>(context.market, async () => {
    const checked = await check();
    if (!checked.ok) return checked;
    // A referrer who became full since the first look is let be: the source is this friend's by now
    // and never changes, so a refusal would leave the customer with no invite and no other one to
    // use. They are a friend who joined before the last place was taken, like any other.
    const { program } = checked.value;
    const expiresAt = now.add({ hours: program.qualifyWithinDays * 24 });
    const record: ReferralRecord = {
      id: deps.ids.next<'Referral'>(),
      promotionId: program.promotionId,
      termsId: program.termsId,
      referrerAccountId: referrer,
      refereeAccountId: customer.accountId,
      status: 'PENDING',
      rejectReason: null,
      holdReasons: null,
      heldAt: null,
      createdAt: now,
      expiresAt,
      decidedAt: null,
      decidedBy: null,
      costMinor: null,
      releaseRequest: null,
      lastCheck: null,
      dueAt: null,
      reopened: null,
      qualifyingOrderId: null,
      qualifyingSellerOrderId: null,
    };
    if ((await deps.referrals.insert(context.market, record)) === 'duplicate') {
      return err({ code: 'promotions.referral-not-eligible' });
    }
    return ok({ status: 'PENDING', expiresAt });
  });
  return written.ok ? written : refusalOf(written.error);
}
