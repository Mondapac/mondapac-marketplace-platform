import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  PurgedCertificates,
  SellerDraftCertificates,
} from '../application/ports/seller-draft-certificates';
import type { SellerCertificateDraftWork } from '../contracts/certification-seller-drafts.facade';

/** {@link SellerDraftCertificates}: every statement names the Market, and the seller or its records. */
export class PrismaSellerDraftCertificates implements SellerDraftCertificates {
  constructor(private readonly prisma: PrismaService) {}

  async workOf(
    market: MarketContext,
    sellerIds: readonly Id<'Seller'>[],
  ): Promise<ReadonlyMap<Id<'Seller'>, SellerCertificateDraftWork>> {
    if (sellerIds.length === 0) return new Map();
    const tx = this.prisma.tx(market);
    const where = { marketId: market.marketId, sellerId: { in: [...sellerIds] } };
    const certificates = await tx.certificationSellerCertification.groupBy({
      by: ['sellerId'],
      where,
      _max: { lastChangedAt: true },
    });
    const requests = await tx.certificationIssuerRequest.groupBy({
      by: ['sellerId'],
      where,
      _max: { createdAt: true, answeredAt: true },
    });
    const approved = await tx.certificationSellerCertification.groupBy({
      by: ['sellerId'],
      where: {
        ...where,
        OR: [
          { approvedSubmissionId: { not: null } },
          { status: { in: ['approved', 'expired', 'revoked'] } },
          { submissions: { some: { decision: { is: { outcome: 'approved' } } } } },
        ],
      },
    });
    const beyond = new Set(approved.map((row) => row.sellerId));
    const times = new Map<string, number>();
    const seen = (sellerId: string, ...at: readonly (Date | null)[]) =>
      times.set(
        sellerId,
        Math.max(times.get(sellerId) ?? 0, ...at.map((date) => date?.getTime() ?? 0)),
      );
    for (const row of certificates) seen(row.sellerId, row._max.lastChangedAt);
    for (const row of requests) seen(row.sellerId, row._max.createdAt, row._max.answeredAt);
    return new Map(
      [...times].map(([sellerId, at]) => [
        sellerId as Id<'Seller'>,
        {
          lastWorkAt: Temporal.Instant.fromEpochMilliseconds(at),
          beyondDraft: beyond.has(sellerId),
        },
      ]),
    );
  }

  async purge(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    mark: { readonly at: Temporal.Instant; readonly causeEventId: string },
  ): Promise<PurgedCertificates> {
    const tx = this.prisma.tx(market);
    const { marketId } = market;
    const own = { marketId, sellerId };
    await tx.certificationPurgedSeller.createMany({
      data: [
        {
          ...own,
          tenantId: market.tenantId,
          purgedAt: new Date(mark.at.epochMilliseconds),
          causeEventId: mark.causeEventId,
        },
      ],
      skipDuplicates: true,
    });
    // The roots first: a submit or an upload that was faster is seen below, a later one finds its version
    // gone. An upload locks the quota before the root, so the two can deadlock; the unit is then tried
    // again. The pointer goes before the submission it names.
    await tx.certificationSellerCertification.updateMany({
      where: own,
      data: { pendingSubmissionId: null, version: { increment: 1 } },
    });
    const submissions = await tx.certificationSellerCertificationSubmission.findMany({
      where: { marketId, certificate: { is: own } },
      select: { id: true },
    });
    const files = await tx.certificationUploadedDocument.findMany({
      where: { marketId, ownerSellerId: sellerId },
      select: { objectKey: true },
    });
    const ofCertificates = { marketId, certificate: { is: own } };
    const ofSubmissions = { marketId, submissionId: { in: submissions.map(({ id }) => id) } };
    await tx.certificationSellerDraftAnswer.deleteMany({ where: ofCertificates });
    await tx.certificationSellerDraftDocument.deleteMany({ where: ofCertificates });
    await tx.certificationSellerCertificationHistory.deleteMany({ where: ofCertificates });
    await tx.certificationSubmissionAnswer.deleteMany({ where: ofSubmissions });
    await tx.certificationSubmissionDocument.deleteMany({ where: ofSubmissions });
    await tx.certificationReviewCheck.deleteMany({ where: ofSubmissions });
    await tx.certificationScopeReading.deleteMany({ where: ofSubmissions });
    await tx.certificationIssuerConfirmation.deleteMany({ where: ofSubmissions });
    await tx.certificationSellerSubmissionDecision.deleteMany({ where: ofSubmissions });
    await tx.certificationCertificateNumberIndex.deleteMany({ where: own });
    await tx.certificationSellerCertificationSubmission.deleteMany({
      where: { marketId, id: ofSubmissions.submissionId },
    });
    const certificates = await tx.certificationSellerCertification.deleteMany({ where: own });
    await tx.certificationIssuerRequestDocument.deleteMany({
      where: { marketId, request: { is: own } },
    });
    const issuerRequests = await tx.certificationIssuerRequest.deleteMany({ where: own });
    await tx.certificationDocumentIndex.deleteMany({ where: own });
    await tx.certificationUploadedDocument.deleteMany({
      where: { marketId, ownerSellerId: sellerId },
    });
    await tx.certificationSellerDraftQuota.deleteMany({ where: own });
    return {
      certificates: certificates.count,
      issuerRequests: issuerRequests.count,
      objectKeys: files.map((file) => file.objectKey),
    };
  }
}
