import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  TermsNoticeAttempt,
  TermsNoticeKey,
  TermsNoticeRepository,
} from '../application/ports/terms-notice.repository';
import type { NoticeRecord } from '../domain/points-change-notice';

const date = (at: Temporal.Instant) => new Date(at.epochMilliseconds);
const instant = (at: Date) => Temporal.Instant.fromEpochMilliseconds(at.getTime());
const whereOf = (market: MarketContext, key: TermsNoticeKey) => ({
  marketId: market.marketId,
  versionNo: key.versionNo,
  accountId: key.accountId,
});

/** {@link TermsNoticeRepository} on `notifications.terms_notices`, by `marketId`. */
export class PrismaTermsNoticeRepository implements TermsNoticeRepository {
  constructor(private readonly prisma: PrismaService) {}

  async recordsOf(market: MarketContext, versionNo: number, accountIds: readonly Id<'Account'>[]) {
    const rows = await this.prisma.tx(market).notificationsTermsNotice.findMany({
      where: {
        marketId: market.marketId,
        versionNo,
        accountId: { in: [...accountIds] },
      },
      select: { accountId: true, attempts: true, nextTryAt: true, sentAt: true },
    });
    return new Map(
      rows.map((row): [Id<'Account'>, NoticeRecord] => [
        row.accountId as Id<'Account'>,
        {
          attempts: row.attempts,
          nextTryAt: instant(row.nextTryAt),
          sentAt: row.sentAt === null ? null : instant(row.sentAt),
        },
      ]),
    );
  }

  async take(
    market: MarketContext,
    key: TermsNoticeKey,
    attempts: number,
    { now, nextTryAt, appliesFrom: day }: TermsNoticeAttempt,
  ) {
    const table = this.prisma.tx(market).notificationsTermsNotice;
    const where = whereOf(market, key);
    const appliesFrom = new Date(`${day.toString()}T00:00:00Z`);
    const { count } =
      attempts === 0
        ? await table.createMany({
            data: [
              {
                ...where,
                tenantId: market.tenantId,
                attempts: 1,
                nextTryAt: date(nextTryAt),
                appliesFrom,
                createdAt: date(now),
              },
            ],
            skipDuplicates: true,
          })
        : await table.updateMany({
            where: { ...where, attempts, sentAt: null },
            data: { attempts: attempts + 1, nextTryAt: date(nextTryAt), appliesFrom },
          });
    return count === 1;
  }

  async markSent(market: MarketContext, key: TermsNoticeKey, at: Temporal.Instant) {
    await this.prisma.tx(market).notificationsTermsNotice.updateMany({
      where: { ...whereOf(market, key), sentAt: null },
      data: { sentAt: date(at) },
    });
  }
}
