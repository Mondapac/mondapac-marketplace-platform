import { Temporal } from '@mondapac/shared-kernel';
import type { Id, MarketContext } from '@mondapac/shared-kernel';
import type {
  PopupChange,
  PopupRecord,
  PopupRepository,
  PopupStamp,
  PopupVersionRecord,
} from '../../src/modules/storefront/application/ports/popup.repository';

/**
 * The popup tables in memory, for use-case tests: every row carries its Market and every method
 * reads only the caller's Market, like the Prisma repository. Versions are insert-only.
 */
export class MemoryPopups implements PopupRepository {
  readonly popups = new Map<string, PopupRecord & { marketId: string }>();
  readonly versionRows = new Map<string, PopupVersionRecord & { marketId: string }>();
  readonly locks: string[] = [];

  listPopups(m: MarketContext, limit: number) {
    return Promise.resolve(
      [...this.popups.values()]
        .filter((p) => p.marketId === m.marketId)
        .reverse()
        .slice(0, limit),
    );
  }
  findPopup(m: MarketContext, id: Id<'StorefrontPopup'>) {
    const popup = this.popups.get(id);
    return Promise.resolve(popup !== undefined && popup.marketId === m.marketId ? popup : null);
  }
  lockPopup(m: MarketContext, id: Id<'StorefrontPopup'>) {
    this.locks.push(id);
    return this.findPopup(m, id);
  }
  insertPopup(m: MarketContext, popup: PopupRecord) {
    this.popups.set(popup.id, { ...popup, marketId: m.marketId });
    return Promise.resolve();
  }
  updatePopup(m: MarketContext, id: Id<'StorefrontPopup'>, change: PopupChange, stamp: PopupStamp) {
    const popup = this.popups.get(id);
    if (popup === undefined || popup.marketId !== m.marketId) return Promise.resolve();
    this.popups.set(id, { ...popup, ...change, updatedAt: stamp.at });
    return Promise.resolve();
  }
  versionsByIds(m: MarketContext, ids: readonly Id<'StorefrontPopupVersion'>[]) {
    return Promise.resolve(
      ids
        .map((id) => this.versionRows.get(id))
        .filter((v): v is PopupVersionRecord & { marketId: string } => v?.marketId === m.marketId),
    );
  }
  versions(m: MarketContext, popupId: Id<'StorefrontPopup'>, limit: number) {
    return Promise.resolve(
      [...this.versionRows.values()]
        .filter((v) => v.marketId === m.marketId && v.popupId === popupId)
        .sort((a, b) => b.versionNo - a.versionNo)
        .slice(0, limit),
    );
  }
  findVersion(m: MarketContext, popupId: Id<'StorefrontPopup'>, id: Id<'StorefrontPopupVersion'>) {
    const v = this.versionRows.get(id);
    return Promise.resolve(
      v !== undefined && v.marketId === m.marketId && v.popupId === popupId ? v : null,
    );
  }
  findVersionNo(m: MarketContext, popupId: Id<'StorefrontPopup'>, versionNo: number) {
    return Promise.resolve(
      [...this.versionRows.values()].find(
        (v) => v.marketId === m.marketId && v.popupId === popupId && v.versionNo === versionNo,
      ) ?? null,
    );
  }
  lastVersionNo(m: MarketContext, popupId: Id<'StorefrontPopup'>) {
    return Promise.resolve(
      Math.max(
        0,
        ...[...this.versionRows.values()]
          .filter((v) => v.marketId === m.marketId && v.popupId === popupId)
          .map((v) => v.versionNo),
      ),
    );
  }
  insertVersion(m: MarketContext, version: Omit<PopupVersionRecord, 'approvedBy' | 'approvedAt'>) {
    this.versionRows.set(version.id, {
      ...version,
      approvedBy: null,
      approvedAt: null,
      marketId: m.marketId,
    });
    return Promise.resolve();
  }
  markApproved(m: MarketContext, id: Id<'StorefrontPopupVersion'>, stamp: PopupStamp) {
    const v = this.versionRows.get(id);
    if (v !== undefined && v.marketId === m.marketId && v.approvedBy === null) {
      this.versionRows.set(id, { ...v, approvedBy: stamp.by, approvedAt: stamp.at });
    }
    return Promise.resolve();
  }
  servedAfter(m: MarketContext, after: Temporal.Instant, limit: number) {
    return Promise.resolve(
      [...this.popups.values()]
        .filter(
          (p) =>
            p.marketId === m.marketId &&
            p.state === 'approved' &&
            Temporal.Instant.compare(p.endsAt, after) > 0,
        )
        .sort((a, b) => Temporal.Instant.compare(a.startsAt, b.startsAt))
        .slice(0, limit),
    );
  }
}
