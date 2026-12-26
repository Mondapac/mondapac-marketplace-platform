import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { StartedSellerSignUp } from '../application/ports/seller-sign-up-sources';
import type {
  OpenSellerSignUp,
  SellerSignUpStore,
} from '../application/ports/seller-sign-up-store';
import type { InstantWindow } from '../domain/period';
import type { SellerProgressTimes, SellerSignUpTimes } from '../domain/seller-sign-ups';

/** More than a Market's hourly cap of codes lets through in years: past it the read refuses. */
const MAX_PROVEN = 100_000;

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const dateOf = (instant: Temporal.Instant | null): Date | null =>
  instant === null ? null : toDate(instant);
const instantOf = (date: Date | null): Temporal.Instant | null =>
  date === null ? null : Temporal.Instant.fromEpochMilliseconds(date.getTime());

const PROGRESS = {
  businessAt: true,
  storeAt: true,
  addressAt: true,
  submittedAt: true,
  approvedAt: true,
  firstProductAt: true,
  firstSaleAt: true,
} as const;

const progressOf = (
  row: Readonly<Record<keyof typeof PROGRESS, Date | null>>,
): SellerProgressTimes => ({
  business: instantOf(row.businessAt),
  store: instantOf(row.storeAt),
  address: instantOf(row.addressAt),
  submitted: instantOf(row.submittedAt),
  approved: instantOf(row.approvedAt),
  firstProduct: instantOf(row.firstProductAt),
  firstSale: instantOf(row.firstSaleAt),
});

/** {@link SellerSignUpStore} on `reporting.seller_sign_ups`, scoped by Market in every statement. */
export class PrismaSellerSignUpStore implements SellerSignUpStore {
  constructor(private readonly prisma: PrismaService) {}

  async newestStart(market: MarketContext): Promise<Temporal.Instant | null> {
    const row = await this.table(market).findFirst({
      where: { marketId: market.marketId },
      orderBy: { startedAt: 'desc' },
      select: { startedAt: true },
    });
    return instantOf(row?.startedAt ?? null);
  }

  async keepStarted(
    market: MarketContext,
    signUps: readonly StartedSellerSignUp[],
    now: Temporal.Instant,
  ): Promise<number> {
    if (signUps.length === 0) return 0;
    const { marketId, tenantId } = market;
    const rows = this.table(market);
    const kept = new Map(
      (
        await rows.findMany({
          where: { marketId, signUpId: { in: signUps.map(({ signUpId }) => signUpId) } },
          select: { signUpId: true, emailProvenAt: true, sellerId: true },
        })
      ).map((row) => [row.signUpId, row]),
    );
    const wrong = signUps.filter((signUp) => signUp.hadAccount && kept.has(signUp.signUpId));
    let changed = 0;
    if (wrong.length > 0) {
      const { count } = await rows.deleteMany({
        where: { marketId, signUpId: { in: wrong.map(({ signUpId }) => signUpId) } },
      });
      changed += count;
    }
    const counted = signUps.filter((signUp) => !signUp.hadAccount);
    const fresh = counted.filter(({ signUpId }) => !kept.has(signUpId));
    if (fresh.length > 0) {
      const { count } = await rows.createMany({
        data: fresh.map((signUp) => ({
          marketId,
          tenantId,
          signUpId: signUp.signUpId,
          sellerId: signUp.sellerId,
          startedAt: toDate(signUp.startedAt),
          emailProvenAt: dateOf(signUp.emailProvenAt),
          updatedAt: toDate(now),
        })),
        // Two runs that overlap add a sign-up once.
        skipDuplicates: true,
      });
      changed += count;
    }
    for (const signUp of counted) {
      const row = kept.get(signUp.signUpId);
      if (
        row === undefined ||
        ((row.emailProvenAt !== null || signUp.emailProvenAt === null) &&
          (row.sellerId !== null || signUp.sellerId === null))
      ) {
        continue;
      }
      const { count } = await rows.updateMany({
        where: { marketId, signUpId: signUp.signUpId },
        data: {
          ...known({ emailProvenAt: signUp.emailProvenAt }),
          ...(signUp.sellerId === null ? {} : { sellerId: signUp.sellerId }),
          updatedAt: toDate(now),
        },
      });
      changed += count;
    }
    return changed;
  }

  async openAfter(
    market: MarketContext,
    after: string | null,
    limit: number,
  ): Promise<readonly OpenSellerSignUp[]> {
    const rows = await this.table(market).findMany({
      where: {
        marketId: market.marketId,
        ...(after === null ? {} : { signUpId: { gt: after } }),
        sellerId: { not: null },
        firstSaleAt: null,
      },
      orderBy: { signUpId: 'asc' },
      take: limit,
      select: { signUpId: true, sellerId: true, ...PROGRESS },
    });
    return rows.map((row) => ({
      signUpId: row.signUpId,
      sellerId: row.sellerId as Id<'Seller'>,
      times: progressOf(row),
    }));
  }

  async firstSales(
    market: MarketContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<Id<'Seller'>, Temporal.Instant>> {
    const tx = this.prisma.tx(market);
    const { marketId } = market;
    // The first day from the daily totals (index by seller), then the first order of that day.
    const days = await tx.reportingDailySellerSales.groupBy({
      by: ['sellerId'],
      where: { marketId, sellerId: { in: [...sellerIds] }, ordersPaid: { gt: 0 } },
      _min: { marketDay: true },
    });
    const firstDays = days.flatMap(({ sellerId, _min: { marketDay } }) =>
      marketDay === null ? [] : [{ sellerId, paidDay: marketDay }],
    );
    if (firstDays.length === 0) return new Map();
    const orders = await tx.reportingSellerOrder.groupBy({
      by: ['sellerId'],
      where: { marketId, OR: firstDays },
      _min: { paidAt: true },
    });
    const first = new Map<Id<'Seller'>, Temporal.Instant>();
    for (const { sellerId, _min: min } of orders) {
      const at = instantOf(min.paidAt);
      if (at !== null) first.set(sellerId as Id<'Seller'>, at);
    }
    return first;
  }

  async keepTimes(
    market: MarketContext,
    signUpId: string,
    times: SellerProgressTimes,
    now: Temporal.Instant,
  ): Promise<void> {
    await this.table(market).updateMany({
      where: { marketId: market.marketId, signUpId },
      data: {
        ...known({
          businessAt: times.business,
          storeAt: times.store,
          addressAt: times.address,
          submittedAt: times.submitted,
          approvedAt: times.approved,
          firstProductAt: times.firstProduct,
          firstSaleAt: times.firstSale,
        }),
        updatedAt: toDate(now),
      },
    });
  }

  async purgeStartedBefore(market: MarketContext, before: Temporal.Instant): Promise<number> {
    const { count } = await this.table(market).deleteMany({
      where: { marketId: market.marketId, startedAt: { lt: toDate(before) } },
    });
    return count;
  }

  async startedIn(
    market: MarketContext,
    window: InstantWindow,
  ): Promise<{ readonly started: number; readonly proven: readonly SellerSignUpTimes[] }> {
    const where = {
      marketId: market.marketId,
      startedAt: { gte: toDate(window.from), lt: toDate(window.to) },
    };
    const rows = await this.table(market).findMany({
      where: { ...where, emailProvenAt: { not: null } },
      take: MAX_PROVEN + 1,
      select: { startedAt: true, emailProvenAt: true, ...PROGRESS },
    });
    if (rows.length > MAX_PROVEN) throw new RangeError('seller sign-ups: too many to read');
    const unproven = await this.table(market).count({ where: { ...where, emailProvenAt: null } });
    return {
      started: unproven + rows.length,
      proven: rows.map((row) => ({
        started: Temporal.Instant.fromEpochMilliseconds(row.startedAt.getTime()),
        emailProven: instantOf(row.emailProvenAt),
        ...progressOf(row),
      })),
    };
  }

  private table(market: MarketContext) {
    return this.prisma.tx(market).reportingSellerSignUp;
  }
}

/**
 * The columns to write: only the times that are known. A run that overlaps a later one holds an older
 * reading, so a null here means "not known then" and must never clear a time already kept.
 */
const known = <K extends string>(
  times: Readonly<Record<K, Temporal.Instant | null>>,
): Partial<Record<K, Date>> =>
  Object.fromEntries(
    Object.entries<Temporal.Instant | null>(times).flatMap(([column, at]) =>
      at === null ? [] : [[column, toDate(at)]],
    ),
  ) as Partial<Record<K, Date>>;
