import { Logger } from '@nestjs/common';
import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import {
  checkReferral,
  sharedWithFriends,
  type ReferralMatches,
  type ReferralRecord,
} from '../domain/credit';
import type { PromotionsDependencies } from './promotions-dependencies';

const logger = new Logger('PromotionsReferralComparison');

export type ReferralCheck = ReturnType<typeof checkReferral>;

/** The referrer's newest other friends with an order; a Market rewards no more than about as many. */
export const COMPARED_FRIENDS = 10;
/** Each comparison can read ten payments at Stripe, whose rate live payments need. */
const FRIENDS_TOGETHER = 3;
/** No more friends are begun after this: the check also runs in event handlers, which have 20 s. */
export const FRIENDS_BUDGET_MS = 8_000;

/**
 * The abuse check of a referral (R16): the qualifying order against the referrer's own paid orders,
 * and against those of the other friends the referrer brought, because one person with several new
 * accounts shares nothing with the referrer. One card with the referrer refuses it; everything else
 * that is shared is for a person to weigh. Outside any unit.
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
  return check === 'same-card' ? check : [...check, ...sharedWithFriends(friends)];
}

async function compareFriends(
  deps: Pick<PromotionsDependencies, 'referralSignals' | 'referrals' | 'unitOfWork'>,
  context: CallContext,
  referral: ReferralRecord,
  orderId: Id<'Order'>,
): Promise<readonly ReferralMatches[]> {
  const { market } = context;
  const read = await deps.unitOfWork.run(
    market,
    async () =>
      ok(
        await deps.referrals.listOrderedByReferrer(
          market,
          referral.referrerAccountId,
          COMPARED_FRIENDS + 1,
        ),
      ),
    { readOnly: true },
  );
  // A list that cannot be read is a fault of the moment: the caller tries again.
  if (!read.ok) throw new Error('promotions.referral-friends-unreadable');
  const others = read.value.filter((one) => one.id !== referral.id).slice(0, COMPARED_FRIENDS);
  const matches: ReferralMatches[] = [];
  const started = performance.now();
  for (let from = 0; from < others.length; from += FRIENDS_TOGETHER) {
    if (performance.now() - started > FRIENDS_BUDGET_MS) {
      logger.warn({
        msg: 'promotions.referral-friends-partly-compared',
        referralId: referral.id,
        compared: from,
        friends: others.length,
        marketId: market.marketId,
        correlationId: context.correlationId,
      });
      break;
    }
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
  return matches;
}
