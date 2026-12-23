import 'server-only';
import { isObject, safeHref, textOf } from './checks.ts';
import { wordSearch } from './popular-search.ts';
import type { PopularSearch } from './types.ts';

// The site search settings (`GET storefront/search-settings`, Settings › Storefront › Site search
// in the admin panel). Today: the popular searches, in the admin's order. A word opens the search
// results for it; a category comes with its name and address and only while it is live.

/** Most popular searches the site draws (the API allows 12). */
export const MAX_POPULAR_SEARCHES = 12;

/** The popular searches of an answer; none when it is not one, and no entry it cannot use. */
export function popularSearchesOf(body: unknown): PopularSearch[] {
  if (!isObject(body) || !Array.isArray(body.popular)) return [];
  const searches: PopularSearch[] = [];
  const seen = new Set<string>();
  for (const entry of body.popular as unknown[]) {
    if (searches.length >= MAX_POPULAR_SEARCHES) break;
    if (!isObject(entry)) continue;
    const search = searchOf(entry);
    if (search === null || seen.has(search.href)) continue;
    seen.add(search.href);
    searches.push(search);
  }
  return searches;
}

function searchOf(entry: Readonly<Record<string, unknown>>): PopularSearch | null {
  if (entry.kind === 'word') {
    const label = textOf(entry.text, 40)?.trim();
    return label === undefined ? null : wordSearch(label);
  }
  if (entry.kind !== 'category') return null;
  const label = textOf(entry.name, 200)?.trim();
  const href = safeHref(entry.href);
  // A category page is a page of this site, never an outside link.
  return label === undefined || href === undefined || !href.startsWith('/')
    ? null
    : { label, href };
}
