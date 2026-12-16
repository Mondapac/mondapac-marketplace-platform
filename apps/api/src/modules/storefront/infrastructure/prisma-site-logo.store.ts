import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  LogoImageFacts,
  LogoSettingsRecord,
  NewLogoImage,
  SiteLogoStore,
  StoredLogoRendition,
} from '../application/ports/site-logo.store';
import {
  LOGO_FORMATS,
  isLogoSize,
  isLogoSlot,
  type LogoFormat,
  type LogoSize,
} from '../domain/site-logo';

const toDate = (instant: { readonly epochMilliseconds: number }): Date =>
  new Date(instant.epochMilliseconds);

/**
 * {@link SiteLogoStore} on `storefront.site_logo_images`, `site_logo_renditions` and
 * `site_logo_settings` (migration `20261217000000_storefront_site_logo`). Every statement goes
 * through `PrismaService.tx(market)` with `marketId` at the top level of `where`; every row is
 * inserted once and never changed.
 */
export class PrismaSiteLogoStore implements SiteLogoStore {
  constructor(private readonly prisma: PrismaService) {}

  async insertImage(market: MarketContext, image: NewLogoImage): Promise<void> {
    const tx = this.prisma.tx(market);
    await tx.storefrontSiteLogoImage.create({
      data: {
        marketId: market.marketId,
        tenantId: market.tenantId,
        id: image.id,
        slot: image.slot,
        uploaderAccountId: image.uploaderAccountId,
        pixelWidth: image.width,
        pixelHeight: image.height,
        byteSize: image.uploadedBytes,
        createdAt: toDate(image.createdAt),
      },
    });
    await tx.storefrontSiteLogoRendition.createMany({
      data: image.renditions.map((rendition) => ({
        marketId: market.marketId,
        tenantId: market.tenantId,
        imageId: image.id,
        sizeCode: rendition.size,
        formatCode: rendition.format,
        objectKey: rendition.objectKey,
        sha256: Uint8Array.from(rendition.sha256),
        byteSize: rendition.byteSize,
        pixelWidth: rendition.width,
        pixelHeight: rendition.height,
      })),
    });
  }

  async images(
    market: MarketContext,
    ids: readonly string[],
  ): Promise<ReadonlyMap<string, LogoImageFacts>> {
    if (ids.length === 0) return new Map();
    const rows = await this.prisma.tx(market).storefrontSiteLogoImage.findMany({
      where: { marketId: market.marketId, id: { in: [...ids] } },
      select: { id: true, slot: true, pixelWidth: true, pixelHeight: true },
    });
    const found = new Map<string, LogoImageFacts>();
    for (const row of rows) {
      if (!isLogoSlot(row.slot)) continue;
      found.set(row.id, { slot: row.slot, width: row.pixelWidth, height: row.pixelHeight });
    }
    return found;
  }

  async rendition(
    market: MarketContext,
    imageId: Id<'SiteLogoImage'>,
    size: LogoSize,
    format: LogoFormat,
  ): Promise<StoredLogoRendition | null> {
    const row = await this.prisma.tx(market).storefrontSiteLogoRendition.findFirst({
      where: { marketId: market.marketId, imageId, sizeCode: size, formatCode: format },
    });
    if (row === null || !isLogoSize(row.sizeCode)) return null;
    const stored = LOGO_FORMATS.find((candidate) => candidate === row.formatCode);
    if (stored === undefined) return null;
    return {
      size: row.sizeCode,
      format: stored,
      objectKey: row.objectKey,
      sha256: Buffer.from(row.sha256),
      byteSize: row.byteSize,
      width: row.pixelWidth,
      height: row.pixelHeight,
    };
  }

  async latest(market: MarketContext): Promise<LogoSettingsRecord | null> {
    const row = await this.prisma.tx(market).storefrontSiteLogoSettings.findFirst({
      where: { marketId: market.marketId },
      orderBy: { version: 'desc' },
    });
    if (row === null) return null;
    return {
      version: row.version,
      settings: {
        mainImageId: row.mainImageId,
        markImageId: row.markImageId,
        footerImageId: row.footerImageId,
        footerEnabled: row.footerEnabled,
        altText: row.altText,
      },
      changedAt: Temporal.Instant.fromEpochMilliseconds(row.changedAt.getTime()),
    };
  }

  async append(
    market: MarketContext,
    record: Parameters<SiteLogoStore['append']>[1],
  ): Promise<boolean> {
    const s = record.settings;
    const created = await this.prisma.tx(market).storefrontSiteLogoSettings.createMany({
      data: [
        {
          marketId: market.marketId,
          tenantId: market.tenantId,
          version: record.version,
          mainImageId: s.mainImageId,
          markImageId: s.markImageId,
          footerImageId: s.footerImageId,
          footerEnabled: s.footerEnabled,
          altText: s.altText,
          changedAt: toDate(record.changedAt),
          changedBy: record.changedBy,
        },
      ],
      skipDuplicates: true,
    });
    return created.count === 1;
  }
}
