import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { TaxCheckReader } from '../application/ports/tax-check.reader';
import type { RecheckLoad } from '../domain/register-recheck';
import { openTaxCheckOf, type OpenTaxCheck } from '../domain/tax-check';
import { standingsInForce, type ApprovedFileRow } from './prisma-tax-registration.store';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
/** How many sellers one statement names. */
const BATCH = 500;

/** {@link TaxCheckReader} on the tables of `sellers`; every read names the Market. */
export class PrismaTaxCheckReader implements TaxCheckReader {
  constructor(private readonly prisma: PrismaService) {}

  async openChecks(
    market: MarketContext,
    now: Temporal.Instant,
    sellerIds: readonly Id<'Seller'>[] | null,
  ): Promise<readonly OpenTaxCheck[]> {
    if (sellerIds?.length === 0) return [];
    const tx = this.prisma.tx(market);
    const { marketId } = market;
    const among = sellerIds === null ? {} : { sellerId: { in: [...sellerIds] } };
    // The few sellers a check once went against; which of them still count is decided below.
    const differing = await tx.sellersTaxRegistrationStanding.findMany({
      where: { marketId, ...among, differsSince: { not: null } },
      select: { sellerId: true },
    });
    const negative = await tx.sellersRegisterCheck.findMany({
      where: {
        marketId,
        ...among,
        definiteNegativeAt: { not: null },
        sellerFile: { is: { approvedRevisionId: { not: null } } },
      },
      select: { sellerId: true, identifierIndex: true, definiteNegativeAt: true },
    });
    const negativesOf = new Map<string, (typeof negative)[number][]>();
    for (const row of negative) {
      negativesOf.set(row.sellerId, [...(negativesOf.get(row.sellerId) ?? []), row]);
    }
    const ids = [...new Set([...differing.map((row) => row.sellerId), ...negativesOf.keys()])];
    const open: OpenTaxCheck[] = [];
    for (let start = 0; start < ids.length; start += BATCH) {
      const files: ApprovedFileRow[] = await tx.sellersSellerFile.findMany({
        where: {
          marketId,
          sellerId: { in: ids.slice(start, start + BATCH) },
          approvedRevisionId: { not: null },
        },
        select: { sellerId: true, approvedRevision: { select: { identifierIndex: true } } },
      });
      const inForce = await standingsInForce(tx, market, files, now);
      for (const file of files) {
        const sellerId = file.sellerId as Id<'Seller'>;
        const facts = inForce.get(sellerId) ?? null;
        const index = file.approvedRevision?.identifierIndex ?? null;
        const mark =
          index === null
            ? undefined
            : negativesOf
                .get(file.sellerId)
                ?.find((row) => Buffer.from(row.identifierIndex).equals(Buffer.from(index)));
        const check = openTaxCheckOf({
          sellerId,
          registered: facts?.registered ?? null,
          difference: facts?.standing?.difference ?? null,
          negativeSince:
            mark === undefined
              ? null
              : Temporal.Instant.fromEpochMilliseconds(mark.definiteNegativeAt!.getTime()),
        });
        if (check !== null) open.push(check);
      }
    }
    return open;
  }

  async recheckLoad(market: MarketContext, now: Temporal.Instant): Promise<RecheckLoad> {
    const tx = this.prisma.tx(market);
    const { marketId } = market;
    const askedSince = (hours: number) =>
      tx.sellersRegisterCheckLog.count({
        where: {
          marketId,
          checkedByKind: 'job',
          checkedAt: { gt: toDate(now.subtract({ hours })) },
        },
      });
    return {
      approved: await tx.sellersSellerFile.count({
        where: { marketId, approvedRevisionId: { not: null } },
      }),
      askedLastHour: await askedSince(1),
      askedLastDay: await askedSince(24),
    };
  }

  async dueForRecheck(
    market: MarketContext,
    due: {
      readonly answeredBefore: Temporal.Instant;
      readonly triedBefore: Temporal.Instant;
      readonly limit: number;
    },
  ): Promise<readonly Id<'Seller'>[]> {
    const { limit } = due;
    if (limit < 1) return [];
    const tx = this.prisma.tx(market);
    const { marketId } = market;
    const dueFile = {
      approvedRevisionId: { not: null },
      decisionIntent: null,
      registerCheckLog: {
        none: {
          OR: [
            { checkedAt: { gt: toDate(due.triedBefore) } },
            { checkedAt: { gt: toDate(due.answeredBefore) }, outcome: { not: 'unavailable' } },
          ],
        },
      },
    };
    const never = await tx.sellersSellerFile.findMany({
      where: { marketId, ...dueFile, registerChecks: { none: {} } },
      orderBy: { sellerId: 'asc' },
      take: limit,
      select: { sellerId: true },
    });
    const found = new Set(never.map((row) => row.sellerId));
    if (found.size < limit) {
      const before = await tx.sellersRegisterCheck.findMany({
        where: { marketId, sellerFile: { is: dueFile } },
        orderBy: [{ checkedAt: 'asc' }, { sellerId: 'asc' }],
        // A seller that changed its number has a row for each.
        distinct: ['sellerId'],
        take: limit - found.size,
        select: { sellerId: true },
      });
      for (const row of before) found.add(row.sellerId);
    }
    return [...found] as Id<'Seller'>[];
  }
}
