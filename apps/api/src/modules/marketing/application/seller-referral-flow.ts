import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { SellerReferralJoined, SellerReferralLinkDrawn } from '../domain/referral-audit';
import {
  normalizeReferralCode,
  progressOf,
  type PublishedReferralTerms,
  type ReferralProgress,
  type SellerReferral,
  type SellerReferralLink,
} from '../domain/seller-referral';
import type { MarketingFailure } from './failures';
import type { StoreCard } from './ports/referral-facts';
import type { OwnReferralReward } from './ports/referral-rewards';
import { referralSettings, type SellerReferralDependencies } from './seller-referral-dependencies';
import { invalid, isActingAs } from './shared';

// The two shops of a referral (marketing plan PR 3.5): one draws an invite code, the other joins
// with it while it signs up. The first is told how a referral goes, never which shop it is or what
// it sold.

/** The most referrals the referring shop sees; the counts are of all of them. */
export const OWN_REFERRALS_LIMIT = 100;
/** Codes drawn before giving up (60 random bits: never reached). */
const CODE_ATTEMPTS = 4;

interface OwnShop {
  readonly sellerId: Id<'Seller'>;
  readonly accountId: Id<'Account'>;
}

/** The shop a call acts for as itself; a Login as Seller session takes no part in referrals. */
function ownShop(
  deps: SellerReferralDependencies,
  context: CallContext,
): Result<OwnShop, MarketingFailure> {
  const { actor } = context;
  if (
    actor.kind !== 'authenticated' ||
    actor.population !== 'seller' ||
    actor.sellerId === null ||
    isActingAs(context)
  ) {
    return err({ code: 'access.denied' });
  }
  if (referralSettings(deps, context) === null) return err({ code: 'marketing.unavailable' });
  return ok({ sellerId: actor.sellerId, accountId: actor.accountId });
}

/** The terms new shops are invited under; null while the program is closed. */
async function openTerms(
  deps: SellerReferralDependencies,
  context: CallContext,
): Promise<PublishedReferralTerms | null> {
  const terms = await deps.referrals.currentTerms(context.market);
  return terms?.open === true ? terms : null;
}

// ---------------------------------------------------------------------------------------------
// The referring shop

/** One referral as the referring shop sees it. */
export interface OwnReferral {
  /** 1 for the first shop it invited: the only name the other shop has here. */
  readonly number: number;
  readonly progress: ReferralProgress;
  /** Null until the other shop is approved. */
  readonly joinedAt: SellerReferral['joinedAt'] | null;
  /** The last day to reach the goal, while the other shop is on its way. */
  readonly goalEndsAt: SellerReferral['goalEndsAt'];
  /** Its reward was given, within the yearly limit of its terms. */
  readonly rewarded: boolean;
  /** What it has from it; empty when nothing was given, null when that cannot be read now. */
  readonly rewards: readonly OwnReferralReward[] | null;
}

export interface OwnReferrals {
  /** Null while the program is closed: nobody new can be invited. */
  readonly terms: PublishedReferralTerms | null;
  /** Null until the shop draws one, and while the program is closed. */
  readonly link: SellerReferralLink | null;
  readonly referrals: readonly OwnReferral[];
  readonly total: number;
}

/** The list without its rewards, which another module keeps, and whose they are. */
interface OwnReferralsRead {
  readonly own: OwnReferrals;
  /** The id of each referral, in the order of the list. */
  readonly ids: readonly Id<'SellerReferral'>[];
}

async function readOwnReferrals(
  deps: SellerReferralDependencies,
  context: CallContext,
  sellerId: Id<'Seller'>,
): Promise<OwnReferralsRead> {
  const { market } = context;
  const terms = await openTerms(deps, context);
  const link = terms === null ? null : await deps.referrals.liveLinkOf(market, sellerId);
  const { items, total } = await deps.referrals.listBy(market, sellerId, OWN_REFERRALS_LIMIT);
  const now = deps.clock.now();
  const referrals = items.map((referral, index) => {
    const progress = progressOf(referral, now);
    return {
      number: total - index,
      progress,
      // One nobody approved yet and one that waits later look the same: no dates.
      joinedAt: progress === 'waiting' ? null : referral.joinedAt,
      goalEndsAt: progress === 'on-the-way' ? referral.goalEndsAt : null,
      rewarded: progress === 'reached' && referral.referrerReward !== null,
      rewards: [],
    };
  });
  return { own: { terms, link, total, referrals }, ids: items.map((referral) => referral.id) };
}

/** Adds what the shop has from each rewarded one. Reads another module, so never inside a unit. */
async function withRewards(
  deps: SellerReferralDependencies,
  context: CallContext,
  read: Result<OwnReferralsRead, MarketingFailure>,
): Promise<Result<OwnReferrals, MarketingFailure>> {
  if (!read.ok) return read;
  const { own, ids } = read.value;
  const rewarded = ids.filter((_, index) => own.referrals[index]!.rewarded);
  if (rewarded.length === 0) return ok(own);
  const found = await deps.rewards.own(context, rewarded);
  return ok({
    ...own,
    referrals: own.referrals.map((one, index) => ({
      ...one,
      rewards: !one.rewarded ? [] : found === 'unavailable' ? null : (found.get(ids[index]!) ?? []),
    })),
  });
}

/** The shop's invite code, the terms and how its referrals go. */
export async function viewOwnReferrals(
  deps: SellerReferralDependencies,
  context: CallContext,
): Promise<Result<OwnReferrals, MarketingFailure>> {
  const own = ownShop(deps, context);
  if (!own.ok) return own;
  return withRewards(
    deps,
    context,
    await deps.unitOfWork.run<OwnReferralsRead, MarketingFailure>(
      context.market,
      async () => ok(await readOwnReferrals(deps, context, own.value.sellerId)),
      { readOnly: true },
    ),
  );
}

/**
 * Whether the shop has anything to see: the program takes new shops, or it is in a referral on
 * either side. The panel shows the page in its menu by this; off is an answer here, not a failure.
 */
export async function viewOwnReferralProgram(
  deps: SellerReferralDependencies,
  context: CallContext,
): Promise<Result<{ readonly shown: boolean }, MarketingFailure>> {
  const own = ownShop(deps, context);
  if (!own.ok) return own.error.code === 'marketing.unavailable' ? ok({ shown: false }) : own;
  const { sellerId } = own.value;
  const { market } = context;
  return deps.unitOfWork.run<{ readonly shown: boolean }, MarketingFailure>(
    market,
    async () =>
      ok({
        shown:
          (await openTerms(deps, context)) !== null ||
          (await deps.referrals.listBy(market, sellerId, 1)).total > 0 ||
          (await deps.referrals.findOf(market, sellerId)) !== null,
      }),
    { readOnly: true },
  );
}

/** A new invite code for the shop. The one before stops working; who joined with it stays. */
export async function drawOwnReferralLink(
  deps: SellerReferralDependencies,
  context: CallContext,
): Promise<Result<OwnReferrals, MarketingFailure>> {
  const own = ownShop(deps, context);
  if (!own.ok) return own;
  const { sellerId, accountId } = own.value;
  const { market } = context;
  const drawn = await deps.unitOfWork.run<OwnReferralsRead, MarketingFailure>(market, async () => {
    if ((await openTerms(deps, context)) === null) {
      return err({ code: 'marketing.referrals-closed' });
    }
    const before = await deps.referrals.liveLinkOf(market, sellerId);
    let code: string | null = null;
    for (let attempt = 0; code === null && attempt < CODE_ATTEMPTS; attempt += 1) {
      const drawn = deps.codes.next();
      if (normalizeReferralCode(drawn) !== drawn) throw new Error('marketing: a malformed code');
      if ((await deps.referrals.liveLinkBy(market, drawn)) === null) code = drawn;
    }
    if (code === null) throw new Error('marketing: no free referral code');
    // Never before the link it replaces, also when two servers' clocks differ a little.
    const now = deps.clock.now();
    const createdAt =
      before !== null && before.createdAt.epochMilliseconds > now.epochMilliseconds
        ? before.createdAt
        : now;
    const link: SellerReferralLink = {
      id: deps.ids.next<'SellerReferralLink'>(),
      sellerId,
      code,
      createdByAccountId: accountId,
      createdAt,
    };
    if (!(await deps.referrals.replaceLink(market, link)))
      return err({ code: 'marketing.changed' });
    await deps.audit.record(
      context,
      SellerReferralLinkDrawn.entry(link.id, {
        after: { sellerId, replacedLinkId: before?.id ?? null },
      }),
    );
    return ok(await readOwnReferrals(deps, context, sellerId));
  });
  return withRewards(deps, context, drawn);
}

// ---------------------------------------------------------------------------------------------
// The new shop

export interface OpenedReferralCode {
  /** Who invites: its public store. */
  readonly store: StoreCard;
  readonly terms: PublishedReferralTerms;
}

/** The live link of a code, its shop's public store and the terms. One answer for every "no". */
async function opened(
  deps: SellerReferralDependencies,
  context: CallContext,
  rawCode: unknown,
): Promise<Result<OpenedReferralCode & { readonly link: SellerReferralLink }, MarketingFailure>> {
  const code = normalizeReferralCode(rawCode);
  if (code === null) return invalid([{ path: 'code', code: 'value' }]);
  const { market } = context;
  const read = await deps.unitOfWork.run(
    market,
    async () => {
      const terms = await openTerms(deps, context);
      return ok({ terms, link: await deps.referrals.liveLinkBy(market, code) });
    },
    { readOnly: true },
  );
  if (!read.ok) return err({ code: 'marketing.unavailable' });
  const { terms, link } = read.value;
  if (terms === null || link === null) return err({ code: 'marketing.referral-code-not-found' });
  const store = await deps.shops.storeOf(context, link.sellerId);
  if (store === 'unavailable') return err({ code: 'marketing.unavailable' });
  if (store === null) return err({ code: 'marketing.referral-code-not-found' });
  return ok({ store, terms, link });
}

/** What a code offers, for the sign-up page: read by anyone who holds the code. */
export async function openReferralCode(
  deps: SellerReferralDependencies,
  context: CallContext,
  input: { readonly code?: unknown },
): Promise<Result<OpenedReferralCode, MarketingFailure>> {
  if (referralSettings(deps, context) === null) return err({ code: 'marketing.unavailable' });
  const found = await opened(deps, context, input.code);
  return found.ok ? ok({ store: found.value.store, terms: found.value.terms }) : found;
}

/** How the new shop's own referral goes. */
export interface OwnReferralProgress {
  readonly progress: ReferralProgress;
  readonly joinedAt: SellerReferral['joinedAt'];
  readonly goalEndsAt: SellerReferral['goalEndsAt'];
  /** Never above the goal: more than that would say that something else is waited for. */
  readonly countedMinor: bigint;
  readonly countedAt: SellerReferral['countedAt'];
  /** What the shop has from it; empty when nothing was given, null when that cannot be read now. */
  readonly rewards: readonly OwnReferralReward[] | null;
  /** The terms of the day it joined. */
  readonly terms: PublishedReferralTerms;
}

async function progressFor(
  deps: SellerReferralDependencies,
  context: CallContext,
  referral: SellerReferral,
): Promise<OwnReferralProgress> {
  const terms = await deps.referrals.termsAt(context.market, referral.termsVersion);
  if (terms === null) throw new Error('marketing: a referral without its terms');
  const { joinedAt, goalEndsAt, countedAt } = referral;
  const reached = referral.countedMinor >= terms.goalMinor;
  const progress = progressOf(referral, deps.clock.now());
  return {
    // The shop knows its own sales: with the goal reached it waits for Mondapac, not for a sale.
    progress: progress === 'on-the-way' && reached ? 'waiting' : progress,
    joinedAt,
    goalEndsAt,
    countedMinor: reached ? terms.goalMinor : referral.countedMinor,
    countedAt,
    rewards: [],
    terms,
  };
}

/** The referral that brought the caller's own shop; null when none did. */
export async function viewOwnReferralProgress(
  deps: SellerReferralDependencies,
  context: CallContext,
): Promise<Result<OwnReferralProgress | null, MarketingFailure>> {
  const own = ownShop(deps, context);
  if (!own.ok) return own;
  const read = await deps.unitOfWork.run<
    { readonly progress: OwnReferralProgress; readonly referral: SellerReferral } | null,
    MarketingFailure
  >(
    context.market,
    async () => {
      const referral = await deps.referrals.findOf(context.market, own.value.sellerId);
      return ok(
        referral === null
          ? null
          : { referral, progress: await progressFor(deps, context, referral) },
      );
    },
    { readOnly: true },
  );
  if (!read.ok) return read;
  if (read.value === null) return ok(null);
  const { progress, referral } = read.value;
  // Given at the goal, or a lower rate from the approval on.
  if (referral.rewardState !== 'GIVEN' && referral.earlyRateAt === null) return ok(progress);
  const found = await deps.rewards.own(context, [referral.id]);
  return ok({
    ...progress,
    rewards: found === 'unavailable' ? null : (found.get(referral.id) ?? []),
  });
}

/**
 * The caller's new shop joins through another shop's code, under the terms it was shown. Only
 * before its first approval, so it has never sold. The shop's one source (ADR-0065) and the referral
 * are written in one unit: the first shop to be named stays. Joining the same shop again answers
 * the referral that exists.
 */
export async function joinByReferralCode(
  deps: SellerReferralDependencies,
  context: CallContext,
  input: { readonly code?: unknown; readonly termsVersion?: unknown },
): Promise<Result<OwnReferralProgress, MarketingFailure>> {
  const own = ownShop(deps, context);
  if (!own.ok) return own;
  const { sellerId } = own.value;
  const { market } = context;
  const found = await opened(deps, context, input.code);
  if (!found.ok) return found;
  const { link, terms: offered } = found.value;
  const referringSellerId = link.sellerId;
  if (referringSellerId === sellerId) return err({ code: 'marketing.referral-not-eligible' });

  const approvedAt = await deps.shops.approvedAt(context, sellerId);
  if (approvedAt === 'unavailable') return err({ code: 'marketing.unavailable' });

  return deps.unitOfWork.run<OwnReferralProgress, MarketingFailure>(market, async () => {
    const mine = await deps.referrals.findOf(market, sellerId);
    if (mine !== null) {
      return mine.referringSellerId === referringSellerId
        ? ok(await progressFor(deps, context, mine))
        : err({ code: 'marketing.referral-not-eligible' });
    }
    if (approvedAt !== null) return err({ code: 'marketing.referral-not-eligible' });
    if (!(await deps.referrals.lockLiveLink(market, link.id))) {
      return err({ code: 'marketing.referral-code-not-found' });
    }
    // The shop agreed to the terms it saw; other ones published since are shown to it first.
    const terms = await openTerms(deps, context);
    if (terms === null) return err({ code: 'marketing.referral-code-not-found' });
    if (terms.version !== offered.version || input.termsVersion !== terms.version) {
      return err({ code: 'marketing.changed' });
    }
    const now = deps.clock.now();
    const source = { sellerId, referringSellerId, claimedAt: now };
    if (!(await deps.sources.insertSeller(market, source))) {
      const first = await deps.sources.findSeller(market, sellerId);
      if (first?.referringSellerId !== referringSellerId) {
        return err({ code: 'marketing.referral-not-eligible' });
      }
    }
    const referral: SellerReferral = {
      id: deps.ids.next<'SellerReferral'>(),
      sellerId,
      referringSellerId,
      linkId: link.id,
      termsVersion: terms.version,
      status: 'JOINED',
      joinedAt: now,
      approvedAt: null,
      goalEndsAt: null,
      countedMinor: 0n,
      countedAt: null,
      goalReachedAt: null,
      holdReasons: [],
      identityHolds: [],
      rejectReason: null,
      referrerReward: null,
      rewardState: 'NONE',
      givingSince: null,
      earlyRateAt: null,
      decidedAt: null,
      decidedByAccountId: null,
      version: 1,
    };
    if (!(await deps.referrals.insert(market, referral))) {
      // The same shop joined twice at once: the other request wrote it.
      const first = await deps.referrals.findOf(market, sellerId);
      return first !== null && first.referringSellerId === referringSellerId
        ? ok(await progressFor(deps, context, first))
        : err({ code: 'marketing.referral-not-eligible' });
    }
    await deps.audit.record(
      context,
      SellerReferralJoined.entry(referral.id, {
        after: { sellerId, referringSellerId, termsVersion: terms.version },
      }),
    );
    return ok(await progressFor(deps, context, referral));
  });
}
