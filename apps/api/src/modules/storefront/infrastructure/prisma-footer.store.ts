import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  FooterStore,
  FooterVersionKind,
  FooterVersionRecord,
} from '../application/ports/footer.store';
import { readStoredFooter } from '../domain/footer';

const toDate = (instant: { readonly epochMilliseconds: number }): Date =>
  new Date(instant.epochMilliseconds);

interface Row {
  readonly version: number;
  readonly kind: string;
  readonly document: unknown;
  readonly restoredFrom: number | null;
  readonly changedAt: Date;
  readonly changedBy: string;
}

/** A row read back: its document is checked again, so a row written outside the use case is never served. */
const recordOf = (row: Row): FooterVersionRecord => ({
  version: row.version,
  kind: row.kind as FooterVersionKind,
  document: readStoredFooter(row.document),
  restoredFrom: row.restoredFrom,
  changedAt: Temporal.Instant.fromEpochMilliseconds(row.changedAt.getTime()),
  changedBy: row.changedBy as Id<'Account'>,
});

/**
 * {@link FooterStore} on `storefront.footer_versions` (migration
 * `20261219000000_storefront_footer`). Every statement goes through `PrismaService.tx(market)`
 * with `marketId` at the top level of `where`; rows are inserted once.
 */
export class PrismaFooterStore implements FooterStore {
  constructor(private readonly prisma: PrismaService) {}

  async latest(market: MarketContext): Promise<FooterVersionRecord | null> {
    const row = await this.prisma.tx(market).storefrontFooterVersion.findFirst({
      where: { marketId: market.marketId },
      orderBy: { version: 'desc' },
    });
    return row === null ? null : recordOf(row);
  }

  async published(market: MarketContext, limit: number): Promise<readonly FooterVersionRecord[]> {
    const rows = await this.prisma.tx(market).storefrontFooterVersion.findMany({
      where: { marketId: market.marketId, kind: 'published' },
      orderBy: { version: 'desc' },
      take: limit,
    });
    return rows.map(recordOf);
  }

  async find(market: MarketContext, version: number): Promise<FooterVersionRecord | null> {
    const row = await this.prisma.tx(market).storefrontFooterVersion.findFirst({
      where: { marketId: market.marketId, version },
    });
    return row === null ? null : recordOf(row);
  }

  async append(
    market: MarketContext,
    record: Parameters<FooterStore['append']>[1],
  ): Promise<boolean> {
    const created = await this.prisma.tx(market).storefrontFooterVersion.createMany({
      data: [
        {
          marketId: market.marketId,
          tenantId: market.tenantId,
          version: record.version,
          kind: record.kind,
          document: record.document as unknown as object,
          restoredFrom: record.restoredFrom,
          changedAt: toDate(record.changedAt),
          changedBy: record.changedBy,
        },
      ],
      skipDuplicates: true,
    });
    return created.count === 1;
  }
}
