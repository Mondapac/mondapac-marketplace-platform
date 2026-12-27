import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { MailBlockReason } from '../../../platform/mail/mail-blocks';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  MailAddressMark,
  MailBlockEvent,
  MailBlockPurge,
  MailBlockRepository,
} from '../application/ports/mail-block.repository';

const date = (at: Temporal.Instant) => new Date(at.epochMilliseconds);
const instant = (at: Date) => Temporal.Instant.fromEpochMilliseconds(at.getTime());
const bytes = (value: Uint8Array) => Uint8Array.from(value);

/** {@link MailBlockRepository} on `notifications.mail_blocks`; every query is by `marketId`. */
export class PrismaMailBlockRepository implements MailBlockRepository {
  constructor(private readonly prisma: PrismaService) {}

  async record(market: MarketContext, event: MailBlockEvent) {
    // The insert waits for another first event of the address and then finds its row: move that one on.
    return (
      (await this.#moveOn(market, event)) ||
      (await this.#insert(market, event)) ||
      (await this.#moveOn(market, event))
    );
  }

  async #moveOn(market: MarketContext, { mark, reason, eventAt, sentAt }: MailBlockEvent) {
    const { count } = await this.prisma.tx(market).notificationsMailBlock.updateMany({
      where: {
        marketId: market.marketId,
        addressMark: bytes(mark.mark),
        reason,
        lastEventAt: { lt: date(eventAt) },
        OR: [{ releasedAt: null }, { releasedAt: { lt: date(sentAt) } }],
      },
      data: { lastEventAt: date(eventAt), releasedAt: null, releasedByAccountId: null },
    });
    return count > 0;
  }

  async #insert(market: MarketContext, { id, mark, reason, eventAt, now }: MailBlockEvent) {
    const { count } = await this.prisma.tx(market).notificationsMailBlock.createMany({
      data: [
        {
          marketId: market.marketId,
          id,
          tenantId: market.tenantId,
          keyVersion: mark.keyVersion,
          addressMark: bytes(mark.mark),
          reason,
          lastEventAt: date(eventAt),
          createdAt: date(now),
        },
      ],
      skipDuplicates: true,
    });
    return count > 0;
  }

  #openOf(market: MarketContext, marks: readonly MailAddressMark[]) {
    return {
      marketId: market.marketId,
      addressMark: { in: marks.map(({ mark }) => bytes(mark)) },
      releasedAt: null,
    };
  }

  async open(market: MarketContext, marks: readonly MailAddressMark[]) {
    if (marks.length === 0) return [];
    const rows = await this.prisma.tx(market).notificationsMailBlock.findMany({
      where: this.#openOf(market, marks),
      select: { reason: true, lastEventAt: true },
    });
    return rows.map(({ reason, lastEventAt }) => ({
      reason: reason as MailBlockReason,
      lastEventAt: instant(lastEventAt),
    }));
  }

  async release(
    market: MarketContext,
    marks: readonly MailAddressMark[],
    by: Id<'Account'>,
    now: Temporal.Instant,
  ) {
    if (marks.length === 0) return 0;
    const tx = this.prisma.tx(market);
    const open = await tx.notificationsMailBlock.findMany({
      where: this.#openOf(market, marks),
      select: { id: true, lastEventAt: true },
    });
    let released = 0;
    for (const { id, lastEventAt } of open) {
      // An event that came in between leaves the address blocked: the admin did not know of it.
      const { count } = await tx.notificationsMailBlock.updateMany({
        where: { marketId: market.marketId, id, lastEventAt, releasedAt: null },
        data: {
          // Never before the last event, also when the clock of another server is a little ahead.
          releasedAt: new Date(Math.max(now.epochMilliseconds, lastEventAt.getTime())),
          releasedByAccountId: by,
        },
      });
      released += count;
    }
    return released;
  }

  async purge(market: MarketContext, before: MailBlockPurge, limit: number) {
    const tx = this.prisma.tx(market);
    const ended = {
      marketId: market.marketId,
      // On every arm (a release is never before the event), so the index bounds the read.
      lastEventAt: { lt: date(before.endedBefore) },
      OR: [
        { releasedAt: { lt: date(before.endedBefore) } },
        { releasedAt: null, reason: 'bounce' },
        { releasedAt: null, lastEventAt: { lt: date(before.complaintsBefore) } },
      ],
    };
    const rows = await tx.notificationsMailBlock.findMany({
      where: ended,
      orderBy: { lastEventAt: 'asc' },
      take: limit,
      select: { id: true },
    });
    if (rows.length === 0) return 0;
    // The condition again: a row that got a new event meanwhile stays.
    const { count } = await tx.notificationsMailBlock.deleteMany({
      where: { ...ended, id: { in: rows.map(({ id }) => id) } },
    });
    return count;
  }
}
