import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { SettingsLawRuleHold, SettingsLawRuleVersion } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { RetentionRule } from '../../../platform/retention/retention-periods';
import type { LawRuleRepository } from '../application/ports/law-rule.repository';
import {
  isLawRule,
  isRetentionRule,
  lawRuleValues,
  type LawRule,
  type LawRuleHold,
  type LawRuleVersion,
} from '../domain/law-rules';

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

/** Null for a rule this release does not know (a newer node wrote it). */
function holdOf(row: SettingsLawRuleHold): LawRuleHold | null {
  const { rule } = row;
  if (!isRetentionRule(rule)) return null;
  return {
    id: row.id as Id<'LawRuleHold'>,
    rule,
    seq: row.seq,
    held: row.held,
    effectiveAt: toInstant(row.effectiveAt),
    reason: row.reason,
    decidedAt: toInstant(row.decidedAt),
    decidedBy: row.decidedBy as Id<'Account'>,
  };
}

const holdsOf = (rows: readonly SettingsLawRuleHold[]) =>
  rows.map(holdOf).filter((hold) => hold !== null);

/** {@link LawRuleRepository} on the two tables of the law rules, scoped by `marketId`. */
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

  async lastHolds(market: MarketContext): Promise<readonly LawRuleHold[]> {
    const rows = await this.prisma.tx(market).settingsLawRuleHold.findMany({
      where: { marketId: market.marketId },
      distinct: ['rule'],
      orderBy: [{ rule: 'asc' }, { seq: 'desc' }],
    });
    return holdsOf(rows);
  }

  async lastHold(market: MarketContext, rule: RetentionRule): Promise<LawRuleHold | null> {
    const row = await this.prisma.tx(market).settingsLawRuleHold.findFirst({
      where: { marketId: market.marketId, rule },
      orderBy: { seq: 'desc' },
    });
    return row === null ? null : holdOf(row);
  }

  async holdHistory(market: MarketContext, limit: number): Promise<readonly LawRuleHold[]> {
    const rows = await this.prisma.tx(market).settingsLawRuleHold.findMany({
      where: { marketId: market.marketId },
      orderBy: [{ decidedAt: 'desc' }, { id: 'desc' }],
      take: limit,
    });
    return holdsOf(rows);
  }

  async addHold(market: MarketContext, hold: LawRuleHold): Promise<void> {
    await this.prisma.tx(market).settingsLawRuleHold.create({
      data: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        id: hold.id,
        rule: hold.rule,
        seq: hold.seq,
        held: hold.held,
        effectiveAt: toDate(hold.effectiveAt),
        reason: hold.reason,
        decidedAt: toDate(hold.decidedAt),
        decidedBy: hold.decidedBy,
      },
    });
  }
}
