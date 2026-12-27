import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { ApprovedNumberCheckReader } from '../application/ports/approved-number-check.reader';
import type { RegisterCheck } from '../domain/register-check';
import { REGISTER_CHECK_COLUMNS, registerCheckOf } from './prisma-register-check.repository';

/**
 * {@link ApprovedNumberCheckReader} on the tables of `sellers`, in two statements that each name the
 * Market: the approved numbers by seller, then the stored answers of those sellers.
 */
export class PrismaApprovedNumberCheckReader implements ApprovedNumberCheckReader {
  constructor(private readonly prisma: PrismaService) {}

  async latestChecks(
    market: MarketContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<Id<'Seller'>, RegisterCheck | null>> {
    const { marketId } = market;
    const tx = this.prisma.tx(market);
    const files = await tx.sellersSellerFile.findMany({
      where: { marketId, sellerId: { in: [...sellerIds] }, approvedRevisionId: { not: null } },
      select: { sellerId: true, approvedRevision: { select: { identifierIndex: true } } },
    });
    const numbers = files.flatMap(({ sellerId, approvedRevision }) => {
      const identifierIndex = approvedRevision?.identifierIndex ?? null;
      return identifierIndex === null ? [] : [{ sellerId, identifierIndex }];
    });
    if (numbers.length === 0) return new Map();
    const rows = await tx.sellersRegisterCheck.findMany({
      where: { marketId, sellerId: { in: numbers.map(({ sellerId }) => sellerId) } },
      select: { ...REGISTER_CHECK_COLUMNS, sellerId: true, identifierIndex: true },
    });
    return new Map(
      numbers.map(({ sellerId, identifierIndex }) => {
        // A seller has a row for each number it ever gave: only the one of the approved number counts.
        const row = rows.find(
          (candidate) =>
            candidate.sellerId === sellerId &&
            Buffer.from(candidate.identifierIndex).equals(Buffer.from(identifierIndex)),
        );
        return [sellerId as Id<'Seller'>, row === undefined ? null : registerCheckOf(row)] as const;
      }),
    );
  }
}
