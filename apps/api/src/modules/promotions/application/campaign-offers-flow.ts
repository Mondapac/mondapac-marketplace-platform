import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import {
  MAX_CAMPAIGN_OFFERS,
  type CampaignOffer,
  type CampaignOffersFailure,
} from '../contracts/promotions-campaign.facade';
import { displayStatusOf } from '../domain/display-status';
import { adminAccountId } from './caller';
import { activeSettings } from './market-switch';
import type { PromotionsDependencies } from './promotions-dependencies';
import { usageWithCredits } from './read-flow';

/** The promotions of a marketing campaign with their state and spend. Reads only. */
export async function campaignOffers(
  deps: PromotionsDependencies,
  context: CallContext,
  request: { readonly promotionIds: readonly Id<'Promotion'>[] },
): Promise<Result<readonly CampaignOffer[], CampaignOffersFailure>> {
  if (adminAccountId(context) === null) return err({ code: 'access.denied' });
  const ids = [...new Set(request.promotionIds)];
  if (ids.length < 1 || ids.length > MAX_CAMPAIGN_OFFERS) return err({ code: 'validation.failed' });
  const switched = await activeSettings(deps, context);
  if (!switched.ok) return switched;
  return deps.unitOfWork.run<readonly CampaignOffer[], CampaignOffersFailure>(
    context.market,
    async () => {
      const now = deps.clock.now();
      const records = await deps.promotions.findMany(context.market, ids);
      const found = records.map((record) => record.id);
      const usage = await usageWithCredits(
        deps,
        context,
        records,
        await deps.promotions.usageOf(context.market, found),
      );
      const joined = await deps.optIns.liveSellers(
        context.market,
        records.filter((record) => record.funding === 'CO_FUNDED').map((record) => record.id),
      );
      return ok(
        records.map((record) => {
          const used = usage.get(record.id);
          const spentMinor = used?.spentMinor ?? 0n;
          return {
            id: record.id,
            name: record.name,
            type: record.type,
            code: record.code,
            funding: record.funding,
            platformOwned: record.ownerSellerId === null,
            status: displayStatusOf({ ...record, spentMinor }, now),
            startsAt: record.startsAt,
            endsAt: record.endsAt,
            testMode: record.testMode,
            currency: record.currency,
            budgetMinor: record.budgetMinor,
            spentMinor,
            platformSpentMinor: used?.platformShareMinor ?? 0n,
            joinedSellers: joined.get(record.id)?.length ?? 0,
          };
        }),
      );
    },
    { readOnly: true },
  );
}
