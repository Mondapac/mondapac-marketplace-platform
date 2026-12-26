import { callApi, type ApiFailure } from '../api/client.ts';
import { PREVIEW_PATH, type PanelSurface, type StartedPreview } from './types.ts';

export type PreviewOutcome =
  { readonly ok: true } | { readonly ok: false; readonly failure: ApiFailure | null };

/**
 * Starts a staff preview of a language (ADR-0057 decision 10; of a panel: translation plan 1.3) and
 * opens it: the API answers a one-time address on the site or the panel. The tab is opened at
 * once, inside the click, so no pop-up blocker stops it, and is sent to the address when it
 * arrives; it is closed again if the API refuses. The new tab gets no opener, and the address is
 * never kept on this page. `failure` is null for an answer without a usable address.
 */
export async function openPreview(
  language: string,
  csrfToken: string,
  surface?: PanelSurface,
): Promise<PreviewOutcome> {
  const tab = window.open('', '_blank');
  if (tab !== null) tab.opener = null;
  const result = await callApi<StartedPreview>(
    'POST',
    PREVIEW_PATH,
    { language, ...(surface === undefined ? {} : { surface }) },
    csrfToken,
  );
  if (result.ok && /^https?:\/\//u.test(result.body.url)) {
    if (tab === null) window.open(result.body.url, '_blank', 'noopener,noreferrer');
    else tab.location.replace(result.body.url);
    return { ok: true };
  }
  tab?.close();
  return { ok: false, failure: result.ok ? null : result.failure };
}
