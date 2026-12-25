import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { isPlatformAdminActor, type ConsumedStepUp } from '../../../platform/authz';
import {
  MARKETING_SELLER_REFERRAL_APPROVE_STEP_UP,
  MARKETING_SELLER_REFERRAL_TERMS_STEP_UP,
} from '../contracts/step-up';
import {
  SellerReferralDecided,
  SellerReferralTermsPublished,
  auditReferralOf,
  auditReferralTermsOf,
} from '../domain/referral-audit';
import {
  REFERRAL_CHECK_FRESH_HOURS,
  REFERRAL_REJECT_REASONS,
  canReject,
  readTerms,
  type PublishedReferralTerms,
  type ReferralRejectReason,
  type SellerReferral,
} from '../domain/seller-referral';
import type { MarketingFailure } from './failures';
import {
  reachReferral,
  referralSettings,
  type SellerReferralDependencies,
} from './seller-referral-dependencies';
import { invalid, isActingAs, spendProof, versionOf } from './shared';

// The admin's side of the shop referral (marketing plan PR 3.5): the terms, published as versions,
// and the decision on one referral. The list of all referrals comes with the admin page (PR 3.7).

/** How many versions the history shows. */
export const TERMS_HISTORY_LIMIT = 50;

type Settings = NonNullable<ReturnType<typeof referralSettings>>;

function adminOf(context: CallContext): Result<Id<'Account'>, MarketingFailure> {
  const { actor } = context;
  return actor.kind !== 'authenticated' || !isPlatformAdminActor(actor) || isActingAs(context)
    ? err({ code: 'access.denied' })
    : ok(actor.accountId);
}

function openedForAdmin(
  deps: SellerReferralDependencies,
  context: CallContext,
): Result<{ readonly accountId: Id<'Account'>; readonly settings: Settings }, MarketingFailure> {
  const admin = adminOf(context);
  if (!admin.ok) return admin;
  const settings = referralSettings(deps, context);
  if (settings === null) return err({ code: 'marketing.unavailable' });
  return ok({ accountId: admin.value, settings });
}

export interface ReferralTermsView {
  readonly currency: string;
  /** The Market's commission rate: a referral rate cannot be higher. */
  readonly maxRateBps: number;
  /** Newest first; the first one is in force. Empty until the first publication. */
  readonly versions: readonly PublishedReferralTerms[];
}

export async function viewReferralTerms(
  deps: SellerReferralDependencies,
  context: CallContext,
): Promise<Result<ReferralTermsView, MarketingFailure>> {
  const admin = openedForAdmin(deps, context);
  if (!admin.ok) return admin;
  const { currency, commissionRateBps: maxRateBps } = admin.value.settings;
  return deps.unitOfWork.run<ReferralTermsView, MarketingFailure>(
    context.market,
    async () => {
      const versions = await deps.referrals.termsHistory(context.market, TERMS_HISTORY_LIMIT);
      return ok({ currency, maxRateBps, versions });
    },
    { readOnly: true },
  );
}

/**
 * Publishes new terms as the next version, for shops that join from now on. `expectedVersion` is
 * the version the admin saw (0 before the first), so two admins never overwrite each other. Needs
 * a fresh two-step code (R15).
 */
export async function publishReferralTerms(
  deps: SellerReferralDependencies,
  context: CallContext,
  input: { readonly expectedVersion?: unknown; readonly terms?: unknown },
): Promise<Result<PublishedReferralTerms, MarketingFailure>> {
  const admin = openedForAdmin(deps, context);
  if (!admin.ok) return admin;
  const { accountId, settings } = admin.value;
  const expected = input.expectedVersion;
  if (typeof expected !== 'number' || !Number.isInteger(expected) || expected < 0) {
    return invalid([{ path: 'expectedVersion', code: 'value' }]);
  }
  const read = readTerms(input.terms, settings.commissionRateBps);
  if ('issues' in read) return invalid(read.issues);
  const { market } = context;
  return deps.unitOfWork.run<PublishedReferralTerms, MarketingFailure>(market, async () => {
    const current = await deps.referrals.currentTerms(market);
    if ((current?.version ?? 0) !== expected) return err({ code: 'marketing.changed' });
    const proof = await spendProof(deps, context, MARKETING_SELLER_REFERRAL_TERMS_STEP_UP);
    if (!proof.ok) return proof;
    const published: PublishedReferralTerms = {
      ...read.terms,
      id: deps.ids.next<'SellerReferralTerms'>(),
      version: expected + 1,
      currency: settings.currency,
      publishedAt: deps.clock.now(),
      publishedByAccountId: accountId,
    };
    if (!(await deps.referrals.insertTerms(market, published))) {
      return err({ code: 'marketing.changed' });
    }
    await deps.audit.record(
      context,
      SellerReferralTermsPublished.entry(published.id, {
        after: {
          ...auditReferralTermsOf(published),
          stepUpSessionId: proof.value.sessionId,
          stepUpVerifiedAt: proof.value.verifiedAt,
        },
      }),
    );
    return ok(published);
  });
}

function referralIdOf(raw: unknown): Result<Id<'SellerReferral'>, MarketingFailure> {
  const id = typeof raw === 'string' ? parseId<'SellerReferral'>(raw) : null;
  return id !== null && id.ok ? ok(id.value) : err({ code: 'marketing.not-found' });
}

export interface ReferralDetails {
  readonly referral: SellerReferral;
  readonly terms: PublishedReferralTerms;
}

async function detailsOf(
  deps: SellerReferralDependencies,
  context: CallContext,
  referral: SellerReferral,
): Promise<ReferralDetails> {
  const terms = await deps.referrals.termsAt(context.market, referral.termsVersion);
  if (terms === null) throw new Error('marketing: a referral without its terms');
  return { referral, terms };
}

/** Also while the Market's switch is off: the referrals that exist go on, so they can be seen. */
export async function viewSellerReferral(
  deps: SellerReferralDependencies,
  context: CallContext,
  input: { readonly referralId?: unknown },
): Promise<Result<ReferralDetails, MarketingFailure>> {
  const admin = adminOf(context);
  if (!admin.ok) return admin;
  const id = referralIdOf(input.referralId);
  if (!id.ok) return id;
  return deps.unitOfWork.run<ReferralDetails, MarketingFailure>(
    context.market,
    async () => {
      const referral = await deps.referrals.find(context.market, id.value);
      if (referral === null) return err({ code: 'marketing.not-found' });
      return ok(await detailsOf(deps, context, referral));
    },
    { readOnly: true },
  );
}

export interface DecideReferralInput {
  readonly referralId?: unknown;
  readonly expectedVersion?: unknown;
  readonly decision?: unknown;
  readonly reason?: unknown;
}

/**
 * Approves a held referral, which settles its doubts and needs a fresh two-step code, or closes one
 * that was given no reward yet, with a reason. Closing works while the Market's switch is off too.
 */
export async function decideSellerReferral(
  deps: SellerReferralDependencies,
  context: CallContext,
  input: DecideReferralInput,
): Promise<Result<ReferralDetails, MarketingFailure>> {
  const admin = adminOf(context);
  if (!admin.ok) return admin;
  const accountId = admin.value;
  const id = referralIdOf(input.referralId);
  if (!id.ok) return id;
  const version = versionOf(input.expectedVersion);
  if (!version.ok) return version;
  const { decision } = input;
  if (decision !== 'approve' && decision !== 'reject') {
    return invalid([{ path: 'decision', code: 'value' }]);
  }
  const reason = REFERRAL_REJECT_REASONS.find((one) => one === input.reason);
  if (decision === 'reject' ? reason === undefined : input.reason != null) {
    return invalid([{ path: 'reason', code: 'value' }]);
  }
  const { market } = context;
  const settings = referralSettings(deps, context);
  if (decision === 'approve' && settings === null) return err({ code: 'marketing.unavailable' });
  return deps.unitOfWork.run<ReferralDetails, MarketingFailure>(market, async () => {
    const before = await deps.referrals.find(market, id.value);
    if (before === null) return err({ code: 'marketing.not-found' });
    if (before.version !== version.value) return err({ code: 'marketing.changed' });
    const allowed = decision === 'approve' ? before.status === 'HELD' : canReject(before.status);
    if (!allowed) return err({ code: 'marketing.invalid-state' });
    // The hourly check compares a held one again; approving relies on it, so it must have run.
    if (decision === 'approve') {
      const oldest = deps.clock.now().subtract({ hours: REFERRAL_CHECK_FRESH_HOURS });
      const { countedAt } = before;
      if (countedAt === null || countedAt.epochMilliseconds < oldest.epochMilliseconds) {
        return err({ code: 'marketing.unavailable' });
      }
    }
    const details = await detailsOf(deps, context, before);
    let proof: ConsumedStepUp | null = null;
    if (decision === 'approve') {
      const spent = await spendProof(deps, context, MARKETING_SELLER_REFERRAL_APPROVE_STEP_UP);
      if (!spent.ok) return spent;
      proof = spent.value;
    }
    const { next, outcome } =
      reason === undefined
        ? await reachReferral(deps, context, before, details.terms, settings!.timeZone, accountId)
        : await rejected(deps, context, before, reason, accountId);
    // Another reward took the same place of the year, or someone decided first: read it again.
    if (outcome !== 'updated') return err({ code: 'marketing.changed' });
    await deps.audit.record(
      context,
      SellerReferralDecided.entry(next.id, {
        before: { status: auditReferralOf(before).status },
        after: {
          ...auditReferralOf(next),
          stepUpSessionId: proof?.sessionId ?? null,
          stepUpVerifiedAt: proof?.verifiedAt ?? null,
        },
      }),
    );
    return ok({ referral: next, terms: details.terms });
  });
}

async function rejected(
  deps: SellerReferralDependencies,
  context: CallContext,
  before: SellerReferral,
  rejectReason: ReferralRejectReason,
  accountId: Id<'Account'>,
) {
  const next: SellerReferral = {
    ...before,
    status: 'REJECTED',
    identityHolds: [],
    rejectReason,
    referrerReward: null,
    decidedAt: deps.clock.now(),
    decidedByAccountId: accountId,
    version: before.version + 1,
  };
  return { next, outcome: await deps.referrals.update(context.market, next) };
}
