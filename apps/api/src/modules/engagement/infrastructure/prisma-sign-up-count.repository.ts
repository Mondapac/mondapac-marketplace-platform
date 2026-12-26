import type { MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { SignUpCountRepository } from '../application/ports/sign-up-count.repository';
import type { SignUpArm, SignUpStep, SignUpStepEvent } from '../domain/sign-up-count';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
/** A DATE column as Prisma takes it: midnight UTC of the calendar day. */
const toDay = (day: Temporal.PlainDate): Date =>
  new Date(Date.UTC(day.year, day.month - 1, day.day));

/** The counter column of each step. */
const COUNTER = {
  reached: 'reached',
  shown: 'shown',
  closed: 'closed',
  'code-requested': 'codeRequested',
  'code-confirmed': 'codeConfirmed',
  'account-created': 'accountCreated',
} as const satisfies Record<SignUpStep, string>;

/**
 * {@link SignUpCountRepository} on `engagement.sign_up_counts`, scoped by `marketId` in every key
 * and `where`. A count is created by its first step of the day and changed only by adding.
 */
export class PrismaSignUpCountRepository implements SignUpCountRepository {
  constructor(private readonly prisma: PrismaService) {}

  async add(
    market: MarketContext,
    day: Temporal.PlainDate,
    at: Temporal.Instant,
    event: Pick<SignUpStepEvent, 'arm' | 'device' | 'step'>,
  ): Promise<void> {
    const key = {
      marketId: market.marketId,
      day: toDay(day),
      arm: event.arm,
      device: event.device,
    };
    const counter = COUNTER[event.step];
    // One INSERT ... ON CONFLICT DO UPDATE: the counter is added to in the database, so two
    // requests at once lose no count.
    await this.prisma.tx(market).engagementSignUpCount.upsert({
      where: { marketId: market.marketId, marketId_day_arm_device: key },
      create: { ...key, tenantId: market.tenantId, [counter]: 1, updatedAt: toDate(at) },
      update: { [counter]: { increment: 1 }, updatedAt: toDate(at) },
    });
  }

  async reachedByArm(
    market: MarketContext,
    from: Temporal.PlainDate,
    to: Temporal.PlainDate,
  ): Promise<Readonly<Record<SignUpArm, number>>> {
    const rows = await this.prisma.tx(market).engagementSignUpCount.groupBy({
      by: ['arm'],
      where: { marketId: market.marketId, day: { gte: toDay(from), lte: toDay(to) } },
      _sum: { reached: true },
    });
    const of = (arm: SignUpArm) => rows.find((row) => row.arm === arm)?._sum.reached ?? 0;
    return { A: of('A'), B: of('B') };
  }

  async purgeBefore(market: MarketContext, day: Temporal.PlainDate): Promise<number> {
    const { count } = await this.prisma.tx(market).engagementSignUpCount.deleteMany({
      where: { marketId: market.marketId, day: { lt: toDay(day) } },
    });
    return count;
  }
}
