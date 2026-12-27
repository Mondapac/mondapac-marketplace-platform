import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  AutomaticMailKey,
  AutomaticMailRepository,
  AutomaticMailSwitch,
  StoredAutomaticMailTimes,
} from '../application/ports/automatic-mail.repository';
import {
  AUTOMATIC_MAILS,
  isAutomaticMail,
  type AutomaticMail,
  type AutomaticMailState,
  type KeptAutomaticMail,
} from '../domain/automatic-mail';

const date = (at: Temporal.Instant) => new Date(at.epochMilliseconds);
const whereOf = (market: MarketContext, key: AutomaticMailKey) => ({
  marketId: market.marketId,
  message: key.message,
  accountId: key.accountId,
  occasion: key.occasion,
});

/** {@link AutomaticMailRepository} on `notifications.automatic_mails` and its switches, by `marketId`. */
export class PrismaAutomaticMailRepository implements AutomaticMailRepository {
  constructor(private readonly prisma: PrismaService) {}

  async switchedOn(market: MarketContext): Promise<ReadonlySet<AutomaticMail>> {
    const rows = await this.prisma.tx(market).notificationsAutomaticMailSwitch.findMany({
      where: { marketId: market.marketId, isOn: true },
      select: { message: true },
    });
    return new Set(rows.map((row) => row.message).filter(isAutomaticMail));
  }

  async switches(market: MarketContext) {
    const rows = await this.prisma.tx(market).notificationsAutomaticMailSwitch.findMany({
      where: { marketId: market.marketId },
      select: { message: true, isOn: true, version: true },
    });
    const switches = new Map<AutomaticMail, AutomaticMailSwitch>();
    for (const { message, isOn, version } of rows) {
      if (isAutomaticMail(message)) switches.set(message, { isOn, version });
    }
    return switches;
  }

  async writeSwitch(
    market: MarketContext,
    message: AutomaticMail,
    { isOn, version }: AutomaticMailSwitch,
    by: { readonly changedAt: Temporal.Instant; readonly changedBy: Id<'Account'> },
  ) {
    const table = this.prisma.tx(market).notificationsAutomaticMailSwitch;
    const key = { marketId: market.marketId, message };
    const data = {
      isOn,
      version,
      changedAt: date(by.changedAt),
      changedByAccountId: by.changedBy,
    };
    const { count } =
      version === 1
        ? await table.createMany({
            data: [{ ...key, tenantId: market.tenantId, ...data }],
            skipDuplicates: true,
          })
        : await table.updateMany({ where: { ...key, version: version - 1 }, data });
    return count === 1;
  }

  async times(market: MarketContext) {
    const times = new Map<AutomaticMail, StoredAutomaticMailTimes>();
    for (const message of AUTOMATIC_MAILS) {
      const row = await this.prisma.tx(market).notificationsAutomaticMailTimes.findFirst({
        where: { marketId: market.marketId, message },
        orderBy: { version: 'desc' },
      });
      if (row === null) continue;
      const { startHours, stopHours, version, notBefore, reason } = row;
      times.set(message, {
        startHours,
        stopHours,
        version,
        notBefore:
          notBefore === null ? null : Temporal.Instant.fromEpochMilliseconds(notBefore.getTime()),
        reason,
      });
    }
    return times;
  }

  async appendTimes(
    market: MarketContext,
    message: AutomaticMail,
    { startHours, stopHours, version, notBefore, reason }: StoredAutomaticMailTimes,
    by: { readonly changedAt: Temporal.Instant; readonly changedBy: Id<'Account'> },
  ) {
    const { count } = await this.prisma.tx(market).notificationsAutomaticMailTimes.createMany({
      data: [
        {
          marketId: market.marketId,
          message,
          version,
          tenantId: market.tenantId,
          startHours,
          stopHours,
          notBefore: notBefore === null ? null : date(notBefore),
          reason,
          changedAt: date(by.changedAt),
          changedByAccountId: by.changedBy,
        },
      ],
      skipDuplicates: true,
    });
    return count === 1;
  }

  async countsSince(market: MarketContext, since: Temporal.Instant) {
    const rows = await this.prisma.tx(market).notificationsAutomaticMail.groupBy({
      by: ['message', 'state'],
      where: { marketId: market.marketId, takenAt: { gte: date(since) } },
      _count: { _all: true },
    });
    const counts = new Map<AutomaticMail, Partial<Record<AutomaticMailState, number>>>();
    for (const { message, state, _count } of rows) {
      if (!isAutomaticMail(message)) continue;
      const known = counts.get(message) ?? {};
      known[state as AutomaticMailState] = _count._all;
      counts.set(message, known);
    }
    return counts;
  }

  async keptOf(
    market: MarketContext,
    message: AutomaticMail,
    accountIds: readonly Id<'Account'>[],
  ) {
    const rows = await this.prisma.tx(market).notificationsAutomaticMail.findMany({
      where: { marketId: market.marketId, message, accountId: { in: [...accountIds] } },
      select: { accountId: true, occasion: true, state: true, takenAt: true },
    });
    const kept = new Map<Id<'Account'>, KeptAutomaticMail[]>();
    for (const row of rows) {
      const accountId = row.accountId as Id<'Account'>;
      const list = kept.get(accountId) ?? [];
      list.push({
        occasion: row.occasion,
        state: row.state as AutomaticMailState,
        takenAt: Temporal.Instant.fromEpochMilliseconds(row.takenAt.getTime()),
      });
      kept.set(accountId, list);
    }
    return kept;
  }

  async insert(
    market: MarketContext,
    key: AutomaticMailKey,
    state: AutomaticMailState,
    at: Temporal.Instant,
  ) {
    const { count } = await this.prisma.tx(market).notificationsAutomaticMail.createMany({
      data: [{ ...whereOf(market, key), tenantId: market.tenantId, state, takenAt: date(at) }],
      skipDuplicates: true,
    });
    return count === 1;
  }

  async retry(market: MarketContext, key: AutomaticMailKey, at: Temporal.Instant) {
    const { count } = await this.prisma.tx(market).notificationsAutomaticMail.updateMany({
      where: { ...whereOf(market, key), state: 'weekly-limit' },
      data: { state: 'taken', takenAt: date(at) },
    });
    return count === 1;
  }

  async settle(
    market: MarketContext,
    key: AutomaticMailKey,
    state: Exclude<AutomaticMailState, 'taken' | 'held-out'>,
  ) {
    await this.prisma.tx(market).notificationsAutomaticMail.updateMany({
      where: { ...whereOf(market, key), state: 'taken' },
      data: { state },
    });
  }

  async release(market: MarketContext, key: AutomaticMailKey) {
    await this.prisma.tx(market).notificationsAutomaticMail.deleteMany({
      where: { ...whereOf(market, key), state: 'taken' },
    });
  }

  async purgeTakenBefore(market: MarketContext, cutoff: Temporal.Instant, limit: number) {
    const tx = this.prisma.tx(market);
    const expired = { marketId: market.marketId, takenAt: { lt: date(cutoff) } };
    const rows = await tx.notificationsAutomaticMail.findMany({
      where: expired,
      orderBy: { takenAt: 'asc' },
      take: limit,
      select: { message: true, accountId: true, occasion: true },
    });
    if (rows.length === 0) return 0;
    const { count } = await tx.notificationsAutomaticMail.deleteMany({
      where: { ...expired, OR: rows },
    });
    return count;
  }
}
