import { ok } from '@mondapac/shared-kernel';
import type { MarketContext } from '@mondapac/shared-kernel';
import type {
  FixedListCount,
  FixedListCoverageSource,
  FixedListName,
} from '../../../platform/languages/fixed-list-coverage';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';

/**
 * Certification's fixed list for the languages publish gate (language module build phase 10): of
 * the active certificate types, how many have a name in the language on their published revision.
 * Counts only, in one read-only unit of its own.
 */
export class PrismaCertificationFixedLists implements FixedListCoverageSource {
  readonly lists: readonly FixedListName[] = ['certificates'];

  constructor(
    private readonly prisma: PrismaService,
    private readonly unitOfWork: UnitOfWork,
  ) {}

  async count(market: MarketContext, language: string): Promise<readonly FixedListCount[]> {
    const read = await this.unitOfWork.run(
      market,
      async () => {
        const db = this.prisma.tx(market);
        const where = { marketId: market.marketId, status: 'active' };
        const total = await db.certificationType.count({ where });
        const translated = await db.certificationType.count({
          where: { ...where, publishedRevision: { is: { texts: { some: { locale: language } } } } },
        });
        return ok({ total, translated });
      },
      { readOnly: true },
    );
    if (!read.ok) throw new Error('certification.fixed-lists-unreadable');
    return [{ list: 'certificates', ...read.value }];
  }
}
