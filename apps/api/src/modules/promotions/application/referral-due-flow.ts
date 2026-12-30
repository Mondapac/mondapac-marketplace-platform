import { Logger } from '@nestjs/common';
import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Result, Temporal } from '@mondapac/shared-kernel';
import { type ReferralRecord, type ReferralRejectReason } from '../domain/credit';
import {
  broughtByReferrer,
  grantPending,
  HELD_RECHECK_HOURS,
  qualifyInUnit,
  RETRY_AFTER_MINUTES,
  settleOnly,
  switchState,
  tryAgain,
  type CreditFlowFailure,
} from './credit-flow';
import type { PromotionsSettings } from './ports/promotions-policy';
import type { PromotionsDependencies } from './promotions-dependencies';
import { compareAccounts } from './referral-comparison';
import {
  endCouponsOfErased,
  erasedOf,
  minFirstOrderOf,
  payFor,
  readProgram,
} from './referral-reward';

// The referrals whose order can no longer be returned (FE-20261225-referral-reward-after-refund-window).
// A delivery only makes a referral WAITING until its seller order's payout release, which is the end
// of the return period; here everything is read and compared as it is then, and the referral is paid,
// held for a person or refused. An order that was returned meanwhile earns nothing, and the referral
// goes back to PENDING, so the friend's next order can still earn the reward while the window is open.

const logger = new Logger('PromotionsReferralsDue');

/** One look can read ten payments at Stripe. */
export const DECIDE_DUE_BATCH = 25;

export interface DecideDueReport {
  readonly rewarded: number;
  /** Waiting for a person now. */
  readonly held: number;
  readonly rejected: number;
  /** The order was returned: open again for another one, or expired. */
  readonly returned: number;
  /** Not decidable now; looked at again later. */
  readonly postponed: number;
}
type Outcome = keyof DecideDueReport;

async function decideOne(
  deps: PromotionsDependencies,
  context: CallContext,
  settings: PromotionsSettings,
  referral: ReferralRecord,
): Promise<Outcome> {
  const { market } = context;
  const { id } = referral;
  const now = deps.clock.now();
  const unit = <T>(work: () => Promise<T>) =>
    deps.unitOfWork.run<T, never>(market, async () => ok(await work()));
  // Put back: not due again until then, so it never keeps others out of a run.
  const later = async (why: string, until: Temporal.Instant): Promise<Outcome> => {
    await unit(() => deps.referrals.postpone(market, id, until));
    logger.warn({
      msg: 'promotions.referral-due.postponed',
      why,
      referralId: id,
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
    return 'postponed';
  };
  const soon = (why: string) => later(why, now.add({ minutes: RETRY_AFTER_MINUTES }));
  const muchLater = (why: string) => later(why, now.add({ hours: HELD_RECHECK_HOURS }));
  const orderId = referral.qualifyingOrderId!;
  const sellerOrderId = referral.qualifyingSellerOrderId!;
  const reject = async (reason: ReferralRejectReason): Promise<Outcome> => {
    const refused = { status: 'REJECTED', reason, orderId, sellerOrderId } as const;
    await unit(() => deps.referrals.decide(market, id, refused, now, 'WAITING'));
    return 'rejected';
  };

  const anchor = await deps.payoutAnchors.anchorOf(context, sellerOrderId);
  if (!anchor.known) return soon('anchor-unknown');
  const { eligibleAt, onHold, disputeLost } = anchor.value;
  if (disputeLost) return reject('ORDER_RETURNED');
  if (eligibleAt.epochMilliseconds > now.epochMilliseconds) {
    return later('not-released', eligibleAt);
  }
  if (onHold) return muchLater('order-on-hold');
  const facts = await deps.orderFacts.read(context, { orderId, sellerOrderId });
  if (!facts.known) return soon('facts-unknown');
  const order = facts.value;
  const broughtBy = await broughtByReferrer(deps, context, referral);
  if (broughtBy === 'unknown') return soon('source-unknown');
  if (broughtBy === 'no') return reject('OTHER_SOURCE');

  const program = await deps.unitOfWork.run(
    market,
    async () => ok(await readProgram(deps, context, referral, false)),
    { readOnly: true },
  );
  if (!program.ok) return soon('program-unknown');
  // Off for now (a paused older program, the tax ruling, the Market's limits): the friend earned it,
  // so it waits instead of being lost.
  if (program.value === null || order.goodsPaid.currency !== settings.currency) {
    return muchLater('not-payable');
  }
  const kept = order.goodsPaid.amount;
  if (kept < 1n || kept < minFirstOrderOf(program.value)) {
    const isOpen = referral.expiresAt.epochMilliseconds > now.epochMilliseconds;
    await unit(() =>
      isOpen
        ? deps.referrals.reopen(market, id)
        : deps.referrals.decide(market, id, { status: 'EXPIRED' }, now, 'WAITING'),
    );
    return 'returned';
  }
  if (payFor(program.value, settings, order, now, null)?.mode !== 'REAL')
    return muchLater('not-payable');

  const erased = await erasedOf(deps, context, referral);
  if (erased === null) return soon('accounts-unknown');
  const check = await compareAccounts(deps, context, referral, orderId);
  const points = await deps.invitePoints.now(context);
  const decided = await deps.unitOfWork.run(market, () =>
    qualifyInUnit(deps, context, settings, referral, 'WAITING', order, check, erased, points),
  );
  if (!decided.ok) return soon('busy');
  if (decided.value.kind === 'nothing') return soon('changed');
  if (decided.value.kind === 'decided') {
    return decided.value.outcome === 'held' ? 'held' : 'rejected';
  }
  const gone = await endCouponsOfErased(deps, context, referral);
  // The credits are reserved; what the wallet does not take now the grant job finishes.
  const settlements = await grantPending(deps, context, decided.value.credits, gone);
  if (settlements !== null) await settleOnly(deps, context, settlements);
  return 'rewarded';
}

/** The job: every WAITING referral whose return period is over, each on its own. */
export async function decideDueReferrals(
  deps: PromotionsDependencies,
  context: CallContext,
): Promise<Result<DecideDueReport, CreditFlowFailure>> {
  const { market } = context;
  const report = { rewarded: 0, held: 0, rejected: 0, returned: 0, postponed: 0 };
  const settings = await switchState(deps, context);
  if (settings === 'fault') return tryAgain();
  // While promotions are off nothing is decided; they all wait.
  if (settings === 'off') return ok(report);
  const due = await deps.unitOfWork.run(
    market,
    async () => ok(await deps.referrals.listDue(market, deps.clock.now(), DECIDE_DUE_BATCH)),
    { readOnly: true },
  );
  if (!due.ok) return tryAgain();
  for (const referral of due.value) {
    // Read for each one: a run takes a while, and nothing is paid after promotions went off.
    const current = await switchState(deps, context);
    if (current === 'off' || current === 'fault') break;
    try {
      report[await decideOne(deps, context, current, referral)] += 1;
    } catch (error) {
      report.postponed += 1;
      // Put back too, so that one that always fails does not stay at the front.
      const until = deps.clock.now().add({ minutes: RETRY_AFTER_MINUTES });
      await deps.unitOfWork
        .run(market, async () => ok(await deps.referrals.postpone(market, referral.id, until)))
        .catch(() => null);
      logger.warn({
        msg: 'promotions.referral-due.error',
        referralId: referral.id,
        marketId: market.marketId,
        correlationId: context.correlationId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return ok(report);
}
