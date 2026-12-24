import 'server-only';
import { apiGet } from '../storefront/api.ts';
import { storefrontApiConfig } from '../storefront/config.ts';
import { findInTree, treeOf } from '../storefront/category-tree.ts';
import { NO_POPUPS, popupAnswerOf, type PopupAnswer } from './popup-answer.ts';
import { popupPageOf } from './popup-page.ts';

// The server side of the popup read (`GET /api/popup?path=&device=`): the browser sends its path
// and device; this turns the path into the page the API knows (a category slug becomes its id),
// asks `storefront/popup` and hands back its ranked popups (up to three), each checked; the browser
// shows the first one its own memory allows. Every failure is "no popup": a
// page never waits for, or breaks on, a promotion.

export type PopupDevice = 'desktop' | 'mobile';

export const isDevice = (value: string | null): value is PopupDevice =>
  value === 'desktop' || value === 'mobile';

/** The query of the API read, or null when this path has no popup. */
async function askOf(path: string, device: PopupDevice): Promise<string | null> {
  const page = popupPageOf(path);
  if (page === null) return null;
  if (page.kind === 'home') return `page=home&device=${device}`;
  if (page.kind === 'product') return `page=product&id=${page.id}&device=${device}`;
  // Ids and slugs only: no language.
  const answer = await apiGet<unknown>('catalog/categories');
  if (answer.kind !== 'ok') return null;
  const rows = treeOf(answer.body);
  const found = rows === null ? undefined : findInTree(rows, page.slug);
  return found === undefined ? null : `page=category&id=${found.node.id}&device=${device}`;
}

/** The ranked popups for a path and device and the Market's rules; none on a failure or sample data. */
export async function loadPopups(path: string, device: PopupDevice): Promise<PopupAnswer> {
  const config = storefrontApiConfig();
  if (config === null) return NO_POPUPS;
  try {
    const query = await askOf(path, device);
    if (query === null) return NO_POPUPS;
    const answer = await apiGet<unknown>(`storefront/popup?${query}`, { timeoutMs: 1500 });
    if (answer.kind !== 'ok') return NO_POPUPS;
    return popupAnswerOf(answer.body, config.imageOrigin ?? null);
  } catch {
    return NO_POPUPS;
  }
}
