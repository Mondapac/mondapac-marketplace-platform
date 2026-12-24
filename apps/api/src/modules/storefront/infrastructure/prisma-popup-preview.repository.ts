import { timingSafeEqual } from 'node:crypto';
import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import { Prisma } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  PopupPreviewRecord,
  PopupPreviewRepository,
  PopupPreviewSource,
} from '../application/ports/popup-preview.repository';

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

function sourceOf(row: {
  readonly popupId: string | null;
  readonly versionId: string | null;
  readonly format: string | null;
  readonly content: Prisma.JsonValue;
}): PopupPreviewSource | null {
  if (row.popupId !== null && row.versionId !== null) {
    return {
      kind: 'version',
      popupId: row.popupId as Id<'StorefrontPopup'>,
      versionId: row.versionId as Id<'StorefrontPopupVersion'>,
    };
  }
  if (row.format !== 'modal' && row.format !== 'top-bar') return null;
  if (typeof row.content !== 'object' || row.content === null || Array.isArray(row.content)) {
    return null;
  }
  return { kind: 'form', format: row.format, content: row.content };
}

/**
 * {@link PopupPreviewRepository} on `storefront.popup_previews`, scoped by `marketId` in every
 * `where`. Redeem reads the link, then spends it with one conditional UPDATE that also clears the
 * content: of two concurrent reads only the one whose UPDATE hit the row answers the link.
 */
export class PrismaPopupPreviewRepository implements PopupPreviewRepository {
  constructor(private readonly prisma: PrismaService) {}

  async add(market: MarketContext, record: PopupPreviewRecord, tokenHash: Uint8Array) {
    const { source } = record;
    await this.prisma.tx(market).storefrontPopupPreview.create({
      data: {
        id: record.id,
        marketId: market.marketId,
        tenantId: market.tenantId,
        ...(source.kind === 'version'
          ? { popupId: source.popupId, versionId: source.versionId }
          : { format: source.format, content: source.content as Prisma.InputJsonObject }),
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
  ): Promise<PopupPreviewRecord | null> {
    const db = this.prisma.tx(market);
    const presented = hash32(tokenHash, 'redeem');
    const usable = {
      marketId: market.marketId,
      tokenHash: presented,
      redeemedAt: null,
      expiresAt: { gt: toDate(at) },
    };
    const row = await db.storefrontPopupPreview.findFirst({
      where: usable,
      select: {
        id: true,
        popupId: true,
        versionId: true,
        format: true,
        content: true,
        adminAccountId: true,
        adminSessionId: true,
        tokenHash: true,
        createdAt: true,
        expiresAt: true,
      },
    });
    if (row === null || !same(row.tokenHash, presented)) return null;
    const { count } = await db.storefrontPopupPreview.updateMany({
      where: usable,
      data: { redeemedAt: toDate(at), content: Prisma.DbNull },
    });
    const source = sourceOf(row);
    if (count !== 1 || source === null) return null;
    return {
      id: row.id as Id<'StorefrontPopupPreview'>,
      source,
      adminAccountId: row.adminAccountId as Id<'Account'>,
      adminSessionId: row.adminSessionId as Id<'Session'>,
      createdAt: toInstant(row.createdAt),
      expiresAt: toInstant(row.expiresAt),
    };
  }

  async purgeExpired(market: MarketContext, at: Temporal.Instant): Promise<number> {
    const { count } = await this.prisma.tx(market).storefrontPopupPreview.deleteMany({
      where: { marketId: market.marketId, expiresAt: { lte: toDate(at) } },
    });
    return count;
  }
}
