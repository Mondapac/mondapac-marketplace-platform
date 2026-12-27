import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, MarketContext, Result, Temporal } from '@mondapac/shared-kernel';
import { heldKeys } from '../../../platform/list-query';
import {
  APOLOGY_DECLINE_REASONS,
  APOLOGY_REASONS,
  apologyNoteOf,
  localMonthOf,
  overLimitOf,
  type ApologyDeclineReason,
  type ApologyLimits,
  type ApologyReason,
  type ApologyRecord,
} from '../domain/apology';
import {
  ApologyApproved,
  ApologyDeclined,
  ApologyGiven,
  ApologyRequested,
  auditCode,
} from '../domain/audit';
import { perUseOf } from '../domain/gift-coupon';
import { instantOf, type PromotionRecord, taxAllowsType } from '../domain/promotion';
import { adminAccountId } from './caller';
import {
  couponRefusal,
  type CouponTerms,
  type CouponView,
  grantCouponInUnit,
  idOf,
  invalid,
  ISSUE_KEY,
  keptByCustomer,
  ownAccountRefusal,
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

// Apology coupons (marketing phase 1, PR 1.4; plan R9): an admin gives the customer of a paid order
// a fixed amount off a later one. The Market sets what one order may be given in all, whoever gives
// it, and what one admin may give in a calendar month of the Market's zone, the gift coupons
// (gift-coupon-flow.ts) in the same sum. Within both the coupon
// is given at once; above either one the apology waits, with no coupon, for a second admin.
//
// The limits hold under a lock: the unit locks the admin's month and the order before it counts, so
// two apologies that count together run one after the other. Waiting ones count too, so a limit
// cannot be passed by asking in small parts. A declined one, and one whose coupon was cancelled
// before its use, give their amount back.
//
// The customer is never taken on trust: the order says whose it is, and an admin whose own customer
// account it is can neither give nor approve it.

/** The most waiting apologies one answer shows; the total says when there are more. */
const PENDING_MAX = 100;
/** The most promotions the forms offer to give a coupon from. */
const OPTIONS_MAX = 200;

export interface GiveApologyInput {
  readonly customerAccountId?: unknown;
  readonly orderId?: unknown;
  readonly promotionId?: unknown;
  readonly amountMinor?: unknown;
  readonly reason?: unknown;
  /** Needed for the reason `OTHER`. */
  readonly note?: unknown;
  readonly endsAt?: unknown;
  readonly issueKey?: unknown;
}

export interface ApologyView {
  readonly apology: ApologyRecord;
  /** Null while it waits and when it was declined. */
  readonly coupon: CouponView | null;
}

interface Wish {
  readonly customerAccountId: Id<'Account'>;
  readonly orderId: Id<'Order'>;
  readonly promotionId: Id<'Promotion'>;
  readonly amountMinor: bigint;
  readonly reason: ApologyReason;
  readonly note: string | null;
  readonly endsAt: Temporal.Instant | null;
  readonly issueKey: string;
}

function wishOf(input: GiveApologyInput): Result<Wish, PromotionsFailure> {
  const customerAccountId = idOf<'Account'>(input?.customerAccountId);
  if (customerAccountId === null) return err(invalid('customerAccountId', 'value'));
  const orderId = idOf<'Order'>(input?.orderId);
  if (orderId === null) return err(invalid('orderId', 'value'));
  const promotionId = idOf<'Promotion'>(input?.promotionId);
  if (promotionId === null) return err(invalid('promotionId', 'value'));
  const amount = input?.amountMinor;
  if (typeof amount !== 'string' || !/^[1-9][0-9]{0,17}$/.test(amount)) {
    return err(invalid('amountMinor', 'value'));
  }
  const reason = APOLOGY_REASONS.find((one) => one === input?.reason);
  if (reason === undefined) return err(invalid('reason', 'value'));
  const note = apologyNoteOf(input?.note);
  if (!note.ok) return err(invalid('note', note.code));
  if (reason === 'OTHER' && note.note === null) return err(invalid('note', 'required'));
  const rawEnd = input?.endsAt ?? null;
  const endsAt = rawEnd === null ? null : instantOf(rawEnd);
  if (rawEnd !== null && endsAt === null) return err(invalid('endsAt', 'value'));
  const issueKey = input?.issueKey;
  if (typeof issueKey !== 'string' || !ISSUE_KEY.test(issueKey)) {
    return err(invalid('issueKey', 'value'));
  }
  return ok({
    customerAccountId,
    orderId,
    promotionId,
    amountMinor: BigInt(amount),
    reason,
    note: note.note,
    endsAt,
    issueKey,
  });
}

const sameInstant = (a: Temporal.Instant | null, b: Temporal.Instant | null): boolean =>
  (a?.epochMilliseconds ?? null) === (b?.epochMilliseconds ?? null);

const isSameWish = (known: ApologyRecord, wish: Wish, adminId: Id<'Account'>): boolean =>
  known.requestedBy === adminId &&
  known.customerAccountId === wish.customerAccountId &&
  known.orderId === wish.orderId &&
  known.promotionId === wish.promotionId &&
  known.amountMinor === wish.amountMinor &&
  known.reason === wish.reason &&
  known.note === wish.note &&
  sameInstant(known.endsAt, wish.endsAt);

/** The one coupon of an apology: the apology's own amount, one use, tied to its order. */
const termsOf = (
  apology: Pick<
    ApologyRecord,
    'id' | 'promotionId' | 'customerAccountId' | 'orderId' | 'amountMinor' | 'endsAt'
  >,
): CouponTerms => ({
  promotionId: apology.promotionId,
  customerAccountId: apology.customerAccountId,
  source: 'APOLOGY',
  sourceRef: apology.orderId,
  issueKey: `apology:${apology.id}`,
  maxUses: 1,
  amountMinor: apology.amountMinor,
  capMinor: null,
  endsAt: apology.endsAt,
});

const auditOf = (
  apology: Pick<
    ApologyRecord,
    'promotionId' | 'customerAccountId' | 'orderId' | 'amountMinor' | 'currency' | 'reason'
  >,
) => ({
  promotionId: apology.promotionId,
  customerAccountId: apology.customerAccountId,
  orderId: apology.orderId,
  amount: { amount: apology.amountMinor, currency: apology.currency },
  reason: auditCode(apology.reason),
});

/** An apology is the platform's money: only the platform's own promotion pays it. */
export const isPlatformPaid = (promotion: PromotionRecord): boolean =>
  promotion.funding === 'PLATFORM' && promotion.ownerSellerId === null;

/** What one admin gave in the month, apologies and gifts together. Inside the caller's unit. */
export async function usedByAdminInMonth(
  deps: Pick<PromotionsDependencies, 'apologies' | 'gifts'>,
  market: MarketContext,
  adminId: Id<'Account'>,
  localMonth: string,
): Promise<bigint> {
  return (
    (await deps.apologies.usedInMonth(market, adminId, localMonth)) +
    (await deps.gifts.usedInMonth(market, adminId, localMonth))
  );
}

/** The customer is active and not the admin who acts. */
export async function customerRefusal(
  deps: PromotionsDependencies,
  context: CallContext,
  customerAccountId: Id<'Account'>,
): Promise<PromotionsFailure | null> {
  const customer = await deps.customerAccounts.isActiveCustomer(context, customerAccountId);
  if (customer === 'unknown') return { code: 'promotions.unavailable' };
  if (customer === 'not-found') return invalid('customerAccountId', 'not-found');
  return ownAccountRefusal(deps, context, customerAccountId);
}

/** The Market's settings with its apology limits; without limits nothing can be given. */
async function openSettings(
  deps: PromotionsDependencies,
  context: CallContext,
): Promise<
  Result<
    { readonly settings: PromotionsSettings; readonly limits: ApologyLimits },
    PromotionsFailure
  >
> {
  const switched = await activeSettings(deps, context);
  if (!switched.ok) return switched;
  const limits = switched.value.apologyLimits;
  if (limits === null) return err({ code: 'promotions.unavailable' });
  return ok({ settings: switched.value, limits });
}

/** The coupon of an apology that was decided or given before. Inside the caller's unit. */
async function couponOf(
  deps: PromotionsDependencies,
  context: CallContext,
  settings: PromotionsSettings,
  apology: ApologyRecord,
): Promise<Result<ApologyView, PromotionsFailure>> {
  if (apology.couponId === null) return ok({ apology, coupon: null });
  // The same key gives the same coupon back: nothing is written.
  const coupon = await grantCouponInUnit(
    deps,
    context,
    settings,
    termsOf(apology),
    apology.requestedBy,
  );
  return coupon.ok ? ok({ apology, coupon: coupon.value }) : coupon;
}

/** Gives an apology coupon, or files it for a second admin when it passes a limit. */
export async function giveApology(
  deps: PromotionsDependencies,
  context: CallContext,
  input: GiveApologyInput,
): Promise<Result<ApologyView, PromotionsFailure>> {
  const adminId = adminAccountId(context);
  if (adminId === null) return err({ code: 'access.denied' });
  const open = await openSettings(deps, context);
  if (!open.ok) return open;
  const { settings, limits } = open.value;
  const read = wishOf(input);
  if (!read.ok) return read;
  const wish = read.value;

  const order = await deps.apologyOrders.read(context, wish.orderId);
  if (!order.known) return err({ code: 'promotions.unavailable' });
  // Somebody else's order and one that does not exist are one answer.
  if (order.value === null || order.value.customerAccountId !== wish.customerAccountId) {
    return err(invalid('orderId', 'not-found'));
  }
  if (!order.value.paid) return err(invalid('orderId', 'not-paid'));
  const refused = await customerRefusal(deps, context, wish.customerAccountId);
  if (refused !== null) return err(refused);

  const now = deps.clock.now();
  const localMonth = localMonthOf(now, settings.timeZone);
  const { market } = context;
  const given = await deps.unitOfWork.run<ApologyView, PromotionsFailure>(market, async () => {
    if (!(await isStillActive(deps, context))) return err({ code: 'promotions.disabled' });
    await deps.apologies.lockLimits(
      market,
      { requestedBy: adminId, localMonth, orderId: wish.orderId },
      now,
    );
    const known = await deps.apologies.findByIssueKey(market, wish.issueKey);
    if (known !== null) {
      return isSameWish(known, wish, adminId)
        ? couponOf(deps, context, settings, known)
        : err(invalid('issueKey', 'taken'));
    }
    const promotion = await deps.promotions.find(market, wish.promotionId);
    if (promotion === null) return err({ code: 'promotions.not-found' });
    // The limits are in the Market's currency.
    if (!isPlatformPaid(promotion) || promotion.currency !== settings.currency) {
      return err({ code: 'promotions.invalid-state' });
    }
    // Checked for one that will wait too: nobody is asked to approve what cannot be given.
    const problem = couponRefusal(promotion, wish, settings, now);
    if (problem !== null) return err(problem);

    const overLimit = overLimitOf({
      amount: wish.amountMinor,
      usedOnOrder: await deps.apologies.usedOnOrder(market, wish.orderId),
      usedInMonth: await usedByAdminInMonth(deps, market, adminId, localMonth),
      limits,
    });
    const base = {
      ...wish,
      id: deps.ids.next<'CouponApology'>(),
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
      const apology: ApologyRecord = { ...base, status: 'PENDING', couponId: null };
      if ((await deps.apologies.insert(market, apology)) === 'duplicate') {
        return err(invalid('issueKey', 'taken'));
      }
      await deps.audit.record(
        context,
        ApologyRequested.entry(apology.id, {
          after: { ...auditOf(apology), overLimit: auditCode(overLimit) },
        }),
      );
      return ok({ apology, coupon: null });
    }

    const coupon = await grantCouponInUnit(deps, context, settings, termsOf(base), adminId);
    if (!coupon.ok) return coupon;
    const couponId = coupon.value.coupon.id;
    const apology: ApologyRecord = { ...base, status: 'GIVEN', couponId };
    if ((await deps.apologies.insert(market, apology)) === 'duplicate') {
      return err(invalid('issueKey', 'taken'));
    }
    await deps.audit.record(
      context,
      ApologyGiven.entry(apology.id, { after: { ...auditOf(apology), couponId } }),
    );
    return ok({ apology, coupon: coupon.value });
  });
  return keptByCustomer(deps, context, wish.customerAccountId, given);
}

/** The waiting apology, locked, that `adminId` may decide now; or the refusal. */
async function decidable(
  deps: PromotionsDependencies,
  context: CallContext,
  adminId: Id<'Account'>,
  id: Id<'CouponApology'>,
): Promise<Result<ApologyRecord, PromotionsFailure>> {
  const lock = await locked(() => deps.apologies.findForUpdate(context.market, id));
  if (!lock.ok) return lock;
  const apology = lock.value;
  if (apology === null) return err({ code: 'promotions.not-found' });
  if (apology.status !== 'PENDING') return err({ code: 'promotions.apology-decided' });
  if (apology.requestedBy === adminId) return err({ code: 'promotions.approver-is-requester' });
  return ok(apology);
}

/**
 * A second admin approves a waiting apology: the coupon is given in the same unit, with the
 * promotion, the tax ruling and the customer checked again. Always needs a fresh two-step code.
 */
export async function approveApology(
  deps: PromotionsDependencies,
  context: CallContext,
  input: { readonly apologyId?: unknown },
): Promise<Result<ApologyView, PromotionsFailure>> {
  const adminId = adminAccountId(context);
  if (adminId === null) return err({ code: 'access.denied' });
  const open = await openSettings(deps, context);
  if (!open.ok) return open;
  const { settings } = open.value;
  const id = idOf<'CouponApology'>(input?.apologyId);
  if (id === null) return err(invalid('apologyId', 'value'));
  const { market } = context;

  // Whose it is never changes (a trigger holds it), so it can be read before the unit.
  const seen = await deps.unitOfWork.run<ApologyRecord | null, PromotionsFailure>(
    market,
    async () => ok(await deps.apologies.find(market, id)),
    { readOnly: true },
  );
  if (!seen.ok) return seen;
  if (seen.value === null) return err({ code: 'promotions.not-found' });
  const refused = await customerRefusal(deps, context, seen.value.customerAccountId);
  if (refused !== null) return err(refused);
  const notSecond = await secondAdminRefusal(deps, context, adminId, seen.value.requestedBy);

  const given = await deps.unitOfWork.run<ApologyView, PromotionsFailure>(market, async () => {
    if (!(await isStillActive(deps, context))) return err({ code: 'promotions.disabled' });
    const found = await decidable(deps, context, adminId, id);
    if (!found.ok) return found;
    // After what is decided already or one's own, which say more.
    if (notSecond !== null) return err(notSecond);
    const waiting = found.value;
    const promotion = await deps.promotions.find(market, waiting.promotionId);
    if (promotion === null || !isPlatformPaid(promotion)) {
      return err({ code: 'promotions.invalid-state' });
    }
    // Before the code is asked for: an approval that cannot work needs none.
    const problem = couponRefusal(promotion, waiting, settings, deps.clock.now());
    if (problem !== null) return err(problem);
    const proof = await spendCouponApprovalProof(
      deps,
      context,
      couponApprovalSubject('apology', id, waiting.amountMinor),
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
    await deps.apologies.decide(market, id, decision);
    await deps.audit.record(
      context,
      ApologyApproved.entry(id, {
        after: {
          ...auditOf(waiting),
          requestedBy: waiting.requestedBy,
          couponId: decision.couponId,
          stepUpSessionId: proof.value.sessionId,
          stepUpVerifiedAt: proof.value.verifiedAt,
        },
      }),
    );
    return ok({ apology: { ...waiting, ...decision }, coupon: coupon.value });
  });
  return keptByCustomer(deps, context, seen.value.customerAccountId, given);
}

/** A second admin declines a waiting apology with a reason; its amount is free again. */
export async function declineApology(
  deps: PromotionsDependencies,
  context: CallContext,
  input: { readonly apologyId?: unknown; readonly reason?: unknown },
): Promise<Result<ApologyView, PromotionsFailure>> {
  const adminId = adminAccountId(context);
  if (adminId === null) return err({ code: 'access.denied' });
  const id = idOf<'CouponApology'>(input?.apologyId);
  if (id === null) return err(invalid('apologyId', 'value'));
  const declineReason: ApologyDeclineReason | undefined = APOLOGY_DECLINE_REASONS.find(
    (one) => one === input?.reason,
  );
  if (declineReason === undefined) return err(invalid('reason', 'value'));
  return deps.unitOfWork.run<ApologyView, PromotionsFailure>(context.market, async () => {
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
    await deps.apologies.decide(context.market, id, decision);
    await deps.audit.record(
      context,
      ApologyDeclined.entry(id, {
        after: {
          ...auditOf(waiting),
          requestedBy: waiting.requestedBy,
          declineReason: auditCode(declineReason),
        },
      }),
    );
    return ok({ apology: { ...waiting, ...decision }, coupon: null });
  });
}

// --- reads --------------------------------------------------------------------------------------

export interface PendingApology {
  readonly apology: ApologyRecord;
  readonly promotionName: string | null;
  /** Who asked, as identity lets the caller see it; null when it cannot be read. */
  readonly requestedByLabel: string | null;
  /** The caller asked for it, so somebody else has to decide. */
  readonly isOwnRequest: boolean;
}

export interface PendingApologies {
  readonly items: readonly PendingApology[];
  readonly total: number;
  /** The caller may see customers: without it an apology does not say whose it is. */
  readonly seesCustomers: boolean;
}

/** The apologies that wait for a second admin, the longest wait first. */
export async function listPendingApologies(
  deps: CouponListDependencies,
  context: CallContext,
): Promise<Result<PendingApologies, PromotionsFailure>> {
  const adminId = adminAccountId(context);
  if (adminId === null) return err({ code: 'access.denied' });
  const switched = await activeSettings(deps, context);
  if (!switched.ok) return switched;
  const held = await heldKeys(context, { customers: deps.customerDataProbe });
  const read = await deps.unitOfWork.run(
    context.market,
    async () => {
      const page = await deps.apologies.listPending(context.market, PENDING_MAX);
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
    items: page.items.map((apology) => ({
      apology,
      promotionName: names.get(apology.promotionId) ?? null,
      requestedByLabel: labels?.get(apology.requestedBy)?.displayName ?? null,
      isOwnRequest: apology.requestedBy === adminId,
    })),
    total: page.total,
    seesCustomers: held.has('customers'),
  });
}

/** A running promotion a coupon can be given from now. */
export interface CouponPromotionOption {
  readonly id: Id<'Promotion'>;
  readonly name: string;
  readonly reward: PromotionRecord['reward'];
  /** The most one use of its coupon can take off; null when nothing bounds it. */
  readonly perUseMinor: bigint | null;
  readonly currency: string;
  readonly endsAt: Temporal.Instant | null;
  readonly testMode: boolean;
}

export interface CouponOptions {
  readonly currency: string;
  readonly timeZone: string;
  /** The Market's tax ruling is open: only promotions in test mode can give a coupon. */
  readonly testModeOnly: boolean;
  readonly promotions: readonly CouponPromotionOption[];
}

export async function optionsOf(
  deps: PromotionsDependencies,
  context: CallContext,
  settings: PromotionsSettings,
  isOffered: (promotion: PromotionRecord) => boolean,
): Promise<CouponOptions> {
  const now = deps.clock.now();
  const live = await deps.promotions.listLiveOfTypes(context.market, now, ['BATCH_CODE']);
  return {
    currency: settings.currency,
    timeZone: settings.timeZone,
    testModeOnly: !taxAllowsType(settings.rules, 'BATCH_CODE'),
    promotions: live
      .filter(
        (one) =>
          isOffered(one) &&
          one.currency === settings.currency &&
          couponRefusal(one, { amountMinor: null, endsAt: null }, settings, now) === null,
      )
      // The newest first; the read has them oldest first.
      .slice(-OPTIONS_MAX)
      .reverse()
      .map((one) => ({
        id: one.id,
        name: one.name,
        reward: one.reward,
        perUseMinor: perUseOf(one),
        currency: one.currency,
        endsAt: one.endsAt,
        testMode: one.testMode,
      })),
  };
}

export interface ApologyOptions extends CouponOptions {
  readonly limits: ApologyLimits;
  /** What counts for the caller this month already. */
  readonly usedInMonthMinor: bigint;
}

/** What the "Apology coupon" form offers, with the caller's own limits. */
export async function viewApologyOptions(
  deps: PromotionsDependencies,
  context: CallContext,
): Promise<Result<ApologyOptions, PromotionsFailure>> {
  const adminId = adminAccountId(context);
  if (adminId === null) return err({ code: 'access.denied' });
  const open = await openSettings(deps, context);
  if (!open.ok) return open;
  const { settings, limits } = open.value;
  return deps.unitOfWork.run<ApologyOptions, PromotionsFailure>(
    context.market,
    async () => {
      const options = await optionsOf(
        deps,
        context,
        settings,
        (one) => isPlatformPaid(one) && one.reward.kind === 'FIXED',
      );
      const month = localMonthOf(deps.clock.now(), settings.timeZone);
      return ok({
        ...options,
        limits,
        usedInMonthMinor: await usedByAdminInMonth(deps, context.market, adminId, month),
      });
    },
    { readOnly: true },
  );
}
