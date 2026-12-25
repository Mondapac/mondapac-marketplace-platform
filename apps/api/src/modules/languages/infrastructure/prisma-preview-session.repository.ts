import { timingSafeEqual } from 'node:crypto';
import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { PreviewSurface } from '../domain/preview';
import type {
  PreviewSessionRecord,
  PreviewSessionRepository,
} from '../application/ports/preview-session.repository';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

const SELECT = {
  id: true,
  language: true,
  surface: true,
  adminAccountId: true,
  adminSessionId: true,
  createdAt: true,
  expiresAt: true,
  redeemedAt: true,
  endedAt: true,
  tokenHash: true,
  cookieHash: true,
} as const;

interface Row {
  readonly id: string;
  readonly language: string;
  readonly surface: string;
  readonly adminAccountId: string;
  readonly adminSessionId: string;
  readonly createdAt: Date;
  readonly expiresAt: Date;
  readonly redeemedAt: Date | null;
  readonly endedAt: Date | null;
}

const recordOf = (row: Row): PreviewSessionRecord => ({
  id: row.id as Id<'LanguagePreview'>,
  language: row.language,
  surface: row.surface as PreviewSurface,
  adminAccountId: row.adminAccountId as Id<'Account'>,
  adminSessionId: row.adminSessionId as Id<'Session'>,
  createdAt: toInstant(row.createdAt),
  expiresAt: toInstant(row.expiresAt),
  redeemedAt: row.redeemedAt === null ? null : toInstant(row.redeemedAt),
  endedAt: row.endedAt === null ? null : toInstant(row.endedAt),
});

/** Found by equality on a unique index; the constant-time comparison is defence in depth. */
const same = (stored: Uint8Array | null, presented: Uint8Array): boolean =>
  stored !== null && stored.length === presented.length && timingSafeEqual(stored, presented);

function hash32(value: Uint8Array, name: string): Uint8Array<ArrayBuffer> {
  if (value.length !== 32) throw new RangeError(`${name}: a 32-byte hash is required`);
  return Uint8Array.from(value);
}

/**
 * {@link PreviewSessionRepository} on `languages.preview_sessions`, scoped by `marketId` in every
 * `where`. Redeem and end are single conditional UPDATEs, so two concurrent redeems of one link
 * change one row once and the second finds nothing.
 */
export class PrismaPreviewSessionRepository implements PreviewSessionRepository {
  constructor(private readonly prisma: PrismaService) {}

  async add(market: MarketContext, record: PreviewSessionRecord, tokenHash: Uint8Array) {
    await this.prisma.tx(market).languagesPreviewSession.create({
      data: {
        id: record.id,
        marketId: market.marketId,
        tenantId: market.tenantId,
        language: record.language,
        surface: record.surface,
        adminAccountId: record.adminAccountId,
        adminSessionId: record.adminSessionId,
        tokenHash: hash32(tokenHash, 'add'),
        cookieHash: null,
        createdAt: toDate(record.createdAt),
        expiresAt: toDate(record.expiresAt),
        redeemedAt: null,
        endedAt: null,
      },
      select: { id: true },
    });
  }

  async redeem(
    market: MarketContext,
    surface: PreviewSurface,
    tokenHash: Uint8Array,
    cookieHash: Uint8Array,
    at: Temporal.Instant,
  ): Promise<PreviewSessionRecord | null> {
    const db = this.prisma.tx(market);
    const presented = hash32(tokenHash, 'redeem');
    const { count } = await db.languagesPreviewSession.updateMany({
      where: {
        marketId: market.marketId,
        surface,
        tokenHash: presented,
        redeemedAt: null,
        endedAt: null,
        expiresAt: { gt: toDate(at) },
      },
      data: { cookieHash: hash32(cookieHash, 'redeem'), redeemedAt: toDate(at) },
    });
    if (count !== 1) return null;
    const row = await db.languagesPreviewSession.findFirst({
      where: { marketId: market.marketId, tokenHash: presented },
      select: SELECT,
    });
    return row === null || !same(row.tokenHash, presented) ? null : recordOf(row);
  }

  async findLive(
    market: MarketContext,
    surface: PreviewSurface,
    cookieHash: Uint8Array,
    at: Temporal.Instant,
  ): Promise<PreviewSessionRecord | null> {
    const presented = hash32(cookieHash, 'findLive');
    const row = await this.prisma.tx(market).languagesPreviewSession.findFirst({
      where: {
        marketId: market.marketId,
        surface,
        cookieHash: presented,
        redeemedAt: { not: null },
        endedAt: null,
        expiresAt: { gt: toDate(at) },
      },
      select: SELECT,
    });
    return row === null || !same(row.cookieHash, presented) ? null : recordOf(row);
  }

  async end(
    market: MarketContext,
    surface: PreviewSurface,
    cookieHash: Uint8Array,
    at: Temporal.Instant,
  ) {
    const { count } = await this.prisma.tx(market).languagesPreviewSession.updateMany({
      where: {
        marketId: market.marketId,
        surface,
        cookieHash: hash32(cookieHash, 'end'),
        endedAt: null,
      },
      data: { endedAt: toDate(at) },
    });
    return count === 1;
  }
}
