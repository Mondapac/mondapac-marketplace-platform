import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { PopupFormat, StoredPopupState } from '../../domain/popups';

export interface PopupRecord {
  readonly id: Id<'StorefrontPopup'>;
  readonly format: PopupFormat;
  readonly internalName: string;
  readonly state: StoredPopupState;
  readonly startsAt: Temporal.Instant;
  readonly endsAt: Temporal.Instant;
  readonly priority: number;
  readonly liveVersionId: Id<'StorefrontPopupVersion'> | null;
  readonly draftVersionId: Id<'StorefrontPopupVersion'> | null;
  readonly submittedVersionId: Id<'StorefrontPopupVersion'> | null;
  /** The admin who sent the draft for approval; null when nothing is submitted. */
  readonly submittedBy: Id<'Account'> | null;
  readonly createdAt: Temporal.Instant;
  readonly updatedAt: Temporal.Instant;
}

export interface PopupVersionRecord {
  readonly id: Id<'StorefrontPopupVersion'>;
  readonly popupId: Id<'StorefrontPopup'>;
  readonly versionNo: number;
  readonly format: PopupFormat;
  readonly internalName: string;
  /** The stored JSON; read back only through `readContent`. */
  readonly content: unknown;
  /** The stored JSON; read back only through `readTargeting`. */
  readonly targeting: unknown;
  /** The stored JSON; read back only through `readTiming`. */
  readonly timing: unknown;
  readonly priority: number;
  readonly startsAt: Temporal.Instant;
  /** The end the draft asked for; with `endsWithOffer` the popup's own `endsAt` is the real one. */
  readonly endsAt: Temporal.Instant;
  readonly endsWithOffer: boolean;
  readonly createdAt: Temporal.Instant;
  readonly createdBy: Id<'Account'>;
  readonly approvedBy: Id<'Account'> | null;
  readonly approvedAt: Temporal.Instant | null;
}

/** A version without its JSON columns: what a version list needs. */
export type PopupVersionSummary = Pick<
  PopupVersionRecord,
  | 'id'
  | 'popupId'
  | 'versionNo'
  | 'internalName'
  | 'endsAt'
  | 'createdAt'
  | 'createdBy'
  | 'approvedAt'
>;

export interface PopupStamp {
  readonly at: Temporal.Instant;
  readonly by: Id<'Account'>;
}

export type PopupChange = Partial<
  Pick<
    PopupRecord,
    | 'internalName'
    | 'state'
    | 'startsAt'
    | 'endsAt'
    | 'priority'
    | 'liveVersionId'
    | 'draftVersionId'
    | 'submittedVersionId'
    | 'submittedBy'
  >
>;

/**
 * The popups of one Market (`storefront.popups`, `popup_versions`). Every method runs inside the
 * caller's unit of work and is scoped by the Market: a popup of another Market is never found.
 * Versions are insert-only.
 */
export interface PopupRepository {
  /** Newest first, at most `limit`. */
  listPopups(market: MarketContext, limit: number): Promise<readonly PopupRecord[]>;
  findPopup(market: MarketContext, id: Id<'StorefrontPopup'>): Promise<PopupRecord | null>;
  /**
   * Like `findPopup`, and takes the popup row's write lock for the rest of the unit (it raises the
   * row's version, and writes no other column).
   */
  lockPopup(market: MarketContext, id: Id<'StorefrontPopup'>): Promise<PopupRecord | null>;
  insertPopup(market: MarketContext, popup: PopupRecord, by: Id<'Account'>): Promise<void>;
  updatePopup(
    market: MarketContext,
    id: Id<'StorefrontPopup'>,
    change: PopupChange,
    stamp: PopupStamp,
  ): Promise<void>;

  versionsByIds(
    market: MarketContext,
    ids: readonly Id<'StorefrontPopupVersion'>[],
  ): Promise<readonly PopupVersionRecord[]>;
  /** Newest first, at most `limit`; the JSON columns are not read. */
  versions(
    market: MarketContext,
    popupId: Id<'StorefrontPopup'>,
    limit: number,
  ): Promise<readonly PopupVersionSummary[]>;
  findVersion(
    market: MarketContext,
    popupId: Id<'StorefrontPopup'>,
    id: Id<'StorefrontPopupVersion'>,
  ): Promise<PopupVersionRecord | null>;
  /** One version of a popup by its number. */
  findVersionNo(
    market: MarketContext,
    popupId: Id<'StorefrontPopup'>,
    versionNo: number,
  ): Promise<PopupVersionRecord | null>;
  lastVersionNo(market: MarketContext, popupId: Id<'StorefrontPopup'>): Promise<number>;
  /** Inserts a version; a version is never changed afterwards except by `markApproved`. */
  insertVersion(
    market: MarketContext,
    version: Omit<PopupVersionRecord, 'approvedBy' | 'approvedAt'>,
  ): Promise<void>;
  /** Stamps the approver on a version that has none. */
  markApproved(
    market: MarketContext,
    id: Id<'StorefrontPopupVersion'>,
    stamp: PopupStamp,
  ): Promise<void>;

  /**
   * The popups that are approved now (not paused, not archived) and whose window is not over after
   * `after`, at most `limit`: the live ones and the scheduled ones. A popup of another Market is
   * never found.
   */
  servedAfter(
    market: MarketContext,
    after: Temporal.Instant,
    limit: number,
  ): Promise<readonly PopupRecord[]>;
}

export const POPUP_REPOSITORY = Symbol('STOREFRONT_POPUP_REPOSITORY');
