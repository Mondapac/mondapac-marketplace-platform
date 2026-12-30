import { Logger } from '@nestjs/common';
import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result, Temporal } from '@mondapac/shared-kernel';
import type { EventDelivery } from '../../../platform/events/event-delivery';
import {
  auditCode,
  ReferralRefused,
  ReferralReleased,
  ReferralReopened,
  ReferralReleaseRequested,
  ReferralReleaseStopped,
} from '../domain/audit';
import {
  isReferralBlock,
  isTicketRef,
  lastCheckOfRefused,
  REFERRAL_REFUSAL_REASONS,
  REFERRAL_REOPEN_REASONS,
  type CreditRecord,
  type ReferralFinding,
  type ReferralRecord,
} from '../domain/credit';
import { PROMOTIONS_REFERRAL_REOPEN_STEP_UP } from '../contracts/step-up';
import { ReferralCheckRequested } from '../domain/events';
import { instantOf } from '../domain/promotion';
import { adminAccountId } from './caller';
import { idOf, invalid, ownAccountRefusal } from './coupon-flow';
import {
  broughtByReferrer,
  grantPending,
  handled,
  settleAndHandle,
  switchState,
  tryAgain,
  type CreditFlowFailure,
  type CreditFlowOutput,
} from './credit-flow';
import type { PromotionsFailure } from './failures';
import { activeSettings, isStillActive } from './market-switch';
import type { DeliveredSellerOrderFacts } from './ports/order-facts';
import type { PayoutAnchor } from './ports/payout-anchors';
import type { PromotionsSettings } from './ports/promotions-policy';
import { priceOf, type InvitePointsNow } from './ports/invite-points';
import type { PromotionsDependencies } from './promotions-dependencies';
import { compareAccounts, type ReferralCheck } from './referral-comparison';
import {
  capReached,
  endCouponsOfErased,
  erasedOf,
  givesPoints,
  lockProgram,
  minFirstOrderOf,
  payFor,
  payThoseThere,
  reserveRewards,
  shortageOf,
} from './referral-reward';
import { auditMoney, locked, stepUpFailure } from './shared';

// The review of held referrals (marketing plan PR 3.3, R16). An admin decides, but the facts a
// decision needs (what the order kept, its payout, the comparisons) are answered to the system only.
// So a release has two steps: the admin's request, kept on the referral with an event, and the
// worker's check, which looks at everything again and then pays, or gives the referral back to the
// people with what it found. "Compare again" is the same event without the request.
//
// A person can overrule a doubt they have seen (a shared address), never a block (one card for both,
// goods given back, a cap, the budget); only one card for both becomes a doubt once a refused
// referral was opened again. A release therefore names the last look the admin saw, and a
// doubt that is new since stops it: nobody has weighed it.

const logger = new Logger('PromotionsReferralReview');

/** A request the worker has not answered for this long may be made again (its event was lost). */
export const RELEASE_RETRY_MINUTES = 60;
/** "Compare again" this soon after a look changes nothing: one look can read ten payments at Stripe. */
const LOOK_AGAIN_SECONDS = 60;

const isAfter = (at: Temporal.Instant | undefined, limit: Temporal.Instant): boolean =>
  at !== undefined && at.epochMilliseconds > limit.epochMilliseconds;

/** Referrals somebody else decides about: never one the admin takes part in. */
async function readForDecision(
  deps: PromotionsDependencies,
  context: CallContext,
  input: { readonly referralId?: unknown },
  status: 'HELD' | 'REJECTED',
): Promise<Result<ReferralRecord, PromotionsFailure>> {
  const id = idOf<'Referral'>(input?.referralId);
  if (id === null) return err(invalid('referralId', 'value'));
  const read = await deps.unitOfWork.run<ReferralRecord | null, PromotionsFailure>(
    context.market,
    async () => ok(await deps.referrals.find(context.market, id)),
    { readOnly: true },
  );
  if (!read.ok) return read;
  if (read.value === null) return err({ code: 'promotions.not-found' });
  if (read.value.status !== status) {
    return err({
      code:
        status === 'HELD' ? 'promotions.referral-decided' : 'promotions.referral-not-reopenable',
    });
  }
  for (const person of [read.value.referrerAccountId, read.value.refereeAccountId]) {
    const own = await ownAccountRefusal(deps, context, person);
    if (own !== null) return err(own);
  }
  return ok(read.value);
}
const readHeld = (
  deps: PromotionsDependencies,
  context: CallContext,
  input: { readonly referralId?: unknown },
) => readForDecision(deps, context, input, 'HELD');

const heldAudit = (referral: ReferralRecord) => ({
  heldFor: (referral.holdReasons ?? []).map(auditCode),
  orderId: referral.qualifyingOrderId!,
});

async function publishCheck(
  deps: PromotionsDependencies,
  context: CallContext,
  referralId: Id<'Referral'>,
): Promise<void> {
  const requestId = deps.ids.next<'PromotionReferralCheck'>();
  await deps.outbox.append(context, [
    ReferralCheckRequested.record({
      aggregateId: requestId,
      aggregateVersion: 1,
      occurredAt: deps.clock.now(),
      payload: { requestId, referralId },
    }),
  ]);
}

export interface ReferralCheckAsked {
  readonly referralId: Id<'Referral'>;
}

/** The worker compares a held referral again, without releasing it. */
export async function compareReferralAgain(
  deps: PromotionsDependencies,
  context: CallContext,
  input: { readonly referralId?: unknown },
): Promise<Result<ReferralCheckAsked, PromotionsFailure>> {
  if (adminAccountId(context) === null) return err({ code: 'access.denied' });
  const switched = await activeSettings(deps, context);
  if (!switched.ok) return switched;
  const held = await readHeld(deps, context, input);
  if (!held.ok) return held;
  const { id, lastCheck, releaseRequest } = held.value;
  const now = deps.clock.now();
  if (
    isAfter(lastCheck?.at, now.subtract({ seconds: LOOK_AGAIN_SECONDS })) ||
    isAfter(releaseRequest?.at, now.subtract({ minutes: RELEASE_RETRY_MINUTES }))
  ) {
    return ok({ referralId: id });
  }
  return deps.unitOfWork.run<ReferralCheckAsked, PromotionsFailure>(context.market, async () => {
    await publishCheck(deps, context, held.value.id);
    return ok({ referralId: held.value.id });
  });
}

/**
 * An admin wants a held referral released: the worker checks it once more and pays. `seenCheckAt` is
 * the `lastCheck.at` the admin saw (null: there was none); another one is on the row by now, so what
 * it found has not been seen.
 */
export async function requestReferralRelease(
  deps: PromotionsDependencies,
  context: CallContext,
  input: { readonly referralId?: unknown; readonly seenCheckAt?: unknown },
): Promise<Result<ReferralCheckAsked, PromotionsFailure>> {
  const adminId = adminAccountId(context);
  if (adminId === null) return err({ code: 'access.denied' });
  const seenCheckAt = input?.seenCheckAt === null ? null : instantOf(input?.seenCheckAt);
  if (seenCheckAt === null && input?.seenCheckAt !== null) {
    return err(invalid('seenCheckAt', 'value'));
  }
  const switched = await activeSettings(deps, context);
  if (!switched.ok) return switched;
  const held = await readHeld(deps, context, input);
  if (!held.ok) return held;
  const { market } = context;
  const now = deps.clock.now();
  return deps.unitOfWork.run<ReferralCheckAsked, PromotionsFailure>(market, async () => {
    if (!(await isStillActive(deps, context))) return err({ code: 'promotions.disabled' });
    const referral = await deps.referrals.find(market, held.value.id);
    if (referral === null || referral.status !== 'HELD') {
      return err({ code: 'promotions.referral-decided' });
    }
    // Asked already: the worker is on it.
    if (isAfter(referral.releaseRequest?.at, now.subtract({ minutes: RELEASE_RETRY_MINUTES }))) {
      return ok({ referralId: referral.id });
    }
    if (referral.lastCheck?.at.epochMilliseconds !== seenCheckAt?.epochMilliseconds) {
      return err({ code: 'promotions.referral-changed' });
    }
    // A look or a decision that ends between that read and this write is on the row by now.
    if (!(await deps.referrals.requestRelease(market, referral.id, adminId, seenCheckAt, now))) {
      return err({ code: 'promotions.referral-changed' });
    }
    await publishCheck(deps, context, referral.id);
    await deps.audit.record(
      context,
      ReferralReleaseRequested.entry(referral.id, { after: heldAudit(referral) }),
    );
    return ok({ referralId: referral.id });
  });
}

/**
 * An admin refuses a held referral: nobody is rewarded for it, for good. Works while promotions are
 * off, because it spends nothing.
 */
export async function refuseReferral(
  deps: PromotionsDependencies,
  context: CallContext,
  input: { readonly referralId?: unknown; readonly reason?: unknown },
): Promise<Result<ReferralCheckAsked, PromotionsFailure>> {
  const adminId = adminAccountId(context);
  if (adminId === null) return err({ code: 'access.denied' });
  const reason = REFERRAL_REFUSAL_REASONS.find((one) => one === input?.reason);
  if (reason === undefined) return err(invalid('reason', 'value'));
  const held = await readHeld(deps, context, input);
  if (!held.ok) return held;
  const { market } = context;
  return deps.unitOfWork.run<ReferralCheckAsked, PromotionsFailure>(market, async () => {
    const refused = await deps.referrals.decideHeld(
      market,
      held.value.id,
      { status: 'REJECTED', reason },
      adminId,
      deps.clock.now(),
    );
    if (!refused) return err({ code: 'promotions.referral-decided' });
    await deps.audit.record(
      context,
      ReferralRefused.entry(held.value.id, {
        after: { ...heldAudit(held.value), reason: auditCode(reason) },
      }),
    );
    return ok({ referralId: held.value.id });
  });
}

/**
 * An admin opens a refused referral again, once, after the buyer asked support for a person to look
 * (the promise of the terms and the privacy text). It waits under Needs review like any held one, and
 * the worker looks at it at once; paying still takes a release. Every reopening takes a fresh code
 * for that very referral, because after it a person may pay over one card for both.
 */
export async function reopenReferral(
  deps: PromotionsDependencies,
  context: CallContext,
  input: {
    readonly referralId?: unknown;
    readonly reason?: unknown;
    readonly ticketRef?: unknown;
  },
): Promise<Result<ReferralCheckAsked, PromotionsFailure>> {
  const adminId = adminAccountId(context);
  if (adminId === null) return err({ code: 'access.denied' });
  const reason = REFERRAL_REOPEN_REASONS.find((one) => one === input?.reason);
  if (reason === undefined) return err(invalid('reason', 'value'));
  const ticketRef = input?.ticketRef;
  if (!isTicketRef(ticketRef)) return err(invalid('ticketRef', 'format'));
  const switched = await activeSettings(deps, context);
  if (!switched.ok) return switched;
  const read = await readForDecision(deps, context, input, 'REJECTED');
  if (!read.ok) return read;
  const { market } = context;
  const { id } = read.value;
  return deps.unitOfWork.run<ReferralCheckAsked, PromotionsFailure>(market, async () => {
    const refused = await deps.referrals.find(market, id);
    if (
      refused?.status !== 'REJECTED' ||
      refused.rejectReason === null ||
      refused.qualifyingOrderId === null ||
      refused.reopened !== null
    ) {
      return err({ code: 'promotions.referral-not-reopenable' });
    }
    const spent = await deps.stepUp.consume(context, PROMOTIONS_REFERRAL_REOPEN_STEP_UP, id);
    if (!spent.ok) {
      const failure = stepUpFailure(spent.error);
      return err(failure.code === 'second-factor.required' ? { ...failure, subject: id } : failure);
    }
    const from = refused.rejectReason;
    const reopened = await deps.referrals.reopenRefused(
      market,
      refused,
      { at: deps.clock.now(), by: adminId, from, reason, ticketRef },
      lastCheckOfRefused(refused),
    );
    if (!reopened) return err({ code: 'promotions.referral-not-reopenable' });
    await publishCheck(deps, context, id);
    await deps.audit.record(
      context,
      ReferralReopened.entry(id, {
        after: {
          refusedFor: auditCode(from),
          refusedAt: refused.decidedAt!,
          reason: auditCode(reason),
          orderId: refused.qualifyingOrderId,
          stepUpSessionId: spent.value.sessionId,
          stepUpVerifiedAt: spent.value.verifiedAt,
        },
      }),
    );
    return ok({ referralId: id });
  });
}

// --- the worker's check -------------------------------------------------------------------------

export interface ReferralCheckInput {
  readonly delivery: EventDelivery;
  readonly referralId: unknown;
}

/** What was read outside the unit. */
interface Facts {
  readonly order: DeliveredSellerOrderFacts;
  readonly anchor: PayoutAnchor;
  readonly broughtBy: 'yes' | 'no';
  readonly check: ReferralCheck;
  /** Who of the two has no account any more. */
  readonly erased: ReadonlySet<Id<'Account'>>;
  readonly points: InvitePointsNow;
}

/** Decides in one unit: pays when a release is wanted and nothing stands against it. */
async function lookInUnit(
  deps: PromotionsDependencies,
  context: CallContext,
  settings: PromotionsSettings | null,
  id: Id<'Referral'>,
  { order, anchor, broughtBy, check, erased, points }: Facts,
  causedBy: Id<'event'>,
): Promise<Result<readonly CreditRecord[] | null, CreditFlowFailure>> {
  const { market } = context;
  const now = deps.clock.now();
  const seen = await deps.referrals.find(market, id);
  if (seen === null) return ok(null);
  const program = await lockProgram(deps, context, seen);
  if (program === 'busy') return tryAgain();
  // Read again under the lock: a person may have decided meanwhile.
  const referral = await deps.referrals.find(market, id);
  if (referral === null || referral.status !== 'HELD') return ok(null);

  const findings: ReferralFinding[] = [
    ...(check.sameCard ? (['SAME_CARD'] as const) : []),
    ...check.doubts,
  ];
  // One card for both stays proven: a later look cannot read the cards, or compares newer payments.
  if (referral.lastCheck?.findings.includes('SAME_CARD') && !findings.includes('SAME_CARD')) {
    findings.push('SAME_CARD');
  }
  if (broughtBy === 'no') findings.push('OTHER_SOURCE');
  // Its return period is not over, or its payout is held: it can still be returned.
  if (anchor.onHold || anchor.eligibleAt.epochMilliseconds > now.epochMilliseconds) {
    findings.push('ORDER_ON_HOLD');
  }
  if (anchor.disputeLost) findings.push('ORDER_DISPUTED');
  const kept = order.goodsPaid.amount;
  if (kept < 1n || (program !== null && kept < minFirstOrderOf(program))) {
    findings.push('ORDER_RETURNED');
  }
  const full =
    program === null || settings === null || order.goodsPaid.currency !== settings.currency
      ? null
      : payFor(program, settings, order, now, priceOf(points));
  const pay = full === null ? null : payThoseThere(full, referral, erased);
  if (program === null || settings === null || pay === null || pay.mode !== 'REAL') {
    findings.push('NOT_PAYABLE');
  } else {
    if (givesPoints(pay) && !points.known) return tryAgain();
    if (await capReached(deps, context, referral, program.promotion, pay)) {
      findings.push('CAP_REACHED');
    }
    const short = await locked(() =>
      shortageOf(deps, context, settings, program, pay, points, now),
    );
    if (!short.ok) return tryAgain();
    if (short.value !== null) findings.push(short.value);
  }

  const wanted = referral.releaseRequest;
  const weighed: readonly ReferralFinding[] = [
    ...(referral.holdReasons ?? []),
    ...(referral.lastCheck?.findings ?? []),
  ];
  const stops = findings.some(
    (one) => isReferralBlock(one, referral.reopened !== null) || !weighed.includes(one),
  );
  // Decided or asked for meanwhile: the next attempt sees the row as it is then.
  if (!(await deps.referrals.recordCheck(market, id, findings, wanted?.at ?? null, now))) {
    return tryAgain();
  }
  if (wanted === null) return ok(null);
  if (stops || settings === null || pay === null) {
    await deps.audit.record(
      context,
      ReferralReleaseStopped.entry(id, {
        after: { requestedBy: wanted.by, findings: findings.map(auditCode) },
      }),
    );
    return ok(null);
  }
  const released = await deps.referrals.decideHeld(
    market,
    id,
    { status: 'QUALIFIED', costMinor: pay.costMinor },
    wanted.by,
    now,
  );
  if (!released) return ok(null);
  await deps.audit.record(
    context,
    ReferralReleased.entry(id, {
      after: {
        ...heldAudit(referral),
        requestedBy: wanted.by,
        // What was overruled, and by whom it was opened again: one admin may do both.
        findings: findings.map(auditCode),
        reopenedBy: referral.reopened?.by ?? null,
        total: auditMoney(pay.costMinor, settings.currency),
      },
    }),
  );
  const credits = await reserveRewards(
    deps,
    context,
    settings,
    referral,
    order.orderId,
    pay,
    now,
    causedBy,
  );
  return credits.ok ? credits : tryAgain();
}

/**
 * `check-held-referral`, for `promotions.referral-check-requested.v1`: looks at a held referral again
 * and, when an admin wants it released, pays it or gives it back with what was found. A repeat of a
 * delivery finishes credits an earlier attempt reserved.
 */
export async function checkHeldReferral(
  deps: PromotionsDependencies,
  context: CallContext,
  input: ReferralCheckInput,
): Promise<Result<CreditFlowOutput, CreditFlowFailure>> {
  const id = idOf<'Referral'>(input?.referralId);
  if (id === null) return err({ code: 'validation.failed' });
  const { delivery } = input;
  const { market } = context;
  const pay = async (credits: readonly CreditRecord[], gone?: ReadonlySet<Id<'Account'>>) => {
    const settlements = await grantPending(deps, context, credits, gone);
    return settlements === null
      ? tryAgain()
      : settleAndHandle(deps, context, delivery, settlements, 'issued');
  };

  const read = await deps.unitOfWork.run(
    market,
    async () => {
      const referral = await deps.referrals.find(market, id);
      const credits =
        referral?.status !== 'QUALIFIED'
          ? []
          : [
              await deps.credits.findBySource(market, 'REFERRER_REWARD', id),
              await deps.credits.findBySource(market, 'REFEREE_REWARD', id),
            ].flatMap((credit) => (credit === null ? [] : [credit]));
      return ok({ referral, credits });
    },
    { readOnly: true },
  );
  if (!read.ok) return tryAgain();
  const { referral, credits } = read.value;
  if (credits.some((credit) => credit.status === 'PENDING')) return pay(credits);
  if (
    referral === null ||
    referral.status !== 'HELD' ||
    referral.qualifyingOrderId === null ||
    referral.qualifyingSellerOrderId === null
  ) {
    return handled(deps, context, delivery, 'nothing');
  }
  // Several clicks on "Compare again" before the first look ended: one look answers them all.
  const recently = deps.clock.now().subtract({ seconds: LOOK_AGAIN_SECONDS });
  if (referral.releaseRequest == null && isAfter(referral.lastCheck?.at, recently)) {
    return handled(deps, context, delivery, 'nothing');
  }

  const switched = await switchState(deps, context);
  if (switched === 'fault') return tryAgain();
  const orderId = referral.qualifyingOrderId;
  const sellerOrderId = referral.qualifyingSellerOrderId;
  const order = await deps.orderFacts.read(context, { orderId, sellerOrderId });
  const anchor = await deps.payoutAnchors.anchorOf(context, sellerOrderId);
  const broughtBy = await broughtByReferrer(deps, context, referral);
  const erased = await erasedOf(deps, context, referral);
  if (!order.known || !anchor.known || broughtBy === 'unknown' || erased === null) {
    logger.warn({
      msg: 'promotions.referral-check.facts-unknown',
      referralId: id,
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
    return tryAgain();
  }
  const check = await compareAccounts(deps, context, referral, orderId);
  const points = await deps.invitePoints.now(context);
  const looked = await deps.unitOfWork.run(market, () =>
    lookInUnit(
      deps,
      context,
      switched === 'off' ? null : switched,
      id,
      { order: order.value, anchor: anchor.value, broughtBy, check, erased, points },
      delivery.eventId,
    ),
  );
  if (!looked.ok) return looked;
  if (looked.value === null) return handled(deps, context, delivery, 'held');
  return pay(looked.value, await endCouponsOfErased(deps, context, referral));
}
