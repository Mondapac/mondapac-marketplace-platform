import { err, ok, parseId, parseMinorUnits, Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import {
  auditCode,
  CoFundingOptInChanged,
  PromotionBudgetChanged,
  PromotionCreated,
  PromotionEdited,
  PromotionPaused,
  PromotionResumed,
} from '../domain/audit';
import { GOODS_FIELDS, GOODS_TARGETS } from '../domain/goods-target';
import { sameHours } from '../domain/promotion-hours';
import {
  approvalReason,
  approvalRewardOf,
  checkDraft,
  countsTowardSellerCap,
  instantOf,
  isCreditType,
  needsFreshSecondFactor,
  parseDraft,
  withMarketDefaults,
  type ApprovalReason,
  type Owner,
  type PromotionRecord,
} from '../domain/promotion';
import { samePackDate } from '../domain/pack-date';
import { adminAccountId, sellerCaller } from './caller';
import type { PromotionsFailure } from './failures';
import { collectionIssues } from './goods-facts';
import { giftIssues } from './gift-product';
import { hoursOf, packZoneOf } from './hours';
import { activeSettings, isStillActive } from './market-switch';
import { recordSecondAdminWait, statusAfterAdminWrite } from './promotion-approval-flow';
import type { PromotionsDependencies } from './promotions-dependencies';
import { auditMoney, auditTerms, locked, spendPlatformFundingProof } from './shared';

// Create, edit, pause, resume and budget change of promotions (promotions package T1). An admin
// works on the platform's promotions (and may pause any); a seller works on its own. Every write
// refuses an acting-as session, needs the Market switch on, and is audited. A fresh two-step proof
// is spent inside the unit that saves the change, so it serves that one change only.

export type Actor = 'admin' | 'seller';

const DAY_MS = 86_400_000;

interface Caller {
  readonly accountId: Id<'Account'>;
  readonly owner: Owner;
}

function callerOf(context: CallContext, as: Actor): Caller | null {
  if (as === 'admin') {
    const accountId = adminAccountId(context);
    return accountId === null ? null : { accountId, owner: { kind: 'platform' } };
  }
  const seller = sellerCaller(context);
  return seller === null
    ? null
    : { accountId: seller.accountId, owner: { kind: 'seller', sellerId: seller.sellerId } };
}

const ownerSellerOf = (owner: Owner): Id<'Seller'> | null =>
  owner.kind === 'seller' ? owner.sellerId : null;

/** `after` is larger than `before`, where null is "no limit" (the largest). */
const widerMax = (before: bigint | null, after: bigint | null): boolean =>
  before !== null && (after === null || after > before);

/**
 * Whether an edit changes what a seller agreed to when it opted in to a co-funded campaign: other
 * terms (reward, split, goods, sellers, hours) or a wider exposure (a longer or earlier-starting run,
 * a higher cap, per-order limit or budget, a lower minimum spend, combining with other offers, test
 * mode ending, no commission limit any more).
 * A narrowing edit keeps the opt-ins.
 */
function sellerTermsChanged(before: PromotionRecord, after: PromotionRecord): boolean {
  if (before.funding !== 'CO_FUNDED') return false;
  const sameReward =
    before.reward.kind === after.reward.kind &&
    (before.reward.kind === 'PERCENT'
      ? before.reward.bps === (after.reward as { bps: number }).bps
      : before.reward.amount === (after.reward as { amount: bigint }).amount);
  const sameIds = (a: readonly string[], b: readonly string[]) =>
    a.length === b.length && a.every((value) => b.includes(value));
  // No end is the longest run; no minimum spend is the lowest.
  const laterEnd =
    before.endsAt !== null &&
    (after.endsAt === null || Temporal.Instant.compare(after.endsAt, before.endsAt) > 0);
  const lowerMinSpend = (before.minSpendMinor ?? 0n) > (after.minSpendMinor ?? 0n);
  return (
    !sameReward ||
    before.platformSplitBps !== after.platformSplitBps ||
    GOODS_TARGETS.some((kind) => !sameIds(before[GOODS_FIELDS[kind]], after[GOODS_FIELDS[kind]])) ||
    !sameIds(before.sellerIds, after.sellerIds) ||
    laterEnd ||
    // Other hours are other orders: a quiet evening is not a Saturday morning.
    !sameHours(before.hours, after.hours) ||
    Temporal.Instant.compare(after.startsAt, before.startsAt) < 0 ||
    widerMax(before.capMinor, after.capMinor) ||
    widerMax(before.maxPerOrderMinor, after.maxPerOrderMinor) ||
    widerMax(before.budgetMinor, after.budgetMinor) ||
    lowerMinSpend ||
    (!before.combinable && after.combinable) ||
    // A seller that joined a test, which gives no buyer money off, did not agree to the real thing.
    (before.testMode && !after.testMode) ||
    // Without the commission limit a sale can cost the seller more than its preview said.
    (!before.specialCampaign && after.specialCampaign)
  );
}

/** Withdraws every live opt-in of the promotion, one audit row per seller; they must opt in again. */
async function withdrawOptIns(
  deps: PromotionsDependencies,
  context: CallContext,
  promotionId: Id<'Promotion'>,
  now: Temporal.Instant,
  by: Id<'Account'>,
): Promise<void> {
  const withdrawn = await deps.optIns.withdrawAll(context.market, promotionId, now, by);
  for (const sellerId of withdrawn) {
    await deps.audit.record(
      context,
      CoFundingOptInChanged.entry(promotionId, {
        before: { optedIn: true },
        after: { optedIn: false, sellerId, termsUpdatedAt: null },
      }),
    );
  }
}

const invalid = (fields: readonly { path: string; code: string }[]): PromotionsFailure => ({
  code: 'validation.failed',
  fields,
});

/** A near-expiry sale is on its seller's own clock. */
const PACK_ZONE = { path: 'flash.timeZone', code: 'not-allowed' } as const;

/** Whole days since the seller became active, or null when that is not known. */
export async function sellerActiveDays(
  deps: PromotionsDependencies,
  context: CallContext,
  owner: Owner,
  now: Temporal.Instant,
): Promise<number | null | 'platform'> {
  if (owner.kind !== 'seller') return 'platform';
  const since = await deps.sellerActivity.activeSince(context, owner.sellerId);
  if (since === null) return null;
  return Math.max(0, Math.floor((now.epochMilliseconds - since.epochMilliseconds) / DAY_MS));
}

/** An id from a request; a malformed one is a validation failure, never an unknown. */
function promotionIdOf(raw: unknown): Id<'Promotion'> | null {
  const parsed = typeof raw === 'string' ? parseId<'Promotion'>(raw) : null;
  return parsed !== null && parsed.ok ? parsed.value : null;
}

/** What a promotion has spent; a wallet-credit promotion's is the credits it reserved or paid. */
async function spentOf(
  deps: PromotionsDependencies,
  context: CallContext,
  promotion: PromotionRecord,
): Promise<bigint> {
  if (isCreditType(promotion.type)) {
    return deps.credits.reservedTotal(context.market, promotion.id);
  }
  const usage = await deps.promotions.usageOf(context.market, [promotion.id]);
  return usage.get(promotion.id)?.spentMinor ?? 0n;
}

/**
 * A seller's exclusive perk made without a start begins when it is made: its form asks for a name, a
 * reward and an end only. Every other promotion, and every edit, must name its start, so that nobody
 * puts one live at once by forgetting the date.
 */
function withPerkStart(input: unknown, as: Actor, now: Temporal.Instant): unknown {
  if (as !== 'seller' || typeof input !== 'object' || input === null) return input;
  const { startsAt, segment } = input as { startsAt?: unknown; segment?: unknown };
  const kind =
    typeof segment === 'object' && segment !== null
      ? (segment as { kind?: unknown }).kind
      : undefined;
  return startsAt === undefined && kind === 'SELLER_EXCLUSIVE'
    ? { ...input, startsAt: now.toString() }
    : input;
}

export async function createPromotion(
  deps: PromotionsDependencies,
  context: CallContext,
  input: unknown,
  as: Actor,
): Promise<Result<PromotionRecord, PromotionsFailure>> {
  const caller = callerOf(context, as);
  if (caller === null) return err({ code: 'access.denied' });
  const switched = await activeSettings(deps, context);
  if (!switched.ok) return switched;
  const settings = switched.value;

  const parsed = parseDraft(withPerkStart(input, as, deps.clock.now()));
  if (!parsed.ok) return err(invalid(parsed.error));
  // The buyer referral reward has its own terms, cost check and versions (referral-program-flow).
  if (parsed.value.type === 'REFERRAL') {
    return err(invalid([{ path: 'type', code: 'not-allowed' }]));
  }
  const draft = withMarketDefaults(parsed.value, settings.rules);
  const issues = checkDraft(draft, caller.owner, settings.rules);
  if (issues.length > 0) return err(invalid(issues));
  const collections = await collectionIssues(deps, context, draft);
  if (collections === null) return err({ code: 'promotions.unavailable' });
  if (collections.length > 0) return err(invalid(collections));
  const gift = await giftIssues(deps, context, caller.owner, draft);
  if (gift === null) return err({ code: 'promotions.unavailable' });
  if (gift.length > 0) return err(invalid(gift));
  const hours = await hoursOf(deps, context, caller.owner, settings, draft);
  if (hours === 'unavailable') return err({ code: 'promotions.unavailable' });
  const packZone = await packZoneOf(deps, context, caller.owner, settings, draft);
  if (packZone === 'unavailable') return err({ code: 'promotions.unavailable' });
  if (packZone !== null && draft.flashTimeZone !== packZone) return err(invalid([PACK_ZONE]));

  const now = deps.clock.now();
  // Asked of sellers before any unit opens (no outside call inside a unit).
  const days = await sellerActiveDays(deps, context, caller.owner, now);
  const reason: ApprovalReason | null =
    days === 'platform'
      ? null
      : approvalReason({ sellerActiveDays: days, reward: approvalRewardOf(draft) }, settings.rules);

  return deps.unitOfWork.run<PromotionRecord, PromotionsFailure>(context.market, async () => {
    if (!(await isStillActive(deps, context))) return err({ code: 'promotions.disabled' });
    const sellerOwner = ownerSellerOf(caller.owner);
    // A new promotion counts from the day it is made (it is pending or live).
    if (
      sellerOwner !== null &&
      (await deps.promotions.countCounting(context.market, sellerOwner, now)) >=
        settings.maxActivePromotionsPerSeller
    ) {
      return err({ code: 'promotions.too-many-active' });
    }
    let proof: { sessionId: Id<'Session'>; verifiedAt: Temporal.Instant } | null = null;
    if (as === 'admin' && needsFreshSecondFactor(null, draft, settings.rules)) {
      const spent = await spendPlatformFundingProof(deps, context);
      if (!spent.ok) return spent;
      proof = spent.value;
    }
    const record: PromotionRecord = {
      ...draft,
      hours,
      id: deps.ids.next<'Promotion'>(),
      status:
        as === 'admin'
          ? statusAfterAdminWrite(settings, null, draft)
          : reason === null
            ? 'ACTIVE'
            : 'PENDING_APPROVAL',
      ownerSellerId: ownerSellerOf(caller.owner),
      currency: settings.currency,
      // An admin made the platform's promotion; a seller's waits for (or gets) a review.
      priorApproved: as === 'admin',
      pausedBy: null,
      createdByAccountId: caller.accountId,
      createdAt: now,
      updatedAt: now,
    };
    // One code per order: a public code cannot be the text of a generated code.
    if (
      record.code !== null &&
      deps.codeCrypto.available &&
      (await deps.batchCodes.find(context.market, deps.codeCrypto.hash(record.code))) !== null
    ) {
      return err({ code: 'promotions.code-taken' });
    }
    if ((await deps.promotions.insert(context.market, record)) === 'duplicate-code') {
      return err({ code: 'promotions.code-taken' });
    }
    const sellerId = ownerSellerOf(caller.owner);
    if (sellerId !== null) {
      // Every seller promotion enters the admin review queue: before it goes live when it needs
      // approval, afterwards when it went live at once.
      await deps.reviews.open(context.market, {
        id: deps.ids.next<'PromotionReview'>(),
        promotionId: record.id,
        sellerId,
        reason: reason ?? 'POST_REVIEW',
        status: 'OPEN',
        openedAt: now,
        decidedAt: null,
        rejection: null,
      });
    }
    await deps.audit.record(
      context,
      PromotionCreated.entry(record.id, {
        after: {
          ...auditTerms(record),
          stepUpSessionId: proof?.sessionId ?? null,
          stepUpVerifiedAt: proof?.verifiedAt ?? null,
        },
      }),
    );
    if (as === 'admin') {
      await recordSecondAdminWait(deps, context, settings, null, record, caller.accountId, now);
    }
    return ok(record);
  });
}

export async function editPromotion(
  deps: PromotionsDependencies,
  context: CallContext,
  input: unknown,
  as: Actor,
): Promise<Result<PromotionRecord, PromotionsFailure>> {
  const caller = callerOf(context, as);
  if (caller === null) return err({ code: 'access.denied' });
  const switched = await activeSettings(deps, context);
  if (!switched.ok) return switched;
  const settings = switched.value;

  const body = (typeof input === 'object' && input !== null ? input : {}) as Record<
    string,
    unknown
  >;
  const id = promotionIdOf(body.promotionId);
  if (id === null) return err(invalid([{ path: 'promotionId', code: 'value' }]));
  const draftInput: Record<string, unknown> = { ...body };
  delete draftInput.promotionId;
  // The version the form was filled from: a promotion somebody changed since is not
  // overwritten (the whole definition is sent, so a stale form would undo the other change).
  let expected: Temporal.Instant | null = null;
  if (body.expectedUpdatedAt !== undefined) {
    expected = instantOf(body.expectedUpdatedAt);
    if (expected === null) return err(invalid([{ path: 'expectedUpdatedAt', code: 'value' }]));
  }
  delete draftInput.expectedUpdatedAt;
  const parsed = parseDraft(draftInput);
  if (!parsed.ok) return err(invalid(parsed.error));
  const draft = withMarketDefaults(parsed.value, settings.rules);
  const issues = checkDraft(draft, caller.owner, settings.rules);
  if (issues.length > 0) return err(invalid(issues));
  const collections = await collectionIssues(deps, context, draft);
  if (collections === null) return err({ code: 'promotions.unavailable' });
  if (collections.length > 0) return err(invalid(collections));
  const gift = await giftIssues(deps, context, caller.owner, draft);
  if (gift === null) return err({ code: 'promotions.unavailable' });
  if (gift.length > 0) return err(invalid(gift));
  const hours = await hoursOf(deps, context, caller.owner, settings, draft);
  if (hours === 'unavailable') return err({ code: 'promotions.unavailable' });
  const packZone = await packZoneOf(deps, context, caller.owner, settings, draft);
  if (packZone === 'unavailable') return err({ code: 'promotions.unavailable' });

  const now = deps.clock.now();
  const days = await sellerActiveDays(deps, context, caller.owner, now);
  const reason: ApprovalReason | null =
    days === 'platform'
      ? null
      : approvalReason({ sellerActiveDays: days, reward: approvalRewardOf(draft) }, settings.rules);

  return deps.unitOfWork.run<PromotionRecord, PromotionsFailure>(context.market, async () => {
    if (!(await isStillActive(deps, context))) return err({ code: 'promotions.disabled' });
    const lock = await locked(() => deps.promotions.findForUpdate(context.market, id));
    if (!lock.ok) return lock;
    const before = lock.value;
    // Unknown and someone else's seller promotion are one answer.
    if (before === null) return err({ code: 'promotions.not-found' });
    if (caller.owner.kind === 'seller' && before.ownerSellerId !== caller.owner.sellerId) {
      return err({ code: 'promotions.not-found' });
    }
    // An admin edits the platform's promotions; a seller's are the seller's (an admin pauses or
    // rejects them, never rewrites them).
    if (caller.owner.kind === 'platform' && before.ownerSellerId !== null) {
      return err({ code: 'promotions.not-editable' });
    }
    if (
      before.status === 'REJECTED' ||
      before.type === 'REFERRAL' ||
      // Kept by the platform: an admin pauses it, and changes nothing of it.
      before.systemPurpose != null
    ) {
      return err({ code: 'promotions.not-editable' });
    }
    if (expected !== null && Temporal.Instant.compare(expected, before.updatedAt) !== 0) {
      return err({ code: 'promotions.invalid-state' });
    }
    // What a promotion is, who pays and its code never change.
    const frozen: { path: string; code: string }[] = [];
    if (draft.type !== before.type) frozen.push({ path: 'type', code: 'immutable' });
    if (draft.funding !== before.funding) frozen.push({ path: 'funding', code: 'immutable' });
    if (draft.code !== before.code) frozen.push({ path: 'code', code: 'immutable' });
    // Nor does the date on the pack: buyers were told it.
    if (!samePackDate(draft.packDate, before.packDate)) {
      frozen.push({ path: 'flash.packDate', code: 'immutable' });
    }
    if (frozen.length > 0) return err(invalid(frozen));
    // The clock it was made on stays good after the seller's own zone changed.
    if (
      packZone !== null &&
      draft.flashTimeZone !== packZone &&
      draft.flashTimeZone !== before.flashTimeZone
    ) {
      return err(invalid([PACK_ZONE]));
    }
    if (
      as === 'admin' &&
      draft.budgetMinor !== null &&
      draft.budgetMinor !== before.budgetMinor &&
      draft.budgetMinor < (await spentOf(deps, context, before))
    ) {
      return err(invalid([{ path: 'budgetMinor', code: 'below-spent' }]));
    }

    let proof: { sessionId: Id<'Session'>; verifiedAt: Temporal.Instant } | null = null;
    if (as === 'admin' && needsFreshSecondFactor(before, draft, settings.rules)) {
      const spent = await spendPlatformFundingProof(deps, context);
      if (!spent.ok) return spent;
      proof = spent.value;
    }
    // What an admin paused stays paused through a seller's edit: an edit that needs approval and a
    // second one that does not would otherwise put it on sale again without the admin.
    const heldByAdmin = before.status === 'PAUSED' && before.pausedBy === 'ADMIN';
    const status =
      as === 'admin'
        ? statusAfterAdminWrite(settings, before, draft)
        : heldByAdmin
          ? before.status
          : reason !== null
            ? 'PENDING_APPROVAL'
            : before.status === 'PENDING_APPROVAL'
              ? 'ACTIVE'
              : before.status;
    const after: PromotionRecord = {
      ...before,
      ...draft,
      hours,
      status,
      pausedBy: status === 'PAUSED' ? before.pausedBy : null,
      // A seller's change is a new thing to review; an admin's is already an admin's.
      priorApproved: as === 'admin' ? before.priorApproved : false,
      updatedAt: now,
    };
    // A promotion that goes (back) to counting against the seller's maximum must fit under it.
    if (
      before.ownerSellerId !== null &&
      !countsTowardSellerCap(before, now) &&
      countsTowardSellerCap(after, now) &&
      (await deps.promotions.countCounting(context.market, before.ownerSellerId, now)) >=
        settings.maxActivePromotionsPerSeller
    ) {
      return err({ code: 'promotions.too-many-active' });
    }
    await deps.promotions.update(context.market, after);
    if (sellerTermsChanged(before, after)) {
      await withdrawOptIns(deps, context, id, now, caller.accountId);
    }
    if (as === 'seller') {
      await deps.reviews.open(context.market, {
        id: deps.ids.next<'PromotionReview'>(),
        promotionId: id,
        sellerId: before.ownerSellerId!,
        reason: reason ?? 'POST_REVIEW',
        status: 'OPEN',
        openedAt: now,
        decidedAt: null,
        rejection: null,
      });
    }
    await deps.audit.record(
      context,
      PromotionEdited.entry(id, {
        before: auditTerms(before),
        after: {
          ...auditTerms(after),
          stepUpSessionId: proof?.sessionId ?? null,
          stepUpVerifiedAt: proof?.verifiedAt ?? null,
        },
      }),
    );
    if (as === 'admin') {
      await recordSecondAdminWait(deps, context, settings, before, after, caller.accountId, now);
    }
    return ok(after);
  });
}

/** Pause or resume: ACTIVE to PAUSED and back. Asking for the state a promotion is in changes nothing. */
export async function changePause(
  deps: PromotionsDependencies,
  context: CallContext,
  input: { readonly promotionId?: unknown },
  as: Actor,
  pause: boolean,
): Promise<Result<PromotionRecord, PromotionsFailure>> {
  const caller = callerOf(context, as);
  if (caller === null) return err({ code: 'access.denied' });
  const switched = await activeSettings(deps, context);
  if (!switched.ok) return switched;
  const settings = switched.value;
  const id = promotionIdOf(input?.promotionId);
  if (id === null) return err(invalid([{ path: 'promotionId', code: 'value' }]));
  const now = deps.clock.now();

  return deps.unitOfWork.run<PromotionRecord, PromotionsFailure>(context.market, async () => {
    if (!(await isStillActive(deps, context))) return err({ code: 'promotions.disabled' });
    const lock = await locked(() => deps.promotions.findForUpdate(context.market, id));
    if (!lock.ok) return lock;
    const before = lock.value;
    if (before === null) return err({ code: 'promotions.not-found' });
    // An admin may pause any promotion; a seller only its own, and resume only what it paused.
    if (caller.owner.kind === 'seller' && before.ownerSellerId !== caller.owner.sellerId) {
      return err({ code: 'promotions.not-found' });
    }
    // The referral reward is switched on its own page; a promotion older than that can be stopped here.
    if (
      before.type === 'REFERRAL' &&
      (!pause || (await deps.referralTerms.latest(context.market))?.promotionId === before.id)
    ) {
      return err({ code: 'promotions.not-editable' });
    }
    if (pause) {
      if (before.status === 'PAUSED') return ok(before);
      if (before.status !== 'ACTIVE') return err({ code: 'promotions.invalid-state' });
    } else {
      if (before.status === 'ACTIVE') return ok(before);
      if (before.status !== 'PAUSED') return err({ code: 'promotions.invalid-state' });
      // What an admin paused, a seller cannot lift.
      if (as === 'seller' && before.pausedBy !== 'SELLER') {
        return err({ code: 'promotions.invalid-state' });
      }
    }
    if (
      !pause &&
      before.ownerSellerId !== null &&
      countsTowardSellerCap({ ...before, status: 'ACTIVE' }, now) &&
      (await deps.promotions.countCounting(context.market, before.ownerSellerId, now)) >=
        settings.maxActivePromotionsPerSeller
    ) {
      return err({ code: 'promotions.too-many-active' });
    }
    const after: PromotionRecord = {
      ...before,
      status: pause ? 'PAUSED' : 'ACTIVE',
      pausedBy: pause ? (as === 'admin' ? 'ADMIN' : 'SELLER') : null,
      updatedAt: now,
    };
    await deps.promotions.update(context.market, after);
    await deps.audit.record(
      context,
      pause
        ? PromotionPaused.entry(id, {
            before: { status: auditCode(before.status) },
            after: { status: 'paused', pausedBy: auditCode(after.pausedBy!) },
          })
        : PromotionResumed.entry(id, {
            before: { status: auditCode(before.status) },
            after: { status: 'active' },
          }),
    );
    return ok(after);
  });
}

/** An admin sets the total budget of a platform promotion; above the threshold it needs a fresh code. */
export async function setBudget(
  deps: PromotionsDependencies,
  context: CallContext,
  input: { readonly promotionId?: unknown; readonly budgetMinor?: unknown },
): Promise<Result<PromotionRecord, PromotionsFailure>> {
  const adminId = adminAccountId(context);
  if (adminId === null) return err({ code: 'access.denied' });
  const switched = await activeSettings(deps, context);
  if (!switched.ok) return switched;
  const settings = switched.value;
  const id = promotionIdOf(input?.promotionId);
  const fields: { path: string; code: string }[] = [];
  if (id === null) fields.push({ path: 'promotionId', code: 'value' });
  const budget = parseMinorUnits(input?.budgetMinor);
  if (!budget.ok || budget.value < 1n) fields.push({ path: 'budgetMinor', code: 'value' });
  if (fields.length > 0 || id === null || !budget.ok) return err(invalid(fields));
  const now = deps.clock.now();

  return deps.unitOfWork.run<PromotionRecord, PromotionsFailure>(context.market, async () => {
    if (!(await isStillActive(deps, context))) return err({ code: 'promotions.disabled' });
    const lock = await locked(() => deps.promotions.findForUpdate(context.market, id));
    if (!lock.ok) return lock;
    const before = lock.value;
    if (before === null) return err({ code: 'promotions.not-found' });
    // A seller-funded promotion's budget is the seller's own to set.
    if (
      before.ownerSellerId !== null ||
      before.status === 'REJECTED' ||
      before.type === 'REFERRAL' ||
      before.systemPurpose != null
    ) {
      return err({ code: 'promotions.not-editable' });
    }
    if (before.budgetMinor === budget.value) return ok(before);
    if (budget.value < (await spentOf(deps, context, before))) {
      return err(invalid([{ path: 'budgetMinor', code: 'below-spent' }]));
    }
    const raised = { ...before, budgetMinor: budget.value };
    const status = statusAfterAdminWrite(settings, before, raised);
    const after: PromotionRecord = {
      ...raised,
      status,
      pausedBy: status === 'PAUSED' ? before.pausedBy : null,
      updatedAt: now,
    };
    let proof: { sessionId: Id<'Session'>; verifiedAt: Temporal.Instant } | null = null;
    if (needsFreshSecondFactor(before, after, settings.rules)) {
      const spent = await spendPlatformFundingProof(deps, context);
      if (!spent.ok) return spent;
      proof = spent.value;
    }
    await deps.promotions.update(context.market, after);
    // A larger budget on a co-funded campaign widens what the opted-in sellers share in.
    if (sellerTermsChanged(before, after)) {
      await withdrawOptIns(deps, context, id, now, adminId);
    }
    await deps.audit.record(
      context,
      PromotionBudgetChanged.entry(id, {
        before: { budget: auditMoney(before.budgetMinor, before.currency) },
        after: {
          budget: auditMoney(after.budgetMinor, after.currency),
          stepUpSessionId: proof?.sessionId ?? null,
          stepUpVerifiedAt: proof?.verifiedAt ?? null,
        },
      }),
    );
    await recordSecondAdminWait(deps, context, settings, before, after, adminId, now);
    return ok(after);
  });
}
