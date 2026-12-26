import type { CallContext } from '@mondapac/shared-kernel';
import { marketOccasions, type MarketOccasion } from '../domain/occasion-list';
import type { MarketingDependencies } from './marketing-dependencies';
import type { MarketingSettings } from './ports/marketing-policy';

/** Every occasion of the Market, hidden and removed ones too. Inside a unit. */
export async function occasionsOf(
  deps: Pick<MarketingDependencies, 'occasions'>,
  { market }: CallContext,
  { startingOccasions }: MarketingSettings,
): Promise<readonly MarketOccasion[]> {
  return marketOccasions(startingOccasions, await deps.occasions.all(market));
}
