import type { Id, MarketContext, Temporal } from '@mondapac/shared-kernel';
import type { PopupFormat } from '../../domain/popups';

/** What a popup preview link shows: a saved version, or an unsaved form (only what is drawn). */
export type PopupPreviewSource =
  | {
      readonly kind: 'version';
      readonly popupId: Id<'StorefrontPopup'>;
      readonly versionId: Id<'StorefrontPopupVersion'>;
    }
  | {
      readonly kind: 'form';
      readonly format: PopupFormat;
      /** The stored form of a popup's content, as in a version. */
      readonly content: Readonly<Record<string, unknown>>;
    };

/** One popup preview link; the token itself is never kept, only its SHA-256 (see the repository). */
export interface PopupPreviewRecord {
  readonly id: Id<'StorefrontPopupPreview'>;
  readonly source: PopupPreviewSource;
  readonly adminAccountId: Id<'Account'>;
  readonly adminSessionId: Id<'Session'>;
  readonly createdAt: Temporal.Instant;
  readonly expiresAt: Temporal.Instant;
}

/** `storefront.popup_previews`: links are added, spent once and deleted when expired. */
export interface PopupPreviewRepository {
  add(market: MarketContext, record: PopupPreviewRecord, tokenHash: Uint8Array): Promise<void>;
  /**
   * Spends the link with this token hash, when it is unspent and not expired at `at`, and clears
   * the unsaved content it held; the link with that content, or null (unknown, spent or expired,
   * all alike). Two concurrent reads of one link spend it once.
   */
  redeem(
    market: MarketContext,
    tokenHash: Uint8Array,
    at: Temporal.Instant,
  ): Promise<PopupPreviewRecord | null>;
  /** Deletes the links that expired at or before `at`; how many. */
  purgeExpired(market: MarketContext, at: Temporal.Instant): Promise<number>;
}

export const POPUP_PREVIEW_REPOSITORY = Symbol('STOREFRONT_POPUP_PREVIEW_REPOSITORY');
export const POPUP_PREVIEW_TOKENS = Symbol('STOREFRONT_POPUP_PREVIEW_TOKENS');
/** The staff check of a saved version's link, and of an unsaved form's: each its own start's rule. */
export const POPUP_PREVIEW_VERSION_STAFF = Symbol('STOREFRONT_POPUP_PREVIEW_VERSION_STAFF');
export const POPUP_PREVIEW_FORM_STAFF = Symbol('STOREFRONT_POPUP_PREVIEW_FORM_STAFF');
