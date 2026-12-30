import { ok } from '@mondapac/shared-kernel';
import type { MarketContext } from '@mondapac/shared-kernel';
import type {
  FixedListCount,
  FixedListCoverageSource,
  FixedListName,
  FixedListText,
} from '../../../platform/languages/fixed-list-coverage';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { UnitOfWork } from '../../../platform/unit-of-work/unit-of-work';

/**
 * Certification's fixed list for the languages publish gate (language module build phase 10): of
 * the active certificate types, how many have a name in the language on their published revision.
 * With those names for the flag "Needs human review". Each read is one read-only unit of its own.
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

  async names(
    market: MarketContext,
    language: string,
    original: string,
  ): Promise<readonly FixedListText[]> {
    const read = await this.unitOfWork.run(
      market,
      async () =>
        ok(
          await this.prisma.tx(market).certificationType.findMany({
            where: { marketId: market.marketId, status: 'active' },
            orderBy: { code: 'asc' },
            select: {
              code: true,
              publishedRevision: {
                select: {
                  texts: {
                    where: { locale: { in: [language, original] } },
                    select: { locale: true, name: true },
                  },
                },
              },
            },
          }),
        ),
      { readOnly: true },
    );
    if (!read.ok) throw new Error('certification.fixed-lists-unreadable');
    return read.value.flatMap(({ code, publishedRevision }) => {
      const nameIn = (locale: string) =>
        publishedRevision?.texts.find((row) => row.locale === locale)?.name ?? null;
      const name = nameIn(language);
      return name === null
        ? []
        : [
            {
              list: 'certificates' as const,
              ref: `certificate:${code}`,
              flagKey: `certificate:${code}`,
              name,
              original: nameIn(original),
            },
          ];
    });
  }
}
