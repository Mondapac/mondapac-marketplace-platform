import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import { SellerReferralDecided, auditReferralOf } from '../domain/referral-audit';
import {
  REFERRAL_APPROVAL_WAIT_DAYS,
  REFERRAL_LATE_DAYS,
  daysAfter,
  verdictOf,
  type PublishedReferralTerms,
  type ReferralFacts,
  type SellerReferral,
} from '../domain/seller-referral';
import { reachReferral, type SellerReferralDependencies } from './seller-referral-dependencies';

export interface ReferralCheckReport {
  readonly checked: number;
  /** New shops an admin approved: their time to reach the goal began. */
  readonly started: number;
  readonly reached: number;
  readonly held: number;
  readonly rejected: number;
  /** Held ones whose sales fell below the goal: they are on their way again. */
  readonly reopened: number;
  readonly expired: number;
  /** Changed meanwhile, or not readable now: the next run takes them. */
  readonly skipped: number;
  /** The referrals that could not be checked, each with the name of its error (never its text). */
  readonly failed: readonly { readonly referralId: Id<'SellerReferral'>; readonly error: string }[];
}

const PAGE = 100;

type Outcome =
  'waiting' | 'started' | 'reached' | 'held' | 'rejected' | 'reopened' | 'expired' | 'skipped';

/**
 * One check of every referral of the Market that still waits (marketing plan PR 3.5): a shop that
 * was approved starts its time, one that sold enough is compared with the shop that brought it (a
 * held one each time again), and one whose time is over ends. The sales are read from the ledger afresh each time, so a run that
 * was missed changes nothing. It goes on while the program is closed or the Market's switch is off:
 * every referral finishes on the terms of the day it joined.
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
    expired: 0,
    skipped: 0,
    failed,
  };
  const settings = deps.policy.settings(context.market);
  if (settings === null) return ok(report);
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
        outcome = await checkOne(deps, context, referral, settings.timeZone);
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
  timeZone: string,
): Promise<Outcome> {
  const { market } = context;
  const read = await deps.unitOfWork.run(
    market,
    async () => ok(await deps.referrals.termsAt(market, referral.termsVersion)),
    { readOnly: true },
  );
  if (!read.ok || read.value === null) throw new Error('marketing: a referral without its terms');
  const terms = read.value;
  if (referral.status === 'JOINED')
    return waitForApproval(deps, context, referral, terms, timeZone);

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
    return judge(deps, context, counted, terms, timeZone);
  }
  if (referral.status === 'HELD') {
    const again: SellerReferral = {
      ...counted,
      status: 'RUNNING',
      holdReasons: [],
      goalReachedAt: null,
      version: referral.version + 1,
    };
    return write(deps, context, referral, again, 'reopened');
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

/** What is known of the two shops now; nothing when any part of it cannot be read. */
async function compareShops(
  deps: SellerReferralDependencies,
  context: CallContext,
  { sellerId, referringSellerId, joinedAt }: SellerReferral,
): Promise<ReferralFacts | 'unavailable'> {
  const pair = [sellerId, referringSellerId] as const;
  const business = await deps.shops.sameBusiness(context, ...pair);
  const owner = await deps.shops.sameOwner(context, ...pair);
  const selling = await deps.shops.selling(context, pair);
  const bankAccount = await deps.bankAccounts.same(context, ...pair);
  if (
    business === 'unavailable' ||
    owner === 'unavailable' ||
    selling === 'unavailable' ||
    bankAccount === 'unavailable'
  ) {
    return 'unavailable';
  }
  let bankAccountChanged = false;
  for (const one of pair) {
    const change = await deps.bankAccounts.change(context, one, joinedAt);
    if (change === 'unavailable') return 'unavailable';
    if (change.changed || change.waiting) bankAccountChanged = true;
  }
  return {
    business,
    owner,
    bankAccount,
    bankAccountChanged,
    shopSells: selling.has(sellerId),
    referrerSells: selling.has(referringSellerId),
  };
}

/** The goal is reached: the two shops are compared (R16), and the reward is earned or not. */
async function judge(
  deps: SellerReferralDependencies,
  context: CallContext,
  counted: SellerReferral,
  terms: PublishedReferralTerms,
  timeZone: string,
): Promise<Outcome> {
  const facts = await compareShops(deps, context, counted);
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
        await deps.referrals.recordCount(context.market, counted, counted.countedMinor, now);
        return ok(null);
      });
      return 'waiting';
    }
    return write(deps, context, counted, { ...reached, ...verdict, version }, 'held');
  }
  if (verdict.status === 'REJECTED') {
    const next = { ...reached, ...verdict, decidedAt: now, version };
    return write(deps, context, counted, next, 'rejected');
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
