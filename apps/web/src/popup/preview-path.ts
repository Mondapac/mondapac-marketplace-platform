// The buyer site's popup preview route (popup upgrade PR 2.3; the API's POPUP_PREVIEW_SITE_PATH).
// No server-only marker: the proxy and the browser both read it.
export const POPUP_PREVIEW_PATH = '/popup-preview';

/** Whether a request path is the popup preview route (exactly; no sub-path exists). */
export const isPopupPreviewPath = (pathname: string): boolean =>
  pathname === POPUP_PREVIEW_PATH || pathname === `${POPUP_PREVIEW_PATH}/`;

/** Whether this browser page is the popup preview, where nothing is counted or remembered. */
export const onPopupPreview = (): boolean =>
  typeof window !== 'undefined' && isPopupPreviewPath(window.location.pathname);

/** The language an admin asked the popup preview in, as the proxy checked it, for the site's text. */
export const POPUP_LANGUAGE_HEADER = 'x-mp-popup-language';

/** The preview language of an address (`&language=`); anything that is not a code is English. */
export const popupPreviewLanguage = (value: string | null): string =>
  value !== null && /^[a-z]{2,3}$/u.test(value) ? value : 'en';
