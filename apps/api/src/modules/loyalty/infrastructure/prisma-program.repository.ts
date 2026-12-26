import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { Prisma } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { ProgramName, ProgramRepository } from '../application/ports/program.repository';
import { activitiesJson, parseActivities } from '../domain/activities';
import { parseRateRows, rateRowsJson, type ProgramVersion } from '../domain/program-terms';
import { parseRewards, rewardJson } from '../domain/rewards';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

const include = { cancellation: true } satisfies Prisma.LoyaltyProgramVersionInclude;
type Row = Prisma.LoyaltyProgramVersionGetPayload<{ include: typeof include }>;

const unreadable = (version: number) =>
  new Error(`loyalty: version ${version} of the program is unreadable`);

function versionOf(row: Row): ProgramVersion {
  const [rows, rewards] = [parseRateRows(row.rates), parseRewards(row.rewards)];
  const activities = parseActivities(row.activities);
  if (rows === null || rewards === null || activities === undefined) {
    throw unreadable(row.version);
  }
  return {
    version: row.version,
    currency: row.currency,
    effectiveFrom: toInstant(row.effectiveFrom),
    rows,
    rewards,
    expiryMonths: row.expiryMonths,
    activities,
    worse: row.worse,
    publishedAt: toInstant(row.publishedAt),
    publishedBy: row.publishedByAccountId as Id<'Account'>,
    cancelledAt: row.cancellation === null ? null : toInstant(row.cancellation.cancelledAt),
  };
}

/** {@link ProgramRepository} on the `loyalty` tables, scoped by `marketId` in every `where`. */
export class PrismaProgramRepository implements ProgramRepository {
  constructor(private readonly prisma: PrismaService) {}

  async inForce(market: MarketContext, at: Temporal.Instant) {
    const row = await this.prisma.tx(market).loyaltyProgramVersion.findFirst({
      where: { marketId: market.marketId, effectiveFrom: { lte: toDate(at) }, cancellation: null },
      orderBy: [{ effectiveFrom: 'desc' }, { version: 'desc' }],
      include,
    });
    return row && versionOf(row);
  }

  async startedRates(market: MarketContext, at: Temporal.Instant) {
    const versions = await this.prisma.tx(market).loyaltyProgramVersion.findMany({
      where: { marketId: market.marketId, effectiveFrom: { lte: toDate(at) }, cancellation: null },
      select: { version: true, rates: true },
    });
    return versions.flatMap(({ version, rates }) => {
      const rows = parseRateRows(rates);
      if (rows === null) throw unreadable(version);
      return rows;
    });
  }

  async scheduled(market: MarketContext, after: Temporal.Instant) {
    const row = await this.prisma.tx(market).loyaltyProgramVersion.findFirst({
      where: {
        marketId: market.marketId,
        effectiveFrom: { gt: toDate(after) },
        cancellation: null,
      },
      orderBy: [{ effectiveFrom: 'asc' }, { version: 'desc' }],
      include,
    });
    return row && versionOf(row);
  }

  async lastVersion(market: MarketContext) {
    const row = await this.prisma.tx(market).loyaltyProgramVersion.findFirst({
      where: { marketId: market.marketId },
      orderBy: { version: 'desc' },
      select: { version: true },
    });
    return row?.version ?? 0;
  }

  async list(market: MarketContext, before: number | null, limit: number) {
    const rows = await this.prisma.tx(market).loyaltyProgramVersion.findMany({
      where: {
        marketId: market.marketId,
        ...(before === null ? {} : { version: { lt: before } }),
      },
      orderBy: { version: 'desc' },
      take: limit,
      include,
    });
    return rows.map(versionOf);
  }

  async insert(market: MarketContext, version: ProgramVersion) {
    const inserted = await this.prisma.tx(market).loyaltyProgramVersion.createMany({
      data: [
        {
          marketId: market.marketId,
          tenantId: market.tenantId,
          version: version.version,
          currency: version.currency,
          rates: rateRowsJson(version.rows),
          rewards: version.rewards.map(rewardJson),
          expiryMonths: version.expiryMonths,
          ...(version.activities === null
            ? {}
            : { activities: activitiesJson(version.activities) }),
          worse: version.worse,
          effectiveFrom: toDate(version.effectiveFrom),
          publishedAt: toDate(version.publishedAt),
          publishedByAccountId: version.publishedBy,
        },
      ],
      skipDuplicates: true,
    });
    return inserted.count === 1;
  }

  async cancel(market: MarketContext, version: number, at: Temporal.Instant, by: Id<'Account'>) {
    const inserted = await this.prisma.tx(market).loyaltyProgramCancellation.createMany({
      data: [
        {
          marketId: market.marketId,
          tenantId: market.tenantId,
          version,
          cancelledAt: toDate(at),
          cancelledByAccountId: by,
        },
      ],
      skipDuplicates: true,
    });
    return inserted.count === 1;
  }

  async name(market: MarketContext): Promise<ProgramName | null> {
    const row = await this.prisma.tx(market).loyaltyProgramName.findFirst({
      where: { marketId: market.marketId },
      orderBy: { version: 'desc' },
    });
    if (row === null) return null;
    return {
      version: row.version,
      name: row.name,
      setAt: toInstant(row.setAt),
      setBy: row.setByAccountId as Id<'Account'>,
    };
  }

  async insertName(market: MarketContext, { version, name, setAt, setBy }: ProgramName) {
    const inserted = await this.prisma.tx(market).loyaltyProgramName.createMany({
      data: [
        {
          marketId: market.marketId,
          tenantId: market.tenantId,
          version,
          name,
          setAt: toDate(setAt),
          setByAccountId: setBy,
        },
      ],
      skipDuplicates: true,
    });
    return inserted.count === 1;
  }
}
