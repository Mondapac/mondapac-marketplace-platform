import type { MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { GuestSignUpStore } from '../application/ports/guest-sign-up-store';
import type { MarketDay } from '../domain/facts';
import type {
  GuestSignUpGroup,
  SignUpGroupTotals,
  SignUpTestGroup,
} from '../domain/guest-sign-ups';
import { dayToDate } from './prisma-fact-store';

const toDate = (day: Temporal.PlainDate): Date => dayToDate(day.toString() as MarketDay);

/**
 * {@link GuestSignUpStore} on `reporting.guest_sign_up_days`, scoped by Market and tenant in every
 * statement, through its primary key `(market_id, created_day, source, arm)`. Never updated.
 */
export class PrismaGuestSignUpStore implements GuestSignUpStore {
  constructor(private readonly prisma: PrismaService) {}

  async insertDay(
    market: MarketContext,
    day: Temporal.PlainDate,
    groups: readonly GuestSignUpGroup[],
    recordedAt: Temporal.Instant,
  ): Promise<boolean> {
    const rows = this.prisma.tx(market).reportingGuestSignUpDay;
    const own = { marketId: market.marketId, tenantId: market.tenantId, createdDay: toDate(day) };
    if ((await rows.findFirst({ where: own, select: { source: true } })) !== null) return false;
    // ON CONFLICT DO NOTHING: when two runs overlap, the rows of the first stay.
    const { count } = await rows.createMany({
      data: groups.map(({ source, arm, accounts, ordered }) => ({
        ...own,
        source,
        arm,
        signedUp: accounts,
        ordered,
        recordedAt: new Date(recordedAt.epochMilliseconds),
      })),
      skipDuplicates: true,
    });
    return count > 0;
  }

  async totalsByGroup(
    market: MarketContext,
    from: Temporal.PlainDate,
    to: Temporal.PlainDate,
  ): Promise<Readonly<Record<SignUpTestGroup, SignUpGroupTotals>>> {
    const rows = await this.prisma.tx(market).reportingGuestSignUpDay.groupBy({
      by: ['arm'],
      where: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        createdDay: { gte: toDate(from), lte: toDate(to) },
        arm: { in: ['A', 'B'] },
      },
      _sum: { signedUp: true, ordered: true },
    });
    const of = (arm: SignUpTestGroup): SignUpGroupTotals => {
      const sum = rows.find((row) => row.arm === arm)?._sum;
      return { accounts: sum?.signedUp ?? 0, ordered: sum?.ordered ?? 0 };
    };
    return { A: of('A'), B: of('B') };
  }

  async purgeBefore(market: MarketContext, day: Temporal.PlainDate): Promise<number> {
    const { count } = await this.prisma.tx(market).reportingGuestSignUpDay.deleteMany({
      where: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        createdDay: { lt: toDate(day) },
      },
    });
    return count;
  }
}
