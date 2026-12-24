import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { IssuerSeedRepository, NewSeededIssuer } from '../application/ports/issuer-seed';

/** {@link IssuerSeedRepository} on `certification.issuers`: inserts only (data design 3.7). */
export class PrismaIssuerSeedRepository implements IssuerSeedRepository {
  constructor(private readonly prisma: PrismaService) {}

  async liveTypeId(market: MarketContext, code: string): Promise<Id<'CertificationType'> | null> {
    const row = await this.prisma.tx(market).certificationType.findFirst({
      where: { marketId: market.marketId, code, status: { in: ['active', 'inactive'] } },
      select: { id: true },
    });
    return row === null ? null : (row.id as Id<'CertificationType'>);
  }

  async addMissing(
    market: MarketContext,
    typeId: Id<'CertificationType'>,
    issuers: readonly NewSeededIssuer[],
    createdAt: Temporal.Instant,
  ): Promise<readonly Id<'Issuer'>[]> {
    if (issuers.length === 0) return [];
    const at = new Date(createdAt.epochMilliseconds);
    // ON CONFLICT DO NOTHING covers the id (a renamed issuer), the name key (one an admin added)
    // and a concurrent run, in one statement.
    const rows = await this.prisma.tx(market).certificationIssuer.createManyAndReturn({
      data: issuers.map((issuer) => ({
        id: issuer.id,
        marketId: market.marketId,
        tenantId: market.tenantId,
        typeId,
        displayName: issuer.displayName,
        displayNameKey: issuer.displayNameKey,
        accreditationNumber: null,
        state: 'proposed',
        expertReferenceCiphertext: null,
        stateChangedAt: at,
        stateChangedByKind: 'seed',
        stateChangedByAccountId: null,
        version: 1,
        createdAt: at,
      })),
      skipDuplicates: true,
      select: { id: true },
    });
    return rows.map((row) => row.id as Id<'Issuer'>);
  }
}
