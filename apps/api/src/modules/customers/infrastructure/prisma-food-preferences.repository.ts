import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  FoodPreferencesRecord,
  FoodPreferencesRepository,
} from '../application/ports/food-preferences.repository';
import type { FoodConsentSource } from '../domain/food-preferences';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

/**
 * {@link FoodPreferencesRepository} on `customers.food_preferences`, scoped by `marketId` and the
 * owning `accountId` in every `where` (the primary key is the pair).
 */
export class PrismaFoodPreferencesRepository implements FoodPreferencesRepository {
  constructor(private readonly prisma: PrismaService) {}

  async lockAccount(market: MarketContext, accountId: Id<'Account'>): Promise<void> {
    await this.prisma.namedQuery(market, 'customers.lock-address-book', { accountId });
  }

  async find(market: MarketContext, accountId: Id<'Account'>) {
    const row = await this.prisma.tx(market).customersFoodPreferences.findFirst({
      where: { marketId: market.marketId, accountId },
      select: {
        accountId: true,
        contentCiphertext: true,
        consentVersion: true,
        consentSource: true,
        consentedAt: true,
        createdAt: true,
        updatedAt: true,
      },
    });
    if (row === null) return null;
    return {
      accountId: row.accountId as Id<'Account'>,
      sealed: row.contentCiphertext,
      consentVersion: row.consentVersion,
      consentSource: row.consentSource as FoodConsentSource,
      consentedAt: toInstant(row.consentedAt),
      createdAt: toInstant(row.createdAt),
      updatedAt: toInstant(row.updatedAt),
    } satisfies FoodPreferencesRecord;
  }

  async save(market: MarketContext, record: FoodPreferencesRecord): Promise<void> {
    const changes = {
      contentCiphertext: record.sealed,
      consentVersion: record.consentVersion,
      consentSource: record.consentSource,
      consentedAt: toDate(record.consentedAt),
      updatedAt: toDate(record.updatedAt),
    };
    // The caller holds the account lock, so the row cannot appear between the two statements.
    const changed = await this.prisma.tx(market).customersFoodPreferences.updateMany({
      where: { marketId: market.marketId, accountId: record.accountId },
      data: changes,
    });
    if (changed.count > 0) return;
    await this.prisma.tx(market).customersFoodPreferences.create({
      data: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        accountId: record.accountId,
        createdAt: toDate(record.createdAt),
        ...changes,
      },
    });
  }

  async remove(market: MarketContext, accountId: Id<'Account'>): Promise<boolean> {
    const removed = await this.prisma.tx(market).customersFoodPreferences.deleteMany({
      where: { marketId: market.marketId, accountId },
    });
    return removed.count > 0;
  }
}
