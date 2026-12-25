import { Logger } from '@nestjs/common';
import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import {
  checkReferral,
  sharedWithFriends,
  type ReferralMatches,
  type ReferralRecord,
  type ReferralStatus,
} from '../domain/credit';
import type { PromotionsDependencies } from './promotions-dependencies';

const logger = new Logger('PromotionsReferralComparison');

export type ReferralCheck = ReturnType<typeof checkReferral>;

/** The other friends with an order that are compared, those who were paid first. */
export const COMPARED_FRIENDS = 10;
/** Of these the compared ones are chosen; who brings more friends than this waits for a person. */
const READ_FRIENDS = 200;
const RANK: Partial<Record<ReferralStatus, number>> = { QUALIFIED: 0, HELD: 1, WAITING: 1 };
/** Each comparison can read ten payments at Stripe, whose rate live payments need. */
const FRIENDS_TOGETHER = 3;
/** No more friends are begun after this: the check also runs in event handlers, which have 20 s. */
export const FRIENDS_BUDGET_MS = 8_000;

/**
 * The abuse check of a referral (R16): the qualifying order against the referrer's own paid orders,
 * and against those of the other friends the referrer brought, because one person with several new
 * accounts shares nothing with the referrer. One card with the referrer refuses it; everything else
 * that is shared, and every friend who could not be compared, is for a person to weigh. Outside any
 * unit.
 */
export async function compareAccounts(
  deps: Pick<PromotionsDependencies, 'referralSignals' | 'referrals' | 'unitOfWork'>,
  context: CallContext,
  referral: ReferralRecord,
  orderId: Id<'Order'>,
): Promise<ReferralCheck> {
  const { referrerAccountId } = referral;
  const [own, friends] = await Promise.all([
    deps.referralSignals.compare(context, { otherAccountId: referrerAccountId, orderId }),
    compareFriends(deps, context, referral, orderId),
  ]);
  const check = checkReferral(own);
  if (check === 'same-card') return check;
  return [...check, ...sharedWithFriends(friends.matches, friends.areAllCompared)];
}

async function compareFriends(
  deps: Pick<PromotionsDependencies, 'referralSignals' | 'referrals' | 'unitOfWork'>,
  context: CallContext,
  referral: ReferralRecord,
  orderId: Id<'Order'>,
): Promise<{ readonly matches: readonly ReferralMatches[]; readonly areAllCompared: boolean }> {
  const { market } = context;
  const read = await deps.unitOfWork.run(
    market,
    async () =>
      ok(
        await deps.referrals.listOrderedByReferrer(
          market,
          referral.referrerAccountId,
          READ_FRIENDS,
        ),
      ),
    { readOnly: true },
  );
  // A list that cannot be read is a fault of the moment: the caller tries again.
  if (!read.ok) throw new Error('promotions.referral-friends-unreadable');
  const friends = read.value
    .filter((one) => one.id !== referral.id)
    .sort((a, b) => (RANK[a.status] ?? 2) - (RANK[b.status] ?? 2));
  const others = friends.slice(0, COMPARED_FRIENDS);
  const matches: ReferralMatches[] = [];
  const started = performance.now();
  for (let from = 0; from < others.length; from += FRIENDS_TOGETHER) {
    if (performance.now() - started > FRIENDS_BUDGET_MS) break;
    matches.push(
      ...(await Promise.all(
        others.slice(from, from + FRIENDS_TOGETHER).map((one) =>
          deps.referralSignals.compare(context, {
            otherAccountId: one.refereeAccountId,
            orderId,
          }),
        ),
      )),
    );
  }
  const areAllCompared = matches.length === friends.length;
  if (!areAllCompared) {
    logger.warn({
      msg: 'promotions.referral-friends-partly-compared',
      referralId: referral.id,
      compared: matches.length,
      friends: friends.length,
      marketId: market.marketId,
      correlationId: context.correlationId,
    });
  }
  return { matches, areAllCompared };
}
