import { err, ok, parseId, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import {
  auditCode,
  PromotionApprovalDeclined,
  PromotionApprovalRequested,
  PromotionApproved,
  PromotionBudgetChanged,
} from '../domain/audit';
import {
  countedWorthOf,
  givesMore,
  mayGiveMore,
  isAboveLimits,
  personTotalOf,
  personWorthOf,
  worksLikeGift,
  type PersonLimits,
  type PersonWorth,
  type PromotionApprovalRecord,
} from '../domain/person-worth';
import type { PromotionDraft, PromotionRecord, PromotionStatus } from '../domain/promotion';
import { adminAccountId } from './caller';
import { sellerTermsChanged, withdrawOptIns } from './co-funding-consent';
import type { PromotionsFailure } from './failures';
import { activeSettings, isStillActive } from './market-switch';
import type { PromotionsSettings } from './ports/promotions-policy';
import type { PromotionsDependencies } from './promotions-dependencies';
import {
  couponApprovalSubject,
  secondAdminRefusal,
  spendCouponApprovalProof,
} from './second-admin';
import { auditMoney, locked } from './shared';

// A platform promotion that can give one buyer more than a gift coupon may (a code, or an offer for a
// manual group) waits for a second admin: an entry in `promotion_approvals`. One that nobody could use
// yet waits itself (PENDING_APPROVAL). One that ran already is never stopped by a raise, because buyers
// hold its codes: a larger budget waits in the entry, and any other raise is refused.
// Every change while it waits makes a new entry, so an entry, and the two-step code given for it,
// stand for exactly what the second admin read.

/** What may be given without a second admin. A Market without gift limits allows nothing. */
const limitsOf = (settings: PromotionsSettings): PersonLimits => ({
  one: settings.giftLimits?.perCustomerMonthlyMinor ?? 0n,
  together: settings.giftLimits?.monthlyPerStaffMinor ?? 0n,
});

/** Nobody can have used it with real money: it is new, it waits, or it is a running test. */
export const canStillWait = (before: PromotionRecord | null): boolean =>
  before === null ||
  before.status === 'PENDING_APPROVAL' ||
  (before.testMode && before.status === 'ACTIVE');

/**
 * What the platform's promotion can give one buyer, when an admin's write needs a second admin; null
 * when it does not. Counts under a lock on the admin who made it, so that two promotions made at once
 * cannot each miss the other.
 */
export async function worthToApprove(
  deps: PromotionsDependencies,
  context: CallContext,
  settings: PromotionsSettings,
  before: PromotionRecord | null,
  after: PromotionDraft,
  madeBy: Id<'Account'>,
  now: Temporal.Instant,
): Promise<PersonWorth | null> {
  const { market } = context;
  const own = personWorthOf(after);
  if (own === 0n) return null;
  const running = before === null || canStillWait(before) ? null : before;
  // One that ended may be out of this month's sum: run again, it counts again.
  const revived =
    running !== null &&
    running.endsAt !== null &&
    Temporal.Instant.compare(running.endsAt, now) <= 0 &&
    (after.endsAt === null || Temporal.Instant.compare(after.endsAt, now) > 0);
  if (running !== null && !revived && !mayGiveMore(running, after)) return null;
  // A platform promotion always has a budget (checkDraft), which bounds the worth.
  if (own === null) throw new Error('A platform promotion without a budget cannot be weighed.');

  const limits = limitsOf(settings);
  await deps.promotionApprovals.lockMaker(market, madeBy, now);
  // Every type that works like a gift is used in orders; a cashback, given as credits, never does.
  const buyers =
    running === null
      ? []
      : ((await deps.redemptions.usesByCustomer(market, [running.id])).get(running.id) ?? []);
  const worthMinor = personTotalOf(after, buyers) ?? own;
  if (running !== null && !givesMore(running, after, buyers)) {
    // Above the limit of one already, so a second admin approved it, or it is older than the limit.
    if (!revived || worthMinor > limits.one) return null;
  }
  const monthStart = now
    .toZonedDateTimeISO(settings.timeZone)
    .with({ day: 1 })
    .startOfDay()
    .toInstant();
  const made = await deps.promotions.listGivenAlone(market, madeBy, monthStart);
  const others = made.filter((promotion) => promotion.id !== before?.id);
  const used = await deps.redemptions.usesByCustomer(
    market,
    // Only what counts for less than the limit of one can count for more by what was received.
    others
      .filter((promotion) => (personWorthOf(promotion) ?? limits.one) < limits.one)
      .map((promotion) => promotion.id),
  );
  const togetherMinor = others.reduce(
    (sum, other) => sum + countedWorthOf(other, used.get(other.id) ?? [], limits.one),
    worthMinor,
  );
  const worth = { worthMinor, togetherMinor };
  return isAboveLimits(worth, limits) ? worth : null;
}

/**
 * What of a platform promotion that works like a gift is fixed once it ran: a test or another audience
 * would take what it gave already out of the count.
 */
export function fixedOnceRun(
  before: PromotionRecord,
  after: PromotionDraft,
): readonly { path: string; code: string }[] {
  if (before.ownerSellerId !== null || canStillWait(before) || before.testMode) return [];
  if (!worksLikeGift(before)) return [];
  const fixed: { path: string; code: string }[] = [];
  if (after.testMode) fixed.push({ path: 'testMode', code: 'immutable' });
  if (
    before.segmentKind === 'MANUAL_GROUP' &&
    (after.segmentKind !== 'MANUAL_GROUP' || after.segmentGroupId !== before.segmentGroupId)
  ) {
    fixed.push({ path: 'segment', code: 'immutable' });
  }
  return fixed;
}

/** The status of a promotion that {@link canStillWait} after an admin wrote it. */
export const statusAfterAdminWrite = (toApprove: PersonWorth | null): PromotionStatus =>
  toApprove === null ? 'ACTIVE' : 'PENDING_APPROVAL';

/**
 * Keeps the entries in step with what an admin just wrote, in the same unit: the one that waited is
 * closed, and a new one is made when there is something to approve.
 */
export async function recordSecondAdminWait(
  deps: PromotionsDependencies,
  context: CallContext,
  settings: PromotionsSettings,
  promotion: PromotionRecord,
  toApprove: PersonWorth | null,
  raisedBudgetMinor: bigint | null,
  requestedBy: Id<'Account'>,
  now: Temporal.Instant,
): Promise<void> {
  const { market } = context;
  const open = await deps.promotionApprovals.openOf(market, promotion.id);
  // The clock was read before the lock, so the entry may be a moment younger.
  const at = open === null ? now : notBefore(now, open.requestedAt);
  if (open !== null) await deps.promotionApprovals.replaceOpen(market, promotion.id, at);
  if (toApprove === null) return;
  const limits = limitsOf(settings);
  const { currency } = promotion;
  const entry: PromotionApprovalRecord = {
    id: deps.ids.next<'PromotionApproval'>(),
    promotionId: promotion.id,
    ...toApprove,
    limitMinor: limits.one,
    togetherLimitMinor: limits.together,
    raisedBudgetMinor,
    currency,
    status: 'PENDING',
    requestedBy,
    requestedAt: at,
    decidedBy: null,
    decidedAt: null,
  };
  await deps.promotionApprovals.insert(market, entry);
  await deps.audit.record(
    context,
    PromotionApprovalRequested.entry(promotion.id, {
      after: {
        approvalId: entry.id,
        worthForOneBuyer: auditMoney(entry.worthMinor, currency)!,
        limit: auditMoney(entry.limitMinor, currency)!,
        worthTogether: auditMoney(entry.togetherMinor, currency)!,
        limitTogether: auditMoney(entry.togetherLimitMinor, currency)!,
        raisedBudget: auditMoney(raisedBudgetMinor, currency),
      },
    }),
  );
}

const notBefore = (now: Temporal.Instant, other: Temporal.Instant): Temporal.Instant =>
  Temporal.Instant.compare(now, other) < 0 ? other : now;

export interface DecidedPromotion {
  readonly promotionId: Id<'Promotion'>;
  readonly status: PromotionStatus;
}

function approvalIdOf(raw: unknown): Id<'PromotionApproval'> | null {
  const parsed = typeof raw === 'string' ? parseId<'PromotionApproval'>(raw) : null;
  return parsed !== null && parsed.ok ? parsed.value : null;
}

const INVALID_ID: PromotionsFailure = {
  code: 'validation.failed',
  fields: [{ path: 'approvalId', code: 'value' }],
};

/** The waiting entry and its promotion, locked, if this admin may decide on it. */
async function decidable(
  deps: PromotionsDependencies,
  context: CallContext,
  adminId: Id<'Account'>,
  id: Id<'PromotionApproval'>,
): Promise<
  Result<{ entry: PromotionApprovalRecord; promotion: PromotionRecord }, PromotionsFailure>
> {
  const seen = await deps.promotionApprovals.find(context.market, id);
  if (seen === null) return err({ code: 'promotions.not-found' });
  const lock = await locked(() => deps.promotions.findForUpdate(context.market, seen.promotionId));
  if (!lock.ok) return lock;
  const promotion = lock.value;
  if (promotion === null) return err({ code: 'promotions.not-found' });
  // Read again under the lock: decided or changed since is not decided on.
  const entry = await deps.promotionApprovals.openOf(context.market, promotion.id);
  if (entry?.id !== id) {
    return err({ code: 'promotions.invalid-state' });
  }
  const asked = await deps.promotionApprovals.requestersSinceApproval(context.market, promotion.id);
  if (asked.includes(adminId)) return err({ code: 'promotions.approver-is-requester' });
  return ok({ entry, promotion });
}

/**
 * A second admin approves the promotion as it stands, and it is live (from its start), or the larger
 * budget of one that runs already, whose state then stays. Always needs a
 * fresh two-step code for this one entry, and nobody who asked for an approval since it was approved
 * last may give it.
 */
export async function approvePromotion(
  deps: PromotionsDependencies,
  context: CallContext,
  input: { readonly approvalId?: unknown },
): Promise<Result<DecidedPromotion, PromotionsFailure>> {
  const adminId = adminAccountId(context);
  if (adminId === null) return err({ code: 'access.denied' });
  const switched = await activeSettings(deps, context);
  if (!switched.ok) return switched;
  const id = approvalIdOf(input?.approvalId);
  if (id === null) return err(INVALID_ID);
  const { market } = context;

  // Who asked for an entry never changes, so the outside calls about it come before the unit.
  const seen = await deps.unitOfWork.run<PromotionApprovalRecord | null, PromotionsFailure>(
    market,
    async () => ok(await deps.promotionApprovals.find(market, id)),
    { readOnly: true },
  );
  if (!seen.ok) return seen;
  if (seen.value === null) return err({ code: 'promotions.not-found' });
  const notSecond = await secondAdminRefusal(deps, context, adminId, seen.value.requestedBy);
  const now = deps.clock.now();

  return deps.unitOfWork.run<DecidedPromotion, PromotionsFailure>(market, async () => {
    if (!(await isStillActive(deps, context))) return err({ code: 'promotions.disabled' });
    const found = await decidable(deps, context, adminId, id);
    if (!found.ok) return found;
    // After what is decided already or one's own, which say more.
    if (notSecond !== null) return err(notSecond);
    const { entry, promotion } = found.value;
    const proof = await spendCouponApprovalProof(
      deps,
      context,
      couponApprovalSubject('promotion', id, entry.worthMinor),
    );
    if (!proof.ok) return proof;
    await deps.promotionApprovals.decide(
      market,
      id,
      'APPROVED',
      adminId,
      notBefore(now, entry.requestedAt),
    );
    const after: PromotionRecord =
      entry.raisedBudgetMinor === null
        ? { ...promotion, status: 'ACTIVE', updatedAt: now }
        : { ...promotion, budgetMinor: entry.raisedBudgetMinor, updatedAt: now };
    await deps.promotions.update(market, after);
    if (entry.raisedBudgetMinor !== null) {
      // A larger budget on a co-funded campaign widens what the opted-in sellers share in.
      if (sellerTermsChanged(promotion, after)) {
        await withdrawOptIns(deps, context, promotion.id, now, adminId);
      }
      await deps.audit.record(
        context,
        PromotionBudgetChanged.entry(promotion.id, {
          before: { budget: auditMoney(promotion.budgetMinor, promotion.currency) },
          after: {
            budget: auditMoney(after.budgetMinor, after.currency),
            stepUpSessionId: proof.value.sessionId,
            stepUpVerifiedAt: proof.value.verifiedAt,
          },
        }),
      );
    }
    await deps.audit.record(
      context,
      PromotionApproved.entry(promotion.id, {
        before: { status: auditCode(promotion.status) },
        after: {
          status: auditCode(after.status),
          approvalId: id,
          requestedBy: entry.requestedBy,
          worthForOneBuyer: auditMoney(entry.worthMinor, entry.currency)!,
          stepUpSessionId: proof.value.sessionId,
          stepUpVerifiedAt: proof.value.verifiedAt,
        },
      }),
    );
    return ok({ promotionId: promotion.id, status: after.status });
  });
}

/**
 * A second admin declines: a promotion that waited is stopped for good, and one that runs keeps the
 * budget it has.
 */
export async function declinePromotion(
  deps: PromotionsDependencies,
  context: CallContext,
  input: { readonly approvalId?: unknown },
): Promise<Result<DecidedPromotion, PromotionsFailure>> {
  const adminId = adminAccountId(context);
  if (adminId === null) return err({ code: 'access.denied' });
  const id = approvalIdOf(input?.approvalId);
  if (id === null) return err(INVALID_ID);
  const now = deps.clock.now();

  return deps.unitOfWork.run<DecidedPromotion, PromotionsFailure>(context.market, async () => {
    const found = await decidable(deps, context, adminId, id);
    if (!found.ok) return found;
    const { entry, promotion } = found.value;
    await deps.promotionApprovals.decide(
      context.market,
      id,
      'DECLINED',
      adminId,
      notBefore(now, entry.requestedAt),
    );
    const status = entry.raisedBudgetMinor === null ? 'REJECTED' : promotion.status;
    if (entry.raisedBudgetMinor === null) {
      await deps.promotions.update(context.market, {
        ...promotion,
        status,
        priorApproved: false,
        updatedAt: now,
      });
    }
    await deps.audit.record(
      context,
      PromotionApprovalDeclined.entry(promotion.id, {
        before: { status: auditCode(promotion.status) },
        after: { status: auditCode(status), approvalId: id, requestedBy: entry.requestedBy },
      }),
    );
    return ok({ promotionId: promotion.id, status });
  });
}
