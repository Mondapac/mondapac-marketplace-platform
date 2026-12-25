import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type { ReferredCustomer } from '../contracts/promotions-referral.facade';
import type { ReferralRecord } from '../domain/credit';
import type { ReferralRules } from '../domain/promotion';
import { cappedReward, rewardValue, type ReferralReward } from '../domain/referral-terms';
import type { PromotionsFailure } from './failures';
import { activeSettings } from './market-switch';
import type { PromotionsSettings } from './ports/promotions-policy';
import type { PromotionsDependencies } from './promotions-dependencies';

// The customer's side of refer a friend (promotions phase 3): a customer reads their own referral
// code, and a new customer applies someone else's. The code is derived from the pepper and the
// account (never stored; only its hash is) and shown again whenever the customer asks. Both
// routes are the customer's own: the account is the session's, never an input.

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
  readonly testMode: boolean;
}

/**
 * The program new invites are taken for: the newest published version while it is on. A Market that
 * never published one falls back to its first live REFERRAL promotion by id. Inside a unit.
 */
async function offerOf(
  deps: PromotionsDependencies,
  context: CallContext,
  settings: PromotionsSettings,
  rules: ReferralRules,
  now: Temporal.Instant,
): Promise<Offer | null> {
  const newest = await deps.referralTerms.latest(context.market);
  if (newest !== null) {
    if (!newest.enabled || newest.currency !== settings.currency) return null;
    return {
      promotionId: newest.promotionId,
      termsId: newest.id,
      currency: newest.currency,
      referrer: cappedReward(newest.referrer, rules.maxRewardMinor),
      referee: cappedReward(newest.referee, rules.maxRewardMinor),
      minFirstOrderMinor: newest.minFirstOrderMinor,
      maxRewarded: newest.maxRewardedPerReferrer,
      qualifyWithinDays: newest.qualifyWithinDays,
      testMode: newest.testMode,
    };
  }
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
        referrer: { creditMinor: promotion.reward.amount, coupon: null },
        referee: { creditMinor: promotion.refereeRewardMinor, coupon: null },
        minFirstOrderMinor: promotion.minSpendMinor ?? 0n,
        maxRewarded: promotion.maxUsesPerCustomer ?? rules.maxRewardedPerReferrer,
        qualifyWithinDays: rules.qualifyWithinDays,
        testMode: promotion.testMode,
      };
    }
  }
  return null;
}

export interface MyReferralView {
  readonly code: string;
  /** What each side gets in all, minor units of `currency`: the store credit and the coupon. */
  readonly referrerRewardMinor: bigint;
  readonly refereeRewardMinor: bigint;
  readonly referrer: ReferralReward;
  readonly referee: ReferralReward;
  readonly currency: string;
  /** The least the friend's first order must keep, in goods; 0: any order. */
  readonly minFirstOrderMinor: bigint;
  /** The days a friend has for that order after joining. */
  readonly qualifyWithinDays: number;
  /** Nothing is really given: the program is being tried. */
  readonly testMode: boolean;
  /** The most rewarded referrals the program allows one referrer. */
  readonly maxRewarded: number;
  readonly pending: number;
  readonly qualified: number;
}

/** The customer's own referral code with the program's terms and their counts. Created on first ask. */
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
  if (!deps.codeCrypto.available) return err({ code: 'promotions.unavailable' });
  const now = deps.clock.now();
  const code = deps.codeCrypto.referralCode(
    subjectOf(context, customer.accountId),
    rules.alphabet,
    rules.codeLength,
  );
  const hash = deps.codeCrypto.referralHash(code);

  return deps.unitOfWork.run<MyReferralView, PromotionsFailure>(context.market, async () => {
    const program = await offerOf(deps, context, switched.value, rules, now);
    if (program === null) return err({ code: 'promotions.not-found' });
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
        if (again === null || again.codeHash !== hash)
          return err({ code: 'promotions.unavailable' });
      }
    } else if (stored.codeHash !== hash) {
      // The pepper changed since the code was stored: the code on file cannot be shown.
      return err({ code: 'promotions.unavailable' });
    }
    // A PENDING referral past its window is waiting to be marked EXPIRED: it is not pending.
    const mine = (status: ReferralRecord['status'], notExpiredAt?: Temporal.Instant) =>
      deps.referrals.countByReferrer(
        context.market,
        customer.accountId,
        program.promotionId,
        status,
        notExpiredAt,
      );
    return ok({
      code,
      referrerRewardMinor: rewardValue(program.referrer),
      refereeRewardMinor: rewardValue(program.referee),
      referrer: program.referrer,
      referee: program.referee,
      currency: program.currency,
      minFirstOrderMinor: program.minFirstOrderMinor,
      qualifyWithinDays: program.qualifyWithinDays,
      testMode: program.testMode,
      maxRewarded: program.maxRewarded,
      // A referral a person looks at still shows as pending: the buyer is not told of the check.
      pending: (await mine('PENDING', now)) + (await mine('HELD')),
      qualified: await mine('QUALIFIED'),
    });
  });
}

/** What a referral says about who brought the buyer. */
export const referredOf = (referral: ReferralRecord): ReferredCustomer => ({
  accountId: referral.refereeAccountId,
  referrerAccountId: referral.referrerAccountId,
  appliedAt: referral.createdAt,
});

export interface AppliedReferral {
  readonly status: 'PENDING';
  /** The instant by which the new customer's qualifying order must be delivered. */
  readonly expiresAt: Temporal.Instant;
}

/**
 * A new customer applies a referrer's code. It is refused (one answer, `referral-not-eligible`)
 * for the customer's own code, for a customer who has ordered before or whose history cannot be
 * read, and for a customer referred already or brought by a shop's invite (its one source,
 * ADR-0065; claimed from marketing before the referral is written); an unknown or malformed code, and a Market with no
 * live program, are `not-found`, so a refusal does not say which codes exist.
 */
export async function applyReferralCode(
  deps: PromotionsDependencies,
  context: CallContext,
  input: { readonly code?: unknown },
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
  const check = async (): Promise<
    Result<{ readonly program: Offer; readonly referrer: Id<'Account'> }, PromotionsFailure>
  > => {
    // The eligibility checks come before any look at the code, so a customer who may not apply
    // cannot use this route to learn which codes exist.
    if ((await deps.referrals.findByReferee(context.market, customer.accountId)) !== null) {
      return err({ code: 'promotions.referral-not-eligible' });
    }
    const program = await offerOf(deps, context, switched.value, rules, now);
    if (program === null) return err({ code: 'promotions.not-found' });
    const owner = await deps.referrals.findCodeByHash(context.market, hash);
    if (held !== null && owner?.accountId !== held.accountId) {
      return err({ code: 'promotions.referral-not-eligible' });
    }
    if (owner === null) return err({ code: 'promotions.not-found' });
    if (owner.accountId === customer.accountId) {
      return err({ code: 'promotions.referral-not-eligible' });
    }
    return ok({ program, referrer: owner.accountId });
  };

  // The source is claimed only for a code that would be accepted, and before the referral is
  // written; the unit then checks everything again.
  const expected = await deps.unitOfWork.run(context.market, check, { readOnly: true });
  if (!expected.ok) return expected;
  const { referrer } = expected.value;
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

  return deps.unitOfWork.run<AppliedReferral, PromotionsFailure>(context.market, async () => {
    const checked = await check();
    if (!checked.ok) return checked;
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
      qualifyingOrderId: null,
      qualifyingSellerOrderId: null,
    };
    if ((await deps.referrals.insert(context.market, record)) === 'duplicate') {
      return err({ code: 'promotions.referral-not-eligible' });
    }
    return ok({ status: 'PENDING', expiresAt });
  });
}
