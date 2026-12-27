import { Temporal } from '@mondapac/shared-kernel';
import type { CallContext, Id } from '@mondapac/shared-kernel';
import { CoFundingOptInChanged } from '../domain/audit';
import { GOODS_FIELDS, GOODS_TARGETS } from '../domain/goods-target';
import type { PromotionRecord } from '../domain/promotion';
import { sameHours } from '../domain/promotion-hours';
import type { PromotionsDependencies } from './promotions-dependencies';

// What the sellers of a co-funded campaign agreed to, and what happens when it changes.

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
export function sellerTermsChanged(before: PromotionRecord, after: PromotionRecord): boolean {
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
export async function withdrawOptIns(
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
