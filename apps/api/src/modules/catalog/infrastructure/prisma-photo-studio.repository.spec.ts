import type { MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import { PrismaPhotoStudioRepository } from './prisma-photo-studio.repository';

// Each count is its own statement under read committed, so rows added between them can leave the
// legacy count above the total. The repository must not report that (flaky photo studio db-spec).
function repoWithCounts(counts: number[]): PrismaPhotoStudioRepository {
  const count = jest.fn();
  for (const c of counts) count.mockResolvedValueOnce(c);
  const prisma = { tx: () => ({ catalogProductImage: { count } }) } as unknown as PrismaService;
  return new PrismaPhotoStudioRepository(prisma);
}

const market = { marketId: 'AU', tenantId: 't' } as unknown as MarketContext;
const work = { settingsVersion: 1, engineVersion: 'studio-1' } as never;

describe('PrismaPhotoStudioRepository.countReprocessCandidates', () => {
  it('never reports fewer photos than legacy photos when rows arrive between the two counts', async () => {
    const result = await repoWithCounts([15, 16]).countReprocessCandidates(market, work, {
      legacy: true,
    });
    expect(result).toEqual({ photos: 16, legacy: 16 });
  });

  it('leaves consistent counts and the no-legacy request alone', async () => {
    expect(
      await repoWithCounts([20, 3]).countReprocessCandidates(market, work, { legacy: true }),
    ).toEqual({ photos: 20, legacy: 3 });
    expect(await repoWithCounts([7]).countReprocessCandidates(market, work)).toEqual({
      photos: 7,
      legacy: null,
    });
  });
});
