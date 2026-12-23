import type { PopupView } from '../popup/popup-answer.ts';
import { under } from '../shell/breakpoints.ts';
import { privacyControlOn } from './showcase-stats.ts';

// How the buyer site reports that a popup was shown, used (its button) or closed by the buyer
// (popup upgrade PR 2.1): aggregate counts only, through this site's own route to `POST
// engagement/popups`, which carries no cookie and keeps nothing about the buyer. The screen class
// (phone or desktop, by the width the popup itself is drawn at) goes with each event; it is not a
// device id. Nothing is sent when the browser asks not to be tracked (Global Privacy Control). A
// failed send is dropped: counts are best effort and never touch the popup.

export const POPUP_EVENT_PATH = '/api/popup/event';

export type PopupEventType = 'shown' | 'used' | 'closed';

export function reportPopupEvent(
  popup: Pick<PopupView, 'id' | 'versionNo'>,
  type: PopupEventType,
): void {
  if (privacyControlOn(window.navigator as { globalPrivacyControl?: unknown })) return;
  const device = window.matchMedia(under('tablet')).matches ? 'phone' : 'desktop';
  // `keepalive` lets the request finish while the browser follows the popup's button.
  void fetch(POPUP_EVENT_PATH, {
    method: 'POST',
    credentials: 'omit',
    keepalive: true,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ popupId: popup.id, versionNo: popup.versionNo, device, type }),
  }).catch(() => undefined);
}
