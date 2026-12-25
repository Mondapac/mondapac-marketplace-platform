import { err, ok, parseId } from '@mondapac/shared-kernel';
import type { CallContext, Result, Temporal } from '@mondapac/shared-kernel';
import type { ReferralFacts, SellerReferral } from '../domain/seller-referral';
import type { MarketingFailure } from './failures';
import type { SellerReferralDependencies } from './seller-referral-dependencies';

// What both the hourly check and the event of a closed referral need (marketing plan PR 3.6).

/** What is known of the two shops now; nothing when any part of it cannot be read. */
export async function compareShops(
  deps: SellerReferralDependencies,
  context: CallContext,
  { sellerId, referringSellerId }: SellerReferral,
  /**
   * A bank account changed after `since` is a doubt, and so is a shop that waits after a change,
   * unless an admin saw that (`settled`).
   */
  { since, settled }: { readonly since: Temporal.Instant; readonly settled: boolean },
): Promise<ReferralFacts | 'unavailable'> {
  const pair = [sellerId, referringSellerId] as const;
  const business = await deps.shops.sameBusiness(context, ...pair);
  const owner = await deps.shops.sameOwner(context, ...pair);
  const selling = await deps.shops.selling(context, pair);
  const bankAccount = await deps.bankAccounts.same(context, ...pair);
  if (
    business === 'unavailable' ||
    owner === 'unavailable' ||
    selling === 'unavailable' ||
    bankAccount === 'unavailable'
  ) {
    return 'unavailable';
  }
  let bankAccountChanged = false;
  for (const one of pair) {
    const change = await deps.bankAccounts.change(context, one, since);
    if (change === 'unavailable') return 'unavailable';
    if (change.changed || (change.waiting && !settled)) bankAccountChanged = true;
  }
  return {
    business,
    owner,
    bankAccount,
    bankAccountChanged,
    shopSells: selling.has(sellerId),
    referrerSells: selling.has(referringSellerId),
  };
}

/** Takes back what is left of one closed referral's rewards; safe to repeat. */
export async function closeRewards(
  deps: SellerReferralDependencies,
  context: CallContext,
  referral: SellerReferral,
): Promise<'closed' | 'changed' | 'unavailable'> {
  const { market } = context;
  if (referral.rejectReason === null) throw new Error('marketing: a closed referral has a reason');
  if ((await deps.rewards.close(context, referral.id, referral.rejectReason)) !== 'closed') {
    return 'unavailable';
  }
  const next: SellerReferral = {
    ...referral,
    rewardState: 'CANCELLED',
    givingSince: null,
    version: referral.version + 1,
  };
  const written = await deps.unitOfWork.run(market, async () =>
    ok(await deps.referrals.update(market, next)),
  );
  return written.ok && written.value === 'updated' ? 'closed' : 'changed';
}

/** The same for the event of a closed referral: `nothing` when its rewards are closed already. */
export async function closeRewardsOf(
  deps: SellerReferralDependencies,
  context: CallContext,
  rawId: string,
): Promise<Result<'closed' | 'nothing', MarketingFailure>> {
  const id = parseId<'SellerReferral'>(rawId);
  if (!id.ok) return err({ code: 'marketing.not-found' });
  const read = await deps.unitOfWork.run<SellerReferral | null, never>(
    context.market,
    async () => ok(await deps.referrals.find(context.market, id.value)),
    { readOnly: true },
  );
  if (!read.ok) return read;
  const referral: SellerReferral | null = read.value;
  if (referral === null) return err({ code: 'marketing.not-found' });
  if (referral.status !== 'REJECTED' || referral.rewardState === 'CANCELLED') return ok('nothing');
  const outcome = await closeRewards(deps, context, referral);
  // `changed`: the hourly check wrote it at the same moment.
  if (outcome === 'unavailable') return err({ code: 'marketing.unavailable' });
  return ok(outcome === 'closed' ? 'closed' : 'nothing');
}
