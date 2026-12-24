import { timingSafeEqual } from 'node:crypto';
import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  PagePreviewRecord,
  PagePreviewRepository,
} from '../application/ports/page-preview.repository';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

/** Found by equality on a unique index; the constant-time comparison is defence in depth. */
const same = (stored: Uint8Array, presented: Uint8Array): boolean =>
  stored.length === presented.length && timingSafeEqual(stored, presented);

function hash32(value: Uint8Array, name: string): Uint8Array<ArrayBuffer> {
  if (value.length !== 32) throw new RangeError(`${name}: a 32-byte hash is required`);
  return Uint8Array.from(value);
}

/**
 * {@link PagePreviewRepository} on `storefront.page_previews`, scoped by `marketId` in every
 * `where`. Redeem is one conditional UPDATE, so two concurrent reads of one link spend it once
 * and the second finds nothing.
 */
export class PrismaPagePreviewRepository implements PagePreviewRepository {
  constructor(private readonly prisma: PrismaService) {}

  async add(market: MarketContext, record: PagePreviewRecord, tokenHash: Uint8Array) {
    await this.prisma.tx(market).storefrontPagePreview.create({
      data: {
        id: record.id,
        marketId: market.marketId,
        tenantId: market.tenantId,
        pageId: record.pageId,
        versionId: record.versionId,
        sliderId: record.slider?.id ?? null,
        sliderVersion: record.slider?.version ?? null,
        adminAccountId: record.adminAccountId,
        adminSessionId: record.adminSessionId,
        tokenHash: hash32(tokenHash, 'add'),
        createdAt: toDate(record.createdAt),
        expiresAt: toDate(record.expiresAt),
        redeemedAt: null,
      },
      select: { id: true },
    });
  }

  async redeem(
    market: MarketContext,
    tokenHash: Uint8Array,
    at: Temporal.Instant,
  ): Promise<PagePreviewRecord | null> {
    const db = this.prisma.tx(market);
    const presented = hash32(tokenHash, 'redeem');
    const { count } = await db.storefrontPagePreview.updateMany({
      where: {
        marketId: market.marketId,
        tokenHash: presented,
        redeemedAt: null,
        expiresAt: { gt: toDate(at) },
      },
      data: { redeemedAt: toDate(at) },
    });
    if (count !== 1) return null;
    const row = await db.storefrontPagePreview.findFirst({
      where: { marketId: market.marketId, tokenHash: presented },
      select: {
        id: true,
        pageId: true,
        versionId: true,
        sliderId: true,
        sliderVersion: true,
        adminAccountId: true,
        adminSessionId: true,
        tokenHash: true,
        createdAt: true,
        expiresAt: true,
        redeemedAt: true,
      },
    });
    if (row === null || !same(row.tokenHash, presented)) return null;
    return {
      id: row.id as Id<'StorefrontPagePreview'>,
      pageId: row.pageId as Id<'StorefrontPage'>,
      versionId: row.versionId as Id<'StorefrontPageVersion'>,
      // Both or neither (CHECK).
      slider:
        row.sliderId === null || row.sliderVersion === null
          ? null
          : { id: row.sliderId as Id<'StorefrontSlider'>, version: row.sliderVersion },
      adminAccountId: row.adminAccountId as Id<'Account'>,
      adminSessionId: row.adminSessionId as Id<'Session'>,
      createdAt: toInstant(row.createdAt),
      expiresAt: toInstant(row.expiresAt),
      redeemedAt: row.redeemedAt === null ? null : toInstant(row.redeemedAt),
    };
  }
}
