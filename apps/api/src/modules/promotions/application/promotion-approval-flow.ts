import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import {
  auditCode,
  PromotionApprovalDeclined,
  PromotionApprovalRequested,
  PromotionApproved,
} from '../domain/audit';
import {
  needsSecondAdmin,
  personWorthOf,
  type PromotionApprovalRecord,
} from '../domain/person-worth';
import type { PromotionDraft, PromotionRecord, PromotionStatus } from '../domain/promotion';
import { adminAccountId } from './caller';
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
// manual group) waits for a second admin: PENDING_APPROVAL, and an entry in `promotion_approvals`.
// Every change while it waits makes a new entry, so an entry, and the two-step code given for it,
// stand for exactly the promotion the second admin read.

/** The most one buyer may get without a second admin. A Market without gift limits allows none. */
const limitOf = (settings: PromotionsSettings): bigint =>
  settings.giftLimits?.perCustomerMonthlyMinor ?? 0n;

/** The status of the platform's promotion after an admin made (`before` null) or changed it. */
export function statusAfterAdminWrite(
  settings: PromotionsSettings,
  before: PromotionRecord | null,
  after: PromotionDraft,
): PromotionStatus {
  const isWaiting = before?.status === 'PENDING_APPROVAL';
  if (needsSecondAdmin(isWaiting ? null : before, after, limitOf(settings))) {
    return 'PENDING_APPROVAL';
  }
  return before === null || isWaiting ? 'ACTIVE' : before.status;
}

/** Keeps the entries in step with what was just stored, in the unit that stored it. */
export async function recordSecondAdminWait(
  deps: PromotionsDependencies,
  context: CallContext,
  settings: PromotionsSettings,
  before: PromotionRecord | null,
  after: PromotionRecord,
  requestedBy: Id<'Account'>,
  now: Temporal.Instant,
): Promise<void> {
  if (before?.status === 'PENDING_APPROVAL') {
    await deps.promotionApprovals.replaceOpen(context.market, after.id, now);
  }
  if (after.status !== 'PENDING_APPROVAL') return;
  const worthMinor = personWorthOf(after);
  // A platform promotion always has a budget (checkDraft), which bounds the worth.
  if (worthMinor === null) throw new Error('A platform promotion without a budget cannot wait.');
  const entry: PromotionApprovalRecord = {
    id: deps.ids.next<'PromotionApproval'>(),
    promotionId: after.id,
    worthMinor,
    limitMinor: limitOf(settings),
    currency: after.currency,
    status: 'PENDING',
    requestedBy,
    requestedAt: now,
    decidedBy: null,
    decidedAt: null,
  };
  await deps.promotionApprovals.insert(context.market, entry);
  await deps.audit.record(
    context,
    PromotionApprovalRequested.entry(after.id, {
      after: {
        approvalId: entry.id,
        worthForOneBuyer: auditMoney(entry.worthMinor, entry.currency)!,
        limit: auditMoney(entry.limitMinor, entry.currency)!,
      },
    }),
  );
}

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
  if (entry?.id !== id || promotion.status !== 'PENDING_APPROVAL') {
    return err({ code: 'promotions.invalid-state' });
  }
  const asked = await deps.promotionApprovals.requestersSinceApproval(context.market, promotion.id);
  if (asked.includes(adminId)) return err({ code: 'promotions.approver-is-requester' });
  return ok({ entry, promotion });
}

/**
 * A second admin approves the promotion as it stands, and it is live (from its start). Always needs a
 * fresh two-step code for this one entry, and nobody who changed the promotion since it was approved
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
    await deps.promotionApprovals.decide(market, id, 'APPROVED', adminId, now);
    await deps.promotions.update(market, { ...promotion, status: 'ACTIVE', updatedAt: now });
    await deps.audit.record(
      context,
      PromotionApproved.entry(promotion.id, {
        before: { status: auditCode(promotion.status) },
        after: {
          status: 'active',
          approvalId: id,
          requestedBy: entry.requestedBy,
          worthForOneBuyer: auditMoney(entry.worthMinor, entry.currency)!,
          stepUpSessionId: proof.value.sessionId,
          stepUpVerifiedAt: proof.value.verifiedAt,
        },
      }),
    );
    return ok({ promotionId: promotion.id, status: 'ACTIVE' });
  });
}

/** A second admin declines the promotion: it is stopped for good. */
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
    await deps.promotionApprovals.decide(context.market, id, 'DECLINED', adminId, now);
    await deps.promotions.update(context.market, {
      ...promotion,
      status: 'REJECTED',
      priorApproved: false,
      updatedAt: now,
    });
    await deps.audit.record(
      context,
      PromotionApprovalDeclined.entry(promotion.id, {
        before: { status: auditCode(promotion.status) },
        after: { status: 'rejected', approvalId: id, requestedBy: entry.requestedBy },
      }),
    );
    return ok({ promotionId: promotion.id, status: 'REJECTED' });
  });
}
