import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { BrandPickCandidate, BrandPicker } from '../application/ports/brand-picker';
import type { BrandState } from '../domain/brand';
import { likeLiteral } from './like-literal';
import { resolveActiveBrandId } from './prisma-brand.assigner';
import { brandStateOf } from './prisma-brand.repository';

/**
 * {@link BrandPicker} on `catalog.brands` and `brand_aliases` (brands v2 phase 4). Brand rows are
 * exempt from the market scope; only active brands are read.
 */
export class PrismaBrandPicker implements BrandPicker {
  constructor(private readonly prisma: PrismaService) {}

  async findActive(
    market: MarketContext,
    search: string | null,
    limit: number,
  ): Promise<readonly BrandPickCandidate[]> {
    const typed = search === null ? null : likeLiteral(search);
    const include = {
      aliases: { orderBy: [{ alias: 'asc' as const }], select: { alias: true } },
    };
    // Names that start with the text first, so a short text never loses its best matches to the
    // cap of the wider read below.
    const leading =
      typed === null
        ? []
        : await this.prisma.tx(market).catalogBrand.findMany({
            where: { status: 'active', name: { startsWith: typed, mode: 'insensitive' } },
            orderBy: [{ name: 'asc' }, { id: 'asc' }],
            take: limit,
            include,
          });
    const wider = await this.prisma.tx(market).catalogBrand.findMany({
      where: {
        status: 'active',
        ...(typed === null
          ? {}
          : {
              OR: [
                { name: { contains: typed, mode: 'insensitive' } },
                { slug: { contains: typed.toLowerCase() } },
                { aliases: { some: { alias: { contains: typed, mode: 'insensitive' } } } },
              ],
            }),
      },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      take: limit,
      include,
    });
    const seen = new Set<string>();
    const rows = [...leading, ...wider].filter((row) => !seen.has(row.id) && seen.add(row.id));
    return rows.map((row) => ({
      brand: brandStateOf(row),
      aliases: row.aliases.map((alias) => alias.alias),
    }));
  }

  async resolve(market: MarketContext, value: string): Promise<BrandState | null> {
    const id = await resolveActiveBrandId(this.prisma, market, value);
    if (id === null) return null;
    const row = await this.prisma
      .tx(market)
      .catalogBrand.findFirst({ where: { id: id as Id<'Brand'> } });
    return row === null ? null : brandStateOf(row);
  }
}
