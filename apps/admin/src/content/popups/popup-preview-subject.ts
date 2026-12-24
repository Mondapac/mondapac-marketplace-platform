import { requestOf, type PopupFormState } from './popup-form.ts';
import {
  POPUPS_API_PATH,
  currentVersion,
  type PopupDetail,
  type PopupDevices,
  type PopupPageScope,
  type PopupVersion,
  type PopupVersionRow,
} from './popup-types.ts';

// What the Preview window shows (popup upgrade PR 2.3): one saved version, or the form as it
// stands, and the pages of the buyer site it may be shown on. `POST storefront/admin/popups/preview`
// answers a link that works once, for ten minutes; nothing is saved.

export const POPUP_PREVIEW_PATH = `${POPUPS_API_PATH}/preview`;

/** The buyer pages the site draws behind a previewed popup (the API's closed list). */
export type PreviewPageKind = 'home' | 'category' | 'product';
export interface PreviewPage {
  readonly kind: PreviewPageKind;
  /** One category or product; absent: the site picks one. */
  readonly id?: string;
}

export type PreviewRequest =
  | { readonly popupId: string; readonly versionId: string }
  /** `popupId`: the saved popup of the form, whose translations the unchanged words have. */
  | { readonly draft: Readonly<Record<string, unknown>>; readonly popupId?: string };

/** Which version it is, said under the window's title. */
export type PreviewState =
  | { readonly kind: 'draft' | 'draft-unsaved' | 'live' | 'version'; readonly version: number }
  | { readonly kind: 'new' };

export interface PreviewSubject {
  readonly request: PreviewRequest;
  readonly state: PreviewState;
  readonly devices: PopupDevices;
  readonly pages: readonly PreviewPage[];
  /** It also targets a store or a landing page, which the site cannot draw behind it yet. */
  readonly otherPages: boolean;
}

/** `POST storefront/admin/popups/preview`. */
export interface PopupPreviewLink {
  readonly url: string;
  readonly expiresAt: string;
  /** The offer the popup names, as buyers have it now; only `none` and `live` reach buyers. */
  readonly offer: 'none' | 'live' | 'hidden' | 'missing' | 'unavailable';
  /** The Published languages it can be shown in beside English; absent from an older API. */
  readonly languages?: readonly string[];
  /** How much of its text buyers of the asked language read in it; null: it was asked in English. */
  readonly translation?: 'all' | 'some' | 'none' | null;
}

/** The pages offered under "Show on", from the popup's own targeting; the home page if none fits. */
export function previewPages(
  targets: readonly { readonly scope: PopupPageScope; readonly scopeId: string | null }[],
): Pick<PreviewSubject, 'pages' | 'otherPages'> {
  const pages: PreviewPage[] = [];
  const add = (page: PreviewPage) => {
    if (!pages.some((each) => each.kind === page.kind && each.id === page.id)) pages.push(page);
  };
  let otherPages = false;
  for (const { scope, scopeId } of targets) {
    const id = scopeId?.trim().toLowerCase() ?? '';
    if (scope === 'all') {
      add({ kind: 'home' });
      add({ kind: 'category' });
      add({ kind: 'product' });
    } else if (scope === 'home') add({ kind: 'home' });
    else if (scope === 'category' || scope === 'product') {
      add(id === '' ? { kind: scope } : { kind: scope, id });
    } else otherPages = true;
  }
  if (pages.length === 0) pages.push({ kind: 'home' });
  return { pages, otherPages };
}

function ofVersion(popupId: string, version: PopupVersion, live: boolean): PreviewSubject {
  return {
    request: { popupId, versionId: version.id },
    state: { kind: live ? 'live' : 'draft', version: version.versionNo },
    devices: version.targeting?.devices ?? 'all',
    ...previewPages(version.targeting?.pages ?? []),
  };
}

/** A saved popup: its draft when there is one, else its live version; null when it has neither. */
export function savedSubject(popup: PopupDetail): PreviewSubject | null {
  const version = currentVersion(popup);
  return version === null ? null : ofVersion(popup.id, version, popup.draft === null);
}

/** One saved version: the draft and the live one on their own pages, an earlier one on the home page. */
export function versionSubject(popup: PopupDetail, row: PopupVersionRow): PreviewSubject {
  if (popup.draft?.id === row.id) return ofVersion(popup.id, popup.draft, false);
  if (popup.live?.id === row.id) return ofVersion(popup.id, popup.live, true);
  return {
    request: { popupId: popup.id, versionId: row.id },
    state: { kind: 'version', version: row.versionNo },
    devices: 'all',
    pages: [{ kind: 'home' }],
    otherPages: false,
  };
}

/** The form with its unsaved changes; null when its dates cannot be read (`validate` says so). */
export function formSubject(
  form: PopupFormState,
  zone: string,
  popup: PopupDetail | null,
): PreviewSubject | null {
  // The API checks the form as a new popup, so the format always goes with it.
  const draft = requestOf(form, zone, true);
  if (draft === null) return null;
  const version = popup === null ? null : currentVersion(popup);
  return {
    request: popup === null ? { draft } : { draft, popupId: popup.id },
    state:
      version === null ? { kind: 'new' } : { kind: 'draft-unsaved', version: version.versionNo },
    devices: form.devices,
    ...previewPages(form.pages),
  };
}
