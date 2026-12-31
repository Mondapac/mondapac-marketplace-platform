import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { CommissionPayoutsMoneyCheckDifference as Row } from '../../../generated/prisma/client';
import type {
  MoneyCheckRepository,
  MoneyCheckRun,
} from '../application/ports/money-check.repository';
import {
  coverageKey,
  type FoundDifference,
  type MoneyCheckName,
  type MoneyDifferenceKind,
  type MoneySide,
  type MoneySubjectType,
  type StoredDifference,
} from '../domain/money-check';

export const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
export const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());
/** A DATE column: Prisma reads and writes it as midnight UTC. */
export const fromDay = (day: Temporal.PlainDate): Date =>
  new Date(`${day.toString()}T00:00:00.000Z`);
export const toDay = (date: Date): Temporal.PlainDate =>
  Temporal.PlainDate.from(date.toISOString().slice(0, 10));

const sideOf = (
  amountMinor: bigint | null,
  currency: string | null,
  state: string | null,
): MoneySide | null =>
  amountMinor === null || currency === null ? null : { amountMinor, currency, state };

export const toDifference = (row: Row): StoredDifference => ({
  id: row.id as Id<'MoneyDifference'>,
  // The CHECKs keep these to the known values.
  check: row.checkName as MoneyCheckName,
  kind: row.kind as MoneyDifferenceKind,
  subjectType: row.subjectType as MoneySubjectType,
  subjectRef: row.subjectRef,
  providerRef: row.providerRef,
  sellerIds: row.sellerId === null ? [] : [row.sellerId as Id<'Seller'>],
  orderId: row.orderId,
  ours: sideOf(row.oursMinor, row.oursCurrency, row.oursState),
  stripe: sideOf(row.stripeMinor, row.stripeCurrency, row.stripeState),
  lastDay: toDay(row.lastDay),
  lastFoundAt: toInstant(row.lastFoundAt),
  goneAt: row.goneAt === null ? null : toInstant(row.goneAt),
  closedAt: row.closedAt === null ? null : toInstant(row.closedAt),
});

const AT_ONCE = 1000;
function* chunksOf<T>(items: readonly T[]): Generator<readonly T[]> {
  for (let start = 0; start < items.length; start += AT_ONCE) {
    yield items.slice(start, start + AT_ONCE);
  }
}

/**
 * {@link MoneyCheckRepository} on `commission_payouts.money_check_runs` and
 * `money_check_differences`, every statement with the Market. A guard trigger refuses any change of
 * what was found.
 */
export class PrismaMoneyCheckRepository implements MoneyCheckRepository {
  constructor(private readonly prisma: PrismaService) {}

  async firstDays(market: MarketContext) {
    const rows = await this.prisma.tx(market).commissionPayoutsMoneyCheckRun.groupBy({
      by: ['checkName'],
      where: { marketId: market.marketId },
      _min: { day: true },
    });
    return new Map(
      rows.map((row): [MoneyCheckName, Temporal.PlainDate] => [
        row.checkName as MoneyCheckName,
        toDay(row._min.day!),
      ]),
    );
  }

  async coverage(market: MarketContext) {
    const rows = await this.prisma.tx(market).commissionPayoutsMoneyCheckRun.groupBy({
      by: ['checkName', 'day'],
      where: { marketId: market.marketId, state: { not: 'not-run' } },
      _max: { startedAt: true },
    });
    return new Map(
      rows.map((row): [string, Temporal.Instant] => [
        coverageKey(row.checkName as MoneyCheckName, toDay(row.day)),
        toInstant(row._max.startedAt!),
      ]),
    );
  }

  async hasFailedSince(market: MarketContext, check: MoneyCheckName, since: Temporal.Instant) {
    const row = await this.prisma.tx(market).commissionPayoutsMoneyCheckRun.findFirst({
      where: {
        marketId: market.marketId,
        checkName: check,
        state: 'not-run',
        startedAt: { gte: toDate(since) },
      },
      select: { id: true },
    });
    return row !== null;
  }

  async insertRun(market: MarketContext, run: MoneyCheckRun) {
    const { outcome } = run;
    const done = outcome.state === 'done';
    await this.prisma.tx(market).commissionPayoutsMoneyCheckRun.create({
      data: {
        marketId: market.marketId,
        id: run.id,
        tenantId: market.tenantId,
        checkName: run.check,
        day: fromDay(run.day),
        dayFrom: toDate(run.from),
        dayTo: toDate(run.to),
        state: done ? (outcome.found === 0 ? 'match' : 'differences') : 'not-run',
        reasonCode: done ? null : outcome.reason,
        compared: done ? outcome.compared : null,
        found: done ? outcome.found : null,
        truncated: done && outcome.truncated,
        startedAt: toDate(run.startedAt),
        finishedAt: toDate(run.finishedAt),
      },
    });
  }

  async differencesOf(
    market: MarketContext,
    check: MoneyCheckName,
    subjectRefs: readonly string[],
  ) {
    const rows: StoredDifference[] = [];
    for (const refs of chunksOf([...new Set(subjectRefs)])) {
      const read = await this.prisma.tx(market).commissionPayoutsMoneyCheckDifference.findMany({
        where: {
          marketId: market.marketId,
          checkName: check,
          subjectRef: { in: [...refs] },
          goneAt: null,
        },
      });
      rows.push(...read.map(toDifference));
    }
    return rows;
  }

  async insertDifferences(
    market: MarketContext,
    differences: readonly (FoundDifference & { readonly id: Id<'MoneyDifference'> })[],
    day: Temporal.PlainDate,
    at: Temporal.Instant,
  ) {
    for (const chunk of chunksOf(differences)) {
      await this.prisma.tx(market).commissionPayoutsMoneyCheckDifference.createMany({
        data: chunk.map((difference) => ({
          marketId: market.marketId,
          id: difference.id,
          tenantId: market.tenantId,
          checkName: difference.check,
          kind: difference.kind,
          subjectType: difference.subjectType,
          subjectRef: difference.subjectRef,
          providerRef: difference.providerRef,
          sellerId: difference.sellerIds[0] ?? null,
          orderId: difference.orderId,
          oursMinor: difference.ours?.amountMinor ?? null,
          oursCurrency: difference.ours?.currency ?? null,
          oursState: difference.ours?.state ?? null,
          stripeMinor: difference.stripe?.amountMinor ?? null,
          stripeCurrency: difference.stripe?.currency ?? null,
          stripeState: difference.stripe?.state ?? null,
          firstDay: fromDay(day),
          lastDay: fromDay(day),
          foundAt: toDate(at),
          lastFoundAt: toDate(at),
        })),
      });
    }
  }

  async foundAgain(
    market: MarketContext,
    differences: readonly StoredDifference[],
    day: Temporal.PlainDate,
    at: Temporal.Instant,
  ) {
    const table = this.prisma.tx(market).commissionPayoutsMoneyCheckDifference;
    const seen = (ids: readonly string[]) => ({
      marketId: market.marketId,
      id: { in: [...ids] },
      goneAt: null,
      lastFoundAt: { lt: toDate(at) },
    });
    for (const chunk of chunksOf(differences.map(({ id }) => id))) {
      // An older day is compared after the newer ones: the last day only moves forward.
      await table.updateMany({
        where: { ...seen(chunk), lastDay: { lt: fromDay(day) } },
        data: { lastDay: fromDay(day) },
      });
      await table.updateMany({ where: seen(chunk), data: { lastFoundAt: toDate(at) } });
      const there = await table.count({
        where: { marketId: market.marketId, id: { in: [...chunk] }, goneAt: null },
      });
      // Another pass let one go after it was read: as it is found now, it must be stored anew.
      if (there < chunk.length)
        throw new Error('money check: a difference went while it was found');
    }
  }

  async markGone(
    market: MarketContext,
    differences: readonly StoredDifference[],
    at: Temporal.Instant,
  ) {
    // Another pass may have seen the same difference again after these rows were read.
    const seenAt = new Map<number, string[]>();
    for (const { id, lastFoundAt } of differences) {
      const at = lastFoundAt.epochMilliseconds;
      seenAt.set(at, [...(seenAt.get(at) ?? []), id]);
    }
    for (const [lastFoundAt, ids] of seenAt) {
      for (const chunk of chunksOf(ids)) {
        await this.prisma.tx(market).commissionPayoutsMoneyCheckDifference.updateMany({
          where: {
            marketId: market.marketId,
            id: { in: [...chunk] },
            goneAt: null,
            closedAt: null,
            lastFoundAt: new Date(lastFoundAt),
          },
          data: { goneAt: toDate(at) },
        });
      }
    }
  }

  async liveNotSeenSince(
    market: MarketContext,
    checks: readonly MoneyCheckName[],
    before: Temporal.Instant,
    limit: number,
  ) {
    const rows = await this.prisma.tx(market).commissionPayoutsMoneyCheckDifference.findMany({
      where: {
        marketId: market.marketId,
        checkName: { in: [...checks] },
        goneAt: null,
        closedAt: null,
        lastFoundAt: { lt: toDate(before) },
      },
      orderBy: [{ lastFoundAt: 'asc' }, { id: 'asc' }],
      take: limit,
    });
    return rows.map(toDifference);
  }
}
