import { Temporal } from '@mondapac/shared-kernel';
import type { MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import { endsAhead, type ComingUpQuery } from '../../../platform/work-queue/coming-up';
import type { CertificatesEndingReader } from '../application/ports/certificates-ending.reader';

/**
 * {@link CertificatesEndingReader} on the partial index
 * `seller_certifications_market_id_approved_boundary_at_idx` (`status = 'approved'`). Counts only:
 * no certificate, seller or type is read.
 */
export class PrismaCertificatesEndingReader implements CertificatesEndingReader {
  constructor(private readonly prisma: PrismaService) {}

  async endingSellerCertificates(
    market: MarketContext,
    query: Pick<ComingUpQuery, 'now' | 'until'>,
  ) {
    const rows = await this.prisma.tx(market).certificationSellerCertification.groupBy({
      by: ['approvedBoundaryAt'],
      where: {
        marketId: market.marketId,
        status: 'approved',
        approvedBoundaryAt: endsAhead(query),
      },
      _count: { _all: true },
      orderBy: { approvedBoundaryAt: 'asc' },
    });
    return rows.flatMap(({ approvedBoundaryAt, _count }) =>
      approvedBoundaryAt === null
        ? []
        : [
            {
              at: Temporal.Instant.fromEpochMilliseconds(approvedBoundaryAt.getTime()),
              count: _count._all,
            },
          ],
    );
  }
}
