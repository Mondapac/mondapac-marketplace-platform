import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import { SellerReferralDecided, auditReferralOf } from '../domain/referral-audit';
import {
  REFERRAL_APPROVAL_WAIT_DAYS,
  REFERRAL_LATE_DAYS,
  daysAfter,
  earlyGrantOf,
  grantsOf,
  verdictBeforeGiving,
  verdictOf,
  type PublishedReferralTerms,
  type ReferralRejectReason,
  type SellerReferral,
} from '../domain/seller-referral';
import {
  reachReferral,
  rejectReferral,
  type SellerReferralDependencies,
} from './seller-referral-dependencies';
import type { MarketingSettings } from './ports/marketing-policy';
import { closeRewards, compareShops } from './seller-referral-reward-flow';

export interface ReferralCheckReport {
  readonly checked: number;
  /** New shops an admin approved: their time to reach the goal began. */
  readonly started: number;
  readonly reached: number;
  readonly held: number;
  readonly rejected: number;
  /** Held or reached ones whose sales fell below the goal: they are on their way again. */
  readonly reopened: number;
  /** Reached ones whose rewards were given, and new shops whose lower rate started before the goal. */
  readonly rewarded: number;
  readonly early: number;
  /** Rejected ones whose rewards were taken back here, not by their event. */
  readonly closed: number;
  readonly expired: number;
  /** Changed meanwhile, or not readable now: the next run takes them. */
  readonly skipped: number;
  /** The referrals that could not be checked, each with the name of its error (never its text). */
  readonly failed: readonly { readonly referralId: Id<'SellerReferral'>; readonly error: string }[];
}

const PAGE = 100;

type Outcome = 'waiting' | Exclude<keyof ReferralCheckReport, 'checked' | 'failed'>;

/**
 * One check of every referral of the Market that still waits (marketing plan PR 3.5): a shop that
 * was approved starts its time, one that sold enough is compared with the shop that brought it (a
 * held one each time again), and one whose time is over ends. A reached one is checked once more in
 * a later run and gets its rewards (PR 3.6); they wait while the Market's tax answer is open. The
 * sales are read from the ledger afresh each time, so a run that was missed changes nothing. It goes
 * on while the program is closed or the Market's switch is off: every referral finishes on the terms
 * of the day it joined.
 */
export async function checkSellerReferrals(
  deps: SellerReferralDependencies,
  context: CallContext,
): Promise<Result<ReferralCheckReport, never>> {
  const failed: { referralId: Id<'SellerReferral'>; error: string }[] = [];
  const report = {
    checked: 0,
    started: 0,
    reached: 0,
    held: 0,
    rejected: 0,
    reopened: 0,
    rewarded: 0,
    early: 0,
    closed: 0,
    expired: 0,
    skipped: 0,
    failed,
  };
  const settings = deps.policy.settings(context.market);
  if (settings === null) return ok(report);
  // Nothing remembers a "no": what waits for the answer is asked again in the next run.
  const rewardsAllowed = await deps.policy.rewardsOpen(context).catch(() => false);
  let after: Id<'SellerReferral'> | null = null;
  for (;;) {
    const from: Id<'SellerReferral'> | null = after;
    const page: Result<readonly SellerReferral[], never> = await deps.unitOfWork.run(
      context.market,
      async () => ok(await deps.referrals.open(context.market, from, PAGE)),
      { readOnly: true },
    );
    if (!page.ok) return page;
    for (const referral of page.value) {
      // One referral that cannot be checked does not keep the others waiting.
      let outcome: Outcome;
      try {
        outcome = await checkOne(deps, context, referral, {
          timeZone: settings.timeZone,
          rewardsAllowed,
        });
      } catch (error) {
        failed.push({
          referralId: referral.id,
          error: error instanceof Error ? error.name : 'unknown',
        });
        continue;
      }
      report.checked += 1;
      if (outcome !== 'waiting') report[outcome] += 1;
    }
    const last = page.value.at(-1);
    if (last === undefined || page.value.length < PAGE) return ok(report);
    after = last.id;
  }
}

async function checkOne(
  deps: SellerReferralDependencies,
  context: CallContext,
  referral: SellerReferral,
  { timeZone, rewardsAllowed }: { readonly timeZone: string; readonly rewardsAllowed: boolean },
): Promise<Outcome> {
  const { market } = context;
  if (referral.status === 'REJECTED') {
    return (await closeRewards(deps, context, referral)) === 'closed' ? 'closed' : 'skipped';
  }
  // Nothing can be given yet, so nothing is compared either.
  if (referral.status === 'REACHED' && !rewardsAllowed) return 'waiting';
  const read = await deps.unitOfWork.run(
    market,
    async () => ok(await deps.referrals.termsAt(market, referral.termsVersion)),
    { readOnly: true },
  );
  if (!read.ok || read.value === null) throw new Error('marketing: a referral without its terms');
  const terms = read.value;
  if (referral.status === 'JOINED')
    return waitForApproval(deps, context, referral, terms, timeZone);
  if (referral.givingSince !== null) return finishGiving(deps, context, referral, terms);

  const { approvedAt, goalEndsAt } = referral;
  if (approvedAt === null || goalEndsAt === null) {
    throw new Error('marketing: a running referral without its time');
  }
  const sales = await deps.sales.releasedIn(context, {
    sellerId: referral.sellerId,
    from: approvedAt,
    before: goalEndsAt,
    currency: terms.currency,
  });
  if (sales === 'unavailable') return 'skipped';
  const now = deps.clock.now();
  const counted: SellerReferral = { ...referral, countedMinor: sales.soldMinor, countedAt: now };
  if (sales.soldMinor >= terms.goalMinor) {
    return referral.status === 'REACHED'
      ? giveRewards(deps, context, referral, counted, terms)
      : judge(deps, context, counted, terms, timeZone);
  }
  if (referral.status !== 'RUNNING') {
    const again: SellerReferral = {
      ...counted,
      ...UNDECIDED,
      status: 'RUNNING',
      holdReasons: [],
      goalReachedAt: null,
      version: referral.version + 1,
    };
    return write(deps, context, referral, again, 'reopened');
  }
  if (rewardsAllowed && isBefore(now, goalEndsAt)) {
    const early = await startEarlyRate(deps, context, counted, terms);
    if (early !== null) return early;
  }
  // What was delivered in time still counts when its refund window ends, or its record comes, later.
  if (isBefore(now, daysAfter(goalEndsAt, REFERRAL_LATE_DAYS, timeZone)) || sales.waiting) {
    await deps.unitOfWork.run(market, async () => {
      await deps.referrals.recordCount(market, referral, sales.soldMinor, now);
      return ok(null);
    });
    return 'waiting';
  }
  const ended: SellerReferral = {
    ...counted,
    status: 'EXPIRED',
    decidedAt: now,
    version: referral.version + 1,
  };
  return write(deps, context, referral, ended, 'expired');
}

/** A shop nobody approved: its time starts with the approval, however late the check sees it. */
async function waitForApproval(
  deps: SellerReferralDependencies,
  context: CallContext,
  referral: SellerReferral,
  terms: PublishedReferralTerms,
  timeZone: string,
): Promise<Outcome> {
  const approvedAt = await deps.shops.approvedAt(context, referral.sellerId);
  if (approvedAt === 'unavailable') return 'skipped';
  const version = referral.version + 1;
  if (approvedAt !== null) {
    const goalEndsAt = daysAfter(approvedAt, terms.goalDays, timeZone);
    const running: SellerReferral = {
      ...referral,
      status: 'RUNNING',
      approvedAt,
      goalEndsAt,
      version,
    };
    return write(deps, context, referral, running, 'started');
  }
  const now = deps.clock.now();
  const waitsUntil = daysAfter(referral.joinedAt, REFERRAL_APPROVAL_WAIT_DAYS, timeZone);
  if (isBefore(now, waitsUntil)) return 'waiting';
  const ended: SellerReferral = { ...referral, status: 'EXPIRED', decidedAt: now, version };
  return write(deps, context, referral, ended, 'expired');
}

/** What a referral that is not decided any more loses. */
const UNDECIDED = { referrerReward: null, decidedAt: null, decidedByAccountId: null } as const;

/**
 * The new shop's lower rate that starts at its approval, once the two shops are compared (R16). A
 * doubt only makes it wait: null, and the next run asks again.
 */
async function startEarlyRate(
  deps: SellerReferralDependencies,
  context: CallContext,
  counted: SellerReferral,
  terms: PublishedReferralTerms,
): Promise<Outcome | null> {
  const grant = earlyGrantOf(counted, terms);
  if (grant === null || counted.earlyRateAt !== null) return null;
  const facts = await compareShops(deps, context, counted, {
    since: counted.joinedAt,
    settled: false,
  });
  if (facts === 'unavailable') return null;
  const verdict = verdictOf(facts, counted.identityHolds);
  if (verdict.status === 'HELD') return null;
  if (verdict.status === 'REJECTED') return reject(deps, context, counted, verdict.rejectReason);
  return startGiving(deps, context, counted, terms);
}

/**
 * Gives a reached referral its rewards, after its sales were read again and the two shops compared
 * again. An admin's approval stands for what they saw, so only a later change of a bank account or a
 * new doubt holds it again.
 */
async function giveRewards(
  deps: SellerReferralDependencies,
  context: CallContext,
  referral: SellerReferral,
  counted: SellerReferral,
  terms: PublishedReferralTerms,
): Promise<Outcome> {
  const byAdmin = referral.decidedByAccountId !== null;
  // An admin approves over the last whole comparison, and nothing counts a reached one after that.
  const since = byAdmin && referral.countedAt !== null ? referral.countedAt : referral.joinedAt;
  const facts = await compareShops(deps, context, referral, { since, settled: byAdmin });
  if (facts === 'unavailable') return 'skipped';
  const verdict = verdictBeforeGiving(facts, byAdmin ? referral.holdReasons : []);
  if (verdict.status === 'REJECTED') return reject(deps, context, counted, verdict.rejectReason);
  if (verdict.status === 'HELD') {
    const version = referral.version + 1;
    const next = { ...counted, ...UNDECIDED, ...verdict, version };
    return write(deps, context, referral, next, 'held');
  }
  return startGiving(deps, context, referral, terms);
}

/** Says first that it gives, in a unit of its own, so that no reward exists without a trace here. */
async function startGiving(
  deps: SellerReferralDependencies,
  context: CallContext,
  referral: SellerReferral,
  terms: PublishedReferralTerms,
): Promise<Outcome> {
  const { market } = context;
  const giving: SellerReferral = {
    ...referral,
    givingSince: deps.clock.now(),
    version: referral.version + 1,
  };
  const written = await deps.unitOfWork.run(market, async () =>
    ok(await deps.referrals.update(market, giving)),
  );
  return written.ok && written.value === 'updated'
    ? finishGiving(deps, context, giving, terms)
    : 'skipped';
}

/** Gives what was decided; granting again after a stop gives nothing twice. */
async function finishGiving(
  deps: SellerReferralDependencies,
  context: CallContext,
  giving: SellerReferral,
  terms: PublishedReferralTerms,
): Promise<Outcome> {
  const { market } = context;
  const early = giving.status === 'RUNNING' ? earlyGrantOf(giving, terms) : null;
  const grants = early === null ? grantsOf(giving, terms) : [early];
  if (grants.length > 0) {
    const given = await deps.rewards.grant(context, giving.id, grants);
    if (given !== 'granted') return given === 'off' ? 'waiting' : 'skipped';
  }
  const next: SellerReferral = {
    ...giving,
    ...(early === null ? { rewardState: 'GIVEN' as const } : { earlyRateAt: giving.givingSince }),
    givingSince: null,
    version: giving.version + 1,
  };
  const written = await deps.unitOfWork.run(market, async () =>
    // Commission-payouts has audited the reward.
    ok(await deps.referrals.update(market, next)),
  );
  if (!written.ok || written.value !== 'updated') return 'skipped';
  return early === null ? 'rewarded' : 'early';
}

/** The goal is reached: the two shops are compared (R16), and the reward is earned or not. */
async function judge(
  deps: SellerReferralDependencies,
  context: CallContext,
  counted: SellerReferral,
  terms: PublishedReferralTerms,
  timeZone: string,
): Promise<Outcome> {
  const facts = await compareShops(deps, context, counted, {
    since: counted.joinedAt,
    settled: false,
  });
  if (facts === 'unavailable') return 'skipped';
  const verdict = verdictOf(facts, counted.identityHolds);
  const now = deps.clock.now();
  const reached: SellerReferral = {
    ...counted,
    holdReasons: [],
    identityHolds: [],
    goalReachedAt: counted.goalReachedAt ?? now,
  };
  const version = counted.version + 1;
  if (verdict.status === 'HELD') {
    if (
      counted.status === 'HELD' &&
      sameReasons(counted.holdReasons, verdict.holdReasons) &&
      sameReasons(counted.identityHolds, verdict.identityHolds)
    ) {
      await deps.unitOfWork.run(context.market, async () => {
        // The time from before the comparison: an approval stands for what was compared then.
        const { countedMinor, countedAt } = counted;
        await deps.referrals.recordCount(context.market, counted, countedMinor, countedAt ?? now);
        return ok(null);
      });
      return 'waiting';
    }
    return write(deps, context, counted, { ...reached, ...verdict, version }, 'held');
  }
  if (verdict.status === 'REJECTED') {
    return reject(deps, context, reached, verdict.rejectReason);
  }
  const { market } = context;
  const done = await deps.unitOfWork.run<null, 'again'>(market, async () => {
    const { next, outcome } = await reachReferral(deps, context, reached, terms, timeZone, null);
    if (outcome !== 'updated') return err('again');
    await auditMove(deps, context, counted, next);
    return ok(null);
  });
  return done.ok ? 'reached' : 'skipped';
}

/** The check closes it itself: the two shops are one. */
async function reject(
  deps: SellerReferralDependencies,
  context: CallContext,
  before: SellerReferral,
  reason: ReferralRejectReason,
): Promise<Outcome> {
  const done = await deps.unitOfWork.run<null, 'again'>(context.market, async () => {
    const { next, outcome } = await rejectReferral(deps, context, before, reason, null);
    if (outcome !== 'updated') return err('again');
    await auditMove(deps, context, before, next);
    return ok(null);
  });
  return done.ok ? 'rejected' : 'skipped';
}

async function write(
  deps: SellerReferralDependencies,
  context: CallContext,
  before: SellerReferral,
  next: SellerReferral,
  outcome: Exclude<Outcome, 'waiting' | 'skipped'>,
): Promise<Outcome> {
  const { market } = context;
  const written = await deps.unitOfWork.run<null, 'again'>(market, async () => {
    if ((await deps.referrals.update(market, next)) !== 'updated') return err('again');
    // The start is read from the approval, which has its own audit row.
    if (before.status !== 'JOINED' || next.status !== 'RUNNING')
      await auditMove(deps, context, before, next);
    return ok(null);
  });
  return written.ok ? outcome : 'skipped';
}

const auditMove = (
  deps: SellerReferralDependencies,
  context: CallContext,
  before: SellerReferral,
  next: SellerReferral,
) =>
  deps.audit.record(
    context,
    SellerReferralDecided.entry(next.id, {
      before: { status: auditReferralOf(before).status },
      after: auditReferralOf(next),
    }),
  );

const sameReasons = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((one) => b.includes(one));

const isBefore = (a: Temporal.Instant, b: Temporal.Instant): boolean =>
  a.epochMilliseconds < b.epochMilliseconds;
