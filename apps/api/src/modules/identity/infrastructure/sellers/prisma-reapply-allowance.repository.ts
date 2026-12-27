import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../../platform/persistence/prisma.service';
import { fieldLabel } from '../../../../platform/subject-keys/labels';
import type { SubjectKeyService } from '../../../../platform/subject-keys/subject-key-service';
import type {
  ReapplyAllowance,
  ReapplyAllowanceRepository,
  StoredReapplyAllowance,
} from '../../application/ports/reapply-allowance.repository';

/** The label of an encrypted reason, bound into its ciphertext (D 11.3). */
export const REAPPLY_ALLOWANCE_REASON = fieldLabel('identity.reapply-allowance.reason');

/**
 * {@link ReapplyAllowanceRepository} on `identity.reapply_allowances` (data design 3.17), as
 * `PrismaAccessDecisionRepository`: the reason is sealed and opened under the seller's key in the
 * caller's unit. A ciphertext that does not open throws; a destroyed key reads as null.
 */
export class PrismaReapplyAllowanceRepository implements ReapplyAllowanceRepository {
  constructor(
    private readonly prisma: PrismaService,
    private readonly subjectKeys: SubjectKeyService,
  ) {}

  async add(market: MarketContext, allowance: ReapplyAllowance): Promise<void> {
    const sealed = await this.subjectKeys.encrypt(
      market,
      allowance.sellerId,
      REAPPLY_ALLOWANCE_REASON,
      allowance.reason,
    );
    if (!sealed.ok) throw new Error("reapply-allowance: the seller's key is not available");
    await this.prisma.tx(market).identityReapplyAllowance.create({
      data: {
        id: allowance.id,
        marketId: market.marketId,
        tenantId: market.tenantId,
        sellerId: allowance.sellerId,
        reasonCiphertext: sealed.value,
        allowedByAccountId: allowance.allowedByAccountId,
        allowedAt: new Date(allowance.allowedAt.epochMilliseconds),
      },
      select: { id: true },
    });
  }

  async listOf(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    limit: number,
  ): Promise<readonly StoredReapplyAllowance[]> {
    // On the index (market_id, seller_id, allowed_at); the id breaks a tie (UUIDv7).
    const rows = await this.prisma.tx(market).identityReapplyAllowance.findMany({
      where: { marketId: market.marketId, sellerId },
      orderBy: [{ allowedAt: 'desc' }, { id: 'desc' }],
      take: limit,
      select: { id: true, reasonCiphertext: true, allowedByAccountId: true, allowedAt: true },
    });
    const read: StoredReapplyAllowance[] = [];
    for (const row of rows) {
      const opened = await this.subjectKeys.decrypt(
        market,
        sellerId,
        REAPPLY_ALLOWANCE_REASON,
        row.reasonCiphertext,
      );
      read.push({
        id: row.id as Id<'ReapplyAllowance'>,
        sellerId,
        reason: opened.ok ? opened.value : null,
        allowedByAccountId: row.allowedByAccountId as Id<'Account'>,
        allowedAt: Temporal.Instant.fromEpochMilliseconds(row.allowedAt.getTime()),
      });
    }
    return read;
  }
}
