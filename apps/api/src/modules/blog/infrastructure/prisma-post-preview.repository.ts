import { timingSafeEqual } from 'node:crypto';
import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type { PostPreviewRecord, PostPreviewRepository } from '../application/ports/post-preview';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

/** Found by equality or by id; the constant-time comparison is defence in depth. */
const same = (stored: Uint8Array | null, presented: Uint8Array): boolean =>
  stored !== null && stored.length === presented.length && timingSafeEqual(stored, presented);

function hash32(value: Uint8Array, name: string): Uint8Array<ArrayBuffer> {
  if (value.length !== 32) throw new RangeError(`${name}: a 32-byte hash is required`);
  return Uint8Array.from(value);
}

const SELECT = {
  id: true,
  postId: true,
  versionId: true,
  adminAccountId: true,
  adminSessionId: true,
  tokenHash: true,
  imageKeyHash: true,
  createdAt: true,
  expiresAt: true,
  redeemedAt: true,
  imagesUntil: true,
} as const;

interface Row {
  readonly id: string;
  readonly postId: string;
  readonly versionId: string;
  readonly adminAccountId: string;
  readonly adminSessionId: string;
  readonly createdAt: Date;
  readonly expiresAt: Date;
  readonly redeemedAt: Date | null;
  readonly imagesUntil: Date | null;
}

const recordOf = (row: Row): PostPreviewRecord => ({
  id: row.id as Id<'BlogPostPreview'>,
  postId: row.postId as Id<'BlogPost'>,
  versionId: row.versionId as Id<'BlogPostVersion'>,
  adminAccountId: row.adminAccountId as Id<'Account'>,
  adminSessionId: row.adminSessionId as Id<'Session'>,
  createdAt: toInstant(row.createdAt),
  expiresAt: toInstant(row.expiresAt),
  redeemedAt: row.redeemedAt === null ? null : toInstant(row.redeemedAt),
  imagesUntil: row.imagesUntil === null ? null : toInstant(row.imagesUntil),
});

/**
 * {@link PostPreviewRepository} on `blog.post_previews`, scoped by `marketId` in every `where`.
 * Redeem is one conditional UPDATE, so two concurrent reads of one link spend it once and the
 * second finds nothing.
 */
export class PrismaPostPreviewRepository implements PostPreviewRepository {
  constructor(private readonly prisma: PrismaService) {}

  async add(market: MarketContext, record: PostPreviewRecord, tokenHash: Uint8Array) {
    await this.prisma.tx(market).blogPostPreview.create({
      data: {
        id: record.id,
        marketId: market.marketId,
        tenantId: market.tenantId,
        postId: record.postId,
        versionId: record.versionId,
        adminAccountId: record.adminAccountId,
        adminSessionId: record.adminSessionId,
        tokenHash: hash32(tokenHash, 'add'),
        createdAt: toDate(record.createdAt),
        expiresAt: toDate(record.expiresAt),
        redeemedAt: null,
        imageKeyHash: null,
        imagesUntil: null,
      },
      select: { id: true },
    });
  }

  async redeem(
    market: MarketContext,
    tokenHash: Uint8Array,
    at: Temporal.Instant,
    images: { readonly keyHash: Uint8Array; readonly until: Temporal.Instant },
  ): Promise<PostPreviewRecord | null> {
    const db = this.prisma.tx(market);
    const presented = hash32(tokenHash, 'redeem');
    const { count } = await db.blogPostPreview.updateMany({
      where: {
        marketId: market.marketId,
        tokenHash: presented,
        redeemedAt: null,
        expiresAt: { gt: toDate(at) },
      },
      data: {
        redeemedAt: toDate(at),
        imageKeyHash: hash32(images.keyHash, 'redeem key'),
        imagesUntil: toDate(images.until),
      },
    });
    if (count !== 1) return null;
    const row = await db.blogPostPreview.findFirst({
      where: { marketId: market.marketId, tokenHash: presented },
      select: SELECT,
    });
    if (row === null || !same(row.tokenHash, presented)) return null;
    return recordOf(row);
  }

  async findForImages(
    market: MarketContext,
    id: Id<'BlogPostPreview'>,
    keyHash: Uint8Array,
  ): Promise<PostPreviewRecord | null> {
    const presented = hash32(keyHash, 'images');
    const row = await this.prisma.tx(market).blogPostPreview.findFirst({
      where: { marketId: market.marketId, id, redeemedAt: { not: null } },
      select: SELECT,
    });
    if (row === null || !same(row.imageKeyHash, presented)) return null;
    return recordOf(row);
  }
}
