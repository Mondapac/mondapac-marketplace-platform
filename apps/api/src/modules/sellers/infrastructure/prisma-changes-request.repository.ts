import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { ChangesRequestRepository } from '../application/ports/changes-request.repository';
import {
  CHANGE_PARTS,
  CHANGE_REASONS,
  type ChangePart,
  type ChangeReason,
  type ChangesRequest,
  type SealedChangeNote,
} from '../domain/changes-request';

const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);

/** A stored row that breaks the domain's rules: a fault of the data, never a value to use. */
export class StoredChangesRequestError extends Error {
  override readonly name = 'StoredChangesRequestError';
  constructor(column: string) {
    super(`sellers.change_request_marks holds an invalid ${column}`);
  }
}

/**
 * {@link ChangesRequestRepository} on `sellers.change_requests` and `sellers.change_request_marks`.
 * Every statement goes through `PrismaService.tx(market)` with `marketId` at the top level of
 * `where` and names the seller.
 */
export class PrismaChangesRequestRepository implements ChangesRequestRepository {
  constructor(private readonly prisma: PrismaService) {}

  async find(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    revisionId: Id<'BusinessFileRevision'>,
  ): Promise<ChangesRequest | null> {
    const tx = this.prisma.tx(market);
    const where = { marketId: market.marketId, sellerId, revisionId };
    const row = await tx.sellersChangeRequest.findFirst({
      where,
      select: { requestedByAccountId: true, requestedAt: true },
    });
    if (row === null) return null;
    const marks = await tx.sellersChangeRequestMark.findMany({
      where,
      select: { partCode: true, reasonCode: true, noteCiphertext: true },
    });
    return {
      revisionId,
      requestedByAccountId: row.requestedByAccountId as Id<'Account'>,
      requestedAt: toInstant(row.requestedAt),
      marks: marks
        .map((mark) => {
          if (!(CHANGE_PARTS as readonly string[]).includes(mark.partCode)) {
            throw new StoredChangesRequestError('part_code');
          }
          if (!(CHANGE_REASONS as readonly string[]).includes(mark.reasonCode)) {
            throw new StoredChangesRequestError('reason_code');
          }
          return {
            part: mark.partCode as ChangePart,
            reason: mark.reasonCode as ChangeReason,
            note: mark.noteCiphertext as SealedChangeNote | null,
          };
        })
        .sort((a, b) => CHANGE_PARTS.indexOf(a.part) - CHANGE_PARTS.indexOf(b.part)),
    };
  }

  async add(market: MarketContext, sellerId: Id<'Seller'>, request: ChangesRequest): Promise<void> {
    const tx = this.prisma.tx(market);
    const key = {
      marketId: market.marketId,
      tenantId: market.tenantId,
      sellerId,
      revisionId: request.revisionId,
    };
    await tx.sellersChangeRequest.createMany({
      data: [
        {
          ...key,
          requestedByAccountId: request.requestedByAccountId,
          requestedAt: toDate(request.requestedAt),
        },
      ],
    });
    await tx.sellersChangeRequestMark.createMany({
      data: request.marks.map((mark) => ({
        ...key,
        partCode: mark.part,
        reasonCode: mark.reason,
        noteCiphertext: mark.note,
      })),
    });
  }

  async extraSubmissionsIn(
    market: MarketContext,
    sellerId: Id<'Seller'>,
    windowStartedAt: Temporal.Instant,
  ): Promise<number> {
    const tx = this.prisma.tx(market);
    const window = toDate(windowStartedAt);
    await tx.sellersChangeRequest.updateMany({
      where: { marketId: market.marketId, sellerId, extraSubmissionWindowAt: null },
      data: { extraSubmissionWindowAt: window },
    });
    return tx.sellersChangeRequest.count({
      where: { marketId: market.marketId, sellerId, extraSubmissionWindowAt: window },
    });
  }
}
