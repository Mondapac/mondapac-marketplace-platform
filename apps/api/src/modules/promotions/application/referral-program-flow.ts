import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import type { ConsumedStepUp } from '../../../platform/authz';
import { ReferralProgramPublished } from '../domain/audit';
import {
  type FieldIssue,
  type PromotionRecord,
  type ReferralRules,
  parseDraft,
  taxAllows,
} from '../domain/promotion';
import {
  monthStart,
  readReferralTerms,
  referralCost,
  REFERRAL_DRAFT_FIELDS,
  REFERRAL_SIDES,
  rewardValue,
  type ReferralCost,
  type ReferralSide,
  type ReferralTermsDraft,
  type ReferralTermsRecord,
} from '../domain/referral-terms';
import { effectiveFirstOrder } from './admin-settings-flow';
import { optionsOf, type CouponOptions } from './apology-flow';
import { adminAccountId } from './caller';
import type { PromotionsFailure } from './failures';
import { activeSettings, isStillActive } from './market-switch';
import { priceOf, type InvitePointsNow } from './ports/invite-points';
import type { FirstOrderSettings, PromotionsSettings } from './ports/promotions-policy';
import type { PromotionsDependencies } from './promotions-dependencies';
import { couponsOf, rewardCouponRefusal } from './referral-reward';
import { auditMoney, locked, spendPlatformFundingProof } from './shared';

// The buyer referral reward as an admin sets it (marketing plan PR 3.3, R13 to R17). Every publish
// is a new version that never changes; the newest one says whether new invites are taken. A friend
// who joined stays on the version of that day.
//
// The Market's REFERRAL promotion carries the program: made with the first version, one per Market,
// it shows the newest rewards in the lists of promotions, and its row is the lock under which
// versions are published and caps are counted.

/** The name of the promotion in the admin's lists. */
const CARRIER_NAME = 'Buyer referral';
const VERSIONS_PAGE = 20;
/** A coupon promotion that ends sooner than this after now is worth a warning. */
const ENDS_SOON_DAYS = 30;

interface Opened {
  readonly settings: PromotionsSettings;
  readonly limits: ReferralRules;
}

async function opened(
  deps: PromotionsDependencies,
  context: CallContext,
): Promise<Result<Opened, PromotionsFailure>> {
  const switched = await activeSettings(deps, context);
  if (!switched.ok) return switched;
  const limits = switched.value.rules.referral ?? null;
  // A Market without referral limits has no referral reward.
  return limits === null
    ? err({ code: 'promotions.unavailable' })
    : ok({ settings: switched.value, limits });
}

export interface ReferralProgramView {
  /** The newest version; null while nothing was ever published. */
  readonly current: ReferralTermsRecord | null;
  readonly currency: string;
  readonly timeZone: string;
  readonly limits: Pick<
    ReferralRules,
    'maxRewardMinor' | 'maxRewardedPerReferrer' | 'qualifyWithinDays'
  >;
  /** The Market's tax ruling is open: only a program in test mode can be switched on. */
  readonly testModeOnly: boolean;
  /** What the friends rewarded this calendar month can cost, against the newest budget. */
  readonly usedInMonthMinor: bigint;
}

export async function viewReferralProgram(
  deps: PromotionsDependencies,
  context: CallContext,
): Promise<Result<ReferralProgramView, PromotionsFailure>> {
  if (adminAccountId(context) === null) return err({ code: 'access.denied' });
  const open = await opened(deps, context);
  if (!open.ok) return open;
  const { settings, limits } = open.value;
  const { market } = context;
  return deps.unitOfWork.run<ReferralProgramView, PromotionsFailure>(
    market,
    async () => {
      const current = await deps.referralTerms.latest(market);
      const from = monthStart(deps.clock.now(), settings.timeZone);
      return ok({
        current,
        currency: settings.currency,
        timeZone: settings.timeZone,
        limits: {
          maxRewardMinor: limits.maxRewardMinor,
          maxRewardedPerReferrer: limits.maxRewardedPerReferrer,
          qualifyWithinDays: limits.qualifyWithinDays,
        },
        testModeOnly: !taxAllows(settings.rules, 'gifts-and-credit'),
        usedInMonthMinor:
          current === null ? 0n : await deps.referrals.costSince(market, current.promotionId, from),
      });
    },
    { readOnly: true },
  );
}

export interface ReferralVersion {
  readonly terms: ReferralTermsRecord;
  /** Null when the admin cannot be named any more. */
  readonly publishedByName: string | null;
}

export interface ReferralVersions {
  /** The newest first. */
  readonly items: readonly ReferralVersion[];
  /** The `before` of the next page; null on the last one. */
  readonly next: number | null;
}

/** The published versions, a page at a time. */
export async function listReferralVersions(
  deps: PromotionsDependencies,
  context: CallContext,
  input: { readonly before?: unknown },
): Promise<Result<ReferralVersions, PromotionsFailure>> {
  if (adminAccountId(context) === null) return err({ code: 'access.denied' });
  const raw = input?.before;
  if (raw !== undefined && (typeof raw !== 'string' || !/^[1-9][0-9]{0,8}$/.test(raw))) {
    return err({ code: 'validation.failed', fields: [{ path: 'before', code: 'value' }] });
  }
  const switched = await activeSettings(deps, context);
  if (!switched.ok) return switched;
  const read = await deps.unitOfWork.run<readonly ReferralTermsRecord[], PromotionsFailure>(
    context.market,
    async () =>
      ok(
        await deps.referralTerms.list(
          context.market,
          raw === undefined ? null : Number(raw),
          VERSIONS_PAGE + 1,
        ),
      ),
    { readOnly: true },
  );
  if (!read.ok) return read;
  const page = read.value.slice(0, VERSIONS_PAGE);
  // Outside the unit: identity names the admins. Without names the versions are still shown.
  const labels =
    page.length === 0
      ? null
      : await deps.actors
          .labelsOf(context, [...new Set(page.map((one) => one.publishedBy))])
          .catch(() => null);
  return ok({
    items: page.map((terms) => ({
      terms,
      publishedByName: labels?.get(terms.publishedBy)?.displayName ?? null,
    })),
    next: read.value.length > VERSIONS_PAGE ? page.at(-1)!.version : null,
  });
}

/** The promotions a reward's coupon can come from: the platform's own, with a fixed amount. */
export async function viewReferralOptions(
  deps: PromotionsDependencies,
  context: CallContext,
): Promise<Result<CouponOptions, PromotionsFailure>> {
  if (adminAccountId(context) === null) return err({ code: 'access.denied' });
  const open = await opened(deps, context);
  if (!open.ok) return open;
  return deps.unitOfWork.run<CouponOptions, PromotionsFailure>(
    context.market,
    async () =>
      ok(
        await optionsOf(
          deps,
          context,
          open.value.settings,
          (one) => one.funding === 'PLATFORM' && one.reward.kind === 'FIXED',
        ),
      ),
    { readOnly: true },
  );
}

/** A real program promises points only while buyers can earn and use them. */
const pointsIssues = (draft: ReferralTermsDraft, points: InvitePointsNow): readonly FieldIssue[] =>
  draft.testMode || (points.known && points.open)
    ? []
    : REFERRAL_SIDES.flatMap((side) =>
        draft[side].points === null ? [] : [{ path: `${side}.points`, code: 'not-open' }],
      );

/** Whether the request asks for points: only then loyalty must answer. */
const asksForPoints = (input: unknown): boolean =>
  REFERRAL_SIDES.some((side) => {
    const reward = (input as Partial<Record<ReferralSide, unknown>> | null)?.[side];
    return ((reward as { readonly points?: unknown } | null)?.points ?? null) !== null;
  });

/** What is wrong with the coupons of a draft, and what an admin should know. Inside a unit. */
async function checkCoupons(
  deps: PromotionsDependencies,
  context: CallContext,
  settings: PromotionsSettings,
  draft: ReferralTermsDraft,
): Promise<{
  readonly fields: readonly FieldIssue[];
  readonly endsSoon: readonly ReferralSide[];
}> {
  const now = deps.clock.now();
  const soon = now.add({ hours: ENDS_SOON_DAYS * 24 });
  const fields: FieldIssue[] = [];
  const endsSoon: ReferralSide[] = [];
  for (const side of REFERRAL_SIDES) {
    const { coupon } = draft[side];
    if (coupon === null) continue;
    const promotion = await deps.promotions.find(context.market, coupon.promotionId);
    const usage = await deps.promotions.usageOf(context.market, [coupon.promotionId]);
    const refused = rewardCouponRefusal(
      promotion,
      usage.get(coupon.promotionId) ?? null,
      coupon,
      couponsOf(draft),
      settings,
      draft.testMode,
      now,
    );
    if (refused !== null) {
      const path = refused === 'too-much' ? 'amountMinor' : 'promotionId';
      fields.push({ path: `${side}.coupon.${path}`, code: refused });
      continue;
    }
    // One referrer may earn several coupons of the promotion: its limit per customer counts them all.
    const uses = side === 'referrer' ? draft.maxRewardedPerReferrer : 1;
    const allowed = promotion!.maxUsesPerCustomer;
    if (allowed !== null && allowed < uses) {
      fields.push({ path: `${side}.coupon.promotionId`, code: 'uses-per-customer' });
    }
    const end = promotion!.endsAt;
    if (end !== null && end.epochMilliseconds < soon.epochMilliseconds) endsSoon.push(side);
  }
  return { fields, endsSoon };
}

export interface ReferralPreview {
  /** What must change before it can be published; empty: it can be. */
  readonly fields: readonly FieldIssue[];
  /** A real program cannot be switched on before the Market's tax ruling. */
  readonly taxRulingPending: boolean;
  /** Null while the terms themselves are not valid. */
  readonly cost: ReferralCost | null;
  /** The month's budget is already used to this; a lower one holds every referral back. */
  readonly usedInMonthMinor: bigint;
  /** The sides whose coupon promotion ends within 30 days. */
  readonly couponEndsSoon: readonly ReferralSide[];
}

/** The most the first-order discount in force takes off the friend's order. */
function mostFirstOrderCosts(
  firstOrder: FirstOrderSettings | null,
  orderMinor: bigint | null,
): bigint {
  if (firstOrder === null || !firstOrder.enabled) return 0n;
  if (firstOrder.kind === 'FIXED') return firstOrder.amountMinor ?? 0n;
  // A percentage with no cap is counted on the Market's example order.
  return (
    firstOrder.capMinor ??
    ((orderMinor ?? 0n) * BigInt(firstOrder.percentBps ?? 0) + 5000n) / 10000n
  );
}

/** Also while it is off: turned on again it would pay by these terms. */
const needsRuling = (draft: ReferralTermsDraft, settings: PromotionsSettings): boolean =>
  !draft.testMode && !taxAllows(settings.rules, 'gifts-and-credit');

/** The cost check of a draft (R17). Saves nothing. */
export async function previewReferralProgram(
  deps: PromotionsDependencies,
  context: CallContext,
  input: unknown,
): Promise<Result<ReferralPreview, PromotionsFailure>> {
  if (adminAccountId(context) === null) return err({ code: 'access.denied' });
  const open = await opened(deps, context);
  if (!open.ok) return open;
  const { settings, limits } = open.value;
  const points = await deps.invitePoints.now(context);
  if (!points.known && asksForPoints(input)) return err({ code: 'promotions.unavailable' });
  const read = readReferralTerms(input, limits, priceOf(points));
  const commissionRateBps = await deps.generalCommission.rateBps(context);
  const { market } = context;
  return deps.unitOfWork.run<ReferralPreview, PromotionsFailure>(
    market,
    async () => {
      const current = await deps.referralTerms.latest(market);
      const usedInMonthMinor =
        current === null
          ? 0n
          : await deps.referrals.costSince(
              market,
              current.promotionId,
              monthStart(deps.clock.now(), settings.timeZone),
            );
      if (!read.ok) {
        return ok({
          fields: read.fields,
          taxRulingPending: false,
          cost: null,
          usedInMonthMinor,
          couponEndsSoon: [],
        });
      }
      const draft = read.value;
      const coupons = await checkCoupons(deps, context, settings, draft);
      const firstOrder = (await effectiveFirstOrder(deps, context, settings)).settings;
      return ok({
        fields: [...pointsIssues(draft, points), ...coupons.fields],
        taxRulingPending: needsRuling(draft, settings),
        cost: referralCost(
          draft,
          mostFirstOrderCosts(firstOrder, settings.referralOrderMargin?.exampleOrderMinor ?? null),
          settings.referralOrderMargin,
          commissionRateBps,
        ),
        usedInMonthMinor,
        couponEndsSoon: coupons.endsSoon,
      });
    },
    { readOnly: true },
  );
}

const sameTerms = (a: ReferralTermsDraft, b: ReferralTermsDraft): boolean => {
  const text = (terms: ReferralTermsDraft) =>
    JSON.stringify(
      REFERRAL_DRAFT_FIELDS.map((field) => {
        const value = terms[field];
        if (typeof value !== 'object') return value;
        const { creditMinor, coupon, points } = value;
        return [
          creditMinor,
          coupon?.promotionId,
          coupon?.amountMinor,
          coupon?.days,
          points?.count,
          points?.worthMinor,
        ];
      }),
      (_, value: unknown) => (typeof value === 'bigint' ? value.toString() : value),
    );
  return text(a) === text(b);
};

/** The carrier promotion as the newest version has it. */
const carrierTerms = (draft: ReferralTermsDraft) => ({
  status: draft.enabled ? ('ACTIVE' as const) : ('PAUSED' as const),
  pausedBy: draft.enabled ? null : ('ADMIN' as const),
  reward: { kind: 'FIXED' as const, amount: rewardValue(draft.referrer) },
  refereeRewardMinor: rewardValue(draft.referee),
  maxUsesPerCustomer: draft.maxRewardedPerReferrer,
  minSpendMinor: draft.minFirstOrderMinor > 0n ? draft.minFirstOrderMinor : null,
  testMode: draft.testMode,
});

/** The Market's REFERRAL promotion for the first version. */
function newCarrier(
  deps: PromotionsDependencies,
  settings: PromotionsSettings,
  draft: ReferralTermsDraft,
  adminId: Id<'Account'>,
): PromotionRecord {
  const now = deps.clock.now();
  const parsed = parseDraft({
    type: 'REFERRAL',
    name: CARRIER_NAME,
    funding: 'PLATFORM',
    startsAt: now.toString(),
    reward: { kind: 'FIXED', amountMinor: rewardValue(draft.referrer).toString() },
    refereeRewardMinor: rewardValue(draft.referee).toString(),
    maxUsesPerCustomer: draft.maxRewardedPerReferrer,
    testMode: draft.testMode,
  });
  if (!parsed.ok) throw new Error('The referral carrier promotion is malformed.');
  return {
    ...parsed.value,
    ...carrierTerms(draft),
    startsAt: now,
    hours: null,
    id: deps.ids.next<'Promotion'>(),
    ownerSellerId: null,
    currency: settings.currency,
    priorApproved: true,
    createdByAccountId: adminId,
    createdAt: now,
    updatedAt: now,
  };
}

function auditOf(record: ReferralTermsRecord, proof: ConsumedStepUp | null) {
  const amount = (value: bigint | null) => auditMoney(value, record.currency);
  const { referrer, referee } = record;
  return {
    version: record.version,
    enabled: record.enabled,
    testMode: record.testMode,
    minFirstOrder: amount(record.minFirstOrderMinor),
    qualifyWithinDays: record.qualifyWithinDays,
    maxRewardedPerReferrer: record.maxRewardedPerReferrer,
    monthlyBudget: amount(record.monthlyBudgetMinor)!,
    referrerCredit: amount(referrer.creditMinor),
    referrerCoupon: amount(referrer.coupon?.amountMinor ?? null),
    referrerCouponPromotionId: referrer.coupon?.promotionId ?? null,
    referrerCouponDays: referrer.coupon?.days ?? null,
    referrerPoints: referrer.points?.count ?? null,
    referrerPointsWorth: amount(referrer.points?.worthMinor ?? null),
    refereeCredit: amount(referee.creditMinor),
    refereeCoupon: amount(referee.coupon?.amountMinor ?? null),
    refereeCouponPromotionId: referee.coupon?.promotionId ?? null,
    refereeCouponDays: referee.coupon?.days ?? null,
    refereePoints: referee.points?.count ?? null,
    refereePointsWorth: amount(referee.points?.worthMinor ?? null),
    stepUpSessionId: proof?.sessionId ?? null,
    stepUpVerifiedAt: proof?.verifiedAt ?? null,
  };
}

/** The newest version under the lock of its promotion; inside the caller's read-write unit. */
async function lockNewest(
  deps: PromotionsDependencies,
  context: CallContext,
): Promise<
  Result<
    { readonly terms: ReferralTermsRecord; readonly carrier: PromotionRecord } | null,
    PromotionsFailure
  >
> {
  const { market } = context;
  const seen = await deps.referralTerms.latest(market);
  if (seen === null) return ok(null);
  const lock = await locked(() => deps.promotions.findForUpdate(market, seen.promotionId));
  if (!lock.ok) return lock;
  // Read again: a version published while this unit waited for the lock.
  const terms = await deps.referralTerms.latest(market);
  return lock.value === null || terms === null
    ? err({ code: 'promotions.unavailable' })
    : ok({ terms, carrier: lock.value });
}

async function writeVersion(
  deps: PromotionsDependencies,
  context: CallContext,
  settings: PromotionsSettings,
  adminId: Id<'Account'>,
  draft: ReferralTermsDraft,
  newest: { readonly terms: ReferralTermsRecord; readonly carrier: PromotionRecord } | null,
  proof: ConsumedStepUp | null,
): Promise<Result<ReferralTermsRecord, PromotionsFailure>> {
  const { market } = context;
  const now = deps.clock.now();
  const carrier = newest?.carrier ?? newCarrier(deps, settings, draft, adminId);
  if (newest === null) await deps.promotions.insert(market, carrier);
  else await deps.promotions.update(market, { ...carrier, ...carrierTerms(draft), updatedAt: now });
  const record: ReferralTermsRecord = {
    ...draft,
    id: deps.ids.next<'ReferralTerms'>(),
    version: (newest?.terms.version ?? 0) + 1,
    promotionId: carrier.id,
    currency: settings.currency,
    publishedAt: now,
    publishedBy: adminId,
  };
  // Two first versions at the same moment: the second writes nothing.
  if ((await deps.referralTerms.insert(market, record)) === 'duplicate') {
    return err({ code: 'promotions.referral-program-changed' });
  }
  await deps.audit.record(
    context,
    ReferralProgramPublished.entry(carrier.id, {
      before: { version: newest?.terms.version ?? null },
      after: auditOf(record, proof),
    }),
  );
  return ok(record);
}

/**
 * Publishes the terms as the next version, with a fresh two-step code: they spend platform money.
 * `expectedVersion` is the version the form was filled from (0: nothing published yet). The same terms again change nothing.
 */
export async function publishReferralProgram(
  deps: PromotionsDependencies,
  context: CallContext,
  input: unknown,
): Promise<Result<ReferralTermsRecord, PromotionsFailure>> {
  const adminId = adminAccountId(context);
  if (adminId === null) return err({ code: 'access.denied' });
  const open = await opened(deps, context);
  if (!open.ok) return open;
  const { settings, limits } = open.value;
  const expected = (input as { readonly expectedVersion?: unknown } | null)?.expectedVersion;
  const points = await deps.invitePoints.now(context);
  if (!points.known && asksForPoints(input)) return err({ code: 'promotions.unavailable' });
  const read = readReferralTerms(input, limits, priceOf(points));
  const fields: FieldIssue[] = read.ok ? [] : [...read.fields];
  if (typeof expected !== 'number' || !Number.isInteger(expected) || expected < 0) {
    fields.push({ path: 'expectedVersion', code: 'value' });
  }
  if (!read.ok || fields.length > 0) return err({ code: 'validation.failed', fields });
  const draft = read.value;
  const { market } = context;
  return deps.unitOfWork.run<ReferralTermsRecord, PromotionsFailure>(market, async () => {
    if (!(await isStillActive(deps, context))) return err({ code: 'promotions.disabled' });
    const newest = await lockNewest(deps, context);
    if (!newest.ok) return newest;
    if ((newest.value?.terms.version ?? 0) !== expected) {
      return err({ code: 'promotions.referral-program-changed' });
    }
    if (newest.value !== null && sameTerms(newest.value.terms, draft)) {
      return ok(newest.value.terms);
    }
    if (needsRuling(draft, settings)) return err({ code: 'promotions.tax-ruling-pending' });
    const coupons = await checkCoupons(deps, context, settings, draft);
    const wrong = [...pointsIssues(draft, points), ...coupons.fields];
    if (wrong.length > 0) return err({ code: 'validation.failed', fields: wrong });
    const spent = await spendPlatformFundingProof(deps, context);
    if (!spent.ok) return spent;
    return writeVersion(deps, context, settings, adminId, draft, newest.value, spent.value);
  });
}

/**
 * Stops new invites at once: the newest terms again, switched off, as the next version. Asks for no
 * code and no version, so nothing stands in the way of stopping. Off already: nothing changes.
 */
export async function turnOffReferralProgram(
  deps: PromotionsDependencies,
  context: CallContext,
): Promise<Result<ReferralTermsRecord, PromotionsFailure>> {
  const adminId = adminAccountId(context);
  if (adminId === null) return err({ code: 'access.denied' });
  const open = await opened(deps, context);
  if (!open.ok) return open;
  return deps.unitOfWork.run<ReferralTermsRecord, PromotionsFailure>(context.market, async () => {
    const newest = await lockNewest(deps, context);
    if (!newest.ok) return newest;
    if (newest.value === null) return err({ code: 'promotions.not-found' });
    const { terms } = newest.value;
    if (!terms.enabled) return ok(terms);
    return writeVersion(
      deps,
      context,
      open.value.settings,
      adminId,
      { ...terms, enabled: false },
      newest.value,
      null,
    );
  });
}
