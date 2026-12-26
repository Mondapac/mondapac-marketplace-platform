import { ok } from '@mondapac/shared-kernel';
import type { MarketContext } from '@mondapac/shared-kernel';
import type { LoyaltyDependencies } from './loyalty-dependencies';
import type { PointsRepository } from './ports/points.repository';

/** Reads the ledger in a unit of its own. */
export async function readPoints<T>(
  { unitOfWork, points }: Pick<LoyaltyDependencies, 'unitOfWork' | 'points'>,
  market: MarketContext,
  work: (points: PointsRepository) => Promise<T>,
): Promise<T> {
  const read = await unitOfWork.run<T, never>(market, async () => ok(await work(points)), {
    readOnly: true,
  });
  if (!read.ok) throw new Error('unreachable: the unit has no failure');
  return read.value;
}
