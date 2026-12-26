import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../../platform/persistence/prisma.service';
import type {
  SignUpSourceRepository,
  SignUpSourceRow,
} from '../../application/ports/sign-up-source.repository';
import { readSignUpSource, type SignUpSource } from '../../domain/sign-up-source';

/** A DATE column as Prisma takes it: midnight UTC of the calendar day. */
const toDate = (day: Temporal.PlainDate): Date =>
  new Date(Date.UTC(day.year, day.month - 1, day.day));
const toDay = (date: Date): Temporal.PlainDate =>
  Temporal.PlainDate.from(date.toISOString().slice(0, 10));

/**
 * {@link SignUpSourceRepository} on `identity.sign_up_sources`. Every statement goes through
 * `PrismaService.tx(market)` with `marketId` at the top level of `where` (P 4).
 */
export class PrismaSignUpSourceRepository implements SignUpSourceRepository {
  constructor(private readonly prisma: PrismaService) {}

  async put(
    market: MarketContext,
    accountId: Id<'Account'>,
    source: SignUpSource | null,
    day: Temporal.PlainDate,
  ): Promise<void> {
    const rows = this.prisma.tx(market).identitySignUpSource;
    const key = { marketId: market.marketId, accountId };
    if (source === null) {
      await rows.deleteMany({ where: key });
      return;
    }
    const said = { source: source.source, arm: source.arm, createdDay: toDate(day) };
    await rows.upsert({
      where: { marketId: market.marketId, marketId_accountId: key },
      create: { ...key, tenantId: market.tenantId, ...said },
      update: said,
      select: { accountId: true },
    });
  }

  async days(
    market: MarketContext,
    after: Temporal.PlainDate,
    until: Temporal.PlainDate,
    limit: number,
  ): Promise<Temporal.PlainDate[]> {
    const rows = await this.prisma.tx(market).identitySignUpSource.groupBy({
      by: ['createdDay'],
      where: { marketId: market.marketId, createdDay: { gt: toDate(after), lte: toDate(until) } },
      orderBy: { createdDay: 'asc' },
      take: limit,
    });
    return rows.map((row) => toDay(row.createdDay));
  }

  async confirmedOf(
    market: MarketContext,
    day: Temporal.PlainDate,
    after: Id<'Account'> | null,
    limit: number,
  ): Promise<SignUpSourceRow[]> {
    const rows = await this.prisma.tx(market).identitySignUpSource.findMany({
      where: {
        marketId: market.marketId,
        createdDay: toDate(day),
        account: { emailVerifiedAt: { not: null } },
        ...(after === null ? {} : { accountId: { gt: after } }),
      },
      select: { accountId: true, source: true, arm: true },
      orderBy: { accountId: 'asc' },
      take: limit,
    });
    return rows.map((row) => {
      const said = readSignUpSource(row.source, row.arm ?? undefined);
      if (!said.ok || said.value === null) {
        throw new Error('identity.sign_up_sources: a stored source is unknown');
      }
      return { accountId: row.accountId as Id<'Account'>, ...said.value };
    });
  }

  async deleteDay(market: MarketContext, day: Temporal.PlainDate): Promise<number> {
    const { count } = await this.prisma.tx(market).identitySignUpSource.deleteMany({
      where: { marketId: market.marketId, createdDay: toDate(day) },
    });
    return count;
  }

  async purgeUntil(market: MarketContext, until: Temporal.PlainDate): Promise<number> {
    const { count } = await this.prisma.tx(market).identitySignUpSource.deleteMany({
      where: { marketId: market.marketId, createdDay: { lte: toDate(until) } },
    });
    return count;
  }
}
