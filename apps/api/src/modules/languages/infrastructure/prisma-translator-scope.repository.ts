import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  TranslatorScopeRecord,
  TranslatorScopeRepository,
} from '../application/ports/translator-scope.repository';
import type { LanguageSurface } from '../domain/surfaces';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

interface Row {
  readonly accountId: string;
  readonly languages: string[];
  readonly surfaces: string[];
  readonly version: number;
  readonly addedAt: Date;
  readonly updatedAt: Date;
  readonly updatedByAccountId: string;
}

const recordOf = (row: Row): TranslatorScopeRecord => ({
  accountId: row.accountId as Id<'Account'>,
  languages: row.languages,
  surfaces: row.surfaces as LanguageSurface[],
  version: row.version,
  addedAt: toInstant(row.addedAt),
  updatedAt: toInstant(row.updatedAt),
  updatedBy: row.updatedByAccountId as Id<'Account'>,
});

/** {@link TranslatorScopeRepository} on `languages.translator_scopes`, scoped by `marketId`. */
export class PrismaTranslatorScopeRepository implements TranslatorScopeRepository {
  constructor(private readonly prisma: PrismaService) {}

  async list(market: MarketContext): Promise<readonly TranslatorScopeRecord[]> {
    const rows = await this.prisma.tx(market).languagesTranslatorScope.findMany({
      where: { marketId: market.marketId },
      orderBy: { accountId: 'asc' },
    });
    return rows.map(recordOf);
  }

  async find(
    market: MarketContext,
    accountId: Id<'Account'>,
  ): Promise<TranslatorScopeRecord | null> {
    const row = await this.prisma.tx(market).languagesTranslatorScope.findFirst({
      where: { marketId: market.marketId, accountId },
    });
    return row === null ? null : recordOf(row);
  }

  async put(market: MarketContext, record: TranslatorScopeRecord): Promise<boolean> {
    const db = this.prisma.tx(market);
    const values = {
      languages: [...record.languages],
      surfaces: [...record.surfaces],
      version: record.version,
      updatedAt: toDate(record.updatedAt),
      updatedByAccountId: record.updatedBy,
    };
    if (record.version > 1) {
      const updated = await db.languagesTranslatorScope.updateMany({
        where: {
          marketId: market.marketId,
          accountId: record.accountId,
          version: record.version - 1,
        },
        data: values,
      });
      return updated.count === 1;
    }
    // ON CONFLICT DO NOTHING: the admin who wrote first wins.
    const inserted = await db.languagesTranslatorScope.createMany({
      data: [
        {
          marketId: market.marketId,
          tenantId: market.tenantId,
          accountId: record.accountId,
          addedAt: toDate(record.addedAt),
          ...values,
        },
      ],
      skipDuplicates: true,
    });
    return inserted.count === 1;
  }

  async remove(
    market: MarketContext,
    accountId: Id<'Account'>,
    expectedVersion: number,
  ): Promise<boolean> {
    const removed = await this.prisma.tx(market).languagesTranslatorScope.deleteMany({
      where: { marketId: market.marketId, accountId, version: expectedVersion },
    });
    return removed.count === 1;
  }
}
