import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import {
  MAX_SAVED_PAGE_LAYOUTS,
  type PageLayoutRepository,
  type SavedPageLayout,
} from '../application/ports/page-layout.repository';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

const SELECT = {
  id: true,
  name: true,
  templateKey: true,
  placements: true,
  layout: true,
  createdAt: true,
  createdBy: true,
} as const;

type Row = {
  id: string;
  name: string;
  templateKey: string;
  placements: unknown;
  layout: unknown;
  createdAt: Date;
  createdBy: string;
};

const recordOf = (row: Row): SavedPageLayout => ({
  id: row.id as Id<'StorefrontPageLayout'>,
  name: row.name,
  templateKey: row.templateKey,
  placements: row.placements,
  layout: row.layout,
  createdAt: toInstant(row.createdAt),
  createdBy: row.createdBy as Id<'Account'>,
});

/** {@link PageLayoutRepository} on `storefront.page_layouts`, scoped by `marketId` in every `where`. */
export class PrismaPageLayoutRepository implements PageLayoutRepository {
  constructor(private readonly prisma: PrismaService) {}

  async list(market: MarketContext): Promise<readonly SavedPageLayout[]> {
    const rows = await this.prisma.tx(market).storefrontPageLayout.findMany({
      where: { marketId: market.marketId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: MAX_SAVED_PAGE_LAYOUTS,
      select: SELECT,
    });
    return rows.map(recordOf);
  }

  async find(market: MarketContext, id: Id<'StorefrontPageLayout'>) {
    const row = await this.prisma.tx(market).storefrontPageLayout.findFirst({
      where: { marketId: market.marketId, id },
      select: SELECT,
    });
    return row === null ? null : recordOf(row);
  }

  count(market: MarketContext): Promise<number> {
    return this.prisma.tx(market).storefrontPageLayout.count({
      where: { marketId: market.marketId },
    });
  }

  async insert(market: MarketContext, layout: SavedPageLayout): Promise<void> {
    await this.prisma.tx(market).storefrontPageLayout.create({
      data: {
        id: layout.id,
        marketId: market.marketId,
        tenantId: market.tenantId,
        name: layout.name,
        templateKey: layout.templateKey,
        placements: layout.placements as object,
        ...(layout.layout === null ? {} : { layout: layout.layout as object }),
        createdAt: toDate(layout.createdAt),
        createdBy: layout.createdBy,
      },
      select: { id: true },
    });
  }

  async delete(market: MarketContext, id: Id<'StorefrontPageLayout'>): Promise<boolean> {
    const { count } = await this.prisma.tx(market).storefrontPageLayout.deleteMany({
      where: { marketId: market.marketId, id },
    });
    return count === 1;
  }
}
