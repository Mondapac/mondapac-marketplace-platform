import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type { PrismaService } from '../../../platform/persistence/prisma.service';
import type {
  PopupChange,
  PopupRecord,
  PopupRepository,
  PopupStamp,
  PopupVersionRecord,
  PopupVersionSummary,
} from '../application/ports/popup.repository';
import type { PopupFormat, StoredPopupState } from '../domain/popups';

const toDate = (instant: Temporal.Instant): Date => new Date(instant.epochMilliseconds);
const toInstant = (date: Date): Temporal.Instant =>
  Temporal.Instant.fromEpochMilliseconds(date.getTime());

const toPopup = (row: {
  readonly id: string;
  readonly format: string;
  readonly internalName: string;
  readonly state: string;
  readonly startsAt: Date;
  readonly endsAt: Date;
  readonly priority: number;
  readonly liveVersionId: string | null;
  readonly draftVersionId: string | null;
  readonly submittedVersionId: string | null;
  readonly submittedBy: string | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}): PopupRecord => ({
  id: row.id as Id<'StorefrontPopup'>,
  format: row.format as PopupFormat,
  internalName: row.internalName,
  state: row.state as StoredPopupState,
  startsAt: toInstant(row.startsAt),
  endsAt: toInstant(row.endsAt),
  priority: row.priority,
  liveVersionId: row.liveVersionId as Id<'StorefrontPopupVersion'> | null,
  draftVersionId: row.draftVersionId as Id<'StorefrontPopupVersion'> | null,
  submittedVersionId: row.submittedVersionId as Id<'StorefrontPopupVersion'> | null,
  submittedBy: row.submittedBy as Id<'Account'> | null,
  createdAt: toInstant(row.createdAt),
  updatedAt: toInstant(row.updatedAt),
});

const toVersion = (row: {
  readonly id: string;
  readonly popupId: string;
  readonly versionNo: number;
  readonly format: string;
  readonly internalName: string;
  readonly content: unknown;
  readonly targeting: unknown;
  readonly timing: unknown;
  readonly priority: number;
  readonly startsAt: Date;
  readonly endsAt: Date;
  readonly endsWithOffer: boolean;
  readonly createdAt: Date;
  readonly createdBy: string;
  readonly approvedBy: string | null;
  readonly approvedAt: Date | null;
}): PopupVersionRecord => ({
  id: row.id as Id<'StorefrontPopupVersion'>,
  popupId: row.popupId as Id<'StorefrontPopup'>,
  versionNo: row.versionNo,
  format: row.format as PopupFormat,
  internalName: row.internalName,
  content: row.content,
  targeting: row.targeting,
  timing: row.timing,
  priority: row.priority,
  startsAt: toInstant(row.startsAt),
  endsAt: toInstant(row.endsAt),
  endsWithOffer: row.endsWithOffer,
  createdAt: toInstant(row.createdAt),
  createdBy: row.createdBy as Id<'Account'>,
  approvedBy: row.approvedBy as Id<'Account'> | null,
  approvedAt: row.approvedAt === null ? null : toInstant(row.approvedAt),
});

/** {@link PopupRepository} on the `storefront` schema, scoped by `marketId` in every `where`. */
export class PrismaPopupRepository implements PopupRepository {
  constructor(private readonly prisma: PrismaService) {}

  async listPopups(market: MarketContext, limit: number) {
    const rows = await this.prisma.tx(market).storefrontPopup.findMany({
      where: { marketId: market.marketId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit,
    });
    return rows.map(toPopup);
  }

  async findPopup(market: MarketContext, id: Id<'StorefrontPopup'>) {
    const row = await this.prisma.tx(market).storefrontPopup.findFirst({
      where: { marketId: market.marketId, id },
    });
    return row === null ? null : toPopup(row);
  }

  async lockPopup(market: MarketContext, id: Id<'StorefrontPopup'>) {
    // Raising the row version takes the row lock until the unit ends and writes no other column,
    // so a lock never puts an older `updated_at` back over a change that committed first.
    const { count } = await this.prisma.tx(market).storefrontPopup.updateMany({
      where: { marketId: market.marketId, id },
      data: { rowVersion: { increment: 1 } },
    });
    return count === 0 ? null : this.findPopup(market, id);
  }

  async insertPopup(market: MarketContext, popup: PopupRecord, by: Id<'Account'>) {
    await this.prisma.tx(market).storefrontPopup.create({
      data: {
        id: popup.id,
        marketId: market.marketId,
        tenantId: market.tenantId,
        format: popup.format,
        internalName: popup.internalName,
        state: popup.state,
        startsAt: toDate(popup.startsAt),
        endsAt: toDate(popup.endsAt),
        priority: popup.priority,
        liveVersionId: popup.liveVersionId,
        draftVersionId: popup.draftVersionId,
        submittedVersionId: popup.submittedVersionId,
        submittedBy: popup.submittedBy,
        createdAt: toDate(popup.createdAt),
        createdBy: by,
        updatedAt: toDate(popup.updatedAt),
        updatedBy: by,
      },
    });
  }

  async updatePopup(
    market: MarketContext,
    id: Id<'StorefrontPopup'>,
    change: PopupChange,
    stamp: PopupStamp,
  ) {
    await this.prisma.tx(market).storefrontPopup.updateMany({
      where: { marketId: market.marketId, id },
      data: {
        ...(change.internalName !== undefined ? { internalName: change.internalName } : {}),
        ...(change.state !== undefined ? { state: change.state } : {}),
        ...(change.startsAt !== undefined ? { startsAt: toDate(change.startsAt) } : {}),
        ...(change.endsAt !== undefined ? { endsAt: toDate(change.endsAt) } : {}),
        ...(change.priority !== undefined ? { priority: change.priority } : {}),
        ...(change.liveVersionId !== undefined ? { liveVersionId: change.liveVersionId } : {}),
        ...(change.draftVersionId !== undefined ? { draftVersionId: change.draftVersionId } : {}),
        ...(change.submittedVersionId !== undefined
          ? { submittedVersionId: change.submittedVersionId }
          : {}),
        ...(change.submittedBy !== undefined ? { submittedBy: change.submittedBy } : {}),
        updatedAt: toDate(stamp.at),
        updatedBy: stamp.by,
      },
    });
  }

  async versionsByIds(market: MarketContext, ids: readonly Id<'StorefrontPopupVersion'>[]) {
    if (ids.length === 0) return [];
    const rows = await this.prisma.tx(market).storefrontPopupVersion.findMany({
      where: { marketId: market.marketId, id: { in: [...ids] } },
    });
    return rows.map(toVersion);
  }

  async versions(market: MarketContext, popupId: Id<'StorefrontPopup'>, limit: number) {
    const rows = await this.prisma.tx(market).storefrontPopupVersion.findMany({
      where: { marketId: market.marketId, popupId },
      orderBy: [{ versionNo: 'desc' }],
      take: limit,
      select: {
        id: true,
        popupId: true,
        versionNo: true,
        internalName: true,
        endsAt: true,
        createdAt: true,
        createdBy: true,
        approvedAt: true,
      },
    });
    return rows.map((row): PopupVersionSummary => ({
      id: row.id as Id<'StorefrontPopupVersion'>,
      popupId: row.popupId as Id<'StorefrontPopup'>,
      versionNo: row.versionNo,
      internalName: row.internalName,
      endsAt: toInstant(row.endsAt),
      createdAt: toInstant(row.createdAt),
      createdBy: row.createdBy as Id<'Account'>,
      approvedAt: row.approvedAt === null ? null : toInstant(row.approvedAt),
    }));
  }

  async findVersion(
    market: MarketContext,
    popupId: Id<'StorefrontPopup'>,
    id: Id<'StorefrontPopupVersion'>,
  ) {
    const row = await this.prisma.tx(market).storefrontPopupVersion.findFirst({
      where: { marketId: market.marketId, popupId, id },
    });
    return row === null ? null : toVersion(row);
  }

  async findVersionNo(market: MarketContext, popupId: Id<'StorefrontPopup'>, versionNo: number) {
    const row = await this.prisma.tx(market).storefrontPopupVersion.findFirst({
      where: { marketId: market.marketId, popupId, versionNo },
    });
    return row === null ? null : toVersion(row);
  }

  async lastVersionNo(market: MarketContext, popupId: Id<'StorefrontPopup'>) {
    const row = await this.prisma.tx(market).storefrontPopupVersion.findFirst({
      where: { marketId: market.marketId, popupId },
      orderBy: [{ versionNo: 'desc' }],
      select: { versionNo: true },
    });
    return row?.versionNo ?? 0;
  }

  async insertVersion(
    market: MarketContext,
    version: Omit<PopupVersionRecord, 'approvedBy' | 'approvedAt'>,
  ) {
    await this.prisma.tx(market).storefrontPopupVersion.create({
      data: {
        id: version.id,
        marketId: market.marketId,
        tenantId: market.tenantId,
        popupId: version.popupId,
        versionNo: version.versionNo,
        format: version.format,
        internalName: version.internalName,
        content: version.content as never,
        targeting: version.targeting as never,
        timing: version.timing as never,
        priority: version.priority,
        startsAt: toDate(version.startsAt),
        endsAt: toDate(version.endsAt),
        endsWithOffer: version.endsWithOffer,
        createdAt: toDate(version.createdAt),
        createdBy: version.createdBy,
      },
    });
  }

  async markApproved(market: MarketContext, id: Id<'StorefrontPopupVersion'>, stamp: PopupStamp) {
    await this.prisma.tx(market).storefrontPopupVersion.updateMany({
      where: { marketId: market.marketId, id, approvedBy: null },
      data: { approvedBy: stamp.by, approvedAt: toDate(stamp.at) },
    });
  }

  async servedAfter(market: MarketContext, after: Temporal.Instant, limit: number) {
    const rows = await this.prisma.tx(market).storefrontPopup.findMany({
      where: { marketId: market.marketId, state: 'approved', endsAt: { gt: toDate(after) } },
      orderBy: [{ startsAt: 'asc' }, { id: 'asc' }],
      take: limit,
    });
    return rows.map(toPopup);
  }
}
