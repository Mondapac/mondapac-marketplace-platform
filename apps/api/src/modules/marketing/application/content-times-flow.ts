import { ok } from '@mondapac/shared-kernel';
import type { CallContext, Result } from '@mondapac/shared-kernel';
import type { ContentRef } from '../domain/content';
import type { MarketingDependencies } from './marketing-dependencies';
import type { PlannedTime } from './ports/campaign.repository';

/** By `contentKey`; a piece that no planned campaign holds is absent. */
export type ContentTimes = ReadonlyMap<string, readonly PlannedTime[]>;
export type ContentTimesDependencies = Pick<
  MarketingDependencies,
  'unitOfWork' | 'campaigns' | 'policy'
>;

/**
 * The times of the planned campaigns that hold each piece of site content, those that are over
 * included. Nothing, without a read, while the Market does not show content by campaign dates.
 */
export function contentTimes(
  deps: ContentTimesDependencies,
  context: CallContext,
  refs: readonly ContentRef[],
): Promise<Result<ContentTimes, never>> {
  if (refs.length === 0 || deps.policy.settings(context.market)?.campaignDisplay !== true) {
    return Promise.resolve(ok(new Map()));
  }
  return deps.unitOfWork.run<ContentTimes, never>(
    context.market,
    async () => ok(await deps.campaigns.plannedTimesOf(context.market, refs)),
    { readOnly: true },
  );
}
