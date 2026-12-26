import type { CallContext } from '@mondapac/shared-kernel';

/**
 * Which version of a popup buyers may be shown now (storefront's public contract, behind a port so
 * the application layer imports no other module).
 */
export interface LivePopupVersion {
  /**
   * The number of the version of `popupId` that is live now in the call's Market (approved, not
   * paused, inside its window); null for any other popup, and when storefront cannot answer, so
   * nothing is counted for it.
   */
  of(context: CallContext, popupId: string): Promise<number | null>;

  /** The same, only when that version is a sign-up form; null for any other look. */
  ofSignUpForm(context: CallContext, popupId: string): Promise<number | null>;
}

export const LIVE_POPUP_VERSION = Symbol('LIVE_POPUP_VERSION');
