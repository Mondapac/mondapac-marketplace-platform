import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  AutomaticMailKey,
  AutomaticMailRepository,
} from '../application/ports/automatic-mail.repository';
import {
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
