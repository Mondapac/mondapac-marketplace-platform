import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import { heldKeys } from '../../../platform/list-query';
import { apologyNoteOf, localMonthOf } from '../domain/apology';
import {
  GiftCouponApproved,
  GiftCouponDeclined,
  GiftCouponGiven,
  GiftCouponRequested,
  auditCode,
} from '../domain/audit';
import {
  GIFT_DECLINE_REASONS,
  giftOverLimitOf,
  giftWorthOf,
  perUseOf,
  type GiftCouponRecord,
  type GiftLimits,
} from '../domain/gift-coupon';
import {
  customerRefusal,
  isPlatformPaid,
  optionsOf,
  usedByAdminInMonth,
  type CouponOptions,
} from './apology-flow';
import { adminAccountId } from './caller';
import {
  couponRefusal,
  type CouponTerms,
  type CouponView,
  type CouponWish,
  couponWishOf,
  type GrantCouponInput,
  grantCouponInUnit,
  idOf,
  invalid,
  keptByCustomer,
} from './coupon-flow';
import type { PromotionsFailure } from './failures';
import { activeSettings, isStillActive } from './market-switch';
import type { PromotionsSettings } from './ports/promotions-policy';
import type { CouponListDependencies, PromotionsDependencies } from './promotions-dependencies';
import {
  couponApprovalSubject,
  secondAdminRefusal,
  spendCouponApprovalProof,
} from './second-admin';
import { locked } from './shared';

// Gift coupons and their limits (domain/gift-coupon.ts). The rules are those of an apology coupon
// (apology-flow.ts): the limits are counted under a lock, what waits counts too, and what is
// declined, or cancelled before its use, gives its amount back.

/** The most waiting gifts one answer shows; the total says when there are more. */
const PENDING_MAX = 100;

export interface GiveGiftCouponInput extends GrantCouponInput {
  /** For the admins only; needed when the gift is above a limit. */
  readonly note?: unknown;
}

export interface GiftCouponView {
  readonly gift: GiftCouponRecord;
  /** Null while it waits and when it was declined. */
  readonly coupon: CouponView | null;
}

type Wish = CouponWish & { readonly note: string | null };

function wishOf(input: GiveGiftCouponInput): Result<Wish, PromotionsFailure> {
  const wish = couponWishOf(input);
  if (!wish.ok) return wish;
  const note = apologyNoteOf(input?.note);
  if (!note.ok) return err(invalid('note', note.code));
  return ok({ ...wish.value, note: note.note });
}

/** The stored amount is the promotion's own when none was sent, so one left out is not compared. */
const isSameWish = (known: GiftCouponRecord, wish: Wish, adminId: Id<'Account'>): boolean =>
  known.requestedBy === adminId &&
  known.promotionId === wish.promotionId &&
  known.customerAccountId === wish.customerAccountId &&
  known.maxUses === wish.maxUses &&
  (wish.amountMinor === null || known.amountMinor === wish.amountMinor) &&
  known.note === wish.note &&
  (known.endsAt?.epochMilliseconds ?? null) === (wish.endsAt?.epochMilliseconds ?? null);

/** The coupon of a gift: worth what the gift was counted for, whatever the promotion says later. */
const termsOf = (
  gift: Pick<
    GiftCouponRecord,
    'id' | 'promotionId' | 'customerAccountId' | 'amountMinor' | 'capMinor' | 'maxUses' | 'endsAt'
  >,
): CouponTerms => ({
  promotionId: gift.promotionId,
  customerAccountId: gift.customerAccountId,
  source: 'GIFT',
  sourceRef: null,
  issueKey: `gift:${gift.id}`,
  maxUses: gift.maxUses,
  amountMinor: gift.amountMinor,
  capMinor: gift.capMinor,
  endsAt: gift.endsAt,
});

const auditOf = (
  gift: Pick<
    GiftCouponRecord,
    'promotionId' | 'customerAccountId' | 'maxUses' | 'valueMinor' | 'currency'
  >,
) => ({
  promotionId: gift.promotionId,
  customerAccountId: gift.customerAccountId,
  maxUses: gift.maxUses,
  value: { amount: gift.valueMinor, currency: gift.currency },
});

/** The Market's settings with its gift limits; without limits nothing can be given. */
async function openSettings(
  deps: PromotionsDependencies,
  context: CallContext,
): Promise<
  Result<{ readonly settings: PromotionsSettings; readonly limits: GiftLimits }, PromotionsFailure>
> {
  const switched = await activeSettings(deps, context);
  if (!switched.ok) return switched;
  const limits = switched.value.giftLimits;
  if (limits === null) return err({ code: 'promotions.unavailable' });
  return ok({ settings: switched.value, limits });
}

/** The answer to a repeated request: the same coupon, or that it still waits. Inside the caller's unit. */
async function repeated(
  deps: PromotionsDependencies,
  context: CallContext,
  settings: PromotionsSettings,
  gift: GiftCouponRecord,
): Promise<Result<GiftCouponView, PromotionsFailure>> {
  if (gift.couponId === null) return ok({ gift, coupon: null });
  // The same key gives the same coupon back: nothing is written.
  const coupon = await grantCouponInUnit(deps, context, settings, termsOf(gift), gift.requestedBy);
  return coupon.ok ? ok({ gift, coupon: coupon.value }) : coupon;
}

/** An admin gives a customer a gift coupon, or files it for a second admin when it passes a limit. */
export async function giveGiftCoupon(
  deps: PromotionsDependencies,
  context: CallContext,
  input: GiveGiftCouponInput,
): Promise<Result<GiftCouponView, PromotionsFailure>> {
  const adminId = adminAccountId(context);
  if (adminId === null) return err({ code: 'access.denied' });
  const open = await openSettings(deps, context);
  if (!open.ok) return open;
  const { settings, limits } = open.value;
  const read = wishOf(input);
  if (!read.ok) return read;
  const wish = read.value;
  const refused = await customerRefusal(deps, context, wish.customerAccountId);
  if (refused !== null) return err(refused);

  const now = deps.clock.now();
  const localMonth = localMonthOf(now, settings.timeZone);
  const { market } = context;
  const given = await deps.unitOfWork.run<GiftCouponView, PromotionsFailure>(market, async () => {
    if (!(await isStillActive(deps, context))) return err({ code: 'promotions.disabled' });
    await deps.gifts.lockLimits(
      market,
      { requestedBy: adminId, customerAccountId: wish.customerAccountId, localMonth },
      now,
    );
    const known = await deps.gifts.findByIssueKey(market, wish.issueKey);
    if (known !== null) {
      return isSameWish(known, wish, adminId)
        ? repeated(deps, context, settings, known)
        : err(invalid('issueKey', 'taken'));
    }
    // A coupon given under this very key before gifts had limits.
    if ((await deps.coupons.findByIssueKey(market, 'GIFT', wish.issueKey)) !== null) {
      return err(invalid('issueKey', 'taken'));
    }
    const promotion = await deps.promotions.find(market, wish.promotionId);
    if (promotion === null) return err({ code: 'promotions.not-found' });
    // Only the platform's own money: an admin never gives a seller's away. The limits are in the
    // Market's currency.
    if (!isPlatformPaid(promotion) || promotion.currency !== settings.currency) {
      return err({ code: 'promotions.invalid-state' });
    }
    // Checked for one that will wait too: nobody is asked to approve what cannot be given.
    const problem = couponRefusal(promotion, wish, settings, now);
    if (problem !== null) return err(problem);
    const worth = giftWorthOf(promotion, wish);
    if (worth === null) return err({ code: 'promotions.invalid-state' });

    const overLimit = giftOverLimitOf({
      value: worth.valueMinor,
      usedByCustomer: await deps.gifts.usedByCustomer(market, wish.customerAccountId, localMonth),
      usedInMonth: await usedByAdminInMonth(deps, market, adminId, localMonth),
      limits,
    });
    // Whoever decides has to know what it is for.
    if (overLimit !== null && wish.note === null) return err(invalid('note', 'required'));
    const base = {
      ...wish,
      ...worth,
      id: deps.ids.next<'GiftCoupon'>(),
      currency: promotion.currency,
      localMonth,
      overLimit,
      requestedBy: adminId,
      requestedAt: now,
      decidedBy: null,
      decidedAt: null,
      declineReason: null,
    };
    if (overLimit !== null) {
      const gift: GiftCouponRecord = { ...base, status: 'PENDING', couponId: null };
      if ((await deps.gifts.insert(market, gift)) === 'duplicate') {
        return err(invalid('issueKey', 'taken'));
      }
      await deps.audit.record(
        context,
        GiftCouponRequested.entry(gift.id, {
          after: { ...auditOf(gift), overLimit: auditCode(overLimit) },
        }),
      );
      return ok({ gift, coupon: null });
    }

    const coupon = await grantCouponInUnit(deps, context, settings, termsOf(base), adminId);
    if (!coupon.ok) return coupon;
    const couponId = coupon.value.coupon.id;
    const gift: GiftCouponRecord = { ...base, status: 'GIVEN', couponId };
    if ((await deps.gifts.insert(market, gift)) === 'duplicate') {
      return err(invalid('issueKey', 'taken'));
    }
    await deps.audit.record(
      context,
      GiftCouponGiven.entry(gift.id, { after: { ...auditOf(gift), couponId } }),
    );
    return ok({ gift, coupon: coupon.value });
  });
  return keptByCustomer(deps, context, wish.customerAccountId, given);
}

/** The waiting gift, locked, that `adminId` may decide now; or the refusal. */
async function decidable(
  deps: PromotionsDependencies,
  context: CallContext,
  adminId: Id<'Account'>,
  id: Id<'GiftCoupon'>,
): Promise<Result<GiftCouponRecord, PromotionsFailure>> {
  const lock = await locked(() => deps.gifts.findForUpdate(context.market, id));
  if (!lock.ok) return lock;
  const gift = lock.value;
  if (gift === null) return err({ code: 'promotions.not-found' });
  if (gift.status !== 'PENDING') return err({ code: 'promotions.gift-coupon-decided' });
  if (gift.requestedBy === adminId) return err({ code: 'promotions.approver-is-requester' });
  return ok(gift);
}

/**
 * A second admin approves a waiting gift: the coupon is given in the same unit, worth what was asked
 * for, with the promotion, the tax ruling and the customer checked again. Always needs a fresh
 * two-step code, and an admin who may see customers: a gift names no order, so without the customer
 * nobody can tell that several go to one account.
 */
export async function approveGiftCoupon(
  deps: CouponListDependencies,
  context: CallContext,
  input: { readonly giftId?: unknown },
): Promise<Result<GiftCouponView, PromotionsFailure>> {
  const adminId = adminAccountId(context);
  if (adminId === null) return err({ code: 'access.denied' });
  const held = await heldKeys(context, { customers: deps.customerDataProbe });
  if (!held.has('customers')) return err({ code: 'access.denied' });
  const open = await openSettings(deps, context);
  if (!open.ok) return open;
  const { settings } = open.value;
  const id = idOf<'GiftCoupon'>(input?.giftId);
  if (id === null) return err(invalid('giftId', 'value'));
  const { market } = context;

  // Whose it is never changes (a trigger holds it), so it can be read before the unit.
  const seen = await deps.unitOfWork.run<GiftCouponRecord | null, PromotionsFailure>(
    market,
    async () => ok(await deps.gifts.find(market, id)),
    { readOnly: true },
  );
  if (!seen.ok) return seen;
  if (seen.value === null) return err({ code: 'promotions.not-found' });
  const refused = await customerRefusal(deps, context, seen.value.customerAccountId);
  if (refused !== null) return err(refused);
  const notSecond = await secondAdminRefusal(deps, context, adminId, seen.value.requestedBy);

  const given = await deps.unitOfWork.run<GiftCouponView, PromotionsFailure>(market, async () => {
    if (!(await isStillActive(deps, context))) return err({ code: 'promotions.disabled' });
    const found = await decidable(deps, context, adminId, id);
    if (!found.ok) return found;
    // After what is decided already or one's own, which say more.
    if (notSecond !== null) return err(notSecond);
    const waiting = found.value;
    const promotion = await deps.promotions.find(market, waiting.promotionId);
    if (promotion === null) return err({ code: 'promotions.not-found' });
    if (!isPlatformPaid(promotion)) return err({ code: 'promotions.invalid-state' });
    // Before the code is asked for: an approval that cannot work needs none. What was asked for no
    // longer fits the promotion, or its end has passed: the approver has no field to correct.
    const problem = couponRefusal(promotion, waiting, settings, deps.clock.now());
    if (problem !== null) {
      return err(
        problem.code === 'validation.failed' ? { code: 'promotions.invalid-state' } : problem,
      );
    }
    const proof = await spendCouponApprovalProof(
      deps,
      context,
      couponApprovalSubject('gift', id, waiting.valueMinor),
    );
    if (!proof.ok) return proof;
    const coupon = await grantCouponInUnit(
      deps,
      context,
      settings,
      termsOf(waiting),
      waiting.requestedBy,
      proof.value,
    );
    if (!coupon.ok) return coupon;
    const decision = {
      status: 'APPROVED',
      decidedBy: adminId,
      decidedAt: deps.clock.now(),
      declineReason: null,
      couponId: coupon.value.coupon.id,
    } as const;
    await deps.gifts.decide(market, id, decision);
    await deps.audit.record(
      context,
      GiftCouponApproved.entry(id, {
        after: {
          ...auditOf(waiting),
          requestedBy: waiting.requestedBy,
          couponId: decision.couponId,
          stepUpSessionId: proof.value.sessionId,
          stepUpVerifiedAt: proof.value.verifiedAt,
        },
      }),
    );
    return ok({ gift: { ...waiting, ...decision }, coupon: coupon.value });
  });
  return keptByCustomer(deps, context, seen.value.customerAccountId, given);
}

/** A second admin declines a waiting gift with a reason; its amount is free again. */
export async function declineGiftCoupon(
  deps: PromotionsDependencies,
  context: CallContext,
  input: { readonly giftId?: unknown; readonly reason?: unknown },
): Promise<Result<GiftCouponView, PromotionsFailure>> {
  const adminId = adminAccountId(context);
  if (adminId === null) return err({ code: 'access.denied' });
  const id = idOf<'GiftCoupon'>(input?.giftId);
  if (id === null) return err(invalid('giftId', 'value'));
  const declineReason = GIFT_DECLINE_REASONS.find((one) => one === input?.reason);
  if (declineReason === undefined) return err(invalid('reason', 'value'));
  return deps.unitOfWork.run<GiftCouponView, PromotionsFailure>(context.market, async () => {
    const found = await decidable(deps, context, adminId, id);
    if (!found.ok) return found;
    const waiting = found.value;
    const decision = {
      status: 'DECLINED',
      decidedBy: adminId,
      decidedAt: deps.clock.now(),
      declineReason,
      couponId: null,
    } as const;
    await deps.gifts.decide(context.market, id, decision);
    await deps.audit.record(
      context,
      GiftCouponDeclined.entry(id, {
        after: {
          ...auditOf(waiting),
          requestedBy: waiting.requestedBy,
          declineReason: auditCode(declineReason),
        },
      }),
    );
    return ok({ gift: { ...waiting, ...decision }, coupon: null });
  });
}

// --- reads --------------------------------------------------------------------------------------

export interface PendingGiftCoupon {
  readonly gift: GiftCouponRecord;
  readonly promotionName: string | null;
  /** Who asked, as identity lets the caller see it; null when it cannot be read. */
  readonly requestedByLabel: string | null;
  /** The caller asked for it, so somebody else has to decide. */
  readonly isOwnRequest: boolean;
}

export interface PendingGiftCoupons {
  readonly items: readonly PendingGiftCoupon[];
  readonly total: number;
  /** The caller may see customers: without it a gift does not say whose it is. */
  readonly seesCustomers: boolean;
}

/** The gifts that wait for a second admin, the longest wait first. */
export async function listPendingGiftCoupons(
  deps: CouponListDependencies,
  context: CallContext,
): Promise<Result<PendingGiftCoupons, PromotionsFailure>> {
  const adminId = adminAccountId(context);
  if (adminId === null) return err({ code: 'access.denied' });
  const switched = await activeSettings(deps, context);
  if (!switched.ok) return switched;
  const held = await heldKeys(context, { customers: deps.customerDataProbe });
  const read = await deps.unitOfWork.run(
    context.market,
    async () => {
      const page = await deps.gifts.listPending(context.market, PENDING_MAX);
      const promotions = await deps.promotions.findMany(context.market, [
        ...new Set(page.items.map((one) => one.promotionId)),
      ]);
      return ok({ page, names: new Map(promotions.map((one) => [one.id, one.name])) });
    },
    { readOnly: true },
  );
  if (!read.ok) return read;
  const { page, names } = read.value;
  // Names come after the unit closes. When identity cannot answer, the list still shows, unnamed.
  const requesters = [...new Set(page.items.map((one) => one.requestedBy))];
  const labels =
    requesters.length === 0
      ? null
      : await deps.actors.labelsOf(context, requesters).catch(() => null);
  return ok({
    items: page.items.map((gift) => ({
      gift,
      promotionName: names.get(gift.promotionId) ?? null,
      requestedByLabel: labels?.get(gift.requestedBy)?.displayName ?? null,
      isOwnRequest: gift.requestedBy === adminId,
    })),
    total: page.total,
    seesCustomers: held.has('customers'),
  });
}

export interface GiftCouponOptions extends CouponOptions {
  readonly limits: GiftLimits;
  /** What counts for the caller this month already, apologies included. */
  readonly usedInMonthMinor: bigint;
}

/** What the "Give a coupon" form offers, with the caller's own limits. */
export async function viewCouponOptions(
  deps: PromotionsDependencies,
  context: CallContext,
): Promise<Result<GiftCouponOptions, PromotionsFailure>> {
  const adminId = adminAccountId(context);
  if (adminId === null) return err({ code: 'access.denied' });
  const open = await openSettings(deps, context);
  if (!open.ok) return open;
  const { settings, limits } = open.value;
  return deps.unitOfWork.run<GiftCouponOptions, PromotionsFailure>(
    context.market,
    async () => {
      const month = localMonthOf(deps.clock.now(), settings.timeZone);
      return ok({
        ...(await optionsOf(
          deps,
          context,
          settings,
          (one) => isPlatformPaid(one) && perUseOf(one) !== null,
        )),
        limits,
        usedInMonthMinor: await usedByAdminInMonth(deps, context.market, adminId, month),
      });
    },
    { readOnly: true },
  );
}
