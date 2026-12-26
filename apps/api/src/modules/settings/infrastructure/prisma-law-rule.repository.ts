import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { SettingsLawRuleVersion } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { LawRuleRepository } from '../application/ports/law-rule.repository';
import { isLawRule, lawRuleValues, type LawRule, type LawRuleVersion } from '../domain/law-rules';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date) => Temporal.Instant.fromEpochMilliseconds(date.getTime());

/** Null for a rule this release does not know (a newer node wrote it). */
function versionOf(row: SettingsLawRuleVersion): LawRuleVersion | null {
  const { rule } = row;
  if (!isLawRule(rule)) return null;
  return {
    id: row.id as Id<'LawRuleVersion'>,
    rule,
    values: lawRuleValues(rule, row.values),
    startsAt: toInstant(row.startsAt),
    followsId: row.followsId as Id<'LawRuleVersion'> | null,
    reason: row.reason,
    scheduledAt: toInstant(row.scheduledAt),
    scheduledBy: row.scheduledBy as Id<'Account'>,
    cancelled:
      row.cancelledAt === null || row.cancelledBy === null || row.cancelReason === null
        ? null
        : {
            at: toInstant(row.cancelledAt),
            by: row.cancelledBy as Id<'Account'>,
            reason: row.cancelReason,
          },
  };
}

const versionsOf = (rows: readonly SettingsLawRuleVersion[]) =>
  rows.map(versionOf).filter((version) => version !== null);

/** {@link LawRuleRepository} on `settings.law_rule_versions`, scoped by `marketId`. */
export class PrismaLawRuleRepository implements LawRuleRepository {
  constructor(private readonly prisma: PrismaService) {}

  async live(market: MarketContext): Promise<readonly LawRuleVersion[]> {
    const rows = await this.prisma.tx(market).settingsLawRuleVersion.findMany({
      where: { marketId: market.marketId, cancelledAt: null },
      orderBy: { startsAt: 'asc' },
    });
    return versionsOf(rows);
  }

  async history(market: MarketContext, limit: number): Promise<readonly LawRuleVersion[]> {
    const rows = await this.prisma.tx(market).settingsLawRuleVersion.findMany({
      where: { marketId: market.marketId },
      orderBy: [{ scheduledAt: 'desc' }, { id: 'desc' }],
      take: limit,
    });
    return versionsOf(rows);
  }

  async inForce(
    market: MarketContext,
    rule: LawRule,
    at: Temporal.Instant,
  ): Promise<LawRuleVersion | null> {
    const row = await this.prisma.tx(market).settingsLawRuleVersion.findFirst({
      where: {
        marketId: market.marketId,
        rule,
        cancelledAt: null,
        startsAt: { lte: toDate(at) },
      },
      orderBy: { startsAt: 'desc' },
    });
    return row === null ? null : versionOf(row);
  }

  async find(market: MarketContext, id: Id<'LawRuleVersion'>): Promise<LawRuleVersion | null> {
    const row = await this.prisma.tx(market).settingsLawRuleVersion.findFirst({
      where: { marketId: market.marketId, id },
    });
    return row === null ? null : versionOf(row);
  }

  async add(market: MarketContext, version: LawRuleVersion): Promise<void> {
    if (version.values === null) throw new Error('settings: a law rule version without its values');
    await this.prisma.tx(market).settingsLawRuleVersion.create({
      data: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        id: version.id,
        rule: version.rule,
        values: version.values,
        startsAt: toDate(version.startsAt),
        followsId: version.followsId,
        reason: version.reason,
        scheduledAt: toDate(version.scheduledAt),
        scheduledBy: version.scheduledBy,
      },
    });
  }

  async cancel(
    market: MarketContext,
    id: Id<'LawRuleVersion'>,
    end: NonNullable<LawRuleVersion['cancelled']>,
  ): Promise<boolean> {
    const { count } = await this.prisma.tx(market).settingsLawRuleVersion.updateMany({
      where: { marketId: market.marketId, id, cancelledAt: null },
      data: { cancelledAt: toDate(end.at), cancelledBy: end.by, cancelReason: end.reason },
    });
    return count === 1;
  }
}
