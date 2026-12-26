import { err, ok } from '@mondapac/shared-kernel';
import type { CallContext, Id, Result } from '@mondapac/shared-kernel';
import {
  MAX_CAMPAIGN_OFFERS,
  type CampaignOffer,
  type CampaignOffersFailure,
} from '../contracts/promotions-campaign.facade';
import { displayStatusOf } from '../domain/display-status';
import { PromotionStoppedForBudget, auditCode } from '../domain/audit';
import { adminAccountId } from './caller';
import { activeSettings } from './market-switch';
import type { PromotionsDependencies } from './promotions-dependencies';
import { usageWithCredits } from './read-flow';
import { locked } from './shared';

/** The promotions of a marketing campaign with their state and spend. Reads only. */
export async function campaignOffers(
  deps: PromotionsDependencies,
  context: CallContext,
  request: { readonly promotionIds: readonly Id<'Promotion'>[] },
): Promise<Result<readonly CampaignOffer[], CampaignOffersFailure>> {
  if (adminAccountId(context) === null) return err({ code: 'access.denied' });
  const ids = namedIds(request);
  if (ids === null) return err({ code: 'validation.failed' });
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
            platformKept: record.systemPurpose != null,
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

type Named = { readonly promotionIds: readonly Id<'Promotion'>[] };

/** The ids once each, or null when there are none or too many. */
function namedIds(request: Named): readonly Id<'Promotion'>[] | null {
  const ids = [...new Set(request.promotionIds)];
  return ids.length < 1 || ids.length > MAX_CAMPAIGN_OFFERS ? null : ids;
}

/** What the platform paid through each promotion so far. Rule `system`. */
export async function campaignPlatformSpend(
  deps: PromotionsDependencies,
  context: CallContext,
  request: Named,
): Promise<Result<ReadonlyMap<Id<'Promotion'>, bigint>, CampaignOffersFailure>> {
  const ids = namedIds(request);
  if (ids === null) return err({ code: 'validation.failed' });
  const switched = await activeSettings(deps, context);
  if (!switched.ok) return switched;
  return deps.unitOfWork.run<ReadonlyMap<Id<'Promotion'>, bigint>, CampaignOffersFailure>(
    context.market,
    async () => {
      const records = await deps.promotions.findMany(context.market, ids);
      const usage = await usageWithCredits(
        deps,
        context,
        records,
        await deps.promotions.usageOf(
          context.market,
          records.map((record) => record.id),
        ),
      );
      return ok(
        new Map(
          records.map(
            (record) => [record.id, usage.get(record.id)?.platformShareMinor ?? 0n] as const,
          ),
        ),
      );
    },
    { readOnly: true },
  );
}

/** Pauses the live promotions of a campaign whose budget is used up. Rule `system`. */
export async function stopCampaignOffers(
  deps: PromotionsDependencies,
  context: CallContext,
  request: Named & { readonly campaignId: Id<'Campaign'> },
): Promise<Result<{ readonly stopped: number }, CampaignOffersFailure>> {
  const ids = namedIds(request);
  if (ids === null) return err({ code: 'validation.failed' });
  const switched = await activeSettings(deps, context);
  if (!switched.ok) return switched;
  let stopped = 0;
  const failures: unknown[] = [];
  const stopOne = (id: Id<'Promotion'>) =>
    deps.unitOfWork.run<boolean, CampaignOffersFailure>(context.market, async () => {
      const lock = await locked(() => deps.promotions.findForUpdate(context.market, id));
      if (!lock.ok || lock.value === null) return ok(false);
      const before = lock.value;
      if (before.status !== 'ACTIVE' || before.ownerSellerId !== null) return ok(false);
      if (before.systemPurpose != null) return ok(false);
      await deps.promotions.update(context.market, {
        ...before,
        status: 'PAUSED',
        pausedBy: 'ADMIN',
        updatedAt: deps.clock.now(),
      });
      await deps.audit.record(
        context,
        PromotionStoppedForBudget.entry(id, {
          before: { status: auditCode(before.status) },
          after: { status: 'paused', pausedBy: 'admin', campaignId: request.campaignId },
        }),
      );
      return ok(true);
    });
  for (const id of ids) {
    // One promotion that cannot be paused does not keep the others running.
    try {
      const done = await stopOne(id);
      if (!done.ok) return done;
      if (done.value) stopped += 1;
    } catch (error) {
      failures.push(error);
    }
  }
  if (failures.length > 0) {
    throw new Error(`${failures.length} promotions were not paused`, { cause: failures[0] });
  }
  return ok({ stopped });
}
